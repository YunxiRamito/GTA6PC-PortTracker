'use strict';

const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const RETENTION_MS = 7 * 86_400_000;
const MAX_CHANNEL_ROWS = 1000;
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
const MAX_EPOCH_MS = 8_640_000_000_000_000;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const CHANNELS = new Set(['reply', 'inspection']);
const ACTIONS = new Set(['mute', 'remove']);
const STATUSES = new Set(['published', 'allowed', 'review', 'rejected', 'failed', 'cancelled', 'suppressed', 'tested']);
const TRIGGERS = new Set([
  'mention', 'mention_input', 'input_check', 'input_review', 'cadence', 'batch', 'priority',
  'link', 'long_digits', 'variant', 'report', 'manual', 'test',
]);
const CODES = new Set([
  'aborted', 'budget_exhausted', 'channel_disabled', 'duplicate', 'gateway_unhealthy', 'http_error',
  'inspection_tools_enabled', 'input_review', 'insufficient_balance', 'invalid_config', 'invalid_input', 'invalid_response',
  'invalid_result', 'link_rules_unavailable', 'model_unavailable', 'no_output', 'not_accepted', 'not_configured', 'not_ready',
  'out_of_scope', 'provider_unsupported', 'publish_failed', 'publish_rejected', 'queue_full', 'rate_limited',
  'response_too_large', 'review_timeout', 'rpc_failed', 'ticket_expired', 'timeout', 'transport_error',
  'turn_failed', 'unauthorized', 'unavailable', 'unsafe_link', 'upstream_rejected', 'wait_before_retry', 'word_filter',
  'settings_changed', 'test_result_invalid', 'removed', 'muted',
]);
const LOCALES = new Set(['zh-CN', 'zh-Hant', 'en', 'ja']);
const TIMINGS = ['queueMs', 'firstOutputMs', 'totalMs'];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

const safeId = value => typeof value === 'string' && value.length === 36 && UUID.test(value)
  ? value.toLowerCase() : null;
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_EPOCH_MS;
const recent = (row, now) => row.at > now - RETENTION_MS && row.at <= now;
const unavailable = () => Object.assign(new Error('Harness run storage unavailable'), { code: 'harness_runs_unavailable' });
const encode = rows => `${JSON.stringify(rows)}\n`;

// Read only own data properties. Never spread a caller- or disk-supplied object into the ledger.
function field(input, key) {
  return input && typeof input === 'object' ? Object.getOwnPropertyDescriptor(input, key)?.value : undefined;
}

function projectRow(input) {
  const id = safeId(field(input, 'id'));
  const channel = field(input, 'channel');
  const status = field(input, 'status');
  const at = field(input, 'at');
  if (!id || !CHANNELS.has(channel) || !STATUSES.has(status) || !validTime(at)) return null;

  const row = { id, channel, status, at };
  for (const [key, allowed] of [['trigger', TRIGGERS], ['code', CODES], ['locale', LOCALES]]) {
    const value = field(input, key);
    if (allowed.has(value)) row[key] = value;
  }
  // A penalty is retained only when the moderation path has confirmed an applied
  // action. Model verdicts and legacy code strings alone are not proof of enforcement.
  const action = field(input, 'action');
  if (channel === 'inspection' && status === 'rejected' && ACTIONS.has(action) &&
      ((action === 'mute' && row.code === 'muted') || (action === 'remove' && row.code === 'removed'))) {
    if (action === 'remove') row.action = 'remove';
    else {
      const muteMinutes = field(input, 'muteMinutes');
      if (Number.isInteger(muteMinutes) && muteMinutes >= 1 && muteMinutes <= 1440) {
        row.action = 'mute';
        row.muteMinutes = muteMinutes;
      }
    }
  }
  for (const key of TIMINGS) {
    const value = field(input, key);
    if (Number.isFinite(value) && value >= 0 && value <= RETENTION_MS) row[key] = Math.round(value) || 0;
  }
  const requestId = safeId(field(input, 'requestId'));
  if (requestId) row.requestId = requestId;
  const messageId = safeId(field(input, 'messageId'));
  if (messageId) row.messageId = messageId;
  const replyId = channel === 'reply' && status === 'published' ? safeId(field(input, 'replyId')) : null;
  if (replyId) row.replyId = replyId;
  return row;
}

function compare(a, b) {
  if (a.at !== b.at) return b.at - a.at;
  if (a.channel !== b.channel) return a.channel < b.channel ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function cap(rows) {
  const counts = { reply: 0, inspection: 0 };
  return rows.filter(row => counts[row.channel]++ < MAX_CHANNEL_ROWS);
}

const cursorFor = ({ at, channel, id }) => Buffer.from(`${at}:${channel}:${id}`).toString('base64url');

function parseCursor(input) {
  if (typeof input !== 'string' || input.length < 1 || input.length > 86 || !/^[A-Za-z0-9_-]+$/u.test(input)) return null;
  const bytes = Buffer.from(input, 'base64url');
  if (bytes.toString('base64url') !== input) return null;
  const fields = /^(0|[1-9][0-9]{0,15}):(reply|inspection):([0-9a-f-]{36})$/u.exec(bytes.toString('utf8'));
  if (!fields) return null;
  const [, stamp, channel, id] = fields;
  const at = Number(stamp);
  return validTime(at) && safeId(id) ? { at, channel, id } : null;
}

function pageLimit(input) {
  const value = typeof input === 'string' && /^[0-9]{1,16}$/u.test(input) ? Number(input) : input;
  return Number.isSafeInteger(value) && value > 0 ? Math.min(MAX_LIMIT, value) : DEFAULT_LIMIT;
}

const noFilter = value => value === undefined || value === null || value === '';

function metrics(rows, channel) {
  const selected = rows.filter(row => row.channel === channel);
  const byStatus = Object.fromEntries(Array.from(STATUSES, status => [status, 0]));
  const byTrigger = {};
  for (const row of selected) {
    byStatus[row.status]++;
    if (row.trigger) byTrigger[row.trigger] = (byTrigger[row.trigger] ?? 0) + 1;
  }
  const result = { total: selected.length, byStatus, byTrigger };
  for (const key of TIMINGS) {
    const sorted = selected.map(row => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
    const percentile = fraction => sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;
    result[key] = { count: sorted.length, p50: percentile(0.50), p95: percentile(0.95) };
  }
  return result;
}

async function removeTemp(file) {
  await fs.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

async function readSnapshot(file) {
  const entry = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > MAX_SNAPSHOT_BYTES) throw unavailable();
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await fs.open(file, flags);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) throw unavailable();
    // Read at most the checked size plus one byte, even if the file grows during the read.
    const bytes = Buffer.alloc(stat.size + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await handle.read(bytes, total, bytes.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== stat.size) throw unavailable();
    return bytes.toString('utf8', 0, total);
  } finally { await handle.close(); }
}

// Single writer per runtime directory. No shared state with the moderation journal or budget scheduler.
// Timings are integer milliseconds: receipt to worker start, first actual output, and completion respectively.
function createDanmakuHarnessRuns({ runtimeDir, now = Date.now } = {}) {
  if (typeof runtimeDir !== 'string' || !runtimeDir.trim() || typeof now !== 'function') {
    throw new TypeError('Harness runs require a runtime directory and clock');
  }
  const directory = path.resolve(runtimeDir);
  const file = path.join(directory, 'danmaku-harness-runs.json');
  const temp = `${file}.tmp`;
  let cache;
  let pending = Promise.resolve();
  let lastNow = 0;

  async function load(time) {
    // A crash before rename leaves only this scratch file; the committed snapshot wins.
    await removeTemp(temp);
    const text = await readSnapshot(file);
    if (text === null) return { rows: [], dirty: false };
    const input = JSON.parse(text);
    if (!Array.isArray(input)) throw unavailable();
    const latest = new Map();
    for (const entry of input) {
      const row = projectRow(entry);
      if (!row || !recent(row, time)) continue;
      const key = `${row.channel}:${row.id}`;
      const previous = latest.get(key);
      if (!previous || previous.at <= row.at) latest.set(key, row);
    }
    const rows = cap([...latest.values()].sort(compare));
    return { rows, dirty: text !== encode(rows) };
  }

  async function write(rows) {
    const text = encode(rows);
    if (Buffer.byteLength(text) > MAX_SNAPSHOT_BYTES) throw unavailable();
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(text, 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
      await fs.rename(temp, file);
      if (process.platform !== 'win32') {
        const parent = await fs.open(directory, 'r');
        try { await parent.sync(); } finally { await parent.close(); }
      }
    } catch (error) {
      await removeTemp(temp).catch(() => {});
      throw error;
    }
  }

  function run(operation) {
    const task = pending.then(async () => {
      const measuredTime = now();
      if (!validTime(measuredTime)) throw unavailable();
      const time = lastNow = Math.max(lastNow, measuredTime);
      const previous = cache ??= await load(time);
      const recentRows = previous.rows.filter(row => recent(row, time));
      const { rows = recentRows, value } = operation(recentRows, time);
      if (previous.dirty || recentRows.length !== previous.rows.length || rows !== recentRows) await write(rows);
      cache = { rows, dirty: false };
      return value;
    }).catch(() => {
      cache = undefined;
      // Parse and filesystem errors can contain untrusted file contents or paths.
      throw unavailable();
    });
    pending = task.catch(() => {});
    return task;
  }

  async function record(input) {
    const row = projectRow(input);
    if (!row) return null;
    return run((rows, time) => {
      if (!recent(row, time)) return { value: null };
      const previous = rows.find(item => item.channel === row.channel && item.id === row.id);
      if (previous && previous.at > row.at) return { value: null };
      const next = cap([row, ...rows.filter(item => item !== previous)].sort(compare));
      return next.includes(row) ? { rows: next, value: { ...row } } : { value: null };
    });
  }

  async function list(filters) {
    const channel = field(filters, 'channel');
    const state = field(filters, 'state');
    if ((!noFilter(channel) && !CHANNELS.has(channel)) || (!noFilter(state) && !STATUSES.has(state))) {
      return { rows: [], nextCursor: null };
    }
    const limit = pageLimit(field(filters, 'limit'));
    const cursor = parseCursor(field(filters, 'before'));
    const locale = field(filters, 'locale');
    if (!noFilter(locale) && !LOCALES.has(locale)) return { rows: [], nextCursor: null };
    const before = cursor && (noFilter(channel) || cursor.channel === channel) ? cursor : null;
    return run(rows => {
      const matches = rows.filter(row => (noFilter(channel) || row.channel === channel)
        && (noFilter(state) || row.status === state) && (noFilter(locale) || row.locale === locale) && (!before || compare(row, before) > 0));
      const page = matches.slice(0, limit);
      return { value: { rows: page.map(row => ({ ...row })), nextCursor: matches.length > limit ? cursorFor(page.at(-1)) : null } };
    });
  }

  async function get(id, channel) {
    id = safeId(id);
    if (!id || !CHANNELS.has(channel)) return null;
    return run(rows => {
      const found = rows.find(row => row.id === id && row.channel === channel);
      return { value: found ? { ...found } : null };
    });
  }

  return {
    record, list, get,
    summary: () => run(rows => ({ value: { reply: metrics(rows, 'reply'), inspection: metrics(rows, 'inspection') } })),
    flush: () => run(() => ({})),
  };
}

module.exports = { createDanmakuHarnessRuns };
