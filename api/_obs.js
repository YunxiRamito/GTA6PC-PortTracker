'use strict';

/**
 * Shared OBS Browser Source route/config contract.
 *
 * This module intentionally has no server side side effects. The public server
 * can import the constants when the /obs.html route is wired in.
 */
const OBS_PAGE_PATH = '/obs.html';
const OBS_CONFIG_PATH = '/obs/';
const OBS_STATIC_FILES = Object.freeze({
  [OBS_PAGE_PATH]: 'obs.html',
  [OBS_CONFIG_PATH]: 'obs/index.html',
  '/assets/obs-config.css': 'assets/obs-config.css',
  '/assets/obs-widget.css': 'assets/obs-widget.css',
  '/assets/obs-widget.js': 'assets/obs-widget.js',
  '/assets/obs-import.js': 'assets/obs-import.js',
});
const OBS_IMPORT_ASSETS = Object.freeze(['/assets/obs-widget.css', '/assets/obs-import.js']);
const OBS_WIDGET_TYPES = Object.freeze(['progress', 'timeline', 'archive', 'danmaku', 'online']);
const OBS_BACKGROUND_MODES = Object.freeze(['glass', 'solid', 'transparent']);
const OBS_DEFAULTS = Object.freeze({
  type: 'progress',
  background: 'glass',
  opacity: 0.94,
  presence: true,
  watermark: true,
  showLeader: true,
  showStage: true,
  hideGuests: false,
  scale: 100,
  items: 2,
});
const OBS_ENDPOINTS = Object.freeze({
  content: '/api/content',
  dashboard: '/api/dashboard',
  traffic: '/api/traffic?scope=combined',
  danmakuStream: '/api/danmaku/events?surface=obs',
  danmakuRecent: '/api/danmaku/recent?surface=obs',
});

function boundedNumber(value, min, max, fallback) {
  if (value == null || String(value).trim() === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function normalizeType(value) {
  return OBS_WIDGET_TYPES.includes(value) ? value : OBS_DEFAULTS.type;
}

function normalizeBackground(value) {
  return OBS_BACKGROUND_MODES.includes(value) ? value : OBS_DEFAULTS.background;
}

function normalizeScale(value) {
  return Math.round(boundedNumber(value, 50, 200, OBS_DEFAULTS.scale));
}

function parseBoolean(params, key, fallback) {
  const value = params.get(key);
  return value === null ? fallback : !['0', 'false', 'off', 'no'].includes(String(value).toLowerCase());
}

function parseObsConfig(input = '') {
  const params = input instanceof URLSearchParams
    ? input
    : new URL(String(input || 'http://localhost/obs.html'), 'http://localhost').searchParams;
  const type = normalizeType(params.get('type') || params.get('widget'));
  const background = normalizeBackground(params.get('bg') || params.get('background'));
  const opacity = boundedNumber(params.get('opacity'), 0, 1, OBS_DEFAULTS.opacity);
  const items = Math.round(boundedNumber(params.get('items') || params.get('count'), 1, 8, OBS_DEFAULTS.items));
  const presenceValue = params.has('presence') ? params.get('presence') : params.get('showPresence');
  return {
    type,
    background,
    opacity,
    presence: presenceValue === null ? OBS_DEFAULTS.presence : !['0', 'false', 'off', 'no'].includes(String(presenceValue).toLowerCase()),
    watermark: parseBoolean(params, 'watermark', OBS_DEFAULTS.watermark),
    hideGuests: params.get('hideGuests') === '1',
    showLeader: parseBoolean(params, 'showLeader', OBS_DEFAULTS.showLeader),
    showStage: parseBoolean(params, 'showStage', OBS_DEFAULTS.showStage),
    scale: normalizeScale(params.get('scale')),
    items,
  };
}

function buildObsUrl(origin, config = {}) {
  const base = new URL(OBS_PAGE_PATH, origin || 'http://localhost');
  const normalized = {
    ...OBS_DEFAULTS,
    ...config,
  };
  base.searchParams.set('type', normalizeType(normalized.type));
  base.searchParams.set('bg', normalizeBackground(normalized.background));
  base.searchParams.set('opacity', String(boundedNumber(normalized.opacity, 0, 1, OBS_DEFAULTS.opacity)));
  base.searchParams.set('presence', normalized.presence === false ? '0' : '1');
  base.searchParams.set('watermark', normalized.watermark === false ? '0' : '1');
  if (normalizeType(normalized.type) === 'danmaku') {
    base.searchParams.set('hideGuests', normalized.hideGuests === true ? '1' : '0');
  }
  base.searchParams.set('showLeader', normalized.showLeader === false ? '0' : '1');
  base.searchParams.set('showStage', normalized.showStage === false ? '0' : '1');
  base.searchParams.set('scale', String(normalizeScale(normalized.scale)));
  base.searchParams.set('items', String(Math.round(boundedNumber(normalized.items, 1, 8, OBS_DEFAULTS.items))));
  return base.toString();
}

module.exports = {
  OBS_PAGE_PATH,
  OBS_CONFIG_PATH,
  OBS_STATIC_FILES,
  OBS_IMPORT_ASSETS,
  OBS_WIDGET_TYPES,
  OBS_BACKGROUND_MODES,
  OBS_DEFAULTS,
  OBS_ENDPOINTS,
  normalizeType,
  normalizeBackground,
  parseObsConfig,
  buildObsUrl,
};
