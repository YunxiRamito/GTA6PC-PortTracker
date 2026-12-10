'use strict';

const { createHash } = require('node:crypto');
const { normalizeSearchSource } = require('../assets/danmaku-answer-links');

// Brave Web Search: https://api-dashboard.search.brave.com/api-reference/web/search/get
const ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const QUERY = '"Grand Theft Auto VI" release news platforms site:rockstargames.com OR "Grand Theft Auto VI" release news platforms site:take2games.com';
const MAX_RESULTS = 3;
const MAX_CANDIDATES = 8;
const MAX_BYTES = 64 * 1024;
const MAX_CHUNKS = 256;
const MAX_IN_FLIGHT = 2;
const POSITIVE_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 2_500;
const MAX_TIMEOUT_MS = 5_000;
const MAX_FACT_TEXT = 320;

const GAME = /\b(?:gta[\s._-]*(?:vi|6)|grand[\s-]+theft[\s-]+auto[\s-]*(?:vi|6))\b|(?:侠盗猎车手|俠盜獵車手|グランド[・\s]*セフト[・\s]*オート)\s*(?:vi|6)\b/iu;
const INTENT = /\b(?:release[ds]?|launch(?:es|ing)?|when|dates?|news|newswire|announce(?:d|ment|ments)?|latest|updates?|trailers?|official|status|delay(?:ed|s)?|postpone[d]?|confirmed?|confirmation|available|availability|platforms?|consoles?|come[sd]? out|coming out|out yet|pc (?:version|port|release|launch)|(?:on|to|for) pc)\b|发售|發售|发行|發行|上市|上线|上線|什么时候|什麼時候|啥时候|跳票|延期|推迟|推遲|平台|官方|公告|新闻|新聞|消息|动态|動態|预告|預告|近况|近況|进展|進展|进度|進度|発売|配信|公式|発表|いつ出|延期|対応機種|新着|最新|トレーラー|pc\s*[版端]/iu;
const IMPLICIT_INTENTS = [
  /^(?:please )?(?:(?:(?:what(?:'s| is) (?:the )?)?(?:official )?(?:release date|launch date|latest news))|(?:any )?official (?:news|status|updates?)|when (?:is it (?:coming out|releasing)|will it (?:be released|come out)|does it come out)|is it out yet)$/i,
  /^(?:(?:r星|官方|rockstar)(?:的|有)?\s*)?(?:(?:什么时候|什麼時候|啥时候|啥時候|几时|幾時)(?:会|會)?(?:正式)?(?:发售|發售|上市|上线|上線|出)|(?:正式)?(?:发售|發售|上市)(?:日期|时间|時間|了?[吗嗎])|(?:有(?:没有|沒有)?\s*)?(?:最新(?:的|官方)?(?:消息|新闻|新聞|公告)|官方(?:公告|消息|动态|動態)))$/iu,
  /^(?:(?:発売日|発売はいつ|いつ(?:発売|出)(?:します|ます)か|公式(?:発表|情報|最新情報)))(?:は|ですか)?$/u,
];

function relevantQuestion(question) {
  if (typeof question !== 'string' || question.length > 1200) return false;
  // Local classification only. No part of this string enters a request/cache key.
  const text = question.normalize('NFKC')
    .replace(/(?:\b[a-z][a-z\d+.-]*:\/\/|\bwww\.)\S+|@[\p{L}\p{M}\p{N}_.-]+/giu, ' ')
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().replace(/[?!.。…]+$/u, '').trim();
  return (GAME.test(text) && INTENT.test(text)) || IMPLICIT_INTENTS.some(pattern => pattern.test(text));
}

function searchLanguage(locale) {
  if (typeof locale !== 'string' || locale.length > 40) return 'en';
  try {
    const { language, script, region } = new Intl.Locale(locale.trim());
    if (language === 'ja') return 'ja';
    if (language === 'zh' || language === 'yue') {
      if (script === 'Hans') return 'zh-hans';
      if (script === 'Hant' || ['TW', 'HK', 'MO'].includes(region) || (language === 'yue' && !region)) return 'zh-hant';
      return 'zh-hans';
    }
  } catch { /* Unsupported and invalid locales both use the official English lookup. */ }
  return 'en';
}

const ENTITIES = {
  amp: '&', apos: "'", gt: '>', lt: '<', quot: '"', nbsp: ' ', ensp: ' ', emsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};
function decodeEntities(value) {
  return value.replace(/&(#(?:x[\da-f]{1,8}|\d{1,10})|[a-z][a-z\d]{1,30});/gi, (_, entity) => {
    const name = entity.toLowerCase();
    if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : ' ';
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
  });
}

function clip(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/u, '').trimEnd()}…`;
}

function snippet(value, max) {
  if (typeof value !== 'string') return '';
  const raw = value.slice(0, 2048).normalize('NFKC');
  const text = decodeEntities(decodeEntities(raw))
    .replace(/<!--[\s\S]*?(?:-->|$)|<\s*(script|style|iframe|template)\b[^>]*>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi, ' ')
    .replace(/<[^<>]*>|[<>`]/g, ' ')
    .replace(/[\p{Cf}\p{Co}]+/gu, '')
    .replace(/[\s\p{Cc}\p{Cs}]+/gu, ' ')
    .replace(/(?:\b(?:https?|ftp):\/\/|\bwww\.)[^\s()\[\]]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu, ' ')
    .replace(/\s+/gu, ' ').trim();
  return /[\p{L}\p{N}]/u.test(text) ? clip(text, max) : '';
}

function extractFacts(data, observed, key) {
  const results = data?.web?.results;
  if (!Array.isArray(results)) return [];
  const facts = [];
  const seen = new Set();
  const asOf = new Date(observed).toISOString();
  for (const row of results.slice(0, MAX_CANDIDATES)) {
    const source = normalizeSearchSource(row?.url);
    if (!source || seen.has(source)) continue;
    // Fail closed if an upstream response were ever to echo the credential.
    if (key.length >= 8 && [row.url, row.title, row.description].some(value => typeof value === 'string' && value.includes(key))) continue;
    const title = snippet(row.title, 112);
    const description = snippet(row.description, MAX_FACT_TEXT);
    const text = title && description && !description.toLowerCase().startsWith(title.toLowerCase())
      ? clip(`${title} — ${description}`, MAX_FACT_TEXT) : description || title;
    if (!text || (key.length >= 8 && (text.includes(key) || source.includes(key)))) continue;
    const id = `web.${createHash('sha256').update(source).digest('hex').slice(0, 20)}`;
    facts.push({ id, text, source, asOf });
    seen.add(source);
    if (facts.length === MAX_RESULTS) break;
  }
  return facts;
}

function cancelStream(bodyOrReader) {
  try { Promise.resolve(bodyOrReader?.cancel?.()).catch(() => {}); } catch { /* Best effort. */ }
}

async function readJSON(response, signal) {
  const { body } = response;
  const length = response.headers?.get('content-length');
  if (!body || typeof body.getReader !== 'function' || signal.aborted ||
      (length != null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES))) {
    cancelStream(body);
    return null;
  }
  const reader = body.getReader();
  const onAbort = () => cancelStream(reader);
  signal.addEventListener('abort', onAbort, { once: true });
  let complete = false;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let chunks = 0;
    let json = '';
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) break;
      if (done) {
        complete = true;
        return JSON.parse(json + decoder.decode());
      }
      if (!(value instanceof Uint8Array) || ++chunks > MAX_CHUNKS || (bytes += value.byteLength) > MAX_BYTES) break;
      json += decoder.decode(value, { stream: true });
    }
    return null;
  } catch {
    return null;
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!complete && !signal.aborted) cancelStream(reader);
    reader.releaseLock();
  }
}

// Race separately from fetch/read so the public deadline holds even if the
// injected transport does not settle on abort. Always consume late rejections.
function waitFor(operation, signal, fallback) {
  if (!signal) return operation;
  return new Promise(resolve => {
    let finished = false;
    const abort = () => finish(fallback);
    function finish(value) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', abort);
      resolve(value);
    }
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    operation.then(finish, abort);
  });
}

function isBraveResponse(response, request) {
  if (!response?.ok || response.redirected) return false;
  if (!response.url) return true;
  try {
    const url = new URL(response.url);
    return url.origin === request.origin && url.pathname === request.pathname && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Create once per service. The only network operation is a GET to Brave. */
function createDanmakuWebSearch({ apiKey = process.env.TRACKER_DANMAKU_SEARCH_KEY, fetch = globalThis.fetch, now = Date.now, timeoutMs } = {}) {
  const key = typeof apiKey === 'string' && apiKey.length <= 256 ? apiKey.trim() : '';
  const enabled = /^[\x21-\x7e]+$/.test(key) && typeof fetch === 'function' && typeof now === 'function';
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.max(1, Math.min(MAX_TIMEOUT_MS, Math.floor(timeoutMs))) : DEFAULT_TIMEOUT_MS;
  // Maps have at most four normalized language keys. No question, context, or
  // user identifier is stored. Empty responses and failures never enter cache.
  const cache = new Map();
  const inFlight = new Map();

  async function requestFacts(lang, signal) {
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      q: QUERY, country: 'ALL', search_lang: lang, count: String(MAX_CANDIDATES), result_filter: 'web',
      safesearch: 'strict', spellcheck: 'false', text_decorations: 'false',
    });
    if (signal.aborted) return null;
    const response = await fetch(url.href, {
      method: 'GET', headers: { Accept: 'application/json', 'X-Subscription-Token': key }, redirect: 'error', signal,
    });
    if (signal.aborted || !isBraveResponse(response, url)) {
      cancelStream(response?.body);
      return null;
    }
    const data = await readJSON(response, signal);
    if (!data || signal.aborted) return null;
    const observed = now();
    if (!Number.isFinite(observed) || Math.abs(observed) > 8_640_000_000_000_000) return null;
    // asOf is when the snippet was retrieved, not a verified publication date.
    return { observed, facts: extractFacts(data, observed, key) };
  }

  function startLookup(lang) {
    const controller = new AbortController();
    const entry = { controller, users: 0 };
    const timer = setTimeout(() => controller.abort(), timeout);
    const transport = Promise.resolve().then(() => requestFacts(lang, controller.signal)).finally(() => {
      // A wedged transport may outlive the public deadline. Keep its slot until
      // it actually settles so retries cannot create unlimited pending I/O.
      if (inFlight.get(lang) === entry) inFlight.delete(lang);
    });
    entry.promise = waitFor(transport, controller.signal, null).then(result => {
      if (!result || controller.signal.aborted) return [];
      if (result.facts.length) cache.set(lang, result);
      return result.facts;
    }).finally(() => clearTimeout(timer));
    inFlight.set(lang, entry);
    return entry;
  }

  async function search(input = {}) {
    try {
      const { question, locale, signal, onLookup } = input ?? {};
      if (!enabled || (signal != null && (signal.aborted || typeof signal.addEventListener !== 'function' ||
        typeof signal.removeEventListener !== 'function')) || !relevantQuestion(question)) return [];
      const notify = () => {
        try { if (typeof onLookup === 'function') onLookup(); }
        catch { /* Reporting activity is optional; do not interrupt the lookup. */ }
      };
      const lang = searchLanguage(locale);
      const cached = cache.get(lang);
      if (cached) {
        const age = now() - cached.observed;
        if (age >= 0 && age < POSITIVE_TTL_MS) {
          notify();
          return cached.facts.map(fact => ({ ...fact }));
        }
        cache.delete(lang);
      }
      let entry = inFlight.get(lang);
      if (!entry) {
        if (inFlight.size >= MAX_IN_FLIGHT) return []; // No unbounded queue.
        entry = startLookup(lang);
      }
      if (entry.controller.signal.aborted) return [];
      notify();
      entry.users++;
      try {
        const facts = await waitFor(entry.promise, signal, []);
        return signal?.aborted ? [] : facts.map(fact => ({ ...fact }));
      } finally {
        entry.users--;
        // A single cancelled caller must not interrupt other subscribers.
        if (!entry.users && inFlight.get(lang) === entry) entry.controller.abort();
      }
    } catch {
      return []; // Never pass through provider errors, request text, or credentials.
    }
  }

  return { search };
}

module.exports = { createDanmakuWebSearch, normalizeSearchSource };
