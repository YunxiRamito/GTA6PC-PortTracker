// Zero-dependency Node HTTP server for the GTA6 PC Port dashboard.
// Public website and private editorial API share one content store.
// The local preview binds to loopback unless HOST is explicitly provided.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isIP } = require('node:net');
const { gzipSync } = require('node:zlib');
const { createDashboard } = require('./api/dashboard');
const { createTrafficHandler } = require('./api/traffic');
const { createMirrorTraffic } = require('./api/_traffic-mirror');
const { createTrafficHistory } = require('./api/_traffic-history');
const { createTrafficEvents } = require('./api/_traffic-events');
const { SEND_PATH, STREAM_PATH, RECENT_PATH, HISTORY_PATH, CONFIG_PATH, STATUS_PATH, LIKE_PATH, NONCE_PATH, COMMUNITY_VOTES_PATH, MENTIONS_PATH, LINK_REVIEW_PATH, AVATAR_PATH, createDanmaku } = require('./api/_danmaku');
const { createDanmakuPresence } = require('./api/_danmaku-presence');
const { createSiteDanmakuInspection, publicSiteFacts } = require('./api/_danmaku-inspection-service');
const { createDanmakuHarnessSettings } = require('./api/_danmaku-harness-settings');
const { createDanmakuHarnessRuns } = require('./api/_danmaku-harness-runs');
const { createDanmakuLinkRules, LinkRulesError, normalizePublicHost } = require('./api/_danmaku-link-rules');
const { createDanmakuLinkRuleAudit } = require('./api/_danmaku-link-rule-audit');
const { createDanmakuHarnessConsole } = require('./api/_danmaku-harness-console');
const { createDanmakuSiteFacts, suggestDanmakuPage } = require('./api/_danmaku-site-facts');
const { createDanmakuWebSearch } = require('./api/_danmaku-web-search');
const { readPublicSiteGuide } = require('./api/_site-guide-public');
const { createPublicSiteMaintenance } = require('./api/_site-maintenance-public');
const { UUID: DANMAKU_ID } = require('./api/_danmaku-mutes');
const { createRankGrants, builtinRankTags, allowedRankTags, validTag } = require('./api/_danmaku-rank-grants');
const { VICE_CITY_PINK, accountStyle, createDanmakuAppearance } = require('./api/_danmaku-appearance');
const { ACCOUNT_BUNDLES, bundleForRankTag } = require('./api/_entitlement-bundles');
const { createStarScoutHandler, createStarScoutSource, startStarScoutSocket } = require('./api/_star-scout-automation');
const { createAdminAuth } = require('./api/_admin-auth');
const { createLauncherAuth } = require('./api/_launcher-auth');
const { createLauncherDownloads } = require('./api/_launcher-downloads');
const { beginAdminDiagnostic } = require('./api/_admin-diagnostics');
const { createAdminAccountStore } = require('./api/_admin-account-storage');
const { createSponsors, UUID: SPONSOR_UUID } = require('./api/_sponsors');
const { createRepositoryImages, REPOSITORY_IMAGE_PATH } = require('./api/_repository-images');
const { createQQGroupCounts } = require('./api/_qq-group-counts');
const { createDanmakuNonces } = require('./api/_danmaku-nonces');
const { signMirrorEnrollment } = require('./api/_mirror-access-proof');
const { createCommunityRatingsStore, CommunityRatingsError } = require('./api/_community-ratings-store');
const { createFeedback } = require('./api/_feedback');
const { ADMIN_DOWNLOADS, ADMIN_DOWNLOAD, PUBLIC_DOWNLOADS, PUBLIC_DOWNLOAD_PAGE, PUBLIC_DOWNLOAD_CATALOG,
  createDownloads } = require('./api/_downloads');
const { PUBLIC_FEEDBACK_ROUTES, createFeedbackRelay } = require('./api/_feedback-relay');
const { createContentStore, projectPublicContent, ContentError } = require('./api/_content');
const { DEFAULT_LOCALE, resolveLocale, localizePublicContent, localizeDashboard } = require('./api/_content-locale');
const { RSS_PATH, buildNewsFeed } = require('./api/_rss');
const { OBS_PAGE_PATH, OBS_CONFIG_PATH, OBS_STATIC_FILES, OBS_IMPORT_ASSETS } = require('./api/_obs');
const { HARDWARE_PATH, HARDWARE_REFRESH_MS, createHardwareCache, fetchHardwareSnapshot } = require('./api/_hardware-check');
const {
  MUSIC_PATH, MUSIC_MEDIA_SOURCES, MUSIC_IMAGE_SOURCES, MUSIC_CACHE_CONTROL, MUSIC_ERROR_CACHE_CONTROL, createMusic,
} = require('./api/_music');
const RSS_TIMELINE_LIMIT = 100;
const QQ_GROUP_TTL_MS = 20 * 60_000;
const QQ_GROUP_REFRESH_MS = 120_000;
const PRIMARY_ORIGIN = 'https://vi.ramirinko.top';
const MIRROR_ORIGIN = 'https://vix.ramirinko.top';
const MIRROR_CONSOLE_ORIGIN = 'https://console.vi.ramirinko.top';
const HARNESS_ORIGIN = 'https://harness.ramirinko.top';
const TRAFFIC_ROUTES = new Set(['/api/traffic', '/api/traffic/events', '/api/traffic/history']);

const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

const STATIC_FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/styles.css': 'styles.css',
  '/app.js': 'app.js',
  '/assets/player.css': 'assets/player.css',
  '/assets/player-state.js': 'assets/player-state.js',
  ...OBS_STATIC_FILES,
};
const HTTP_MIRROR_TRACK_SOURCES = ['http://m701.music.126.net', 'http://m801.music.126.net'];
function musicMediaPolicy(httpMirror = false) {
  return `media-src 'self' ${[...MUSIC_MEDIA_SOURCES, ...(httpMirror ? HTTP_MIRROR_TRACK_SOURCES : [])].join(' ')}`;
}
// Soft navigation retains the CSP of the original document. Use the same policy on public routes.
function publicPagePolicy(extraAdminOrigin, httpMirror, allowFailoverProbe = false, allowMirrorAdmin = false, allowRepoApi = false) {
  const mirrorAdmin = allowMirrorAdmin ? [MIRROR_CONSOLE_ORIGIN] : [];
  const repoApi = allowRepoApi ? ['https://api.ramirinko.top'] : [];
  // The launcher page reads its signed release manifest from the R2 feed for the version strip.
  const releaseFeed = allowRepoApi ? ['https://dl.ramirinko.top'] : [];
  const images = ["'self'", 'data:', 'https://p.qlogo.cn', ...MUSIC_IMAGE_SOURCES, ...(extraAdminOrigin ? [extraAdminOrigin] : []), ...mirrorAdmin, ...repoApi];
  const connections = ["'self'", 'https://api.mymemory.translated.net', ...(extraAdminOrigin ? [extraAdminOrigin] : []), ...mirrorAdmin, ...(allowFailoverProbe ? [MIRROR_ORIGIN] : []), ...repoApi, ...releaseFeed];
  return `default-src 'none'; script-src 'self'; style-src 'self'; img-src ${images.join(' ')}; font-src 'self'; ${musicMediaPolicy(httpMirror)}; connect-src ${connections.join(' ')}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
}

const ADMIN_FILES = {
  '/': 'admin/index.html',
  '/admin': 'admin/index.html',
  '/admin/': 'admin/index.html',
  '/admin/index.html': 'admin/index.html',
  '/admin/admin.js': 'admin/admin.js',
  '/admin/admin.css': 'admin/admin.css',
  '/admin/danmaku.js': 'admin/danmaku.js',
  '/admin/rank-tags.js': 'admin/rank-tags.js',
  '/admin/feedback': 'admin/feedback.html',
  '/admin/feedback/': 'admin/feedback.html',
  '/admin/feedback.js': 'admin/feedback.js',
  '/admin/feedback.css': 'admin/feedback.css',
  '/admin/sponsors': 'admin/sponsors.html',
  '/admin/sponsors/': 'admin/sponsors.html',
  '/admin/sponsors.html': 'admin/sponsors.html',
  '/admin/sponsors.js': 'admin/sponsors.js',
  '/admin/sponsors.css': 'admin/sponsors.css',
  '/admin/login': 'admin/login.html',
  '/admin/login/': 'admin/login.html',
  '/admin/login.js': 'admin/login.js',
  '/admin/login.css': 'admin/login.css',
  '/admin/avatar.js': 'admin/avatar.js',
  '/admin/account.js': 'admin/account.js',
  '/admin/router.js': 'admin/router.js',
  '/admin/shell.js': 'admin/shell.js',
  '/admin/downloads.js': 'admin/downloads.js',
  '/admin/downloads-i18n.js': 'admin/downloads-i18n.js',
  '/assets/vendor/opencc-cn2t-1.4.2.js': 'assets/vendor/opencc-cn2t-1.4.2.js',
  '/admin/downloads.css': 'admin/downloads.css',
};
// 后台页面复用前台的 Barlow 字体和 Fluent 图标，只开放这几个文件。
const ADMIN_UI_ASSETS = [
  '/assets/ui/barlow-400-latin.woff2',
  '/assets/ui/barlow-700-latin.woff2',
  '/assets/ui/barlow-condensed-700-latin.woff2',
  '/assets/ui/barlow-condensed-900-latin.woff2',
  '/assets/ui/fluent.svg',
  '/assets/ui/vi-mark.webp',
  '/assets/site-topbar.css',
  '/assets/site-scrollbars.js',
  '/assets/site-scrollbars.css',
  '/assets/vendor/overlayscrollbars-2.17.0.min.js',
  '/assets/vendor/overlayscrollbars-2.17.0.min.css',
  '/assets/navigation.js',
  '/assets/feedback.css',
  '/assets/feedback.js',
  '/assets/player.css',
  '/assets/player.js',
  '/assets/failover-watch.css',
  '/assets/failover-watch.js',
  '/assets/i18n-failover-watch.js',
  '/assets/audio/loading.mp3',
];
const DANMAKU_WIDGET_ASSETS = ['danmaku.css', 'danmaku-mount.js', 'danmaku-renderer.js', 'danmaku.js',
  'danmaku-quote.css', 'danmaku-quote.js', 'danmaku-mentions.css', 'danmaku-mentions-input-guards.js',
  'danmaku-mentions.js', 'ohjingjing-avatar.webp', 'danmaku-running-whale.png',
  'danmaku-running-whale.LICENSE.txt',
  'danmaku-activity.js', 'danmaku-activity-view.js', 'danmaku-activity.css', 'danmaku-answer-links.js'].map(file => `/assets/${file}`);
for (const asset of [...ADMIN_UI_ASSETS, ...DANMAKU_WIDGET_ASSETS]) ADMIN_FILES[asset] = asset.slice(1);
for (const asset of ['site-widgets.css', 'traffic.js', 'traffic-history.js', 'i18n.js', 'i18n-pages.js', 'i18n-widgets.js']) {
  ADMIN_FILES[`/assets/${asset}`] = `assets/${asset}`;
}
for (const asset of OBS_IMPORT_ASSETS) ADMIN_FILES[asset] = OBS_STATIC_FILES[asset];
const ACCOUNT_PAGE_ASSETS = new Set(['/admin/admin.css', '/admin/login.js', '/admin/login.css', '/admin/avatar.js', ...ADMIN_UI_ASSETS, ...DANMAKU_WIDGET_ASSETS]);
const MAX_ADMIN_BODY = 768 * 1024;
const ADMIN_DANMAKU = '/api/admin/danmaku';
const COMMUNITY_RATINGS_PATH = '/api/admin/community-ratings';
const ADMIN_SESSION = '/api/admin/session';
const SESSION_EXCHANGE = `${ADMIN_SESSION}/exchange`;
const ADMIN_ACCOUNTS = '/api/admin/accounts';
const ADMIN_SPONSORS = '/api/admin/sponsors';
const ADMIN_SPONSOR_ACCOUNTS = `${ADMIN_SPONSORS}/accounts`;
const ADMIN_SPONSOR_PREVIEW = '/admin/sponsors/preview';
const SPONSORS_PATH = '/api/sponsors';
const SPONSOR_PNG_PREFIX = 'data:image/png;base64,';
const ACCOUNT_PASSWORD = '/api/admin/account/password';
const ACCOUNT_PROFILE = '/api/admin/account/profile';
const REGISTER_PATH = '/api/admin/register';
const MAX_PROFILE_BODY = 112 * 1024;
const REGISTRATION_WINDOW_MS = 15 * 60_000;
const REGISTRATION_IP_LIMIT = 8;
const MAX_REGISTRATIONS_IN_FLIGHT = 2;
const OWNER_ROLES = new Set(['owner']);
const EDITOR_ROLES = new Set(['owner', 'admin']);
const MODERATOR_ROLES = new Set(['owner', 'admin', 'moderator']);
const DANMAKU_SETTINGS_PATH = `${ADMIN_DANMAKU}/settings`;
const DANMAKU_SCHEDULED_PATH = `${ADMIN_DANMAKU}/scheduled`;
const DANMAKU_RANK_TAGS_PATH = `${ADMIN_DANMAKU}/rank-tags`;
const DANMAKU_APPEARANCE_PATH = `${ADMIN_DANMAKU}/appearance`;
const DANMAKU_INSPECTION_PATH = `${ADMIN_DANMAKU}/ai-inspection`;
const DANMAKU_PRESENCE_PATH = `${ADMIN_DANMAKU}/presence`;
const DANMAKU_MEMBER_REVIEW_PATH = `${ADMIN_DANMAKU}/review`;
const DANMAKU_WORD_REVIEW_PATH = `${ADMIN_DANMAKU}/word-review`;
const MIRROR_ENROLLMENT_PATH = `${ADMIN_DANMAKU}/mirror-enrollment`;
const MIRROR_DANMAKU_METHODS = new Map([
  [COMMUNITY_RATINGS_PATH, 'GET, POST'],
  [`${ADMIN_DANMAKU}/session`, 'GET'],
  [`${ADMIN_DANMAKU}/avatar`, 'GET'],
  [`${ADMIN_DANMAKU}/status`, 'GET'],
  [`${ADMIN_DANMAKU}/nonce`, 'GET'],
  [`${ADMIN_DANMAKU}/messages`, 'POST'],
  [MIRROR_ENROLLMENT_PATH, 'POST'],
]);
const RANK_TAGS_PAGE_SIZE = 20;
const SITE_DANMAKU_METHODS = new Map([
  [COMMUNITY_RATINGS_PATH, 'GET, POST'],
  [`${ADMIN_DANMAKU}/session`, 'GET'],
  [`${ADMIN_DANMAKU}/avatar`, 'GET'],
  [`${ADMIN_DANMAKU}/status`, 'GET'],
  [`${ADMIN_DANMAKU}/nonce`, 'GET'],
  [`${ADMIN_DANMAKU}/messages`, 'POST'],
  [DANMAKU_APPEARANCE_PATH, 'POST'],
  [`${ADMIN_DANMAKU}/mutes`, 'POST'],
  [`${ADMIN_DANMAKU}/community-votes`, 'GET, POST'],
  [DANMAKU_PRESENCE_PATH, 'POST'],
  [DANMAKU_MEMBER_REVIEW_PATH, 'POST'],
  [DANMAKU_WORD_REVIEW_PATH, 'GET, POST'],
]);
const DANMAKU_ROUTES = new Set([SEND_PATH, STREAM_PATH, RECENT_PATH, HISTORY_PATH, CONFIG_PATH, STATUS_PATH, LIKE_PATH, NONCE_PATH, COMMUNITY_VOTES_PATH, MENTIONS_PATH, LINK_REVIEW_PATH]);
const isPublicDanmakuRoute = pathname => DANMAKU_ROUTES.has(pathname) || AVATAR_PATH.test(pathname);

function isObsDanmakuSurface(query) {
  const params = new URLSearchParams(query);
  return ['surface', 'screen'].some(key => params.getAll(key).includes('obs'));
}

// Launcher admin routes are the only launcher endpoints that accept a query string. Parse it
// against an explicit allowlist: unknown names, duplicates and oversized values are rejected
// instead of being silently ignored.
function parseLauncherAdminQuery(query, allowed) {
  const values = {};
  const seen = new Set();
  for (const [key, value] of new URLSearchParams(query)) {
    if (!allowed.includes(key) || seen.has(key) || value.length > 128) return null;
    seen.add(key);
    values[key] = value;
  }
  return values;
}

function servePublicDanmaku(danmaku, req, res, pathname, browserListener) {
  return danmaku.handle(req, res, pathname, browserListener).catch(error => {
    console.error('Danmaku request failed:', error.code || error.name);
    if (res.headersSent) res.destroy();
    else if (!res.destroyed) sendJson(res, 503, { error: '弹幕暂时不可用' }, { Connection: 'close' });
  });
}

const SITE_NOTICES_PATH = '/api/site-notices';
const ADMIN_FEEDBACK_ROUTE = /^\/api\/admin\/(?:site-notices|feedback(?:\/[a-f0-9-]{36}\/reply)?)$/;
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

// 静态资源缓存策略：no-cache + ETag 协商缓存。
// 旧版本是 public max-age=3600 强缓存，导致发版后普通刷新仍读旧的 CSS/JS，
// 必须清 Cookie/站点数据才看到改动。改成协商缓存后：未改动 304（省流量），
// 改动后 URL 版本号变化 + 内容 ETag 变化，普通刷新即可拿到最新文件。
function staticCacheHeaders(stat, full) {
  const etag = '"' + crypto.createHash('md5')
    .update(full + ':' + stat.mtimeMs + ':' + stat.size)
    .digest('hex') + '"';
  return {
    'Cache-Control': 'no-cache, must-revalidate',
    ETag: etag,
    'Last-Modified': stat.mtime.toUTCString(),
  };
}

function notModified(res, headers) {
  res.writeHead(304, headers);
  res.end();
}
function sendJson(res, status, obj, headers = {}, req = null) {
  let body = Buffer.from(JSON.stringify(obj), 'utf8');
  const accepted = req?.headers['accept-encoding'] || '';
  const gzip = accepted.split(',').some(part => {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    const q = params.find(p => p.trim().startsWith('q='));
    return name.trim() === 'gzip' && (q === undefined || Number(q.trim().slice(2)) > 0);
  });
  if (body.length >= 1024 && gzip) {
    body = gzipSync(body);
    headers = { ...headers, 'Content-Encoding': 'gzip' };
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(req ? { Vary: 'Accept-Encoding' } : {}),
    ...headers,
  });
  res.end(body);
}

// Include the resource mtime so a refreshed page cannot stay on stale assets.
function fingerprintHtml(html) {
  return html.replace(
    /(["'])(\/[^"'#?]+\.(?:css|js|svg|png|jpe?g|webp|ico|woff2))(#[^"']*)?\1/gi,
    (match, quote, ref, fragment = '') => {
      const abs = path.join(ROOT, ref.slice(1));
      try {
        const st = fs.statSync(abs);
        return quote + ref + '?v=' + st.mtimeMs + fragment + quote;
      } catch (_) {
        return match;
      }
    }
  );
}

function serveHtml(res, filePath, req, headers = {}, renderPage) {
  const full = path.join(ROOT, filePath);
  fs.readFile(full, 'utf8', (err, raw) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const html = fingerprintHtml(renderPage ? renderPage(raw) : raw);
    const body = Buffer.from(html, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache, must-revalidate',
      ...headers,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

function serveMusicPlaylist(req, res, read) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
  return Promise.resolve().then(read).then(({ payload, ok }) => {
    if (!res.destroyed) sendJson(res, 200, payload, { 'Cache-Control': ok ? MUSIC_CACHE_CONTROL : MUSIC_ERROR_CACHE_CONTROL }, req);
  }, error => {
    console.error('Music playlist request failed:', error.code || error.name);
    if (!res.destroyed) sendJson(res, 200, { name: '', tracks: [], fetchedAt: null, error: 'upstream_unavailable' }, { 'Cache-Control': MUSIC_ERROR_CACHE_CONTROL });
  });
}

// A single byte range is enough for progressive MP3 playback and seeking.
function audioByteRange(header, size) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!range || (!range[1] && !range[2])) return null;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = Math.min(size - 1, range[1] && range[2] ? Number(range[2]) : size - 1);
  if (!Number.isSafeInteger(start) || start >= size || end < start) return { unsatisfied: true };
  return { start, end };
}

function streamFile(res, full, region) {
  const stream = fs.createReadStream(full, region);
  res.once('close', () => stream.destroy());
  stream.once('error', () => res.destroy());
  stream.pipe(res);
}

function serveStatic(res, filePath, req, extraHeaders = {}) {
  const scope = filePath.startsWith('assets/') ? path.join(ROOT, 'assets')
    : filePath.startsWith('data/') ? path.join(ROOT, 'data') : ROOT;
  const full = path.resolve(ROOT, filePath);
  const relative = path.relative(scope, full);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(full, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const ext = path.extname(full).toLowerCase();
    const cache = staticCacheHeaders(stat, full);
    if (filePath.startsWith('assets/')) cache['Cache-Control'] = 'public, max-age=86400, stale-while-revalidate=300';
    const inm = req.headers['if-none-match'];
    const ims = req.headers['if-modified-since'];
    if (inm && inm === cache.ETag) return notModified(res, { ...cache, ...extraHeaders });
    if (!inm && ims && new Date(ims).getTime() >= Math.floor(stat.mtimeMs / 1000) * 1000) {
      return notModified(res, { ...cache, ...extraHeaders });
    }

    const headers = Object.assign({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    }, cache, extraHeaders);
    if (ext === '.mp3') {
      headers['Accept-Ranges'] = 'bytes';
      const ifRange = req.headers['if-range'];
      if (req.method === 'GET' && (!ifRange || ifRange === cache.ETag || ifRange === cache['Last-Modified'])) {
        const range = audioByteRange(req.headers.range, stat.size);
        if (range?.unsatisfied) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}`, 'Accept-Ranges': 'bytes' });
          return res.end();
        }
        if (range) {
          headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
          headers['Content-Length'] = range.end - range.start + 1;
          res.writeHead(206, headers);
          return streamFile(res, full, range);
        }
      }
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    streamFile(res, full);
  });
}
function parseLoopbackOrigin(host) {
  try { return new URL(`http://${host}`); } catch { return null; }
}

function adminRequestBlock(req, publicOrigin, apiRoute, allowOpaqueSameOrigin = false) {
  const peer = req.socket.remoteAddress;
  if (peer !== '127.0.0.1' && peer !== '::1' && peer !== '::ffff:127.0.0.1') return 'untrusted_peer';
  const host = (req.headers.host || '').toLowerCase();
  const local = LOOPBACK_HOST.test(host) && Boolean(parseLoopbackOrigin(host));
  const knownHost = publicOrigin && host === publicOrigin.host;
  const proxied = knownHost && req.headers['x-forwarded-proto'] === 'https';
  if (!local && !proxied) return knownHost ? 'https_forwarding_required' : 'unrecognized_host';
  const site = req.headers['sec-fetch-site'];
  // Normal navigation can arrive from another site. API reads/writes cannot.
  if (apiRoute && site && site !== 'same-origin' && site !== 'none') return 'cross_site_api_request';
  if (!req.headers.origin) return null;
  if (req.headers.origin === 'null') return allowOpaqueSameOrigin && site === 'same-origin' ? null : 'origin_mismatch';
  try { return req.headers.origin === (proxied ? publicOrigin.origin : new URL(`http://${host}`).origin) ? null : 'origin_mismatch'; }
  catch { return 'origin_mismatch'; }
}

function diagnosticRoute(pathname) {
  if (pathname === ADMIN_SESSION) return 'session';
  if (pathname === SESSION_EXCHANGE) return 'session_exchange';
  if (pathname === REGISTER_PATH) return 'register';
  if (pathname === ACCOUNT_PROFILE) return 'account_profile';
  if (pathname === ACCOUNT_PASSWORD) return 'account_password';
  if (pathname.startsWith('/api/admin/account')) return 'accounts';
  if (pathname.startsWith('/api/admin/content')) return 'content';
  if (pathname.startsWith(ADMIN_SPONSORS)) return 'sponsors';
  if (pathname.startsWith(`${ADMIN_DANMAKU}/`)) return 'danmaku';
  if (ADMIN_FEEDBACK_ROUTE.test(pathname)) return 'feedback';
  if (pathname === ADMIN_DOWNLOADS || ADMIN_DOWNLOAD.test(pathname)) return 'downloads';
  if (ADMIN_FILES[pathname]?.endsWith?.('.html')) return pathname.startsWith('/admin/login') ? 'login_page' : 'console_page';
  return 'other';
}

function httpsAdminOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value) throw new Error('后台域名必须是完整的 HTTPS 源站地址');
  return url;
}

function proxiedAdminTls(req, publicOrigin) {
  return Boolean(publicOrigin && req.headers.host?.toLowerCase() === publicOrigin.host &&
    req.headers['x-forwarded-proto'] === 'https');
}

function adminClientKey(req, proxied) {
  // The loopback Nginx proxy overwrites X-Real-IP on the admin virtual host.
  const forwarded = req.headers['x-real-ip'];
  if (proxied && typeof forwarded === 'string' && isIP(forwarded)) return forwarded;
  return req.socket.remoteAddress;
}

function readJson(req, maxBytes = MAX_ADMIN_BODY) {
  const type = req.headers['content-type'] || '';
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type) ||
      (req.headers['content-encoding'] && req.headers['content-encoding'].toLowerCase() !== 'identity')) {
    throw new ContentError(415, '请使用未压缩的 application/json');
  }
  if (Number(req.headers['content-length']) > maxBytes) throw new ContentError(413, '内容过大');
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        req.pause();
        reject(new ContentError(413, '内容过大'));
      } else chunks.push(chunk);
    });
    req.on('aborted', () => reject(new ContentError(400, '请求已断开')));
    req.on('error', reject);
    req.on('end', () => {
      try { resolve(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))); }
      catch { reject(new ContentError(400, 'JSON 格式有误')); }
    });
  });
}

function serveSponsorAvatar(req, res, avatar, headers = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { ...headers, Allow: 'GET, HEAD' });
  }
  if (!avatar?.startsWith(SPONSOR_PNG_PREFIX)) return sendJson(res, 404, { error: '没有这个头像' }, headers);
  const etag = `"${crypto.createHash('sha256').update(avatar).digest('hex')}"`;
  const responseHeaders = { 'Cache-Control': 'no-cache', ...headers, ETag: etag, 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, responseHeaders);
    return res.end();
  }
  const image = Buffer.from(avatar.slice(SPONSOR_PNG_PREFIX.length), 'base64');
  res.writeHead(200, { ...responseHeaders, 'Content-Type': 'image/png', 'Content-Length': image.length });
  res.end(req.method === 'HEAD' ? undefined : image);
}

function contentReply(res, result) {
  return sendJson(res, 200, { content: result.content, updatedAt: result.updatedAt }, { ETag: result.etag });
}

function matchesIfNoneMatch(req, etag) {
  return (req.headers['if-none-match'] || '').split(',').some(value => {
    const tag = value.trim();
    return tag === '*' || tag.replace(/^W\//, '') === etag;
  });
}

function serveNewsFeed(req, res, timeline, publicOrigin, locale) {
  // Configured HTTPS origin in production; use the actual listener for a local preview.
  const address = req.socket.localAddress;
  const host = address.includes(':') ? `[${address}]` : address;
  const body = buildNewsFeed(timeline.slice(0, RSS_TIMELINE_LIMIT), publicOrigin || `http://${host}:${req.socket.localPort}`, locale);
  const etag = '"' + crypto.createHash('sha256').update(body).digest('hex') + '"';
  const headers = { 'Cache-Control': 'public, max-age=120', 'Content-Language': locale, ETag: etag };
  if (matchesIfNoneMatch(req, etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, {
    ...headers,
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function createSiteServers({
  runtimeDir = path.resolve(process.env.TRACKER_RUNTIME_DIR || path.join(ROOT, '.runtime')),
  store = createContentStore({ filePath: path.join(runtimeDir, 'content.json') }),
  dashboard = createDashboard({
    progressHistoryPath: path.join(runtimeDir, 'progress-history.json'),
    cachePath: path.join(runtimeDir, 'github-stats.json'),
  }),
  githubRefreshTickMs = 0,
  adminToken = process.env.ADMIN_TOKEN || '',
  adminSecondaryToken = process.env.ADMIN_SECONDARY_TOKEN || '',
  adminOrigin = process.env.TRACKER_ADMIN_ORIGIN || '',
  accountOrigin = process.env.TRACKER_ACCOUNT_ORIGIN || '',
  consoleOrigin = process.env.TRACKER_CONSOLE_ORIGIN || '',
  launcherCatalogPath = process.env.TRACKER_LAUNCHER_CATALOG || '',
  launcherStorageRoot = process.env.TRACKER_LAUNCHER_STORAGE || '',
  accounts = null,
  repositoryImages = null,
  qqGroupCounts = null,
  logAdminDiagnostic = entry => console.warn(JSON.stringify(entry)),
  publicOrigin = process.env.TRACKER_PUBLIC_ORIGIN || '',
  danmakuRelayKey = process.env.TRACKER_DANMAKU_RELAY_KEY || '',
  danmakuDeviceCookieDomain = process.env.TRACKER_DANMAKU_DEVICE_COOKIE_DOMAIN || '',
  danmakuInspectionOptions = {},
  danmakuWebSearchOptions = {}, danmakuGuestBotQuota = true,
  harnessOrigin = HARNESS_ORIGIN,
  danmakuHarnessOptions = {},
  now = Date.now,
  music = createMusic({ now }),
  hardwareCache,
  mirrorTraffic = process.env.TRACKER_MIRROR_TRAFFIC_URL ? createMirrorTraffic({
    url: process.env.TRACKER_MIRROR_TRAFFIC_URL,
    filePath: path.join(runtimeDir, 'mirror-traffic-cache.json'),
    realtime: true,
  }) : null,
  traffic,
} = {}) {
  const legacyAdmin = httpsAdminOrigin(adminOrigin);
  const accountPublic = httpsAdminOrigin(accountOrigin);
  const consolePublic = httpsAdminOrigin(consoleOrigin);
  if (Boolean(accountPublic) !== Boolean(consolePublic) || (accountPublic && !accounts)) {
    throw new Error('账号站和控制台需启用账号系统并同时配置');
  }
  const adminOrigins = [legacyAdmin, accountPublic, consolePublic].filter(Boolean);
  if (new Set(adminOrigins.map(origin => origin.host)).size !== adminOrigins.length) {
    throw new Error('账号站、控制台和旧后台需要不同的主机名');
  }
  const adminPublic = consolePublic || legacyAdmin;
  if (adminPublic && !accounts && !adminToken) throw new Error('公网后台必须设置 HTTPS 源站地址和 ADMIN_TOKEN');
  const auth = createAdminAuth({
    tokens: [adminToken, adminSecondaryToken].filter(Boolean), now, accounts,
    sessionFile: accounts ? path.join(runtimeDir, 'account-sessions.json') : undefined,
  });
  const adminNonces = createDanmakuNonces({ now });
  // One account may hold at most two launcher admin review streams at a time.
  const launcherAdminStreams = new Map();
  const MAX_LAUNCHER_ADMIN_STREAMS = 2;
  const registrationsByIp = new Map();
  let registrationsInFlight = 0;
  const feedback = createFeedback({ filePath: path.join(runtimeDir, 'site-feedback.json'), now, readJson, sendJson });
  const communityRatings = createCommunityRatingsStore({
    filePath: path.join(runtimeDir, 'community-ratings.json'),
    now,
  });
  const communityRatingWriteWindows = new Map();
  const downloads = createDownloads({ runtimeDir, now, sendJson, publicOrigin, readJson });
  const sponsorStore = createSponsors({
    filePath: path.join(runtimeDir, 'sponsors.json'),
    accountExists: id => Boolean(accounts?.get(id)),
  });
  const rankGrants = createRankGrants({
    filePath: path.join(runtimeDir, 'danmaku-rank-grants.json'),
    accountExists: id => Boolean(accounts?.get(id)),
  });
  const danmakuAppearance = createDanmakuAppearance({ filePath: path.join(runtimeDir, 'danmaku-appearance.json') });
  let rankReadFailed = false;
  async function rankTagsFor(account, sponsor) {
    try {
      const grants = await rankGrants.get(account.id);
      rankReadFailed = false;
      return allowedRankTags(account.role, sponsor, grants);
    } catch (error) {
      if (!rankReadFailed) console.error('Cannot read danmaku rank grants:', error.code || error.name);
      rankReadFailed = true;
      return builtinRankTags(account.role, sponsor);
    }
  }
  async function launcherRankTagsFor(account, sponsor) {
    try {
      const grants = await rankGrants.get(account.id);
      return allowedRankTags(account.role, sponsor, grants);
    } catch (error) {
      if (!rankReadFailed) console.error('Cannot read launcher rank grants:', error.code || error.name);
      rankReadFailed = true;
      return builtinRankTags(account.role, sponsor);
    }
  }
  async function grantAccountBundle(bundleId, { accountId, recordId } = {}, assertAuthorized = () => {}) {
    const bundle = ACCOUNT_BUNDLES[bundleId];
    if (!bundle) throw new ContentError(400, '无效的账号权益捆绑包');
    const status = await rankGrants.grantBundle(bundleId, { accountId, recordId }, assertAuthorized);
    await danmakuAppearance.activateBundleDefault(accountId, bundle.defaultColor, assertAuthorized);
    return status;
  }
  async function grantLauncherBundle(bundleId, request, assertAuthorized) {
    const status = await grantAccountBundle(bundleId, request, assertAuthorized);
    const bundles = await rankGrants.getBundles(request.accountId);
    if (!bundles.includes(bundleId)) throw new ContentError(503, '账号权益捆绑包发放未完成');
    if (bundleId !== 'vice-city') return { status, bundle: bundleId };
    const appearance = await danmakuAppearance.get(request.accountId);
    return { status, bundle: bundleId, appearance: { ...appearance, ownsViceCityPink: true } };
  }
  async function accountAppearanceForDanmaku(accountId) {
    const [appearance, bundles] = await Promise.all([
      danmakuAppearance.get(accountId),
      rankGrants.getBundles(accountId),
    ]);
    return { ...appearance, ownsViceCityPink: bundles.includes('vice-city') };
  }
  let sponsorReadFailed = false;
  async function isSponsor(accountId) {
    try {
      const { sponsors } = await sponsorStore.read();
      sponsorReadFailed = false;
      return sponsors.some(sponsor => sponsor.accountId === accountId);
    } catch (error) {
      if (!sponsorReadFailed) console.error('Cannot read sponsor eligibility:', error.code || error.name);
      sponsorReadFailed = true;
      return false;
    }
  }
  const publicSite = publicOrigin ? new URL(publicOrigin) : null;
  const deviceHosts = [publicSite, accountPublic, consolePublic].filter(Boolean);
  const publicHost = publicSite?.hostname;
  const domain = danmakuDeviceCookieDomain.trim().toLowerCase().replace(/^\./, '') ||
    (publicSite?.protocol === 'https:' && accountPublic?.hostname.endsWith(`.${publicHost}`) &&
      consolePublic?.hostname.endsWith(`.${publicHost}`) ? publicHost : '');
  if (domain && (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain) || !publicSite ||
      deviceHosts.some(host => host.protocol !== 'https:' || (host.hostname !== domain && !host.hostname.endsWith(`.${domain}`))))) {
    throw new Error('设备 Cookie 域名必须同时匹配公共站、账号站与控制台的 HTTPS 域名');
  }
  async function getPublishedSponsors() {
    const { sponsors } = await sponsorStore.read();
    return sponsors.flatMap(({ id, accountId, message }) => {
      const profile = accounts?.getProfile(accountId);
      return profile ? [{
        id,
        nickname: profile.nickname || '未设置昵称',
        avatar: profile.avatar ? `${SPONSORS_PATH}/${id}/avatar` : '',
        message,
      }] : [];
    });
  }

  function getPublishedContent() {
    const { content, updatedAt, etag } = store.read();
    const published = projectPublicContent(content);
    if (qqGroupCounts) {
      const groups = published.community.groups;
      const counts = qqGroupCounts.read(groups);
      for (const group of groups) {
        const count = counts.get(group.number);
        if (count) group.occupancy = count;
      }
    }
    return { content: published, updatedAt, revision: etag };
  }

  const siteMaintenance = createPublicSiteMaintenance({ publicationFile: process.env.TRACKER_PUBLIC_MAINTENANCE_FILE ||
    path.join(runtimeDir, 'public-maintenance', 'site-maintenance-public.json'), now });
  const readSiteFacts = createDanmakuSiteFacts({
    readContent: () => publicContentResponse(getPublishedContent(), now()).payload,
    readDashboard: () => dashboard.get(store.read().content, { recordHistory: false }),
    readNotices: feedback.readPublicNotices,
    readSponsors: async () => ({ sponsors: await getPublishedSponsors() }),
    readHardware: () => hardwareCache?.read(),
    readDownloads: downloads.listPublishedMetadata,
    async readTraffic() {
      const summary = await traffic?.readSnapshot?.();
      if (!summary) return null;
      const scope = traffic.describe?.(false);
      return { online: summary.online, totalVisits: summary.totalVisits, scope: scope?.scope, peerFresh: scope?.peerFresh };
    },
    readMusic: () => music.readPublishedStats?.(), readMaintenance: siteMaintenance.read, now,
  });
  const webSearch = createDanmakuWebSearch({ now, ...danmakuWebSearchOptions });
  const harnessUrl = accounts && harnessOrigin ? httpsAdminOrigin(harnessOrigin) : null;
  if (harnessUrl && (adminOrigins.some(origin => origin.host === harnessUrl.host) || publicSite?.host === harnessUrl.host)) {
    throw new Error('Harness 需要独立的 HTTPS 主机名');
  }
  if (traffic === undefined) {
    const additionalOrigins = [...new Set([adminPublic?.origin, harnessUrl?.origin].filter(origin => origin && origin !== publicOrigin))];
    const sharedCookieDomain = publicOrigin === PRIMARY_ORIGIN && additionalOrigins.length &&
      additionalOrigins.every(origin => origin === MIRROR_CONSOLE_ORIGIN || origin === HARNESS_ORIGIN) ? 'ramirinko.top' : '';
    traffic = createTrafficHandler({ filePath: path.join(runtimeDir, 'traffic.json'), publicOrigin, additionalOrigins, sharedCookieDomain,
      mergeSnapshot: mirrorTraffic?.merge, peerFresh: mirrorTraffic?.isFresh });
  }
  const harnessSettings = harnessUrl ? createDanmakuHarnessSettings({ runtimeDir, now, ...danmakuHarnessOptions }) : null;
  const harnessRuns = harnessUrl ? createDanmakuHarnessRuns({ runtimeDir, now }) : null;
  const danmakuLinkRules = createDanmakuLinkRules({ filePath: path.join(runtimeDir, 'danmaku-link-rules.json'), now });
  const danmakuLinkRuleAudit = createDanmakuLinkRuleAudit({ filePath: path.join(runtimeDir, 'danmaku-link-rule-audit', 'danmaku-link-rule-audit.jsonl'), now });
  const presence = createDanmakuPresence({ now });
  const inspection = createSiteDanmakuInspection({
    runtimeDir, now, publicOrigin,
    getFacts: () => publicSiteFacts(store.read()),
    getSiteFacts: readSiteFacts,
    searchSiteFacts: webSearch.search,
    suggestPage: suggestDanmakuPage, harnessSettings, harnessRuns, linkRules: danmakuLinkRules, linkRuleAudit: danmakuLinkRuleAudit,
    ...danmakuInspectionOptions,
  });
  const danmaku = createDanmaku({
    publicOrigin, relayKey: danmakuRelayKey, deviceCookieDomain: domain, readJson, sendJson, now,
    presence, inspection,
    getAccountAppearance: id => accountAppearanceForDanmaku(id).catch(() => undefined),
    guestBotQuotaDir: danmakuGuestBotQuota ? path.join(runtimeDir, 'guest-bot-quota') : undefined,
    getAccountOrigin() { return accountPublic?.origin ?? null; },
    muteFile: path.join(runtimeDir, 'danmaku-mutes.json'),
    communityMuteFile: path.join(runtimeDir, 'danmaku-community-mutes.json'),
    historyFile: path.join(runtimeDir, 'danmaku-history.jsonl'),
    wordFile: path.join(runtimeDir, 'danmaku-words.json'),
    settingsFile: path.join(runtimeDir, 'danmaku-settings.json'),
    scheduledFile: path.join(runtimeDir, 'danmaku-scheduled.json'),
    reviewFile: path.join(runtimeDir, 'danmaku-word-review', 'review.json'), linkRules: danmakuLinkRules,
    getAdminOrigin: advertisedAdminOrigin,
  });
  let rechecking = false, lastRecheckAt = -Infinity;
  const harnessResponse = (body, status = 200, headers) => ({ status, body, headers });
  const harnessConsole = harnessUrl ? createDanmakuHarnessConsole({ origin: harnessUrl.origin, accounts, runtimeDir, now,
    readJson, sendJson, isAccountBlocked: (id, req) => danmaku.isManagementAccountMuted(id) || danmaku.isDeviceMuted(req),
    renderHome: (html, req) => fingerprintHtml(renderSiteOrigin(html, req)),
    homeHeaders: req => danmaku.issueBrowserDevice(req, harnessUrl),
    handleWidget(req, res, { pathname, query, clientKey, headers, getIdentity, nonceScope }) {
      if (TRAFFIC_ROUTES.has(pathname)) return site.serveTraffic(req, res, pathname);
      if (isPublicDanmakuRoute(pathname)) {
        return servePublicDanmaku(danmaku, req, res, pathname, {
          origin: harnessUrl.origin, clientAddress: clientKey, adminOrigin: harnessUrl.origin,
          getModeratorRole: () => getIdentity()?.role,
          publicOnly: isObsDanmakuSurface(query),
        });
      }
      // Only Harness's independently verified owner session can authorize this UI subset.
      return handleAdminDanmaku(req, res, pathname, query, clientKey, headers, null, { getIdentity, nonceScope });
    },
    async handleApi({ pathname, method, searchParams, body, ifMatch, identity }) {
      try {
        const configRoute = /^\/api\/harness\/config(?:\/(inspection|reply))?$/u.exec(pathname);
        if (configRoute && (method === 'GET' || method === 'PUT')) {
          const scope = configRoute[1];
          let snapshot;
          if (method === 'PUT') {
            if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(body, 'settings') ||
                Object.keys(body).some(key => !['settings', 'custom'].includes(key))) {
              return harnessResponse({ code: 'invalid_settings' }, 400);
            }
            snapshot = await harnessSettings.write(body.settings, ifMatch, body.custom, scope);
            if (snapshot.changed) {
              await inspection.providerChanged();
              await harnessRuns.record({ id: crypto.randomUUID(), channel: scope ?? 'inspection', trigger: 'manual', status: 'tested',
                code: 'settings_changed', at: now() }).catch(() => {});
            }
          } else snapshot = await harnessSettings.read(scope);
          const { etag, changed: _changed, ...settings } = snapshot;
          return harnessResponse(settings, 200, { ETag: etag });
        }
        if (pathname === '/api/harness/link-rules') {
          if (method === 'GET') {
            if (searchParams.get('view') === 'audit') {
              const limitText = searchParams.get('limit');
              if (searchParams.getAll('view').length !== 1 || searchParams.getAll('limit').length > 1 ||
                  [...searchParams.keys()].some(key => !['view', 'limit'].includes(key)) ||
                  (limitText !== null && !/^[1-9]\d{0,3}$/u.test(limitText))) {
                return harnessResponse({ code: 'invalid_link_rule_audit_query' }, 400);
              }
              const limit = limitText === null ? undefined : Number(limitText);
              if (limit !== undefined && limit > 2000) return harnessResponse({ code: 'invalid_link_rule_audit_query' }, 400);
              return harnessResponse({ events: await danmakuLinkRuleAudit.list(limit === undefined ? undefined : { limit }) });
            }
            const snapshot = await danmakuLinkRules.readWithEtag();
            return harnessResponse(snapshot.document, 200, { ETag: snapshot.etag });
          }
          if (method === 'POST' || method === 'PATCH') {
            if (!body || typeof body !== 'object' || Array.isArray(body) ||
                Object.keys(body).some(key => !['host', 'bucket'].includes(key)) ||
                typeof body.host !== 'string' || !['allow', 'deny'].includes(body.bucket) || !ifMatch) {
              return harnessResponse({ code: 'invalid_link_rule' }, 400);
            }
            const before = await danmakuLinkRules.readWithEtag();
            const priorBucket = before.document.allow.some(rule => rule.host === normalizePublicHost(body.host)) ? 'allow' :
              before.document.deny.some(rule => rule.host === normalizePublicHost(body.host)) ? 'deny' : null;
            const result = method === 'POST'
              ? await danmakuLinkRules.add(body.host, body.bucket, { ifMatch })
              : await danmakuLinkRules.move(body.host, body.bucket, { ifMatch });
            if (result.changed) {
              const isMove = method === 'PATCH' && priorBucket && priorBucket !== result.bucket;
              await danmakuLinkRuleAudit.append({
                action: isMove ? 'move' : 'add', source: 'manual', actorSubject: identity?.id,
                host: result.host, ...(isMove && { fromBucket: priorBucket }), toBucket: result.bucket,
              });
            }
            return harnessResponse(result, 200, { ETag: (await danmakuLinkRules.readWithEtag()).etag });
          }
          if (method === 'DELETE') {
            const host = searchParams.get('host'), bucket = searchParams.get('bucket');
            if (!host || !['allow', 'deny'].includes(bucket) || !ifMatch) return harnessResponse({ code: 'invalid_link_rule' }, 400);
            const result = await danmakuLinkRules.remove(host, bucket, { ifMatch });
            if (result.changed) await danmakuLinkRuleAudit.append({
              action: 'remove', source: 'manual', actorSubject: identity?.id, host: result.host, fromBucket: result.bucket,
            });
            return harnessResponse(result, 200, { ETag: (await danmakuLinkRules.readWithEtag()).etag });
          }
          return harnessResponse({ code: 'not_found' }, 404);
        }
        if (pathname === '/api/harness/status' && method === 'GET') {
          const [status, totals] = await Promise.all([inspection.harnessStatus(), harnessRuns.summary()]);
          const channels = Object.fromEntries(Object.entries(status).map(([lane, value]) => [lane, { ...value, provider: value.profile }]));
          return harnessResponse({ channels, totals });
        }
        if (pathname === '/api/harness/history' && method === 'GET') {
          const channel = searchParams.get('channel') || 'reply';
          if (!['reply', 'inspection'].includes(channel)) return harnessResponse({ code: 'invalid_channel' }, 400);
          const filter = { channel, limit: searchParams.get('limit') || '40', before: searchParams.get('before'), state: searchParams.get('state'),
            locale: searchParams.get('locale') };
          const id = searchParams.get('id');
          const page = id ? { rows: [await harnessRuns.get(id, channel)].filter(Boolean), nextCursor: null } : await harnessRuns.list(filter);
          const entries = page.rows.map(row => {
            if (row.channel !== 'reply') {
              const original = row.messageId && row.action
                ? danmaku.harnessModerationMessage?.(row.messageId) ?? danmaku.harnessPublicMessage(row.messageId)
                : row.messageId && row.status !== 'allowed' && row.status !== 'tested'
                  ? danmaku.harnessPublicMessage(row.messageId) : undefined;
              const snapshot = original ?? (row.status === 'rejected' && inspection.getRejectedMessage(row.messageId));
              return { ...row, elapsedMs: row.totalMs,
                ...(snapshot?.id === row.messageId && { originalMessage: snapshot.text }) };
            }
            const source = row.messageId && danmaku.harnessPublicMessage(row.messageId);
            const reply = row.replyId && danmaku.harnessPublicMessage(row.replyId);
            const shown = reply?.kind === 'ai' && reply.replyTo === row.messageId;
            return { ...row, elapsedMs: row.totalMs, ...(source && !source.kind && { question: source.text }),
              ...(shown && { answer: reply.text, citations: reply.citations }) };
          });
          return harnessResponse({ entries, nextCursor: page.nextCursor });
        }
        if (pathname === '/api/harness/test' && method === 'POST') {
          if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(body, 'channel') ||
              !['reply', 'inspection'].includes(body.channel) || !Object.hasOwn(body, 'settings') ||
              Object.keys(body).some(key => !['channel', 'settings', 'custom'].includes(key))) return harnessResponse({ code: 'invalid_settings' }, 400);
          const result = await harnessSettings.test(body.channel, body.settings, inspection.healthDsh, body.custom, ifMatch);
          await harnessRuns.record({ id: crypto.randomUUID(), channel: body.channel, trigger: 'test', status: result.ok ? 'tested' : 'failed',
            at: now(), totalMs: result.elapsedMs, code: result.code }).catch(() => {});
          return harnessResponse(result);
        }
        if (pathname === '/api/harness/recheck' && method === 'POST') {
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
              typeof body.id !== 'string' || !DANMAKU_ID.test(body.id)) return harnessResponse({ code: 'invalid_sample' }, 400);
          if (rechecking || now() - lastRecheckAt < 5000) return harnessResponse({ code: 'test_busy' }, 429);
          const original = await harnessRuns.get(body.id, 'inspection');
          if (!original?.messageId || !danmaku.harnessPublicMessage(original.messageId)) return harnessResponse({ code: 'sample_unavailable' }, 409);
          rechecking = true;
          const started = lastRecheckAt = now();
          try {
            const result = await inspection.previewReview(original.messageId);
            await harnessRuns.record({ id: crypto.randomUUID(), requestId: body.id, channel: 'inspection', trigger: 'manual', status: 'tested',
              at: now(), totalMs: now() - started, code: result.code }).catch(() => {});
            return harnessResponse(result);
          } finally { rechecking = false; }
        }
        return harnessResponse({ code: 'not_found' }, 404);
      } catch (error) {
        if (error instanceof LinkRulesError && [400, 409, 412, 503].includes(error.status)) {
          return harnessResponse({ code: error.code }, error.status);
        }
        if ([400, 409, 412, 429, 503].includes(error?.status) && /^[a-z][a-z0-9_]{0,39}$/u.test(error?.code ?? '')) {
          return harnessResponse({ code: error.code }, error.status);
        }
        return harnessResponse({ code: 'unavailable' }, 503);
      }
    },
  }) : null;
  // The homepage loads the account avatar from this origin, so its CSP allows it as an image source.
  function advertisedAdminOrigin(req) {
    if (adminPublic) return publicSite?.protocol === 'https:' ? adminPublic.origin : null;
    // Local development: advertise only the loopback admin listener on the site's host.
    const address = admin.address();
    const host = req.headers.host || '';
    if (publicSite || !address || !LOOPBACK_HOST.test(host) || !LOOPBACK_HOST.test(address.address === '::1' ? '[::1]' : address.address)) return null;
    return `http://${new URL(`http://${host}`).hostname}:${address.port}`;
  }

  function danmakuCors(req, pathname) {
    const supplied = req.headers.origin;
    const fromMirror = supplied === MIRROR_ORIGIN;
    const method = (fromMirror ? MIRROR_DANMAKU_METHODS : SITE_DANMAKU_METHODS).get(pathname);
    if (!supplied || !method) return null;
    const requestedMethod = req.method === 'OPTIONS' ? req.headers['access-control-request-method'] : req.method;
    if (!method.split(', ').includes(requestedMethod)) return null;
    // Validate the admin listener and peer independently of the website's Origin header.
    const trustedListener = !adminRequestBlock({ socket: req.socket, headers: { host: req.headers.host, 'x-forwarded-proto': req.headers['x-forwarded-proto'] } }, adminPublic, true);
    if (!trustedListener || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-site')) return null;
    if (fromMirror) {
      if (!accounts || !proxiedAdminTls(req, consolePublic)) return null;
      if (pathname === `${ADMIN_DANMAKU}/nonce` && req.url !== `${pathname}?action=send`) return null;
      // Enrollment uses a safelisted POST and never allows CORS preflight.
      if (pathname === MIRROR_ENROLLMENT_PATH && req.method !== 'POST') return null;
    } else if (adminPublic) {
      if (!proxiedAdminTls(req, adminPublic) || publicSite?.protocol !== 'https:' || supplied !== publicSite.origin) return null;
    } else {
      if (publicSite || !LOOPBACK_HOST.test(req.headers.host || '') || !site.listening) return null;
      try {
        const from = new URL(supplied);
        const adminHost = new URL(`http://${req.headers.host}`).hostname;
        if (from.origin !== supplied || from.protocol !== 'http:' || from.hostname !== adminHost || Number(from.port) !== site.address().port) return null;
      } catch { return null; }
    }
    return {
      'Access-Control-Allow-Origin': supplied, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': method, 'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Expose-Headers': 'Retry-After, X-Danmaku-Cooldown',
      ...(req.method === 'OPTIONS' ? { 'Access-Control-Max-Age': '300' } : {}),
      'Vary': 'Origin',
    };
  }

  function ratingProjects() {
    const projects = store.read().content?.projects;
    if (!Array.isArray(projects)) return [];
    const seen = new Set();
    return projects.flatMap(project => {
      const id = project?.repo;
      if (typeof id !== 'string' || !id || id.length > 256 || id.trim() !== id || /\s/u.test(id) || seen.has(id)) return [];
      seen.add(id);
      return [{ id }];
    });
  }

  function allowCommunityRatingWrite(clientKey) {
    const timestamp = Number(now());
    const key = typeof clientKey === 'string' && clientKey ? clientKey : 'unknown';
    let window = communityRatingWriteWindows.get(key);
    if (!window) {
      if (communityRatingWriteWindows.size >= 4096) {
        for (const [address, entry] of communityRatingWriteWindows) {
          if (timestamp - entry.startedAt >= 60_000 || timestamp < entry.startedAt) communityRatingWriteWindows.delete(address);
        }
        if (communityRatingWriteWindows.size >= 4096) return false;
      }
      window = { startedAt: timestamp, count: 0 };
      communityRatingWriteWindows.set(key, window);
    } else if (timestamp - window.startedAt >= 60_000 || timestamp < window.startedAt) {
      window = { startedAt: timestamp, count: 0 };
      communityRatingWriteWindows.set(key, window);
    }
    if (window.count >= 24) return false;
    window.count += 1;
    return true;
  }

  async function handleCommunityRatings(req, res, query, headers, cors, clientKey) {
    const responseHeaders = { ...headers, 'Cache-Control': 'no-store' };
    if (req.method === 'OPTIONS' && cors) {
      res.writeHead(204, responseHeaders);
      return res.end();
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed' }, { ...responseHeaders, Allow: 'GET, POST, OPTIONS' });
    }

    try {
      const params = req.method === 'GET' && query ? new URLSearchParams(query) : null;
      const participation = params?.size === 1 && params.get('view') === 'participation';
      // The default board and participation view are public. Personal operations require an account session.
      let identity;
      if (req.method === 'POST' || (params && !participation)) {
        identity = auth.identity(req);
        if (!identity) return sendJson(res, 401, { error: 'authentication_required' }, responseHeaders);
        if (identity.needsPasswordChange) return sendJson(res, 403, { error: 'password_change_required' }, responseHeaders);
      }

      const projects = ratingProjects();
      const projectIds = projects.map(project => project.id);

      if (req.method === 'GET') {
        if (params && !participation) {
          const requested = params.getAll('projectId');
          if (params.size !== 1 || requested.length !== 1 || !requested[0] || requested[0].length > 256) {
            return sendJson(res, 400, { error: 'invalid_community_rating_query' }, responseHeaders);
          }
          const projectId = requested[0];
          if (!projectIds.includes(projectId)) return sendJson(res, 404, { error: 'repository_not_found' }, responseHeaders);
          const ownRating = await communityRatings.getOwnRating(projectId, identity.id);
          return sendJson(res, 200, { ownRating }, responseHeaders, req);
        }

        const aggregates = await communityRatings.listAggregates(projectIds);
        if (participation) {
          const items = aggregates.filter(({ voterCount }) => voterCount > 0)
            .map(({ projectId, voterCount, overall }) => ({ projectId, voterCount, overall }))
            .sort((a, b) => {
              if (a.voterCount !== b.voterCount) return b.voterCount - a.voterCount;
              if (a.projectId === b.projectId) return 0;
              return a.projectId < b.projectId ? -1 : 1;
            });
          return sendJson(res, 200, { items }, responseHeaders, req);
        }

        const order = new Map(projectIds.map((id, index) => [id, index]));
        const items = aggregates.filter(item => item.topListEligible && Number.isFinite(item.overall))
          .sort((a, b) => b.overall - a.overall || b.voterCount - a.voterCount || order.get(a.projectId) - order.get(b.projectId))
          .slice(0, 3);
        return sendJson(res, 200, { items }, responseHeaders, req);
      }

      if (!allowCommunityRatingWrite(clientKey)) {
        return sendJson(res, 429, { error: 'community_rating_rate_limited' }, { ...responseHeaders, 'Retry-After': '60' });
      }
      const body = await readJson(req, 4096);
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).length !== 2 || !Object.hasOwn(body, 'projectId') || !Object.hasOwn(body, 'scores') ||
          typeof body.projectId !== 'string' || !projectIds.includes(body.projectId)) {
        return sendJson(res, 400, { error: 'invalid_community_rating' }, responseHeaders);
      }
      const rating = await communityRatings.upsertRating(body.projectId, identity.id, body.scores);
      const [aggregate] = await communityRatings.listAggregates([body.projectId]);
      return sendJson(res, 200, { rating, aggregate }, responseHeaders, req);
    } catch (error) {
      if (error instanceof CommunityRatingsError || error instanceof ContentError) {
        return sendJson(res, error.status || 400, { error: error.code || 'invalid_community_rating' }, responseHeaders);
      }
      console.error('Community rating request failed:', error.code || error.name);
      return sendJson(res, 503, { error: 'community_ratings_unavailable' }, responseHeaders);
    }
  }

  function browserPermission(req, roles, allowBannedSend = false) {
    if (!auth.hasSession(req)) return { status: 401 };
    if (!accounts) return { status: 200 };
    const identity = auth.identity(req);
    if (!identity || identity.needsPasswordChange || (roles && !roles.has(identity.role))) return { status: 403 };
    if (!allowBannedSend && (danmaku.isDeviceMuted(req) || danmaku.isManagementAccountMuted(identity.id))) return { status: 403 };
    return { status: 200, identity };
  }

  const launcherAuth = accounts && consolePublic && accountPublic ? createLauncherAuth({
    consoleOrigin: consolePublic.origin,
    accountOrigin: accountPublic.origin,
    accounts,
    auth,
    browserPermission: req => browserPermission(req),
    rankTagsFor: launcherRankTagsFor,
    isSponsor,
    isAccountBlocked: (id, req) => Boolean(danmaku.isManagementAccountMuted?.(id) || (req && danmaku.isDeviceMuted?.(req))),
    grantBundle: grantLauncherBundle,
    bundlesFor: accountId => rankGrants.getBundles(accountId),
    danmakuAppearance,
    readJson: (req, limit) => readJson(req, limit),
    tokenFile: path.join(runtimeDir, 'launcher-tokens.json'),
    now,
  }) : null;

  // Launcher downloads need the private storage location; without it the route
  // reports itself unavailable instead of guessing a path.
  const launcherDownloads = launcherAuth && launcherCatalogPath && launcherStorageRoot
    ? createLauncherDownloads({
        runtimeDir,
        catalogPath: path.resolve(launcherCatalogPath),
        storageRoot: path.resolve(launcherStorageRoot),
        identity: req => (typeof launcherAuth.account === 'function' ? launcherAuth.account(req) : null),
        now,
      })
    : null;
  function editorialPermission(req, clientKey, allowServiceToken = false) {
    if (!accounts) return auth.authorize(req, clientKey);
    if (allowServiceToken && !auth.hasSession(req)) return auth.authorize(req, clientKey);
    return browserPermission(req, EDITOR_ROLES);
  }

  function forbidAdmin(res, decision, headers) {
    const { status, retryAfter } = decision;
    const error = status === 429 ? '尝试次数过多，请稍后重试' : status === 403 ? '当前账号没有这项权限' : '请先登录后台';
    return sendJson(res, status, { error }, { ...headers, ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}) });
  }

  function exchangeCors(req, pathname) {
    if (pathname !== SESSION_EXCHANGE || !accountPublic || !proxiedAdminTls(req, consolePublic)) return null;
    if (req.headers.origin !== accountPublic.origin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-site')) return null;
    const listener = { socket: req.socket, headers: { host: req.headers.host, 'x-forwarded-proto': req.headers['x-forwarded-proto'] } };
    if (adminRequestBlock(listener, consolePublic, true)) return null;
    if (req.method !== 'POST' && !(req.method === 'OPTIONS' && req.headers['access-control-request-method'] === 'POST')) return null;
    return {
      'Access-Control-Allow-Origin': accountPublic.origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
  }

  function accountError(res, error, headers) {
    if (res.destroyed) return;
    if (error instanceof ContentError) return sendJson(res, error.status, { error: error.message }, headers);
    console.error('Account request failed:', error.code || error.name);
    return sendJson(res, 503, { error: '账号服务暂时不可用' }, headers);
  }

  async function registerAccount(req, res, clientKey, headers) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
    if (registrationsInFlight >= MAX_REGISTRATIONS_IN_FLIGHT) {
      return forbidAdmin(res, { status: 429, retryAfter: 3 }, headers);
    }
    const time = now();
    for (const [key, entry] of registrationsByIp) {
      if (entry.until <= time) registrationsByIp.delete(key);
      else break;
    }
    let entry = registrationsByIp.get(clientKey);
    if (!entry) {
      if (registrationsByIp.size >= 4096) return forbidAdmin(res, { status: 429, retryAfter: 60 }, headers);
      entry = { count: 0, until: time + REGISTRATION_WINDOW_MS };
      registrationsByIp.set(clientKey, entry);
    }
    if (entry.count >= REGISTRATION_IP_LIMIT) {
      return forbidAdmin(res, { status: 429, retryAfter: Math.ceil((entry.until - time) / 1000) }, headers);
    }
    entry.count++;
    registrationsInFlight++;
    const deadline = setTimeout(() => req.destroy(), 15_000);
    deadline.unref();
    try {
      const body = await readJson(req, MAX_PROFILE_BODY);
      clearTimeout(deadline);
      if (typeof body?.password !== 'string' || body.password !== body.confirmPassword) {
        throw new ContentError(400, '两次输入的密码不一致');
      }
      const { username, password, nickname, email, avatar } = body;
      danmaku.validateNickname(nickname, { required: true });
      await accounts.register({ username, password, nickname, email, avatar });
      if (!res.destroyed) return sendJson(res, 201, { registered: true }, headers);
    } catch (error) {
      return accountError(res, error, headers);
    } finally {
      clearTimeout(deadline);
      registrationsInFlight--;
    }
  }

  function publicAccount({ id, uid, username, role, nickname, email, avatar, needsPasswordChange }) {
    return { id, uid, username, role, nickname, email, avatar, needsPasswordChange };
  }

  async function handleAccounts(req, res, pathname, targetId, headers, sessionOptions) {
    const identity = auth.identity(req);
    if (!identity) return forbidAdmin(res, { status: 401 }, headers);
    if (Boolean(danmaku.isManagementAccountMuted?.(identity.id) || danmaku.isDeviceMuted?.(req))) {
      return forbidAdmin(res, { status: 403 }, headers);
    }
    try {
      if (pathname === ACCOUNT_PASSWORD) {
        if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
        const body = await readJson(req, 2048);
        if (body?.confirmPassword !== undefined && body.confirmPassword !== body.newPassword) {
          throw new ContentError(400, '两次输入的密码不一致');
        }
        await accounts.changePassword(identity.id, body?.currentPassword, body?.newPassword);
        return auth.replaceSession(req, res, { ...sessionOptions, headers }, identity);
      }
      if (pathname === ACCOUNT_PROFILE) {
        if (req.method === 'GET') return sendJson(res, 200, { account: publicAccount(accounts.getProfile(identity.id)) }, headers);
        if (req.method !== 'PATCH') return sendJson(res, 405, { error: '只支持 GET 或 PATCH' }, { ...headers, Allow: 'GET, PATCH' });
        const body = await readJson(req, MAX_PROFILE_BODY);
        const current = browserPermission(req);
        if (current.status !== 200) return forbidAdmin(res, current, headers);
        if (!body || Array.isArray(body) || typeof body !== 'object' ||
            Object.keys(body).some(key => !['nickname', 'email', 'avatar'].includes(key))) {
          throw new ContentError(400, '只能修改昵称、邮箱或头像');
        }
        if ('nickname' in body) danmaku.validateNickname(body.nickname, { required: true });
        return sendJson(res, 200, { account: publicAccount(await accounts.updateProfile(identity.id, body)) }, headers);
      }
      const permission = browserPermission(req, EDITOR_ROLES);
      if (permission.status !== 200) return forbidAdmin(res, permission, headers);
      if (pathname === ADMIN_ACCOUNTS) {
        if (req.method === 'GET') return sendJson(res, 200, { accounts: (await accounts.list(identity.id)).map(publicAccount) }, headers);
        if (req.method === 'POST') {
          const body = await readJson(req, 2048);
          return sendJson(res, 201, { account: publicAccount(await accounts.create(identity.id, body)) }, headers);
        }
        return sendJson(res, 405, { error: '只支持 GET 或 POST' }, { ...headers, Allow: 'GET, POST' });
      }
      const resetPassword = pathname.endsWith('/reset-password');
      if (resetPassword || req.method === 'DELETE') {
        const owner = browserPermission(req, OWNER_ROLES);
        if (owner.status !== 200) return forbidAdmin(res, owner, headers);
        if (resetPassword) {
          if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
          const result = await accounts.resetPassword(identity.id, targetId);
          return sendJson(res, 200, { account: publicAccount(result.account), temporaryPassword: result.temporaryPassword }, headers);
        }
        const body = await readJson(req, 1024);
        const current = browserPermission(req, OWNER_ROLES);
        if (current.status !== 200) return forbidAdmin(res, current, headers);
        const { uid } = await accounts.deleteAccount(identity.id, targetId, body?.confirmUsername);
        return sendJson(res, 200, { deleted: true, uid }, headers);
      }
      if (req.method !== 'PATCH') return sendJson(res, 405, { error: '只支持 PATCH 或 DELETE' }, { ...headers, Allow: 'PATCH, DELETE' });
      const body = await readJson(req, 1024);
      return sendJson(res, 200, { account: publicAccount(await accounts.setRole(identity.id, targetId, body?.role)) }, headers);
    } catch (error) {
      return accountError(res, error, headers);
    }
  }

  function adminSponsorPerson(account, accountId) {
    if (!account) return { uid: null, username: '', nickname: '账号已删除', avatar: '' };
    const profile = accounts.getProfile(accountId);
    return {
      uid: account.uid,
      username: account.username,
      nickname: account.nickname,
      avatar: profile?.avatar ? `${ADMIN_SPONSOR_ACCOUNTS}/${accountId}/avatar` : '',
    };
  }

  function sponsorReply(res, snapshot, headers) {
    const sponsors = snapshot.sponsors.map(entry => ({
      ...entry, ...adminSponsorPerson(accounts.get(entry.accountId), entry.accountId),
    }));
    return sendJson(res, 200, { sponsors }, { ...headers, ETag: snapshot.etag });
  }

  async function handleAdminSponsors(req, res, pathname, query, clientKey, headers) {
    const permission = editorialPermission(req, clientKey);
    if (permission.status !== 200) return forbidAdmin(res, permission, headers);
    if (!accounts) return sendJson(res, 503, { error: '鸣谢管理需要启用站点账号' }, headers);
    try {
      if (pathname === ADMIN_SPONSOR_ACCOUNTS) {
        if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { ...headers, Allow: 'GET' });
        const needle = new URLSearchParams(query).get('q')?.trim() || '';
        if (needle.length > 80) throw new ContentError(400, '搜索词不能超过 80 个字符');
        if (!needle) return sendJson(res, 200, { accounts: [] }, headers);
        const users = await accounts.list(permission.identity.id);
        const normalized = needle.normalize('NFKC').toLowerCase();
        const uidQuery = /^(?:uid\s*)?(\d+)$/.exec(normalized)?.[1];
        const exactUid = users.find(account => String(account.uid) === uidQuery);
        const matches = users.filter(account => account !== exactUid && (
          account.username.toLowerCase().includes(normalized) ||
          account.nickname.normalize('NFKC').toLowerCase().includes(normalized)
        ));
        if (exactUid) matches.unshift(exactUid);
        const results = matches.slice(0, 12).map(account => ({ id: account.id, ...adminSponsorPerson(account, account.id) }));
        return sendJson(res, 200, { accounts: results }, headers);
      }
      if (pathname.startsWith(`${ADMIN_SPONSOR_ACCOUNTS}/`)) {
        const match = /^\/api\/admin\/sponsors\/accounts\/([^/]+)\/avatar$/.exec(pathname);
        if (!match || !SPONSOR_UUID.test(match[1])) return sendJson(res, 404, { error: '没有这个头像' }, headers);
        return serveSponsorAvatar(req, res, accounts.getProfile(match[1])?.avatar, headers);
      }
      if (req.method === 'GET') return sponsorReply(res, await sponsorStore.read(), headers);
      if (req.method !== 'PUT') return sendJson(res, 405, { error: '只支持 GET 或 PUT' }, { ...headers, Allow: 'GET, PUT' });
      const body = await readJson(req);
      if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some(key => key !== 'sponsors')) {
        throw new ContentError(400, '鸣谢名单格式无效');
      }
      const current = browserPermission(req, EDITOR_ROLES);
      if (current.status !== 200) return forbidAdmin(res, current, headers);
      return sponsorReply(res, await sponsorStore.write(body.sponsors, req.headers['if-match']), headers);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ContentError) return sendJson(res, error.status, { error: error.message }, headers);
      console.error('Sponsor management failed:', error.code || error.name);
      return sendJson(res, 503, { error: '鸣谢管理暂时不可用' }, headers);
    }
  }

  async function rankTagAccount(account, grantedTags) {
    return { id: account.id, uid: account.uid, username: account.username, nickname: account.nickname,
      role: account.role, builtinTags: builtinRankTags(account.role, await isSponsor(account.id)), grantedTags,
      bundles: await rankGrants.getBundles(account.id) };
  }

  async function handleRankTags(req, res, query, headers) {
    if (!accounts) return sendJson(res, 503, { error: '标签管理需要启用站点账号' }, headers);
    const permission = browserPermission(req, OWNER_ROLES);
    if (permission.status !== 200) return forbidAdmin(res, permission, headers);
    if (req.method === 'GET') {
      const params = new URLSearchParams(query);
      const raw = params.get('q')?.trim() ?? '';
      const offsetParam = params.get('offset') ?? '0';
      if (raw.length > 80 || !/^\d{1,4}$/.test(offsetParam)) throw new ContentError(400, '搜索或分页参数无效');
      const needle = raw.normalize('NFKC').toLowerCase();
      const uid = /^(?:uid\s*)?(\d+)$/.exec(needle)?.[1];
      const grants = await rankGrants.read();
      const users = await accounts.list(permission.identity.id);
      const matches = users.filter(account => !needle ? grants.has(account.id) : (
        String(account.uid) === uid || account.username.toLowerCase().includes(needle) ||
        account.nickname.normalize('NFKC').toLowerCase().includes(needle)
      )).sort((a, b) => Number(String(b.uid) === uid) - Number(String(a.uid) === uid) || a.uid - b.uid);
      const offset = Number(offsetParam);
      const limit = RANK_TAGS_PAGE_SIZE;
      const results = await Promise.all(matches.slice(offset, offset + limit).map(account => rankTagAccount(account, grants.get(account.id) ?? [])));
      return sendJson(res, 200, { accounts: results, total: matches.length, offset, limit }, headers);
    }
    if (req.method !== 'PUT') return sendJson(res, 405, { error: '只支持 GET 或 PUT' }, { ...headers, Allow: 'GET, PUT' });
    const body = await readJson(req, 1024);
    if (!body || Array.isArray(body) || typeof body !== 'object' ||
        Object.keys(body).some(key => !['accountId', 'tag', 'enabled'].includes(key)) ||
        typeof body.accountId !== 'string' || !DANMAKU_ID.test(body.accountId) || !validTag(body.tag) ||
        typeof body.enabled !== 'boolean') throw new ContentError(400, '请选择有效的账号和标签');
    const grantedTags = await rankGrants.set(body, () => browserPermission(req, OWNER_ROLES).status === 200);
    const account = accounts.get(body.accountId);
    if (!account) throw new ContentError(404, '找不到该账号');
    return sendJson(res, 200, { account: await rankTagAccount(account, grantedTags) }, headers);
  }

  function avatarTag(avatar) {
    return crypto.createHash('sha256').update(avatar).digest('hex').slice(0, 32);
  }

  async function handleAdminDanmaku(req, res, pathname, query, clientKey, headers, cors, widgetSession) {
    const getIdentity = widgetSession?.getIdentity ?? (() => auth.identity(req));
    const permissionFor = (roles, allowBannedSend) => {
      if (!widgetSession) return browserPermission(req, roles, allowBannedSend);
      const identity = getIdentity();
      if (!identity) return { status: 401 };
      if (roles && !roles.has(identity.role)) return { status: 403 };
      return { status: 200, identity };
    };
    if (pathname === MIRROR_ENROLLMENT_PATH) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
      if (!cors) return forbidAdmin(res, { status: 403 }, headers);
      const { status, identity } = browserPermission(req, MODERATOR_ROLES);
      if (status !== 200) return forbidAdmin(res, { status }, headers);
      try {
        const proof = signMirrorEnrollment(danmakuRelayKey, { accountId: identity.id, role: identity.role, origin: MIRROR_ORIGIN, now });
        return sendJson(res, 200, { proof }, headers);
      } catch (error) { return accountError(res, error, headers); }
    }
    if (req.method === 'OPTIONS' && cors) {
      res.writeHead(204, headers);
      return res.end();
    }
    if (pathname === DANMAKU_RANK_TAGS_PATH) {
      try { return await handleRankTags(req, res, query, headers); }
      catch (error) { return accountError(res, error, headers); }
    }
    if (pathname === DANMAKU_APPEARANCE_PATH) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
      if (!accounts || widgetSession || !req.headers.origin) return forbidAdmin(res, { status: 403 }, headers);
      const permission = permissionFor();
      if (permission.status !== 200) return forbidAdmin(res, permission, headers);
      try {
        const body = await readJson(req, 1024);
        const bodyKeys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
        const hasRankTags = Object.hasOwn(body ?? {}, 'rankTags');
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            bodyKeys.some(key => key !== 'color' && key !== 'rankTags') ||
            !Object.hasOwn(body, 'color') || typeof body.color !== 'string' ||
            (hasRankTags && body.rankTags !== null && !Array.isArray(body.rankTags))) {
          throw new ContentError(400, '无效的弹幕样式');
        }
        const { id, role } = permission.identity;
        const assertAuthorized = () => {
          const current = permissionFor();
          if (current.status !== 200 || current.identity?.id !== id || current.identity.role !== role) {
            throw new ContentError(current.status === 401 ? 401 : 403, '账号会话已变更');
          }
        };
        const sponsor = await isSponsor(id);
        const allowedTags = await rankTagsFor(permission.identity, sponsor);
        const bundles = await rankGrants.getBundles(id);
        const eligibility = { staff: role, sponsor, starScout: allowedTags.includes('star-scout'), ownsViceCityPink: bundles.includes('vice-city') };
        const entry = hasRankTags
          ? await danmakuAppearance.savePreferences(id, body, eligibility, allowedTags, assertAuthorized)
          : await danmakuAppearance.save(id, body.color, eligibility, assertAuthorized);
        const danmakuStyle = accountStyle(entry, eligibility);
        return sendJson(res, 200, { danmakuStyle, ...(hasRankTags ? {
          accountPreferences: { color: danmakuStyle.id, rankTags: entry.rankTags ?? null },
        } : {}) }, headers);
      } catch (error) { return accountError(res, error, headers); }
    }
    if (pathname === DANMAKU_PRESENCE_PATH) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
      const permission = permissionFor();
      if (permission.status !== 200 || !permission.identity) return forbidAdmin(res, { status: permission.status === 200 ? 403 : permission.status }, headers);
      try {
        const identity = accounts.get(permission.identity.id);
        if (!identity || !danmaku.isActiveNow() || danmaku.accountMuteStatus(identity.id, req).muted) {
          if (identity) presence.remove(identity.uid);
          return sendJson(res, 200, { active: false }, headers);
        }
        const profile = accounts.getProfile(identity.id);
        const active = presence.heartbeat({ authenticated: true, sending: true,
          identity: { ...identity, avatar: profile?.avatar || '' } });
        return sendJson(res, 200, { active }, headers);
      } catch (error) { return accountError(res, error, headers); }
    }
    if (pathname === DANMAKU_MEMBER_REVIEW_PATH) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' }, { ...headers, Allow: 'POST' });
      const permission = accounts || cors ? permissionFor(undefined, true) : auth.authorize(req, clientKey);
      if (permission.status !== 200) return forbidAdmin(res, permission, headers);
      try { return await danmaku.showReview(req, res, headers); }
      catch (error) { return accountError(res, error, headers); }
    }
    if (pathname === DANMAKU_INSPECTION_PATH || pathname.startsWith(`${DANMAKU_INSPECTION_PATH}/`)) {
      const permission = accounts ? browserPermission(req, OWNER_ROLES) : auth.authorize(req, clientKey);
      if (permission.status !== 200) return forbidAdmin(res, permission, headers);
      try {
        const action = pathname.slice(DANMAKU_INSPECTION_PATH.length);
        if (!action) {
          if (req.method === 'GET') {
            const state = await inspection.readConfig();
            return sendJson(res, 200, state, { ...headers, ETag: state.etag });
          }
          if (req.method === 'PUT') {
            const state = await inspection.saveConfig(await readJson(req, 4096), req.headers['if-match']);
            return sendJson(res, 200, state, { ...headers, ETag: state.etag });
          }
          return sendJson(res, 405, { error: '只支持 GET 或 PUT' }, { ...headers, Allow: 'GET, PUT' });
        }
        if (action === '/audit' && req.method === 'GET') return sendJson(res, 200, await inspection.readAudit(), headers);
        if (action === '/dsh/health' && req.method === 'GET') {
          return sendJson(res, 200, await inspection.health(), headers);
        }
        if ((action === '/dsh/install' || action === '/dsh/uninstall') && req.method === 'POST') {
          return sendJson(res, 200, await inspection.manageSkill(action.endsWith('/install')), headers);
        }
        return sendJson(res, 404, { error: '未找到这项 AI 巡检操作' }, headers);
      } catch (error) {
        if (error instanceof ContentError) return sendJson(res, error.status, { error: error.message }, headers);
        console.error('Danmaku inspection admin error:', error.code || error.name);
        return sendJson(res, 503, { error: 'AI 巡检暂时不可用' }, headers);
      }
    }
    if (pathname === `${ADMIN_DANMAKU}/community-votes`) {
      const { status, identity } = permissionFor();
      if (!accounts) return sendJson(res, 403, {
        error: '社区禁言投票需要普通账号登录', code: 'community_vote_login_required',
      }, headers);
      if (status === 401) return sendJson(res, 401, {
        error: '请先登录普通账号，再发起或支持社区禁言投票', code: 'community_vote_login_required',
      }, headers);
      if (status !== 200 || !identity) return forbidAdmin(res, { status: status === 200 ? 403 : status }, headers);
      return danmaku.voteAsMember(req, res, headers, identity.id, identity.role, clientKey).catch(error => accountError(res, error, headers));
    }
    if (pathname === `${ADMIN_DANMAKU}/session` && req.method === 'GET') {
      const { status, identity } = permissionFor();
      if (!accounts) return sendJson(res, 200, { authenticated: status === 200 }, headers);
      if (status !== 200) return sendJson(res, 200, { authenticated: false }, headers);
      const profile = accounts.getProfile(identity.id);
      const sponsor = await isSponsor(identity.id);
      try {
        const rankTags = await rankTagsFor(identity, sponsor);
        const [storedAppearance, bundles] = await Promise.all([
          danmakuAppearance.get(identity.id),
          rankGrants.getBundles(identity.id),
        ]);
        const eligibility = { staff: identity.role, sponsor, starScout: rankTags.includes('star-scout'), ownsViceCityPink: bundles.includes('vice-city') };
        const danmakuStyle = accountStyle(storedAppearance, eligibility);
        return sendJson(res, 200, {
          authenticated: true,
          nickname: profile?.nickname || '',
          sponsor,
          rankTags,
          danmakuStyle,
          accountPreferences: { color: danmakuStyle.id, rankTags: storedAppearance.rankTags ?? null },
          ownedLimitedStyles: bundles.includes('vice-city') ? [VICE_CITY_PINK] : [],
          canModerate: MODERATOR_ROLES.has(identity.role),
          gold: EDITOR_ROLES.has(identity.role),
          ...(MODERATOR_ROLES.has(identity.role) ? { staff: identity.role } : {}),
          ...(profile?.avatar ? { avatarTag: avatarTag(profile.avatar) } : {}),
        }, headers);
      } catch (error) { return accountError(res, error, headers); }
    }
    if (accounts && pathname === `${ADMIN_DANMAKU}/status` && req.method === 'GET') {
      const identity = getIdentity();
      if (!identity) return forbidAdmin(res, { status: 401 }, headers);
      try {
        return sendJson(res, 200, danmaku.accountMuteStatus(identity.id, req), headers);
      } catch (error) {
        return accountError(res, error, headers);
      }
    }
    if (pathname === `${ADMIN_DANMAKU}/avatar` && req.method === 'GET') {
      const { status, identity } = permissionFor();
      if (status !== 200) return forbidAdmin(res, { status }, headers);
      const avatar = accounts?.getProfile(identity?.id)?.avatar;
      if (!avatar) return sendJson(res, 404, { error: '尚未设置头像' }, headers);
      const etag = `"${avatarTag(avatar)}"`;
      const imageHeaders = { ...headers, 'Cache-Control': 'private, no-cache', Vary: cors ? 'Origin, Cookie' : 'Cookie', ETag: etag };
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, imageHeaders);
        return res.end();
      }
      const body = Buffer.from(avatar.slice('data:image/png;base64,'.length), 'base64');
      res.writeHead(200, { ...imageHeaders, 'Content-Type': 'image/png', 'Content-Length': body.length });
      return res.end(body);
    }
    const action = pathname === `${ADMIN_DANMAKU}/nonce` && req.method === 'GET'
      ? new URLSearchParams(query).get('action') : null;
    const accountSend = accounts && (action === 'send' ||
      (pathname === `${ADMIN_DANMAKU}/messages` && req.method === 'POST'));
    const globalSettings = pathname === DANMAKU_SETTINGS_PATH || pathname === DANMAKU_SCHEDULED_PATH;
    const roles = accountSend ? undefined : globalSettings ? EDITOR_ROLES : MODERATOR_ROLES;
    const permission = accounts || cors ? permissionFor(roles, accountSend) : auth.authorize(req, clientKey);
    if (permission.status !== 200) return forbidAdmin(res, permission, headers);
    const binding = action => `${action}:${widgetSession?.nonceScope ?? auth.authorizedScope(req, clientKey)}`;
    try {
      if (pathname === `${ADMIN_DANMAKU}/nonce` && req.method === 'GET') {
        if (action !== 'send' && action !== 'mute' && action !== 'review') {
          return sendJson(res, 400, { error: '请选择有效的弹幕操作' }, headers);
        }
        return sendJson(res, 200, adminNonces.issue(binding(action)), headers);
      }
      if (pathname === DANMAKU_SETTINGS_PATH) {
        if (req.method === 'GET') return sendJson(res, 200, danmaku.readSettings(), headers);
        if (req.method === 'PUT') {
          const body = await readJson(req, 1024);
          return sendJson(res, 200, await danmaku.changeSettings(body), headers);
        }
        return sendJson(res, 405, { error: '只支持 GET 或 PUT' }, { ...headers, Allow: 'GET, PUT' });
      }
      if (pathname === DANMAKU_SCHEDULED_PATH) {
        if (req.method === 'GET') return sendJson(res, 200, danmaku.readScheduled(), headers);
        if (req.method === 'PUT') {
          const body = await readJson(req);
          return sendJson(res, 200, await danmaku.writeScheduled(body), headers);
        }
        return sendJson(res, 405, { error: '只支持 GET 或 PUT' }, { ...headers, Allow: 'GET, PUT' });
      }
      if (pathname === DANMAKU_WORD_REVIEW_PATH) {
        if (isObsDanmakuSurface(query)) return forbidAdmin(res, { status: 403 }, headers);
        if (req.method === 'GET') {
          const params = new URLSearchParams(query);
          // 'all' is the widgets' unfiltered tab, not a stored status; the review store only knows
          // pending/released/banned and rejects anything else with 400.
          const rawStatus = params.get('status');
          const page = danmaku.listWordReviews({ cursor: params.get('cursor') ?? undefined,
            limit: params.has('limit') ? Number(params.get('limit')) : undefined,
            ...(rawStatus === 'all' ? {} : { status: rawStatus ?? 'pending' }) });
          return sendJson(res, 200, page, headers);
        }
        if (req.method === 'POST') {
          const body = await readJson(req, 2048);
          if (!body || typeof body !== 'object' || Array.isArray(body) ||
              Object.keys(body).some(key => !['nonce', 'messageId', 'action', 'duration'].includes(key)) ||
              typeof body.messageId !== 'string' || !DANMAKU_ID.test(body.messageId) ||
              !['release', 'ban'].includes(body.action)) return sendJson(res, 400, { code: 'invalid_review' }, headers);
          if (!adminNonces.consume(binding('review'), body.nonce)) {
            return sendJson(res, 409, { code: 'stale_request' }, headers);
          }
          const result = await danmaku.decideWordReview(body.messageId, body.action, body.duration ?? '30m');
          const { record, muted, expiresAt } = result;
          return sendJson(res, 200, { id: record.id, status: record.status, action: body.action,
            muted, ...(expiresAt !== undefined && { expiresAt }), ...(record.sanction && { sanction: record.sanction }) }, headers);
        }
        return sendJson(res, 405, { error: '只支持 GET 或 POST' }, { ...headers, Allow: 'GET, POST' });
      }
      if (pathname === `${ADMIN_DANMAKU}/history`) {
        if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { ...headers, Allow: 'GET' });
        const cursor = new URLSearchParams(query).get('cursor') ?? undefined;
        return sendJson(res, 200, await danmaku.listModerationHistory(cursor), headers);
      }
      if (pathname === `${ADMIN_DANMAKU}/messages`) {
        if (req.method === 'GET') {
          const wordReviews = !isObsDanmakuSurface(query) && danmaku.recentWordReviews();
          return sendJson(res, 200, { messages: danmaku.listMessages(), ...(wordReviews?.length && { wordReviews }) }, headers);
        }
        if (req.method === 'POST') {
          if (!accounts) return await danmaku.sendAdmin(req, res, headers, nonce => adminNonces.consume(binding('send'), nonce));
          return await danmaku.sendMember(req, res, headers, async nonce => {
            if (!adminNonces.consume(binding('send'), nonce)) return null;
            const current = permissionFor(undefined, true).identity;
            if (!current) return null;
            const profile = accounts.getProfile(current.id);
            const sponsor = await isSponsor(current.id);
            return {
              id: current.id,
              nickname: profile?.nickname || '',
              avatar: profile?.avatar,
              deviceSubject: danmaku.accountDeviceSubject?.(req),
              staff: MODERATOR_ROLES.has(current.role) ? current.role : undefined,
              sponsor,
              rankTags: await rankTagsFor(current, sponsor),
            };
          });
        }
      }
      if (pathname === `${ADMIN_DANMAKU}/words`) {
        if (req.method === 'GET') return sendJson(res, 200, danmaku.listWords(new URLSearchParams(query)), headers);
        if (req.method === 'POST' || req.method === 'DELETE') {
          const body = await readJson(req, 1024);
          const enable = req.method === 'POST';
          return sendJson(res, enable ? 201 : 200, await danmaku.changeWord(body?.term, enable), headers);
        }
      }
      if (pathname === `${ADMIN_DANMAKU}/mutes`) {
        if (req.method === 'GET') return sendJson(res, 200, { mutes: danmaku.listMutes() }, headers);
        if (req.method === 'POST') {
          const body = await readJson(req, 1024);
          if (accounts && permissionFor(MODERATOR_ROLES).status !== 200) {
            return forbidAdmin(res, { status: 403 }, headers);
          }
          if (!adminNonces.consume(binding('mute'), body?.nonce)) {
            return sendJson(res, 409, { error: '禁言请求已失效，请重试', code: 'stale_request' }, headers);
          }
          const mute = await danmaku.muteMessage(body?.messageId, body?.duration);
          return sendJson(res, 201, { mute }, headers);
        }
      }
      const id = pathname.slice(`${ADMIN_DANMAKU}/mutes/`.length);
      if (pathname.startsWith(`${ADMIN_DANMAKU}/mutes/`) && DANMAKU_ID.test(id) && req.method === 'DELETE') {
        await danmaku.liftMute(id);
        return sendJson(res, 200, { removed: true }, headers);
      }
      return sendJson(res, 404, { error: '没有这个弹幕管理接口' }, headers);
    } catch (err) {
      if (res.destroyed) return;
      if (err instanceof ContentError) return sendJson(res, err.status, { error: err.message }, headers);
      console.error('Admin danmaku request failed:', err.code || err.name);
      return sendJson(res, 503, { error: '弹幕管理暂时不可用' }, headers);
    }
  }

  function siteOriginForAdmin(req) {
    const listener = site.address();
    const loopback = LOOPBACK_HOST.test(req.headers.host || '') && listener &&
      ['127.0.0.1', '::1'].includes(listener.address);
    return publicSite?.origin || (loopback ? `http://${listener.family === 'IPv6' ? '[::1]' : '127.0.0.1'}:${listener.port}` : '');
  }

  function renderSiteOrigin(html, req) {
    const origin = siteOriginForAdmin(req);
    return html.replace('<meta name="port-tracker-public-origin" content=""', `<meta name="port-tracker-public-origin" content="${origin}"`);
  }

  function renderAdminHeader(html, req) {
    let rendered = renderSiteOrigin(html, req);
    if (publicSite?.origin === PRIMARY_ORIGIN) {
      rendered = rendered.replace('</head>', '<meta name="port-page-failover-mode" content="wait"><link rel="stylesheet" href="/assets/failover-watch.css"><script defer src="/assets/i18n-failover-watch.js"></script><script defer src="/assets/failover-watch.js"></script></head>');
    }
    return rendered;
  }

  const admin = http.createServer(async (req, res) => {
    if (harnessConsole?.matches(req)) return harnessConsole.handle(req, res);
    const adminHeaders = {
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    };
    const [pathname, query] = (req.url || '/').split('?', 2);
    const host = (req.headers.host || '').toLowerCase();
    const configuredOrigin = adminOrigins.find(origin => host === origin.host);
    const expectedOrigin = req.headers['x-forwarded-proto'] === 'https' ? configuredOrigin : undefined;
    const onAccountHost = Boolean(accountPublic && expectedOrigin === accountPublic);
    const onConsoleHost = Boolean(consolePublic && expectedOrigin === consolePublic);
    const onOldHost = Boolean(consolePublic && legacyAdmin && expectedOrigin === legacyAdmin);
    const originLabel = origin => origin === accountPublic ? 'account' : origin === consolePublic ? 'console' : 'legacy';
    const suppliedOrigin = req.headers.origin;
    const knownOrigin = adminOrigins.find(origin => origin.origin === suppliedOrigin);
    const diagnostic = beginAdminDiagnostic(req, res, {
      route: diagnosticRoute(pathname),
      host: configuredOrigin ? originLabel(configuredOrigin) : LOOPBACK_HOST.test(host) ? 'loopback' : host ? 'other' : 'missing',
      origin: knownOrigin ? originLabel(knownOrigin) : !suppliedOrigin ? 'missing' : suppliedOrigin === 'null' ? 'opaque' : suppliedOrigin === publicSite?.origin ? 'public_site' : 'other',
      write: logAdminDiagnostic,
    });
    const cors = danmakuCors(req, pathname);
    const loginExchange = exchangeCors(req, pathname);
    // Some account clients send Origin: null even for a same-origin POST.
    // Only login and registration on the HTTPS account host can use Fetch Metadata instead.
    const allowOpaqueAccountPost = onAccountHost && req.method === 'POST' &&
      (pathname === ADMIN_SESSION || pathname === REGISTER_PATH);
    const launcherCancel = pathname === '/api/launcher/auth/cancel' && req.method === 'POST' && req.headers.origin === consolePublic?.origin;
    const accessBlock = !cors && !loginExchange && !launcherCancel && adminRequestBlock(
      req, configuredOrigin, pathname.startsWith('/api/'), allowOpaqueAccountPost,
    );
    if (accessBlock) {
      diagnostic.note(accessBlock);
      return sendJson(res, 403, { error: '不允许从这个地址访问后台', requestId: diagnostic.requestId }, { ...adminHeaders, Connection: 'close' });
    }
    if (pathname === '/api/admin/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { ...adminHeaders, Allow: 'GET, HEAD' });
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    if (pathname === '/api/admin/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { ...adminHeaders, Allow: 'GET, HEAD' });
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    const proxied = Boolean(expectedOrigin);
    const clientKey = adminClientKey(req, proxied);
    const sessionHeaders = { ...adminHeaders, Connection: 'close' };
    const sessionOptions = { clientKey, secure: proxied || req.socket.encrypted === true, sendJson, readJson: request => readJson(request, 4096), diagnose: diagnostic.note, isAccountBlocked: id => Boolean(danmaku.isManagementAccountMuted?.(id) || danmaku.isDeviceMuted?.(req)) };
    const adminPageHeaders = {
      ...adminHeaders,
      // Preserve Origin on same-origin form requests without sending a referrer to other sites.
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': adminHeaders['Content-Security-Policy']
        .replace("img-src 'self' data:", `img-src 'self' data: ${MUSIC_IMAGE_SOURCES.join(' ')}`) + '; ' + musicMediaPolicy(),
    };
    const loginPage = pathname === '/admin/login' || pathname === '/admin/login/';
    const navigation = req.method === 'GET' || req.method === 'HEAD';
    const launcherStatic = new Map([
      ['/launcher/authorize', 'admin/launcher-consent.html'],
      ['/launcher/authorize.css', 'admin/launcher-consent.css'],
      ['/launcher/authorize.js', 'admin/launcher-consent.js'],
      ['/launcher/personal', 'admin/launcher-personal.html'],
      ['/launcher/personal.css', 'admin/launcher-personal.css'],
      ['/launcher/personal.js', 'admin/launcher-personal.js'],
      ['/assets/vendor/opencc-cn2t-1.4.2.js', 'assets/vendor/opencc-cn2t-1.4.2.js'],
    ]);
    const launcherStaticHeaders = { ...sessionHeaders,
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    };
    if (pathname === '/launcher/authorize' || pathname === '/launcher/authorize.css' || pathname === '/launcher/authorize.js' ||
        pathname === '/launcher/personal' || pathname === '/launcher/personal.css' || pathname === '/launcher/personal.js' ||
        pathname === '/launcher/personal/login' ||
        pathname === '/api/launcher/auth/browser-ticket' || pathname.startsWith('/api/launcher/personal/') ||
        pathname === '/api/launcher/auth/session' || pathname === '/api/launcher/auth/cancel' ||
        pathname === '/api/launcher/auth/consent' || pathname === '/api/launcher/auth/token' ||
        pathname === '/api/launcher/auth/refresh' ||
        pathname === '/api/launcher/preferences' || pathname === '/api/launcher/auth/revoke' ||
        pathname === '/api/launcher/downloads' || pathname.startsWith('/api/launcher/downloads/') ||
        pathname === '/api/launcher/quota' || pathname.startsWith('/api/launcher/danmaku/')) {
      if (!launcherAuth || !onConsoleHost) return sendJson(res, 404, { error: 'not_found' }, sessionHeaders);
      if (pathname === '/launcher/personal/login') {
        if (!navigation || query) return sendJson(res, 405, { error: 'method_not_allowed' }, sessionHeaders);
        res.writeHead(302, { ...launcherStaticHeaders, Location: accountPublic.origin + '/' });
        return res.end();
      }
      if (pathname === '/launcher/personal' && query) return sendJson(res, 400, { error: 'invalid_request' }, launcherStaticHeaders);
      if (launcherStatic.has(pathname)) {
        if (pathname === '/launcher/authorize') {
          const rejected = launcherAuth.begin(req, query || '');
          if (rejected) return sendJson(res, rejected.status, rejected.body, { ...sessionHeaders, ...rejected.headers });
        } else if (!navigation) {
          return sendJson(res, 405, { error: 'method_not_allowed' }, { ...sessionHeaders, Allow: 'GET, HEAD' });
        }
        return serveStatic(res, launcherStatic.get(pathname), req, launcherStaticHeaders);
      }
      const launcherDownloadRoute = pathname === '/api/launcher/downloads' || pathname === '/api/launcher/quota' ||
        pathname.startsWith('/api/launcher/downloads/');
      if (launcherDownloadRoute) {
        if (query) return sendJson(res, 400, { error: 'invalid_request' }, sessionHeaders);
        if (!launcherDownloads) return sendJson(res, 503, { error: 'downloads_unavailable' }, sessionHeaders);
        return launcherDownloads.handle(req, res, pathname);
      }
      if (pathname.startsWith('/api/launcher/danmaku/')) {
        const launcherDanmakuHeaders = { ...sessionHeaders, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
        if (!accounts) return sendJson(res, 404, { error: 'not_found' }, launcherDanmakuHeaders);
        const action = pathname.slice('/api/launcher/danmaku/'.length);
        const adminRoute = action === 'admin/nonce' ? { name: 'nonce', methods: ['GET'], params: ['action'] }
          : action === 'admin/mutes' ? { name: 'mutes', methods: ['GET', 'POST'], params: [] }
            : action === 'admin/word-review' ? { name: 'word-review', methods: ['GET', 'POST'], params: ['status', 'limit', 'cursor'] }
              : action === 'admin/events' ? { name: 'events', methods: ['GET'], params: [] }
                : /^admin\/mutes\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(action)
                  ? { name: 'lift', methods: ['DELETE'], params: [], muteId: action.slice('admin/mutes/'.length) }
                  : null;
        const allowedMethod = adminRoute ? adminRoute.methods.join(', ')
          : action === 'status' || action === 'nonce' ? 'GET'
            : action === 'messages' || action === 'review' || action === 'presence' ? 'POST'
              : null;
        if (!allowedMethod) return sendJson(res, 404, { error: 'not_found' }, launcherDanmakuHeaders);
        // Legacy routes keep rejecting any query string. Only admin/nonce and admin/word-review
        // opt into the allowlisted parser; admin/mutes and admin/events stay query-free.
        const adminParams = adminRoute ? (query === undefined ? {} : parseLauncherAdminQuery(query, adminRoute.params)) : undefined;
        if (adminRoute ? !adminParams : query !== undefined) {
          return sendJson(res, 400, { error: 'invalid_request' }, launcherDanmakuHeaders);
        }
        if (Object.hasOwn(req.headers, 'origin') || Object.hasOwn(req.headers, 'cookie')) {
          return sendJson(res, 403, { error: 'forbidden' }, launcherDanmakuHeaders);
        }
        if (!allowedMethod.split(', ').includes(req.method)) {
          return sendJson(res, 405, { error: 'method_not_allowed' }, { ...launcherDanmakuHeaders, Allow: allowedMethod });
        }
        const grant = launcherAuth.account(req, { allowBlocked: true });
        const account = grant && accounts.get(grant.id);
        if (!account || account.credentialVersion !== grant.credentialVersion || account.needsPasswordChange) {
          return sendJson(res, 401, { error: 'launcher_authorization_expired' }, launcherDanmakuHeaders);
        }
        if (adminRoute && !MODERATOR_ROLES.has(account.role)) {
          return sendJson(res, 403, { error: '当前账号无弹幕管理权限。', code: 'forbidden' }, launcherDanmakuHeaders);
        }
        if (adminRoute && req.method === 'POST' &&
            (typeof req.headers['content-type'] !== 'string' || !/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']))) {
          return sendJson(res, 415, { error: 'unsupported_media_type', code: 'unsupported_media_type' }, launcherDanmakuHeaders);
        }
        const adminScope = adminAction => `launcher-admin:${adminAction}:${account.id}`;
        try {
          if (action === 'status') {
            const canModerate = MODERATOR_ROLES.has(account.role);
            // Mirrors the console session projection: gold is the owner/admin posting right,
            // staff is the display role. Old clients read only muted/expiresAt.
            return sendJson(res, 200, { ...danmaku.accountMuteStatus(account.id, req), canModerate,
              staff: canModerate ? account.role : '', gold: EDITOR_ROLES.has(account.role) }, launcherDanmakuHeaders);
          }
          if (action === 'nonce') {
            return sendJson(res, 200, adminNonces.issue(`launcher-danmaku:${account.id}`), launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'nonce') {
            if (adminParams.action !== 'mute' && adminParams.action !== 'review') {
              return sendJson(res, 400, { error: '请选择有效的弹幕管理操作' }, launcherDanmakuHeaders);
            }
            const issued = adminNonces.issue(adminScope(adminParams.action));
            return sendJson(res, 200, { nonce: issued.nonce,
              expiresAt: new Date(Number(now()) + issued.expiresIn * 1000).toISOString() }, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'mutes' && req.method === 'GET') {
            if (typeof danmaku.listMutes !== 'function') throw new ContentError(503, '禁言记录暂时不可用');
            return sendJson(res, 200, { mutes: danmaku.listMutes() }, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'mutes') {
            const body = await readJson(req, 2048);
            if (!body || typeof body !== 'object' || Array.isArray(body) ||
                Object.keys(body).some(key => !['nonce', 'messageId', 'duration'].includes(key)) ||
                typeof body.messageId !== 'string' || !DANMAKU_ID.test(body.messageId)) {
              return sendJson(res, 400, { error: '禁言请求无效', code: 'invalid_mute' }, launcherDanmakuHeaders);
            }
            if (!adminNonces.consume(adminScope('mute'), body.nonce)) {
              return sendJson(res, 409, { error: '禁言请求已失效，请重试', code: 'stale_request' }, launcherDanmakuHeaders);
            }
            return sendJson(res, 201, { mute: await danmaku.muteMessage(body.messageId, body.duration ?? '30m') }, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'lift') {
            await danmaku.liftMute(adminRoute.muteId);
            return sendJson(res, 200, { removed: true }, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'word-review' && req.method === 'GET') {
            const status = adminParams.status ?? 'pending';
            if (!['pending', 'released', 'banned', 'all'].includes(status)) {
              return sendJson(res, 400, { error: '请选择有效的复核状态' }, launcherDanmakuHeaders);
            }
            const page = danmaku.listWordReviews({ cursor: adminParams.cursor,
              limit: adminParams.limit === undefined ? 50 : Number(adminParams.limit),
              ...(status === 'all' ? {} : { status }) });
            return sendJson(res, 200, page, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'word-review') {
            const body = await readJson(req, 2048);
            if (!body || typeof body !== 'object' || Array.isArray(body) ||
                Object.keys(body).some(key => !['nonce', 'messageId', 'action', 'duration'].includes(key)) ||
                typeof body.messageId !== 'string' || !DANMAKU_ID.test(body.messageId) ||
                !['release', 'ban'].includes(body.action)) {
              return sendJson(res, 400, { error: '复核请求无效', code: 'invalid_review' }, launcherDanmakuHeaders);
            }
            if (!adminNonces.consume(adminScope('review'), body.nonce)) {
              return sendJson(res, 409, { error: '复核请求已失效，请重试', code: 'stale_request' }, launcherDanmakuHeaders);
            }
            const decision = await danmaku.decideWordReview(body.messageId, body.action, body.duration);
            const { record, muted, expiresAt } = decision;
            return sendJson(res, 200, { id: record.id, status: record.status, action: body.action,
              muted, ...(expiresAt !== undefined && { expiresAt }), ...(record.sanction && { sanction: record.sanction }) }, launcherDanmakuHeaders);
          }
          if (adminRoute?.name === 'events') {
            const held = launcherAdminStreams.get(account.id) ?? 0;
            if (held >= MAX_LAUNCHER_ADMIN_STREAMS) {
              return sendJson(res, 429, { error: '管理连接过多，请关闭其他窗口后重试', code: 'too_many_streams' },
                { ...launcherDanmakuHeaders, 'Retry-After': '30' });
            }
            launcherAdminStreams.set(account.id, held + 1);
            res.writeHead(200, { ...launcherDanmakuHeaders, Connection: 'keep-alive',
              'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
              'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
            res.write('retry: 5000\n\n');
            res.write('event: ready\ndata: {"authenticated":true}\n\n');
            const unsubscribe = danmaku.subscribeWordReview(payload => {
              if (!res.destroyed) res.write(`event: word-review\ndata: ${JSON.stringify(payload)}\n\n`);
            });
            const ping = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n'); }, 15_000);
            ping.unref();
            let released = false;
            const release = () => {
              if (released) return;
              released = true;
              clearInterval(ping);
              unsubscribe();
              const remaining = (launcherAdminStreams.get(account.id) ?? 1) - 1;
              if (remaining > 0) launcherAdminStreams.set(account.id, remaining);
              else launcherAdminStreams.delete(account.id);
            };
            res.once('close', release);
            res.once('error', release);
            return undefined;
          }
          if (action === 'messages') {
            return await danmaku.sendMember(req, res, launcherDanmakuHeaders, async nonce => {
              if (!adminNonces.consume(`launcher-danmaku:${account.id}`, nonce)) return null;
              const currentGrant = launcherAuth.account(req, { allowBlocked: true });
              const current = currentGrant && currentGrant.id === account.id && accounts.get(currentGrant.id);
              if (!current || current.credentialVersion !== currentGrant.credentialVersion || current.needsPasswordChange) return null;
              const profile = accounts.getProfile(current.id);
              const sponsor = await isSponsor(current.id);
              const rankTags = await rankTagsFor(current, sponsor);
              return {
                id: current.id,
                nickname: profile?.nickname || '',
                avatar: profile?.avatar,
                deviceSubject: danmaku.accountDeviceSubject?.(req),
                staff: MODERATOR_ROLES.has(current.role) ? current.role : undefined,
                sponsor,
                rankTags,
              };
            });
          }
          if (action === 'review') {
            return await danmaku.showReview(req, res, launcherDanmakuHeaders);
          }
          if (!presence) return sendJson(res, 200, { active: false }, launcherDanmakuHeaders);
          if (!danmaku.isActiveNow() || danmaku.accountMuteStatus(account.id, req).muted) {
            presence.remove(account.uid);
            return sendJson(res, 200, { active: false }, launcherDanmakuHeaders);
          }
          const profile = accounts.getProfile(account.id);
          const active = presence.heartbeat({
            authenticated: true,
            sending: true,
            identity: { ...account, avatar: profile?.avatar || '' },
          });
          return sendJson(res, 200, { active }, launcherDanmakuHeaders);
        } catch (error) {
          // An SSE stream has already written its headers, so a late failure can only close it.
          if (res.headersSent) { res.destroy(); return undefined; }
          return accountError(res, error, launcherDanmakuHeaders);
        }
      }
      if (query && (pathname === '/api/launcher/auth/browser-ticket' || pathname.startsWith('/api/launcher/personal/'))) {
        return sendJson(res, 400, { error: 'invalid_request' }, sessionHeaders);
      }
      if (pathname.startsWith('/api/launcher/personal/') &&
          !['/api/launcher/personal/inspect', '/api/launcher/personal/confirm', '/api/launcher/personal/profile'].includes(pathname)) {
        return sendJson(res, 404, { error: 'not_found' }, sessionHeaders);
      }
      const result = pathname === '/api/launcher/auth/browser-ticket' ? await launcherAuth.browserTicket(req)
        : pathname.startsWith('/api/launcher/personal/') ? await launcherAuth.personal(req, pathname.slice('/api/launcher/personal/'.length))
          : pathname === '/api/launcher/auth/session' ? await launcherAuth.session(req, query || '')
            : pathname === '/api/launcher/auth/cancel' ? await launcherAuth.cancel(req)
              : pathname === '/api/launcher/auth/consent' ? await launcherAuth.consent(req)
                : pathname === '/api/launcher/auth/token' ? await launcherAuth.token(req)
                  : pathname === '/api/launcher/auth/refresh' ? await launcherAuth.refresh(req)
                    : pathname === '/api/launcher/preferences' ? await launcherAuth.preferences(req)
                      : await launcherAuth.revoke(req);
      return sendJson(res, result.status, result.body, { ...sessionHeaders, ...result.headers }, req);
    }
    const redirect = location => {
      res.writeHead(302, { ...sessionHeaders, Location: location });
      return res.end();
    };
    if (pathname === SESSION_EXCHANGE) {
      if (!loginExchange) {
        diagnostic.note('exchange_context_rejected');
        return forbidAdmin(res, { status: 403 }, sessionHeaders);
      }
      const headers = { ...sessionHeaders, ...loginExchange };
      if (req.method === 'OPTIONS') {
        res.writeHead(204, headers);
        return res.end();
      }
      diagnostic.recordSuccess();
      try { return await auth.handleExchange(req, res, { ...sessionOptions, headers }); }
      catch (error) {
        diagnostic.note('exchange_service_error');
        if (!res.destroyed && !res.headersSent) return sendJson(res, 400, { error: '无法完成登录，请重试' }, headers);
        if (res.headersSent) res.destroy();
        return;
      }
    }
    // Exact public-danmaku routes only. Keep them behind the listener's origin
    // check above, and do not grant the account host or public site admin access.
    const widgetOrigin = expectedOrigin || parseLoopbackOrigin(host);
    const widgetDevice = () => req.method === 'GET' ? danmaku.issueBrowserDevice(req, widgetOrigin) : {};
    if (!onOldHost && !onAccountHost && TRAFFIC_ROUTES.has(pathname)) {
      const permission = browserPermission(req);
      if (permission.status !== 200) return forbidAdmin(res, permission, sessionHeaders);
      return site.serveTraffic(req, res, pathname);
    }
    if (!onOldHost && isPublicDanmakuRoute(pathname)) {
      if (!widgetOrigin) return sendJson(res, 400, { error: '请求地址无效' }, sessionHeaders);
      return servePublicDanmaku(danmaku, req, res, pathname, {
        origin: widgetOrigin.origin,
        clientAddress: clientKey,
        adminOrigin: onAccountHost ? null : widgetOrigin.origin,
        ...(accounts && !onAccountHost && { getModeratorRole: () => {
          const permission = browserPermission(req, MODERATOR_ROLES);
          return permission.status === 200 ? permission.identity?.role : undefined;
        } }),
        publicOnly: isObsDanmakuSurface(query),
      });
    }
    if (!onOldHost && pathname === MUSIC_PATH) return serveMusicPlaylist(req, res, music.read);
    if (!onOldHost && pathname === SITE_NOTICES_PATH) return feedback.handlePublic(req, res, pathname);
    if (onAccountHost && navigation && (pathname === '/' || loginPage)) {
      const headers = { ...adminPageHeaders, 'Content-Security-Policy': adminPageHeaders['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ${consolePublic.origin}`) };
      return serveHtml(res, 'admin/login.html', req, { ...headers, ...widgetDevice() }, html => renderAdminHeader(html, req));
    }
    if (pathname === REGISTER_PATH) {
      diagnostic.recordSuccess();
      if (accounts && (onAccountHost || !accountPublic)) {
        if (Boolean(danmaku.isDeviceMuted?.(req))) return sendJson(res, 403, { error: '此设备已被管理员封禁，无法注册账号' }, sessionHeaders);
        return registerAccount(req, res, clientKey, sessionHeaders);
      }
      diagnostic.note('registration_wrong_host');
      return sendJson(res, 404, { error: '没有这个注册入口' }, sessionHeaders);
    }
    if (onAccountHost && pathname !== ADMIN_SESSION && !ACCOUNT_PAGE_ASSETS.has(pathname)) {
      if (navigation && !pathname.startsWith('/api/')) return redirect(`${consolePublic.origin}/admin/`);
      diagnostic.note('console_route_on_account_host');
      return forbidAdmin(res, { status: 403 }, sessionHeaders);
    }
    if (onOldHost && navigation && !pathname.startsWith('/api/')) {
      return redirect(loginPage ? accountPublic.origin : `${consolePublic.origin}/admin/`);
    }
    const contentRoute = /^\/api\/admin\/content(?:\/([a-z]+))?\/?$/.exec(pathname);
    if (onOldHost && !contentRoute) {
      diagnostic.note('console_route_on_legacy_host');
      return forbidAdmin(res, { status: 403 }, sessionHeaders);
    }
    const accountMatch = /^\/api\/admin\/accounts\/([a-f0-9-]{36})(?:\/reset-password)?$/.exec(pathname);
    if (accounts && (pathname === ADMIN_ACCOUNTS || pathname === ACCOUNT_PROFILE || pathname === ACCOUNT_PASSWORD || accountMatch)) {
      return handleAccounts(req, res, pathname, accountMatch?.[1], sessionHeaders, sessionOptions);
    }
    if (pathname === ADMIN_SPONSORS || pathname === ADMIN_SPONSOR_ACCOUNTS || pathname.startsWith(`${ADMIN_SPONSOR_ACCOUNTS}/`)) {
      return handleAdminSponsors(req, res, pathname, query, clientKey, sessionHeaders);
    }
    if (pathname === COMMUNITY_RATINGS_PATH) {
      return await handleCommunityRatings(req, res, query, { ...adminHeaders, Connection: 'close', ...cors }, cors, clientKey);
    }
    if (pathname.startsWith(`${ADMIN_DANMAKU}/`)) {
      return await handleAdminDanmaku(req, res, pathname, query, clientKey, { ...adminHeaders, Connection: 'close', ...cors }, cors);
    }
    const downloadId = ADMIN_DOWNLOAD.exec(pathname)?.[1];
    if (pathname === ADMIN_DOWNLOADS || downloadId) {
      const permission = browserPermission(req, EDITOR_ROLES);
      if (permission.status !== 200) return forbidAdmin(res, permission, sessionHeaders);
      return await downloads.handleAdmin(req, res, { id: downloadId, query, publicOrigin: siteOriginForAdmin(req), headers: sessionHeaders });
    }
    if (ADMIN_FEEDBACK_ROUTE.test(pathname)) {
      const permission = editorialPermission(req, clientKey);
      const headers = sessionHeaders;
      if (permission.status !== 200) return forbidAdmin(res, permission, headers);
      try {
        return await feedback.handleAdmin(req, res, pathname, query, headers);
      } catch (error) {
        if (res.headersSent) res.destroy();
        else if (!res.destroyed) sendJson(res, 503, { error: '反馈或通知暂时不可用' }, headers);
      }
      return;
    }
    if (pathname === ADMIN_SESSION) {
      if (req.method === 'POST' && onConsoleHost) {
        diagnostic.note('login_post_on_console_host');
        return forbidAdmin(res, { status: 403 }, sessionHeaders);
      }
      if (req.method === 'POST' || req.method === 'DELETE') diagnostic.recordSuccess();
      try {
        if (req.method === 'POST' && Boolean(danmaku.isDeviceMuted?.(req))) {
          return sendJson(res, 403, { error: '此设备已被管理员封禁，无法登录' }, sessionHeaders);
        }
        return await auth.handleSession(req, res, {
          ...sessionOptions,
          headers: sessionHeaders,
          handoff: onAccountHost,
          consoleOrigin: onAccountHost ? consolePublic.origin : undefined,
        });
      } catch (err) {
        if (res.destroyed) return;
        diagnostic.note('session_service_error');
        console.error('Admin session request failed:', err.code || err.name);
        return sendJson(res, 500, { error: '暂时无法处理登录' }, { ...adminHeaders, Connection: 'close' });
      }
    }
    if (contentRoute) {
      const permission = editorialPermission(req, clientKey, true);
      if (permission.status !== 200) return forbidAdmin(res, permission, sessionHeaders);
      try {
        if (req.method === 'GET') return contentReply(res, store.read(contentRoute[1]));
        if (req.method === 'PUT') {
          const next = await readJson(req);
          if (accounts && permission.identity && browserPermission(req, EDITOR_ROLES).status !== 200) {
            return forbidAdmin(res, { status: 403 }, sessionHeaders);
          }
          return contentReply(res, await store.write(next, req.headers['if-match'], contentRoute[1]));
        }
        return sendJson(res, 405, { error: '仅支持 GET 或 PUT' }, { Allow: 'GET, PUT', Connection: 'close' });
      } catch (err) {
        if (res.destroyed) return;
        if (err instanceof ContentError) return sendJson(res, err.status, { error: err.message, details: err.details }, { Connection: 'close' });
        console.error('Admin request failed:', err.code || err.name);
        return sendJson(res, 500, { error: '后台暂时无法完成请求' }, { Connection: 'close' });
      }
    }
    if (navigation) {
      if (pathname === ADMIN_SPONSOR_PREVIEW) {
        if (publicSite) return redirect(new URL('/thanks/', publicSite.origin).href);
        const listener = site.address();
        if (!listener) return sendJson(res, 503, { error: '公开站点尚未启动' }, sessionHeaders);
        const hostname = listener.family === 'IPv6' ? '[::1]' : '127.0.0.1';
        return redirect(`http://${hostname}:${listener.port}/thanks/`);
      }
      const file = ADMIN_FILES[pathname];
      if (file?.endsWith('.html')) {
        const isLoginPage = file === 'admin/login.html';
        const signedIn = auth.hasSession(req);
        if (onConsoleHost && isLoginPage) return redirect(signedIn ? '/admin/' : `${accountPublic.origin}/`);
        if (isLoginPage === signedIn) return redirect(signedIn ? '/admin/' : onConsoleHost ? `${accountPublic.origin}/` : '/admin/login');
        if (accounts && (file === 'admin/feedback.html' || file === 'admin/sponsors.html')) {
          const permission = browserPermission(req, EDITOR_ROLES);
          if (permission.status !== 200) return forbidAdmin(res, permission, sessionHeaders);
        }
        return serveHtml(res, file, req, { ...adminPageHeaders, ...widgetDevice() }, html => renderAdminHeader(html, req));
      }
      if (file) return serveStatic(res, file, req);
    }
    return sendJson(res, 404, { error: '没有这个后台页面' }, adminHeaders);
  });

  const site = createPublicServer({
    getSponsors: getPublishedSponsors,
    async getSponsorAvatar(id) {
      const { sponsors } = await sponsorStore.read();
      const entry = sponsors.find(sponsor => sponsor.id === id);
      return entry ? accounts?.getProfile(entry.accountId)?.avatar : undefined;
    },
    getContent: getPublishedContent,
    getDashboard() {
      return dashboard.get(store.read().content);
    },
    traffic,
    trafficPeer: mirrorTraffic,
    trafficHistoryPath: path.join(runtimeDir, 'traffic-history.json'),
    publicOrigin,
    now,
    danmaku,
    feedbackHandler: feedback.handlePublic,
    downloadHandler: downloads.handlePublic,
    readSiteMaintenance: siteMaintenance.read,
    readDownloadCatalog: () => downloads.listPublic(publicSite?.origin ||
      `http://${site.address().family === 'IPv6' ? '[::1]' : '127.0.0.1'}:${site.address().port}`),
    readMusicPlaylist: music.read,
    readHardwareCheck: () => hardwareCache?.read(),
    pageImageOrigin: advertisedAdminOrigin,
    repositoryImages,
  });
  if (hardwareCache) {
    site.once('listening', () => hardwareCache.start());
    site.once('close', () => hardwareCache.stop());
  }
  if (githubRefreshTickMs > 0) {
    let timer;
    const refresh = async () => {
      try {
        await dashboard.refreshGitHub(store.read('projects').content);
      } catch (error) {
        console.warn('GitHub stats refresh failed:', error.code || error.name);
      }
    };
    site.once('listening', () => {
      void refresh();
      timer = setInterval(refresh, githubRefreshTickMs);
      timer.unref();
    });
    site.once('close', () => clearInterval(timer));
  }
  if (repositoryImages) {
    const refresh = () => Promise.resolve()
      .then(() => repositoryImages.refresh(store.read().content.projects))
      .catch(error => console.warn('Repository avatar refresh failed:', error.code || error.name));
    site.once('listening', () => {
      void refresh();
      const timer = setInterval(refresh, 120_000);
      timer.unref();
      site.once('close', () => clearInterval(timer));
    });
  }
  if (qqGroupCounts) {
    let timer;
    let closed = false;
    async function refreshQQGroups() {
      try {
        await qqGroupCounts.refresh(store.read('community').content.groups);
      } catch (error) {
        console.warn('QQ group member count refresh failed:', error.code || error.name);
      } finally {
        // Start the next window after the last sample so the collector cache has expired.
        if (!closed) {
          timer = setTimeout(refreshQQGroups, QQ_GROUP_REFRESH_MS);
          timer.unref();
        }
      }
    }
    site.once('listening', refreshQQGroups);
    site.once('close', () => {
      closed = true;
      clearTimeout(timer);
    });
  }
  const closeDanmaku = () => danmaku.close();
  site.closeDanmaku = closeDanmaku;
  function startStarScout(sourceSocket) {
    if (!accounts || typeof accounts.findIdByUid !== 'function') return null;
    const handler = createStarScoutHandler({
      resolveSubmission: createStarScoutSource(sourceSocket),
      findAccountByUid: uid => {
        const id = accounts.findIdByUid(uid);
        return id ? { id } : null;
      },
      isPublicRepository: repo => store.read('projects').content.some(project =>
        project.repo.toLowerCase() === repo.toLowerCase()),
      rankGrants, readJson, log: error => console.warn('Star Scout automation:', error.status || error.code || error.name),
    });
    return startStarScoutSocket({ runtimeDir, handler });
  }
  return { site, admin, closeDanmaku, startStarScout };
}

// A mirror may hold onto an old content snapshot while the main site is unavailable.
// Expire the count independently of the editorial content and its revision.
function publicContentResponse(payload, now) {
  const community = payload.content?.community;
  const groups = community?.groups;
  if (!Array.isArray(groups) || !groups.some(group => group && Object.hasOwn(group, 'occupancy'))) {
    return { payload, etag: payload.revision };
  }
  const fresh = [];
  const projected = groups.map(group => {
    if (!group || !Object.hasOwn(group, 'occupancy')) return group;
    const { occupancy, ...base } = group;
    const { memberCount, observedAt } = occupancy ?? {};
    const observed = Date.parse(observedAt);
    if (!Number.isSafeInteger(memberCount) || memberCount < 0 || memberCount > 100000 ||
        !Number.isFinite(observed) || observed > now + 60_000 || now - observed >= QQ_GROUP_TTL_MS) return base;
    fresh.push([group.number, memberCount, observedAt]);
    return { ...base, occupancy: { memberCount, observedAt } };
  });
  const etag = fresh.length ? '"' + crypto.createHash('sha256').update(JSON.stringify([payload.revision, fresh])).digest('hex') + '"'
    : payload.revision;
  return { etag, payload: { ...payload, content: { ...payload.content, community: { ...community, groups: projected } } } };
}

function createPublicServer({
  getContent, getSponsors, getSponsorAvatar, getDashboard, traffic, trafficPeer, trafficHistoryPath, readTrafficHistory,
  publicOrigin, renderPage, readMirrorHealth, danmakuOptions, feedbackHandler, feedbackUpstream, now = Date.now,
  mirrorAccess,
  adminProxy, downloadHandler, readDownloadCatalog, readSiteMaintenance,
  danmaku = createDanmaku({ ...danmakuOptions, publicOrigin, readJson, sendJson, now }),
  readMusicPlaylist, readHardwareCheck, pageImageOrigin, httpMirrorMusic = false, repositoryImages,
}) {
  const history = trafficHistoryPath && typeof traffic?.readSnapshot === 'function'
    ? createTrafficHistory({ filePath: trafficHistoryPath, getSnapshot: traffic.readSnapshot, now })
    : null;
  const feedback = feedbackHandler || (feedbackUpstream && createFeedbackRelay({ ...feedbackUpstream, readJson, sendJson }));
  const getTrafficHistory = readTrafficHistory || history?.read;
  const events = traffic?.subscribe ? createTrafficEvents({ traffic, peer: trafficPeer }) : null;
  let draining = false;

  function serveTraffic(req, res, pathname, allowLocalEvents = false) {
    if (draining) return sendJson(res, 503, { error: '网站正在重新启动' }, { Connection: 'close', 'Retry-After': '1' });
    if (pathname === '/api/traffic' && traffic) return traffic(req, res);
    if (pathname === '/api/traffic/events' && events) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
      const raw = allowLocalEvents && new URLSearchParams(req.url.split('?', 2)[1]).get('scope') === 'local';
      return events.open(res, raw);
    }
    if (pathname === '/api/traffic/history' && getTrafficHistory) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
      return Promise.resolve().then(getTrafficHistory).then(payload => {
        if (res.destroyed) return;
        if (!payload) return sendJson(res, 503, { error: '访问趋势暂不可用' });
        return sendJson(res, 200, payload, {}, req);
      }, () => {
        if (!res.destroyed) sendJson(res, 503, { error: '访问趋势暂不可用' });
      });
    }
    return sendJson(res, 404, { error: '没有这个统计入口' });
  }

  const site = http.createServer((req, res) => {
    if (draining) return sendJson(res, 503, { error: '网站正在重新启动' }, { Connection: 'close', 'Retry-After': '1' });
    let url, pathname;
    try {
      url = new URL(req.url || '/', 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bad Request');
    }
    if (publicOrigin === PRIMARY_ORIGIN && pathname === '/api/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { Allow: 'GET, HEAD' });
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    if (pathname === '/api/site-guide' || pathname === '/api/site-maintenance') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD' });
      if ([...url.searchParams.keys()].some(key => key !== 'lang') || url.searchParams.getAll('lang').length > 1) {
        return sendJson(res, 400, { error: 'invalid_query' });
      }
      const locale = resolveLocale(url.searchParams.get('lang'));
      const headers = { 'Content-Language': locale };
      if (pathname === '/api/site-guide') return sendJson(res, 200, readPublicSiteGuide(locale), headers, req);
      return Promise.resolve().then(() => readSiteMaintenance?.(locale)).catch(() => null).then(data => {
        if (!res.destroyed) sendJson(res, data?.available === true ? 200 : 503,
          data?.available === true ? data : { available: false, updatedAt: null, entries: [] }, headers, req);
      });
    }
    if (downloadHandler && (pathname === PUBLIC_DOWNLOADS || pathname.startsWith(`${PUBLIC_DOWNLOADS}/`))) {
      return downloadHandler(req, res, pathname);
    }
    if (readDownloadCatalog && pathname === PUBLIC_DOWNLOAD_CATALOG) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return Promise.resolve().then(() => readDownloadCatalog(req)).then(files => {
        if (!res.destroyed) return sendJson(res, 200, { files }, {}, req);
      }, () => {
        if (!res.destroyed) return sendJson(res, 503, { error: 'downloads_unavailable' });
      });
    }
    if (adminProxy && (pathname === '/account' || pathname.startsWith('/account/') ||
        pathname === '/admin' || pathname.startsWith('/admin/') ||
        pathname === '/api/admin' || pathname.startsWith('/api/admin/'))) {
      return adminProxy(req, res, pathname, url.search);
    }
    if (mirrorAccess && pathname.startsWith('/api/mirror-access/')) {
      return mirrorAccess.handle(req, res, pathname);
    }
    if (mirrorAccess && (pathname === '/access/' || pathname === '/access')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { Allow: 'GET, HEAD' });
      return serveHtml(res, 'mirror-access.html', req, {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
    }
    if (readMirrorHealth && pathname === '/api/mirror-health') {
      const mirrorProbe = req.headers.origin === PRIMARY_ORIGIN;
      const headers = {
        'Cache-Control': 'no-store',
        ...(mirrorProbe ? { 'Access-Control-Allow-Origin': PRIMARY_ORIGIN, Vary: 'Origin, Accept-Encoding' } : {}),
      };
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { ...headers, Allow: 'GET' });
      return readMirrorHealth().then(primaryAvailable => {
        if (!res.destroyed) return sendJson(res, 200, { primaryAvailable }, headers);
      });
    }
    const repositoryOwner = repositoryImages && REPOSITORY_IMAGE_PATH.exec(pathname)?.[1];
    if (repositoryOwner) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { Allow: 'GET, HEAD' });
      }
      return Promise.resolve().then(() => repositoryImages.read(repositoryOwner)).then(image => {
        if (res.destroyed) return;
        if (!image) return sendJson(res, 404, { error: '暂无仓库头像' });
        const { bytes, contentType } = image;
        const eTag = '"' + crypto.createHash('sha256').update(bytes).digest('hex') + '"';
        const headers = {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=1800',
          ETag: eTag,
        };
        if (req.headers['if-none-match'] === eTag) {
          res.writeHead(304, headers);
          return res.end();
        }
        res.writeHead(200, { ...headers, 'Content-Length': bytes.length });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }, () => {
        if (!res.destroyed) sendJson(res, 503, { error: '暂时无法读取仓库头像' });
      });
    }
    if (getSponsors && pathname === SPONSORS_PATH) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
      return Promise.resolve().then(getSponsors).then(sponsors => {
        if (!res.destroyed) return sendJson(res, 200, { sponsors }, { 'Cache-Control': 'no-cache' }, req);
      }, error => {
        console.error('Sponsor list request failed:', error.code || error.name);
        if (!res.destroyed) sendJson(res, 503, { error: '鸣谢名单暂时不可用' });
      });
    }
    if (getSponsorAvatar && pathname.startsWith(`${SPONSORS_PATH}/`)) {
      const match = /^\/api\/sponsors\/([^/]+)\/avatar$/.exec(pathname);
      if (!match || !SPONSOR_UUID.test(match[1])) return sendJson(res, 404, { error: '没有这个头像' });
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { Allow: 'GET, HEAD', Connection: 'close' });
      }
      return getSponsorAvatar(match[1]).then(avatar => {
        if (!res.destroyed) return serveSponsorAvatar(req, res, avatar);
      }, () => {
        if (!res.destroyed) return sendJson(res, 503, { error: '头像暂时不可用' });
      });
    }
    if (feedback && PUBLIC_FEEDBACK_ROUTES.has(pathname)) {
      return Promise.resolve().then(() => feedback(req, res, pathname)).catch(() => {
        if (res.headersSent) res.destroy();
        else if (!res.destroyed) sendJson(res, 503, { error: '反馈或通知暂时不可用' }, { Connection: 'close' });
      });
    }
    if (isPublicDanmakuRoute(pathname)) return servePublicDanmaku(danmaku, req, res, pathname);
    if (TRAFFIC_ROUTES.has(pathname)) return serveTraffic(req, res, pathname, true);
    if (pathname === RSS_PATH) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '只支持 GET 或 HEAD' }, { Allow: 'GET, HEAD', Connection: 'close' });
      try {
        const { timeline } = getDashboard();
        return serveNewsFeed(req, res, timeline, publicOrigin, resolveLocale(url.searchParams.get('lang')));
      } catch (err) {
        console.error('RSS request failed:', err.code || err.name);
        return sendJson(res, 503, { error: '新闻订阅暂时不可用' });
      }
    }
    if (readMusicPlaylist && pathname === MUSIC_PATH) return serveMusicPlaylist(req, res, readMusicPlaylist);
    if (pathname === '/api/content') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
      const data = getContent();
      if (!data) return sendJson(res, 503, { error: '内容正在同步' });
      const locale = resolveLocale(url.searchParams.get('lang'));
      const { payload: source, etag: defaultEtag } = publicContentResponse(data, now());
      const payload = { ...source, content: localizePublicContent(source.content, locale) };
      const etag = locale === DEFAULT_LOCALE ? defaultEtag
        : '"' + crypto.createHash('sha256').update(JSON.stringify([locale, payload])).digest('hex') + '"';
      const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'Content-Language': locale, Vary: 'Accept-Encoding' };
      if (matchesIfNoneMatch(req, etag)) {
        res.writeHead(304, headers);
        return res.end();
      }
      return sendJson(res, 200, payload, headers, req);
    }
    if (pathname === '/api/dashboard') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' }, { Allow: 'GET', Connection: 'close' });
      try {
        const payload = getDashboard();
        if (!payload) return sendJson(res, 503, { error: '工程档案正在同步' });
        const locale = resolveLocale(url.searchParams.get('lang'));
        return sendJson(res, 200, localizeDashboard(payload, locale), { 'Cache-Control': 'no-cache', 'Content-Language': locale }, req);
      } catch (err) {
        console.error('Dashboard request failed:', err.code || err.name);
        return sendJson(res, 503, { error: '工程档案暂时不可用' });
      }
    }
    if (pathname === HARDWARE_PATH) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET', Connection: 'close' });
      const snapshot = readHardwareCheck?.();
      if (!snapshot) return sendJson(res, 503, { error: 'hardware_data_unavailable' }, { 'Retry-After': '60' }, req);
      return sendJson(res, 200, {
        ...snapshot, stale: now() - Date.parse(snapshot.syncedAt) >= HARDWARE_REFRESH_MS,
      }, {}, req);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const widgetDevice = () => req.method === 'GET' ? danmaku.issueBrowserDevice(req) : {};
      if (pathname === OBS_CONFIG_PATH || pathname === '/obs') return serveHtml(res, OBS_STATIC_FILES[OBS_CONFIG_PATH], req, {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      if (pathname === OBS_PAGE_PATH) return serveHtml(res, OBS_STATIC_FILES[OBS_PAGE_PATH], req, {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      const publicPage = file => {
        const policy = publicPagePolicy(pageImageOrigin?.(req), httpMirrorMusic, publicOrigin === PRIMARY_ORIGIN, publicOrigin === MIRROR_ORIGIN, file === 'launcher.html');
        const renderPublic = html => {
          const rendered = renderPage ? renderPage(html) : html;
          const marker = policy.replace(/"/g, '&quot;');
          const withWatcher = publicOrigin === PRIMARY_ORIGIN
            ? rendered.replace('</head>', '<meta name="port-page-failover-mode" content="public"><link rel="stylesheet" href="/assets/failover-watch.css"><script defer src="/assets/i18n-failover-watch.js"></script><script defer src="/assets/failover-watch.js"></script></head>')
            : rendered;
          return withWatcher.replace(/<meta\s+name="port-page-csp"[^>]*\/?\s*>/i,
            `<meta name="port-page-csp" content="${marker}" />`);
        };
        return serveHtml(res, file, req, {
          ...widgetDevice(), 'Content-Security-Policy': policy,
          'X-Content-Type-Options': 'nosniff',
        }, renderPublic);
      };
      if (pathname === '/' || pathname === '/index.html') return publicPage('index.html');
      if (readDownloadCatalog && (pathname === PUBLIC_DOWNLOAD_PAGE || pathname === '/download')) return publicPage('download.html');
      if (pathname === '/community-rating/' || pathname === '/community-rating') return publicPage('community-rating.html');
      if (pathname === '/can-i-run/' || pathname === '/can-i-run') return publicPage('hardware-check.html');
      if (pathname === '/playtest/' || pathname === '/playtest') return publicPage('playtest.html');
      if (pathname === '/launcher/' || pathname === '/launcher') return publicPage('launcher.html');
      if (pathname === '/about/' || pathname === '/about') {
        return publicPage('about.html');
      }
      if (feedback && (pathname === '/feedback/' || pathname === '/feedback')) {
        return publicPage('feedback.html');
      }
      if (getSponsors) {
        if (pathname === '/thanks/' || pathname === '/thanks') {
          return publicPage('thanks.html');
        }
        if (pathname === '/thanks.js' || pathname === '/thanks.css') return serveStatic(res, pathname.slice(1), req);
      }
      if (STATIC_FILES[pathname]) return serveStatic(res, STATIC_FILES[pathname], req);
      if (pathname.startsWith('/assets/')) return serveStatic(res, pathname.slice(1), req);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });
  site.on('listening', () => {
    danmaku.start();
    if (traffic) trafficPeer?.start();
    history?.start();
  });
  site.beginShutdown = () => {
    if (draining) return;
    draining = true;
    if (traffic) trafficPeer?.stop();
    history?.stop();
    // These streams hold the server open until explicitly disconnected.
    events?.close();
    danmaku.disconnectClients();
  };
  site.on('close', () => {
    if (draining) return;
    site.beginShutdown();
    void danmaku.close();
  });
  if (readMirrorHealth) {
    site.mirrorModeration = {
      listOfflineMessages: () => danmaku.listOfflineMessages(),
      muteOfflineMessage: (id, duration) => danmaku.muteOfflineMessage(id, duration),
      removeOfflineMessage: id => danmaku.removeOfflineMessage(id),
    };
  }
  site.closeDanmaku = () => danmaku.close();
  site.serveTraffic = serveTraffic;
  return site;
}

async function closeSiteServers(site, admin, starScout, accounts) {
  const listeners = [site, admin, starScout].filter(Boolean);
  site.beginShutdown();
  const deadline = setTimeout(() => {
    for (const listener of listeners) listener.closeAllConnections?.();
  }, 8000);
  deadline.unref();
  try {
    await Promise.all(listeners.map(listener => new Promise(resolve => {
      listener.close(resolve);
      listener.closeIdleConnections?.();
    })));
    await site.closeDanmaku();
  } finally {
    clearTimeout(deadline);
    await accounts?.close?.();
  }
}

function closeOnSignal(site, admin, starScout, accounts) {
  let stopping;
  function stop() {
    stopping ??= closeSiteServers(site, admin, starScout, accounts).catch(error => {
      console.error('Cannot shut down site:', error.code || error.name);
      process.exitCode = 1;
    });
  }
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

async function start() {
  const port = Number(process.env.PORT || 6543);
  const adminPort = Number(process.env.ADMIN_PORT || 10001);
  const host = process.env.HOST || '127.0.0.1';
  const adminHost = process.env.ADMIN_HOST || '127.0.0.1';
  if (!['127.0.0.1', '::1'].includes(adminHost)) throw new Error('后台进程必须绑定回环地址，公网访问请使用 HTTPS 反向代理');
  if (![port, adminPort].every(n => Number.isInteger(n) && n > 0 && n <= 65535) || port === adminPort) throw new Error('网站与后台需要两个不同的有效端口');
  const accounts = createAdminAccountStore();
  await accounts?.initialize();
  const runtimeDir = path.resolve(process.env.TRACKER_RUNTIME_DIR || path.join(ROOT, '.runtime'));
  const music = createMusic({ snapshotFile: path.join(runtimeDir, 'music-playlist.json') });
  const hardwareCache = createHardwareCache({
    filePath: path.join(runtimeDir, 'hardware-check.json'),
    load: fetchHardwareSnapshot,
    respectCachedInterval: true,
    onError: error => console.warn('Hardware configuration refresh failed:', error.code || error.message),
  });
  const repositoryImages = createRepositoryImages({ directory: path.join(runtimeDir, 'repository-avatars') });
  const qqGroupCounts = createQQGroupCounts();
  const { site, admin, startStarScout } = createSiteServers({ accounts, runtimeDir, music, hardwareCache, repositoryImages, qqGroupCounts,
    githubRefreshTickMs: 60_000,
  });
  site.on('listening', () => { void music.start(); });
  site.on('close', () => { void music.stop(); });
  site.listen(port, host, () => console.log(`Port Tracker: http://${host}:${port}/`));
  admin.listen(adminPort, adminHost, () => console.log(`Port Tracker Admin: http://${adminHost === '::1' ? '[::1]' : adminHost}:${adminPort}/admin/`));
  // Only the separately provisioned, fixed main-host verifier enables the private listener.
  const submissionSource = '/run/vi-star-scout-source/verify.sock';
  let starScout;
  if (fs.existsSync('/etc/systemd/system/vi-star-scout-source.service')) {
    try { starScout = await startStarScout(submissionSource); }
    catch (error) { console.warn('Cannot start private Star Scout socket:', error.code || error.name); }
  }
  closeOnSignal(site, admin, starScout, accounts);
}

if (require.main === module) {
  start().catch(error => {
    console.error('启动站点失败:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { createSiteServers, createPublicServer, closeSiteServers, closeOnSignal };


