'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { inflateSync } = require('node:zlib');
const { accountStyle, canUseColor, PRESET_COLORS } = require('./_danmaku-appearance');

const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const RESUME_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/u;
const PNG_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_AVATAR_BYTES = 72 * 1024;
const AVATAR_SIZE = 128;
const PNG_CHANNELS = { 2: 3, 6: 4 };
const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});
const TAGS = new Set(['owner', 'admin', 'moderator', 'sponsor', 'star-scout', 'vice-city']);
const LANGUAGES = new Set(['zh-CN', 'zh-Hant', 'en', 'ja']);
const AUTH_TTL_MS = 5 * 60_000;
const CODE_TTL_MS = 60_000;
const MAX_PENDING = 2048;
const MAX_CODES = 2048;
const MAX_RESUMES = 2048;
const MAX_BODY_BYTES = 4096;
const LAUNCHER_TOKEN_TTL_MS = 12 * 60 * 60_000;
// A token can be renewed silently for this long after it expired: the launcher keeps its
// session encrypted on disk and may stay closed for days, and sending the player through
// the browser again just because the laptop was off overnight is not worth it.
const LAUNCHER_REFRESH_GRACE_MS = 7 * 24 * 60 * 60_000;
const MAX_LAUNCHER_TOKENS = 2048;
const TOKEN_STORE_VERSION = 1;
const MAX_TOKEN_FILE_BYTES = 1024 * 1024;
const TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/u;
const BROWSER_TICKET_TTL_MS = 60_000;
const BROWSER_SESSION_TTL_MS = 15 * 60_000;
const MAX_BROWSER_TICKETS = 2048;
const MAX_BROWSER_SESSIONS = 2048;
const BROWSER_COOKIE = '__Host-launcher_personal';

function callbackPort(uri) {
  if (typeof uri !== 'string' || uri.length > 128) return null;
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/launcher\/callback$/u.exec(uri);
  if (!match) return null;
  const port = Number(match[1]);
  return port >= 1 && port <= 65535 && String(port) === match[1] ? port : null;
}

function validAvatar(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > PNG_PREFIX.length + 4 * Math.ceil(MAX_AVATAR_BYTES / 3) || !value.startsWith(PNG_PREFIX)) return false;
  const encoded = value.slice(PNG_PREFIX.length);
  if (!encoded || encoded.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)) return false;
  const png = Buffer.from(encoded, 'base64');
  if (png.length > MAX_AVATAR_BYTES || png.toString('base64') !== encoded || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  const crc = data => {
    let value = 0xffffffff;
    for (const byte of data) value = (value >>> 8) ^ PNG_CRC_TABLE[(value ^ byte) & 0xff];
    return (value ^ 0xffffffff) >>> 0;
  };
  const checkPixels = (chunks, stride) => {
    try {
      const data = Buffer.concat(chunks);
      const size = AVATAR_SIZE * stride;
      const { buffer, engine } = inflateSync(data, { maxOutputLength: size, info: true });
      if (buffer.length !== size || engine.bytesWritten !== data.length) return false;
      for (let offset = 0; offset < size; offset += stride) if (buffer[offset] > 4) return false;
      return true;
    } catch { return false; }
  };
  let stride = 0;
  let colorType;
  let seenTransparency = false;
  let endedImage = false;
  const imageChunks = [];
  for (let offset = PNG_SIGNATURE.length; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > png.length) return false;
    const type = png.toString('latin1', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, end - 4);
    if (!/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/u.test(type) || crc(png.subarray(offset + 4, end - 4)) !== png.readUInt32BE(end - 4) || (!stride && type !== 'IHDR')) return false;
    if (type === 'IHDR') {
      colorType = data[9];
      if (stride || length !== 13 || data.readUInt32BE(0) !== AVATAR_SIZE || data.readUInt32BE(4) !== AVATAR_SIZE ||
          data[8] !== 8 || !PNG_CHANNELS[colorType] || data[10] || data[11] || data[12]) return false;
      stride = 1 + AVATAR_SIZE * PNG_CHANNELS[colorType];
    } else if (type === 'IDAT') {
      if (endedImage) return false;
      imageChunks.push(data);
    } else if (type === 'IEND') {
      return length === 0 && end === png.length && imageChunks.length > 0 && checkPixels(imageChunks, stride);
    } else if (type === 'tRNS') {
      if (seenTransparency || imageChunks.length || colorType !== 2 || length !== 6 || data[0] || data[2] || data[4]) return false;
      seenTransparency = true;
    } else {
      if (type !== 'PLTE' && /^[A-Z]/u.test(type)) return false;
      if (imageChunks.length) endedImage = true;
    }
    offset = end;
  }
  return false;
}

function createLauncherAuth({ consoleOrigin, accountOrigin, accounts, auth, browserPermission, rankTagsFor, isSponsor,
  isAccountBlocked = () => false, grantBundle, danmakuAppearance, bundlesFor, readJson, tokenFile, now = Date.now } = {}) {
  if (!consoleOrigin || !accountOrigin || !accounts || !auth || typeof browserPermission !== 'function' ||
      typeof rankTagsFor !== 'function' || typeof grantBundle !== 'function' || typeof bundlesFor !== 'function' ||
      !danmakuAppearance || typeof readJson !== 'function') {
    throw new TypeError('Launcher auth requires the configured account and console services');
  }
  const persistentTokenFile = typeof tokenFile === 'string' && tokenFile ? path.resolve(tokenFile) : null;
  const pending = new Map();
  const codes = new Map();
  const resumes = new Map();
  const launcherTokens = new Map();
  // Read-only personal sessions never enter the admin session store.
  const browserTickets = new Map();
  const browserSessions = new Map();

  function time() { return Number(now()); }
  function persistLauncherTokens() {
    if (!persistentTokenFile) return;
    const directory = path.dirname(persistentTokenFile);
    const temporary = path.join(directory, `.launcher-tokens-${crypto.randomUUID()}.tmp`);
    // Only SHA-256 token hashes and immutable binding metadata ever touch disk; never raw tokens
    // or short-lived browser handoff tickets.
    const data = Buffer.from(`${JSON.stringify({
      version: TOKEN_STORE_VERSION,
      tokens: [...launcherTokens].map(([key, grant]) => ({
        key,
        accountId: grant.accountId,
        credentialVersion: grant.credentialVersion,
        expiresAt: grant.expiresAt,
      })),
    })}\n`);
    if (data.length > MAX_TOKEN_FILE_BYTES) throw new Error('Launcher token storage is full');
    let descriptor;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      try {
        const existing = fs.lstatSync(persistentTokenFile);
        if (!existing.isFile() || existing.isSymbolicLink() ||
            (process.platform !== 'win32' && (existing.mode & 0o077) !== 0)) {
          throw new Error('Launcher token storage permissions are invalid');
        }
      } catch (cause) {
        if (cause.code !== 'ENOENT') throw cause;
      }
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, data);
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      fs.renameSync(temporary, persistentTokenFile);
      if (process.platform !== 'win32') {
        try {
          const directoryHandle = fs.openSync(directory, 'r');
          try { fs.fsyncSync(directoryHandle); } finally { fs.closeSync(directoryHandle); }
        } catch { /* Some filesystems do not support directory fsync. */ }
      }
    } catch (cause) {
      throw new Error('Could not persist launcher tokens', { cause });
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      try { fs.unlinkSync(temporary); } catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
    }
  }
  function loadLauncherTokens() {
    if (!persistentTokenFile) return;
    let raw;
    try {
      const stat = fs.lstatSync(persistentTokenFile);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_TOKEN_FILE_BYTES ||
          (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
        throw new Error('Launcher token storage permissions or size are invalid');
      }
      raw = fs.readFileSync(persistentTokenFile, 'utf8');
    } catch (cause) {
      if (cause.code === 'ENOENT') return;
      throw new Error('Could not load launcher tokens', { cause });
    }
    let changed = false;
    try {
      const saved = JSON.parse(raw);
      if (saved?.version !== TOKEN_STORE_VERSION || !Array.isArray(saved.tokens) ||
          saved.tokens.length > MAX_LAUNCHER_TOKENS) {
        throw new Error('Unknown launcher token store version');
      }
      const cutoff = time() - LAUNCHER_REFRESH_GRACE_MS;
      for (const row of saved.tokens) {
        const { key, accountId, credentialVersion, expiresAt } = row ?? {};
        if (typeof key !== 'string' || !TOKEN_HASH_PATTERN.test(key) ||
            typeof accountId !== 'string' || !accountId || Buffer.byteLength(accountId, 'utf8') > 256 ||
            !Number.isSafeInteger(credentialVersion) || credentialVersion < 1 ||
            !Number.isSafeInteger(expiresAt) || expiresAt <= 0 || launcherTokens.has(key)) {
          throw new Error('Invalid persisted launcher token');
        }
        if (expiresAt <= cutoff) { changed = true; continue; }
        const account = accounts.get(accountId);
        if (!account || account.credentialVersion !== credentialVersion || account.needsPasswordChange) {
          changed = true;
          continue;
        }
        launcherTokens.set(key, { accountId, credentialVersion, expiresAt });
      }
      if (changed) persistLauncherTokens();
    } catch (cause) {
      launcherTokens.clear();
      throw new Error('Could not validate launcher tokens', { cause });
    }
  }
  loadLauncherTokens();
  function prune(map, limit) {
    const at = time();
    for (const [key, value] of map) if (value.expiresAt <= at) map.delete(key);
    while (map.size >= limit) map.delete(map.keys().next().value);
  }
  // Launcher tokens are never dropped at expiry, only once they are past the renewal grace,
  // because an expired-but-renewable grant is exactly what silent renewal needs.
  function pruneLauncherTokens() {
    const at = time() - LAUNCHER_REFRESH_GRACE_MS;
    for (const [key, value] of launcherTokens) if (value.expiresAt <= at) launcherTokens.delete(key);
    while (launcherTokens.size >= MAX_LAUNCHER_TOKENS) launcherTokens.delete(launcherTokens.keys().next().value);
  }
  function trustedConsole(req) {
    return req.headers?.host?.toLowerCase() === new URL(consoleOrigin).host &&
      req.headers?.['x-forwarded-proto'] === 'https';
  }
  function reply(status, body, headers = {}) {
    return { status, body, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers } };
  }
  function error(status, code) { return reply(status, { error: code }); }
  function exactBody(body, fields) {
    return body && typeof body === 'object' && !Array.isArray(body) &&
      Object.keys(body).length === fields.length && fields.every(field => Object.hasOwn(body, field));
  }
  async function parseBody(req) {
    if (Number(req.headers?.['content-length']) > MAX_BODY_BYTES) {
      const cause = new Error('request body too large');
      cause.status = 413;
      throw cause;
    }
    const body = await readJson(req, MAX_BODY_BYTES);
    return body;
  }
  function validOAuthRequest(params) {
    const state = params.get('state');
    const challenge = params.get('code_challenge');
    const redirectUri = params.get('redirect_uri');
    return params.getAll('state').length === 1 && STATE_PATTERN.test(state || '') &&
      params.getAll('code_challenge').length === 1 && CHALLENGE_PATTERN.test(challenge || '') &&
      params.getAll('redirect_uri').length === 1 && callbackPort(redirectUri) !== null &&
      params.getAll('lang').length === 1 && LANGUAGES.has(params.get('lang')) &&
      [...params.keys()].every(key => ['state', 'code_challenge', 'redirect_uri', 'lang'].includes(key));
  }

  function begin(req, rawQuery) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return error(405, 'method_not_allowed');
    const params = new URLSearchParams(rawQuery);
    if (params.has('resume')) {
      const languages = params.getAll('lang');
      return params.getAll('resume').length === 1 && RESUME_PATTERN.test(params.get('resume') || '') &&
        languages.length === 1 && LANGUAGES.has(languages[0]) &&
        Boolean(resumes.get(params.get('resume')) && resumes.get(params.get('resume')).expiresAt > time() && resumes.get(params.get('resume')).language === languages[0]) &&
        [...params.keys()].every(key => key === 'resume' || key === 'lang') ? null : error(400, 'invalid_request');
    }
    if (!validOAuthRequest(params)) return error(400, 'invalid_request');
    if (req.method === 'HEAD') return null;
    prune(pending, MAX_PENDING);
    pending.set(params.get('state'), {
      challenge: params.get('code_challenge'), redirectUri: params.get('redirect_uri'),
      language: params.get('lang'),
      expiresAt: time() + AUTH_TTL_MS,
    });
    return null;
  }

  async function session(req, rawQuery = '') {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'GET') return error(405, 'method_not_allowed');
    const params = new URLSearchParams(rawQuery);
    const values = params.getAll('resume');
    let request;
    let resumeNonce;
    if (values.length) {
      if (values.length !== 1 || !RESUME_PATTERN.test(values[0]) || params.getAll('lang').length !== 1 ||
          !LANGUAGES.has(params.get('lang')) || [...params.keys()].some(key => key !== 'resume' && key !== 'lang')) return error(400, 'invalid_request');
      resumeNonce = values[0];
      request = resumes.get(resumeNonce);
      if (!request || request.expiresAt <= time() || request.language !== params.get('lang')) {
        resumes.delete(resumeNonce);
        return error(400, 'invalid_request');
      }
    } else if (params.size) {
      if (!validOAuthRequest(params)) return error(400, 'invalid_request');
      request = pending.get(params.get('state'));
      if (!request || request.expiresAt <= time() || request.challenge !== params.get('code_challenge') ||
          request.redirectUri !== params.get('redirect_uri') || request.language !== params.get('lang')) return error(400, 'invalid_request');
    }
    const permission = browserPermission(req);
    if (permission.status === 401) {
      if (resumeNonce) return reply(401, { authenticated: false });
      if (!request) return reply(401, { authenticated: false, loginUrl: accountOrigin + '/?return=launcher' });
      prune(resumes, MAX_RESUMES);
      const nonce = crypto.randomBytes(32).toString('base64url');
      resumes.set(nonce, { ...request, state: params.get('state'), expiresAt: Math.min(request.expiresAt, time() + AUTH_TTL_MS) });
      const loginUrl = new URL('/', accountOrigin);
      loginUrl.searchParams.set('return', 'launcher');
      loginUrl.searchParams.set('resume', nonce);
      loginUrl.searchParams.set('lang', request.language);
      return reply(401, { authenticated: false, loginUrl: loginUrl.href });
    }
    if (permission.status !== 200) return reply(403, { authenticated: false });
    if (resumeNonce) {
      resumes.delete(resumeNonce);
      const registered = pending.get(request.state);
      if (!registered || registered.expiresAt <= time() || registered.challenge !== request.challenge ||
          registered.redirectUri !== request.redirectUri || registered.language !== request.language) return error(400, 'invalid_request');
      return reply(200, { authenticated: true, authorization: {
        state: request.state, codeChallenge: request.challenge, redirectUri: request.redirectUri, language: request.language,
      } });
    }
    return reply(200, { authenticated: true });
  }

  async function cancel(req) {
    if (!trustedConsole(req) || req.headers?.origin !== consoleOrigin) return error(403, 'forbidden');
    if (req.method !== 'POST') return error(405, 'method_not_allowed');
    let body;
    try { body = await parseBody(req); } catch (cause) { return error(cause?.status || 400, 'invalid_request'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return error(400, 'invalid_request');
    if (Object.keys(body).length === 1 && Object.hasOwn(body, 'resume') && RESUME_PATTERN.test(body.resume || '')) {
      const request = resumes.get(body.resume);
      resumes.delete(body.resume);
      if (request) pending.delete(request.state);
      return reply(200, { cancelled: true });
    }
    if (Object.keys(body).length === 1 && Object.hasOwn(body, 'state') && STATE_PATTERN.test(body.state || '')) {
      pending.delete(body.state);
      for (const [nonce, resume] of resumes) if (resume.state === body.state) resumes.delete(nonce);
      return reply(200, { cancelled: true });
    }
    return error(400, 'invalid_request');
  }
  async function consent(req) {
    if (!trustedConsole(req) || req.headers?.origin !== consoleOrigin) return error(403, 'forbidden');
    if (req.method !== 'POST') return error(405, 'method_not_allowed');
    let body;
    try { body = await parseBody(req); } catch (cause) { return error(cause?.status || 400, 'invalid_request'); }
    if (!exactBody(body, ['decision', 'state', 'codeChallenge', 'redirectUri']) ||
        !['allow', 'deny'].includes(body.decision) || !STATE_PATTERN.test(body.state || '') ||
        !CHALLENGE_PATTERN.test(body.codeChallenge || '') || callbackPort(body.redirectUri) === null) {
      return error(400, 'invalid_request');
    }
    // Re-read the session after the body has arrived. The browser projection intentionally
    // omits credentialVersion; bind the grant to the live account record instead.
    const permission = browserPermission(req);
    if (permission.status !== 200) return reply(permission.status, { error: permission.status === 401 ? 'unauthorized' : 'forbidden' });
    const request = pending.get(body.state);
    if (!request || request.expiresAt <= time() || request.challenge !== body.codeChallenge || request.redirectUri !== body.redirectUri) {
      pending.delete(body.state);
      return error(400, 'invalid_request');
    }
    pending.delete(body.state);
    for (const [nonce, resume] of resumes) if (resume.state === body.state) resumes.delete(nonce);
    const location = new URL('/launcher/callback', body.redirectUri);
    location.searchParams.set('state', body.state);
    if (body.decision === 'deny') {
      location.searchParams.set('error', 'access_denied');
      return reply(200, { location: location.href });
    }
    const account = accounts.get(permission.identity.id);
    if (!account || account.needsPasswordChange || isAccountBlocked(account.id, req)) {
      return reply(403, { error: 'forbidden' });
    }
    prune(codes, MAX_CODES);
    const code = crypto.randomBytes(32).toString('base64url');
    codes.set(code, { accountId: account.id, credentialVersion: account.credentialVersion,
      challenge: request.challenge, redirectUri: request.redirectUri, expiresAt: time() + CODE_TTL_MS });
    location.searchParams.set('code', code);
    return reply(200, { location: location.href });
  }

  async function token(req) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'POST') return error(405, 'method_not_allowed');
    if (Object.hasOwn(req.headers || {}, 'origin') || Object.hasOwn(req.headers || {}, 'cookie')) return error(403, 'forbidden');
    let body;
    try { body = await parseBody(req); } catch (cause) { return error(cause?.status || 400, 'invalid_request'); }
    if (!exactBody(body, ['code', 'codeVerifier', 'redirectUri']) || !CODE_PATTERN.test(body.code || '') ||
        !VERIFIER_PATTERN.test(body.codeVerifier || '') || callbackPort(body.redirectUri) === null) return error(400, 'invalid_request');
    const grant = codes.get(body.code);
    codes.delete(body.code);
    if (!grant || grant.expiresAt <= time() || grant.redirectUri !== body.redirectUri) return error(400, 'invalid_grant');
    const challenge = crypto.createHash('sha256').update(body.codeVerifier, 'ascii').digest('base64url');
    if (challenge !== grant.challenge) return error(400, 'invalid_grant');
    const validAccount = () => {
      const current = accounts.get(grant.accountId);
      return current && grant.expiresAt > time() && current.credentialVersion === grant.credentialVersion &&
        !current.needsPasswordChange && !isAccountBlocked(current.id, req) ? current : null;
    };
    const account = validAccount();
    if (!account) return error(400, 'invalid_grant');
    const profile = accounts.getProfile(account.id);
    if (!profile || typeof profile.username !== 'string' || Buffer.byteLength(profile.username, 'utf8') > 256 ||
        !Number.isSafeInteger(profile.uid) || profile.uid < 1 || typeof profile.nickname !== 'string' ||
        Buffer.byteLength(profile.nickname, 'utf8') > 128 || !validAvatar(profile.avatar || '')) return error(503, 'profile_unavailable');
    const invalidGrant = new Error('invalid_grant');
    let rankTags, danmakuStyle;
    try {
      const sponsor = isSponsor ? await isSponsor(account.id) : false;
      const assertAuthorized = () => { if (!validAccount()) throw invalidGrant; };
      const viceCityBundle = await grantBundle('vice-city', { accountId: account.id }, assertAuthorized);
      const appearance = viceCityBundle?.appearance;
      if (!await bundlesFor(account.id).then(values => values.includes('vice-city'))) return error(503, 'profile_unavailable');
      rankTags = await rankTagsFor(account, sponsor);
      if (!Array.isArray(rankTags) || rankTags.some(tag => !TAGS.has(tag))) return error(503, 'profile_unavailable');
      const bundles = await bundlesFor(account.id);
      const eligibility = { staff: account.role, sponsor, starScout: rankTags.includes('star-scout'),
        ownsViceCityPink: bundles.includes('vice-city') };
      danmakuStyle = accountStyle(appearance, eligibility);
    } catch (cause) {
      return cause === invalidGrant ? error(400, 'invalid_grant') : error(503, 'profile_unavailable');
    }
    pruneLauncherTokens();
    const accessToken = crypto.randomBytes(32).toString('base64url');
    const tokenKey = crypto.createHash('sha256').update(accessToken).digest('hex');
    launcherTokens.set(tokenKey, {
      accountId: account.id, credentialVersion: account.credentialVersion, expiresAt: time() + LAUNCHER_TOKEN_TTL_MS,
    });
    try {
      persistLauncherTokens();
    } catch {
      launcherTokens.delete(tokenKey);
      return error(503, 'profile_unavailable');
    }
    return reply(200, { accessToken, expiresIn: LAUNCHER_TOKEN_TTL_MS / 1000, profile: {
      username: profile.username, uid: profile.uid, nickname: profile.nickname,
      avatar: profile.avatar || '', rankTags: [...new Set(rankTags)], danmakuStyle,
    } });
  }

  // One grant lookup for both uses: a normal request needs a live token, a renewal may also
  // accept one that expired within the grace window. Expired entries are left in the map
  // (pruneLauncherTokens drops them later) so renewing does not race a request that happened
  // to arrive just after the deadline.
  function launcherGrant(req, renewable, { allowBlocked = false } = {}) {
    const authorization = req.headers?.authorization;
    const match = typeof authorization === 'string' && /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(authorization);
    if (!match) return null;
    const key = crypto.createHash('sha256').update(match[1]).digest('hex');
    const grant = launcherTokens.get(key);
    if (!grant || (renewable ? grant.expiresAt + LAUNCHER_REFRESH_GRACE_MS <= time() : grant.expiresAt <= time())) return null;
    const account = accounts.get(grant.accountId);
    if (!account || account.credentialVersion !== grant.credentialVersion || account.needsPasswordChange) {
      launcherTokens.delete(key);
      try { persistLauncherTokens(); } catch { /* in-memory eviction already took effect */ }
      return null;
    }
    if (!allowBlocked && isAccountBlocked(account.id, req)) {
      launcherTokens.delete(key);
      try { persistLauncherTokens(); } catch { /* in-memory eviction already took effect */ }
      return null;
    }
    return { key, grant, account };
  }
  function launcherAccount(req, options) {
    const found = launcherGrant(req, false, options);
    return found ? { key: found.key, account: found.account } : null;
  }

  const digest = value => crypto.createHash('sha256').update(value).digest('hex');
  // Only the immutable account identity leaves this module; the bearer token itself
  // never reaches other services.
  function accountFor(req, options) {
    const grant = launcherAccount(req, options);
    return grant ? { id: grant.account.id, credentialVersion: grant.account.credentialVersion } : null;
  }
  function validAccount(accountId, version, req) {
    const account = accounts.get(accountId);
    return account && account.credentialVersion === version && !account.needsPasswordChange &&
      !isAccountBlocked(account.id, req) ? account : null;
  }
  function browserCookie(req) {
    const raw = req.headers?.cookie;
    if (typeof raw !== 'string' || raw.length > 8192) return null;
    const matches = raw.split(';').map(part => part.trim()).filter(part => part.startsWith(BROWSER_COOKIE + '='));
    if (matches.length !== 1) return null;
    const value = matches[0].slice(BROWSER_COOKIE.length + 1);
    return CODE_PATTERN.test(value) ? value : null;
  }
  function personalAccount(req) {
    const value = browserCookie(req);
    if (!value) return null;
    const key = digest(value);
    const session = browserSessions.get(key);
    if (!session) return null;
    const grant = launcherTokens.get(session.grantKey);
    if (session.expiresAt <= time() || !grant || grant.expiresAt <= time() ||
        grant.accountId !== session.accountId || grant.credentialVersion !== session.credentialVersion) {
      browserSessions.delete(key);
      return null;
    }
    const account = validAccount(session.accountId, session.credentialVersion, req);
    if (!account) browserSessions.delete(key);
    return account;
  }
  function publicProfile(account) {
    const profile = accounts.getProfile(account.id);
    return profile ? { uid: profile.uid, username: profile.username, nickname: profile.nickname, avatar: profile.avatar || '' } : null;
  }
  async function browserTicket(req) {
    if (!trustedConsole(req) || req.method !== 'POST' ||
        Object.hasOwn(req.headers || {}, 'origin') || Object.hasOwn(req.headers || {}, 'cookie')) return error(403, 'forbidden');
    const grant = launcherAccount(req);
    if (!grant) return error(401, 'launcher_authorization_expired');
    let body;
    try { body = req.body === undefined && (req.headers?.['content-length'] === '0' ||
      (!Object.hasOwn(req.headers || {}, 'content-length') && !Object.hasOwn(req.headers || {}, 'transfer-encoding')))
      ? {} : await parseBody(req); } catch (cause) { return error(cause?.status || 400, 'invalid_request'); }
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => key !== 'lang') || (Object.hasOwn(body, 'lang') && !LANGUAGES.has(body.lang))) return error(400, 'invalid_request');
    const current = launcherAccount(req);
    if (!current) return error(401, 'launcher_authorization_expired');
    const launcher = launcherTokens.get(current.key);
    // Re-opening replaces this grant's previous unfinished handoff instead of accumulating tickets.
    if (launcher.browserTicketKey) browserTickets.delete(launcher.browserTicketKey);
    prune(browserTickets, MAX_BROWSER_TICKETS);
    const ticket = crypto.randomBytes(32).toString('base64url');
    launcher.browserTicketKey = digest(ticket);
    browserTickets.set(launcher.browserTicketKey, { grantKey: current.key, accountId: current.account.id,
      credentialVersion: current.account.credentialVersion, expiresAt: time() + BROWSER_TICKET_TTL_MS });
    return reply(200, { ticket });
  }
  function pendingTicket(ticket, req) {
    if (!CODE_PATTERN.test(ticket || '')) return null;
    const grant = browserTickets.get(digest(ticket));
    if (!grant || grant.expiresAt <= time()) return null;
    const launcher = launcherTokens.get(grant.grantKey);
    if (!launcher || launcher.expiresAt <= time() || launcher.accountId !== grant.accountId ||
        launcher.credentialVersion !== grant.credentialVersion) return null;
    const account = validAccount(grant.accountId, grant.credentialVersion, req);
    const profile = account && publicProfile(account);
    return profile ? { grant, account, profile } : null;
  }
  async function personal(req, action) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (action === 'profile') {
      if (req.method !== 'GET') return error(405, 'method_not_allowed');
      const account = personalAccount(req);
      const admin = auth.identity(req);
      if (account && admin && admin.id !== account.id) return error(409, 'different_account');
      // An already authenticated website user may view their own profile directly,
      // but this route never creates or upgrades the full admin session.
      const current = account || (admin && accounts.get(admin.id));
      if (!current || current.needsPasswordChange || isAccountBlocked(current.id, req)) return error(401, 'unauthorized');
      const profile = publicProfile(current);
      return profile ? reply(200, { profile, sessionKind: admin ? 'admin' : 'scoped' }) : error(503, 'profile_unavailable');
    }
    if (req.method !== 'POST' || req.headers?.origin !== consoleOrigin ||
        (req.headers?.['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return error(403, 'forbidden');
    let body;
    try { body = await parseBody(req); } catch (cause) { return error(cause?.status || 400, 'invalid_request'); }
    if (!exactBody(body, ['ticket']) || !CODE_PATTERN.test(body.ticket || '')) return error(400, 'invalid_request');
    const pending = pendingTicket(body.ticket, req);
    if (!pending) return error(400, 'invalid_ticket');
    const existingAdmin = auth.identity(req);
    const existingPersonal = personalAccount(req);
    if ((existingAdmin && existingAdmin.id !== pending.account.id) ||
        (existingPersonal && existingPersonal.id !== pending.account.id)) return error(409, 'different_account');
    if (action === 'inspect') return reply(200, { profile: pending.profile,
      sessionKind: existingAdmin ? 'admin' : existingPersonal ? 'scoped' : 'none' });
    if (action !== 'confirm') return error(404, 'not_found');
    if (existingAdmin) {
      browserTickets.delete(digest(body.ticket));
      return reply(200, { sessionKind: 'admin' });
    }
    // One-use only: consume before issuing any scoped cookie.
    browserTickets.delete(digest(body.ticket));
    const launcher = launcherTokens.get(pending.grant.grantKey);
    if (!launcher || launcher.expiresAt <= time() || launcher.accountId !== pending.account.id ||
        launcher.credentialVersion !== pending.grant.credentialVersion ||
        !validAccount(pending.account.id, pending.grant.credentialVersion, req)) return error(400, 'invalid_ticket');
    prune(browserSessions, MAX_BROWSER_SESSIONS);
    const session = crypto.randomBytes(32).toString('base64url');
    browserSessions.set(digest(session), { ...pending.grant, expiresAt: Math.min(time() + BROWSER_SESSION_TTL_MS, launcher.expiresAt) });
    return reply(200, { profile: pending.profile, sessionKind: 'scoped' }, { 'Set-Cookie': BROWSER_COOKIE + '=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + Math.floor(BROWSER_SESSION_TTL_MS / 1000) });
  }

  async function preferences(req) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'GET' && req.method !== 'PUT') return error(405, 'method_not_allowed');
    const grant = launcherAccount(req);
    if (!grant) return error(401, 'launcher_authorization_expired');
    const { account } = grant;
    if (!danmakuAppearance) return error(503, 'preferences_unavailable');
    try {
      const sponsor = isSponsor ? await isSponsor(account.id) : false;
      const rankTags = await rankTagsFor(account, sponsor);
      const bundles = await bundlesFor(account.id);
      const appearance = await danmakuAppearance.get(account.id);
      const eligibility = { staff: account.role, sponsor, starScout: rankTags.includes('star-scout'),
        ownsViceCityPink: bundles.includes('vice-city') };
      const accountAppearance = appearance;
      if (req.method === 'PUT') {
        const body = await parseBody(req);
        if (!exactBody(body, ['color', 'rankTags']) || typeof body.color !== 'string' ||
            !(body.rankTags === null || Array.isArray(body.rankTags))) return error(400, 'invalid_request');
        const saved = await danmakuAppearance.savePreferences(account.id, body, eligibility, rankTags,
          () => { if (!launcherAccount(req)) throw new Error('launcher_authorization_expired'); });
        const current = launcherAccount(req);
        if (!current) return error(401, 'launcher_authorization_expired');
        return reply(200, { preferences: { color: saved.active, rankTags: saved.rankTags ?? null },
          danmakuStyle: accountStyle(saved, eligibility) });
      }
      if (!launcherAccount(req)) return error(401, 'launcher_authorization_expired');
      return reply(200, {
        colors: PRESET_COLORS.filter(color => canUseColor(color, eligibility)),
        rankTags,
        bundles,
        preferences: { color: accountStyle(accountAppearance, eligibility).id, rankTags: accountAppearance.rankTags === null ? null : accountAppearance.rankTags.filter(tag => rankTags.includes(tag)) },
      });
    } catch (cause) {
      if (cause?.message === 'launcher_authorization_expired') return error(401, 'launcher_authorization_expired');
      return error(Number.isInteger(cause?.status) ? cause.status : 503, cause?.status ? 'invalid_preference' : 'preferences_unavailable');
    }
  }

  // Silent renewal: the launcher trades a still-valid (or recently expired) bearer for a new
  // one without any browser round trip. Deliberately no cookie and no Origin — this is a
  // machine-to-machine call, exactly like the PKCE token exchange above. The old bearer is
  // consumed by the call, so a copied token cannot renew twice.
  async function refresh(req) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'POST') return error(405, 'method_not_allowed');
    if (Object.hasOwn(req.headers || {}, 'origin') || Object.hasOwn(req.headers || {}, 'cookie')) return error(403, 'forbidden');
    const length = req.headers?.['content-length'];
    if (length !== undefined && Number(length) !== 0) return error(400, 'invalid_request');
    const found = launcherGrant(req, true);
    if (!found) return error(401, 'launcher_authorization_expired');
    const previousGrant = found.grant;
    launcherTokens.delete(found.key);
    if (previousGrant.browserTicketKey) browserTickets.delete(previousGrant.browserTicketKey);
    pruneLauncherTokens();
    const accessToken = crypto.randomBytes(32).toString('base64url');
    const nextKey = digest(accessToken);
    launcherTokens.set(nextKey, { accountId: found.account.id,
      credentialVersion: found.account.credentialVersion, expiresAt: time() + LAUNCHER_TOKEN_TTL_MS });
    try {
      persistLauncherTokens();
    } catch {
      launcherTokens.delete(nextKey);
      launcherTokens.set(found.key, previousGrant);
      return error(503, 'profile_unavailable');
    }
    return reply(200, { accessToken, expiresIn: LAUNCHER_TOKEN_TTL_MS / 1000 });
  }

  function revoke(req) {
    if (!trustedConsole(req)) return error(403, 'forbidden');
    if (req.method !== 'POST') return error(405, 'method_not_allowed');
    const authorization = req.headers?.authorization;
    const match = typeof authorization === 'string' && /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(authorization);
    if (match) {
      const key = digest(match[1]);
      const launcher = launcherTokens.get(key);
      if (launcher) {
        if (launcher.browserTicketKey) browserTickets.delete(launcher.browserTicketKey);
        launcherTokens.delete(key);
        try {
          persistLauncherTokens();
        } catch {
          launcherTokens.set(key, launcher);
          return error(503, 'revoke_unavailable');
        }
      }
    }
    return reply(200, { revoked: true });
  }

  return { begin, session, cancel, consent, token, refresh, preferences, revoke, browserTicket, personal, account: accountFor };
}

module.exports = { createLauncherAuth, callbackPort, validAvatar };
