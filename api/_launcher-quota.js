'use strict';

// Rolling-window download quota shared by every Launcher download request.
//
// Signed-in accounts may transfer 500 MiB in any rolling 60 minutes; guests get
// 50 MiB keyed by their client address. Bytes are reserved before a response
// starts and settled with what was actually written to the socket, so a cancelled
// transfer only costs the bytes it sent and concurrent requests cannot overshoot.
//
// State lives in `<runtimeDir>/launcher-downloads/quota.json` and is written with a
// staged rename; a crash can only lose the newest settlements, never the ledger.

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ACCOUNT_LIMIT_BYTES = 500 * 1024 * 1024;
const GUEST_LIMIT_BYTES = 50 * 1024 * 1024;
const WINDOW_MS = 60 * 60_000;
const MAX_KEYS = 100_000;
const MAX_ENTRIES_PER_KEY = 4_096;
const GUEST_PREFIX = 'guest:';

function createLauncherQuota({
  runtimeDir,
  now = Date.now,
  limitBytes = ACCOUNT_LIMIT_BYTES,
  guestLimitBytes = GUEST_LIMIT_BYTES,
  windowMs = WINDOW_MS,
} = {}) {
  if (!runtimeDir) throw new TypeError('Launcher quota needs a runtime directory');
  const file = path.join(runtimeDir, 'launcher-downloads', 'quota.json');
  const ledgers = new Map();
  let ready;
  let saving = Promise.resolve();
  let dirty = false;

  const isGuest = key => typeof key === 'string' && key.startsWith(GUEST_PREFIX);
  const limitFor = key => (isGuest(key) ? guestLimitBytes : limitBytes);

  async function load() {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    const payload = JSON.parse(text);
    if (!payload || payload.version !== 1 || !payload.accounts || typeof payload.accounts !== 'object') {
      throw new Error('Invalid launcher quota ledger');
    }
    for (const [key, entries] of Object.entries(payload.accounts)) {
      if (!Array.isArray(entries)) continue;
      const kept = entries.filter(entry => entry && Number.isSafeInteger(entry.at) && Number.isSafeInteger(entry.bytes) &&
        entry.bytes > 0 && entry.at > 0);
      if (kept.length) ledgers.set(key, { entries: kept, reserved: 0 });
    }
  }

  function ensure() {
    ready ??= load().catch(error => {
      ready = undefined;
      throw error;
    });
    return ready;
  }

  function prune(state, at) {
    const oldest = at - windowMs;
    while (state.entries.length && state.entries[0].at <= oldest) state.entries.shift();
    if (state.entries.length > MAX_ENTRIES_PER_KEY) state.entries.splice(0, state.entries.length - MAX_ENTRIES_PER_KEY);
  }

  function committed(state) {
    return state.entries.reduce((total, entry) => total + entry.bytes, 0);
  }

  function stateOf(key) {
    let state = ledgers.get(key);
    if (!state) {
      if (ledgers.size >= MAX_KEYS) ledgers.delete(ledgers.keys().next().value);
      state = { entries: [], reserved: 0 };
      ledgers.set(key, state);
    }
    prune(state, Number(now()));
    return state;
  }

  function snapshot(key) {
    const limit = limitFor(key);
    const state = ledgers.get(key);
    const base = { scope: isGuest(key) ? 'guest' : 'account', limitBytes: limit, windowSeconds: Math.round(windowMs / 1000) };
    if (!state) return { ...base, usedBytes: 0, reservedBytes: 0, remainingBytes: limit, resetAt: null };
    prune(state, Number(now()));
    const used = committed(state);
    const oldest = state.entries[0]?.at;
    return {
      ...base,
      usedBytes: used,
      reservedBytes: state.reserved,
      remainingBytes: Math.max(0, limit - used - state.reserved),
      resetAt: oldest === undefined ? null : new Date(oldest + windowMs).toISOString(),
    };
  }

  function persist() {
    dirty = true;
    saving = saving.then(async () => {
      if (!dirty) return undefined;
      dirty = false;
      const at = Number(now());
      const payload = { version: 1, accounts: {} };
      for (const [key, state] of ledgers) {
        prune(state, at);
        if (state.entries.length) payload.accounts[key] = state.entries.map(entry => ({ at: entry.at, bytes: entry.bytes }));
        else if (!state.reserved) ledgers.delete(key);
      }
      const text = `${JSON.stringify(payload)}\n`;
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      // Windows can hold the target briefly (indexer, virus scanner); a rename retry
      // keeps the staged-write guarantee without falling back to a partial file.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const staged = `${file}.${randomUUID()}.tmp`;
        try {
          await fs.writeFile(staged, text, { mode: 0o600 });
          await fs.rename(staged, file);
          return undefined;
        } catch (error) {
          await fs.unlink(staged).catch(() => {});
          if (attempt === 2 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
            dirty = true;
            console.error('Launcher quota write failed:', error.code || error.name);
            return undefined;
          }
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      return undefined;
    });
    return saving;
  }

  async function reserve(key, bytes) {
    if (typeof key !== 'string' || !key) throw new TypeError('reserve needs a quota key');
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError('reserve needs a positive byte count');
    await ensure();
    const state = stateOf(key);
    const status = snapshot(key);
    if (bytes > status.remainingBytes) return { ok: false, status };
    state.reserved += bytes;
    return { ok: true, reservation: { id: randomUUID(), key, bytes }, status: snapshot(key) };
  }

  // Settles with the bytes that really left the socket; the unused reservation is
  // returned immediately.
  async function settle(reservation, sentBytes) {
    if (!reservation || typeof reservation.key !== 'string') return;
    await ensure();
    const state = ledgers.get(reservation.key);
    if (!state) return;
    state.reserved = Math.max(0, state.reserved - reservation.bytes);
    const sent = Number.isSafeInteger(sentBytes) && sentBytes > 0 ? sentBytes : 0;
    if (sent > 0) state.entries.push({ at: Number(now()), bytes: Math.min(sent, reservation.bytes) });
    prune(state, Number(now()));
    await persist();
  }

  async function status(key) {
    await ensure();
    return snapshot(key);
  }

  return { reserve, settle, status, limitFor, windowMs,
    limits: { accountBytes: limitBytes, guestBytes: guestLimitBytes } };
}

module.exports = { createLauncherQuota, ACCOUNT_LIMIT_BYTES, GUEST_LIMIT_BYTES, WINDOW_MS, GUEST_PREFIX };
