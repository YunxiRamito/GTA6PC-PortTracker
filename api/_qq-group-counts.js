'use strict';

const MAX_GROUPS = 12;
const MAX_CONCURRENT_GROUPS = 4;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_ARRAY_ITEMS = 4096;
const MAX_MEMBER_COUNT = 100_000;
const REQUEST_TIMEOUT_MS = 8_000;
const REFRESH_AFTER_MS = 2 * 60 * 1000;
const STALE_RETENTION_MS = 20 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 60 * 1000;
const INVITE_HOST = 'qm.qq.com';
const SHARE_HOST = 'qun.qq.com';
const SHARE_PATH = '/universal-share/share';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeGroupNumber(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return '';
    value = String(value);
  }
  return typeof value === 'string' && /^\d{5,15}$/.test(value) ? value : '';
}

function normalizeInviteUrl(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\u0000-\u0020\u007f\\]/.test(value)) return '';
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== INVITE_HOST || parsed.port ||
      parsed.username || parsed.password || parsed.search || parsed.hash ||
      !/^\/q\/[A-Za-z\d]{1,64}\/?$/.test(parsed.pathname)) return '';
  return parsed.href;
}

function normalizeGroups(groups) {
  if (!Array.isArray(groups)) return [];
  if (groups.length > MAX_GROUPS) {
    throw new RangeError(`At most ${MAX_GROUPS} QQ groups may be refreshed at once`);
  }

  const candidates = [];
  const counts = new Map();
  for (const group of groups) {
    if (!isRecord(group)) continue;
    let number;
    let inviteUrl;
    try {
      number = normalizeGroupNumber(group.number);
      inviteUrl = normalizeInviteUrl(group.url);
    } catch {
      continue;
    }
    if (!number || !inviteUrl) continue;
    candidates.push({ number, inviteUrl, key: `${number}\0${inviteUrl}` });
    counts.set(number, (counts.get(number) || 0) + 1);
  }
  return candidates.filter(group => counts.get(group.number) === 1);
}

function safeNow(now) {
  let value;
  try {
    value = Number(now());
  } catch {
    value = NaN;
  }
  return Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : Date.now();
}

function isRedirectStatus(status) {
  return [301, 302, 303, 307, 308].includes(status);
}

function assertNoFollowedRedirect(response, requestedUrl) {
  if (response?.redirected === true) throw new Error('unexpected-redirect');
  if (typeof response?.url !== 'string' || response.url === '') return;
  let actual;
  try {
    actual = new URL(response.url);
  } catch {
    throw new Error('invalid-response-url');
  }
  if (actual.href !== requestedUrl) throw new Error('unexpected-response-url');
}

function allowedShareRedirect(location, inviteUrl) {
  if (typeof location !== 'string' || !location || location.length > 2048 || /[\u0000-\u001f\u007f\\]/.test(location)) return '';
  let target;
  try {
    target = new URL(location, inviteUrl);
  } catch {
    return '';
  }
  if (target.protocol !== 'https:' || target.hostname !== SHARE_HOST || target.port ||
      target.username || target.password || target.pathname !== SHARE_PATH || target.hash) return '';
  return target.href;
}

function contentTypeIsHtml(response) {
  let value = '';
  try {
    value = response?.headers?.get?.('content-type') || '';
  } catch {
    return false;
  }
  const mime = value.split(';', 1)[0].trim().toLowerCase();
  return mime === 'text/html' || mime === 'application/xhtml+xml';
}

async function readLimitedBody(response) {
  let lengthHeader = '';
  try {
    lengthHeader = response?.headers?.get?.('content-length') || '';
  } catch {
    throw new Error('invalid-content-length');
  }
  if (lengthHeader) {
    if (!/^\d{1,12}$/.test(lengthHeader)) throw new Error('invalid-content-length');
    if (Number(lengthHeader) > MAX_RESPONSE_BYTES) throw new Error('response-too-large');
  }

  const reader = response?.body?.getReader?.();
  if (reader) {
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (!(part.value instanceof Uint8Array)) throw new Error('invalid-response-body');
        total += part.value.byteLength;
        if (total > MAX_RESPONSE_BYTES) {
          try { await reader.cancel(); } catch { /* Ignore cleanup errors. */ }
          throw new Error('response-too-large');
        }
        chunks.push(Buffer.from(part.value));
      }
    } finally {
      try { reader.releaseLock(); } catch { /* Ignore cleanup errors. */ }
    }
    return Buffer.concat(chunks, total);
  }

  if (typeof response?.arrayBuffer !== 'function') throw new Error('missing-response-body');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_RESPONSE_BYTES) throw new Error('response-too-large');
  return body;
}

function tagEnd(html, start) {
  let quote = '';
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return index;
    }
  }
  return -1;
}

function nuxtIdAttribute(openTag) {
  let index = 7;
  let found = false;
  let duplicate = false;
  let value = '';
  while (index < openTag.length - 1) {
    while (index < openTag.length && /[\t\n\f\r />]/.test(openTag[index])) index += 1;
    if (index >= openTag.length - 1) break;
    const nameStart = index;
    while (index < openTag.length && !/[\t\n\f\r =/>]/.test(openTag[index])) index += 1;
    if (index === nameStart) return false;
    const name = openTag.slice(nameStart, index).toLowerCase();
    while (index < openTag.length && /[\t\n\f\r ]/.test(openTag[index])) index += 1;
    let attributeValue = '';
    if (openTag[index] === '=') {
      index += 1;
      while (index < openTag.length && /[\t\n\f\r ]/.test(openTag[index])) index += 1;
      const quote = openTag[index] === '"' || openTag[index] === "'" ? openTag[index++] : '';
      const valueStart = index;
      if (quote) {
        while (index < openTag.length && openTag[index] !== quote) index += 1;
        if (index >= openTag.length) return false;
        attributeValue = openTag.slice(valueStart, index);
        index += 1;
      } else {
        while (index < openTag.length && !/[\t\n\f\r >]/.test(openTag[index])) index += 1;
        attributeValue = openTag.slice(valueStart, index);
      }
    }
    if (name === 'id') {
      if (found) duplicate = true;
      found = true;
      value = attributeValue;
    }
  }
  return found && !duplicate && value === '__NUXT_DATA__';
}

function extractNuxtPayload(html) {
  let cursor = 0;
  let found = false;
  let payload = '';
  while (cursor < html.length) {
    const start = html.indexOf('<', cursor);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const commentEnd = html.indexOf('-->', start + 4);
      cursor = commentEnd < 0 ? html.length : commentEnd + 3;
      continue;
    }
    if (html.slice(start, start + 7).toLowerCase() !== '<script' || !/[\t\n\f\r />]/.test(html[start + 7] || '')) {
      cursor = start + 1;
      continue;
    }
    const end = tagEnd(html, start + 7);
    if (end < 0) return null;
    const close = /<\/script\s*>/ig;
    close.lastIndex = end + 1;
    const closingTag = close.exec(html);
    if (!closingTag) return null;
    const openingTag = html.slice(start, end + 1);
    if (nuxtIdAttribute(openingTag)) {
      if (found) return null;
      found = true;
      payload = html.slice(end + 1, closingTag.index);
    }
    cursor = close.lastIndex;
  }
  return found ? payload : null;
}

function normalizeSourceGroupCode(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return '';
    value = String(value);
  }
  return typeof value === 'string' && /^\d{5,15}$/.test(value) ? value : '';
}

function parseMemberCount(html, expectedGroupNumber) {
  const payload = extractNuxtPayload(html);
  if (typeof payload !== 'string') return null;
  let topLevel;
  try {
    topLevel = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!Array.isArray(topLevel) || topLevel.length > MAX_ARRAY_ITEMS) return null;

  const groupInfos = [];
  for (const item of topLevel) {
    if (typeof item !== 'string' || item.length > MAX_RESPONSE_BYTES) continue;
    let decoded;
    try {
      decoded = JSON.parse(item);
    } catch {
      continue;
    }
    if (!isRecord(decoded) || !isRecord(decoded.base_info) || !isRecord(decoded.base_info.groupinfo)) continue;
    groupInfos.push(decoded.base_info.groupinfo);
    if (groupInfos.length > 1) return null;
  }
  if (groupInfos.length !== 1) return null;

  const info = groupInfos[0];
  if (normalizeSourceGroupCode(info.groupcode) !== expectedGroupNumber) return null;
  const count = info.memberCnt;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > MAX_MEMBER_COUNT) return null;
  return count;
}

function requestWithTimeout(action) {
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('upstream-timeout'));
    }, REQUEST_TIMEOUT_MS);
  });
  const operation = Promise.resolve().then(() => action(controller.signal));
  return Promise.race([operation, timeout]).finally(() => {
    clearTimeout(timer);
    if (timedOut) controller.abort();
  });
}

async function fetchMemberCount(group, fetchUpstream) {
  return requestWithTimeout(async signal => {
    const inviteResponse = await fetchUpstream(group.inviteUrl, {
      method: 'GET', redirect: 'manual', signal,
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    assertNoFollowedRedirect(inviteResponse, group.inviteUrl);
    if (!isRedirectStatus(inviteResponse?.status)) throw new Error('invite-not-redirected');
    const location = inviteResponse?.headers?.get?.('location') || '';
    const shareUrl = allowedShareRedirect(location, group.inviteUrl);
    if (!shareUrl) throw new Error('invite-redirect-not-allowed');

    const shareResponse = await fetchUpstream(shareUrl, {
      method: 'GET', redirect: 'manual', signal,
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    assertNoFollowedRedirect(shareResponse, shareUrl);
    if (shareResponse?.status !== 200 || !contentTypeIsHtml(shareResponse)) throw new Error('share-response-invalid');
    const bytes = await readLimitedBody(shareResponse);
    let html;
    try {
      html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('share-html-invalid-encoding');
    }
    return parseMemberCount(html, group.number);
  });
}

function createQQGroupCounts({ fetchUpstream = fetch, now = Date.now } = {}) {
  if (typeof fetchUpstream !== 'function') throw new TypeError('fetchUpstream must be a function');
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const cache = new Map();
  const inFlight = new Map();
  const queue = [];
  let active = 0;
  let currentKeys = new Set();

  function runBounded(task) {
    return new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      drainQueue();
    });
  }

  function drainQueue() {
    while (active < MAX_CONCURRENT_GROUPS && queue.length) {
      const item = queue.shift();
      active += 1;
      Promise.resolve().then(item.task).then(
        value => {
          item.resolve(value);
          active -= 1;
          drainQueue();
        },
        error => {
          item.reject(error);
          active -= 1;
          drainQueue();
        },
      );
    }
  }

  async function refreshOne(group) {
    try {
      const memberCount = await fetchMemberCount(group, fetchUpstream);
      if (memberCount === null) throw new Error('count-unavailable');
      if (!currentKeys.has(group.key)) return;
      cache.set(group.key, { memberCount, observedAtMs: safeNow(now), retryAfterMs: 0 });
    } catch {
      if (!currentKeys.has(group.key)) return;
      const previous = cache.get(group.key);
      const currentTime = safeNow(now);
      const retainPrevious = previous && Number.isInteger(previous.memberCount) &&
        Number.isFinite(previous.observedAtMs) && currentTime - previous.observedAtMs <= STALE_RETENTION_MS;
      cache.set(group.key, retainPrevious
        ? { ...previous, retryAfterMs: currentTime + FAILURE_COOLDOWN_MS }
        : { memberCount: null, observedAtMs: null, retryAfterMs: currentTime + FAILURE_COOLDOWN_MS });
    }
  }

  async function refresh(groups) {
    const normalized = normalizeGroups(groups);
    currentKeys = new Set(normalized.map(group => group.key));
    for (const key of cache.keys()) {
      if (!currentKeys.has(key)) cache.delete(key);
    }

    const currentTime = safeNow(now);
    const pending = [];
    for (const group of normalized) {
      const cached = cache.get(group.key);
      if (cached?.retryAfterMs > currentTime) continue;
      if (Number.isInteger(cached?.memberCount) && Number.isFinite(cached?.observedAtMs)) {
        const age = Math.max(0, currentTime - cached.observedAtMs);
        if (age < REFRESH_AFTER_MS) continue;
      }
      let request = inFlight.get(group.key);
      if (!request) {
        request = runBounded(() => refreshOne(group));
        inFlight.set(group.key, request);
        const clear = () => {
          if (inFlight.get(group.key) === request) inFlight.delete(group.key);
        };
        request.then(clear, clear);
      }
      pending.push(request);
    }
    await Promise.all(pending);
  }

  function read(groups) {
    const normalized = normalizeGroups(groups);
    const currentTime = safeNow(now);
    const result = new Map();
    for (const group of normalized) {
      const cached = cache.get(group.key);
      if (!Number.isInteger(cached?.memberCount) || !Number.isFinite(cached?.observedAtMs)) continue;
      const age = Math.max(0, currentTime - cached.observedAtMs);
      if (age > STALE_RETENTION_MS) continue;
      result.set(group.number, {
        memberCount: cached.memberCount,
        observedAt: new Date(cached.observedAtMs).toISOString(),
      });
    }
    return result;
  }

  return { refresh, read };
}

module.exports = { createQQGroupCounts };


