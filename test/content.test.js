'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const http = require('node:http');
const { createSiteServers } = require('../server');
const { createContentStore, validateContent } = require('../api/_content');
const { createDashboard } = require('../api/dashboard');
const { content: seed, updatedAt: initialUpdatedAt } = require('../api/content.json');

const put = (body, etag, extra = {}) => ({
  method: 'PUT', headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}), ...extra },
  body: JSON.stringify(body),
});
const auth = { Authorization: 'Bearer this-is-a-test' };

async function listen(server) {
  const bound = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await bound;
  return `http://127.0.0.1:${server.address().port}`;
}

async function createFixture(t, { initialRuntime, ...options } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'test-content-'));
  if (initialRuntime) await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(initialRuntime));
  const dashboard = createDashboard({ fetchGitHub: async () => { throw new Error('offline test'); } });
  const { site, admin } = createSiteServers({ runtimeDir: dir, dashboard, adminToken: 'this-is-a-test', ...options });
  const [publicUrl, adminUrl] = await Promise.all([listen(site), listen(admin)]);
  t.after(async () => {
    await Promise.all([site, admin].map(s => new Promise(resolve => { s.close(resolve); s.closeAllConnections(); })));
    for (const file of await fs.readdir(dir)) await fs.unlink(path.join(dir, file));
    await fs.rmdir(dir);
  });
  return { publicUrl, adminUrl, dir };
}

const defaultHome = { ...seed.home, latestNews: seed.news.slice(0, 2).map(({ id, title }) => ({ id, title, correction: false })) };

test('all public sections come from editorial data, admin and source are not public', async t => {
  const { publicUrl, adminUrl } = await createFixture(t);
  const content = await (await fetch(publicUrl + '/api/content')).json();
  assert.equal(content.updatedAt, initialUpdatedAt);
  assert.deepEqual(Object.keys(content.content), ['home', 'countdown', 'roadmap', 'announcements', 'downloads', 'community']);
  assert.deepEqual(content.content, { ...Object.fromEntries(Object.keys(content.content).map(k => [k, seed[k]])), home: defaultHome });
  assert.equal((await fetch(publicUrl + '/admin/')).status, 404);
  assert.equal((await fetch(publicUrl + '/api/admin/content')).status, 404);
  assert.equal((await fetch(publicUrl + '/api/content.json')).status, 404);
  assert.equal((await fetch(publicUrl + '/.runtime/content.json')).status, 404);
  assert.equal((await fetch(publicUrl + '/data/snapshot.json')).status, 404);
  assert.equal((await fetch(adminUrl + '/api/traffic')).status, 404);
  const cached = await fetch(publicUrl + '/api/content', { headers: { 'If-None-Match': content.revision } });
  assert.equal(cached.status, 304);
  const html = await (await fetch(publicUrl)).text();
  assert.match(html, /assets\/site-content\.js/);
  assert.doesNotMatch(html, /copy-projects|magnet:\?|551580802|1137384629/);
  const dash = await (await fetch(publicUrl + '/api/dashboard')).json();
  assert.ok(dash.stale);
  assert.equal(dash.projects.length, seed.projects.length);
  assert.equal(dash.projects[0].title, seed.projects[0].title);
  assert.ok(dash.projects.every(p => p.progress));
  assert.equal(dash.timeline[0].title, seed.news[0].title);
  assert.equal(dash.timeline[0].id, seed.news[0].id);
  assert.equal(dash.timeline[0].correction, false);
  assert.deepEqual(dash.projects[0].evidence, seed.projects[0].evidence);
});

test('administration authenticates and rejects stale writes, invalid input and foreign origins', async t => {
  const { adminUrl, publicUrl, dir } = await createFixture(t);
  const route = adminUrl + '/api/admin/content';
  assert.equal((await fetch(route)).status, 401);
  assert.equal((await fetch(route, { headers: { ...auth, Origin: 'https://untrusted.example' } })).status, 403);
  const current = await fetch(route, { headers: auth });
  const etag = current.headers.get('etag');
  const base = (await current.json()).content;
  assert.equal((await fetch(route, put(base, undefined, auth))).status, 428);
  assert.equal((await fetch(route, put({ ...base, roadmap: { ...base.roadmap, currentStep: 0 } }, etag, auth))).status, 422);
  const path = route + '/countdown';
  const next = { ...base.countdown, label: '测试更新倒计时' };
  const writes = await Promise.all([fetch(path, put(next, etag, auth)), fetch(path, put(next, etag, auth))]);
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 412]);
  const response = await fetch(publicUrl + '/api/content');
  assert.notEqual(response.headers.get('etag'), etag);
  const updated = await response.json();
  assert.deepEqual(updated.content.countdown, next);
  assert.ok(Date.parse(updated.updatedAt) >= Date.parse(initialUpdatedAt));
  const restarted = createContentStore({ filePath: require('node:path').join(dir, 'content.json') });
  assert.deepEqual(restarted.read('countdown').content, next);
  assert.equal(restarted.read('countdown').updatedAt, updated.updatedAt);
});

test('news and project edits do not depend on GitHub responding', async t => {
  const { adminUrl, publicUrl } = await createFixture(t);
  const route = adminUrl + '/api/admin/content';
  const current = await fetch(route, { headers: auth });
  const { content } = await current.json();
  content.news.unshift({ date: '2026-11-23T01:50:00+08:00', title: '测试新闻' });
  content.projects[0].title = '测试项目';
  content.projects[0].progress = '新的项目进度';
  assert.equal((await fetch(route, put(content, current.headers.get('etag'), auth))).status, 200);
  const dash = await (await fetch(publicUrl + '/api/dashboard')).json();
  assert.equal(dash.timeline[0].title, '测试新闻');
  assert.equal(dash.projects[0].title, '测试项目');
  assert.equal(dash.projects[0].progress, '新的项目进度');
  assert.equal(dash.projects[0].repo, content.projects[0].repo);
  assert.ok(dash.projects[0].github.stars > 0);
});

test('RSS follows editorial news and can be fetched without an account', async t => {
  const { adminUrl, publicUrl } = await createFixture(t, { publicOrigin: 'https://site.tracker.example' });
  const route = publicUrl + '/rss.xml';
  const first = await fetch(route);
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-type'), /^application\/rss\+xml/);
  assert.match(await first.text(), /<atom:link href="https:\/\/site\.tracker\.example\/rss\.xml"/);
  const etag = first.headers.get('etag');
  assert.equal((await fetch(route, { headers: { 'If-None-Match': `W/${etag}` } })).status, 304);
  const head = await fetch(route, { method: 'HEAD' });
  assert.equal(head.headers.get('etag'), etag);
  assert.equal(await head.text(), '');

  const endpoint = adminUrl + '/api/admin/content/news';
  const revision = (await fetch(endpoint, { headers: auth })).headers.get('etag');
  const news = [
    { id: 'test-correction', correction: true, date: '2026-11-24T00:03:00+08:00', title: '新闻 & <标题>', sourceUrl: 'https://news.example/?a=1&b=2' },
    { date: '2026-11-23', title: '未记录具体时间' },
  ];
  const saved = await fetch(endpoint, put(news, revision, auth));
  assert.equal(saved.status, 200);
  const updated = await fetch(route, { headers: { 'If-None-Match': etag } });
  assert.equal(updated.status, 200);
  assert.notEqual(updated.headers.get('etag'), etag);
  const items = (await updated.text()).match(/<item>[\s\S]*?<\/item>/g);
  assert.equal(items.length, 2);
  assert.match(items[0], /新闻 &amp; &lt;标题&gt;/);
  assert.match(items[0], /<link>https:\/\/news\.example\/\?a=1&amp;b=2<\/link>/);
  const guid = createHash('sha256').update(JSON.stringify(['milestone', '', news[0].date, news[0].title, ''])).digest('hex');
  assert.ok(items[0].includes('<guid isPermaLink="false">' + guid + '</guid>'));
  assert.match(items[0], /<pubDate>Mon, 23 Nov 2026 16:03:00 GMT<\/pubDate>/);
  assert.match(items[1], /2026-11-23/);
  assert.match(items[1], /<link>https:\/\/site\.tracker\.example\/#timeline<\/link>/);
  assert.doesNotMatch(items[1], /<pubDate>/);

  news[0].id = 'another-id';
  news[0].correction = false;
  assert.equal((await fetch(endpoint, put(news, saved.headers.get('etag'), auth))).status, 200);
  assert.equal((await fetch(route, { headers: { 'If-None-Match': updated.headers.get('etag') } })).status, 304);
});

test('countdown can be hidden and restored without changing its details', async t => {
  const { adminUrl, publicUrl, dir } = await createFixture(t);
  const endpoint = adminUrl + '/api/admin/content/countdown';
  const initial = await fetch(endpoint, { headers: auth });
  const { content: initialValue } = await initial.json();
  assert.equal(initialValue.enabled, true);
  const disabled = await fetch(endpoint, put({ ...initialValue, enabled: false }, initial.headers.get('etag'), auth));
  assert.equal(disabled.status, 200);
  const publicData = async () => (await (await fetch(publicUrl + '/api/content')).json()).content;
  const hidden = await publicData();
  assert.equal(hidden.countdown.enabled, false);
  assert.deepEqual(hidden.roadmap, seed.roadmap);
  const { enabled, ...details } = initialValue;
  const legacySave = await fetch(endpoint, put(details, disabled.headers.get('etag'), auth));
  assert.equal(legacySave.status, 200);
  assert.equal((await publicData()).countdown.enabled, false);
  assert.equal(createContentStore({ filePath: path.join(dir, 'content.json') }).read('countdown').content.enabled, false);
  const revision = legacySave.headers.get('etag');
  assert.equal((await fetch(endpoint, put({ ...details, enabled: 'false' }, revision, auth))).status, 422);
  assert.equal((await fetch(endpoint, put({ ...details, enabled }, revision, auth))).status, 200);
  assert.deepEqual((await publicData()).countdown, initialValue);
});

test('content validation rejects malformed dates, links and duplicate repositories', () => {
  assert.deepEqual(validateContent(seed), []);
  const value = structuredClone(seed);
  value.countdown.target = '2026-02-31T00:00:00Z';
  value.downloads.items[0].url = 'javascript:alert(0)';
  value.community.groups[0].url = 'https://somewhere.example/';
  value.projects.push({ ...value.projects[0], repo: value.projects[0].repo.toLowerCase() });
  assert.equal(validateContent(value).length, 4);
});

test('site traffic is separate and first browser visit updates two counters', async t => {
  const { publicUrl } = await createFixture(t);
  const route = publicUrl + '/api/traffic';
  const pageId = randomUUID();
  const open = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId, visit: true }) });
  assert.deepEqual(await open.json(), { online: 1, totalVisits: 1, windowSeconds: 90 });
  const stats = await fetch(route);
  assert.deepEqual(await stats.json(), { online: 1, totalVisits: 1, windowSeconds: 90 });
});

function requestWithHost(url, { headers = {}, method = 'GET', data } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: {
      ...headers, ...(data === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }),
    } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('public administration requires a password and the exact HTTPS proxy origin', async t => {
  const origin = 'https://admin.tracker.example';
  assert.throws(() => createSiteServers({ adminOrigin: origin, adminToken: '' }), /ADMIN_TOKEN/);
  const { adminUrl, publicUrl } = await createFixture(t, { adminOrigin: origin });
  const path = adminUrl + '/api/admin/content/home';
  const proxy = { Host: 'admin.tracker.example', 'X-Forwarded-Proto': 'https' };
  const redirect = await requestWithHost(adminUrl + '/admin/', { headers: { ...proxy, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/admin/login');
  const login = await requestWithHost(adminUrl + '/admin/login', { headers: proxy });
  assert.equal(login.status, 200);
  assert.match(login.body, /login\.js/);
  assert.equal(login.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal((await requestWithHost(path, { headers: proxy })).status, 401);
  assert.equal((await requestWithHost(path, { headers: { ...auth, Host: proxy.Host } })).status, 403);
  assert.equal((await requestWithHost(path, { headers: { ...auth, ...proxy, Origin: 'https://untrusted.example' } })).status, 403);
  const current = await requestWithHost(path, { headers: { ...proxy, ...auth, Origin: origin } });
  assert.equal(current.status, 200);
  const next = JSON.stringify({ latestUpdate: '后台更新了首页动态。' });
  const changed = await requestWithHost(path, { method: 'PUT', headers: { ...proxy, ...auth, Origin: origin, 'If-Match': current.headers.etag }, data: next });
  assert.equal(changed.status, 200);
  const visible = await (await fetch(publicUrl + '/api/content')).json();
  assert.deepEqual(visible.content.home, { ...JSON.parse(next), latestNews: defaultHome.latestNews });
  assert.equal(visible.updatedAt, JSON.parse(changed.body).updatedAt);
  assert.equal((await requestWithHost(publicUrl + '/api/admin/content', { headers: { ...proxy, ...auth } })).status, 404);
});

test('both configured admin passwords work on the same HTTPS origin', async t => {
  const origin = 'https://admin.tracker.example';
  const primary = 'fixture-password';
  const secondary = '74263015';
  const { adminUrl } = await createFixture(t, { adminOrigin: origin, adminToken: primary, adminSecondaryToken: secondary });
  const route = adminUrl + '/api/admin/content/home';
  const proxy = { Host: 'admin.tracker.example', 'X-Forwarded-Proto': 'https' };
  for (const [password, status] of [[primary, 200], [secondary, 200], [primary + secondary, 401], ['', 401]]) {
    const headers = password ? { ...proxy, Authorization: 'Bearer ' + password } : proxy;
    assert.equal((await requestWithHost(route, { headers })).status, status);
  }
});


test('admin login uses a secure session cookie for the editor and can sign out', async t => {
  const origin = 'https://admin.tracker.example';
  const { adminUrl, publicUrl } = await createFixture(t, { adminOrigin: origin });
  const sessionUrl = adminUrl + '/api/admin/session';
  const headers = { Host: 'admin.tracker.example', 'X-Forwarded-Proto': 'https', Origin: origin };
  const login = await requestWithHost(sessionUrl, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    data: JSON.stringify({ password: 'this-is-a-test' }),
  });
  assert.equal(login.status, 200);
  const [cookie] = login.headers['set-cookie'];
  for (const attribute of ['HttpOnly', 'SameSite=Strict', 'Secure']) assert.ok(cookie.includes(attribute));
  headers.Cookie = cookie.split(';', 1)[0];
  assert.equal((await requestWithHost(adminUrl + '/admin/', { headers })).status, 200);
  assert.equal((await requestWithHost(adminUrl + '/api/admin/content/home', { headers })).status, 200);
  const logout = await requestWithHost(sessionUrl, { method: 'DELETE', headers });
  assert.equal(logout.status, 200);
  assert.match(logout.headers['set-cookie'][0], /Max-Age=0/);
  assert.equal((await requestWithHost(adminUrl + '/api/admin/content/home', { headers })).status, 401);
  assert.equal((await fetch(publicUrl + '/admin/login')).status, 404);
  assert.equal((await fetch(publicUrl + '/api/admin/session', { method: 'POST' })).status, 404);
});


test('legacy news IDs are deterministic and persisted only on save', async t => {
  const runtime = structuredClone(seed);
  delete runtime.roadmap.playability;
  for (const project of runtime.projects) delete project.evidence;
  const oldNews = { date: '2026-11-22', title: '原来没有 ID 的旧新闻' };
  const hash = createHash('sha256').update(JSON.stringify([oldNews.date, '', oldNews.title, ''])).digest('hex').slice(0, 16);
  const duplicate = oldNews.date + '-' + hash;
  runtime.news = [{ ...oldNews }, { ...oldNews }, { ...oldNews, title: '保留显式 ID 的新闻', id: ' ' + duplicate.toUpperCase() + ' ' }];
  const { adminUrl, publicUrl, dir } = await createFixture(t, { initialRuntime: { content: runtime, updatedAt: initialUpdatedAt } });
  const filePath = path.join(dir, 'content.json');
  const rawBefore = await fs.readFile(filePath, 'utf8');
  const route = adminUrl + '/api/admin/content/news';
  const read = await fetch(route, { headers: auth });
  const { content: canonical } = await read.json();
  const ids = canonical.map(item => item.id);
  assert.deepEqual(ids, [duplicate + '-2', duplicate + '-3', duplicate]);
  assert.deepEqual(createContentStore({ filePath }).read('news').content, canonical);
  assert.equal(await fs.readFile(filePath, 'utf8'), rawBefore);

  const saved = await fetch(route, put(canonical, read.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).updatedAt, initialUpdatedAt);
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')).content.news, canonical);
  assert.equal(createContentStore({ filePath }).read('roadmap').content.playability, undefined);
  const data = (await (await fetch(publicUrl + '/api/content')).json()).content;
  assert.equal(data.roadmap.playability, undefined);
  const dashboard = await (await fetch(publicUrl + '/api/dashboard')).json();
  assert.equal(dashboard.projects[0].evidence, undefined);

  canonical[0].title = '修订后的标题';
  const edited = await fetch(route, put(canonical, saved.headers.get('etag'), auth));
  assert.equal(edited.status, 200);
  assert.deepEqual(createContentStore({ filePath }).read('news').content.map(item => item.id), ids);
});

test('saved playability and evidence survive restart and can be removed', async t => {
  const runtime = structuredClone(seed);
  const playability = { summary: '维护员写入的结论', sourceUrl: 'https://evidence.example/status' };
  const evidence = { tested: '示例已显示画面', level: 'reproduced', sourceUrl: 'https://evidence.example/review' };
  runtime.roadmap.playability = playability;
  runtime.projects[0].evidence = evidence;
  runtime.countdown.enabled = false;
  const { adminUrl, publicUrl, dir } = await createFixture(t, { initialRuntime: { content: runtime, updatedAt: initialUpdatedAt } });
  const storeFile = path.join(dir, 'content.json');
  const publicData = (await (await fetch(publicUrl + '/api/content')).json()).content;
  assert.deepEqual(publicData.roadmap.playability, playability);
  assert.equal(publicData.countdown.enabled, false);
  const { projects } = await (await fetch(publicUrl + '/api/dashboard')).json();
  assert.deepEqual(projects[0].evidence, evidence);
  const route = adminUrl + '/api/admin/content';
  const read = await fetch(route, { headers: auth });
  const { content: draft } = await read.json();
  delete draft.roadmap.playability;
  delete draft.projects[0].evidence;
  assert.equal((await fetch(route, put(draft, read.headers.get('etag'), auth))).status, 200);
  const restarted = createContentStore({ filePath: storeFile }).read().content;
  assert.equal(restarted.roadmap.playability, undefined);
  assert.equal(restarted.projects[0].evidence, undefined);
  assert.equal(restarted.countdown.enabled, false);
});

test('home news projects the requested links and keeps old editorial anchors reachable', async t => {
  const { adminUrl, publicUrl } = await createFixture(t);
  const route = adminUrl + '/api/admin/content';
  const response = await fetch(route, { headers: auth });
  const { content: draft } = await response.json();
  draft.news = [
    { id: '  Archive-Entry  ', date: '2026-09-24', title: '旧新闻' },
    { id: 'Second', date: '2026-11-23T11:23:00+08:00', title: '更正后的内容', correction: true },
    { id: 'recent', date: '2026-11-23T11:24:00+08:00', title: '刚收录的新闻' },
    ...Array.from({ length: 120 }, (_, index) => ({ date: '2026-11-22', title: '新闻条目 ' + index })),
  ];
  const readHome = async () => (await (await fetch(publicUrl + '/api/content')).json()).content.home;
  let saved = await fetch(route, put(draft, response.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  const auto = await readHome();
  assert.deepEqual(auto.latestNews, [
    { id: 'recent', title: '刚收录的新闻', correction: false },
    { id: 'second', title: '更正后的内容', correction: true },
  ]);
  for (const autoNewsCount of [1, 2]) {
    saved = await fetch(route + '/home', put({ ...draft.home, autoNewsCount }, saved.headers.get('etag'), auth));
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).content.autoNewsCount, autoNewsCount);
    assert.deepEqual(await readHome(), { ...auto, latestNews: auto.latestNews.slice(0, autoNewsCount) });
  }
  const { timeline } = await (await fetch(publicUrl + '/api/dashboard')).json();
  assert.equal(timeline.length, draft.news.length);
  assert.equal(timeline.at(-1).id, 'archive-entry');
  assert.equal(timeline[1].kind, 'milestone');
  assert.equal(timeline[1].correction, true);
  const rss = await (await fetch(publicUrl + '/rss.xml')).text();
  assert.equal((rss.match(/<item>/g) || []).length, 100);
  assert.doesNotMatch(rss, /旧新闻/);

  saved = await fetch(route + '/home', put({ ...draft.home, autoNewsCount: 1, newsIds: [' Archive-Entry ', 'SECOND'] }, saved.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).content, { ...draft.home, autoNewsCount: 1, newsIds: ['archive-entry', 'second'] });
  assert.deepEqual(await readHome(), { latestUpdate: draft.home.latestUpdate, latestNews: [
    { id: 'archive-entry', title: '旧新闻', correction: false },
    { id: 'second', title: '更正后的内容', correction: true },
  ] });

  saved = await fetch(route + '/news', put(draft.news.slice(1), saved.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  assert.deepEqual((await readHome()).latestNews, [auto.latestNews[1]]);
  saved = await fetch(route + '/home', put({ ...draft.home, newsIds: [] }, saved.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  assert.deepEqual((await readHome()).latestNews, []);
  saved = await fetch(route + '/home', put(draft.home, saved.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  assert.deepEqual(await readHome(), auto);
});

test('validation checks news IDs, editorial references, corrections, and evidence sources', () => {
  const cases = [
    ['roadmap.playability', c => { c.roadmap.playability = null; }],
    ['roadmap.playability.summary', c => { c.roadmap.playability.summary = '画'.repeat(111); }],
    ['roadmap.playability.sourceUrl', c => { c.roadmap.playability.sourceUrl = 'http://evidence.example/'; }],
    ['projects[1].evidence.tested', c => { c.projects[0].evidence.tested = '画'.repeat(81); }],
    ['projects[1].evidence.level', c => { c.projects[0].evidence.level = 'verified'; }],
    ['projects[1].evidence.blocker', c => { c.projects[0].evidence.blocker = '画'.repeat(151); }],
    ['projects[1].evidence.sourceUrl', c => { c.projects[0].evidence = { tested: '演示', level: 'demonstrated' }; }],
    ['projects[1].evidence.sourceUrl', c => { c.projects[0].evidence = { tested: '复现', level: 'reproduced', sourceUrl: 'http://evidence.example/' }; }],
    ['projects[1].evidence.sourceUrl', c => { c.projects[0].evidence.sourceUrl = 'javascript:0'; }],
    ['news[1].id', c => { c.news[0].id = 'news--item'; }],
    ['news[1].id', c => { c.news[0].id = '-news'; }],
    ['news[1].id', c => { c.news[0].id = 'a'.repeat(65); }],
    ['news[1].id', c => { c.news[0].id = 'news/item'; }],
    ['news[2].id', c => { c.news[1].id = ' ' + c.news[0].id.toUpperCase() + ' '; }],
    ['news[1].correction', c => { c.news[0].correction = 'false'; }],
    ['home.newsIds', c => { c.home.newsIds = ['a', 'b', 'c']; }],
    ['home.newsIds', c => { c.home.newsIds = ['a', 'A']; }],
    ['home.newsIds', c => { c.home.newsIds = ['/news']; }],
    ['home.autoNewsCount', c => { c.home.autoNewsCount = 0; }],
    ['home.autoNewsCount', c => { c.home.autoNewsCount = 3; }],
    ['home.autoNewsCount', c => { c.home.autoNewsCount = '1'; }],
  ];
  for (const [field, edit] of cases) {
    const content = structuredClone(seed);
    edit(content);
    assert.ok(validateContent(content).some(error => error.startsWith(field + '：')), field);
  }
  const content = structuredClone(seed);
  content.news[0].id = 'x'.repeat(64);
  content.home.newsIds = ['removed-news'];
  content.projects[0].evidence = { tested: '有待核对的测试结果', level: 'unverified' };
  content.projects[1].evidence = { tested: '项目方自述的测试结果', level: 'self-reported' };
  assert.deepEqual(validateContent(content), []);
});

const webpPrefix = 'data:image/webp;base64,';
const webpImage = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
const webpAvatar = webpPrefix + webpImage.toString('base64');

function paddedWebpAvatar(bytes) {
  const image = Buffer.alloc(bytes);
  webpImage.copy(image);
  image.writeUInt32LE(bytes - 8, 4);
  image.write('JUNK', webpImage.length, 'ascii');
  image.writeUInt32LE(bytes - webpImage.length - 8, webpImage.length + 4);
  return webpPrefix + image.toString('base64');
}

test('legacy links, configurable buttons and group avatars round-trip through editorial APIs', async t => {
  const legacy = structuredClone(seed);
  delete legacy.countdown.buttons;
  delete legacy.downloads.items[0].channels;
  const { adminUrl, publicUrl, dir } = await createFixture(t, { initialRuntime: { content: legacy, updatedAt: initialUpdatedAt } });
  const publicData = async () => (await (await fetch(publicUrl + '/api/content')).json()).content;
  const old = await publicData();
  assert.equal(old.countdown.officialUrl, legacy.countdown.officialUrl);
  assert.equal(old.countdown.buttons, undefined);
  assert.equal(old.downloads.items[0].url, legacy.downloads.items[0].url);
  assert.equal(old.downloads.items[0].channels, undefined);
  assert.equal(old.community.groups[0].avatar, undefined);

  const route = adminUrl + '/api/admin/content';
  const response = await fetch(route, { headers: auth });
  const { content: draft } = await response.json();
  delete draft.countdown.officialUrl;
  draft.countdown.buttons = [];
  const [item] = draft.downloads.items;
  item.channels = [{ label: '磁力链接', url: item.url }, { label: '镜像', url: 'https://download.example/item' }];
  delete item.url;
  draft.community.groups[0].avatar = webpAvatar;
  assert.equal((await fetch(route, put(draft, response.headers.get('etag')))).status, 401);
  const saved = await fetch(route, put(draft, response.headers.get('etag'), auth));
  assert.equal(saved.status, 200);
  const next = await publicData();
  for (const key of ['countdown', 'downloads', 'community']) assert.deepEqual(next[key], draft[key]);
  const store = createContentStore({ filePath: path.join(dir, 'content.json') });
  assert.equal(store.read('community').content.groups[0].avatar, webpAvatar);
  const policy = (await fetch(adminUrl + '/admin/login')).headers.get('content-security-policy');
  assert.match(policy, /(?:^|; )img-src 'self' data:;/);
  assert.equal((policy.match(/data:/g) || []).length, 1);
});

test('validates button and channel limits and accepts only small WebP group avatars', () => {
  const cases = [
    ['countdown.officialUrl', c => { delete c.countdown.buttons; delete c.countdown.officialUrl; }],
    ['countdown.buttons', c => { c.countdown.buttons = Array(4).fill(c.countdown.buttons[0]); }],
    ['countdown.buttons[1].label', c => { c.countdown.buttons[0].label = '字'.repeat(26); }],
    ['countdown.buttons[1].url', c => { c.countdown.buttons[0].url = 'http://test.example/'; }],
    ['downloads.items[1].channels', c => { c.downloads.items[0].channels = []; }],
    ['downloads.items[1].channels', c => { c.downloads.items[0].channels = Array(13).fill(c.downloads.items[0].channels[0]); }],
    ['downloads.items[1].url', c => { delete c.downloads.items[0].channels; delete c.downloads.items[0].url; }],
    ['downloads.items[1].channels[1].label', c => { c.downloads.items[0].channels[0].label = '字'.repeat(36); }],
    ['downloads.items[1].channels[1].url', c => { c.downloads.items[0].channels[0].url = 'magnet:?xt=urn:btih:invalid'; }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = 'https://avatar.example/image.webp'; }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = webpAvatar.replace('image/webp', 'image/png'); }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = webpAvatar.replace('image/webp', 'image/svg+xml'); }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = webpAvatar.slice(0, -2); }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = webpPrefix + Buffer.from('<svg><script></script></svg>').toString('base64'); }],
    ['community.groups[1].avatar', c => { c.community.groups[0].avatar = paddedWebpAvatar(24 * 1024 + 2); }],
  ];
  for (const [field, edit] of cases) {
    const content = structuredClone(seed);
    edit(content);
    assert.ok(validateContent(content).some(error => error.startsWith(field + '：')), field);
  }
  const content = structuredClone(seed);
  content.countdown.officialUrl = '';
  content.countdown.buttons = Array(3).fill({ label: '字'.repeat(25), url: 'https://test.example/' });
  content.downloads.items[0].channels = Array(12).fill({ label: '字'.repeat(35), url: 'https://test.example/' });
  content.community.groups[0].avatar = paddedWebpAvatar(24 * 1024);
  assert.deepEqual(validateContent(content), []);
});
