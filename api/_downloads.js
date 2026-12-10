'use strict';

const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { isIP } = require('node:net');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const ADMIN_DOWNLOADS = '/api/admin/downloads';
const PUBLIC_DOWNLOADS = '/downloads';
const PUBLIC_DOWNLOAD_PAGE = '/download/';
const PUBLIC_DOWNLOAD_CATALOG = '/api/downloads';
const DOWNLOAD_ID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const DOWNLOAD_ID = new RegExp(`^${DOWNLOAD_ID_PATTERN}$`);
const ADMIN_DOWNLOAD = new RegExp(`^${ADMIN_DOWNLOADS}/(${DOWNLOAD_ID_PATTERN})$`);
const PUBLIC_DOWNLOAD = new RegExp(`^${PUBLIC_DOWNLOADS}/(${DOWNLOAD_ID_PATTERN})$`);
const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_UPLOADS_IN_FLIGHT = 4;
const MAX_VISITORS_PER_FILE = 100_000;
const MAX_CACHED_JOURNALS = 4;
const VISITOR_HASH = /^[a-f0-9]{32}$/;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const DOWNLOAD_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, downloadCode: code });
}

function validName(name) {
  return typeof name === 'string' && name.length <= 255 && !['', '.', '..'].includes(name.trim()) &&
    !/[\\/\x00-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(name);
}

function uploadName(query) {
  const params = [...new URLSearchParams(query)];
  const name = params.length === 1 && params[0][0] === 'name' ? params[0][1] : undefined;
  if (!validName(name)) throw problem(400, 'invalid_name', '文件名无效');
  return name;
}

function uploadLength(req) {
  const { 'content-length': length, 'content-type': type, 'content-encoding': encoding } = req.headers;
  if (type?.toLowerCase() !== 'application/octet-stream' || (encoding && encoding.toLowerCase() !== 'identity')) {
    throw problem(415, 'invalid_upload', '请上传原始文件');
  }
  const bytes = length === undefined ? undefined : Number(length);
  if (bytes !== undefined && (!Number.isSafeInteger(bytes) || bytes < 0)) {
    throw problem(400, 'invalid_upload', '文件大小无效');
  }
  if (bytes > MAX_DOWNLOAD_BYTES) throw fileTooLarge();
  return bytes;
}

function fileTooLarge() {
  return problem(413, 'file_too_large', '单个文件最多 50 MB');
}

function contentDisposition(name) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const fallback = name.replace(/[^a-zA-Z0-9 ._-]/gu, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

async function ignoreMissing(action) {
  try { return await action(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function downloadAddress(req, origin) {
  if (/\b(?:prefetch|prerender|preview)\b/i.test([req.headers.purpose, req.headers['sec-purpose']].join(' ')) ||
      /(?:bot\b|crawler|spider|facebookexternalhit|slack-imgproxy)/i.test(req.headers['user-agent'] || '')) return null;
  const { remoteAddress } = req.socket;
  const forwarded = req.headers['x-real-ip'];
  const address = origin?.protocol === 'https:' && req.headers.host?.toLowerCase() === origin.host &&
    LOOPBACK.has(remoteAddress) && req.headers['x-forwarded-proto'] === 'https' && isIP(forwarded || '') ? forwarded : remoteAddress;
  if (!address || address.includes('%')) return null;
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return null;
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  return mapped ? mapped.slice(1).flatMap(hex => {
    const word = parseInt(hex, 16);
    return [word >> 8, word & 255];
  }).join('.') : canonical;
}

// Uploads are staged under a private name, then published with one rename. Deletion
// detaches the whole directory before reclaiming its bytes. Only UUIDs are addressable.
function createDownloads({ runtimeDir, now, sendJson, publicOrigin, readJson }) {
  const directory = path.join(runtimeDir, 'downloads');
  const counterDirectory = path.join(directory, '.counts');
  const origin = publicOrigin ? new URL(publicOrigin) : null;
  const pending = new Map();
  const readers = new Map();
  let uploading = 0;
  let counterKey;
  let loggedCountError = false;

  function entryPath(id) { return path.join(directory, id); }
  const infoPath = id => path.join(entryPath(id), 'info.json');
  const journalPath = id => path.join(counterDirectory, `${id}.log`);

  function serialize(id, callback) {
    const result = (pending.get(id) || Promise.resolve()).then(callback);
    const settled = result.catch(() => {});
    pending.set(id, settled);
    void settled.then(() => { if (pending.get(id) === settled) pending.delete(id); });
    return result;
  }

  function addressKey() {
    if (counterKey) return counterKey;
    const file = path.join(directory, '.counter-key');
    counterKey = (async () => {
      await fs.mkdir(counterDirectory, { recursive: true, mode: 0o700 });
      const saved = await ignoreMissing(() => fs.readFile(file));
      if (saved !== undefined) {
        if (saved.length !== 32) throw new Error('Invalid download counter key');
        return saved;
      }
      const generated = randomBytes(32);
      const staged = `${file}-${randomUUID()}.tmp`;
      try {
        await fs.writeFile(staged, generated, { flag: 'wx', mode: 0o600 });
        await fs.rename(staged, file);
        return generated;
      } finally {
        await ignoreMissing(() => fs.unlink(staged));
      }
    })().catch(error => { counterKey = undefined; throw error; });
    return counterKey;
  }

  // Called inside the per-file queue so listing, deletion and writes see the same snapshot.
  async function readDownloaders(id) {
    let hashes = readers.get(id);
    if (hashes) readers.delete(id);
    else {
      const raw = await ignoreMissing(() => fs.readFile(journalPath(id), 'ascii'));
      hashes = new Set(raw?.split('\n').filter(value => VISITOR_HASH.test(value)));
    }
    if (readers.size >= MAX_CACHED_JOURNALS) readers.delete(readers.keys().next().value);
    readers.set(id, hashes);
    return hashes;
  }

  async function countDownload(id, address) {
    const hash = createHmac('sha256', await addressKey()).update(`${id}\0${address}`).digest('hex').slice(0, 32);
    await serialize(id, async () => {
      if (!(await readInfo(id))) return;
      const hashes = await readDownloaders(id);
      if (hashes.has(hash) || hashes.size >= MAX_VISITORS_PER_FILE) return;
      // The leading newline isolates any last record truncated during a crash.
      await fs.appendFile(journalPath(id), `\n${hash}\n`, { mode: 0o600 });
      hashes.add(hash);
    });
  }

  function project({ id, name, size, createdAt, listed }, base, count, admin = false) {
    return { id, name, size, createdAt, url: `${base}${PUBLIC_DOWNLOADS}/${id}`, downloadCount: count,
      ...(admin && { listed }) };
  }

  async function cleanup(entry) {
    try {
      await ignoreMissing(() => fs.unlink(path.join(entry, 'file')));
      await ignoreMissing(() => fs.unlink(path.join(entry, 'info.json')));
      await ignoreMissing(() => fs.rmdir(entry));
    } catch (error) {
      console.error('Download file cleanup failed:', error.code || error.name);
    }
  }

  async function readInfo(id) {
    const text = await ignoreMissing(() => fs.readFile(infoPath(id), 'utf8'));
    if (text === undefined) return null;
    const { name, size, createdAt, listed } = JSON.parse(text);
    if (!validName(name) || !Number.isSafeInteger(size) || size < 0 || size > MAX_DOWNLOAD_BYTES ||
        typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
      throw new Error('Invalid metadata for a stored download');
    }
    return { id, name, size, createdAt, listed: listed === true };
  }

  async function list(base, { admin = false, metadataOnly = false } = {}) {
    const entries = await ignoreMissing(() => fs.readdir(directory, { withFileTypes: true }));
    const files = [];
    for (const entry of entries || []) {
      if (!entry.isDirectory() || !DOWNLOAD_ID.test(entry.name)) continue;
      const file = await serialize(entry.name, async () => {
        const info = await readInfo(entry.name);
        if (!info || (!admin && !info.listed)) return null;
        const stat = await ignoreMissing(() => fs.stat(path.join(entryPath(info.id), 'file')));
        if (!stat?.isFile() || stat.size !== info.size) return null;
        // The site knowledge reader shares the exact listing gate, but never opens visitor counters.
        if (metadataOnly) {
          const { id, name, size, createdAt } = info;
          return { id, name, size, createdAt };
        }
        return project(info, base, (await readDownloaders(info.id)).size, admin);
      });
      if (file) files.push(file);
    }
    files.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    return metadataOnly ? files.map(({ name, size, createdAt }) => ({ name, size, createdAt })) : files;
  }

  async function upload(req, query) {
    const name = uploadName(query);
    const length = uploadLength(req);
    if (uploading >= MAX_UPLOADS_IN_FLIGHT) throw problem(429, 'upload_in_progress', '上传繁忙，请稍后再试');
    uploading++;
    try {
      const id = randomUUID();
      const stage = entryPath(`.upload-${id}`);
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.mkdir(stage, { mode: 0o700 });
      try {
        let size = 0;
        const handle = await fs.open(path.join(stage, 'file'), 'wx', 0o600);
        try {
          for await (const chunk of req.iterator({ destroyOnReturn: false })) {
            size += chunk.length;
            if (size > MAX_DOWNLOAD_BYTES) throw fileTooLarge();
            await handle.writeFile(chunk);
          }
        } finally {
          await handle.close();
        }
        if (!req.complete || (length !== undefined && length !== size)) {
          throw problem(400, 'invalid_upload', '文件未上传完整');
        }
        const createdAt = new Date(now()).toISOString();
        await fs.writeFile(path.join(stage, 'info.json'), JSON.stringify({ name, size, createdAt, listed: false }), { flag: 'wx', mode: 0o600 });
        await fs.rename(stage, entryPath(id));
        return { id, name, size, createdAt, listed: false };
      } catch (error) {
        await cleanup(stage);
        throw error;
      }
    } finally {
      uploading--;
    }
  }

  async function remove(id) {
    const retired = entryPath(`.removed-${randomUUID()}`);
    try { await fs.rename(entryPath(id), retired); }
    catch (error) {
      if (error.code === 'ENOENT') throw problem(404, 'file_not_found', '文件已删除或不存在');
      throw error;
    }
    readers.delete(id);
    await cleanup(retired);
    try { await ignoreMissing(() => fs.unlink(journalPath(id))); }
    catch (error) { console.error('Download count cleanup failed:', error.code || error.name); }
  }

  async function changeListing(id, listed, base) {
    const file = await readInfo(id);
    if (!file) throw problem(404, 'file_not_found', '文件已删除或不存在');
    if (file.listed !== listed) {
      const staged = `${infoPath(id)}.${randomUUID()}.tmp`;
      const { name, size, createdAt } = file;
      try {
        await fs.writeFile(staged, JSON.stringify({ name, size, createdAt, listed }), { flag: 'wx', mode: 0o600 });
        await fs.rename(staged, infoPath(id));
      } finally {
        await ignoreMissing(() => fs.unlink(staged));
      }
    }
    return project({ ...file, listed }, base, (await readDownloaders(id)).size, true);
  }

  async function handleAdmin(req, res, { id, query, publicOrigin, headers }) {
    const allow = id ? 'PATCH, DELETE' : 'GET, POST';
    const post = req.method === 'POST';
    const respond = (status, value, extra) => sendJson(res, status, value, {
      ...headers, ...(post && !req.complete && { Connection: 'close' }), ...extra,
    });
    try {
      if (id && req.method === 'DELETE') {
        await serialize(id, () => remove(id));
        res.writeHead(204, headers);
        return res.end();
      }
      if (id && req.method === 'PATCH') {
        if (!publicOrigin) throw problem(503, 'downloads_unavailable', '下载服务暂时不可用');
        const patch = query === undefined ? await readJson(req, 256) : null;
        if (!patch || typeof patch.listed !== 'boolean' || Object.keys(patch).length !== 1) {
          throw problem(400, 'invalid_listing', '请只提交上架状态');
        }
        const file = await serialize(id, () => changeListing(id, patch.listed, publicOrigin));
        return respond(200, { file });
      }
      if (!id && ['GET', 'POST'].includes(req.method)) {
        if (!publicOrigin) throw problem(503, 'downloads_unavailable', '下载服务暂时不可用');
        if (post) return respond(201, { file: project(await upload(req, query), publicOrigin, 0, true) });
        return respond(200, { files: await list(publicOrigin, { admin: true }), limits: { maxFileBytes: MAX_DOWNLOAD_BYTES } });
      }
      return respond(405, { error: '不支持此请求方法' }, { Allow: allow });
    } catch (error) {
      if (res.destroyed) return;
      if (error.downloadCode) return respond(error.status, { code: error.downloadCode, error: error.message });
      if (id && req.method === 'PATCH' && [400, 413, 415].includes(error.status)) {
        return respond(error.status, { code: 'invalid_listing', error: error.message });
      }
      console.error('Download management request failed:', error.code || error.name);
      return respond(503, { code: 'downloads_unavailable', error: '下载服务暂时不可用' });
    }
  }

  async function handlePublic(req, res, pathname) {
    const finish = (status, headers) => {
      res.writeHead(status, { ...DOWNLOAD_HEADERS, ...headers });
      res.end();
    };
    const id = PUBLIC_DOWNLOAD.exec(pathname)?.[1];
    if (!id) return finish(404);
    if (req.method !== 'GET' && req.method !== 'HEAD') return finish(405, { Allow: 'GET, HEAD' });
    let handle;
    try {
      const file = await readInfo(id);
      if (!file) return finish(404);
      handle = await ignoreMissing(() => fs.open(path.join(entryPath(id), 'file'), 'r'));
      if (!handle) return finish(404);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== file.size) throw new Error('Stored download is incomplete');
      if (res.destroyed) return;
      const headers = {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': contentDisposition(file.name),
        'Content-Length': file.size,
      };
      if (req.method === 'HEAD') return finish(200, headers);
      const address = downloadAddress(req, origin);
      res.writeHead(200, { ...DOWNLOAD_HEADERS, ...headers });
      const stream = handle.createReadStream();
      handle = undefined; // The stream owns the descriptor from here onward.
      await pipeline(stream, res);
      if (address) {
        try { await countDownload(id, address); loggedCountError = false; }
        catch (error) {
          if (!loggedCountError) console.error('Download count write failed:', error.code || error.name);
          loggedCountError = true;
        }
      }
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      console.error('Public download request failed:', error.code || error.name);
      return finish(503);
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  return { handleAdmin, handlePublic, listPublic: base => list(base), listPublishedMetadata: () => list(undefined, { metadataOnly: true }) };
}

function validateDownloadCatalog(payload, base) {
  if (!Array.isArray(payload?.files)) throw new Error('Invalid download catalog');
  return payload.files.map(({ id, name, size, createdAt, downloadCount, url }) => {
    if (typeof id !== 'string' || !DOWNLOAD_ID.test(id) || !validName(name) || !Number.isSafeInteger(size) ||
        size < 0 || size > MAX_DOWNLOAD_BYTES || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
        !Number.isSafeInteger(downloadCount) || downloadCount < 0 || url !== `${base}${PUBLIC_DOWNLOADS}/${id}`) {
      throw new Error('Invalid download catalog entry');
    }
    return { id, name, size, createdAt, downloadCount, url };
  });
}

module.exports = { ADMIN_DOWNLOADS, ADMIN_DOWNLOAD, PUBLIC_DOWNLOADS, PUBLIC_DOWNLOAD_PAGE, PUBLIC_DOWNLOAD_CATALOG,
  MAX_DOWNLOAD_BYTES, createDownloads, validateDownloadCatalog };
