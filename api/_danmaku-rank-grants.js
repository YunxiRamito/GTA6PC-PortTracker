'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ContentError } = require('./_content');
const { UUID } = require('./_danmaku-mutes');
const { ACCOUNT_BUNDLES, BUNDLE_IDS, bundleForRankTag, isBundleId } = require('./_entitlement-bundles');

const RANK_TAGS = Object.freeze(['owner', 'admin', 'moderator', 'sponsor', 'star-scout', 'vice-city']);
const MAX_GRANTS = 1024;
const MAX_SUBMISSION_RECEIPTS = 1024;
const SUBMISSION_ID = /^[A-Za-z0-9]{5,24}$/;
const MAX_FILE_BYTES = 256 * 1024;
const unavailable = () => new ContentError(503, '标签管理暂时不可用');
const validTag = tag => RANK_TAGS.includes(tag);

function builtinRankTags(role, sponsor) {
  // Preserve the historical owner/star-scout default. Vice City remains package-only for every role.
  return RANK_TAGS.filter(tag => tag !== 'vice-city' && (role === 'owner' || tag === role || (tag === 'sponsor' && sponsor)));
}

function allowedRankTags(role, sponsor, grants) {
  const builtin = builtinRankTags(role, sponsor);
  return RANK_TAGS.filter(tag => builtin.includes(tag) || grants.includes(tag));
}

function bundleRankTags(bundleIds = []) {
  return RANK_TAGS.filter(tag => bundleIds.some(id => ACCOUNT_BUNDLES[id]?.rankTags.includes(tag)));
}

function createRankGrants({ filePath, accountExists }) {
  let grants;
  let loading;
  let pending = Promise.resolve();

  async function load() {
    const next = { tagsByAccount: new Map(), bundlesByAccount: new Map(), submissions: new Map() };
    try {
      const info = await fs.lstat(filePath);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) throw unavailable();
      const record = JSON.parse(await fs.readFile(filePath, 'utf8'));
      if (![1, 2].includes(record?.version) || !Array.isArray(record.grants) || record.grants.length > MAX_GRANTS) throw unavailable();
      const seenGrantAccounts = new Set();
      for (const entry of record.grants) {
        if (typeof entry?.accountId !== 'string' || !UUID.test(entry.accountId) || seenGrantAccounts.has(entry.accountId) ||
            !Array.isArray(entry.tags) || !entry.tags.length || entry.tags.length > RANK_TAGS.length ||
            new Set(entry.tags).size !== entry.tags.length || !entry.tags.every(validTag)) throw unavailable();
        seenGrantAccounts.add(entry.accountId);
        const bundleIds = [...new Set(entry.tags.map(tag => bundleForRankTag(tag)?.id).filter(Boolean))];
        const directTags = Object.freeze(RANK_TAGS.filter(tag => entry.tags.includes(tag) && !bundleForRankTag(tag)));
        if (directTags.length) next.tagsByAccount.set(entry.accountId, directTags);
        if (bundleIds.length) next.bundlesByAccount.set(entry.accountId, Object.freeze(bundleIds));
      }
      if (Object.hasOwn(record, 'bundles')) {
        if (!Array.isArray(record.bundles) || record.bundles.length > MAX_GRANTS) throw unavailable();
        for (const entry of record.bundles) {
          if (typeof entry?.accountId !== 'string' || !UUID.test(entry.accountId) || next.bundlesByAccount.has(entry.accountId) ||
              !Array.isArray(entry.bundleIds) || !entry.bundleIds.length || entry.bundleIds.length > BUNDLE_IDS.length ||
              new Set(entry.bundleIds).size !== entry.bundleIds.length || entry.bundleIds.some(id => !isBundleId(id))) throw unavailable();
          next.bundlesByAccount.set(entry.accountId, Object.freeze([...entry.bundleIds]));
        }
      }
      if (Object.hasOwn(record, 'starScoutSubmissions')) {
        const entries = record.starScoutSubmissions;
        if (!Array.isArray(entries) || entries.length > MAX_SUBMISSION_RECEIPTS) throw unavailable();
        for (const entry of entries) {
          if (typeof entry?.recordId !== 'string' || !SUBMISSION_ID.test(entry.recordId) ||
              typeof entry.accountId !== 'string' || !UUID.test(entry.accountId) || next.submissions.has(entry.recordId)) throw unavailable();
          next.submissions.set(entry.recordId, entry.accountId);
        }
      }
      const recipients = new Set([...next.tagsByAccount.keys(), ...next.bundlesByAccount.keys()]);
      if (recipients.size > MAX_GRANTS) throw unavailable();
    } catch (error) {
      if (error.code !== 'ENOENT') throw unavailable();
    }
    grants = next;
  }

  async function current() {
    if (!grants) {
      loading ??= load().finally(() => { loading = undefined; });
      await loading;
    }
    return grants;
  }

  function tagsFor(state, accountId) {
    const direct = state.tagsByAccount.get(accountId) ?? [];
    const bundled = bundleRankTags(state.bundlesByAccount.get(accountId));
    return Object.freeze(RANK_TAGS.filter(tag => direct.includes(tag) || bundled.includes(tag)));
  }

  async function read() {
    const state = await current();
    const ids = new Set([...state.tagsByAccount.keys(), ...state.bundlesByAccount.keys()]);
    return new Map([...ids].map(id => [id, tagsFor(state, id)]));
  }

  async function get(accountId) { return tagsFor(await current(), accountId); }
  async function getBundles(accountId) { return (await current()).bundlesByAccount.get(accountId) ?? []; }

  function serialize(work) {
    const operation = pending.then(async () => work(await current()));
    pending = operation.catch(() => {});
    return operation;
  }

  function assertAccount(accountId) {
    if (!accountExists(accountId)) throw new ContentError(404, '找不到该账号');
  }

  async function save(before, accountId, tags, submissions, assertWritable, bundlesByAccount = before.bundlesByAccount) {
    const nextTags = new Map([...before.tagsByAccount].filter(([id]) => accountExists(id)));
    if (tags.length) nextTags.set(accountId, tags);
    else nextTags.delete(accountId);
    const nextBundles = new Map([...bundlesByAccount].filter(([id]) => accountExists(id) && id !== accountId));
    const accountBundles = bundlesByAccount.get(accountId) ?? [];
    if (accountBundles.length) nextBundles.set(accountId, Object.freeze([...accountBundles]));
    const recipients = new Set([...nextTags.keys(), ...nextBundles.keys()]);
    if (recipients.size > MAX_GRANTS) throw new ContentError(422, '获授标签或捆绑包的账号数量已达上限');
    const output = JSON.stringify({ version: 2, grants: [...nextTags].map(([id, values]) => ({ accountId: id, tags: values })),
      bundles: [...nextBundles].map(([id, bundleIds]) => ({ accountId: id, bundleIds })),
      ...(submissions.size ? { starScoutSubmissions: [...submissions].map(([recordId, id]) => ({ recordId, accountId: id })) } : {}),
    }) + '\n';
    if (Buffer.byteLength(output) > MAX_FILE_BYTES) throw unavailable();
    const dir = path.dirname(filePath);
    const temp = path.join(dir, `.rank-grants-${randomUUID()}.tmp`);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      const handle = await fs.open(temp, 'wx', 0o600);
      try { await handle.writeFile(output); await handle.sync(); }
      finally { await handle.close(); }
      assertWritable();
      await fs.rename(temp, filePath);
      grants = { tagsByAccount: nextTags, bundlesByAccount: nextBundles, submissions };
    } finally { await fs.unlink(temp).catch(() => {}); }
  }

  function setBundle(bundleId, { accountId, enabled }, canWrite) {
    return serialize(async before => {
      if (!isBundleId(bundleId) || typeof enabled !== 'boolean') throw new ContentError(400, '请选择有效的账号捆绑包');
      const assertWritable = () => {
        if (!canWrite()) throw new ContentError(403, '只有站长可以管理捆绑包');
        assertAccount(accountId);
      };
      assertWritable();
      const existing = before.bundlesByAccount.get(accountId) ?? [];
      if (existing.includes(bundleId) === enabled) return tagsFor(before, accountId);
      const nextBundles = new Map(before.bundlesByAccount);
      const bundleIds = BUNDLE_IDS.filter(id => id === bundleId ? enabled : existing.includes(id));
      if (bundleIds.length) nextBundles.set(accountId, Object.freeze(bundleIds));
      else nextBundles.delete(accountId);
      const tags = before.tagsByAccount.get(accountId) ?? [];
      await save(before, accountId, tags, before.submissions, assertWritable, nextBundles);
      return tagsFor(grants, accountId);
    });
  }

  function set({ accountId, tag, enabled }, canWrite) {
    const bundle = bundleForRankTag(tag);
    if (bundle) return setBundle(bundle.id, { accountId, enabled }, canWrite);
    return serialize(async before => {
      const assertWritable = () => {
        if (!canWrite()) throw new ContentError(403, '只有站长可以管理标签');
        assertAccount(accountId);
      };
      assertWritable();
      const existing = before.tagsByAccount.get(accountId) ?? [];
      if (existing.includes(tag) === enabled) return tagsFor(before, accountId);
      const tags = Object.freeze(RANK_TAGS.filter(value => value === tag ? enabled : existing.includes(value)));
      await save(before, accountId, tags, before.submissions, assertWritable);
      return tagsFor(grants, accountId);
    });
  }

  function grantBundle(bundleId, { accountId, recordId } = {}, assertAuthorized = () => {}) {
    return serialize(async before => {
      const bundle = ACCOUNT_BUNDLES[bundleId];
      if (!bundle || typeof accountId !== 'string' || !UUID.test(accountId)) throw new ContentError(400, 'invalid_bundle_request');
      if (bundleId === 'star-scout' && (typeof recordId !== 'string' || !SUBMISSION_ID.test(recordId))) {
        throw new ContentError(400, 'invalid_bundle_request');
      }
      if (bundleId !== 'star-scout' && recordId !== undefined) throw new ContentError(400, 'invalid_bundle_request');
      const assertWritable = () => { assertAuthorized(); assertAccount(accountId); };
      assertWritable();
      const existing = before.bundlesByAccount.get(accountId) ?? [];
      const hasBundle = existing.includes(bundleId);
      let submissions = before.submissions;
      if (bundleId === 'star-scout') {
        const receiptAccount = before.submissions.get(recordId);
        if (receiptAccount && receiptAccount !== accountId) throw new ContentError(409, 'submission_conflict');
        if (receiptAccount) return hasBundle ? 'already_granted' : 'revoked';
        if (before.submissions.size >= MAX_SUBMISSION_RECEIPTS) throw new ContentError(503, 'receipt_capacity');
        submissions = new Map(before.submissions).set(recordId, accountId);
      } else if (hasBundle) return 'already_granted';
      const nextBundles = new Map(before.bundlesByAccount);
      if (!hasBundle) nextBundles.set(accountId, Object.freeze(BUNDLE_IDS.filter(id => id === bundleId || existing.includes(id))));
      await save(before, accountId, before.tagsByAccount.get(accountId) ?? [], submissions, assertWritable, nextBundles);
      return hasBundle ? 'already_granted' : 'granted';
    });
  }

  function grantStarScout({ accountId, recordId }) {
    return grantBundle('star-scout', { accountId, recordId });
  }
  function grantViceCity({ accountId }, assertAuthorized = () => {}) {
    return grantBundle('vice-city', { accountId }, assertAuthorized);
  }

  return { read, get, getBundles, set, setBundle, grantBundle, grantStarScout, grantViceCity };
}

module.exports = { createRankGrants, builtinRankTags, allowedRankTags, validTag };
