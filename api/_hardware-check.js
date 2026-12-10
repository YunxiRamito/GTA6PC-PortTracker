'use strict';

const { randomUUID } = require('node:crypto');
const { closeSync, constants, fstatSync, openSync, readSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const HARDWARE_SOURCE = 'https://gta6recomp.com/can-i-run';
const HARDWARE_PATH = '/api/hardware-check';
const HARDWARE_REFRESH_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_MODELS = 512;
const MAX_PROFILES = 64;
const MAX_SCORE = 10_000;
const MAX_GB = 4096;
const ID = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const DECIMAL = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const SCRIPT_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript']);
const ROCKET_LOADER_PATH = /^\/cdn-cgi\/scripts\/[a-fA-F\d]{8}\/cloudflare-static\/rocket-loader\.min\.js$/;
const ROCKET_LOADER_SETTINGS = /^([a-f\d]{24})-\|/i;

function invalid(reason) {
  throw new Error(`Invalid hardware data: ${reason}`);
}

const field = (record, key) => Object.getOwnPropertyDescriptor(record, key)?.value;

function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('expected an object');
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid('expected a plain object');
}

function label(value) {
  if (typeof value !== 'string' || value.length > 256) invalid('invalid label');
  const text = value.replace(/[\t\n\f\r \u00a0]+/g, ' ').trim();
  if (!text || text.length > 160 || /[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text)) {
    invalid('invalid label');
  }
  return text;
}

function id(value) {
  if (typeof value !== 'string' || value.length > 48 || !ID.test(value) || value === 'constructor' || value === 'prototype') {
    invalid('invalid ID');
  }
  return value;
}

function number(value, max = MAX_SCORE) {
  if (!Number.isFinite(value) || value < 0 || value > max) invalid('number out of range');
  return value === 0 ? 0 : value;
}

function decimal(text, max = MAX_SCORE) {
  if (typeof text !== 'string' || text.length > 20 || !DECIMAL.test(text)) invalid('expected a decimal number');
  return number(Number(text), max);
}

function timestamp(value) {
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!parts) invalid('expected a UTC ISO timestamp');
  const canonical = `${parts[1]}.${(parts[2] || '').padEnd(3, '0')}Z`;
  const time = Date.parse(canonical);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== canonical) invalid('invalid timestamp');
  return canonical;
}

function rows(list, max, parse, key) {
  if (!Array.isArray(list) || list.length < 1 || list.length > max) invalid('missing or oversized table');
  const seen = new Set();
  return Array.from({ length: list.length }, (_, i) => {
    const item = field(list, i);
    record(item);
    const row = parse(item);
    const identity = key(row);
    if (seen.has(identity)) invalid('duplicate entry');
    seen.add(identity);
    return row;
  });
}

function validateHardwareSnapshot(raw) {
  record(raw);
  if (field(raw, 'source') !== HARDWARE_SOURCE) invalid('unexpected source');
  const model = row => ({ name: label(field(row, 'name')), score: number(field(row, 'score')) });
  const modelKey = row => row.name.toLowerCase();
  return {
    source: HARDWARE_SOURCE,
    syncedAt: timestamp(field(raw, 'syncedAt')),
    gpus: rows(field(raw, 'gpus'), MAX_MODELS, row => ({ ...model(row), vramGb: number(field(row, 'vramGb'), MAX_GB) }), modelKey),
    cpus: rows(field(raw, 'cpus'), MAX_MODELS, model, modelKey),
    targets: rows(field(raw, 'targets'), MAX_PROFILES, row => ({
      id: id(field(row, 'id')), label: label(field(row, 'label')),
      gpuScore: number(field(row, 'gpuScore')), cpuScore: number(field(row, 'cpuScore')),
      ramGb: number(field(row, 'ramGb'), MAX_GB), vramGb: number(field(row, 'vramGb'), MAX_GB),
    }), row => row.id),
    storage: rows(field(raw, 'storage'), MAX_PROFILES, row => ({
      id: id(field(row, 'id')), label: label(field(row, 'label')), score: number(field(row, 'score')),
    }), row => row.id),
  };
}

const ENTITIES = new Map(Object.entries({
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", nbsp: '\u00a0',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', middot: '\u00b7', times: '\u00d7',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
}));

function entities(text) {
  return text.replace(/&(#(?:[^\s&;]*)|[a-z][a-z\d]*);/gi, (_, name) => {
    if (name[0] !== '#') {
      const value = ENTITIES.get(name);
      if (value === undefined) invalid('unsupported HTML entity');
      return value;
    }
    const hex = /^#x([\da-f]+)$/i.exec(name);
    const digits = hex || /^#(\d+)$/.exec(name);
    const code = digits && Number.parseInt(digits[1], hex ? 16 : 10);
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) invalid('invalid HTML character reference');
    return String.fromCodePoint(code);
  });
}

const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']);
const INERT = new Set(['template', 'svg', 'math']);

// Tokenize only the relevant HTML fragments and skip inert or raw-text regions.
function* htmlTokens(html) {
  const markup = /<(?=!--|[!?]|\/?[a-z])/gi;
  const tag = /<(\/?)([a-z][\w:-]*)(?=[\t\n\f\r />])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/iy;
  const inert = [];
  let offset = 0;
  for (let match; (match = markup.exec(html)); markup.lastIndex = offset) {
    const at = match.index;
    if (!inert.length && at > offset) yield { text: html.slice(offset, at) };
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      if (end < 0 || /^(?:>|->)|--!>/.test(html.slice(at + 4, end))) invalid('malformed HTML comment');
      offset = end + 3;
      continue;
    }
    if (html[at + 1] === '!' || html[at + 1] === '?') {
      if (!/^<!doctype\s+html\s*>/i.test(html.slice(at, at + 32))) invalid('unsupported HTML declaration');
      offset = html.indexOf('>', at) + 1;
      continue;
    }
    tag.lastIndex = at;
    const element = tag.exec(html);
    if (!element) invalid('malformed HTML tag');
    offset = tag.lastIndex;
    const [, slash, rawName, attrs] = element;
    const name = rawName.toLowerCase();
    const close = Boolean(slash);
    const selfClosing = attrs.trimEnd().endsWith('/');
    const token = { name, close, selfClosing, attrs };
    if (name === 'plaintext') invalid('unsupported HTML element');
    if (!close && RAW_TEXT.has(name)) {
      const endTag = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
      endTag.lastIndex = offset;
      const end = endTag.exec(html);
      if (!end) invalid('unclosed raw-text element');
      tag.lastIndex = end.index;
      const endElement = tag.exec(html);
      if (!endElement || endElement[3].trim()) invalid('malformed raw-text closure');
      if (name === 'script' && !inert.length) token.script = html.slice(offset, end.index);
      offset = tag.lastIndex;
    }
    if (!inert.length) yield token;
    if (INERT.has(name)) {
      if (close && inert.pop() !== name) invalid('unbalanced inert HTML');
      if (!close && (name === 'template' || !selfClosing)) inert.push(name);
    }
  }
  if (inert.length) invalid('unclosed inert HTML');
  if (offset < html.length) yield { text: html.slice(offset) };
}

function attributes(token) {
  const trimmed = token.attrs.trimEnd();
  const attrs = token.selfClosing ? trimmed.slice(0, -1).trimEnd() : trimmed;
  const attr = /[\t\n\f\r ]+([^\s"'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/y;
  const result = new Map();
  while (attr.lastIndex < attrs.length) {
    const match = attr.exec(attrs);
    if (!match) invalid('malformed HTML attribute');
    const [, rawName, double, single, bare] = match;
    const name = rawName.toLowerCase();
    if (result.has(name)) invalid('duplicate HTML attribute');
    result.set(name, double ?? single ?? bare ?? '');
  }
  return result;
}

function optionRows(tokens, limit) {
  const options = [];
  let current;
  let inGroup = false;
  for (let token; (token = tokens.next().value);) {
    if (token.text !== undefined) {
      if (current) current.text += token.text;
      else if (token.text.trim()) invalid('unexpected text in select');
    } else if (token.name === 'option') {
      if (token.close) {
        if (!current) invalid('unexpected option close');
        current = undefined;
      } else {
        const value = attributes(token).get('value');
        if (token.selfClosing || value === undefined || options.length >= limit) invalid('invalid option');
        current = { value: entities(value), text: '' };
        options.push(current);
      }
    } else if (token.name === 'optgroup') {
      if (token.selfClosing || (token.close && !inGroup)) invalid('invalid option group');
      inGroup = !token.close;
      current = undefined;
    } else if (token.name === 'select' && token.close) {
      return options;
    } else {
      invalid('unexpected markup in select');
    }
  }
  invalid('unclosed select');
}

function buttonLabel(tokens) {
  let text;
  let inLabel = false;
  for (let token; (token = tokens.next().value);) {
    if (token.name === 'button') {
      if (!token.close || inLabel) invalid('unbalanced target button');
      return text;
    }
    if (token.name === 'strong') {
      if (token.selfClosing || (token.close ? !inLabel : text !== undefined)) invalid('ambiguous target label');
      inLabel = !token.close;
      if (inLabel) text = '';
    } else if (inLabel) {
      if (token.text === undefined) invalid('unexpected markup in target label');
      text += token.text;
    }
  }
  invalid('unclosed target button');
}

// This lexer skips unrelated JS literals. Table declarations themselves accept only
// object delimiters, literal keys and decimal numbers, never JS expressions.
function scriptTokens(script) {
  const atom = /\s+|(?:\/\/|<!--|-->)[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\r\n\u2028\u2029])*"|'(?:\\[\s\S]|[^'\\\r\n\u2028\u2029])*'|[a-z_$][\w$]*|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|./isy;
  const regex = /\/(?:\\[^\r\n\u2028\u2029]|\[(?:\\[^\r\n\u2028\u2029]|[^\]\\\r\n\u2028\u2029])*\]|[^/\\[\r\n\u2028\u2029])+\/[a-z]*/iy;
  let previous = '';

  function skipTemplate(depth) {
    if (depth > 16) invalid('script nesting limit');
    while (atom.lastIndex < script.length) {
      const char = script[atom.lastIndex++];
      if (char === '`') return;
      if (char === '\\') atom.lastIndex++;
      if (char === '$' && script[atom.lastIndex] === '{') {
        atom.lastIndex++;
        previous = '{';
        let braces = 1;
        while (braces) {
          const value = next(depth);
          if (value === undefined) invalid('unclosed template substitution');
          if (value === '{') braces++;
          if (value === '}') braces--;
        }
      }
    }
    invalid('unclosed script template');
  }

  function next(depth = 0) {
    while (atom.lastIndex < script.length) {
      const start = atom.lastIndex;
      const [value] = atom.exec(script);
      if (/^(?:\s|\/\/|\/\*|<!--|-->)/.test(value)) continue;
      if (value === "'" || value === '"' || (value === '/' && script[start + 1] === '*')) invalid('unclosed script literal');
      if (value === '`') skipTemplate(depth + 1);
      if (value === '/' && (!previous || /^(?:[({[)},;=!?+*%&|~^<>:\/-]|return|throw|case|yield|await|else|do)$/.test(previous))) {
        regex.lastIndex = start;
        if (regex.exec(script)) {
          atom.lastIndex = regex.lastIndex;
          return (previous = '/regex/');
        }
      }
      return (previous = value);
    }
  }
  return next;
}

function readObject(next, limit, parseValue) {
  if (next() !== '{') invalid('expected a data object');
  const result = new Map();
  for (let key; (key = next()) !== '}';) {
    if (key?.startsWith('"') || key?.startsWith("'")) key = key.slice(1, -1);
    id(key);
    if (result.has(key) || result.size >= limit || next() !== ':') invalid('invalid data object key');
    result.set(key, parseValue());
    const delimiter = next();
    if (delimiter === '}') break;
    if (delimiter !== ',') invalid('invalid data object separator');
  }
  if (!result.size) invalid('empty data object');
  return result;
}

function collectTables(tables, script) {
  if (!/\b(?:REQ|STO)\b/.test(script)) return;
  const next = scriptTokens(script);
  let previous;
  for (let token; (token = next()) !== undefined; previous = token) {
    if (previous !== 'var' || (token !== 'REQ' && token !== 'STO')) continue;
    if (tables.has(token) || next() !== '=') invalid('ambiguous table declaration');
    const parseNumber = () => decimal(next());
    const parseTarget = () => {
      const row = readObject(next, 4, parseNumber);
      if (!['g', 'c', 'r', 'v'].every(key => row.has(key))) invalid('invalid target fields');
      return { gpuScore: row.get('g'), cpuScore: row.get('c'), ramGb: row.get('r'), vramGb: row.get('v') };
    };
    const table = readObject(next, MAX_PROFILES, token === 'REQ' ? parseTarget : parseNumber);
    if (next() !== ';') invalid('expected the end of a table declaration');
    tables.set(token, table);
  }
}

function rocketScriptType(scripts) {
  let wrappedType = null;
  for (const { attrs, type } of scripts) {
    const source = attrs.get('src');
    if (source === undefined || !ROCKET_LOADER_PATH.test(source)) continue;
    const hash = ROCKET_LOADER_SETTINGS.exec(attrs.get('data-cf-settings') || '')?.[1];
    // The marker identifies a page-local variant. The external script is never fetched.
    if (!hash || !SCRIPT_TYPES.has(type) || wrappedType !== null) return null;
    wrappedType = `${hash.toLowerCase()}-text/javascript`;
  }
  return wrappedType;
}

function extractSnapshot(html, now) {
  const tokens = htmlTokens(html);
  const selects = new Map();
  const tables = new Map();
  const buttons = [];
  const scripts = [];
  for (const token of tokens) {
    if (token.close) continue;
    if (token.name === 'select') {
      const name = entities(attributes(token).get('id') || '');
      if (name !== 'gpu' && name !== 'cpu' && name !== 'storage') continue;
      if (selects.has(name) || token.selfClosing) invalid('ambiguous hardware select');
      selects.set(name, optionRows(tokens, name === 'storage' ? MAX_PROFILES : MAX_MODELS));
    } else if (token.name === 'button') {
      const attrs = attributes(token);
      const marked = /(?:^|\s)tg(?:\s|$)/.test(entities(attrs.get('class') || ''));
      if (!marked && !attrs.has('data-v')) continue;
      if (token.selfClosing) invalid('invalid target button');
      buttons.push({ key: entities(attrs.get('data-v') || ''), text: buttonLabel(tokens), marked });
    } else if (token.script !== undefined) {
      if (token.selfClosing) invalid('invalid script tag');
      const attrs = attributes(token);
      const type = entities(attrs.get('type') || '').trim().toLowerCase();
      scripts.push({ attrs, type, sourceText: token.script });
    }
  }

  const wrappedType = rocketScriptType(scripts);
  for (const { attrs, type, sourceText } of scripts) {
    if (!attrs.has('src') && (SCRIPT_TYPES.has(type) || type === wrappedType)) collectTables(tables, sourceText);
  }

  const req = tables.get('REQ');
  const sto = tables.get('STO');
  if (!req || !sto || selects.size !== 3) invalid('missing hardware configuration');
  const targets = buttons.filter(({ key, marked }) => marked || req.has(key)).map(({ key, text }) => {
    if (!req.has(key) || text === undefined) invalid('target label does not match a threshold');
    return { id: key, label: entities(text), ...req.get(key) };
  });
  const storage = selects.get('storage').map(({ value, text }) => {
    if (!sto.has(value)) invalid('storage option does not match a score');
    return { id: value, label: entities(text), score: sto.get(value) };
  });
  if (targets.length !== req.size || storage.length !== sto.size) invalid('incomplete target or storage table');

  function models(name, gpu) {
    return selects.get(name).map(({ value, text }) => {
      const parts = value.split('|');
      if (parts.length !== (gpu ? 3 : 2)) invalid('invalid hardware option value');
      decimal(parts.at(-1).trim()); // Validate the unused wattage without persisting it.
      const model = { name: entities(text), score: decimal(parts[0].trim()) };
      if (gpu) model.vramGb = decimal(parts[1].trim(), MAX_GB);
      return model;
    });
  }

  return validateHardwareSnapshot({
    source: HARDWARE_SOURCE, syncedAt: new Date(now()).toISOString(),
    gpus: models('gpu', true), cpus: models('cpu', false), targets, storage,
  });
}

async function readHtml(response, signal) {
  let reader;
  let complete = false;
  const body = response?.body;
  const cancel = () => {
    try { void (reader || body)?.cancel().catch(() => {}); } catch { /* Best effort. */ }
  };
  try {
    signal.throwIfAborted();
    if (!response?.ok || response.status !== 200) throw new Error(`Hardware upstream HTTP ${response?.status ?? 'error'}`);
    if (response.redirected || (response.url && response.url !== HARDWARE_SOURCE)) invalid('unexpected upstream URL');
    const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (type !== 'text/html') invalid('expected an HTML response');
    const length = response.headers.get('content-length');
    if (length != null && (!/^\d+$/.test(length) || Number(length) > MAX_HTML_BYTES)) invalid('upstream body size');
    reader = body?.getReader();
    if (!reader) invalid('missing upstream body stream');
    signal.addEventListener('abort', cancel, { once: true });
    const bytes = Buffer.allocUnsafe(MAX_HTML_BYTES);
    let size = 0;
    while (true) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      const chunk = part.value;
      if (!(chunk instanceof Uint8Array) || !chunk.length || size + chunk.length > bytes.length) invalid('upstream body size');
      bytes.set(chunk, size);
      size += chunk.length;
    }
    complete = true;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader?.releaseLock();
  }
}

async function fetchHardwareSnapshot({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Hardware upstream request timed out');
      controller.abort(error);
      reject(error);
    }, REQUEST_TIMEOUT_MS);
    timer.unref();
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetchImpl(HARDWARE_SOURCE, {
        method: 'GET', redirect: 'error', credentials: 'omit', headers: { Accept: 'text/html' }, signal,
      });
      return extractSnapshot(await readHtml(response, signal), now);
    })()]);
  } finally {
    clearTimeout(timer);
  }
}

function readSnapshot(file) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_FILE_BYTES) invalid('cache file size');
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (n === 0) break;
      size += n;
    }
    if (size !== stat.size) invalid('cache file changed during read');
    return validateHardwareSnapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))));
  } finally {
    closeSync(fd);
  }
}

async function writeSnapshot(file, snapshot) {
  const payload = `${JSON.stringify(snapshot)}\n`;
  if (Buffer.byteLength(payload) > MAX_FILE_BYTES) invalid('cache file size');
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(payload);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

function freezeSnapshot(snapshot) {
  for (const list of [snapshot.gpus, snapshot.cpus, snapshot.targets, snapshot.storage]) {
    list.forEach(Object.freeze);
    Object.freeze(list);
  }
  return Object.freeze(snapshot);
}

function createHardwareCache({
  filePath, load, now = Date.now, refreshMs = HARDWARE_REFRESH_MS, respectCachedInterval = false, onError = () => {},
}) {
  if (typeof filePath !== 'string' || !filePath || typeof load !== 'function' ||
      typeof now !== 'function' || typeof onError !== 'function' || typeof respectCachedInterval !== 'boolean') {
    throw new TypeError('Invalid hardware cache options');
  }
  if (!Number.isSafeInteger(refreshMs) || refreshMs < 1 || refreshMs > MAX_TIMER_MS) throw new RangeError('Invalid hardware refresh interval');

  function report(error) {
    try { void Promise.resolve(onError(error)).catch(() => {}); } catch { /* Logging cannot break reads or refreshes. */ }
  }

  const file = path.resolve(filePath);
  let snapshot = null;
  try {
    snapshot = freezeSnapshot(readSnapshot(file));
  } catch (error) {
    if (error.code !== 'ENOENT') report(error);
  }

  let pending;
  let running = false;
  let timer;
  let nextAttempt = -Infinity;
  let monotonicDeadline = -Infinity;

  function clock() {
    try {
      const time = now();
      if (Number.isSafeInteger(time) && Math.abs(time) <= 8.64e15) return time;
    } catch { /* Fall back to the system clock. */ }
    return Date.now();
  }

  function defer(time, delay) {
    nextAttempt = time + delay;
    monotonicDeadline = performance.now() + delay;
  }

  if (respectCachedInterval && snapshot) {
    const time = clock();
    const age = time - Date.parse(snapshot.syncedAt);
    // Only a recent, non-future snapshot from disk contributes to startup cooldown.
    if (age >= 0 && age < refreshMs) defer(time, refreshMs - age);
  }

  function refresh() {
    if (pending) return pending;
    const time = clock();
    // Bound real-time polling even if the wall clock stops or goes backwards.
    const monotonicElapsed = (running || now === Date.now) && performance.now() >= monotonicDeadline;
    if (time < nextAttempt && !monotonicElapsed) return Promise.resolve(snapshot);
    defer(time, refreshMs);
    pending = Promise.resolve().then(async () => {
      const next = validateHardwareSnapshot(await load());
      // An unchanged primary version is common when the mirror polls more frequently.
      if (!snapshot || next.syncedAt > snapshot.syncedAt) {
        await writeSnapshot(file, next);
        snapshot = freezeSnapshot(next);
      }
    }).catch(report).then(() => snapshot).finally(() => { pending = undefined; });
    return pending;
  }

  function schedule() {
    if (!running || timer) return;
    const remaining = Math.min(nextAttempt - clock(), monotonicDeadline - performance.now());
    const delay = Math.max(1, Math.ceil(remaining));
    timer = setTimeout(() => {
      timer = undefined;
      void refresh().then(schedule);
    }, delay);
    timer.unref();
  }

  function start() {
    if (running) return pending;
    running = true;
    const attempt = refresh();
    void attempt.then(schedule);
    return attempt;
  }

  function stop() {
    running = false;
    clearTimeout(timer);
    timer = undefined;
    return pending;
  }

  return { read: () => snapshot, refresh, start, stop };
}

module.exports = { HARDWARE_SOURCE, HARDWARE_PATH, HARDWARE_REFRESH_MS, fetchHardwareSnapshot, validateHardwareSnapshot, createHardwareCache };
