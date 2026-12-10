'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAdminAuth } = require('../api/_admin-auth');

function request({ method = 'GET', address = '203.0.113.8', headers = {}, body } = {}) {
  return { method, headers, body, socket: { remoteAddress: address } };
}

function responseHarness() {
  return {
    result: null,
    sendJson(_res, status, body, headers = {}) {
      this.result = { status, body, headers };
      return this.result;
    },
  };
}

function sessionOptions(harness, { clientKey = 'client-a', secure = true, readJson = async (req) => req.body } = {}) {
  return {
    clientKey,
    secure,
    headers: { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'" },
    sendJson: harness.sendJson.bind(harness),
    readJson,
  };
}

function cookieFrom(result) {
  const value = result.headers['Set-Cookie'];
  assert.equal(typeof value, 'string');
  return value.split(';', 1)[0];
}

test('either configured credential can create a secure, HttpOnly server-side session', async () => {
  let time = 1_800_000_000_000;
  const auth = createAdminAuth({ tokens: ['primary-key', 'secondary-key'], now: () => time });
  assert.equal(auth.enabled, true);

  for (const password of ['primary-key', 'secondary-key']) {
    const harness = responseHarness();
    const req = request({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '24' },
      body: { password },
    });
    await auth.handleSession(req, {}, sessionOptions(harness, { readJson: async (incoming) => incoming.body }));
    assert.equal(harness.result.status, 200);
    assert.equal(harness.result.body.authenticated, true);
    assert.match(harness.result.headers['Set-Cookie'], /HttpOnly/);
    assert.match(harness.result.headers['Set-Cookie'], /SameSite=Strict/);
    assert.match(harness.result.headers['Set-Cookie'], /Secure/);
    assert.match(harness.result.headers['Set-Cookie'], /Path=\//);
    assert.doesNotMatch(JSON.stringify(harness.result), /primary-key|secondary-key/);

    const cookie = cookieFrom(harness.result);
    assert.equal(auth.hasSession(request({ headers: { cookie } })), true);
    assert.deepEqual(auth.authorize(request({ headers: { cookie } }), `client-${password}`), { status: 200 });
    time += 1;
  }
});

test('logout expires the cookie and invalidates the server-side session', async () => {
  const auth = createAdminAuth({ tokens: ['credential'] });
  const login = responseHarness();
  await auth.handleSession(request({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': '23' },
    body: { password: 'credential' },
  }), {}, sessionOptions(login, { secure: false, readJson: async (incoming) => incoming.body }));
  const cookie = cookieFrom(login.result);

  const logout = responseHarness();
  await auth.handleSession(request({ method: 'DELETE', headers: { cookie } }), {}, sessionOptions(logout, { secure: false }));
  assert.equal(logout.result.status, 200);
  assert.match(logout.result.headers['Set-Cookie'], /Max-Age=0/);
  assert.doesNotMatch(logout.result.headers['Set-Cookie'], /; Secure/);
  assert.equal(auth.hasSession(request({ headers: { cookie } })), false);
});

test('script-compatible Bearer auth accepts either credential without exposing it', () => {
  const auth = createAdminAuth({ tokens: ['primary-key', 'secondary-key'] });
  for (const token of ['primary-key', 'secondary-key']) {
    assert.deepEqual(auth.authorize(request({ headers: { authorization: `Bearer ${token}` } }), 'script-client'), { status: 200 });
  }
});

test('invalid and missing credentials are throttled per client with Retry-After', () => {
  let time = 1_800_000_000_000;
  const auth = createAdminAuth({ tokens: ['valid-key'], now: () => time });
  const missing = request();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    assert.deepEqual(auth.authorize(missing, 'guessed-client'), { status: 401 });
  }
  const limited = auth.authorize(missing, 'guessed-client');
  assert.equal(limited.status, 429);
  assert.ok(limited.retryAfter >= 1);
  assert.deepEqual(auth.authorize(missing, 'different-client'), { status: 401 });

  time += 15 * 60 * 1000;
  assert.deepEqual(auth.authorize(missing, 'guessed-client'), { status: 401 });
});

test('a throttled client cannot use a correct Bearer credential until cooldown ends', () => {
  let time = 1_800_000_000_000;
  const auth = createAdminAuth({ tokens: ['valid-key'], now: () => time });
  const clientKey = 'same-client';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    assert.equal(auth.authorize(request(), clientKey).status, 401);
  }

  const blocked = auth.authorize(request({ headers: { authorization: 'Bearer valid-key' } }), clientKey);
  assert.equal(blocked.status, 429);
  assert.ok(blocked.retryAfter >= 1);

  time += 15 * 60 * 1000;
  assert.deepEqual(auth.authorize(request({ headers: { authorization: 'Bearer valid-key' } }), clientKey), { status: 200 });
});

test('global defense throttles distributed failures and resets after its window', () => {
  let time = 1_800_000_000_000;
  const auth = createAdminAuth({ tokens: ['valid-key'], now: () => time });
  let last;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    last = auth.authorize(request(), `client-${attempt}`);
    assert.equal(last.status, 401);
  }
  const limited = auth.authorize(request(), 'another-client');
  assert.equal(limited.status, 429);
  assert.ok(limited.retryAfter >= 1);
  time += 60 * 1000;
  assert.deepEqual(auth.authorize(request(), 'another-client'), { status: 401 });
});

test('login rejects wrong passwords generically and honors rate limits', async () => {
  const auth = createAdminAuth({ tokens: ['valid-key'] });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const harness = responseHarness();
    await auth.handleSession(request({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '22' },
      body: { password: 'wrong-key' },
    }), {}, sessionOptions(harness, { readJson: async (incoming) => incoming.body }));
    assert.equal(harness.result.status, 401);
    assert.equal(harness.result.body.error, '登录失败，请检查管理密码后重试。');
    assert.doesNotMatch(JSON.stringify(harness.result), /wrong-key|valid-key/);
  }

  const limited = responseHarness();
  await auth.handleSession(request({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': '22' },
    body: { password: 'wrong-key' },
  }), {}, sessionOptions(limited, { readJson: async (incoming) => incoming.body }));
  assert.equal(limited.result.status, 429);
  assert.ok(Number(limited.result.headers['Retry-After']) >= 1);
});

test('login validates media type and body size before invoking the JSON reader', async () => {
  const auth = createAdminAuth({ tokens: ['valid-key'] });
  let readCount = 0;
  const readJson = async () => { readCount += 1; return { password: 'valid-key' }; };

  const media = responseHarness();
  await auth.handleSession(request({ method: 'POST', headers: { 'content-type': 'text/plain' } }), {}, sessionOptions(media, { readJson }));
  assert.equal(media.result.status, 415);
  assert.equal(readCount, 0);

  const size = responseHarness();
  await auth.handleSession(request({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': '2049' },
  }), {}, sessionOptions(size, { readJson }));
  assert.equal(size.result.status, 413);
  assert.equal(readCount, 0);
});

test('password-free authentication is open only for loopback clients', () => {
  const auth = createAdminAuth();
  assert.equal(auth.enabled, false);
  assert.equal(auth.hasSession(request({ address: '127.0.0.1' })), true);
  assert.equal(auth.hasSession(request({ address: '::1' })), true);
  assert.equal(auth.hasSession(request({ address: '203.0.113.8' })), false);
  assert.deepEqual(auth.authorize(request({ address: '127.0.0.1' }), 'local'), { status: 200 });
  assert.deepEqual(auth.authorize(request({ address: '203.0.113.8' }), 'remote'), { status: 401 });
});
