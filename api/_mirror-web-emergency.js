'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createMirrorEnrollmentVerifier, isMirrorAccountId } = require('./_mirror-access-proof');

const PREFIX = '/api/mirror-access';
const MIRROR_ORIGIN = 'https://vix.ramirinko.top';
const COOKIE = '__Host-mirror_emergency';
const PRIMARY_COOKIE = '__Host-tracker_account_session'; // Console account cookie in _admin-auth.js.
const SESSION_TTL = 15 * 60_000;
const CREDENTIAL_TTL = 30 * 24 * 60 * 60_000;
const MAX_BODY = 2048;
const MAX_STORE = 512 * 1024;
const MAX_SESSIONS = 1024;
const MAX_CLIENTS = 4096;
const MAX_PROOFS = 4096;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CODE = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const DURATIONS = Object.freeze({ '30m': 1_800_000, '1h': 3_600_000, '3h': 10_800_000,
  '6h': 21_600_000, '12h': 43_200_000, '24h': 86_400_000 });
const STAFF = new Set(['moderator', 'admin', 'owner']);
const METHODS = Object.freeze({
  session: ['GET', 'POST', 'DELETE'], enroll: ['POST'], messages: ['GET'], remove: ['POST'], mute: ['POST'],
});
const READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

class HttpError extends Error {
  constructor(status, error) { super(error); this.status = status; this.error = error; }
}

const sha256 = value => crypto.createHash('sha256').update(value).digest();
const loopback = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress || req.connection?.remoteAddress);

// Preserve multiplicity even on Node versions without headersDistinct. An invalid
// singleton is distinct from an absent optional header (which GET may omit).
function requestHeader(req, name) {
  let values = req.headersDistinct?.[name];
  if (values === undefined && Array.isArray(req.rawHeaders)) {
    values = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === name) values.push(req.rawHeaders[i + 1]);
    }
  }
  if (values !== undefined) return values.length === 1 ? values[0] : values.length ? null : undefined;
  const value = req.headers?.[name];
  return value === undefined || typeof value === 'string' ? value : null;
}

function cookieId(req, name) {
  const raw = req.headers?.cookie;
  if (typeof raw !== 'string' || raw.length > 8192) return '';
  let id;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if ((index === -1 ? part : part.slice(0, index)).trim() !== name) continue;
    if (id !== undefined) return '';
    id = index === -1 ? '' : part.slice(index + 1).trim();
  }
  return typeof id === 'string' && id.length === 43 && CODE.test(id) &&
    Buffer.from(id, 'base64url').toString('base64url') === id ? id : '';
}

function isMessageId(id) { return typeof id === 'string' && id.length === 36 && UUID.test(id); }
function isHash(value) { return typeof value === 'string' && value.length === 64 && HASH.test(value); }

function send(res, status, body, extra = {}) {
  if (res.destroyed || res.writableEnded) return;
  for (const name of res.getHeaderNames?.() ?? []) {
    if (name.startsWith('access-control-')) res.removeHeader(name);
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache', Expires: '0',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Connection: 'close', ...extra,
  });
  res.end(JSON.stringify(body));
}

function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}

async function readJson(req) {
  const type = requestHeader(req, 'content-type') || '';
  const encoding = requestHeader(req, 'content-encoding');
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type) ||
      (encoding !== undefined && encoding?.toLowerCase() !== 'identity')) throw new HttpError(415, 'json_required');
  const length = requestHeader(req, 'content-length');
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > MAX_BODY)) throw new HttpError(413, 'body_too_large');
  const chunks = [];
  let size = 0;
  // Leave the socket available long enough to send 413 for oversized chunks.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'body_too_large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected object');
    return value;
  } catch { throw new HttpError(400, 'invalid_json'); }
}

function privateStat(stat, directory) {
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) return false;
  return process.platform === 'win32' || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
}

// chmod has no owner/group/other semantics on Windows. Create the directory
// with a protected, inheritable owner ACL; reject unsafe existing entries.
const checkWindowsAcl = promisify(execFile);
async function ensureWindowsPrivate(target, createDirectory = false) {
  const powerShell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
    $ErrorActionPreference = 'Stop'
    $target = $env:MIRROR_PRIVATE_PATH
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    if ($env:MIRROR_CREATE_PRIVATE_DIR -eq '1') {
      $acl = [System.Security.AccessControl.DirectorySecurity]::new()
      $acl.SetOwner($sid)
      $acl.SetAccessRuleProtection($true, $false)
      $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
      [void][System.IO.Directory]::CreateDirectory($target, $acl)
    }
    $item = Get-Item -Force -LiteralPath $target
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw 'Unsafe reparse point' }
    $acl = Get-Acl -LiteralPath $target
    if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]) -ne $sid -or
        ($item.PSIsContainer -and -not $acl.AreAccessRulesProtected)) { throw 'Unsafe owner or inheritance' }
    $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    if (-not $rules.Count -or ($rules | Where-Object { $_.AccessControlType -ne 'Allow' -or $_.IdentityReference -ne $sid })) {
      throw 'Unsafe access rules'
    }
  `;
  await checkWindowsAcl(powerShell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 5000,
    env: { SystemRoot: process.env.SystemRoot, MIRROR_PRIVATE_PATH: target,
      MIRROR_CREATE_PRIVATE_DIR: createDirectory ? '1' : '0' },
  });
}

function validCredential(value) {
  return exactObject(value, ['version', 'ownerId', 'createdAt', 'expiresAt', 'codeHash', 'proofs']) && value.version === 2 &&
    isMirrorAccountId(value.ownerId) && Number.isSafeInteger(value.createdAt) && value.createdAt >= 0 &&
    Number.isSafeInteger(value.expiresAt) && value.expiresAt - value.createdAt === CREDENTIAL_TTL && isHash(value.codeHash) &&
    Array.isArray(value.proofs) && value.proofs.length > 0 && value.proofs.length <= MAX_PROOFS &&
    value.proofs.every(entry => Array.isArray(entry) && entry.length === 2 && isHash(entry[0]) &&
      Number.isSafeInteger(entry[1]) && entry[1] > value.createdAt && entry[1] <= value.createdAt + 60_000) &&
    new Set(value.proofs.map(([hash]) => hash)).size === value.proofs.length;
}

function createMirrorEmergency({ stateDir, publicOrigin, readPrimaryAvailable, moderation, relayKey,
  now = Date.now, verifyPrimarySession } = {}) {
  if (typeof stateDir !== 'string' || !stateDir || typeof readPrimaryAvailable !== 'function' || typeof now !== 'function' ||
      !moderation || typeof moderation.listOfflineMessages !== 'function' ||
      typeof moderation.removeOfflineMessage !== 'function' || typeof moderation.muteOfflineMessage !== 'function' ||
      (verifyPrimarySession !== undefined && typeof verifyPrimarySession !== 'function')) {
    throw new TypeError('Mirror emergency access requires storage, primary health and moderation services');
  }
  let origin;
  try {
    origin = new URL(publicOrigin);
    if (origin.protocol !== 'https:' || origin.origin !== publicOrigin || publicOrigin !== MIRROR_ORIGIN) throw new Error();
  } catch { throw new TypeError('Expected the configured HTTPS vix origin'); }

  const verifyProof = createMirrorEnrollmentVerifier(relayKey, publicOrigin);
  const storeDir = path.join(path.resolve(stateDir), '.mirror-web-emergency');
  const storePath = path.join(storeDir, 'enrollment.json');
  const sessions = new Map();
  const loginClients = new Map();
  let credential;
  let initialized;
  let writes = Promise.resolve();
  let queuedWrites = 0;
  let lastAvailable;
  let healthRevision = 0;
  let nextHealthPoll = 0;
  let latestHealthPoll = 0;
  let sessionRevision = 0;
  let globalLogins = { start: 0, count: 0 };

  function timestamp() {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 0 || value > 8.64e15 - CREDENTIAL_TTL) {
      throw new HttpError(503, 'clock_unavailable');
    }
    return value;
  }
  function clearSessions() { sessionRevision++; sessions.clear(); }
  function observeHealth(available) {
    if (available !== lastAvailable) { lastAvailable = available; healthRevision++; }
    if (available) clearSessions();
  }
  async function readHealth() {
    const poll = ++nextHealthPoll;
    let available;
    try { available = await readPrimaryAvailable(); }
    catch { available = undefined; }
    if (available !== true && available !== false) {
      if (poll > latestHealthPoll) {
        latestHealthPoll = poll;
        observeHealth(undefined);
        clearSessions();
      }
      throw new HttpError(503, 'availability_unavailable');
    }
    // Out-of-order polls cannot undo a newer observation or recovery event.
    if (poll > latestHealthPoll) {
      latestHealthPoll = poll;
      observeHealth(available);
    } else if (available && lastAvailable === false) {
      // An older positive observation still proves there was a recovery. Do not
      // overwrite the newer offline status, but invalidate the old outage's work.
      healthRevision++;
      clearSessions();
    }
    return healthRevision;
  }
  function requireHealth(revision, available) {
    if (lastAvailable === undefined) throw new HttpError(503, 'availability_unavailable');
    if (revision !== healthRevision || lastAvailable !== available) {
      throw new HttpError(409, available ? 'primary_unavailable' : 'primary_available');
    }
  }
  async function initialize() {
    if (process.platform === 'win32') await ensureWindowsPrivate(storeDir, true);
    else await fsp.mkdir(storeDir, { recursive: true, mode: 0o700 });
    if (!privateStat(await fsp.lstat(storeDir), true)) throw new Error('Unsafe mirror credential directory');
    let entry;
    try { entry = await fsp.lstat(storePath); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (!privateStat(entry, false)) throw new Error('Unsafe mirror credential file');
    if (process.platform === 'win32') await ensureWindowsPrivate(storePath);
    const file = await fsp.open(storePath, READ_FLAGS);
    try {
      const stat = await file.stat();
      if (!privateStat(stat, false) || stat.size < 1 || stat.size > MAX_STORE) throw new Error('Unsafe mirror credential file');
      const value = JSON.parse(await file.readFile('utf8'));
      if (!validCredential(value)) throw new Error('Invalid mirror credential metadata');
      credential = value;
    } finally { await file.close(); }
  }
  function ready() {
    if (!initialized) initialized = initialize().catch(error => { initialized = undefined; throw error; });
    return initialized;
  }
  async function persist(value, revision, proofExpiry) {
    const temporary = path.join(storeDir, `.enrollment-${crypto.randomUUID()}.tmp`);
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > MAX_STORE) throw new Error('Mirror credential metadata exceeds its limit');
    let file;
    let created = false;
    try {
      file = await fsp.open(temporary, 'wx', 0o600);
      created = true;
      if (process.platform === 'win32') await ensureWindowsPrivate(temporary);
      await file.writeFile(bytes);
      await file.sync();
      await file.close();
      file = null;
      await readHealth();
      requireHealth(revision, true);
      if (proofExpiry <= timestamp()) throw new HttpError(403, 'expired_proof');
      await fsp.rename(temporary, storePath);
      credential = value;
      if (process.platform !== 'win32') {
        const dir = await fsp.open(storeDir, fs.constants.O_RDONLY);
        try { await dir.sync(); } finally { await dir.close(); }
      }
    } catch (error) {
      await file?.close().catch(() => {});
      if (created) await fsp.unlink(temporary).catch(() => {});
      throw error;
    }
  }
  function serialize(operation) {
    if (queuedWrites >= 8) throw new HttpError(503, 'storage_busy');
    queuedWrites++;
    const pending = writes.then(operation);
    writes = pending.catch(() => {});
    return pending.finally(() => { queuedWrites--; });
  }
  function gate(req, method) {
    if (!loopback(req) || requestHeader(req, 'host') !== origin.host ||
        requestHeader(req, 'x-forwarded-proto') !== 'https' || net.isIP(requestHeader(req, 'x-real-ip') || '') === 0) {
      throw new HttpError(403, 'untrusted_request');
    }
    const site = requestHeader(req, 'sec-fetch-site');
    if (site !== undefined && site !== 'same-origin') throw new HttpError(403, 'cross_site_request');
    const requestOrigin = requestHeader(req, 'origin');
    if ((method !== 'GET' || requestOrigin !== undefined) && requestOrigin !== publicOrigin) {
      throw new HttpError(403, 'origin_mismatch');
    }
  }
  function allowLogin(req, at) {
    const ip = requestHeader(req, 'x-real-ip');
    if (typeof ip !== 'string' || net.isIP(ip) === 0) throw new HttpError(403, 'untrusted_request');
    if (at < globalLogins.start || at - globalLogins.start >= 60_000) globalLogins = { start: at, count: 0 };
    if (globalLogins.count >= 120) throw new HttpError(429, 'login_rate_limited');
    let entry = loginClients.get(ip);
    if (entry && (at < entry.start || at - entry.start >= 15 * 60_000)) { loginClients.delete(ip); entry = null; }
    if (!entry) {
      if (loginClients.size >= MAX_CLIENTS) {
        for (const [key, value] of loginClients) if (at < value.start || at - value.start >= 15 * 60_000) loginClients.delete(key);
      }
      if (loginClients.size >= MAX_CLIENTS) throw new HttpError(429, 'login_rate_limited');
      entry = { start: at, count: 0 };
      loginClients.set(ip, entry);
    }
    globalLogins.count++;
    if (++entry.count > 8) throw new HttpError(429, 'login_rate_limited');
  }
  function emergencyKey(req) {
    const id = cookieId(req, COOKIE);
    return id && sha256(id).toString('hex');
  }
  function requireEmergencySession(req, at) {
    const key = emergencyKey(req);
    const session = sessions.get(key);
    if (!session || session.expiresAt <= at) {
      sessions.delete(key);
      throw new HttpError(401, 'authentication_required');
    }
  }
  async function primarySession(req) {
    const mode = requestHeader(req, 'sec-fetch-mode');
    const id = cookieId(req, PRIMARY_COOKIE);
    if (!verifyPrimarySession || !id || requestHeader(req, 'sec-fetch-site') !== 'same-origin' ||
        (mode !== 'cors' && mode !== 'same-origin') || requestHeader(req, 'sec-fetch-dest') !== 'empty' ||
        requestHeader(req, 'sec-fetch-user') !== undefined) return false;
    try {
      // The injected verifier must verify the console account session, never a
      // service token or local admin session. Give it only this credential.
      const headers = { host: origin.host, cookie: PRIMARY_COOKIE + '=' + id, 'x-forwarded-proto': 'https',
        'sec-fetch-site': 'same-origin', 'sec-fetch-mode': mode, 'sec-fetch-dest': 'empty',
        'x-real-ip': requestHeader(req, 'x-real-ip') };
      if (requestHeader(req, 'origin') === publicOrigin) headers.origin = publicOrigin;
      const value = await verifyPrimarySession({ method: req.method, url: req.url, headers, socket: req.socket });
      return value?.authenticated === true && STAFF.has(value.role);
    } catch { return false; }
  }
  function clearCookie() {
    return `${COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Strict`;
  }
  function sessionCookie(id, at, expiresAt) {
    return `${COOKIE}=${id}; Path=/; Max-Age=${Math.floor((expiresAt - at) / 1000)}; Expires=${new Date(expiresAt).toUTCString()}; Secure; HttpOnly; SameSite=Strict`;
  }
  function expireSessions(at) { for (const [key, value] of sessions) if (value.expiresAt <= at) sessions.delete(key); }

  async function sessionRoute(req, res) {
    const started = sessionRevision;
    const revision = await readHealth();
    const available = lastAvailable;
    if (available === undefined) throw new HttpError(503, 'availability_unavailable');
    if (req.method === 'GET') {
      if (available) {
        const authenticated = await primarySession(req);
        await readHealth();
        if (lastAvailable === undefined) throw new HttpError(503, 'availability_unavailable');
        send(res, 200, { primaryAvailable: lastAvailable,
          authenticated: lastAvailable && revision === healthRevision && authenticated });
      } else {
        const at = timestamp();
        expireSessions(at);
        send(res, 200, { primaryAvailable: false, authenticated: sessions.has(emergencyKey(req)) });
      }
      return;
    }
    if (req.method === 'DELETE') {
      const headers = { 'Set-Cookie': clearCookie() };
      if (available) { send(res, 409, { error: 'primary_available' }, headers); return; }
      sessions.delete(emergencyKey(req));
      send(res, 200, { primaryAvailable: false, authenticated: false }, headers);
      return;
    }
    requireHealth(revision, false);
    allowLogin(req, timestamp());
    const body = await readJson(req);
    if (!exactObject(body, ['code'])) throw new HttpError(400, 'invalid_code');
    await ready();
    await readHealth();
    requireHealth(revision, false);
    if (started !== sessionRevision) throw new HttpError(409, 'availability_changed');
    const at = timestamp();
    const candidateCode = typeof body.code === 'string' && body.code.length === 43 && CODE.test(body.code) ? body.code : 'invalid-recovery-code';
    const candidate = sha256(candidateCode);
    const usable = credential && credential.createdAt <= at && credential.expiresAt > at;
    const expected = usable ? Buffer.from(credential.codeHash, 'hex') : Buffer.alloc(32);
    if (!crypto.timingSafeEqual(candidate, expected) || !usable) {
      throw new HttpError(401, 'invalid_code');
    }
    expireSessions(at);
    if (sessions.size >= MAX_SESSIONS) throw new HttpError(503, 'session_capacity');
    const id = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Math.min(at + SESSION_TTL, credential.expiresAt);
    sessions.set(sha256(id).toString('hex'), { expiresAt });
    send(res, 200, { authenticated: true }, { 'Set-Cookie': sessionCookie(id, at, expiresAt) });
  }
  async function enrollRoute(req, res) {
    const revision = await readHealth();
    requireHealth(revision, true);
    const body = await readJson(req);
    if (!exactObject(body, ['proof'])) throw new HttpError(400, 'invalid_proof');
    if (!verifyProof(body.proof, timestamp())) throw new HttpError(403, 'invalid_proof');
    await ready();
    const result = await serialize(async () => {
      await readHealth();
      requireHealth(revision, true);
      const issuedAt = timestamp();
      if (credential && issuedAt < credential.createdAt) throw new HttpError(503, 'clock_unavailable');
      const claims = verifyProof(body.proof, issuedAt);
      if (!claims) throw new HttpError(403, 'expired_proof');
      const nonceHash = sha256(claims.nonce).toString('hex');
      const proofs = (credential?.proofs ?? []).filter(([, expiry]) => expiry > issuedAt);
      if (proofs.some(([hash]) => hash === nonceHash)) throw new HttpError(403, 'replayed_proof');
      if (proofs.length >= MAX_PROOFS) throw new HttpError(503, 'proof_capacity');
      const code = crypto.randomBytes(32).toString('base64url');
      const next = { version: 2, ownerId: claims.accountId, createdAt: issuedAt, expiresAt: issuedAt + CREDENTIAL_TTL,
        codeHash: sha256(code).toString('hex'), proofs: [...proofs, [nonceHash, claims.expiresAt]] };
      await persist(next, revision, claims.expiresAt);
      return { code, expiresAt: new Date(next.expiresAt).toISOString() };
    });
    send(res, 201, result);
  }
  async function messagesRoute(req, res) {
    const revision = await readHealth();
    requireHealth(revision, false);
    requireEmergencySession(req, timestamp());
    const messages = await moderation.listOfflineMessages();
    await readHealth();
    requireHealth(revision, false);
    requireEmergencySession(req, timestamp());
    if (!Array.isArray(messages) || messages.length > 30 || messages.some(item => !item ||
        !isMessageId(item.id) || typeof item.text !== 'string' || item.text.length > 600 ||
        typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)))) {
      throw new HttpError(503, 'moderation_unavailable');
    }
    send(res, 200, { messages: messages.map(({ id, text, createdAt }) => ({ id, text, createdAt })) });
  }
  async function moderationRoute(req, res, route) {
    const revision = await readHealth();
    requireHealth(revision, false);
    requireEmergencySession(req, timestamp());
    const body = await readJson(req);
    const { messageId, duration = '30m' } = body;
    if (route === 'remove') {
      if (!exactObject(body, ['messageId']) || !isMessageId(messageId)) throw new HttpError(400, 'invalid_message_id');
    } else if (!exactObject(body, Object.hasOwn(body, 'duration') ? ['messageId', 'duration'] : ['messageId']) ||
        !isMessageId(messageId) || typeof duration !== 'string' || !Object.hasOwn(DURATIONS, duration)) {
      throw new HttpError(400, 'invalid_mute_request');
    }
    // No await between the final health/session checks and dispatch. The
    // moderation service also guards its own queued writes at execution time.
    await readHealth();
    requireHealth(revision, false);
    requireEmergencySession(req, timestamp());
    if (route === 'remove') {
      const result = await moderation.removeOfflineMessage(messageId);
      if (result?.messageId !== messageId) throw new HttpError(503, 'moderation_unavailable');
      send(res, 200, { messageId });
      return;
    }
    const result = await moderation.muteOfflineMessage(messageId, duration);
    const expires = typeof result?.expiresAt === 'string' ? Date.parse(result.expiresAt) : NaN;
    const at = timestamp();
    if (result?.messageId !== messageId || !Number.isFinite(expires) || expires <= at || expires > at + DURATIONS[duration] + 60_000) {
      throw new HttpError(503, 'moderation_unavailable');
    }
    send(res, 201, { mute: { messageId, expiresAt: result.expiresAt } });
  }
  function moderateError(error) {
    const mapped = { 400: 'invalid_request', 403: 'forbidden', 404: 'message_not_found',
      409: 'moderation_conflict', 429: 'rate_limited', 503: 'moderation_unavailable' };
    return typeof error?.status === 'number' && Object.hasOwn(mapped, error.status) ? new HttpError(error.status, mapped[error.status]) : new HttpError(503, 'moderation_unavailable');
  }

  async function handle(req, res, pathname) {
    if (typeof pathname !== 'string' || (pathname !== PREFIX && !pathname.startsWith(PREFIX + '/'))) return false;
    const route = pathname.slice(PREFIX.length + 1);
    if (req.url !== pathname || !Object.hasOwn(METHODS, route)) { send(res, 404, { error: 'not_found' }); return true; }
    try {
      if (!METHODS[route].includes(req.method)) {
        const error = new HttpError(405, 'method_not_allowed');
        error.allow = METHODS[route].join(', ');
        throw error;
      }
      gate(req, req.method);
      if (route === 'session') await sessionRoute(req, res);
      else if (route === 'enroll') await enrollRoute(req, res);
      else if (route === 'messages') await messagesRoute(req, res);
      else await moderationRoute(req, res, route);
    } catch (error) {
      const failure = error instanceof HttpError ? error : moderateError(error);
      send(res, failure.status, { error: failure.error }, failure.allow ? { Allow: failure.allow } : {});
    }
    return true;
  }
  handle.onPrimaryAvailable = () => {
    // Invalidate even an already-running health poll when the monitor signals recovery.
    latestHealthPoll = ++nextHealthPoll;
    healthRevision++;
    lastAvailable = true;
    clearSessions();
  };
  handle.clearSessions = clearSessions;
  return handle;
}

module.exports = { createMirrorEmergency, COOKIE, SESSION_TTL, CREDENTIAL_TTL };
