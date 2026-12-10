'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_OWNERS = 200;
const MAX_IMAGE_BYTES = 128 * 1024;
const MAX_RECORD_BYTES = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 4096;
const MAX_CONCURRENT_FETCHES = 4;
const MAX_ATTEMPTS = 2;
const REQUEST_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 100;
const FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const ORPHAN_TEMP_MAX_AGE_MS = 10 * 60 * 1000;
const MAIN_FRESH_MS = 24 * 60 * 60 * 1000;
const MIRROR_FRESH_MS = 6 * 60 * 60 * 1000;
const CACHE_PREFIX = 'repository-avatar-v1-';
const OWNER_SOURCE = '[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?';
const STRICT_END = '$(?![\\s\\S])';
const OWNER_RE = new RegExp('^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?' + STRICT_END);
const REPOSITORY_RE = new RegExp('^[A-Za-z0-9_.-]{1,100}' + STRICT_END);
const CACHE_FILE_RE = new RegExp('^' + CACHE_PREFIX + '(' + OWNER_SOURCE + ')\\.json' + STRICT_END);
const CACHE_TEMP_RE = new RegExp('^' + CACHE_PREFIX + '(' + OWNER_SOURCE + ')\\.json\\.tmp-([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})' + STRICT_END);
const IMAGE_ACCEPT = 'image/avif,image/webp,image/png,image/jpeg,image/gif';

const REPOSITORY_IMAGE_PATH = new RegExp('^/assets/repository-avatars/(' + OWNER_SOURCE + ')' + STRICT_END);

function normalizeOwner(owner) {
  if (typeof owner !== 'string' || !OWNER_RE.test(owner)) return '';
  return owner.toLowerCase();
}

function repositoryImagePath(repo) {
  if (typeof repo !== 'string') return '';
  const slash = repo.indexOf('/');
  if (slash <= 0 || slash !== repo.lastIndexOf('/')) return '';
  const owner = repo.slice(0, slash);
  const name = repo.slice(slash + 1);
  if (!OWNER_RE.test(owner) || !REPOSITORY_RE.test(name) || name === '.' || name === '..') return '';
  return `/assets/repository-avatars/${owner.toLowerCase()}`;
}

function normalizeMirrorOrigin(mirrorOrigin) {
  if (mirrorOrigin === '' || mirrorOrigin === undefined || mirrorOrigin === null) return '';
  if (typeof mirrorOrigin !== 'string') throw new TypeError('mirrorOrigin must be an HTTP(S) origin');
  let parsed;
  try {
    parsed = new URL(mirrorOrigin);
  } catch {
    throw new TypeError('mirrorOrigin must be an HTTP(S) origin');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
      parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new TypeError('mirrorOrigin must be an HTTP(S) origin without credentials, path, query, or fragment');
  }
  return parsed.origin;
}

function imageContentType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 3) return '';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && (bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a')) {
    return 'image/gif';
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return '';
}

function getHeader(response, name) {
  try {
    return response?.headers?.get?.(name) || '';
  } catch {
    return '';
  }
}

function isRedirectStatus(status) {
  return Number.isInteger(status) && status >= 300 && status < 400;
}

function assertNoHiddenRedirect(response, requestedUrl) {
  if (response?.redirected === true) throw new Error('Upstream followed a redirect despite manual mode');
  if (typeof response?.url === 'string' && response.url) {
    let actual;
    try {
      actual = new URL(response.url);
    } catch {
      throw new Error('Upstream returned an invalid response URL');
    }
    if (actual.href !== new URL(requestedUrl).href) throw new Error('Upstream followed an unexpected redirect');
  }
}

function allowedAvatarRedirect(location, baseUrl) {
  let target;
  try {
    target = new URL(location, baseUrl);
  } catch {
    return '';
  }
  if (target.protocol !== 'https:' || target.hostname !== 'avatars.githubusercontent.com' || target.port ||
      target.username || target.password || !/^\/u\/[0-9]+$/.test(target.pathname) || target.hash) return '';
  for (const [key, value] of target.searchParams) {
    if (!['v', 's', 'size'].includes(key) || !/^\d{1,6}$/.test(value)) return '';
  }
  return target.href;
}

async function readBoundedBody(response, signal) {
  const contentLength = getHeader(response, 'content-length');
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_IMAGE_BYTES) {
    throw new Error('Repository avatar exceeded the size limit');
  }
  const body = response?.body;
  if (!body || typeof body.getReader !== 'function') throw new Error('Upstream response had no readable body');

  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  const cancelOnAbort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancelOnAbort, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw new Error('Repository avatar request timed out');
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error('Upstream returned an invalid image stream');
      size += value.byteLength;
      if (size > MAX_IMAGE_BYTES) {
        void reader.cancel().catch(() => {});
        throw new Error('Repository avatar exceeded the size limit');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
    try { reader.releaseLock(); } catch { /* The stream may already be closed. */ }
  }
  return Buffer.concat(chunks, size);
}

function validateImageResponse(response) {
  if (!response || response.ok !== true || response.status !== 200) throw new Error('Upstream did not return an image');
}

async function fetchImage({ owner, mirrorOrigin, fetchUpstream }) {
  const imagePath = `/assets/repository-avatars/${owner}`;
  const initialUrl = mirrorOrigin
    ? `${mirrorOrigin}${imagePath}`
    : `https://github.com/${owner}.png?size=96`;
  const controller = new AbortController();
  let timeout;
  let rejectTimeout;
  const timedOut = new Promise((_, reject) => { rejectTimeout = reject; });
  timeout = setTimeout(() => {
    controller.abort();
    rejectTimeout(new Error('Repository avatar request timed out'));
  }, REQUEST_TIMEOUT_MS);
  timeout.unref?.();

  const request = async (url) => fetchUpstream(url, {
    method: 'GET',
    headers: { Accept: IMAGE_ACCEPT },
    redirect: 'manual',
    signal: controller.signal,
  });

  const work = (async () => {
    let response = await request(initialUrl);
    assertNoHiddenRedirect(response, initialUrl);

    if (mirrorOrigin) {
      if (isRedirectStatus(response?.status)) throw new Error('Repository image mirror redirects are not allowed');
      validateImageResponse(response);
    } else if (isRedirectStatus(response?.status)) {
      const target = allowedAvatarRedirect(getHeader(response, 'location'), initialUrl);
      if (!target) throw new Error('GitHub returned an unsupported avatar redirect');
      response = await request(target);
      assertNoHiddenRedirect(response, target);
      if (isRedirectStatus(response?.status)) throw new Error('Repository avatar redirect limit exceeded');
      validateImageResponse(response);
    } else {
      validateImageResponse(response);
    }

    const bytes = await readBoundedBody(response, controller.signal);
    const contentType = imageContentType(bytes);
    if (!contentType) throw new Error('Upstream body was not a supported raster image');
    return { bytes, contentType };
  })();

  try {
    return await Promise.race([work, timedOut]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function parseRecord(text, owner) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_RECORD_BYTES) return null;
  let record;
  try { record = JSON.parse(text); } catch { return null; }
  if (record?.version !== 1 || record.owner !== owner || !Number.isSafeInteger(record.fetchedAt) ||
      record.fetchedAt < 0 || typeof record.bytes !== 'string' || typeof record.contentType !== 'string') return null;
  const bytes = Buffer.from(record.bytes, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== record.bytes) return null;
  const contentType = imageContentType(bytes);
  if (!contentType || contentType !== record.contentType) return null;
  return { bytes, contentType, fetchedAt: record.fetchedAt };
}

function createRepositoryImages({ directory, mirrorOrigin = '', fetchUpstream = fetch, now = Date.now }) {
  if (typeof directory !== 'string' || !directory.trim()) throw new TypeError('directory is required');
  if (typeof fetchUpstream !== 'function') throw new TypeError('fetchUpstream must be a function');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const cacheDirectory = path.resolve(directory);
  const normalizedMirrorOrigin = normalizeMirrorOrigin(mirrorOrigin);
  const freshnessMs = normalizedMirrorOrigin ? MIRROR_FRESH_MS : MAIN_FRESH_MS;
  const allowlist = new Set();
  const records = new Map();
  const loaded = new Set();
  const inFlight = new Map();
  const cooldownUntil = new Map();
  const queue = [];
  let activeFetches = 0;

  function currentTime() {
    let value;
    try { value = Number(now()); } catch { value = NaN; }
    return Number.isSafeInteger(value) && value >= 0 ? value : Date.now();
  }

  function fileFor(owner) {
    return path.join(cacheDirectory, `${CACHE_PREFIX}${owner}.json`);
  }

  async function loadRecord(owner) {
    if (loaded.has(owner)) return records.get(owner) || null;
    try {
      const record = parseRecord(await fs.readFile(fileFor(owner), 'utf8'), owner);
      if (record) records.set(owner, record);
      loaded.add(owner);
      return record;
    } catch (error) {
      if (error?.code === 'ENOENT') {
        loaded.add(owner);
        return null;
      }
      return null;
    }
  }

  async function persistRecord(owner, record) {
    const serialized = JSON.stringify({
      version: 1,
      owner,
      fetchedAt: record.fetchedAt,
      contentType: record.contentType,
      bytes: record.bytes.toString('base64'),
    });
    if (Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) throw new Error('Repository avatar cache record was too large');
    await fs.mkdir(cacheDirectory, { recursive: true });
    const destination = fileFor(owner);
    const temporary = `${destination}.tmp-${randomUUID()}`;
    try {
      await fs.writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, destination);
    } catch (error) {
      try { await fs.rm(temporary, { force: true }); } catch { /* Keep the previous good record untouched. */ }
      throw error;
    }
    records.set(owner, record);
    loaded.add(owner);
  }

  async function pruneCache() {
    let entries;
    try { entries = await fs.readdir(cacheDirectory, { withFileTypes: true }); } catch (error) {
      if (error?.code === 'ENOENT') return;
      return;
    }
    const currentTimeMs = currentTime();
    await Promise.all(entries.map(async entry => {
      if (!entry.isFile()) return;
      const match = entry.name.match(CACHE_FILE_RE);
      if (match) {
        if (!allowlist.has(match[1])) {
          try { await fs.unlink(path.join(cacheDirectory, entry.name)); } catch { /* Best-effort pruning of our own cache files only. */ }
        }
        return;
      }
      if (!CACHE_TEMP_RE.test(entry.name)) return;
      const temporary = path.join(cacheDirectory, entry.name);
      try {
        const stat = await fs.stat(temporary);
        if (currentTimeMs - stat.mtimeMs >= ORPHAN_TEMP_MAX_AGE_MS) await fs.unlink(temporary);
      } catch { /* Ignore a concurrently removed or inaccessible cache temporary. */ }
    }));
  }

  function schedule(task) {
    return new Promise((resolve, reject) => {
      const run = () => {
        activeFetches += 1;
        Promise.resolve().then(task).then(resolve, reject).finally(() => {
          activeFetches -= 1;
          const next = queue.shift();
          if (next) next();
        });
      };
      if (activeFetches < MAX_CONCURRENT_FETCHES) run();
      else queue.push(run);
    });
  }

  async function warm(owner) {
    if (!allowlist.has(owner)) return;
    const cached = await loadRecord(owner);
    if (!allowlist.has(owner)) return;
    const at = currentTime();
    if (cached && cached.fetchedAt <= at && at - cached.fetchedAt < freshnessMs) return;
    if ((cooldownUntil.get(owner) || 0) > at) return;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (!allowlist.has(owner)) return;
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
      try {
        const image = await fetchImage({ owner, mirrorOrigin: normalizedMirrorOrigin, fetchUpstream });
        if (!allowlist.has(owner)) return;
        const record = { ...image, fetchedAt: currentTime() };
        await persistRecord(owner, record);
        if (!allowlist.has(owner)) {
          records.delete(owner);
          loaded.delete(owner);
          try { await fs.unlink(fileFor(owner)); } catch { /* Best-effort cleanup of a cache entry that lost authorization. */ }
          return;
        }
        cooldownUntil.delete(owner);
        return;
      } catch {
        if (attempt + 1 < MAX_ATTEMPTS) continue;
      }
    }
    cooldownUntil.set(owner, currentTime() + FAILURE_COOLDOWN_MS);
  }

  function warmOwner(owner) {
    if (inFlight.has(owner)) return inFlight.get(owner);
    const pending = schedule(() => warm(owner)).finally(() => {
      if (inFlight.get(owner) === pending) inFlight.delete(owner);
    });
    inFlight.set(owner, pending);
    return pending;
  }

  function refresh(projects) {
    if (!Array.isArray(projects)) throw new TypeError('projects must be an array');
    const next = [];
    const seen = new Set();
    for (const project of projects) {
      const imagePath = repositoryImagePath(project?.repo);
      const match = imagePath && imagePath.match(REPOSITORY_IMAGE_PATH);
      const owner = match?.[1] || '';
      if (!owner || seen.has(owner)) continue;
      seen.add(owner);
      if (next.length >= MAX_OWNERS) continue;
      next.push(owner);
    }

    allowlist.clear();
    for (const owner of next) allowlist.add(owner);

    const pruning = pruneCache();
    const warming = Promise.all(next.map(owner => warmOwner(owner).catch(() => {})));
    return Promise.all([pruning, warming]).then(() => undefined);
  }

  function read(owner) {
    const canonical = normalizeOwner(owner);
    if (!canonical || !allowlist.has(canonical)) return null;
    const record = records.get(canonical);
    if (!record) return null;
    return { bytes: Buffer.from(record.bytes), contentType: record.contentType };
  }

  return { refresh, read };
}

module.exports = { createRepositoryImages, repositoryImagePath, REPOSITORY_IMAGE_PATH };


