'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { createTrafficHistory } = require('../api/_traffic-history');

const BASE = 1_800_000_000_000;
const INTERVAL_MS = 120_000;
const WINDOW_MS = 21_600_000;
const snapshot = { online: 2, totalVisits: 17, windowSeconds: 90 };
const point = time => ({ time, online: snapshot.online, totalVisits: snapshot.totalVisits });

async function fixture(t) {
  const root = await fs.realpath(path.join(__dirname, '..'));
  const preview = path.join(root, '.preview');
  await fs.mkdir(preview, { recursive: true });
  assert.equal(await fs.realpath(preview), preview);
  const dir = await fs.mkdtemp(path.join(preview, 'traffic-history-test-'));
  const filePath = path.join(dir, 'traffic-history.json');
  let time = BASE;
  const histories = [];
  t.after(async () => {
    await Promise.all(histories.map(history => history.stop()));
    assert.equal(path.dirname(await fs.realpath(dir)), preview);
    await fs.rm(dir, { recursive: true, force: true });
  });
  return {
    filePath,
    advance(ms) { time += ms; },
    create(getSnapshot = () => snapshot, options = {}) {
      const history = createTrafficHistory({ filePath, getSnapshot, now: () => time, ...options });
      histories.push(history);
      return history;
    },
  };
}

test('read clips the rolling six hours even while idle, and later writes drop expired points', async t => {
  const f = await fixture(t);
  const history = f.create();
  await history.sample();
  f.advance(INTERVAL_MS);
  await history.sample();
  f.advance(WINDOW_MS - INTERVAL_MS);
  await history.sample();

  const atBoundary = history.read();
  assert.deepEqual(atBoundary, {
    windowSeconds: 21_600,
    sampleSeconds: 120,
    asOf: BASE + WINDOW_MS,
    points: [point(BASE), point(BASE + INTERVAL_MS), point(BASE + WINDOW_MS)],
  });
  atBoundary.points[1].online = 999;
  f.advance(1);
  assert.deepEqual(history.read().points, [point(BASE + INTERVAL_MS), point(BASE + WINDOW_MS)]);

  f.advance(INTERVAL_MS);
  await history.sample();
  const persisted = JSON.parse(await fs.readFile(f.filePath, 'utf8'));
  assert.deepEqual(persisted.points, [point(BASE + WINDOW_MS), point(BASE + WINDOW_MS + INTERVAL_MS + 1)]);
});

test('failed snapshots and invalid counts leave gaps with real timestamps', async t => {
  const f = await fixture(t);
  const snapshots = [
    () => snapshot,
    () => { throw new Error('snapshot unavailable'); },
    async () => { throw new Error('snapshot rejected'); },
    () => ({ ...snapshot, online: -1 }),
    () => ({ ...snapshot, totalVisits: Number.MAX_SAFE_INTEGER + 1 }),
    () => snapshot,
  ];
  const history = f.create(() => snapshots.shift()());
  await history.sample();
  for (let i = 0; i < 4; i++) {
    f.advance(INTERVAL_MS);
    await history.sample();
    assert.deepEqual(history.read().points, [point(BASE)]);
  }
  f.advance(INTERVAL_MS + 137);
  await history.sample();
  assert.deepEqual(history.read().points, [point(BASE), point(BASE + 5 * INTERVAL_MS + 137)]);
});

test('a restart restores its points and skips samples less than one interval apart', async t => {
  const f = await fixture(t);
  await f.create().sample();
  f.advance(INTERVAL_MS - 1);
  let calls = 0;
  const restarted = f.create(() => {
    calls++;
    return snapshot;
  });
  assert.deepEqual(restarted.read().points, [point(BASE)]);
  await restarted.sample();
  assert.equal(calls, 0);

  f.advance(1);
  await restarted.sample();
  await restarted.sample();
  assert.equal(calls, 1);
  assert.deepEqual(restarted.read().points, [point(BASE), point(BASE + INTERVAL_MS)]);
});

test('concurrent samples share a single asynchronous snapshot', async t => {
  const f = await fixture(t);
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const history = f.create(() => {
    calls++;
    return response;
  });

  const first = history.sample();
  await Promise.resolve();
  f.advance(INTERVAL_MS);
  const second = history.sample();
  finish(snapshot);
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.deepEqual(history.read().points, [point(BASE)]);
});

test('start samples in the background and stop clears the schedule', async t => {
  const f = await fixture(t);
  const intervalMs = 25;
  let calls = 0;
  let sawSecond;
  const second = new Promise(resolve => { sawSecond = resolve; });
  const history = f.create(() => {
    if (++calls === 2) sawSecond();
    return snapshot;
  }, { now: Date.now, intervalMs });

  history.start();
  history.start();
  let deadline;
  try {
    await Promise.resolve();
    assert.equal(calls, 1);
    await Promise.race([second, new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('background sampling timed out')), 3000);
    })]);
    await history.sample(); // Wait for the second observation to finish persisting.
  } finally {
    clearTimeout(deadline);
    await history.stop();
  }
  const { sampleSeconds, points } = history.read();
  assert.equal(sampleSeconds, intervalMs / 1000);
  assert.equal(points.length, 2);
  assert.ok(points[1].time - points[0].time >= intervalMs);
  await wait(intervalMs * 3);
  assert.equal(calls, 2);
});

test('oversized or corrupt state is ignored and rebuilt on the next sample', async t => {
  const f = await fixture(t);
  const oversized = JSON.stringify({ points: [point(BASE - INTERVAL_MS)] }) + ' '.repeat(64 * 1024);
  for (const contents of [oversized, '{invalid json']) {
    await fs.writeFile(f.filePath, contents);
    const history = f.create();
    assert.deepEqual(history.read().points, []);
    await history.sample();
    assert.deepEqual(f.create().read().points, [point(BASE)]);
  }
});

test('restored history keeps only the newest 181 valid, distinct points at a faster cadence', async t => {
  const f = await fixture(t);
  const intervalMs = 1000;
  const stored = Array.from({ length: 200 }, (_, i) => point(BASE - (200 - i) * intervalMs));
  await fs.writeFile(f.filePath, JSON.stringify({ points: [
    point(BASE + 1000),
    { ...point(BASE - 1), online: 2.5 },
    point(BASE - WINDOW_MS - 1),
    ...stored.slice().reverse(),
    stored.at(-1),
  ] }));
  const history = f.create(undefined, { intervalMs });
  assert.deepEqual(history.read().points, stored.slice(-181));

  await history.sample();
  const expected = [...stored.slice(-180), point(BASE)];
  assert.deepEqual(history.read().points, expected);
  assert.deepEqual(JSON.parse(await fs.readFile(f.filePath, 'utf8')).points, expected);
});

test('a failed atomic write keeps the in-memory sample and the next save recovers it', async t => {
  const f = await fixture(t);
  await fs.mkdir(f.filePath); // A file cannot replace this directory.
  const history = f.create();
  await history.sample();
  assert.deepEqual(history.read().points, [point(BASE)]);
  assert.deepEqual(await fs.readdir(path.dirname(f.filePath)), [path.basename(f.filePath)]);

  await fs.rmdir(f.filePath);
  f.advance(INTERVAL_MS);
  await history.sample();
  assert.deepEqual(f.create().read().points, [point(BASE), point(BASE + INTERVAL_MS)]);
});
