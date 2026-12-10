'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const app = read('app.js').replace(/  if \(document\.readyState === 'loading'\)[\s\S]*?\}\)\(\);\s*$/,
  '  window.testPushTime = { lastPushLabel, lastPushTime };\n})();');
const dictionary = read('assets/i18n-home.js');
const local = (year, month, day, hour = 23, minute = 0) => new Date(year, month - 1, day, hour, minute);

function formatter(locale, now = local(2026, 1, 15, 0, 4)) {
  let messages;
  const window = { SiteI18n: { locale,
    register(value) { messages = value; },
    t(key, fallback) { return messages[key]?.[{ en: 0, ja: 1 }[locale]] ?? fallback; },
  } };
  // Construct with local civil time. Simulate DST midnight separately via the test runner's TZ.
  class Clock extends Date {
    constructor(value = now.getTime()) { super(value); }
    static now() { return now.getTime(); }
  }
  const context = vm.createContext({ window, Date: Clock });
  vm.runInContext(dictionary, context);
  vm.runInContext(app, context);
  return window.testPushTime;
}

test('push time uses the local calendar, including midnight and crossing the year', () => {
  const now = local(2026, 1, 15, 0, 4);
  const { lastPushLabel } = formatter('zh-CN', now);
  const cases = [
    [local(2026, 1, 15, 0, 3), '00:03'],
    [local(2026, 1, 14), '昨日 23:00'],
    [local(2026, 1, 12), '周一 23:00'],
    [local(2026, 1, 9), '周五 23:00'],
    [local(2026, 1, 8), '1.8 23:00'],
    [local(2025, 12, 30), '12.30 23:00'],
    [local(2025, 1, 15), '很久以前'],
  ];
  for (const [pushedAt, label] of cases) assert.equal(lastPushLabel(pushedAt, now), label);
  assert.equal(lastPushLabel(local(2026, 1, 10), local(2026, 1, 18)), '1.10 23:00');
});

test('a 23-hour day still counts as a full local calendar day', () => {
  const now = local(2026, 3, 9, 0, 4);
  const { lastPushLabel } = formatter('en', now);
  assert.equal(lastPushLabel(local(2026, 3, 8, 0, 15), now), 'Yesterday 00:15');
  assert.equal(lastPushLabel(local(2026, 3, 7, 23), now), 'Sat 23:00');
});

for (const [locale, weekday, yesterday, historical] of [
  ['zh-CN', '周一', '昨日', '很久以前'], ['zh-Hant', '週一', '昨日', '很久以前'],
  ['en', 'Mon', 'Yesterday', 'Long ago'], ['ja', '月曜日', '昨日', 'かなり前'],
]) {
  test(`${locale} renders localized time labels with an exact machine-readable timestamp`, () => {
    const now = local(2026, 1, 15, 0, 4);
    const { lastPushTime } = formatter(locale, now);
    const sample = local(2026, 1, 12).toISOString();
    assert.equal(lastPushTime(sample).match(/datetime="([^"]*)"/)[1], sample);
    assert.match(lastPushTime(sample), / title="[^"]*2026[^"]*"/);
    assert.ok(lastPushTime(sample).endsWith(`>${weekday} 23:00</time>`));
    assert.ok(lastPushTime(local(2026, 1, 14).toISOString()).endsWith(`>${yesterday} 23:00</time>`));
    assert.ok(lastPushTime(local(2025, 1, 15).toISOString()).endsWith(`>${historical}</time>`));
    assert.equal(lastPushTime(null), '—');
    assert.equal(lastPushTime('invalid-date'), '—');
  });
}
