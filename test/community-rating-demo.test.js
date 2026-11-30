'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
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
      assert.match(page, /id="communityRatingForm"/);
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
