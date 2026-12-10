'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');
const { createTrafficHandler } = require('../api/traffic');

const ROUTE = '/api/traffic';

async function fixture(t, windowMs) {
  const dir = await fs.mkdtemp(path.join(__dirname, '.traffic-test-'));
  assert.equal(path.dirname(dir), __dirname);
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, '.runtime', 'traffic.json');
  let time = 0;
  return {
    filePath,
    advance(ms) { time += ms; },
    async start() {
      const server = http.createServer(createTrafficHandler({ filePath, now: () => time, windowMs }));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      let closing;
      const close = () => closing ||= new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      t.after(close);
      const origin = `http://127.0.0.1:${server.address().port}`;

      async function send({ method = 'GET', route = ROUTE, headers, body } = {}) {
        const response = await new Promise((resolve, reject) => {
          const req = http.request(`${origin}${route}`, { method, headers, agent: false }, (res) => {
            res.setEncoding('utf8');
            let raw = '';
            res.on('data', (chunk) => { raw += chunk; });
            res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw }));
          });
          req.on('error', reject);
          req.setTimeout(5000, () => req.destroy(new Error('Test request timed out')));
          if (Array.isArray(body)) {
            for (const chunk of body) req.write(chunk);
            req.end();
          } else {
            req.end(body);
          }
        });
        return { ...response, data: JSON.parse(response.raw) };
      }

      const jsonHeaders = {
        'Content-Type': 'application/json; charset=UTF-8',
        Origin: origin,
        'Sec-Fetch-Site': 'same-origin',
      };
      function post(pageId, visit, cookie) {
        return send({
          method: 'POST',
          headers: cookie ? { ...jsonHeaders, Cookie: cookie } : jsonHeaders,
          body: JSON.stringify({ pageId, visit }),
        });
      }
      return { origin, send, post, close, jsonHeaders };
    },
  };
}

function assertPrivateResponse(response) {
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.ok(Object.keys(response.headers).every((header) => !header.startsWith('access-control-')));
}

function assertStats(response, online, totalVisits, windowSeconds = 90) {
  assert.equal(response.status, 200);
  assertPrivateResponse(response);
  assert.deepEqual(response.data, { online, totalVisits, windowSeconds });
}

function cookieOf(response) {
  const cookies = response.headers['set-cookie'];
  assert.equal(cookies?.length, 1);
  assert.match(cookies[0], /^traffic_session=[0-9a-f-]{36}; Path=\/api\/traffic; HttpOnly; SameSite=Strict$/);
  return cookies[0].split(';', 1)[0];
}

test('GET is read-only and never sets a cookie or creates storage', async (t) => {
  const f = await fixture(t);
  const api = await f.start();
  const response = await api.send({ route: `${ROUTE}?poll=1`, headers: { Origin: 'https://other.example' } });
  assertStats(response, 0, 0);
  assert.equal(response.headers['set-cookie'], undefined);
  await assert.rejects(fs.stat(path.dirname(f.filePath)), { code: 'ENOENT' });
});

test('concurrent retries, heartbeats and shared-cookie tabs count correctly', async (t) => {
  const f = await fixture(t);
  const api = await f.start();
  const page = randomUUID();
  const responses = await Promise.all([api.post(page, true), api.post(page.toUpperCase(), true)]);
  const cookie = cookieOf(responses[0]);
  for (const response of responses) {
    assertStats(response, 1, 1);
    assert.equal(cookieOf(response), cookie);
  }
  const otherTab = randomUUID();
  const heartbeat = await api.post(otherTab, false, `other=ignored; ${cookie}`);
  assertStats(heartbeat, 1, 1);
  assert.equal(heartbeat.headers['set-cookie'], undefined);
  assertStats(await api.post(otherTab, false, cookie), 1, 1);
  assertStats(await api.post(otherTab, true, cookie), 1, 2);
  assertStats(await api.post(page, true, cookie), 1, 2);
  assert.deepEqual(JSON.parse(await fs.readFile(f.filePath, 'utf8')), { totalVisits: 2 });
});

test('counts separate visible browsers and expires them independently of GET polls', async (t) => {
  const f = await fixture(t, 1000);
  const api = await f.start();
  const pageA = randomUUID();
  const pageB = randomUUID();
  const first = await api.post(pageA, true);
  const second = await api.post(pageB, true);
  const a = cookieOf(first);
  const b = cookieOf(second);
  assert.notEqual(a, b);
  assertStats(first, 1, 1, 1);
  assertStats(second, 2, 2, 1);

  f.advance(700);
  assertStats(await api.send({ headers: { Cookie: a } }), 2, 2, 1);
  assertStats(await api.post(pageB, false, b), 2, 2, 1);
  f.advance(300);
  assertStats(await api.send(), 1, 2, 1);
  assertStats(await api.post(pageB, true, b), 1, 2, 1); // The heartbeat kept B's page UUID in the retry window.
  f.advance(1000);
  assertStats(await api.send(), 0, 2, 1);
  assertStats(await api.post(pageA, false, a), 1, 2, 1);
});

test('serializes concurrent visits and restores only the total on restart', async (t) => {
  const f = await fixture(t);
  const before = await f.start();
  const pages = Array.from({ length: 10 }, () => randomUUID());
  const responses = await Promise.all(pages.map((page) => before.post(page, true)));
  const count = pages.length;
  const totals = responses.map((response) => {
    assertStats(response, response.data.totalVisits, response.data.totalVisits);
    return response.data.totalVisits;
  }).sort((a, b) => a - b);
  assert.deepEqual(totals, pages.map((_, i) => i + 1));
  const persisted = await fs.readFile(f.filePath, 'utf8');
  assert.deepEqual(JSON.parse(persisted), { totalVisits: count });
  assert.deepEqual(await fs.readdir(path.dirname(f.filePath)), ['traffic.json']);
  await before.close();

  const after = await f.start();
  assertStats(await after.send(), 0, count);
  assertStats(await after.post(pages[0], false, cookieOf(responses[0])), 1, count);
  assert.equal(await fs.readFile(f.filePath, 'utf8'), persisted);
  assertStats(await after.post(randomUUID(), true), 2, count + 1);
});

test('rejects hostile origins, non-JSON, invalid messages and oversized bodies without side effects', async (t) => {
  const f = await fixture(t);
  const api = await f.start();
  const pageId = randomUUID();
  const good = JSON.stringify({ pageId, visit: true });
  const padded = good.padEnd(1025);
  const cases = [
    ['foreign origin', 403, { Origin: 'https://other.example' }],
    ['opaque origin', 403, { Origin: 'null' }],
    ['different port', 403, { Origin: 'http://127.0.0.1' }],
    ['untrusted forwarded scheme', 403, {
      Origin: api.origin.replace('http:', 'https:'), 'X-Forwarded-Proto': 'https',
    }],
    ['cross-site fetch metadata', 403, { 'Sec-Fetch-Site': 'cross-site' }],
    ['same-site but different origin', 403, { 'Sec-Fetch-Site': 'same-site' }],
    ['wrong media type', 415, { 'Content-Type': 'text/plain' }],
    ['compressed body', 415, { 'Content-Encoding': 'gzip' }],
    ['malformed JSON', 400, {}, '{'],
    ['invalid UTF-8', 400, {}, Buffer.from([0xff])],
    ['not an object', 400, {}, '[]'],
    ['invalid page ID', 400, {}, JSON.stringify({ pageId: 'not-a-uuid', visit: true })],
    ['missing visit flag', 400, {}, JSON.stringify({ pageId })],
    ['non-boolean visit', 400, {}, JSON.stringify({ pageId, visit: 'true' })],
    ['unexpected field', 400, {}, JSON.stringify({ pageId, visit: true, visitor: 'extra' })],
    ['oversized declared length', 413, { 'Content-Length': padded.length }, padded],
    ['oversized chunked body', 413, {}, [padded.slice(0, 600), padded.slice(600)]],
  ];
  for (const [label, status, headers, body = good] of cases) {
    const response = await api.send({ method: 'POST', headers: { ...api.jsonHeaders, ...headers }, body });
    assert.equal(response.status, status, label);
    assertPrivateResponse(response);
    assert.equal(response.headers['set-cookie'], undefined, label);
    assert.deepEqual(Object.keys(response.data), ['error'], label);
  }
  const preflight = await api.send({ method: 'OPTIONS', headers: { Origin: 'https://other.example' } });
  assert.equal(preflight.status, 405);
  assert.equal(preflight.headers.allow, 'GET, POST');
  assertPrivateResponse(preflight);
  assert.equal((await api.send({ route: `${ROUTE}/extra` })).status, 404);
  assertStats(await api.send(), 0, 0);
  await assert.rejects(fs.stat(f.filePath), { code: 'ENOENT' });

  // Non-browser clients may omit both Origin and Fetch Metadata. A heartbeat alone is not persisted.
  assertStats(await api.send({
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId, visit: false }),
  }), 1, 0);
  await assert.rejects(fs.stat(f.filePath), { code: 'ENOENT' });
});

test('corrupt or invalid storage fails closed and is never overwritten', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(path.dirname(f.filePath));
  const api = await f.start();
  const page = randomUUID();
  for (const corrupt of ['{"totalVisits":700', '{"totalVisits":-1}', '{"visits":700}']) {
    await fs.writeFile(f.filePath, corrupt);
    for (const response of [await api.send(), await api.post(page, true)]) {
      assert.equal(response.status, 503);
      assertPrivateResponse(response);
      assert.deepEqual(response.data, { error: 'Traffic counter unavailable' });
      assert.equal(response.headers['set-cookie'], undefined);
    }
    assert.equal(await fs.readFile(f.filePath, 'utf8'), corrupt);
  }
  await fs.writeFile(f.filePath, '{"totalVisits":700}');
  assertStats(await api.send(), 0, 700);
  assertStats(await api.post(page, true), 1, 701);
});

test('a failed atomic replace leaves no temp file or committed presence and can be retried', async (t) => {
  const f = await fixture(t);
  const api = await f.start();
  const first = await api.post(randomUUID(), true);
  assertStats(first, 1, 1);
  // A directory in place of the destination forces rename to fail on Windows and Unix.
  const contents = await fs.readFile(f.filePath, 'utf8');
  await fs.unlink(f.filePath);
  await fs.mkdir(f.filePath);
  const page = randomUUID();
  assert.equal((await api.post(page, true)).status, 503);
  assertStats(await api.send(), 1, 1);
  assert.deepEqual(await fs.readdir(path.dirname(f.filePath)), ['traffic.json']);
  await fs.rmdir(f.filePath);
  await fs.writeFile(f.filePath, contents);
  assertStats(await api.post(page, true), 2, 2);
});
