'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const app = read('app.js');
const css = read('assets/dashboard.css');
const home = read('index.html');

test('archive previews four projects, reveals ten more per click and collapses back to four', () => {
  assert.match(app, /PROJECT_PREVIEW_LIMIT = 4/);
  assert.match(app, /projectsShownCount: PROJECT_PREVIEW_LIMIT/);
  assert.match(app, /collapsing \? PROJECT_PREVIEW_LIMIT/);
  const grid = home.match(/id="cardsGrid"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.equal([...grid.matchAll(/class="card skeleton"/g)].length, 4);
  assert.match(app, /PROJECT_EXPAND_STEP = 10/);
  assert.match(app, /state\.projectMatchCount = list\.length/);
  assert.match(app, /Math\.min\(state\.projectMatchCount, previousShownCount \+ PROJECT_EXPAND_STEP\)/);
  assert.match(app, /var collapsing = previousShownCount >= state\.projectMatchCount/);
});

test('archive uses two desktop columns and defers offscreen card rendering', () => {
  assert.match(css, /@media \(min-width: 861px\)\s*\{[^}]*#dashboard \.cards-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/s);
  assert.match(css, /#dashboard \.card\s*\{[^}]*content-visibility: auto;[^}]*contain-intrinsic-size: auto 26rem;/s);
});
