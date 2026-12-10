'use strict';

// Authenticated Launcher download endpoint.
//
// Two backends live behind one `assetId`:
//   storage: 'local' (default) — bytes stay on disk under `storageRoot`, only the
//     catalog's `storagePath` can address them, every byte delivered is charged to
//     the caller's rolling quota.
//   storage: 'r2' — the catalog carries an allowlisted `publicUrl`; a plain GET is a
//     302 to that URL (no identity, no quota), a ranged GET is proxied so 206 still
//     works, and HEAD answers from the catalog without touching either backend.
//
// Routes (console host):
//   GET  /api/launcher/downloads                → catalog + quota for this account
//   GET  /api/launcher/quota                    → quota only
//   GET  /api/launcher/downloads/<assetId>      → stream (Range supported) / 302
//   HEAD /api/launcher/downloads/<assetId>      → metadata only, no quota use

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const net = require('node:net');
const { createLauncherQuota, GUEST_PREFIX } = require('./_launcher-quota');

const PREFIX = '/api/launcher/downloads';
const QUOTA_ROUTE = '/api/launcher/quota';
const ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const REPO = /^[\w.-]+\/[\w.-]+$/u;
// Assets published to R2 are addressed by an absolute URL on a host we own. The
// allowlist keeps a typo (or a hostile catalog) from turning this endpoint into an
// open redirect; the public base is only used to expand a bare `objectKey`.
const PUBLIC_HOSTS = new Set((process.env.TRACKER_LAUNCHER_PUBLIC_HOSTS || 'dl.ramirinko.top')
  .split(',').map(host => host.trim().toLowerCase()).filter(Boolean));
const PUBLIC_BASE = (process.env.TRACKER_LAUNCHER_PUBLIC_BASE || 'https://dl.ramirinko.top').replace(/\/+$/u, '');
const DOWNLOAD_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};

function safeName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 &&
    !['.', '..'].includes(name) && !/[\\/\x00-\x1f\x7f]/u.test(name);
}

function contentDisposition(name) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const fallback = name.replace(/[^a-zA-Z0-9 ._-]/gu, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

// A single byte range is enough for resumable downloads.
function byteRange(header, size) {
  if (typeof header !== 'string' || !header.trim()) return null;
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return false;
  const start = match[1] ? Number(match[1]) : size - Number(match[2]);
  const end = match[1] && match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return false;
  return { start, end: Math.min(end, size - 1) };
}

// A catalog may spell the public location explicitly (`publicUrl`) or leave it to a
// bare `objectKey` under the configured base. Anything off the allowlist is dropped
// rather than trusted, so a broken entry falls back to the local backend or vanishes.
function publicUrlFor(executable) {
  const raw = typeof executable?.publicUrl === 'string' ? executable.publicUrl.trim() : '';
  const key = typeof executable?.objectKey === 'string' ? executable.objectKey.trim() : '';
  const candidate = raw || (key ? `${PUBLIC_BASE}/${key.replace(/^\/+/u, '')}` : '');
  if (!candidate) return '';
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || !PUBLIC_HOSTS.has(url.hostname.toLowerCase())) return '';
  if (url.username || url.password || url.port || url.search || url.hash) return '';
  return url.toString();
}

function createLauncherDownloads({ runtimeDir, catalogPath, storageRoot, identity, now = Date.now, quota, fetchImpl = globalThis.fetch } = {}) {
  if (!runtimeDir) throw new TypeError('Launcher downloads need a runtime directory');
  if (typeof identity !== 'function') throw new TypeError('Launcher downloads need an identity resolver');
  const ledger = quota || createLauncherQuota({ runtimeDir, now });
  const root = storageRoot ? path.resolve(storageRoot) : '';
  let cache = null;
  let loggedCatalogError = false;

  function sendJson(res, status, body, headers = {}) {
    if (res.writableEnded || res.destroyed) return;
    const payload = Buffer.from(`${JSON.stringify(body)}\n`);
    res.writeHead(status, { ...DOWNLOAD_HEADERS, 'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': payload.length, ...headers });
    res.end(payload);
  }

  function resolveStorage(storagePath) {
    if (!root || typeof storagePath !== 'string' || !storagePath.trim()) return null;
    const relative = storagePath.trim().replace(/^launcher_repo\//u, '');
    if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/u).includes('..')) return null;
    const target = path.resolve(root, relative);
    return target.startsWith(`${root}${path.sep}`) ? target : null;
  }

  function collect(payload) {
    const repositories = Array.isArray(payload) ? payload : payload?.repos;
    if (!Array.isArray(repositories)) return null;
    const assets = new Map();
    for (const repo of repositories) {
      if (!repo || typeof repo.repo !== 'string' || !REPO.test(repo.repo)) continue;
      const versions = Array.isArray(repo.versions) ? repo.versions : [];
      for (const version of versions) {
        const declared = Array.isArray(version?.builds) && version.builds.length
          ? version.builds
          : version?.executable ? [{ id: 'default', executable: version.executable }] : [];
        for (const build of declared) {
          const executable = build?.executable;
          if (!executable || typeof executable.assetId !== 'string' || !ASSET_ID.test(executable.assetId)) continue;
          if (!Number.isSafeInteger(executable.sizeBytes) || executable.sizeBytes <= 0) continue;
          if (!safeName(executable.fileName)) continue;
          // `storage: "r2"` is opt-in and strict: a public asset without an allowlisted
          // URL is skipped instead of silently served from a stale local copy.
          if (executable.storage === 'r2') {
            const publicUrl = publicUrlFor(executable);
            if (!publicUrl) continue;
            assets.set(executable.assetId, {
              assetId: executable.assetId,
              repo: repo.repo,
              version: typeof version?.name === 'string' ? version.name : String(version?.name ?? ''),
              buildId: typeof build.id === 'string' && build.id ? build.id : 'default',
              fileName: executable.fileName,
              sizeBytes: executable.sizeBytes,
              sha256: SHA256.test(typeof executable.sha256 === 'string' ? executable.sha256.toLowerCase() : '')
                ? executable.sha256.toLowerCase() : '',
              vendors: Array.isArray(build.gpuCompatibility?.vendors) ? build.gpuCompatibility.vendors.filter(vendor => typeof vendor === 'string') : [],
              storage: 'r2',
              publicUrl,
              file: null,
            });
            continue;
          }
          const file = resolveStorage(executable.storagePath);
          if (!file) continue;
          const sha256 = typeof executable.sha256 === 'string' ? executable.sha256.toLowerCase() : '';
          assets.set(executable.assetId, {
            assetId: executable.assetId,
            repo: repo.repo,
            version: typeof version?.name === 'string' ? version.name : String(version?.name ?? ''),
            buildId: typeof build.id === 'string' && build.id ? build.id : 'default',
            fileName: executable.fileName,
            sizeBytes: executable.sizeBytes,
            sha256: SHA256.test(sha256) ? sha256 : '',
            vendors: Array.isArray(build.gpuCompatibility?.vendors) ? build.gpuCompatibility.vendors.filter(vendor => typeof vendor === 'string') : [],
            storage: 'local',
            publicUrl: '',
            file,
          });
        }
      }
    }
    return assets;
  }

  // The catalog is re-read when its mtime or size changes; a broken refresh keeps
  // serving the previous snapshot instead of dropping every download.
  async function assets() {
    if (!catalogPath) return cache?.assets ?? null;
    let stat;
    try {
      stat = await fsp.stat(catalogPath);
    } catch {
      return cache?.assets ?? null;
    }
    if (!stat.isFile()) return cache?.assets ?? null;
    if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.assets;
    try {
      const parsed = JSON.parse(await fsp.readFile(catalogPath, 'utf8'));
      const collected = collect(parsed);
      if (!collected) throw new Error('catalog has no repository array');
      cache = { mtimeMs: stat.mtimeMs, size: stat.size, assets: collected };
      loggedCatalogError = false;
      return collected;
    } catch (error) {
      if (!loggedCatalogError) console.error('Launcher catalog read failed:', error.code || error.name);
      loggedCatalogError = true;
      return cache?.assets ?? null;
    }
  }

  function publicAsset(asset) {
    return {
      assetId: asset.assetId,
      repo: asset.repo,
      version: asset.version,
      buildId: asset.buildId,
      fileName: asset.fileName,
      sizeBytes: asset.sizeBytes,
      sha256: asset.sha256,
      vendors: asset.vendors,
      storage: asset.storage,
      downloadPath: `${PREFIX}/${encodeURIComponent(asset.assetId)}`,
    };
  }

  // Guests are charged per client address, which only comes from X-Real-IP when the
  // request really arrived through the loopback proxy.
  function clientAddress(req) {
    const remote = typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    const forwarded = req.headers?.['x-real-ip'];
    const raw = (loopback && typeof forwarded === 'string' ? forwarded.trim() : '') || remote;
    if (!raw) return '';
    const bare = raw.includes('%') ? raw.slice(0, raw.indexOf('%')) : raw;
    if (net.isIP(bare) === 4) return bare;
    if (net.isIP(bare) !== 6) return '';
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(bare);
    return mapped ? mapped[1] : bare;
  }

  // An account key when the bearer token is valid, an address key for a guest, and
  // an error when the caller sent a token that no longer resolves.
  function identify(req) {
    const account = identity(req);
    if (account?.id) return { key: `account:${account.id}`, scope: 'account' };
    if (typeof req.headers?.authorization === 'string' && req.headers.authorization.trim()) {
      return { error: 'launcher_authorization_expired', status: 401 };
    }
    const address = clientAddress(req);
    if (!address) return { error: 'client_unidentified', status: 403 };
    return { key: `${GUEST_PREFIX}${address}`, scope: 'guest' };
  }

  async function handle(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD' });
    }

    if (pathname.startsWith(`${PREFIX}/`) && pathname !== `${PREFIX}/`) {
      const catalog = await assets();
      if (!catalog) return sendJson(res, 503, { error: 'downloads_unavailable' });
      let assetId;
      try {
        assetId = decodeURIComponent(pathname.slice(`${PREFIX}/`.length));
      } catch {
        return sendJson(res, 400, { error: 'invalid_asset' });
      }
      const asset = catalog.get(assetId);
      if (!asset) return sendJson(res, 404, { error: 'asset_not_found' });
      // A public asset is outside the account's reach: no bearer check, no quota and
      // no private disk. The client still addresses it by `assetId`, and the status
      // codes stay the same once the redirect target answers 200/206/416.
      if (asset.storage === 'r2') return servePublic(req, res, asset);
      const who = identify(req);
      if (who.error) return sendJson(res, who.status, { error: who.error });
      return serveLocal(req, res, asset, who);
    }

    const who = identify(req);
    if (who.error) return sendJson(res, who.status, { error: who.error });
    const catalog = await assets();
    if (!catalog) return sendJson(res, 503, { error: 'downloads_unavailable' });

    if (pathname === PREFIX || pathname === `${PREFIX}/`) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return sendJson(res, 200, {
        assets: [...catalog.values()].map(publicAsset),
        quota: await ledger.status(who.key),
      });
    }
    if (pathname === QUOTA_ROUTE) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return sendJson(res, 200, { quota: await ledger.status(who.key) });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }

  // Local assets keep their original contract: identity, byte-accurate quota and the
  // private storage root. Only the dispatch above changed.
  async function serveLocal(req, res, asset, who) {

    let stat;
    try {
      stat = await fsp.stat(asset.file);
    } catch {
      console.error('Launcher asset is missing from storage');
      return sendJson(res, 503, { error: 'asset_unavailable' });
    }
    if (!stat.isFile() || stat.size !== asset.sizeBytes) {
      console.error('Launcher asset does not match the catalog');
      return sendJson(res, 503, { error: 'asset_mismatch' });
    }

    const range = byteRange(req.headers?.range, stat.size);
    if (range === false) {
      return sendJson(res, 416, { error: 'range_not_satisfiable' },
        { 'Content-Range': `bytes */${stat.size}`, 'Accept-Ranges': 'bytes' });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? stat.size - 1;
    const length = end - start + 1;
    const headers = {
      ...DOWNLOAD_HEADERS,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': contentDisposition(asset.fileName),
      'Content-Length': length,
      'Accept-Ranges': 'bytes',
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${stat.size}` }),
      ...(asset.sha256 && { ETag: `"${asset.sha256.slice(0, 32)}"` }),
    };
    // HEAD reveals the metadata without spending quota or touching the file.
    if (req.method === 'HEAD') {
      res.writeHead(range ? 206 : 200, headers);
      return res.end();
    }

    const reservation = await ledger.reserve(who.key, length);
    if (!reservation.ok) {
      const retryAfter = reservation.status.resetAt
        ? Math.max(1, Math.ceil((Date.parse(reservation.status.resetAt) - Number(now())) / 1000))
        : Math.round(ledger.windowMs / 1000);
      return sendJson(res, 429, {
        error: 'download_quota_exceeded',
        quota: reservation.status,
        retryAfterSeconds: retryAfter,
      }, { 'Retry-After': String(retryAfter) });
    }

    let sent = 0;
    try {
      const stream = fs.createReadStream(asset.file, { start, end });
      stream.on('data', chunk => { sent += chunk.length; });
      res.writeHead(range ? 206 : 200, {
        ...headers,
        'X-Quota-Scope': who.scope,
        ...(reservation.status && { 'X-Quota-Remaining': String(reservation.status.remainingBytes) }),
      });
      await pipeline(stream, res);
    } catch (error) {
      if (error?.code !== 'ERR_STREAM_PREMATURE_CLOSE' && error?.code !== 'ERR_STREAM_DESTROYED') {
        console.error('Launcher download stream failed:', error.code || error.name);
      }
    } finally {
      await ledger.settle(reservation.reservation, sent).catch(error => {
        console.error('Launcher quota settle failed:', error.code || error.name);
      });
    }
  }

  // Public assets answer from the catalog alone. A plain GET redirects (the bytes
  // never touch this server); a ranged GET is proxied so resumable downloads keep
  // their 206 + Content-Range contract; HEAD stays metadata-only and spends nothing.
  async function servePublic(req, res, asset) {
    const headers = {
      ...DOWNLOAD_HEADERS,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': contentDisposition(asset.fileName),
      'Accept-Ranges': 'bytes',
      ...(asset.sha256 && { ETag: `"${asset.sha256.slice(0, 32)}"` }),
    };
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Content-Length': asset.sizeBytes });
      return res.end();
    }

    const range = byteRange(req.headers?.range, asset.sizeBytes);
    if (range === false) {
      return sendJson(res, 416, { error: 'range_not_satisfiable' },
        { 'Content-Range': `bytes */${asset.sizeBytes}`, 'Accept-Ranges': 'bytes' });
    }
    if (!range) {
      res.writeHead(302, { ...DOWNLOAD_HEADERS, Location: asset.publicUrl });
      return res.end();
    }

    let upstream;
    try {
      upstream = await fetchImpl(asset.publicUrl, { headers: { range: `bytes=${range.start}-${range.end}` } });
    } catch {
      console.error('Launcher public asset is unreachable');
      return sendJson(res, 503, { error: 'asset_unavailable' });
    }
    if (upstream.status !== 206 || !upstream.body) {
      if (upstream.body) await upstream.body.cancel().catch(() => {});
      console.error('Launcher public asset did not honour the range');
      return sendJson(res, upstream.status === 404 ? 503 : 502, { error: 'asset_unavailable' });
    }

    res.writeHead(206, {
      ...headers,
      'Content-Length': range.end - range.start + 1,
      'Content-Range': `bytes ${range.start}-${range.end}/${asset.sizeBytes}`,
    });
    try {
      await pipeline(Readable.fromWeb(upstream.body), res);
    } catch (error) {
      if (error?.code !== 'ERR_STREAM_PREMATURE_CLOSE' && error?.code !== 'ERR_STREAM_DESTROYED') {
        console.error('Launcher public stream failed:', error.code || error.name);
      }
    }
  }

  return { handle, quota: ledger, assets, PREFIX, QUOTA_ROUTE };
}

module.exports = { createLauncherDownloads, contentDisposition, byteRange, PREFIX, QUOTA_ROUTE };
