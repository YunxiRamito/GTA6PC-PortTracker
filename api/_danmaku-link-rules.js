'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { domainToASCII } = require('node:url');

const VERSION = 1;
const MAX_HOST_LENGTH = 253;
const MAX_RULES = 5000;
const MAX_FILE_BYTES = 1024 * 1024;
const PRIVATE_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
const BUCKETS = new Set(['allow', 'deny']);
const SOURCES = new Set(['ai', 'manual']);
const RESERVED_SUFFIXES = new Set([
  'localhost', 'local', 'internal', 'lan', 'home', 'test', 'invalid', 'example', 'onion', 'alt', 'xn--zckzah',
]);
const STORAGE_ERROR = Object.freeze({ status: 503, code: 'link_rules_unavailable', message: 'Link rules are temporarily unavailable' });
const INVALID_ERROR = Object.freeze({ status: 400, code: 'invalid_link_rule', message: 'Invalid link rule' });
const MAX_DATE_MS = 253_402_300_799_999;
const POSIX = process.platform !== 'win32';

class LinkRulesError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'LinkRulesError';
    this.status = status;
    this.code = code;
  }
}

function invalid() {
  return new LinkRulesError(INVALID_ERROR.status, INVALID_ERROR.code, INVALID_ERROR.message);
}

function unavailable() {
  return new LinkRulesError(STORAGE_ERROR.status, STORAGE_ERROR.code, STORAGE_ERROR.message);
}

/**
 * Accepts a bare DNS hostname only. URL schemes, ports, paths, credentials, IP
 * literals, local-use suffixes, wildcard syntax, and control/space characters
 * are rejected instead of being silently stripped.
 */
function normalizePublicHost(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 1024 || /[\p{C}\p{Z}]/u.test(input)) {
    throw invalid();
  }
  if (/[\\/:?#@*\[\]%]/u.test(input) || input.startsWith('.') || input.endsWith('..')) throw invalid();

  const asciiName = domainToASCII(input);
  if (!asciiName) throw invalid();
  // IDNA maps the Unicode dot variants to ASCII dots too. Strip one root dot
  // after conversion, then reject a second rather than accepting an empty label.
  const ascii = asciiName.endsWith('.') ? asciiName.slice(0, -1) : asciiName;
  if (!ascii || ascii.endsWith('.') || ascii.length > MAX_HOST_LENGTH) throw invalid();
  const host = ascii.toLowerCase();

  // URL parsing canonicalizes uncommon numeric IPv4 forms (e.g. 127.1) that
  // net.isIP alone would otherwise miss. It also provides the requested
  // URL.hostname normalization semantics without accepting URL decorations.
  let parsedHost;
  try {
    const parsed = new URL(`http://${host}/`);
    parsedHost = parsed.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
    if (parsed.username || parsed.password || parsed.port || parsed.pathname !== '/' || parsed.search || parsed.hash) throw invalid();
  } catch {
    throw invalid();
  }
  if (net.isIP(parsedHost) || net.isIP(host)) throw invalid();
  if (host !== parsedHost) throw invalid();

  const labels = host.split('.');
  if (labels.length < 2 || labels.some(label => label.length < 1 || label.length > 63 ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label))) throw invalid();
  const suffix = labels.at(-1);
  if (RESERVED_SUFFIXES.has(suffix) || suffix.length < 2 || /^\d+$/u.test(suffix) ||
      ['home.arpa', 'in-addr.arpa', 'ip6.arpa'].some(special => host === special || host.endsWith(`.${special}`))) throw invalid();
  return host;
}

function exactKeys(value, expected) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}

function validTimestamp(value) {
  if (typeof value !== 'string' || value.length !== 24 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms >= 0 && ms <= MAX_DATE_MS && new Date(ms).toISOString() === value;
}

function emptyDocument() {
  return { version: VERSION, allow: [], deny: [] };
}

function cloneDocument(document) {
  return {
    version: VERSION,
    allow: [...document.allow].sort((a, b) => a.host < b.host ? -1 : a.host > b.host ? 1 : 0)
      .map(rule => ({ host: rule.host, source: rule.source, createdAt: rule.createdAt, updatedAt: rule.updatedAt })),
    deny: [...document.deny].sort((a, b) => a.host < b.host ? -1 : a.host > b.host ? 1 : 0)
      .map(rule => ({ host: rule.host, source: rule.source, createdAt: rule.createdAt, updatedAt: rule.updatedAt })),
  };
}

function serialize(document) {
  return `${JSON.stringify({
    version: VERSION,
    allow: [...document.allow].sort((a, b) => a.host < b.host ? -1 : a.host > b.host ? 1 : 0),
    deny: [...document.deny].sort((a, b) => a.host < b.host ? -1 : a.host > b.host ? 1 : 0),
  })}\n`;
}

function etagFor(document) {
  const digest = createHash('sha256').update(serialize(document)).digest('hex');
  return `"sha256-${digest}"`;
}

function validateDocument(value) {
  if (!exactKeys(value, ['version', 'allow', 'deny']) || value.version !== VERSION ||
      !Array.isArray(value.allow) || !Array.isArray(value.deny) || value.allow.length + value.deny.length > MAX_RULES) {
    throw unavailable();
  }
  const result = emptyDocument();
  for (const bucket of ['allow', 'deny']) {
    const seen = new Set();
    for (const record of value[bucket]) {
      if (!exactKeys(record, ['host', 'source', 'createdAt', 'updatedAt']) || !SOURCES.has(record.source) ||
          !validTimestamp(record.createdAt) || !validTimestamp(record.updatedAt) || record.updatedAt < record.createdAt) {
        throw unavailable();
      }
      let host;
      try { host = normalizePublicHost(record.host); } catch { throw unavailable(); }
      if (record.host !== host || seen.has(host)) throw unavailable();
      seen.add(host);
      result[bucket].push({ host, source: record.source, createdAt: record.createdAt, updatedAt: record.updatedAt });
    }
  }
  return result;
}

async function ensurePrivateDirectory(directory) {
  try {
    await fs.mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
    if (POSIX) {
      await fs.chmod(directory, DIRECTORY_MODE);
      if (((await fs.stat(directory)).mode & 0o777) !== DIRECTORY_MODE) throw unavailable();
    }
  } catch {
    throw unavailable();
  }
}

async function readSnapshot(file) {
  const entry = await fs.lstat(file).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw unavailable();
  });
  if (!entry) return null;
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > MAX_FILE_BYTES || (POSIX && entry.nlink !== 1)) throw unavailable();

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let handle;
  try {
    handle = await fs.open(file, flags);
    const before = await handle.stat();
    if (!before.isFile() || before.size !== entry.size || before.size > MAX_FILE_BYTES || (POSIX && before.nlink !== 1) ||
        (before.ino !== undefined && entry.ino !== undefined && before.ino !== entry.ino) ||
        (before.dev !== undefined && entry.dev !== undefined && before.dev !== entry.dev)) throw unavailable();
    if (POSIX) {
      if ((before.mode & 0o777) !== PRIVATE_MODE) await handle.chmod(PRIVATE_MODE);
      if (((await handle.stat()).mode & 0o777) !== PRIVATE_MODE) throw unavailable();
    }
    const bytes = Buffer.alloc(before.size + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await handle.read(bytes, total, bytes.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    const after = await handle.stat();
    if (total !== before.size || after.size !== before.size || (after.ino !== undefined && before.ino !== after.ino)) throw unavailable();
    return bytes.toString('utf8', 0, total);
  } catch (error) {
    if (error instanceof LinkRulesError) throw error;
    throw unavailable();
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function syncDirectory(directory) {
  if (!POSIX) return;
  let handle;
  try {
    handle = await fs.open(directory, 'r');
    await handle.sync();
  } catch {
    throw unavailable();
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function atomicWrite(file, text) {
  const directory = path.dirname(file);
  const temporary = path.join(directory, `.danmaku-link-rules-${randomUUID()}.tmp`);
  let handle;
  try {
    await ensurePrivateDirectory(directory);
    handle = await fs.open(temporary, 'wx', PRIVATE_MODE);
    if (POSIX) await handle.chmod(PRIVATE_MODE);
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, file);
    await syncDirectory(directory);
  } catch {
    await handle?.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw unavailable();
  }
}

function createDanmakuLinkRules({ filePath, now = Date.now } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || typeof now !== 'function') {
    throw new TypeError('filePath must be absolute and now must be a function');
  }
  const file = path.resolve(filePath);
  let document;
  let broken = false;
  let loading;
  let pending = Promise.resolve();

  function checkStorage() {
    if (broken) throw unavailable();
  }

  async function load() {
    checkStorage();
    if (document) return document;
    if (loading) return loading;
    loading = (async () => {
      try {
        await ensurePrivateDirectory(path.dirname(file));
        const text = await readSnapshot(file);
        document = text === null ? emptyDocument() : validateDocument(JSON.parse(text));
        return document;
      } catch {
        broken = true;
        throw unavailable();
      } finally {
        loading = undefined;
      }
    })();
    return loading;
  }

  function timeString(notBefore = 0) {
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0 || time > MAX_DATE_MS || !Number.isSafeInteger(notBefore) || notBefore < 0) throw unavailable();
    try { return new Date(Math.max(time, notBefore)).toISOString(); } catch { throw unavailable(); }
  }

  function validateBucket(bucket) {
    if (!BUCKETS.has(bucket)) throw invalid();
    return bucket;
  }

  function validateExpectedEtag(options) {
    if (!exactKeys(options, ['ifMatch']) || typeof options.ifMatch !== 'string' || options.ifMatch.length < 1 || options.ifMatch.length > 128) throw invalid();
    return options.ifMatch;
  }

  function checkExpectedEtag(current, expected) {
    if (expected !== undefined && expected !== etagFor(current)) {
      throw new LinkRulesError(412, 'link_rules_etag_mismatch', 'Link rules changed; reload before saving');
    }
  }

  function replaceRule(list, host, source, timestamp) {
    const old = list.find(rule => rule.host === host);
    if (old && old.source === source) return { list, changed: false };
    const rule = {
      host,
      source,
      createdAt: old?.createdAt || timestamp,
      updatedAt: timestamp,
    };
    return { list: [...list.filter(item => item.host !== host), rule], changed: true };
  }

  async function commit(next) {
    if (next.allow.length + next.deny.length > MAX_RULES) throw unavailable();
    const text = serialize(next);
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw unavailable();
    try {
      await atomicWrite(file, text);
    } catch (error) {
      // A directory-sync failure may occur after rename. Refuse further writes
      // instead of continuing from a cache that could differ from disk.
      broken = true;
      throw error;
    }
    document = next;
  }

  function mutate(operation) {
    const task = pending.then(async () => {
      checkStorage();
      const current = await load();
      const outcome = await operation(current);
      if (outcome.document !== current) await commit(outcome.document);
      return outcome.result;
    });
    pending = task.catch(() => {});
    return task;
  }

  async function read() {
    return cloneDocument(await load());
  }

  async function readWithEtag() {
    const current = await load();
    return { document: cloneDocument(current), etag: etagFor(current) };
  }

  async function etag() {
    return etagFor(await load());
  }

  async function match(input) {
    const host = normalizePublicHost(input);
    const current = await load();
    const denied = current.deny.find(rule => rule.host === host);
    if (denied) return { decision: 'deny', rule: { ...denied } };
    const allowed = current.allow.find(rule => rule.host === host);
    if (allowed) return { decision: 'allow', rule: { ...allowed } };
    return { decision: 'review', rule: null };
  }

  async function recordAi(input, decision) {
    const result = await recordAiMany([input], decision);
    return result[0];
  }

  function prepareAiBatch(inputs, decision) {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 3) throw invalid();
    const hosts = [...new Set(inputs.map(normalizePublicHost))];
    const bucket = decision === 'approved' ? 'allow' : decision === 'rejected' ? 'deny' : null;
    if (!bucket) throw invalid();
    return { hosts, bucket };
  }

  function applyAiBatch(current, hosts, bucket) {
    let next = current;
    const changes = [];
    const timestamp = timeString();
    const otherBucket = bucket === 'allow' ? 'deny' : 'allow';
    for (const host of hosts) {
      // Manual rules remain authoritative. AI only reports changes it actually
      // applies while this serialized mutation owns the current document.
      const manual = current.allow.find(rule => rule.host === host && rule.source === 'manual') ||
        current.deny.find(rule => rule.host === host && rule.source === 'manual');
      if (manual) continue;

      const priorAiRule = next[otherBucket].find(rule => rule.host === host && rule.source === 'ai');
      if (priorAiRule) next = { ...next, [otherBucket]: next[otherBucket].filter(rule => rule.host !== host) };
      const updated = replaceRule(next[bucket], host, 'ai', timestamp);
      if (updated.changed) next = { ...next, [bucket]: updated.list };
      if (priorAiRule || updated.changed) {
        changes.push({
          action: priorAiRule ? 'move' : 'add',
          host,
          fromBucket: priorAiRule ? otherBucket : null,
          toBucket: bucket,
        });
      }
    }
    return {
      document: next,
      result: { results: hosts.map(host => matchIn(next, host)), changes },
    };
  }

  async function recordAiMany(inputs, decision) {
    const { hosts, bucket } = prepareAiBatch(inputs, decision);
    const { results } = await mutate(current => applyAiBatch(current, hosts, bucket));
    return results;
  }

  async function recordAiManyWithChanges(inputs, decision) {
    const { hosts, bucket } = prepareAiBatch(inputs, decision);
    return mutate(current => applyAiBatch(current, hosts, bucket));
  }

  function matchIn(current, host) {
    const denied = current.deny.find(rule => rule.host === host);
    if (denied) return { decision: 'deny', rule: { ...denied } };
    const allowed = current.allow.find(rule => rule.host === host);
    if (allowed) return { decision: 'allow', rule: { ...allowed } };
    return { decision: 'review', rule: null };
  }

  async function add(input, bucketInput, options) {
    const host = normalizePublicHost(input);
    const bucket = validateBucket(bucketInput);
    const expected = validateExpectedEtag(options);
    return mutate(current => {
      checkExpectedEtag(current, expected);
      const previous = current[bucket].find(rule => rule.host === host);
      const timestamp = timeString(previous ? Date.parse(previous.updatedAt) : 0);
      const changed = replaceRule(current[bucket], host, 'manual', timestamp);
      if (!changed.changed) return { document: current, result: { host, bucket, changed: false } };
      return { document: { ...current, [bucket]: changed.list }, result: { host, bucket, changed: true } };
    });
  }

  async function move(input, bucketInput, options) {
    const host = normalizePublicHost(input);
    const bucket = validateBucket(bucketInput);
    const other = bucket === 'allow' ? 'deny' : 'allow';
    const expected = validateExpectedEtag(options);
    return mutate(current => {
      checkExpectedEtag(current, expected);
      const prior = current[bucket].find(rule => rule.host === host) || current[other].find(rule => rule.host === host);
      const timestamp = timeString(prior ? Date.parse(prior.updatedAt) : 0);
      const target = {
        host,
        source: 'manual',
        createdAt: prior?.createdAt || timestamp,
        updatedAt: timestamp,
      };
      const nextBucket = [...current[bucket].filter(rule => rule.host !== host), target];
      const otherBucket = current[other].filter(rule => rule.host !== host);
      const changed = current[bucket].some(rule => rule.host === host && rule.source === 'manual') && !current[other].some(rule => rule.host === host)
        ? false : true;
      if (!changed) return { document: current, result: { host, bucket, changed: false } };
      return {
        document: { ...current, [bucket]: nextBucket, [other]: otherBucket },
        result: { host, bucket, changed: true },
      };
    });
  }

  async function remove(input, bucketInput, options) {
    const host = normalizePublicHost(input);
    const bucket = validateBucket(bucketInput);
    const expected = validateExpectedEtag(options);
    return mutate(current => {
      checkExpectedEtag(current, expected);
      if (!current[bucket].some(rule => rule.host === host)) {
        return { document: current, result: { host, bucket, changed: false } };
      }
      return {
        document: { ...current, [bucket]: current[bucket].filter(rule => rule.host !== host) },
        result: { host, bucket, changed: true },
      };
    });
  }

  async function flush() {
    await pending;
    await load();
  }

  return { read, readWithEtag, etag, match, recordAi, recordAiMany, recordAiManyWithChanges, add, move, remove, flush };
}

module.exports = { createDanmakuLinkRules, normalizePublicHost, LinkRulesError };