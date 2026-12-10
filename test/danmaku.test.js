'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const test = require('node:test');
const fs = require('node:fs/promises');
const { createPublicServer, createSiteServers } = require('../server');
const { createMirror } = require('../mirror');
const { defaultDanmakuFilter, createDanmakuFilter } = require('../api/_danmaku-filter');

const postPath = '/api/danmaku';
const streamPath = `${postPath}/events`;
const recentPath = `${postPath}/recent`;
const unusedEditorialStore = { read() { throw new Error('Danmaku tests do not read editorial content'); } };

async function serve(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function send(origin, text, extra = {}) {
  return fetch(origin + postPath, {
    method: 'POST', body: JSON.stringify({ text }), signal: AbortSignal.timeout(3000),
    headers: { 'Content-Type': 'application/json', ...extra },
  });
}

async function receive(t, origin, headers) {
  const signal = AbortSignal.timeout(5000);
  const response = await fetch(origin + streamPath, { signal, headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const reader = response.body.getReader();
  t.after(() => { void reader.cancel().catch(() => {}); });
  const decoder = new TextDecoder();
  let pending = '';
  return async function nextMessage(expected = 'message') {
    while (true) {
      const end = pending.indexOf('\n\n');
      if (end >= 0) {
        const frame = pending.slice(0, end);
        pending = pending.slice(end + 2);
        const data = frame.split('\n').find(line => line.startsWith('data: '));
        if (!data) continue;
        const name = frame.split('\n').find(line => line.startsWith('event: '))?.slice(7) || 'message';
        if (name !== expected) continue;
        const message = JSON.parse(data.slice(6));
        if (name === 'message') assert.match(frame, new RegExp(`^id: ${message.id}\\n`));
        return message;
      }
      const { value, done } = await reader.read();
      assert.ok(!done, 'stream ended before a message was received');
      pending += decoder.decode(value, { stream: true });
    }
  };
}

test('moderation handles Chinese punctuation, spaces, full width, symbols and zero-width insertion', () => {
  const filter = defaultDanmakuFilter();
  assert.equal(filter('裸 聊🟣交。易'), true);
  assert.equal(filter('等 PC 版，先讨论一下罪城和霰弹枪'), false);
  const tiny = createDanmakuFilter(['testterm', '测试词']);
  assert.equal(tiny('看一下测\u200b试词'), true);
  assert.equal(tiny('Ｔｅｓｔ—ｔｅｒｍ'), true);
  assert.equal(tiny('latesttermbook'), false);
});

test('public danmaku validates and rate-limits sends, broadcasting only accepted text', async t => {
  let time = Date.UTC(2026, 10, 23);
  const tick = () => { time += 5001; };
  const origin = await serve(t, createPublicServer({ now: () => time }));
  const next = await receive(t, origin);
  let response = await send(origin, '测试弹幕', { Origin: 'https://other.test' });
  assert.equal(response.status, 403);
  response = await send(origin, '裸 聊 交 易');
  assert.equal(response.status, 422);
  assert.equal(response.headers.get('X-Danmaku-Cooldown'), '5');
  response = await send(origin, '再发一次');
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '5');
  tick();
  response = await send(origin, '一'.repeat(61));
  assert.equal(response.status, 400);
  tick();
  response = await send(origin, '\u200b');
  assert.equal(response.status, 400);
  tick();
  response = await send(origin, '第一行\n第二行');
  assert.equal(response.status, 400);
  time += 60_001;
  const text = '《VI》测试 <em>按原文显示</em> 😊';
  response = await send(origin, ` ${text} `, { Origin: origin });
  assert.equal(response.status, 201);
  const sent = await response.json();
  assert.equal(sent.text, text);
  assert.deepEqual(await next(), sent);
  tick();
  response = await send(origin, '下一条');
  assert.equal(response.status, 201);
  const nextAfterReconnect = await receive(t, origin, { 'Last-Event-ID': sent.id });
  assert.deepEqual(await nextAfterReconnect(), await response.json());
  assert.equal((await fetch(`${origin}/api/moderation/go-swd/pornographic_adult.txt`)).status, 404);
});

test('recent replay returns the whole five-minute window while excluding stale messages', async t => {
  const base = Date.UTC(2026, 10, 23);
  let time = base - 6 * 60_000;
  const relayKey = 'history-fixture-relay';
  const origin = await serve(t, createPublicServer({ now: () => time, danmakuOptions: { relayKey } }));

  let response = await send(origin, '窗口外的旧弹幕');
  assert.equal(response.status, 201);

  time = base - 22 * 5001;
  const expected = [];
  for (let index = 0; index < 22; index += 1) {
    time += 5001;
    response = await send(origin, `历史弹幕${index}`, {
      Authorization: `Bearer ${relayKey}`, 'X-Danmaku-Subject': index.toString(16).padStart(64, '0'),
    });
    assert.equal(response.status, 201);
    expected.push(await response.json());
  }
  time = base;

  response = await fetch(origin + recentPath);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const replay = await response.json();
  assert.equal(replay.partial, false);
  assert.deepEqual(replay.messages, expected);
  assert.equal(replay.messages.length, 22, 'the endpoint must not truncate the five-minute history to 20');

  response = await fetch(origin + recentPath, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET');
});
test('mirror viewers share a stream and both sites publish the same approved message', async t => {
  let time = Date.UTC(2026, 10, 23);
  const now = () => time;
  const relayKey = 'deterministic-test-only';
  const primary = await serve(t, createPublicServer({ danmakuOptions: { relayKey }, now }));
  let streamCount = 0;
  let recentCount = 0;
  let markReady;
  const upstreamReady = new Promise(resolve => { markReady = resolve; });
  const mirror = await createMirror({
    snapshotPath: path.join(__dirname, '..', '.preview', 'unused-danmaku-test-snapshot.json'),
    upstreamOrigin: 'https://tracker.example.test',
    async fetchUpstream(input, options) {
      const route = new URL(input).pathname;
      assert.ok(route === streamPath || route === postPath || route === recentPath);
      if (route === streamPath) streamCount++;
      if (route === recentPath) recentCount++;
      const response = await fetch(primary + route, options);
      if (route === streamPath) markReady();
      return response;
    },
    danmakuRelayKey: relayKey,
    now,
  });
  const mirrorOrigin = await serve(t, mirror.site);
  const nextPrimary = await receive(t, primary);
  const nextMirror = await receive(t, mirrorOrigin);
  const nextOtherMirror = await receive(t, mirrorOrigin);
  await upstreamReady;
  assert.equal(streamCount, 1);

  let response = await send(primary, '主站来访');
  assert.equal(response.status, 201);
  const first = await response.json();
  assert.deepEqual(await nextPrimary(), first);
  assert.deepEqual(await nextMirror(), first);
  assert.deepEqual(await nextOtherMirror(), first);

  response = await send(mirrorOrigin, '镜像来访太快');
  assert.equal(response.status, 429, 'the same network shares the main and mirror send cooldown');
  time += 5001;
  response = await send(mirrorOrigin, '镜像来访');
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('X-Danmaku-Cooldown'), '55');
  const second = await response.json();
  assert.deepEqual(await nextPrimary(), second);
  assert.deepEqual(await nextMirror(), second);
  assert.deepEqual(await nextOtherMirror(), second);

  const replayResponse = await fetch(mirrorOrigin + recentPath);
  assert.equal(replayResponse.status, 200);
  const replay = await replayResponse.json();
  assert.deepEqual(replay.messages, [first, second]);
  assert.equal(replay.partial, false);
  assert.equal(recentCount, 1, 'the mirror should load the history from the central origin');
  time += 5000;
  response = await send(mirrorOrigin, '本分钟的第三条');
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '50');
  assert.equal((await response.json()).code, 'rate_limit');
  time = Date.UTC(2026, 10, 23) + 59_999;
  response = await send(primary, '再等一毫秒');
  assert.equal(response.headers.get('Retry-After'), '1');
  time++;
  response = await send(primary, '第一条已满一分钟');
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('X-Danmaku-Cooldown'), '6');
});

test('existing viadmin session grants gold messages and shared, durable moderation', async t => {
  const parent = path.join(__dirname, '..', '.preview');
  await fs.mkdir(parent, { recursive: true });
  const runtimeDir = await fs.mkdtemp(path.join(parent, 'test-danmaku-mutes-'));
  t.after(async () => {
    for (const file of await fs.readdir(runtimeDir)) await fs.unlink(path.join(runtimeDir, file));
    await fs.rmdir(runtimeDir);
  });
  const password = 'ci-primary';
  const relayKey = 'ci-reliable-relay';
  let time = Date.UTC(2026, 10, 24);
  const opts = { runtimeDir, store: unusedEditorialStore, adminToken: password, adminSecondaryToken: 'ci-secondary', danmakuRelayKey: relayKey, traffic: null, now: () => time };
  const main = createSiteServers(opts);
  const primary = await serve(t, main.site);
  const adminUrl = await serve(t, main.admin);
  assert.deepEqual(await (await fetch(primary + '/api/danmaku/config')).json(), { adminOrigin: adminUrl });
  const adminApi = `${adminUrl}/api/admin/danmaku`;
  const preflight = await fetch(`${adminApi}/messages`, { method: 'OPTIONS', headers: {
    Origin: primary, 'Sec-Fetch-Site': 'same-site', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), primary);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  assert.match(preflight.headers.get('access-control-expose-headers'), /X-Danmaku-Cooldown/);
  assert.equal(preflight.headers.get('access-control-max-age'), '300');
  const fakeOrigin = await fetch(`${adminApi}/session`, { headers: { Origin: 'https://elsewhere.example' } });
  assert.equal(fakeOrigin.status, 403);
  assert.equal(fakeOrigin.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${adminApi}/mutes`)).status, 401);
  const login = await fetch(adminUrl + '/api/admin/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'ci-secondary' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const sessionHeaders = { Origin: primary, 'Sec-Fetch-Site': 'same-site', Cookie: cookie };
  const adminPost = (route, body, headers = sessionHeaders) => fetch(adminApi + route, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.deepEqual(await (await fetch(`${adminApi}/session`, { headers: sessionHeaders })).json(), { authenticated: true });
  assert.equal((await adminPost('/messages', { text: '未登录时发送' }, { Origin: primary })).status, 401);
  assert.equal((await fetch(`${adminApi}/mutes`, { headers: sessionHeaders })).status, 403, 'the public page cannot list private moderation history');

  const mirror = await createMirror({
    snapshotPath: path.join(runtimeDir, 'mirror-snapshot.json'), upstreamOrigin: 'https://test-tracker.example',
    fetchUpstream(input, options) { return fetch(primary + new URL(input).pathname, options); },
    danmakuRelayKey: relayKey, now: () => time,
  });
  const mirrorUrl = await serve(t, mirror.site);
  assert.deepEqual(await (await fetch(mirrorUrl + '/api/danmaku/config')).json(), { adminOrigin: null });
  const nextMain = await receive(t, primary);
  const nextMirror = await receive(t, mirrorUrl);
  // A relay-key stream is only used as a bridge between the user's two servers.
  const mirrorResponse = await send(mirrorUrl, '来看看今日动态');
  assert.equal(mirrorResponse.status, 201);
  const message = await mirrorResponse.json();
  assert.deepEqual(await nextMain(), message);
  assert.deepEqual(await nextMirror(), message);
  assert.equal(Object.hasOwn(message, 'subject'), false);

  time += 5001;
  const gold = await adminPost('/messages', { text: '管理员测试消息' });
  assert.equal(gold.status, 201);
  assert.equal(gold.headers.get('X-Danmaku-Cooldown'), '55');
  const goldLimited = await adminPost('/messages', { text: '管理员额度已满' });
  assert.equal(goldLimited.status, 429);
  assert.equal((await goldLimited.json()).code, 'rate_limit');
  const goldMessage = await gold.json();
  assert.equal(goldMessage.admin, true);
  assert.deepEqual(await nextMain(), goldMessage);
  assert.deepEqual(await nextMirror(), goldMessage);
  assert.equal((await adminPost('/mutes', { messageId: goldMessage.id, duration: '10m' })).status, 403);
  const recentAdmin = await fetch(`${adminApi}/messages`, { headers: { Cookie: cookie } });
  assert.deepEqual((await recentAdmin.json()).messages, [goldMessage, message]);
  assert.equal((await adminPost('/mutes', { messageId: message.id, duration: '1second' })).status, 400);
  const muted = await adminPost('/mutes', { messageId: message.id, duration: '10m' });
  assert.equal(muted.status, 201);
  const { mute } = await muted.json();
  assert.deepEqual(mute.message, message);
  assert.equal(mute.expiresAt, new Date(time + 600_000).toISOString());
  assert.equal(Object.hasOwn(mute, 'subject'), false);
  assert.deepEqual(await nextMain('remove'), { ids: [message.id] });
  assert.deepEqual(await nextMirror('remove'), { ids: [message.id] });
  const notice = { muted: true, expiresAt: mute.expiresAt };
  assert.deepEqual(await nextMain('mute'), notice);
  assert.deepEqual(await nextMirror('mute'), notice);
  assert.deepEqual(await (await fetch(mirrorUrl + '/api/danmaku/status')).json(), notice);
  assert.deepEqual((await (await fetch(mirrorUrl + recentPath)).json()).messages, [goldMessage]);
  time += 5001;
  const denied = await send(mirrorUrl, '等待恢复');
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'muted');

  const second = createSiteServers(opts);
  const reopened = await serve(t, second.site);
  assert.deepEqual(await (await fetch(reopened + '/api/danmaku/status')).json(), notice);
  const list = await fetch(`${adminApi}/mutes`, { headers: { Cookie: cookie } });
  assert.deepEqual(await list.json(), { mutes: [mute] });
  const unmute = await fetch(`${adminApi}/mutes/${mute.id}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(unmute.status, 200);
  const restored = { muted: false, expiresAt: null };
  assert.deepEqual(await nextMain('mute'), restored);
  assert.deepEqual(await nextMirror('mute'), restored);
  time += 60_001;
  assert.equal((await send(mirrorUrl, '现在可以发了')).status, 201);
});

test('identical messages and caller-supplied admin flags are checked by the server', async t => {
  let time = Date.UTC(2026, 10, 24);
  const origin = await serve(t, createPublicServer({ now: () => time }));
  const ordinary = await fetch(origin + postPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '路过留个脚印', admin: true }),
  });
  assert.equal(ordinary.status, 201);
  assert.equal(Object.hasOwn(await ordinary.json(), 'admin'), false);
  time += 5001;
  const duplicate = await send(origin, '路过　留个脚印！');
  assert.equal(duplicate.status, 429);
  assert.equal((await duplicate.json()).code, 'duplicate');
  time += 60_001;
  assert.equal((await send(origin, '路过留个脚印')).status, 201);
});

test('viadmin word edits affect both sites and survive a restart', async t => {
  const parent = path.join(__dirname, '..', '.preview');
  const runtimeDir = await fs.mkdtemp(path.join(parent, 'test-danmaku-words-'));
  t.after(async () => {
    for (const file of await fs.readdir(runtimeDir)) await fs.unlink(path.join(runtimeDir, file));
    await fs.rmdir(runtimeDir);
  });
  let time = Date.UTC(2026, 10, 24);
  const now = () => time;
  const relayKey = 'ci-words-relay';
  const options = { runtimeDir, store: unusedEditorialStore, adminToken: 'ci-words-admin', danmakuRelayKey: relayKey, traffic: null, now };
  const { site, admin } = createSiteServers(options);
  const publicUrl = await serve(t, site);
  const adminUrl = await serve(t, admin);
  const endpoint = `${adminUrl}/api/admin/danmaku/words`;
  const headers = { Authorization: 'Bearer ci-words-admin', 'Content-Type': 'application/json' };
  const change = (method, term) => fetch(endpoint, { method, headers, body: JSON.stringify({ term }) });
  const list = async params => (await fetch(`${endpoint}?${new URLSearchParams(params)}`, { headers })).json();
  const word = '蓝莓演练只用于本地';
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { ...headers, Origin: publicUrl } })).status, 403);
  assert.equal((await change('POST', '⭐。')).status, 400);
  assert.equal((await change('POST', word)).status, 201);
  assert.equal((await change('POST', '蓝莓　演练只用于本地')).status, 409);
  assert.deepEqual(await list({ query: '蓝莓演练', scope: 'custom' }), {
    items: [{ term: word, source: 'custom', enabled: true }], total: 1, offset: 0, limit: 30,
  });
  assert.equal((await send(publicUrl, word)).status, 422);
  const mirror = await createMirror({
    upstreamOrigin: 'https://test-tracker.example', snapshotPath: path.join(runtimeDir, 'snapshot.json'),
    danmakuRelayKey: relayKey, now, fetchUpstream(input, init) { return fetch(publicUrl + new URL(input).pathname, init); },
  });
  const mirrorUrl = await serve(t, mirror.site);
  time += 60_001;
  assert.equal((await send(mirrorUrl, word)).status, 422);
  const restarted = await serve(t, createSiteServers(options).site);
  assert.equal((await send(restarted, word)).status, 422);
  assert.equal((await change('DELETE', word)).status, 200);
  time += 60_001;
  assert.equal((await send(mirrorUrl, word)).status, 201);
  assert.equal((await list({ query: word, scope: 'custom' })).total, 0);

  const builtInWords = await list({ scope: 'builtin', offset: '30' });
  assert.equal(builtInWords.items.length, 30);
  assert.ok(builtInWords.total > 60);
  const builtin = builtInWords.items[0].term;
  assert.equal((await change('DELETE', builtin)).status, 200);
  assert.deepEqual((await list({ scope: 'disabled' })).items, [{ term: builtin, source: 'builtin', enabled: false }]);
  assert.equal((await change('POST', builtin)).status, 201);
  assert.equal((await list({ scope: 'disabled' })).total, 0);
});

test('a word-filtered send reserves a slot but never enters either public feed', async t => {
  let time = Date.UTC(2026, 10, 24);
  const now = () => time;
  const relayKey = 'filtered-echo-fixture';
  const primary = await serve(t, createPublicServer({ danmakuOptions: { relayKey }, now }));
  const { site } = await createMirror({
    snapshotPath: path.join(__dirname, '..', '.preview', 'unused-filtered-echo-snapshot.json'),
    upstreamOrigin: 'https://test-tracker.example', danmakuRelayKey: relayKey, now,
    fetchUpstream(input, options) { return fetch(primary + new URL(input).pathname, options); },
  });
  const mirror = await serve(t, site);
  const nextMain = await receive(t, primary);
  const nextMirror = await receive(t, mirror);
  const shadow = await send(mirror, '裸 聊 交 易');
  assert.equal(shadow.status, 422);
  assert.equal(shadow.headers.get('X-Danmaku-Cooldown'), '5');
  time += 5200;
  const normal = await send(primary, '只广播通过审核的弹幕');
  assert.equal(normal.status, 201);
  assert.equal(normal.headers.get('X-Danmaku-Cooldown'), '55');
  const broadcast = await normal.json();
  assert.deepEqual(await nextMain(), broadcast);
  assert.deepEqual(await nextMirror(), broadcast);
  for (const origin of [primary, mirror]) {
    const history = await (await fetch(origin + recentPath)).json();
    assert.deepEqual(history.messages, [broadcast]);
  }
  time += 5300;
  const limited = await send(mirror, '两条额度已满');
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'rate_limit');
});
