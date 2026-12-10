'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createMirrorTraffic } = require('../api/_traffic-mirror');

const url = 'http://hk.example.test/api/traffic';
const local = Object.freeze({ online: 3, totalVisits: 40, windowSeconds: 90 });
const hk = Object.freeze({ online: 5, totalVisits: 12, windowSeconds: 120 });
const merged = (online, totalVisits) => ({ ...local, online, totalVisits });
const reply = (report = hk, init) => new Response(JSON.stringify(report), init);

async function cachePath(t) {
  const root = await fs.realpath(path.join(__dirname, '..'));
  const preview = path.join(root, '.preview');
  await fs.mkdir(preview, { recursive: true });
  assert.equal(await fs.realpath(preview), preview);
  const dir = await fs.mkdtemp(path.join(preview, 'traffic-mirror-test-'));
  t.after(async () => {
    assert.equal(path.dirname(await fs.realpath(dir)), preview);
    await fs.rm(dir, { recursive: true, force: true });
  });
  return path.join(dir, '.runtime', 'traffic-mirror.json');
}

async function readCache(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

test('only polling hits HK; online expires but its visits survive outages and restart', async t => {
  const filePath = await cachePath(t);
  let time = 0;
  let offline = false;
  const requests = [];
  const options = {
    url, filePath, now: () => time,
    async fetchImpl(address, init) {
      requests.push({ address, init });
      if (offline) throw new Error('HK unavailable');
      return reply();
    },
  };
  const mirror = createMirrorTraffic(options);

  assert.deepEqual(mirror.merge(local), local);
  assert.equal(requests.length, 0);
  await mirror.refresh();
  assert.deepEqual(mirror.merge(local), merged(8, 52));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].address, url);
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(requests[0].init.credentials, 'omit');
  assert.equal(requests[0].init.redirect, 'error');
  assert.equal(new Headers(requests[0].init.headers).has('cookie'), false);
  assert.deepEqual(await readCache(filePath), { totalVisits: 12 });

  offline = true;
  time = 44_999;
  await mirror.refresh();
  assert.deepEqual(mirror.merge(local), merged(8, 52));
  time = 45_000;
  assert.deepEqual(mirror.merge(local), merged(3, 52));

  const restarted = createMirrorTraffic(options);
  assert.deepEqual(restarted.merge(local), merged(3, 52));
  assert.equal(requests.length, 2);
  await restarted.refresh();
  assert.deepEqual(restarted.merge(local), merged(3, 52));
});

test('only exact HTTP(S) traffic URLs are allowed', async t => {
  const filePath = await cachePath(t);
  for (const invalid of [
    '/api/traffic',
    'ftp://hk.example.test/api/traffic',
    'https://user:pass@hk.example.test/api/traffic',
    'https://@hk.example.test/api/traffic',
    'https://hk.example.test/api/traffic/',
    'https://hk.example.test/API/traffic',
    'https://hk.example.test/alias/../api/traffic',
    `${url}?v=1`, `${url}?`, `${url}#traffic`, `${url}#`,
  ]) {
    assert.throws(() => createMirrorTraffic({ url: invalid, filePath }), TypeError, invalid);
  }
  assert.doesNotThrow(() => createMirrorTraffic({ url: 'https://hk.example.test:8443/api/traffic', filePath }));
});

test('failed, malformed, and oversized replies never replace good data', async t => {
  const filePath = await cachePath(t);
  let respond = () => reply();
  const mirror = createMirrorTraffic({ url, filePath, fetchImpl: () => respond() });
  const changed = { ...hk, online: 9, totalVisits: 99 };
  const encoder = new TextEncoder();
  await mirror.refresh();

  for (const [label, makeResponse] of [
    ['HTTP failure', () => reply(changed, { status: 503 })],
    ['redirect', () => reply(changed, { status: 302, headers: { Location: `${url}?redirected` } })],
    ['invalid JSON', () => new Response('{"online":')],
    ['negative online', () => reply({ ...changed, online: -1 })],
    ['unsafe visits', () => reply({ ...changed, totalVisits: Number.MAX_SAFE_INTEGER + 1 })],
    ['fractional window', () => reply({ ...changed, windowSeconds: 0.5 })],
    ['zero window', () => reply({ ...changed, windowSeconds: 0 })],
    ['missing field', () => reply({ online: 0, totalVisits: 0 })],
    ['oversized declared length', () => reply(changed, { headers: { 'Content-Length': '1048576' } })],
    ['oversized chunked body', () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(JSON.stringify(changed)));
        for (let i = 0; i < 4; i++) controller.enqueue(encoder.encode(' '.repeat(512)));
        controller.close();
      },
    }))],
  ]) {
    respond = makeResponse;
    await mirror.refresh();
    assert.deepEqual(mirror.merge(local), merged(8, 52), label);
  }
  assert.deepEqual(await readCache(filePath), { totalVisits: 12 });
});

test('a stalled body times out without losing data or leaking late errors', { timeout: 2_000 }, async t => {
  const filePath = await cachePath(t);
  let attempt = 0;
  let stalledSignal;
  let stalledBody;
  const mirror = createMirrorTraffic({
    url, filePath, timeoutMs: 30,
    fetchImpl(_address, { signal }) {
      attempt++;
      if (attempt === 1) return reply();
      if (attempt === 3) return reply({ ...hk, online: 6, totalVisits: 15 });
      stalledSignal = signal;
      return new Response(new ReadableStream({
        start(controller) {
          stalledBody = controller;
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ ...hk, totalVisits: 999 })));
        },
      }));
    },
  });

  await mirror.refresh();
  await mirror.refresh();
  assert.equal(stalledSignal.aborted, true);
  assert.deepEqual(mirror.merge(local), merged(8, 52));
  await mirror.refresh();
  stalledBody.error(new Error('late body error'));
  await delay(0);
  assert.deepEqual(mirror.merge(local), merged(9, 55));
  assert.deepEqual(await readCache(filePath), { totalVisits: 15 });
});

test('background and manual refreshes share one poll; stop cancels it and prevents more polls', { timeout: 3_000 }, async t => {
  const filePath = await cachePath(t);
  let calls = 0;
  let signal;
  const mirror = createMirrorTraffic({
    url, filePath, pollIntervalMs: 5,
    fetchImpl(_address, init) {
      signal = init.signal;
      if (++calls === 1) return reply();
      return new Promise(() => {});
    },
  });
  t.after(() => mirror.stop());

  mirror.start();
  mirror.start();
  const initial = mirror.refresh();
  assert.equal(mirror.refresh(), initial);
  await initial;
  await delay(40);
  assert.equal(calls, 2);
  const stalled = mirror.refresh();
  assert.deepEqual(mirror.merge(local), merged(8, 52));
  mirror.stop();
  await stalled;
  assert.equal(signal.aborted, true);
  await delay(25);
  assert.equal(calls, 2);
});

test('corrupt cache and failed file replacement are recoverable without discarding memory', async t => {
  const filePath = await cachePath(t);
  const dir = path.dirname(filePath);
  await fs.mkdir(dir);
  await fs.writeFile(filePath, 'not json');
  let report = hk;
  const mirror = createMirrorTraffic({ url, filePath, fetchImpl: () => reply(report) });
  assert.deepEqual(mirror.merge(local), local);
  await mirror.refresh();
  assert.deepEqual(await readCache(filePath), { totalVisits: 12 });

  await fs.unlink(filePath);
  await fs.mkdir(filePath); // Force the atomic replacement to fail.
  report = { ...hk, totalVisits: 17 };
  await mirror.refresh();
  assert.deepEqual(mirror.merge(local), merged(8, 57));
  assert.deepEqual(await fs.readdir(dir), [path.basename(filePath)]);

  await fs.rmdir(filePath);
  await mirror.refresh(); // The same upstream count still needs to be written.
  assert.deepEqual(await readCache(filePath), { totalVisits: 17 });
  assert.deepEqual(await fs.readdir(dir), [path.basename(filePath)]);
});

test('valid counts that overflow on addition saturate at the safe integer cap', async t => {
  const max = Number.MAX_SAFE_INTEGER;
  const mirror = createMirrorTraffic({
    url, filePath: await cachePath(t),
    fetchImpl: () => reply({ online: max, totalVisits: max, windowSeconds: 90 }),
  });
  await mirror.refresh();
  assert.deepEqual(mirror.merge(local), merged(max, max));
});

const streamRoute = '/api/traffic/events?scope=local';
const fallbackRoute = '/api/traffic?scope=local';
const localScope = { 'X-Traffic-Scope': 'local' };
const streamHeaders = { ...localScope, 'Content-Type': 'text/event-stream; charset=utf-8' };
const event = report => `data: ${JSON.stringify(report)}\n\n`;

function fakeStream(headers = streamHeaders) {
  let writer;
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { writer = controller; },
    cancel() { cancelled = true; },
  });
  return {
    reply: new Response(body, { headers }),
    send(text) { writer.enqueue(Buffer.from(text)); },
    get cancelled() { return cancelled; },
  };
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 2_500;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, message);
    await delay(10);
  }
}

test('stream snapshots notify subscribers and renew freshness, including unchanged repeats', { timeout: 5_000 }, async t => {
  let mirror;
  t.after(() => mirror?.stop());
  const filePath = await cachePath(t);
  const stream = fakeStream();
  const requests = [];
  let time = 0;
  mirror = createMirrorTraffic({
    url, filePath, realtime: true, now: () => time,
    fetchImpl(address, init) {
      requests.push({ address, init });
      return stream.reply;
    },
  });
  const updates = [];
  const unsubscribe = mirror.subscribe(() => updates.push(mirror.merge(local)));
  assert.equal(mirror.isFresh(), false);
  mirror.start();
  mirror.start();
  stream.send(': ping\r');
  stream.send('\n\r\nda');
  stream.send(`ta: ${JSON.stringify(hk)}\r\n`);
  await delay(0);
  assert.deepEqual(updates, []);
  stream.send('\r\n');
  await waitFor(() => updates.length === 1, 'first complete stream snapshot was not published');
  assert.deepEqual(updates, [merged(8, 52)]);
  assert.equal(mirror.isFresh(), true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].address, `${new URL(url).origin}${streamRoute}`);
  assert.equal(requests[0].init.redirect, 'error');
  assert.equal(requests[0].init.credentials, 'omit');

  time = 10_000;
  stream.send(event(hk) + event({ ...hk, online: -1 }) + 'data: invalid\n\n' +
    `data: ${JSON.stringify({ ...hk, totalVisits: 999 })}\ndata: ${JSON.stringify(hk)}\n\n`);
  await delay(0);
  assert.deepEqual(updates, [merged(8, 52)]);
  time = 45_000;
  assert.equal(mirror.isFresh(), true, 'the repeated snapshot renewed freshness');
  stream.send(': keepalive\n\n');
  await delay(0);
  time = 55_000;
  assert.equal(mirror.isFresh(), false, 'a comment ping did not renew snapshot freshness');
  assert.deepEqual(mirror.merge(local), merged(3, 52));

  stream.send(event(hk) + event({ ...hk, online: 6, totalVisits: 16 }) +
    event({ ...hk, online: 7, totalVisits: 20 }));
  await waitFor(() => updates.length === 4, 'new stream snapshots were not published');
  assert.deepEqual(updates, [merged(8, 52), merged(8, 52), merged(9, 56), merged(10, 60)]);
  await mirror.refresh();
  assert.deepEqual(await readCache(filePath), { totalVisits: 20 });
  assert.deepEqual(await fs.readdir(path.dirname(filePath)), [path.basename(filePath)]);

  unsubscribe();
  stream.send(event({ ...hk, online: 0, totalVisits: 20 }));
  await waitFor(() => mirror.merge(local).online === 3, 'snapshot after unsubscribe was not applied');
  assert.equal(updates.length, 4);
  assert.equal(requests.length, 1);
  mirror.stop();
  assert.equal(stream.cancelled, true);
  assert.equal(requests[0].init.signal.aborted, true);
});

test('disconnect polls scoped local traffic until SSE resumes and wins over a pending poll', { timeout: 6_000 }, async t => {
  let mirror;
  t.after(() => mirror?.stop());
  const filePath = await cachePath(t);
  const streams = [];
  const polls = [];
  const fallback = { ...hk, online: 2, totalVisits: 14 };
  const resumed = { ...hk, online: 6, totalVisits: 16 };
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request);
    if (request.url === streamRoute) {
      streams.push(response);
      response.writeHead(200, streamHeaders).flushHeaders();
    } else if (request.url === fallbackRoute) {
      polls.push(response);
      if (polls.length === 1) {
        response.end(JSON.stringify({ ...hk, totalVisits: 999 })); // Old peers may reply with aggregate counts.
      } else if (polls.length === 2) {
        response.writeHead(200, localScope).end(JSON.stringify(fallback));
      }
    } else {
      response.writeHead(404).end();
    }
  });
  t.after(() => {
    const closed = new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    server.closeAllConnections?.();
    return closed;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  mirror = createMirrorTraffic({
    url: `http://127.0.0.1:${server.address().port}/api/traffic`, filePath,
    realtime: true, pollIntervalMs: 40,
  });
  const updates = [];
  mirror.subscribe(() => updates.push(mirror.merge(local)));
  mirror.start();
  await waitFor(() => streams.length === 1, 'collector did not open its first stream');
  streams[0].write(event(hk));
  await waitFor(() => updates.length === 1, 'collector did not read its first stream');
  assert.equal(polls.length, 0);
  streams[0].end();

  await waitFor(() => polls.length === 3, 'collector did not start polling after disconnect');
  assert.deepEqual(updates, [merged(8, 52), merged(5, 54)]);
  const oldPoll = mirror.refresh();
  await waitFor(() => streams.length === 2, 'collector did not reconnect');
  streams[1].write(event(resumed));
  await waitFor(() => updates.length === 3, 'collector did not read its resumed stream');
  polls[2].writeHead(200, localScope).end(JSON.stringify({ ...hk, online: 20, totalVisits: 777 }));
  await oldPoll;
  await mirror.refresh();
  assert.deepEqual(updates, [merged(8, 52), merged(5, 54), merged(9, 56)]);
  assert.deepEqual(mirror.merge(local), merged(9, 56));
  assert.deepEqual(await readCache(filePath), { totalVisits: 16 });
  await delay(100);
  assert.equal(polls.length, 3);
  assert.equal(streams.length, 2);
  assert.equal(requests.find(request => request.url === streamRoute).headers.accept, 'text/event-stream');
  for (const request of requests) {
    assert.ok([streamRoute, fallbackRoute].includes(request.url));
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.origin, undefined);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.authorization, undefined);
  }
  mirror.stop();
  await waitFor(() => streams[1].destroyed, 'stop did not close the active stream');
});

test('unscoped, oversized and stalled streams are cancelled before falling back', { timeout: 5_000 }, async t => {
  for (const [name, headers, text] of [
    ['missing scope', { 'Content-Type': 'text/event-stream' }, event(hk)],
    ['oversized snapshot', streamHeaders, `data: ${JSON.stringify(hk)}${' '.repeat(1024)}\n\n`],
    ['oversized chunk', streamHeaders, ':'.repeat(64 * 1024 + 1)],
    ['stalled setup', streamHeaders, ': ping\n\n'],
  ]) {
    await t.test(name, async t => {
      let mirror;
      t.after(() => mirror?.stop());
      const filePath = await cachePath(t);
      const stream = fakeStream(headers);
      let signal;
      let fallbackPolls = 0;
      mirror = createMirrorTraffic({
        url, filePath, realtime: true, timeoutMs: 60,
        fetchImpl(address, init) {
          if (address.endsWith(streamRoute)) {
            signal = init.signal;
            return stream.reply;
          }
          fallbackPolls++;
          return reply(hk, { headers: { 'X-Traffic-Scope': 'combined' } });
        },
      });
      mirror.start();
      stream.send(text);
      await waitFor(() => fallbackPolls === 1, 'collector did not switch to polling');
      await mirror.refresh();
      assert.equal(signal.aborted, true);
      assert.equal(stream.cancelled, true);
      assert.equal(mirror.isFresh(), false);
      assert.deepEqual(mirror.merge(local), local);
    });
  }
});
