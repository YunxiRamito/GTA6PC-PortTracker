'use strict';

const fs = require('node:fs/promises');
const { isIP } = require('node:net');
const path = require('node:path');
const { createAdminAuth } = require('./_admin-auth');

const API_PREFIX = '/api/harness/';
const SESSION = `${API_PREFIX}session`;
const LOGIN = '/harness/login';
const HOME = '/harness/';
const HARNESS_LOGIN_ASSETS = new Set([
  '/assets/site-scrollbars.js',
  '/assets/site-scrollbars.css',
  '/assets/vendor/overlayscrollbars-2.17.0.min.js',
  '/assets/vendor/overlayscrollbars-2.17.0.min.css',
]);
// The Harness virtual host also uses this list of exact asset paths.
const HARNESS_WIDGET_ASSETS = Object.freeze([
  ...HARNESS_LOGIN_ASSETS,
  '/assets/site-topbar.css', '/assets/site-widgets.css', '/assets/i18n.css', '/assets/navigation.js',
  '/assets/ui/fluent.svg', '/assets/ui/vi-mark.webp', '/assets/ui/barlow-400-latin.woff2',
  '/assets/ui/barlow-700-latin.woff2', '/assets/ui/barlow-condensed-700-latin.woff2',
  '/assets/ui/barlow-condensed-900-latin.woff2', '/assets/i18n.js', '/assets/i18n-pages.js',
  '/assets/i18n-widgets.js', '/assets/vendor/opencc-cn2t-1.4.2.js',
  '/assets/traffic.js', '/assets/traffic-history.js',
  '/assets/danmaku.css', '/assets/danmaku-quote.css', '/assets/danmaku-mentions.css', '/assets/danmaku-activity.css',
  '/assets/danmaku-mount.js', '/assets/danmaku-quote.js', '/assets/danmaku-mentions-input-guards.js',
  '/assets/danmaku-mentions.js', '/assets/danmaku-renderer.js', '/assets/danmaku-activity.js',
  '/assets/danmaku-activity-view.js', '/assets/danmaku-answer-links.js', '/assets/danmaku.js',
  '/assets/ohjingjing-avatar.webp', '/assets/danmaku-running-whale.png',
]);
const HARNESS_WIDGET_ROUTES = new Map([
  ['/api/traffic', ['GET', 'POST']], ['/api/traffic/events', ['GET']], ['/api/traffic/history', ['GET']],
  ...['events', 'recent', 'history', 'config', 'status', 'mentions', 'community-votes'].map(name => [`/api/danmaku/${name}`, ['GET']]),
  ['/api/danmaku/like', ['POST']],
  ...['session', 'avatar', 'status', 'nonce', 'community-votes'].map(name => [`/api/admin/danmaku/${name}`, ['GET']]),
  ...['presence', 'messages', 'mutes', 'review'].map(name => [`/api/admin/danmaku/${name}`, ['POST']]),
  ['/api/admin/danmaku/word-review', ['GET', 'POST']],
]);
const HARNESS_WIDGET_AVATAR = /^\/api\/danmaku\/avatar\/[a-f0-9]{32}\.png$/;
const ASSET_TYPE = new Map([
  ['.css', ['text/css; charset=utf-8', 'style']], ['.js', ['text/javascript; charset=utf-8', 'script']],
  ['.svg', ['image/svg+xml', 'image']], ['.webp', ['image/webp', 'image']],
  ['.png', ['image/png', 'image']], ['.woff2', ['font/woff2', 'font']],
]);
const MAX_API_BODY = 12 * 1024;
const MAX_LOGIN_BODY = 2048;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const API_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const SESSION_METHODS = ['GET', 'POST', 'DELETE'];
const HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  Connection: 'close',
});

const loginPage = { name: 'login.html', type: 'text/html', guest: true };
const homePage = { name: 'index.html', type: 'text/html' };
const pages = new Map([
  ['/', homePage], ['/harness', homePage], [HOME, homePage], ['/harness/index.html', homePage],
  [LOGIN, loginPage], [`${LOGIN}/`, loginPage], [`${LOGIN}.html`, loginPage],
  ['/harness/console.css', { name: 'console.css', type: 'text/css', dest: 'style', guest: true }],
  ['/harness/login.js', { name: 'login.js', type: 'text/javascript', dest: 'script', guest: true }],
  ['/harness/console.js', { name: 'console.js', type: 'text/javascript', dest: 'script' }],
]);
const apiResponseHeaders = new Map([
  ['allow', 'Allow'], ['etag', 'ETag'], ['retry-after', 'Retry-After'], ['x-request-id', 'X-Request-ID'],
]);

// Do not mistake duplicated trust headers that Node coalesces or discards for a valid singleton.
function header(req, name) {
  let values = req.headersDistinct?.[name];
  if (values === undefined && req.rawHeaders) {
    values = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === name) values.push(req.rawHeaders[i + 1]);
    }
  }
  if (values?.length) return values.length === 1 ? values[0] : null;
  const value = req.headers?.[name];
  return value === undefined || typeof value === 'string' ? value : null;
}

function sameHost(host, expected) {
  return typeof host === 'string' && host.toLowerCase() === expected;
}

function requestTarget(url) {
  if (typeof url !== 'string' || url.includes('#')) return null;
  const queryIndex = url.indexOf('?');
  const pathname = queryIndex < 0 ? url : url.slice(0, queryIndex);
  // Use only literal origin-form paths; never resolve an authority or encoded path alias.
  if (!/^\/(?:[\w.~-]+\/)*[\w.~-]*$/.test(pathname) || pathname.split('/').some(part => part === '.' || part === '..')) return null;
  return { pathname, query: queryIndex < 0 ? '' : url.slice(queryIndex + 1) };
}

function sourceAllowed(req, expected, readonly, api, assetDestination) {
  const origin = header(req, 'origin');
  if ((origin !== undefined || !readonly) && origin !== expected) return false;
  const site = header(req, 'sec-fetch-site');
  const mode = header(req, 'sec-fetch-mode');
  const dest = header(req, 'sec-fetch-dest');
  if (site === 'none') {
    // An address-bar/bookmark navigation may load a page, never an API or a write.
    return readonly && !api && (mode === undefined || mode === 'navigate') && (dest === undefined || dest === 'document');
  }
  if (site !== undefined && site !== 'same-origin') return false;
  if (api) return (mode === undefined || mode === 'same-origin' || mode === 'cors') && (dest === undefined || dest === 'empty');
  if (mode === 'navigate') return dest === undefined || dest === 'document';
  if (mode !== undefined && mode !== 'same-origin' && mode !== 'cors' && (mode !== 'no-cors' || !assetDestination)) return false;
  return dest === undefined || dest === 'empty' || dest === assetDestination;
}

function eligibleOwner(account) {
  return account?.role === 'owner' && !account.needsPasswordChange ? account : null;
}

function createDanmakuHarnessConsole({
  origin, accounts, runtimeDir, now = Date.now, isAccountBlocked = () => false,
  readJson, sendJson, handleApi, handleWidget, homeHeaders, renderHome, root = path.resolve(__dirname, '..'),
} = {}) {
  const publicUrl = typeof origin === 'string' ? new URL(origin) : null;
  if (!publicUrl || publicUrl.protocol !== 'https:' || publicUrl.origin !== origin) {
    throw new TypeError('Harness console requires a canonical HTTPS origin');
  }
  if (typeof readJson !== 'function' || typeof sendJson !== 'function') {
    throw new TypeError('Harness console requires readJson(req, maxBytes) and sendJson(res, status, body, headers)');
  }
  if (accounts != null && (typeof accounts.get !== 'function' || typeof accounts.authenticate !== 'function' ||
      typeof runtimeDir !== 'string' || !runtimeDir)) {
    throw new TypeError('Harness console accounts require authenticate(), get() and a private runtimeDir');
  }
  const staticDir = path.resolve(root, 'harness');
  const files = new Map(pages);
  for (const url of HARNESS_WIDGET_ASSETS) {
    const guest = HARNESS_LOGIN_ASSETS.has(url);
    if (!guest && !handleWidget) continue;
    const [type, dest] = ASSET_TYPE.get(path.extname(url));
    files.set(url, { name: url.slice(1), type, dest, shared: true, guest });
  }
  // Same host-only cookie format as the account site, never the same token store or bearer token.
  const auth = accounts == null ? null : createAdminAuth({
    now,
    sessionFile: path.join(runtimeDir, 'harness-account-sessions.json'),
    accounts: {
      async authenticate(username, password) { return eligibleOwner(await accounts.authenticate(username, password)); },
      get(id) { return eligibleOwner(accounts.get(id)); },
    },
  });

  function matches(req) {
    // Claim the host even when the TLS/Origin checks will fail, so it cannot fall through to admin.
    return sameHost(req.headers?.host, publicUrl.host);
  }

  async function handle(req, res) {
    const json = (status, body, extra = {}) => sendJson(res, status, body, { ...extra, ...HEADERS });
    const redirect = location => {
      res.writeHead(302, { ...HEADERS, Location: location });
      return res.end();
    };
    try {
      if (!LOOPBACK.has(req.socket?.remoteAddress) || !sameHost(header(req, 'host'), publicUrl.host) ||
          header(req, 'x-forwarded-proto') !== 'https') return json(403, { error: '不允许从这个地址访问 Harness。' });

      const target = requestTarget(req.url);
      if (!target) return json(400, { error: '请求路径无效。' });
      const { pathname, query } = target;
      const method = req.method;
      const readonly = method === 'GET' || method === 'HEAD';
      const api = pathname.startsWith(API_PREFIX);
      const file = files.get(pathname);
      const widgetAvatar = HARNESS_WIDGET_AVATAR.test(pathname) || pathname === '/api/admin/danmaku/avatar';
      const widget = handleWidget && (HARNESS_WIDGET_ROUTES.get(pathname) || (widgetAvatar ? ['GET'] : null));
      if (!sourceAllowed(req, origin, readonly, api || Boolean(widget && !widgetAvatar), file?.dest ?? (widgetAvatar ? 'image' : undefined))) {
        return json(403, { error: '不允许跨来源访问 Harness。' });
      }

      const methods = widget || (pathname === SESSION ? SESSION_METHODS : api ? API_METHODS : ['GET', 'HEAD']);
      if (!methods.includes(method)) return json(405, { error: '不支持此请求方法。' }, { Allow: methods.join(', ') });

      const length = header(req, 'content-length');
      if (length !== undefined && (typeof length !== 'string' || !/^\d+$/.test(length))) {
        return json(400, { error: '请求格式不正确。' });
      }
      if (Number(length) > MAX_API_BODY) return json(413, { error: '请求内容过大。' });
      const hasBody = Number(length) > 0 || header(req, 'transfer-encoding') !== undefined;
      if (hasBody && (readonly || (pathname === SESSION && method !== 'POST'))) {
        return json(400, { error: '此请求不接受内容。' });
      }

      const blocked = id => Boolean(isAccountBlocked(id, req));
      // The Harness virtual host overwrites X-Real-IP before forwarding to loopback.
      const forwarded = header(req, 'x-real-ip');
      const clientKey = isIP(forwarded || '') ? forwarded : req.socket.remoteAddress;
      if (pathname === SESSION) {
        if (!auth) return json(503, { error: '站长登录暂时不可用。' });
        return await auth.handleSession(req, res, {
          clientKey,
          secure: true, headers: HEADERS, isAccountBlocked: blocked,
          // AdminAuth uses a truthy reply as the sentinel for a rejected request.
          sendJson(...args) { sendJson(...args); return true; },
          readJson: request => readJson(request, MAX_LOGIN_BODY),
        });
      }

      if (!file && !widget && (!api || pathname.startsWith(`${SESSION}/`))) return json(404, { error: '没有这个入口。' });
      const identity = file?.guest ? null : auth?.identity(req);
      if (!file?.guest) {
        if (!identity && file === homePage) return redirect(LOGIN);
        if (!auth) return json(503, { error: '站长登录暂时不可用。' });
        if (!identity) return json(401, { error: '请先登录站长账号。' });
        if (blocked(identity.id)) return json(403, { error: '此账号暂时无法访问 Harness。' });
      }

      if (widget) return await handleWidget(req, res, {
        pathname, query, clientKey, headers: HEADERS,
        getIdentity() {
          const current = auth.identity(req);
          return current && !blocked(current.id) ? current : null;
        },
        nonceScope: `harness:${auth.authorizedScope(req, clientKey)}`,
      });

      if (file) {
        let data;
        try { data = await fs.readFile(path.join(file.shared ? root : staticDir, file.name)); }
        catch (error) {
          if (error.code === 'ENOENT') return json(404, { error: '没有这个入口。' });
          throw error;
        }
        if (file === homePage && renderHome) data = Buffer.from(renderHome(data.toString('utf8'), req));
        const extra = file === homePage && method === 'GET' ? homeHeaders?.(req) : undefined;
        res.writeHead(200, { ...extra, ...HEADERS, 'Content-Type': file.shared ? file.type : `${file.type}; charset=utf-8`, 'Content-Length': data.length });
        return res.end(method === 'HEAD' ? undefined : data);
      }

      if (typeof handleApi !== 'function') return json(503, { error: 'Harness 接口暂时不可用。' });
      const ifMatch = header(req, 'if-match');
      if (ifMatch === null) return json(400, { error: '请求格式不正确。' });
      let body;
      if (hasBody) {
        try { body = await readJson(req, MAX_API_BODY); }
        catch (error) {
          if (error?.status === 413) return json(413, { error: '请求内容过大。' });
          if (error?.status === 415) return json(415, { error: '请使用未压缩的 application/json。' });
          return json(400, { error: 'JSON 格式有误。' });
        }
      }
      const result = await handleApi({ pathname, method, searchParams: new URLSearchParams(query), body, ifMatch, identity });
      if (result == null) return json(404, { error: '没有这个入口。' });
      const { status = 200, body: payload = null, headers } = result;
      if (!Number.isInteger(status) || status < 200 || status >= 600 || (status >= 300 && status < 400)) {
        return json(503, { error: 'Harness 接口暂时不可用。' });
      }
      const extra = {};
      for (const [name, value] of Object.entries(headers || {})) {
        const key = apiResponseHeaders.get(name.toLowerCase());
        if (key && (typeof value === 'string' || typeof value === 'number')) extra[key] = value;
      }
      if (status === 204 || status === 205) {
        res.writeHead(status, { ...HEADERS, ...extra });
        return res.end();
      }
      return json(status, payload, extra);
    } catch {
      // Never serialize errors from account storage or an upstream model/settings handler.
      if (!res.destroyed && !res.headersSent) return json(503, { error: 'Harness 暂时不可用，请稍后重试。' });
      if (!res.destroyed) res.destroy();
    }
  }

  return { matches, handle };
}

module.exports = { createDanmakuHarnessConsole, HARNESS_WIDGET_ASSETS, HARNESS_WIDGET_ROUTES, HARNESS_WIDGET_AVATAR };
