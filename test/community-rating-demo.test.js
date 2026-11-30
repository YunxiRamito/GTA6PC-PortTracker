'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { createSiteServer } = require('../server');
const { createDemoServer } = require('../preview');

for (const [mode, create] of [['site', createSiteServer], ['preview', createDemoServer]]) {
  test(`${mode} publishes the demo page and assets without a community ratings API`, async t => {
    const preview = path.resolve(__dirname, '../.preview');
    await fs.mkdir(preview, { recursive: true });
    assert.equal(await fs.realpath(preview), preview);
    const runtimeDir = mode === 'site' && await fs.mkdtemp(path.join(preview, 'rating-route-'));
    const server = create({ runtimeDir, liveGitHub: false, githubToken: '' });
    t.after(async () => {
      try {
        await server.closeDanmaku?.();
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
      } finally {
        if (runtimeDir) await fs.rm(runtimeDir, { recursive: true, force: true });
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const get = pathname => fetch(origin + pathname, { redirect: 'manual' });
    const home = await get('/?lang=en');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /id="community-self-rating"[\s\S]*?href="\/community-rating\/"/);
    for (const route of ['/community-rating', '/community-rating/', '/community-rating.html']) {
      const result = await get(route + '?lang=ja&projectId=demo-workshop%2Fframe-lab');
      assert.equal(result.status, 200, route);
      const page = await result.text();
      assert.match(page, /id="communityRatingParticipation"[\s\S]*id="communityRatingForm"[\s\S]*id="communityRatingUnrated"/);
      assert.match(page, /id="communityRatingProject" type="hidden"/);
      assert.match(page, /href="\/#community-self-rating"/);
    }
    const script = await get('/assets/community-ratings.js');
    assert.equal(script.status, 200);
    const js = await script.text();
    assert.match(js, /localStorage\.setItem/);
    assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|\/api\//);
    assert.equal((await get('/assets/community-ratings.css')).status, 200);
    assert.equal((await get('/api/community-ratings')).status, 404);
    assert.notEqual((await get('/api/admin/community-ratings')).status, 200);
  });
}

const client = readFileSync(path.join(__dirname, '../assets/community-ratings.js'), 'utf8');
const aurora = 'demo-workshop/aurora-runner';
const frame = 'demo-workshop/frame-lab';
const shader = 'demo-workshop/shader-notebook';
const input = 'demo-workshop/input-garden';
const atlas = 'demo-workshop/archive-atlas';
const ballotKey = repo => 'port-tracker:rating-demo:' + repo;

function runDemo({ deepLink, data = new Map(), dashboard = false, failWrite = false } = {}) {
  const makeNode = () => {
    const handlers = new Map();
    return {
      children: [], dataset: {}, style: {}, value: '', textContent: '', attributes: new Map(),
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes.set(name, value); },
      addEventListener(name, handler) { handlers.set(name, handler); },
      fire(name) {
        let prevented = false;
        handlers.get(name)?.({ preventDefault() { prevented = true; } });
        return prevented;
      },
      focus() { this.focused = true; },
    };
  };
  const keys = dashboard ? ['Leaderboard'] : ['Form', 'Participation', 'Unrated', 'SelectedRepo', 'Project', 'Visuals', 'Framerate', 'Stability', 'SaveStatus'];
  const nodes = Object.fromEntries(keys.map(key => [key, { ...makeNode(), id: 'communityRating' + key }]));
  if (nodes.Form) {
    const outputs = new Map();
    nodes.Form.querySelector = selector => {
      if (!outputs.has(selector)) outputs.set(selector, makeNode());
      return outputs.get(selector);
    };
    nodes.Participation.querySelectorAll = () => nodes.Participation.children.map(row => row.children[0]);
  }
  const location = new URL('http://127.0.0.1:8787/community-rating/');
  if (deepLink) location.searchParams.set('projectId', deepLink);
  const writes = [];
  runInNewContext(client, {
    URL, location, document: { createElement: makeNode, getElementById: id => nodes[id.replace('communityRating', '')] },
    window: {
      SiteI18n: { t: (_, fallback, values = {}) => fallback.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match), url: url => url },
      localStorage: {
        getItem: key => data.get(key) ?? null,
        setItem(key, value) {
          if (failWrite) throw new Error('Storage unavailable');
          writes.push([key, value]);
          data.set(key, value);
        },
      },
    },
  });
  const buttonFor = repo => nodes.Participation.querySelectorAll().find(button => button.dataset.repo === repo);
  return {
    ...nodes, writes,
    directory: () => nodes.Participation.querySelectorAll().map(button => [button.dataset.repo, button.children[1].textContent]),
    options: () => nodes.Unrated.children.map(option => option.value).filter(Boolean),
    isSelected: repo => buttonFor(repo).attributes.get('aria-pressed') === 'true',
    chooseRated: repo => buttonFor(repo).fire('click'),
    chooseUnrated(repo) { nodes.Unrated.value = repo; nodes.Unrated.fire('change'); },
  };
}

test('rating demo sorts seeded participation, supports deep links and switches repositories without writing', () => {
  const ui = runDemo();
  assert.deepEqual(ui.directory(), [[aurora, '12人'], [frame, '8人'], [shader, '5人']]);
  assert.deepEqual(ui.options(), [atlas, input]);
  assert.equal(ui.Project.value, aurora);
  assert.equal(ui.isSelected(aurora), true);
  ui.chooseRated(frame);
  assert.equal(ui.Project.value, frame);
  assert.equal(ui.isSelected(aurora), false);
  assert.equal(ui.isSelected(frame), true);
  ui.chooseUnrated(input);
  assert.equal(ui.Project.value, input);
  assert.ok(ui.SelectedRepo.textContent.includes(input));
  assert.equal(ui.SelectedRepo.focused, true);
  assert.deepEqual(ui.writes, []);
  assert.deepEqual(ui.options(), [atlas, input]);
  assert.equal(runDemo({ deepLink: shader }).Project.value, shader);
  assert.equal(runDemo({ deepLink: atlas }).Project.value, atlas);
  assert.equal(runDemo({ deepLink: 'unknown/repository' }).Project.value, aurora);
});

test('a first local save promotes a zero-vote repo once and never changes the homepage rankings', () => {
  const data = new Map();
  const ui = runDemo({ data, deepLink: input });
  ui.Visuals.value = '8';
  assert.equal(ui.Form.fire('submit'), true);
  assert.equal(ui.SaveStatus.dataset.state, 'success');
  assert.deepEqual(ui.directory(), [[aurora, '12人'], [frame, '8人'], [shader, '5人'], [input, '1人']]);
  assert.deepEqual(ui.options(), [atlas]);
  assert.equal(ui.isSelected(input), true);
  assert.equal(ui.Unrated.value, '');
  assert.equal(ui.Project.value, input);
  ui.Framerate.value = '7';
  ui.Form.fire('submit');
  assert.deepEqual(ui.writes, [[ballotKey(input), '[8,5,5]'], [ballotKey(input), '[8,7,5]']]);
  const reloaded = runDemo({ data, deepLink: input });
  assert.equal(reloaded.Visuals.value, '8');
  assert.equal(reloaded.Framerate.value, '7');
  assert.deepEqual(reloaded.directory(), ui.directory());
  assert.equal(reloaded.directory().at(-1)[1], '1人');

  function board(storage) {
    return runDemo({ data: storage, dashboard: true }).Leaderboard.children.map(row => row.children[0].children[1].href);
  }
  assert.deepEqual(board(data), board(new Map()));
  assert.ok(board(data).every(link => !link.includes(encodeURIComponent(input))));
});

test('a failed local save leaves the zero-vote option in place', () => {
  const ui = runDemo({ deepLink: atlas, failWrite: true, data: new Map([[ballotKey(atlas), '[0,9,9]']]) });
  assert.equal(ui.Visuals.value, '5');
  ui.Form.fire('submit');
  assert.equal(ui.SaveStatus.dataset.state, 'error');
  assert.deepEqual(ui.directory(), [[aurora, '12人'], [frame, '8人'], [shader, '5人']]);
  assert.deepEqual(ui.options(), [atlas, input]);
  assert.deepEqual(ui.writes, []);
});
