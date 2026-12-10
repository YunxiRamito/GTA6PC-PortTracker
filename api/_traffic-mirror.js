'use strict';

const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const fs = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { TextDecoder } = require('node:util');

const MAX_BODY_BYTES = 1024;
const DATA_PREFIX = Buffer.from('data:');
const MAX_STREAM_CHUNK_BYTES = 64 * 1024;
const STREAM_IDLE_MS = 25_000;
const MIN_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 5_000;
const FETCH_OPTIONS = { method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store' };
const utf8 = new TextDecoder('utf-8', { fatal: true });
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const sum = (local, remote) => Math.min(local + remote, Number.MAX_SAFE_INTEGER);

function readTotal(file) {
  try {
    const { totalVisits } = JSON.parse(readFileSync(file, 'utf8'));
    if (isCount(totalVisits)) return totalVisits;
  } catch {
    // A missing or unreadable cache is not a startup failure.
  }
}

async function storeTotal(file, totalVisits) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, `${JSON.stringify({ totalVisits })}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

function parseSnapshot(bytes) {
  try {
    const { online, totalVisits, windowSeconds } = JSON.parse(utf8.decode(bytes));
    if (isCount(online) && isCount(totalVisits) && isCount(windowSeconds) && windowSeconds > 0) {
      return { online, totalVisits };
    }
  } catch {
    // A malformed snapshot does not invalidate the previous snapshot.
  }
}

function requestPeer(address, { signal, headers }) {
  const url = new URL(address);
  // Use Node HTTP directly so closing a peer stream can abort its socket on Node 18.
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.get(url, { signal, headers, agent: false }, body => {
      const status = body.statusCode;
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers: { get: name => body.headers[name] },
        body,
      });
    });
    request.once('error', reject);
  });
}

function discardBody(body) {
  if (!body) return;
  if (typeof body.destroy === 'function') body.destroy();
  else void body.cancel().catch(() => {});
}

function openBody(body, signal) {
  if (typeof body.getReader !== 'function') {
    const iterator = body[Symbol.asyncIterator]();
    return { read: () => iterator.next(), close: () => body.destroy() };
  }

  const reader = body.getReader();
  let cancelled = false;
  function cancel() {
    if (cancelled) return;
    cancelled = true;
    void reader.cancel().catch(() => {});
  }
  signal.addEventListener('abort', cancel, { once: true });
  return {
    read: () => reader.read(),
    close() {
      signal.removeEventListener('abort', cancel);
      cancel();
      reader.releaseLock();
    },
  };
}

async function fetchSnapshot(url, fetchImpl, signal, localOnly) {
  const response = await fetchImpl(url, { ...FETCH_OPTIONS, signal });
  if (signal.aborted || !response.ok || response.redirected || !response.body ||
      (localOnly && response.headers.get('x-traffic-scope') !== 'local') ||
      Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
    discardBody(response.body);
    return;
  }

  const reader = openBody(response.body, signal);
  const chunks = [];
  let size = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return parseSnapshot(Buffer.concat(chunks, size));
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) return;
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.close();
  }
}

async function readStream(url, fetchImpl, signal, onActivity, onSnapshot) {
  const response = await fetchImpl(url, {
    ...FETCH_OPTIONS, headers: { Accept: 'text/event-stream' }, signal,
  });
  const { body } = response;
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (signal.aborted || response.status !== 200 || response.redirected || !body ||
      mediaType !== 'text/event-stream' || response.headers.get('x-traffic-scope') !== 'local') {
    discardBody(body);
    return;
  }

  const reader = openBody(body, signal);
  const line = Buffer.alloc(MAX_BODY_BYTES + DATA_PREFIX.length + 1);
  let length = 0;
  let afterCR = false;
  let snapshot; // undefined before data, null for a malformed or multiline event
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted || value.byteLength > MAX_STREAM_CHUNK_BYTES) return;
      if (!value.byteLength) continue;
      onActivity();

      for (const byte of value) {
        if (afterCR && byte === 0x0a) {
          afterCR = false;
          continue;
        }
        afterCR = byte === 0x0d;
        if (!afterCR && byte !== 0x0a) {
          if (length === line.length) return;
          line[length++] = byte;
          continue;
        }

        if (length === 0) {
          if (snapshot) onSnapshot(snapshot);
          snapshot = undefined;
          if (signal.aborted) return;
        } else if (length >= DATA_PREFIX.length && line.subarray(0, DATA_PREFIX.length).equals(DATA_PREFIX)) {
          const offset = DATA_PREFIX.length;
          const data = line.subarray(line[offset] === 0x20 ? offset + 1 : offset, length);
          if (snapshot === undefined && data.length <= MAX_BODY_BYTES) {
            snapshot = parseSnapshot(data) ?? null;
          } else {
            snapshot = null;
          }
        }
        length = 0;
      }
    }
  } finally {
    reader.close();
  }
}

function createMirrorTraffic({
  url, filePath, now = Date.now, fetchImpl = requestPeer,
  pollIntervalMs = 15_000, timeoutMs = 3_000, freshnessMs = 45_000, realtime = false,
}) {
  const input = String(url);
  const upstream = new URL(input);
  // Check the raw spelling as well: URL normalizes dot segments and empty delimiters.
  if (!/^https?:\/\/[^/?#@\\\s]+\/api\/traffic$/i.test(input) || upstream.pathname !== '/api/traffic') {
    throw new TypeError('Expected an HTTP(S) /api/traffic URL without credentials, query, or fragment');
  }

  const file = path.resolve(filePath);
  const pollUrl = realtime ? `${upstream.href}?scope=local` : upstream.href;
  const streamUrl = `${upstream.href}/events?scope=local`;
  const listeners = new Set();
  let persistedTotal = readTotal(file);
  let totalVisits = persistedTotal ?? 0;
  let online = 0;
  let onlineUntil = -Infinity;
  let cacheWrite;
  let running = false;
  let pollTimer;
  let pending;
  let pollController;
  let streamController;
  let streamReady = false;
  let streamRevision = 0;
  let reconnectTimer;
  let reconnectDelay = MIN_RECONNECT_MS;

  function isFresh() {
    return now() < onlineUntil;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  function merge(localSnapshot) {
    return {
      ...localSnapshot,
      online: sum(localSnapshot.online, isFresh() ? online : 0),
      totalVisits: sum(localSnapshot.totalVisits, totalVisits),
    };
  }

  async function writeLatestTotal() {
    try {
      // After each write, save only the latest total if new snapshots arrived.
      while (totalVisits !== persistedTotal) {
        const saving = totalVisits;
        try {
          await storeTotal(file, saving);
          persistedTotal = saving;
        } catch {
          if (saving === totalVisits) break; // Retry on the next valid snapshot.
        }
      }
    } finally {
      cacheWrite = undefined;
    }
  }

  function acceptSnapshot(snapshot) {
    const receivedAt = now();
    const changed = receivedAt >= onlineUntil || online !== snapshot.online || totalVisits !== snapshot.totalVisits;
    onlineUntil = receivedAt + freshnessMs;
    online = snapshot.online;
    totalVisits = snapshot.totalVisits;
    const totalChangedOnDisk = totalVisits !== persistedTotal;
    if (!cacheWrite && totalChangedOnDisk) cacheWrite = writeLatestTotal();
    if (changed) {
      for (const listener of [...listeners]) {
        try {
          void Promise.resolve(listener()).catch(() => {});
        } catch {
          // Subscribers cannot interrupt peer collection.
        }
      }
    }
    return cacheWrite;
  }

  function refresh() {
    if (streamReady) return cacheWrite ?? Promise.resolve();
    if (pending && !pollController.signal.aborted) return pending;
    const revision = streamRevision;
    const controller = pollController = new AbortController();
    const { signal } = controller;
    const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    const deadline = setTimeout(() => controller.abort(), timeoutMs);

    pending = (async () => {
      let snapshot;
      try {
        snapshot = await Promise.race([fetchSnapshot(pollUrl, fetchImpl, signal, realtime), cancelled]);
      } finally {
        clearTimeout(deadline);
        if (!snapshot) controller.abort(); // Release any unread response body.
      }
      // A stream may have delivered data and disconnected again during this poll.
      if (!snapshot || signal.aborted || revision !== streamRevision) return;
      await acceptSnapshot(snapshot);
    })().catch(() => {
      // A failed poll leaves the last good counts in memory.
    }).finally(() => {
      if (pollController === controller) pollController = pending = undefined;
    });
    return pending;
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(refresh, pollIntervalMs);
    pollTimer.unref();
    void refresh();
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }

  function connectStream() {
    if (!running || streamController) return;
    const controller = streamController = new AbortController();
    const { signal } = controller;
    let deadline;

    function setDeadline(ms) {
      clearTimeout(deadline);
      deadline = setTimeout(() => controller.abort(), ms);
      deadline.unref();
    }

    signal.addEventListener('abort', () => {
      clearTimeout(deadline);
      streamController = undefined;
      streamReady = false;
      if (!running) return;

      reconnectTimer = setTimeout(connectStream, reconnectDelay);
      reconnectTimer.unref();
      reconnectDelay = Math.min(MAX_RECONNECT_MS, reconnectDelay * 2);
      startPolling();
    }, { once: true });

    // Bound setup through the first usable snapshot, then watch for transport silence.
    setDeadline(timeoutMs);
    void readStream(streamUrl, fetchImpl, signal, () => {
      if (streamReady) setDeadline(STREAM_IDLE_MS);
    }, snapshot => {
      if (!streamReady) {
        streamReady = true;
        reconnectDelay = MIN_RECONNECT_MS;
        stopPolling();
        setDeadline(STREAM_IDLE_MS);
      }
      streamRevision++;
      acceptSnapshot(snapshot);
    }).catch(() => {}).finally(() => controller.abort());
  }

  function start() {
    if (running) return;
    running = true;
    reconnectDelay = MIN_RECONNECT_MS;
    if (realtime) connectStream();
    else startPolling();
  }

  function stop() {
    running = false;
    stopPolling();
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    streamController?.abort();
    pollController?.abort();
  }

  return { merge, start, stop, refresh, subscribe, isFresh };
}

module.exports = { createMirrorTraffic };
