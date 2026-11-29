'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const app = read('app.js');
const css = read('assets/dashboard.css');
const html = read('index.html');
const motion = read('assets/motion.js');
const styles = read('styles.css');

test('archive reveals ten more projects per click and returns to its preview', () => {
  assert.match(app, /projectsShownCount: 3/);
  assert.match(app, /PROJECT_EXPAND_STEP = 10/);
  assert.match(app, /state\.projectMatchCount = list\.length/);
  assert.match(app, /Math\.min\(state\.projectMatchCount, previousShownCount \+ PROJECT_EXPAND_STEP\)/);
  assert.match(app, /var collapsing = previousShownCount >= state\.projectMatchCount/);
});

test('archive uses two desktop columns and defers offscreen card rendering', () => {
  assert.match(css, /@media \(min-width: 861px\)\s*\{[^}]*#dashboard \.cards-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/s);
  assert.match(css, /#dashboard \.card\s*\{[^}]*content-visibility: auto;[^}]*contain-intrinsic-size: auto 26rem;/s);
});

test('page wheel uses native scrolling without loading the Lenis interceptor', () => {
  assert.doesNotMatch(html, /\/assets\/vendor\/lenis\.min\.js/);
  assert.doesNotMatch(motion, /new window\.Lenis|smoothWheel|syncWheel/);
  assert.match(styles, /html \{ scroll-behavior: auto; \}/);
});