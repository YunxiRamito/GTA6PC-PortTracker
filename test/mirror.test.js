'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createMirror } = require('../mirror');
const { createSiteServers } = require('../server');
const { createContentStore } = require('../api/_content');
const { createDashboard } = require('../api/dashboard');
const { createMirrorTraffic } = require('../api/_traffic-mirror');

const CONTENT = '/api/content';
const DASHBOARD = '/api/dashboard';
const TRAFFIC = '/api/traffic';
const TRAFFIC_HISTORY = '/api/traffic/history';
const TRAFFIC_EVENTS = '/api/traffic/events';
const API_ROUTES = [CONTENT, DASHBOARD];
const PUBLIC_ORIGIN = 'http://mirror.example.test:8765';
const now = () => Date.UTC(2026, 11, 1);

function close(server) {
  if (!server.listening) return;
  return new Promise((resolve, reject) => {
    server.close(err => err ? reject(err) : resolve());
    server.closeAllConnections();
  });
}

async function listen(t, server) {
  t.after(() => close(server));
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  return `http://127.0.0.1:${server.address().port}`;
}

async function request(origin, route, status = 200, options = {}) {
  const response = await fetch(origin + route, { redirect: 'manual', signal: AbortSignal.timeout(5_000), ...options });
  assert.equal(response.status, status, `${options.method || 'GET'} ${route}`);
  return response;
}

async function fixture(t) {
  const preview = path.join(__dirname, '..', '.preview');
  await fs.mkdir(preview, { recursive: true });
  const dir = await fs.mkdtemp(path.join(preview, 'test-mirror-'));
  t.after(async () => {
    for (const file of await fs.readdir(dir)) await fs.unlink(path.join(dir, file));
    await fs.rmdir(dir);
  });

  const store = createContentStore({ filePath: path.join(dir, 'content.json'), now });
  const dashboard = createDashboard({ now, fetchGitHub: async () => { throw new Error('offline fixture'); } });
  const { site } = createSiteServers({ runtimeDir: dir, store, dashboard, traffic: null, adminOrigin: '' });
  const fixtureUrl = await listen(t, site);
  const upstreamOrigin = `https://127.0.0.1:${site.address().port}`;
  const calls = [];
  const overrides = new Map();
  const options = {
    snapshotPath: path.join(dir, 'snapshot.json'),
    upstreamOrigin,
    publicOrigin: PUBLIC_ORIGIN,
    now,
    async fetchUpstream(input) {
      const url = new URL(input instanceof Request ? input.url : input);
      const route = url.pathname + url.search;
      calls.push(route);
      assert.equal(url.origin, upstreamOrigin);
      assert.ok(API_ROUTES.includes(route), `unexpected upstream request: ${url.href}`);
      return overrides.has(route) ? overrides.get(route)() : request(fixtureUrl, route);
    },
  };
  return { options, fixtureUrl, store, calls, overrides };
}

async function assertSnapshot(origin, { content, dashboard }, dashboardRoute = DASHBOARD) {
  const response = await request(origin, CONTENT);
  assert.equal(response.headers.get('etag'), content.revision);
  const payload = await response.json();
  assert.equal(payload.revision, content.revision);
  assert.equal(payload.updatedAt, content.updatedAt);
  assert.deepEqual(payload.content, content.content);

  const data = await (await request(origin, dashboardRoute)).json();
  assert.equal(data.generatedAt, dashboard.generatedAt);
  assert.deepEqual(data.projects, dashboard.projects);
  assert.deepEqual(data.timeline, dashboard.timeline);
}

test('mirror waits for a good sync and keeps the last snapshot through failed refreshes and restart', async t => {
  const { options, fixtureUrl, store, calls, overrides } = await fixture(t);
  const mirror = await createMirror(options);
  const origin = await listen(t, mirror.site);
  for (const route of API_ROUTES) await (await request(origin, route, 503)).text();
  assert.deepEqual(calls, [], 'cold public requests must not reach upstream');

  const content = await (await request(fixtureUrl, CONTENT)).json();
  const dashboard = await (await request(fixtureUrl, DASHBOARD)).json();
  const expected = { content, dashboard };
  await mirror.refresh();
  assert.deepEqual([...calls].sort(), API_ROUTES);
  await assertSnapshot(origin, expected, `${DASHBOARD}?force=1`);
  const notModified = await request(origin, CONTENT, 304, { headers: { 'If-None-Match': content.revision } });
  assert.equal(await notModified.text(), '');
  assert.deepEqual([...calls].sort(), API_ROUTES, 'public reads, including force=1, must use the cache');
  const saved = await fs.readFile(options.snapshotPath);

  // The content half of the next sync is valid and new; do not publish it on its own.
  const { content: { home }, etag } = store.read();
  await store.write({ ...home, latestUpdate: 'New home text from the mirror test fixture' }, etag, 'home');
  assert.notEqual(store.read().etag, content.revision);
  for (const [status, body] of [[200, { ...dashboard, projects: null }], [502, dashboard]]) {
    overrides.set(DASHBOARD, () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    const start = calls.length;
    await assert.rejects(() => mirror.refresh());
    assert.ok(calls.slice(start).includes(DASHBOARD), 'failed sync must encounter the bad dashboard response');
    await assertSnapshot(origin, expected);
    assert.deepEqual(await fs.readFile(options.snapshotPath), saved, 'a failed sync must not replace the on-disk cache');
  }

  await close(mirror.site);
  const restarted = await createMirror(options);
  await assertSnapshot(await listen(t, restarted.site), expected);
});

test('mirror labels its HTML, advertises its own RSS origin, and keeps admin routes private', async t => {
  const { options, calls } = await fixture(t);
  const mirror = await createMirror(options);
  const origin = await listen(t, mirror.site);
  await mirror.refresh();
  const syncedRequests = calls.length;

  const html = await (await request(origin, '/')).text();
  assert.match(html, /只读镜像/);
  assert.match(html, /id="trafficBoard"/);
  assert.match(html, /data-traffic-series="online"/);
  assert.match(html, /data-traffic-series="totalVisits"/);
  assert.match(html, /src="\/assets\/traffic\.js(?:\?v=[^"]+)?"/);

  const rss = await request(origin, '/rss.xml');
  assert.match(rss.headers.get('content-type'), /^application\/rss\+xml/);
  const xml = await rss.text();
  assert.ok(xml.includes(`<link>${PUBLIC_ORIGIN}/#timeline</link>`), 'RSS channel link uses the configured origin');
  assert.ok(xml.includes(`href="${PUBLIC_ORIGIN}/rss.xml"`), 'RSS self link uses the configured origin');
  assert.match(xml, /<item>/);

  for (const route of ['/admin', '/admin/', '/admin/index.html', '/admin/admin.js', '/api/admin/content']) {
    await (await request(origin, route, 404)).text();
  }
  await (await request(origin, '/api/admin/content/news', 404, { method: 'PUT' })).text();
  assert.equal(calls.length, syncedRequests, 'HTML, RSS, and blocked routes must not reach upstream');
});

test('main site adds independent mirror traffic without saving the combined count as local visits', async t => {
  const { options, calls } = await fixture(t);
  const dir = path.dirname(options.snapshotPath);
  const mainTrafficFile = path.join(dir, 'traffic.json');
  await fs.writeFile(mainTrafficFile, JSON.stringify({ totalVisits: 7 }));

  async function read(origin) {
    const response = await request(origin, TRAFFIC);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }

  async function visit(origin) {
    const response = await request(origin, TRAFFIC, 200, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ pageId: randomUUID(), visit: true }),
    });
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.doesNotMatch(cookie, /; Secure/);
    return response.json();
  }

  const mirror = await createMirror(options);
  const firstOrigin = await listen(t, mirror.site);
  assert.deepEqual(await read(firstOrigin), { online: 0, totalVisits: 0, windowSeconds: 90 });
  const mirrorHistory = await request(firstOrigin, TRAFFIC_HISTORY);
  assert.equal(mirrorHistory.headers.get('cache-control'), 'no-store');
  assert.equal(mirrorHistory.headers.get('set-cookie'), null);
  assert.deepEqual(await mirrorHistory.json(), {
    windowSeconds: 21_600, sampleSeconds: 120, asOf: now(),
    points: [{ time: now(), online: 0, totalVisits: 0 }],
  });
  await (await request(firstOrigin, TRAFFIC_HISTORY, 405, { method: 'POST' })).text();
  assert.deepEqual(await visit(firstOrigin), { online: 1, totalVisits: 1, windowSeconds: 90 });
  await close(mirror.site);

  const restarted = await createMirror(options);
  const mirrorOrigin = await listen(t, restarted.site);
  assert.deepEqual(await read(mirrorOrigin), { online: 0, totalVisits: 1, windowSeconds: 90 });
  assert.deepEqual(await visit(mirrorOrigin), { online: 1, totalVisits: 2, windowSeconds: 90 });

  const mirrorTraffic = createMirrorTraffic({
    url: mirrorOrigin + TRAFFIC,
    filePath: path.join(dir, 'mirror-traffic-cache.json'),
    now,
  });
  await mirrorTraffic.refresh();
  const { site } = createSiteServers({ runtimeDir: dir, mirrorTraffic, publicOrigin: '', adminOrigin: '' });
  const mainOrigin = await listen(t, site);

  assert.deepEqual(await read(mainOrigin), { online: 1, totalVisits: 9, windowSeconds: 90 });
  const history = await (await request(mainOrigin, TRAFFIC_HISTORY)).json();
  assert.equal(history.points.length, 1);
  assert.equal(history.points[0].online, 1);
  assert.equal(history.points[0].totalVisits, 9);
  assert.deepEqual(await visit(mainOrigin), { online: 2, totalVisits: 10, windowSeconds: 90 });
  assert.deepEqual(JSON.parse(await fs.readFile(mainTrafficFile, 'utf8')), { totalVisits: 8 });
  assert.deepEqual(await read(mirrorOrigin), { online: 1, totalVisits: 2, windowSeconds: 90 });
  assert.deepEqual(calls, [], 'traffic must not touch the content upstream');
});

test('live traffic sends one visit across each direction and both sites use the main history', { timeout: 12000 }, async t => {
  const { options } = await fixture(t);
  const dir = path.dirname(options.snapshotPath);
  await fs.writeFile(path.join(dir, 'traffic.json'), JSON.stringify({ totalVisits: 5 }));
  await fs.writeFile(path.join(dir, 'mirror-local-traffic.json'), JSON.stringify({ totalVisits: 11 }));
  let publishMirrorOrigin;
  const mirrorAddress = new Promise(resolve => { publishMirrorOrigin = resolve; });
  const mirrorTraffic = createMirrorTraffic({
    url: 'http://mirror.example.test/api/traffic', realtime: true,
    filePath: path.join(dir, 'mirror-traffic-cache.json'),
    async fetchImpl(input, init) {
      const { pathname, search } = new URL(input);
      return fetch((await mirrorAddress) + pathname + search, init);
    },
  });
  const { site } = createSiteServers({ runtimeDir: dir, mirrorTraffic, publicOrigin: '', adminOrigin: '' });
  const main = await listen(t, site);
  const mirror = await createMirror({
    ...options, now: Date.now, mainTrafficUrl: main + TRAFFIC,
    async fetchUpstream(input, init) {
      assert.equal(new URL(input).pathname, TRAFFIC_HISTORY);
      return fetch(main + TRAFFIC_HISTORY, init);
    },
  });
  const hk = await listen(t, mirror.site);
  publishMirrorOrigin(hk);
  const abort = new AbortController();
  t.after(() => abort.abort());

  async function connect(origin) {
    const response = await request(origin, TRAFFIC_EVENTS, 200, { signal: abort.signal });
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    return async function next(totalVisits, online) {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end < 0) {
          const { done, value } = await reader.read();
          if (done) throw new Error('Traffic stream ended before broadcasting');
          buffer += decoder.decode(value, { stream: true });
          continue;
        }
        const message = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!message.startsWith('data: ')) continue;
        const snapshot = JSON.parse(message.slice(6));
        if (snapshot.totalVisits === totalVisits && snapshot.online === online && snapshot.peerFresh) return;
      }
    };
  }
  function visit(origin) {
    return request(origin, TRAFFIC, 200, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ pageId: randomUUID(), visit: true }),
    }).then(response => response.json());
  }

  try {
    const [onMain, onMirror] = await Promise.all([connect(main), connect(hk)]);
    await Promise.all([onMain(16, 0), onMirror(16, 0)]);
    assert.equal((await visit(hk)).totalVisits, 17);
    await Promise.all([onMain(17, 1), onMirror(17, 1)]);
    assert.equal((await visit(main)).totalVisits, 18);
    await Promise.all([onMain(18, 2), onMirror(18, 2)]);
    const [mainLocal, mirrorLocal, mirrorLegacy, mirrorTotal, mainHistory, mirrorHistory] = await Promise.all([
      request(main, `${TRAFFIC}?scope=local`), request(hk, `${TRAFFIC}?scope=local`), request(hk, TRAFFIC),
      request(hk, `${TRAFFIC}?scope=combined`), request(main, TRAFFIC_HISTORY), request(hk, TRAFFIC_HISTORY),
    ]);
    assert.equal(mainLocal.headers.get('x-traffic-scope'), 'local');
    assert.equal(mirrorLocal.headers.get('x-traffic-scope'), 'local');
    assert.equal((await mainLocal.json()).totalVisits, 6);
    assert.equal((await mirrorLocal.json()).totalVisits, 12);
    assert.equal((await mirrorLegacy.json()).totalVisits, 12);
    assert.equal((await mirrorTotal.json()).totalVisits, 18);
    const first = await mainHistory.json();
    const second = await mirrorHistory.json();
    assert.ok(first.points.length > 0);
    assert.deepEqual(second.points, first.points);
  } finally {
    abort.abort();
    await Promise.all([close(site), close(mirror.site)]);
  }
});
