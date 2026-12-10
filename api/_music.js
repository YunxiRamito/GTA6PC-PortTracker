'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Public playlist for the header player. The site never hosts or relays audio:
// it lists tracks and lets browsers play directly from NetEase over HTTPS.
// The NetEase endpoints used here are not public APIs, so every field is checked
// before it is exposed to the public player.

const MUSIC_PATH = '/api/music/playlist';
const DEFAULT_PLAYLIST_ID = '18632512239';
const UPSTREAM_ORIGIN = 'https://music.163.com';
const METADATA_REFRESH_MS = 6 * 60_000;
const SOURCE_REFRESH_MS = 4 * 60_000;
const SOURCE_MIN_LIFETIME_MS = 60_000;
const REQUEST_TIMEOUT = 8000;
const CHECK_TIMEOUT = 3500;
const CHECK_CONCURRENCY = 4;
const BLOCKED_RECHECK_DELAY_MS = 300;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TRACKS = 1000;
const DETAIL_CHUNK = 100;
const MAX_DURATION_MS = 6 * 60 * 60_000;
const PLAYLIST_ID = /^\d{1,20}$/;
const TRACK_ID = /^[1-9]\d{0,19}$/;
const MEDIA_HOST = /^m\d{1,4}\.music\.126\.net$/;
const MEDIA_PATH = /^\/(\d{14})\/[A-Za-z0-9_/-]+\.mp3$/i;
const COVER_HOST = /^p[1-4]\.music\.126\.net$/;
const COVER_PATH = /^\/[A-Za-z0-9_=-]+\/\d+\.(?:jpe?g|png|webp)$/i;
// Control characters, line/paragraph separators and bidi overrides never belong in a title.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Referer: 'https://music.163.com/',
  Accept: 'application/json, text/plain, */*',
};

function resolvePlaylistId(value, warn = message => console.warn(message)) {
  if (value === undefined || value === null || value === '') return DEFAULT_PLAYLIST_ID;
  const id = String(value).trim();
  if (PLAYLIST_ID.test(id)) return id;
  warn('MUSIC_PLAYLIST_ID must contain digits only; using the built-in playlist.');
  return DEFAULT_PLAYLIST_ID;
}

function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(UNSAFE_TEXT, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, limit).join('').trim();
}

function safeCover(value) {
  if (typeof value !== 'string' || value.length > 512) return '';
  let url;
  try { url = new URL(value); } catch { return ''; }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.port ||
      !COVER_HOST.test(url.hostname) || !COVER_PATH.test(url.pathname)) return '';
  // A 120 px thumbnail is enough for the 52 px cover and keeps the panel light.
  return `https://${url.hostname}${url.pathname}?param=120y120`;
}

function normalizeTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'number' && Number.isSafeInteger(raw.id) ? String(raw.id) : '';
  const name = cleanText(raw.name, 200);
  if (!TRACK_ID.test(id) || !name) return null;
  const people = Array.isArray(raw.ar) ? raw.ar : Array.isArray(raw.artists) ? raw.artists : [];
  const artists = people.map(person => cleanText(person?.name, 100)).filter(Boolean).slice(0, 8);
  const duration = raw.dt ?? raw.duration;
  const durationMs = Number.isSafeInteger(duration) && duration > 0 && duration <= MAX_DURATION_MS ? duration : 0;
  const album = raw.al ?? raw.album;
  return {
    track: { id, name, artists, durationMs, cover: safeCover(album?.picUrl) },
    availability: raw.fee === 1 ? 'vip' : raw.fee === 0 || raw.fee === 8 ? 'public' : 'unavailable',
  };
}

async function readJsonBody(response, label) {
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`${label} returned HTTP ${response.status}`);
  }
  const declared = Number(response.headers.get('content-length'));
  if (declared > MAX_RESPONSE_BYTES) {
    await response.body.cancel().catch(() => {});
    throw new Error(`${label} response was too large`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw new Error(`${label} response was too large`);
    chunks.push(chunk);
  }
  // NetEase labels these JSON bodies as text/plain, so parse instead of trusting the type.
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

function uniqueIds(list) {
  const ids = [];
  const seen = new Set();
  for (const item of list) {
    const value = item?.id;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) continue;
    const id = String(value);
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_TRACKS) break;
  }
  return ids;
}

// Classify the outer link without following it: NetEase answers VIP-only or
// removed tracks with a redirect to music.163.com/404.
function classifyOuterLink(status, location) {
  if (status >= 300 && status < 400 && location) {
    let target;
    try { target = new URL(location, UPSTREAM_ORIGIN); } catch { return 'unknown'; }
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || target.port) return 'unknown';
    if (/(?:^|\.)music\.163\.com$/.test(target.hostname) && /^\/404\/?$/.test(target.pathname)) return 'blocked';
    if (/\.music\.126\.net$/.test(target.hostname) && /\.mp3$/i.test(target.pathname)) return 'playable';
    return 'unknown';
  }
  if (status === 404) return 'blocked';
  return 'unknown';
}

// Use only the authority and signature from NetEase's public redirect. The
// timestamp in these CDN paths is the expiry in China Standard Time (UTC+8).
function publicMediaSource(value, allowHttp = false) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if ((url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) ||
      url.username || url.password || url.port || url.hash || !MEDIA_HOST.test(url.hostname)) return null;
  const date = MEDIA_PATH.exec(url.pathname)?.[1];
  if (!date) return null;
  const stamp = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(8, 10)}:${date.slice(10, 12)}:${date.slice(12, 14)}`;
  const srcExpiresAt = Date.parse(`${stamp}+08:00`);
  if (!Number.isFinite(srcExpiresAt) || !new Date(srcExpiresAt + 8 * 60 * 60_000).toISOString().startsWith(stamp)) return null;
  url.protocol = 'https:';
  return { src: url.href, srcExpiresAt };
}

async function saveMusicSnapshot(file, payload) {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temporary = path.join(dir, `.music-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, `${JSON.stringify(payload)}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

function unavailablePlaylist() {
  return { payload: { name: '', tracks: [], fetchedAt: null, error: 'upstream_unavailable' }, ok: false };
}

function createMusic({
  playlistId = resolvePlaylistId(process.env.MUSIC_PLAYLIST_ID),
  origin = UPSTREAM_ORIGIN,
  fetchUpstream = fetch,
  now = Date.now,
  snapshotFile,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = message => console.warn(message),
} = {}) {
  const id = resolvePlaylistId(playlistId, log);
  let pending;
  let snapshot;
  let startup;
  let stopping;
  let running = false;
  let timer;
  let metadataRefresh;
  let sources;

  async function request(route, { headers = HEADERS, signal = AbortSignal.timeout(REQUEST_TIMEOUT) } = {}) {
    return fetchUpstream(origin + route, { method: 'GET', headers, redirect: 'manual', cache: 'no-store', signal });
  }

  async function readDetails(ids, signal) {
    const found = new Map();
    for (let i = 0; i < ids.length; i += DETAIL_CHUNK) {
      const chunk = ids.slice(i, i + DETAIL_CHUNK);
      const route = `/api/song/detail?ids=${encodeURIComponent(`[${chunk.join(',')}]`)}`;
      const body = await readJsonBody(await request(route, { signal }), 'song detail');
      if (body?.code !== 200 || !Array.isArray(body.songs)) throw new Error('song detail had an unexpected shape');
      for (const song of body.songs) {
        const entry = normalizeTrack(song);
        if (entry && chunk.includes(entry.track.id)) found.set(entry.track.id, entry);
      }
    }
    return found;
  }

  async function checkTrack(trackId, signal) {
    let result = await probeOuterLink(trackId, signal);
    // Retry an occasional transient refusal before leaving out the direct URL.
    // A HEAD response can differ from the public GET used by the browser.
    if (result.status === 'blocked' && !signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, BLOCKED_RECHECK_DELAY_MS));
      result = await probeOuterLink(trackId, signal);
    }
    return result;
  }

  async function probeOuterLink(trackId, signal) {
    if (signal.aborted) return { status: 'unknown' };
    try {
      const route = `/song/media/outer/url?id=${trackId}.mp3`;
      const response = await request(route, { headers: { ...HEADERS, Range: 'bytes=0-0' }, signal });
      const location = response.headers.get('location');
      const status = classifyOuterLink(response.status, location);
      await response.body?.cancel().catch(() => {});
      const source = status === 'playable' ? publicMediaSource(new URL(location, UPSTREAM_ORIGIN).href, true) : null;
      return { status, source };
    } catch {
      return { status: 'unknown' }; // A network error says nothing about the track.
    }
  }

  async function checkAll(ids) {
    const results = new Map();
    const signal = AbortSignal.timeout(CHECK_TIMEOUT);
    let next = 0;
    async function worker() {
      while (next < ids.length) {
        const trackId = ids[next++];
        results.set(trackId, await checkTrack(trackId, signal));
      }
    }
    await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, ids.length) }, worker));
    return results;
  }

  async function loadMetadata({ requireComplete = false } = {}) {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT);
    const body = await readJsonBody(await request(`/api/v6/playlist/detail?id=${id}&n=1000`, { signal }), 'playlist detail');
    const playlist = body?.playlist;
    if (body?.code !== 200 || !playlist || typeof playlist !== 'object' || !Array.isArray(playlist.trackIds)) {
      throw new Error('playlist detail had an unexpected shape');
    }
    let ids = uniqueIds(playlist.trackIds);
    const inline = Array.isArray(playlist.tracks) ? playlist.tracks : [];
    const trackCount = Number.isSafeInteger(playlist.trackCount) ? Math.min(playlist.trackCount, MAX_TRACKS) : ids.length;
    if (ids.length < trackCount) {
      // A short ID list can omit tracks still present in NetEase's ordered inline list.
      const combined = uniqueIds([...inline, ...playlist.trackIds]);
      if (combined.length <= trackCount && combined.length > ids.length) ids = combined;
    }
    const wanted = new Set(ids);
    const entries = new Map();
    for (const raw of inline) {
      const entry = normalizeTrack(raw);
      if (entry && wanted.has(entry.track.id)) entries.set(entry.track.id, entry);
    }
    const missing = ids.filter(trackId => !entries.has(trackId));
    if (missing.length) {
      try {
        for (const [trackId, entry] of await readDetails(missing, signal)) entries.set(trackId, entry);
      } catch (error) {
        log(`Music track details unavailable: ${error.message}`);
      }
    }

    if (requireComplete && (ids.length !== trackCount || entries.size !== ids.length || (!ids.length && playlist.trackCount !== 0))) {
      throw new Error('playlist metadata was incomplete');
    }
    const tracks = ids.map(trackId => {
      const entry = entries.get(trackId);
      if (!entry) return { id: trackId, name: `曲目 ${trackId}`, artists: [], durationMs: 0, cover: '', availability: 'unavailable' };
      return { ...entry.track, availability: entry.availability };
    });
    return { name: cleanText(playlist.name, 100), tracks, fetchedAt: new Date(now()).toISOString() };
  }

  async function loadSources(playlist) {
    const checks = await checkAll(playlist.tracks.filter(track => track.availability === 'public').map(track => track.id));
    const checkedAt = now();
    let refreshAt = checkedAt + SOURCE_REFRESH_MS;
    const tracks = playlist.tracks.map(track => {
      const source = checks.get(track.id)?.source;
      if (!source || source.srcExpiresAt <= checkedAt + SOURCE_MIN_LIFETIME_MS) return track;
      refreshAt = Math.min(refreshAt, source.srcExpiresAt - SOURCE_MIN_LIFETIME_MS);
      return { ...track, ...source };
    });
    return { payload: { ...playlist, tracks }, refreshAt };
  }

  function refreshMetadata() {
    if (!metadataRefresh) {
      metadataRefresh = (async () => {
        try {
          const next = await loadMetadata({ requireComplete: true });
          await saveMusicSnapshot(snapshotFile, { playlistId: id, ...next });
          snapshot = next;
          return true;
        } catch (error) {
          log(`Music metadata sync failed: ${error.message}`);
          return false;
        }
      })().finally(() => { metadataRefresh = undefined; });
    }
    return metadataRefresh;
  }

  async function refreshOnSchedule() {
    if (!running) return;
    const pendingRefresh = metadataRefresh;
    const succeeded = pendingRefresh ? await pendingRefresh : await refreshMetadata();
    if (!running) return;
    // If the refresh already in flight was the startup catch-up and failed,
    // retry once at the scheduled boundary instead of waiting another cycle.
    if (pendingRefresh && !succeeded) await refreshMetadata();
    if (running) scheduleRefresh();
  }

  function scheduleRefresh() {
    if (!running) return;
    if (timer !== undefined) clearTimer(timer);
    timer = setTimer(() => {
      timer = undefined;
      return refreshOnSchedule();
    }, METADATA_REFRESH_MS);
    timer?.unref?.();
  }

  function start() {
    if (!snapshotFile) return Promise.resolve();
    if (stopping) return stopping.then(start);
    if (running) return startup;
    running = true;
    startup = (async () => {
      let restored = false;
      try {
        const saved = JSON.parse(await fs.readFile(snapshotFile, 'utf8'));
        const verified = verifyPublicPlaylist(saved);
        if (saved.playlistId !== id || verified.tracks.some(track => !track.availability)) throw new Error('snapshot playlist did not match');
        snapshot = { ...verified, tracks: verified.tracks.map(({ src, srcExpiresAt, ...track }) => track) };
        restored = true;
      } catch (error) {
        if (error.code !== 'ENOENT') log(`Music snapshot unavailable: ${error.message}`);
      }
      if (!running) return;
      // Start the six-minute cadence before catch-up so a slow startup cannot
      // silently miss its first scheduled refresh.
      scheduleRefresh();
      const time = now();
      const syncedAt = snapshot ? Date.parse(snapshot.fetchedAt) : -Infinity;
      if (!restored || !Number.isFinite(syncedAt) || syncedAt > time || time - syncedAt >= METADATA_REFRESH_MS) {
        await refreshMetadata();
      }
    })();
    return startup;
  }

  function stop() {
    if (stopping) return stopping;
    running = false;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    stopping = Promise.all([startup, metadataRefresh, sources?.pending]).then(() => undefined).finally(() => { stopping = undefined; });
    return stopping;
  }

  async function readScheduled() {
    if (!startup) start();
    if (!snapshot) await startup;
    if (!snapshot) return unavailablePlaylist();
    if (!running) return { payload: snapshot, ok: true };

    if (sources?.snapshot !== snapshot) sources = { snapshot };
    const current = sources;
    if (!current.result || now() >= current.result.refreshAt) {
      if (!current.pending) {
        current.pending = loadSources(current.snapshot).then(result => { current.result = result; })
          .finally(() => { current.pending = undefined; });
      }
      await current.pending;
    }
    return { payload: current.result.payload, ok: true };
  }

  function read() {
    if (snapshotFile) return readScheduled();
    if (!pending) {
      pending = loadMetadata().then(loadSources).then(({ payload }) => ({ payload, ok: true }), error => {
        log(`Music playlist read failed: ${error.message}`);
        return unavailablePlaylist();
      }).finally(() => { pending = undefined; });
    }
    return pending;
  }

  // Answering a site question must not fetch third-party metadata or refresh playable URLs.
  const readPublishedStats = () => snapshot ? { trackCount: snapshot.tracks.length, fetchedAt: snapshot.fetchedAt } : null;
  return { read, readPublishedStats, start, stop, playlistId: id };
}

// The mirror receives the main site's public list and checks it again before serving it.
function verifyPublicPlaylist(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.tracks) ||
      payload.tracks.length > MAX_TRACKS || !Number.isFinite(Date.parse(payload.fetchedAt))) {
    throw new Error('Invalid music playlist');
  }
  const tracks = payload.tracks.map(track => {
    if (!track || typeof track !== 'object' || !TRACK_ID.test(track.id) || !Array.isArray(track.artists)) {
      throw new Error('Invalid music track');
    }
    const entry = normalizeTrack({
      id: Number(track.id), name: track.name, ar: track.artists.map(name => ({ name })),
      dt: track.durationMs, al: { picUrl: track.cover ? track.cover.replace(/\?.*$/, '') : '' },
    });
    if (!entry || entry.track.id !== track.id) throw new Error('Invalid music track');
    const availability = track.availability;
    if (availability !== undefined && !['public', 'vip', 'unavailable'].includes(availability)) throw new Error('Invalid music availability');
    const result = availability === undefined ? entry.track : { ...entry.track, availability };
    // Older mirror snapshots can lack availability. Restricted new rows never carry a media URL.
    const source = availability === 'vip' || availability === 'unavailable' ? null : publicMediaSource(track.src);
    return source ? { ...result, ...source } : result;
  });
  return { name: cleanText(payload.name, 100), tracks, fetchedAt: new Date(Date.parse(payload.fetchedAt)).toISOString() };
}

const MUSIC_MEDIA_SOURCES = ['https://music.163.com', 'https://*.music.126.net'];
const MUSIC_IMAGE_SOURCES = ['https://*.music.126.net'];
const MUSIC_CACHE_CONTROL = 'no-store';
const MUSIC_ERROR_CACHE_CONTROL = 'no-store';

module.exports = {
  MUSIC_PATH, DEFAULT_PLAYLIST_ID, MUSIC_MEDIA_SOURCES, MUSIC_IMAGE_SOURCES, MUSIC_CACHE_CONTROL, MUSIC_ERROR_CACHE_CONTROL,
  createMusic, resolvePlaylistId, verifyPublicPlaylist, safeCover, classifyOuterLink,
};
