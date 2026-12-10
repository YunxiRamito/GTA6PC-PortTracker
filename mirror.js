'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createPublicServer } = require('./server');
const { PUBLIC_SECTIONS } = require('./api/_content');
const { createTrafficHandler } = require('./api/traffic');
const { createMirrorTraffic } = require('./api/_traffic-mirror');

const DEFAULT_UPSTREAM = 'https://vi.ramirinko.top';
const SYNC_INTERVAL = 120_000;
const REQUEST_TIMEOUT = 12_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const HISTORY_REQUEST_TIMEOUT = 2500;

function readOrigin(value, protocols) {
  const url = new URL(value);
  if (!protocols.includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error('Please configure an origin without credentials, a path, query or fragment.');
  }
  return url.origin;
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isRecordList = value => Array.isArray(value) && value.every(isRecord);

function verifySnapshot(snapshot) {
  const { content: payload, dashboard } = snapshot ?? {};
  const content = payload?.content;
  if (!isRecord(content) || !PUBLIC_SECTIONS.every(key => isRecord(content[key])) ||
      !Number.isFinite(Date.parse(payload.updatedAt)) || !/^"[a-f0-9]{64}"$/.test(payload.revision) ||
      typeof content.home.latestUpdate !== 'string' || !isRecordList(content.home.latestNews) ||
      !isRecordList(content.roadmap.steps) || !isRecordList(content.announcements.items) ||
      !isRecordList(content.downloads.items) || !isRecordList(content.community.groups)) {
    throw new Error('Invalid public content snapshot');
  }
  if (!isRecord(dashboard) || !isRecordList(dashboard.projects) || !isRecordList(dashboard.timeline)) {
    throw new Error('Invalid dashboard snapshot');
  }
  const news = new Map(dashboard.timeline.filter(item => item.id).map(item => [item.id, item.title]));
  if (!content.home.latestNews.every(item => typeof item.title === 'string' && news.get(item.id) === item.title)) {
    throw new Error('Homepage links do not match the news timeline');
  }
  return snapshot;
}

async function fetchJson(fetchUpstream, origin, route, timeout = REQUEST_TIMEOUT) {
  const response = await fetchUpstream(origin + route, {
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok || !response.body || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error(`${route} did not return JSON (HTTP ${response.status})`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw new Error(`${route} response was too large`);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

async function saveSnapshot(file, snapshot) {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temporary = path.join(dir, `.snapshot-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(snapshot) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

function renderMirrorPage(html) {
  return html.replace('<p>独立社区观测站，仅收录公开项目与活动。</p>', '<p>只读镜像 · 数据来自主站</p>');
}

function verifyTrafficHistory(history) {
  const { asOf, windowSeconds, sampleSeconds, points } = history ?? {};
  if (!Number.isSafeInteger(asOf) || windowSeconds !== 21_600 || sampleSeconds !== 120 ||
      !Array.isArray(points) || points.length > 181) throw new Error('Invalid traffic history');
  let previous = asOf - windowSeconds * 1000 - 1;
  for (const point of points) {
    if (!point || !Number.isSafeInteger(point.time) || point.time <= previous || point.time > asOf ||
        !Number.isSafeInteger(point.online) || point.online < 0 ||
        !Number.isSafeInteger(point.totalVisits) || point.totalVisits < 0) throw new Error('Invalid traffic history point');
    previous = point.time;
  }
  return { asOf, windowSeconds, sampleSeconds, points };
}

async function createMirror({
  snapshotPath, upstreamOrigin = DEFAULT_UPSTREAM, publicOrigin, fetchUpstream = fetch,
  mainTrafficUrl, danmakuRelayKey = process.env.TRACKER_DANMAKU_RELAY_KEY || '', now = Date.now,
}) {
  const source = readOrigin(upstreamOrigin, ['https:']);
  const origin = publicOrigin ? readOrigin(publicOrigin, ['http:', 'https:']) : undefined;
  const file = path.resolve(snapshotPath);
  const stateDir = path.dirname(file);
  const mainTraffic = mainTrafficUrl ? createMirrorTraffic({
    url: mainTrafficUrl, filePath: path.join(stateDir, 'main-traffic-cache.json'), realtime: true, now,
  }) : null;
  const trafficHistoryFile = path.join(stateDir, 'main-traffic-history.json');
  let trafficHistory;
  let nextHistoryRead = -Infinity;
  let pendingHistory;
  if (mainTraffic) {
    try { trafficHistory = verifyTrafficHistory(JSON.parse(await fs.readFile(trafficHistoryFile, 'utf8'))); }
    catch { /* The first successful read initializes the mirror's copy. */ }
  }

  async function updateTrafficHistory() {
    try {
      const next = verifyTrafficHistory(await fetchJson(fetchUpstream, source, '/api/traffic/history', HISTORY_REQUEST_TIMEOUT));
      const previous = trafficHistory?.points.at(-1)?.time ?? -Infinity;
      const latest = next.points.at(-1)?.time ?? -Infinity;
      if (latest < previous && previous >= next.asOf - next.windowSeconds * 1000) return;
      trafficHistory = next;
      if (latest !== previous) await saveSnapshot(trafficHistoryFile, next);
    } catch { /* Reuse the last complete main-site chart on failure. */ }
  }

  async function readTrafficHistory() {
    if (!pendingHistory && now() >= nextHistoryRead) {
      pendingHistory = updateTrafficHistory().finally(() => {
        nextHistoryRead = now() + 5000;
        pendingHistory = undefined;
      });
    }
    if (pendingHistory) await pendingHistory;
    if (!trafficHistory) return;
    const asOf = Math.max(now(), trafficHistory.asOf);
    const earliest = asOf - trafficHistory.windowSeconds * 1000;
    return { ...trafficHistory, asOf, points: trafficHistory.points.filter(point => point.time >= earliest) };
  }

  let snapshot;
  let pending;
  try {
    snapshot = verifySnapshot(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Ignoring unreadable mirror snapshot:', error.code || error.name);
  }

  async function sync() {
    const results = await Promise.allSettled([
      fetchJson(fetchUpstream, source, '/api/content'),
      fetchJson(fetchUpstream, source, '/api/dashboard'),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }
    const [content, dashboard] = results.map(result => result.value);
    const next = verifySnapshot({ content, dashboard, syncedAt: new Date(now()).toISOString() });
    // Publish the pair only after both responses have passed checks and the disk write succeeds.
    await saveSnapshot(file, next);
    snapshot = next;
    return { updatedAt: content.updatedAt, syncedAt: next.syncedAt };
  }

  function refresh() {
    if (!pending) pending = sync().finally(() => { pending = undefined; });
    return pending;
  }

  const site = createPublicServer({
    getContent: () => snapshot?.content,
    getDashboard: () => snapshot?.dashboard,
    traffic: createTrafficHandler({
      filePath: path.join(stateDir, 'mirror-local-traffic.json'),
      publicOrigin: origin?.startsWith('https:') ? origin : '',
      mergeSnapshot: mainTraffic?.merge,
      peerFresh: mainTraffic?.isFresh,
      defaultLocalRead: true,
      now,
    }),
    trafficPeer: mainTraffic,
    trafficHistoryPath: mainTraffic ? undefined : path.join(stateDir, 'mirror-traffic-history.json'),
    readTrafficHistory: mainTraffic ? readTrafficHistory : undefined,
    danmakuOptions: { upstreamOrigin: source, fetchUpstream, relayKey: danmakuRelayKey },
    feedbackUpstream: { origin: source, fetchUpstream },
    now,
    publicOrigin: origin,
    renderPage: renderMirrorPage,
  });
  return { site, refresh };
}

async function start() {
  const host = process.env.MIRROR_HOST || '127.0.0.1';
  const port = Number(process.env.MIRROR_PORT || 18080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MIRROR_PORT');
  const { site, refresh } = await createMirror({
    snapshotPath: process.env.MIRROR_SNAPSHOT_PATH || path.join(__dirname, '.runtime', 'mirror-snapshot.json'),
    upstreamOrigin: process.env.MIRROR_UPSTREAM_ORIGIN || DEFAULT_UPSTREAM,
    publicOrigin: process.env.MIRROR_PUBLIC_ORIGIN,
    mainTrafficUrl: process.env.MIRROR_MAIN_TRAFFIC_URL,
  });
  function sync() {
    return refresh().then(({ updatedAt }) => console.log('Mirror content updatedAt:', updatedAt), error => {
      console.error('Mirror sync failed. Keeping the last saved content:', error.message);
    });
  }
  site.once('listening', () => {
    console.log('Read-only mirror listening on', site.address());
    void sync();
    const timer = setInterval(sync, SYNC_INTERVAL);
    timer.unref();
    site.once('close', () => clearInterval(timer));
  });
  site.listen(port, host);
}

if (require.main === module) {
  start().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { createMirror };
