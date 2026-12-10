'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ContentError } = require('./_content');
const { UUID } = require('./_danmaku-mutes');

const VICE_CITY_PINK = 'vice-city-pink';
const accents = new Map(Object.entries({
  default: '#D8D0E7', mint: '#A9E7C1', sky: '#A8D5FF', rose: '#DFB6E4', lemon: '#D7E69B',
  'star-scout': '#D65BFF', 'owner-red': '#ECA2B2', 'admin-teal': '#6F98BD', 'moderator-teal': '#A28AB5',
  'hatsune-green': '#39C5BB', gold: '#F4CB7D', orange: '#ED9E65', 'kotori-red': '#C83E5B', [VICE_CITY_PINK]: '#F4A1C0',
}));
const PRESET_COLORS = [...accents.keys()];
const DANMAKU_COLORS = new Set(['mint', 'sky', 'rose', 'lemon', 'star-scout']);
const SPONSOR_COLORS = new Set(['hatsune-green', 'gold', 'kotori-red']);
const STAFF_COLORS = new Map([
  ['owner', ['owner-red', 'admin-teal', 'moderator-teal', 'hatsune-green', 'gold', 'orange', 'kotori-red']],
  ['admin', ['admin-teal', 'gold', 'orange']],
  ['moderator', ['moderator-teal', 'orange']],
]);
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const EMPTY = Object.freeze({ active: null, ownsViceCityPink: false, launcherTitlePending: false, rankTags: null });
const ACCOUNT_RANK_TAGS = new Set(['owner', 'admin', 'moderator', 'sponsor', 'star-scout', 'vice-city']);
const unavailable = () => new ContentError(503, '弹幕样式暂时不可用');

function isPresetColor(color) { return accents.has(color); }

function canUseColor(color, { staff, sponsor, starScout, ownsViceCityPink } = {}) {
  if (color === VICE_CITY_PINK) return ownsViceCityPink === true;
  if (color === 'star-scout') return staff === 'owner' || starScout === true;
  if (color === 'default' || DANMAKU_COLORS.has(color)) return true;
  const staffColors = STAFF_COLORS.get(staff);
  return Boolean((staffColors && (staff === 'owner' ? staffColors.includes(color) : color === staffColors[0])) ||
    (sponsor && SPONSOR_COLORS.has(color)));
}

function fallbackColor({ staff, sponsor } = {}) {
  return STAFF_COLORS.get(staff)?.[0] ?? (sponsor ? 'gold' : undefined);
}

function accountStyle({ active }, eligibility) {
  const id = canUseColor(active, eligibility) ? active : fallbackColor(eligibility) ?? 'default';
  return { id, accent: accents.get(id), limited: id === VICE_CITY_PINK };
}

function createDanmakuAppearance({ filePath }) {
  let entries;
  let loading;
  let pending = Promise.resolve();

  async function load() {
    const next = new Map();
    try {
      const info = await fs.lstat(filePath);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) throw unavailable();
      const record = JSON.parse(await fs.readFile(filePath, 'utf8'));
      if (record?.version !== 1 || !Array.isArray(record.accounts)) throw unavailable();
      for (const entry of record.accounts) {
        if (typeof entry?.accountId !== 'string' || !UUID.test(entry.accountId) || next.has(entry.accountId) ||
            !isPresetColor(entry.active) || typeof entry.ownsViceCityPink !== 'boolean' ||
            (entry.launcherTitlePending !== undefined && typeof entry.launcherTitlePending !== 'boolean') ||
            (entry.launcherTitlePending === true && !entry.ownsViceCityPink) ||
            (entry.rankTags !== undefined && entry.rankTags !== null && (!Array.isArray(entry.rankTags) ||
              entry.rankTags.length > ACCOUNT_RANK_TAGS.size || new Set(entry.rankTags).size !== entry.rankTags.length ||
              entry.rankTags.some(tag => !ACCOUNT_RANK_TAGS.has(tag))))) throw unavailable();
        next.set(entry.accountId, Object.freeze({ active: entry.active, ownsViceCityPink: entry.ownsViceCityPink,
          launcherTitlePending: entry.launcherTitlePending === true, rankTags: entry.rankTags === undefined ? null : entry.rankTags }));
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw unavailable();
    }
    entries = next;
  }

  async function current() {
    if (!entries) {
      loading ??= load().finally(() => { loading = undefined; });
      await loading;
    }
    return entries;
  }

  async function get(accountId) { return (await current()).get(accountId) ?? EMPTY; }

  function update(accountId, change, assertWritable) {
    const work = pending.then(async () => {
      const before = await current();
      assertWritable();
      if (typeof accountId !== 'string' || !UUID.test(accountId)) throw unavailable();
      const previous = before.get(accountId) ?? EMPTY;
      const entry = change(previous);
      if (entry === previous) return previous;
      const next = new Map(before).set(accountId, Object.freeze(entry));
      const output = JSON.stringify({ version: 1, accounts: [...next].map(([id, value]) => ({ accountId: id, ...value })) }) + '\n';
      const dir = path.dirname(filePath);
      const temp = path.join(dir, `.danmaku-appearance-${randomUUID()}.tmp`);
      if (Buffer.byteLength(output) > MAX_FILE_BYTES) throw unavailable();
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      try {
        const handle = await fs.open(temp, 'wx', 0o600);
        try {
          await handle.writeFile(output);
          await handle.sync();
        } finally {
          await handle.close();
        }
        assertWritable();
        await fs.rename(temp, filePath);
        entries = next;
        return entry;
      } finally {
        await fs.unlink(temp).catch(() => {});
      }
    });
    pending = work.catch(() => {});
    return work;
  }

  function activateBundleDefault(accountId, color, assertAuthorized) {
    if (!isPresetColor(color)) throw new ContentError(400, '无效的弹幕样式捆绑包');
    return update(accountId, previous => previous.active === null || previous.ownsViceCityPink || previous.launcherTitlePending
      ? { ...previous, active: previous.active ?? color, ownsViceCityPink: false, launcherTitlePending: false }
      : previous, assertAuthorized);
  }

  function save(accountId, color, eligibility, assertAuthorized) {
    if (!isPresetColor(color)) throw new ContentError(400, '无效的弹幕样式');
    return update(accountId, previous => {
      if (!canUseColor(color, eligibility)) {
        throw new ContentError(403, '此账号无法使用该弹幕样式');
      }
      return previous.active === color ? previous : { ...previous, active: color };
    }, assertAuthorized);
  }

  function savePreferences(accountId, { color, rankTags }, eligibility, ownedRankTags, assertAuthorized) {
    if (!isPresetColor(color)) throw new ContentError(400, '无效的弹幕样式');
    if (rankTags !== null && (!Array.isArray(rankTags) || rankTags.length > ACCOUNT_RANK_TAGS.size ||
        new Set(rankTags).size !== rankTags.length || rankTags.some(tag => !ACCOUNT_RANK_TAGS.has(tag) || !ownedRankTags.includes(tag)))) {
      throw new ContentError(403, '此账号无法佩戴该身份标签');
    }
    return update(accountId, previous => {
      if (!canUseColor(color, eligibility)) {
        throw new ContentError(403, '此账号无法使用该弹幕样式');
      }
      const normalized = rankTags === null ? null : [...rankTags];
      if (previous.active === color && JSON.stringify(previous.rankTags ?? null) === JSON.stringify(normalized)) return previous;
      return { ...previous, active: color, rankTags: normalized };
    }, assertAuthorized);
  }

  return { get, activateBundleDefault, save, savePreferences };
}

module.exports = { VICE_CITY_PINK, PRESET_COLORS, DANMAKU_COLORS, SPONSOR_COLORS, STAFF_COLORS,
  isPresetColor, canUseColor, fallbackColor, accountStyle, createDanmakuAppearance };
