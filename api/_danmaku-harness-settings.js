'use strict';

const { constants: { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { createDanmakuHarness } = require('./_danmaku-harness');
const { normalizeCustomEndpoint, publicHarnessFetch } = require('./_danmaku-harness-custom');

const CHANNELS = ['inspection', 'reply'];
const CUSTOM = 'custom';
const PROFILE = /^[a-z][a-z0-9-]{0,23}$/u;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const SAFE_CODE = /^[a-z][a-z0-9_]{0,39}$/u;
const API_KEY = /^[A-Za-z0-9._~+\/-]{1,512}$/u;
const REVISION = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/u;
const CUSTOM_TEST_CODES = new Set(['aborted', 'http_error', 'insufficient_balance', 'invalid_config', 'invalid_input',
  'invalid_response', 'invalid_result', 'model_unavailable', 'rate_limited', 'response_too_large', 'settings_changed',
  'settings_unavailable', 'test_result_invalid', 'timeout', 'unauthorized', 'unavailable', 'upstream_rejected']);
const VALID_MS = 5 * 60_000;
const MAX_BYTES = 8192;
const POSIX = process.platform !== 'win32';
const PRIVATE_MODE = 0o600;
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => record(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const sanitizeCode = v => typeof v === 'string' && SAFE_CODE.test(v) ? v : 'unavailable';
const issue = (status, code) => Object.assign(new Error(code), { status, code });
const etag = v => `"${createHash('sha256').update(JSON.stringify(v)).digest('hex')}"`;
const slotKey = p => `TRACKER_DANMAKU_AI_RELAY_${p.replace(/-/gu, '_').toUpperCase()}_KEY`;

const containsKey = (value, keys) => typeof value === 'string' && keys.some(key => value.includes(key));
const customKeys = credentials => Object.values(credentials).map(({ apiKey }) => apiKey);
const sameCredentials = (a, b) => a?.endpoint === b?.endpoint && a?.apiKey === b?.apiKey;

function resolveCustom(input, saved) {
  if (input === undefined) {
    if (!saved) throw issue(400, 'invalid_endpoint');
    return saved;
  }
  if (!exact(input, ['endpoint']) && !exact(input, ['endpoint', 'apiKey'])) throw issue(400, 'invalid_settings');
  const endpoint = normalizeCustomEndpoint(input.endpoint);
  if (!endpoint) throw issue(400, 'invalid_endpoint');
  const apiKey = Object.hasOwn(input, 'apiKey') ? input.apiKey : undefined;
  if (apiKey === undefined || (typeof apiKey === 'string' && !apiKey.trim())) {
    if (saved?.endpoint !== endpoint) throw issue(400, 'key_required');
    return saved;
  }
  if (typeof apiKey !== 'string' || apiKey !== apiKey.trim() || !API_KEY.test(apiKey)) throw issue(400, 'invalid_settings');
  if (saved && saved.endpoint !== endpoint && saved.apiKey === apiKey) throw issue(400, 'key_required');
  return { endpoint, apiKey };
}

async function readDocument(file, privateFile = false) {
  const before = await fs.lstat(file).catch(err => { if (err.code !== 'ENOENT') throw err; });
  if (!before) return undefined;
  const safe = st => st.isFile() && st.size <= MAX_BYTES && (!privateFile ||
    (st.nlink === 1 && (!POSIX || (st.mode & (0o7777 ^ PRIVATE_MODE)) === 0)));
  if (!safe(before)) throw issue(503, 'settings_unavailable');
  const handle = await fs.open(file, POSIX ? O_RDONLY | O_NOFOLLOW | O_NONBLOCK : O_RDONLY);
  try {
    const opened = await handle.stat();
    if (!safe(opened) || opened.dev !== before.dev || opened.ino !== before.ino) throw issue(503, 'settings_unavailable');
    const buf = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < buf.length) {
      const { bytesRead } = await handle.read(buf, length, buf.length - length, length);
      if (!bytesRead) return JSON.parse(buf.toString('utf8', 0, length));
      length += bytesRead;
    }
    throw issue(503, 'settings_unavailable');
  } finally { await handle.close(); }
}

async function syncDirectory(dir) {
  if (!POSIX) return;
  const parent = await fs.open(dir, 'r');
  try { await parent.sync(); } finally { await parent.close(); }
}

async function replaceDocument(file, document) {
  const dir = path.dirname(file);
  const temp = path.join(dir, `.harness-settings-${randomUUID()}.tmp`);
  let created = false;
  try {
    const handle = await fs.open(temp, 'wx', PRIVATE_MODE);
    created = true;
    try {
      if (POSIX) await handle.chmod(PRIVATE_MODE);
      await handle.writeFile(JSON.stringify(document) + '\n');
      await handle.sync();
    } finally { await handle.close(); }
    await fs.rename(temp, file);
    created = false;
    await syncDirectory(dir);
  } finally {
    if (created) await fs.unlink(temp).catch(() => {});
  }
}

function parseLanes(value) {
  if (!exact(value, CHANNELS)) throw issue(400, 'invalid_settings');
  return Object.fromEntries(CHANNELS.map(channel => [channel, parseLane(channel, value[channel])]));
}

function parseLane(channel, value) {
  if (!CHANNELS.includes(channel) || !exact(value, ['enabled', 'profile', 'model', 'timeoutMs', 'concurrency', 'perMinute']) ||
      typeof value.enabled !== 'boolean' || typeof value.profile !== 'string' || !PROFILE.test(value.profile) ||
      typeof value.model !== 'string' || (value.profile === 'dsh' ? value.model !== '' : !MODEL.test(value.model)) ||
      !integer(value.timeoutMs, 1500, channel === 'inspection' ? 35_000 : 60_000) ||
      !integer(value.concurrency, 1, channel === 'inspection' ? 2 : 1) || !integer(value.perMinute, 1, 120)) {
    throw issue(400, 'invalid_settings');
  }
  const { enabled, profile, model, timeoutMs, concurrency, perMinute } = value;
  return Object.freeze({ enabled, profile, model, timeoutMs, concurrency, perMinute });
}

function profilesFromEnv(env) {
  const rows = new Map([
    ['dsh', { id: 'dsh', label: '现有 DSH（兼容）', protocol: 'dsh', keyConfigured: Boolean(env.TRACKER_DSH_GATEWAY_KEY) }],
    ['deepseek', { id: 'deepseek', label: 'DeepSeek 直连', protocol: 'deepseek', apiKey: env.TRACKER_DANMAKU_AI_KEY || '',
      keyConfigured: Boolean(env.TRACKER_DANMAKU_AI_KEY?.trim()) }],
    [CUSTOM, { id: CUSTOM, label: '自定义（OpenAI 兼容）', protocol: 'openai', keyConfigured: false }],
  ]);
  const spec = env.TRACKER_DANMAKU_AI_RELAYS;
  if (typeof spec !== 'string' || !spec || Buffer.byteLength(spec) > MAX_BYTES) return rows;
  let list;
  try { list = JSON.parse(spec); } catch { return rows; }
  if (!Array.isArray(list) || list.length > 8) return rows;
  for (const item of list) {
    if (!record(item) || !['id', 'label', 'baseUrl', 'protocol'].every(x => Object.hasOwn(item, x) || x === 'protocol') ||
        Object.keys(item).some(x => !['id', 'label', 'baseUrl', 'protocol'].includes(x)) ||
        typeof item.id !== 'string' || !PROFILE.test(item.id) || rows.has(item.id) ||
        typeof item.label !== 'string' || !item.label.trim() || [...item.label].length > 40 || /[\p{C}]/u.test(item.label) ||
        typeof item.baseUrl !== 'string' || item.baseUrl.length > 320 || /[\s@?#\\%]/u.test(item.baseUrl) ||
        !['openai', 'deepseek', undefined].includes(item.protocol)) continue;
    let url;
    try { url = new URL(item.baseUrl); } catch { continue; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(url.hostname) ||
        /(?:^|\.)(?:local|internal|invalid|localhost|lan|test|onion)$/u.test(url.hostname) ||
        !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/u.test(url.pathname) ||
        url.pathname.replace(/\/$/u, '').endsWith('/chat/completions') || item.baseUrl.includes('/../') || item.baseUrl.includes('/./')) continue;
    const apiKey = env[slotKey(item.id)] || '';
    if (apiKey && (url.href.includes(apiKey) || item.label.includes(apiKey))) continue;
    rows.set(item.id, { id: item.id, label: item.label.trim(), protocol: item.protocol || 'openai',
      baseUrl: url.href, apiKey, keyConfigured: Boolean(apiKey.trim()) });
  }
  return rows;
}

function createDanmakuHarnessSettings({ runtimeDir, now = Date.now, env = process.env, clientFactory = createDanmakuHarness } = {}) {
  if (typeof runtimeDir !== 'string' || !path.isAbsolute(runtimeDir)) throw new TypeError('runtimeDir must be absolute');
  const profiles = profilesFromEnv(env);
  const deploymentKeys = [env.TRACKER_DSH_GATEWAY_KEY, ...[...profiles.values()].map(p => p.apiKey)]
    .filter(key => typeof key === 'string' && key);
  const preferNative = env.TRACKER_DANMAKU_AI_PROVIDER === 'native' ||
    (!env.TRACKER_DANMAKU_AI_PROVIDER && profiles.get('deepseek').keyConfigured);
  const envModel = env.TRACKER_DANMAKU_AI_MODEL || '';
  const defaultModel = preferNative && MODEL.test(envModel) && !containsKey(envModel, deploymentKeys) ? envModel : '';
  // Missing config is deliberately represented separately: existing installations retain their exact provider semantics.
  const defaults = Object.fromEntries(CHANNELS.map(channel => [channel, {
    enabled: true, profile: preferNative ? 'deepseek' : 'dsh', model: defaultModel, timeoutMs: channel === 'inspection' ? 20_000 : 45_000,
    concurrency: channel === 'inspection' ? 2 : 1, perMinute: channel === 'inspection' ? 40 : 20,
  }]));
  const file = path.join(runtimeDir, 'ohjingjing-harness-settings.json');
  const customFile = path.join(runtimeDir, 'ohjingjing-harness-custom-settings.json');
  const revisionFile = path.join(runtimeDir, 'ohjingjing-harness-lane-revisions.json');
  const tested = new Map();
  // A test receipt must bind the actual secret without storing it or putting its digest in the ETag.
  const trialSecret = randomBytes(32);
  // Opaque per-lane revisions keep credential digests out of ETags. Persist them beside, not
  // inside, the settings file so older releases can still read and write its strict v1 format.
  const credentialRevisions = Object.fromEntries(CHANNELS.map(channel => [channel, randomUUID()]));
  const clients = new Map();
  const usage = Object.fromEntries(CHANNELS.map(channel => [channel, { arrivals: [], active: 0 }]));
  let stored, storageFailed = false, applying = Promise.resolve(), testing = false, lastTestAt = -Infinity;

  function checkLaneFields(settings, keys, endpoint, rawEndpoint) {
    if (containsKey(settings.model, keys)) throw issue(400, 'invalid_settings');
    if (containsKey(endpoint, keys) || containsKey(rawEndpoint, keys)) throw issue(400, 'invalid_endpoint');
  }

  function checkProfileDisplay(keys) {
    for (const { id, label, protocol, baseUrl } of profiles.values()) {
      if ([id, label, protocol, baseUrl].some(value => containsKey(value, keys))) throw issue(400, 'invalid_settings');
    }
  }

  async function load() {
    // A corrupt sidecar fails closed, rather than silently switching back to a previously active supplier.
    const sidecar = await readDocument(customFile, true);
    if (sidecar !== undefined) {
      if (!exact(sidecar, ['version', 'revision', 'settings', 'custom']) || sidecar.version !== 1 ||
          typeof sidecar.revision !== 'string' || !REVISION.test(sidecar.revision)) throw issue(503, 'settings_unavailable');
      const settings = parseLanes(sidecar.settings);
      const lanes = CHANNELS.filter(channel => settings[channel].profile === CUSTOM);
      if (!lanes.length || !exact(sidecar.custom, lanes)) throw issue(503, 'settings_unavailable');
      const custom = Object.fromEntries(lanes.map(channel => {
        const data = sidecar.custom[channel];
        const credentials = resolveCustom(data);
        if (credentials.endpoint !== data.endpoint) throw issue(503, 'settings_unavailable');
        return [channel, credentials];
      }));
      const keys = customKeys(custom);
      for (const channel of CHANNELS) checkLaneFields(settings[channel], [...deploymentKeys, ...keys], custom[channel]?.endpoint);
      checkProfileDisplay(keys);
      const metadata = await readDocument(revisionFile, true).catch(() => undefined);
      // A legacy writer, or a crash between the two renames, can leave metadata for a
      // different snapshot. Use the actual snapshot revision; never accept mismatched tags.
      const validMetadata = exact(metadata, ['version', 'revision', 'lanes']) && metadata.version === 1 &&
        metadata.revision === sidecar.revision && exact(metadata.lanes, lanes) && lanes.every(channel =>
          typeof metadata.lanes[channel] === 'string' && REVISION.test(metadata.lanes[channel]));
      for (const channel of lanes) credentialRevisions[channel] = validMetadata ? metadata.lanes[channel] : sidecar.revision;
      stored = { settings, custom, revision: sidecar.revision };
      return;
    }
    const saved = await readDocument(file);
    if (saved !== undefined) {
      if (!exact(saved, ['version', 'settings']) || saved.version !== 1) throw issue(503, 'settings_unavailable');
      const settings = parseLanes(saved.settings);
      if (Object.values(settings).some(lane => lane.profile === CUSTOM)) throw issue(503, 'settings_unavailable');
      for (const lane of Object.values(settings)) checkLaneFields(lane, deploymentKeys);
      stored = { settings, custom: {} };
    }
  }

  const ready = load().catch(() => { storageFailed = true; });
  function current() {
    if (storageFailed) throw issue(503, 'settings_unavailable');
    return stored?.settings ?? defaults;
  }

  const currentTag = settings => etag(stored?.revision ? { settings, revision: stored.revision } : settings);
  const laneTag = (channel, settings) => etag([channel, settings[channel],
    stored?.custom[channel] ? credentialRevisions[channel] : null]);

  function describe(scope) {
    const keys = scope ? [scope] : CHANNELS;
    const currentSettings = current();
    const settings = Object.fromEntries(keys.map(channel => [channel, structuredClone(currentSettings[channel])]));
    const custom = Object.fromEntries(keys.map(channel => {
      const credentials = stored?.custom[channel];
      return [channel, { endpoint: credentials?.endpoint ?? '', keyConfigured: Boolean(credentials) }];
    }));
    return { settings, etag: scope ? laneTag(scope, currentSettings) : currentTag(currentSettings),
      ...(!scope && { laneEtags: Object.fromEntries(keys.map(channel => [channel, laneTag(channel, currentSettings)])) }),
      profiles: [...profiles.values()].map(({ id, label, protocol, keyConfigured, baseUrl }) => ({
        id, label, protocol, keyConfigured, ...(baseUrl && { endpoint: baseUrl }),
      })), active: Object.fromEntries(keys.map(channel => [channel, settings[channel].enabled ? settings[channel].profile : null])),
      settingsCommitted: Boolean(stored), custom };
  }

  function checkScope(scope) {
    if (scope !== undefined && !CHANNELS.includes(scope)) throw issue(400, 'invalid_settings');
  }
  const read = async scope => { await ready; checkScope(scope); return describe(scope); };
  const specFor = (channel, settings) => `${channel}:${JSON.stringify(settings)}`;
  const testSpec = (channel, settings) => specFor(channel, { ...settings, enabled: true });
  const trialPrefix = channel => `${channel}:${CUSTOM}:`;
  function testKey(channel, settings, credentials) {
    const spec = testSpec(channel, settings);
    return credentials ? trialPrefix(channel) + createHmac('sha256', trialSecret)
      .update(JSON.stringify([spec, credentials.endpoint, credentials.apiKey])).digest('hex') : spec;
  }

  function profileFor(settings) {
    const profile = profiles.get(settings.profile);
    if (!profile) throw issue(400, 'unknown_profile');
    return profile;
  }

  function createProvider(channel, settings, credentials) {
    const profile = profileFor(settings);
    if (profile.id === CUSTOM ? !credentials : !profile.keyConfigured) throw issue(409, 'not_configured');
    const apiKey = credentials?.apiKey ?? profile.apiKey;
    if (settings.model.includes(apiKey)) throw issue(400, 'invalid_settings');
    const baseUrl = credentials?.endpoint ?? profile.baseUrl;
    return clientFactory({ apiKey, model: settings.model, protocol: profile.protocol, ...(baseUrl && { baseUrl }),
      ...(credentials && { fetch: publicHarnessFetch }),
      ...(channel === 'inspection' ? { moderationTimeoutMs: settings.timeoutMs } : { replyTimeoutMs: settings.timeoutMs }),
    });
  }

  // undefined means inherit old startup configuration. null means explicitly unavailable, not "try another upstream".
  function select(channel, { guard = false } = {}) {
    if (storageFailed) return null;
    if (!stored) return undefined;
    const settings = stored.settings[channel];
    if (!settings || (!guard && !settings.enabled)) return null;
    if (settings.profile === 'dsh') return { profile: 'dsh', settings };
    const key = specFor(channel, settings);
    if (!clients.has(key)) {
      try { clients.set(key, createProvider(channel, settings, stored.custom[channel])); }
      catch { clients.set(key, null); }
    }
    const provider = clients.get(key);
    return provider ? { profile: settings.profile, provider, settings } : null;
  }

  function acquire(channel) {
    const stats = usage[channel], settings = (stored?.settings ?? defaults)[channel];
    if (!stats || !settings || storageFailed) throw issue(503, 'settings_unavailable');
    const time = now();
    stats.arrivals = stats.arrivals.filter(at => at > time - 60_000);
    if (stored && stats.active >= settings.concurrency) throw issue(429, 'channel_busy');
    if (stored && stats.arrivals.length >= settings.perMinute) throw issue(429, 'channel_budget');
    stats.active++;
    if (stats.arrivals.length < 120) stats.arrivals.push(time);
    let released = false;
    return () => { if (!released) { released = true; stats.active--; } };
  }

  async function test(channel, value, checkDsh, custom, ifMatch) {
    await ready;
    const old = current();
    if (ifMatch !== undefined && ifMatch !== laneTag(channel, old)) throw issue(412, 'settings_changed');
    const settings = parseLane(channel, value);
    profileFor(settings);
    let credentials;
    if (settings.profile === CUSTOM) {
      credentials = resolveCustom(custom, stored?.custom[channel]);
      const keys = [...customKeys(stored?.custom ?? {}), credentials.apiKey];
      checkLaneFields(settings, [...deploymentKeys, ...keys], credentials.endpoint, custom?.endpoint);
      checkProfileDisplay(keys);
    } else if (custom !== undefined) throw issue(400, 'invalid_settings');
    if (testing || now() - lastTestAt < 2500) throw issue(429, 'test_busy');
    const key = testKey(channel, settings, credentials), revision = credentialRevisions[channel];
    if (credentials) tested.delete(key);
    testing = true;
    lastTestAt = now();
    const started = Date.now();
    const signal = AbortSignal.timeout(28_000);
    try {
      let ok;
      if (settings.profile === 'dsh') {
        const result = await checkDsh?.();
        if (!result?.ok) throw issue(409, sanitizeCode(result?.code));
        ok = true;
      } else {
        const provider = createProvider(channel, settings, credentials);
        // A chat-only OpenAI-compatible provider need not publish a /models listing.
        if (!credentials) {
          const health = await provider.health();
          if (!health?.ok) throw issue(409, sanitizeCode(health?.code));
        }
        signal.throwIfAborted();
        if (channel === 'inspection') {
          const id = randomUUID();
          const result = await provider.runModeration({ items: [{ id, text: 'Synthetic game test: the loading screen is visible.', linkStatus: 'none' }], signal });
          ok = result?.decisions?.some(entry => entry.id === id && entry.action === 'allow');
        } else {
          // The same output guard used in real replies rejects six digit contact numbers.
          const nonce = randomUUID().slice(0, 8);
          const marker = `HARNESS ${nonce.slice(0, 4)}X${nonce.slice(4)}`;
          let output = false;
          let questionOutput = false;
          const chat = await provider.runMention({ message: '@哦鲸鲸 你好', question: '你好', context: [], reportCandidates: [], reportOutput: true, signal,
            onActivity: e => { if (e?.phase === 'writing') output = true; } });
          const question = await provider.runSiteQuestion({ question: 'What is the temporary sample label?', context: [], facts: [
            { id: 'canary.sample', text: `The temporary sample label is ${marker}.`, source: '/api/content', asOf: new Date().toISOString() },
          ], signal, onActivity: e => { if (e?.phase === 'writing') questionOutput = true; } });
          ok = chat?.intent === 'chat' && typeof chat.answer === 'string' && output && questionOutput && question?.status === 'answered' &&
            question.sourceIds?.includes('canary.sample') && question.answer?.includes(marker);
        }
      }
      if (!ok) throw issue(409, 'test_result_invalid');
      if (credentials) {
        signal.throwIfAborted();
        current();
        if (revision !== credentialRevisions[channel]) throw issue(412, 'settings_changed');
      }
      if (ifMatch !== undefined && ifMatch !== laneTag(channel, current())) throw issue(412, 'settings_changed');
      const at = now(), until = at + VALID_MS;
      for (const [entry, trial] of tested) if (trial.until <= at) tested.delete(entry);
      if (tested.size >= 24) tested.delete(tested.keys().next().value);
      tested.set(key, { at, until });
      return { ok: true, code: 'ok', elapsedMs: Date.now() - started, testedUntil: until };
    } catch (err) {
      const code = credentials ? (CUSTOM_TEST_CODES.has(err?.code) ? err.code : 'unavailable') : sanitizeCode(err?.code);
      return { ok: false, code: signal.aborted ? 'timeout' : code, elapsedMs: Date.now() - started };
    } finally { testing = false; }
  }

  async function write(value, ifMatch, custom, scope) {
    await ready;
    checkScope(scope);
    const patch = scope ? parseLane(scope, value) : parseLanes(value);
    const task = applying.then(async () => {
      const old = current();
      if (!ifMatch || ifMatch !== (scope ? laneTag(scope, old) : currentTag(old))) throw issue(412, 'settings_changed');
      const next = scope ? { ...old, [scope]: patch } : patch;
      if (scope && !stored) parseLanes(next); // Do not persist an incomplete initial deployment default.
      const oldCustom = stored?.custom ?? {};
      const customLanes = CHANNELS.filter(channel => next[channel].profile === CUSTOM);
      const inputs = custom === undefined ? {} : scope ? { [scope]: custom } : custom;
      if (!record(inputs) || Object.keys(inputs).some(channel => !customLanes.includes(channel))) throw issue(400, 'invalid_settings');
      const inputFor = channel => Object.hasOwn(inputs, channel) ? inputs[channel] : undefined;
      const nextCustom = Object.fromEntries(customLanes.map(channel => [channel, resolveCustom(inputFor(channel), oldCustom[channel])]));
      const keys = [...customKeys(oldCustom), ...customKeys(nextCustom)];
      checkProfileDisplay(keys);
      const credentialChanges = new Set();
      for (const channel of CHANNELS) {
        const settings = next[channel], credentials = nextCustom[channel];
        checkLaneFields(settings, [...deploymentKeys, ...keys], credentials?.endpoint, inputFor(channel)?.endpoint);
        const credentialsChanged = !sameCredentials(credentials, oldCustom[channel]);
        if (credentialsChanged) credentialChanges.add(channel);
        const guarded = channel === 'inspection' && next.reply.enabled;
        const newlyGuarded = guarded && !old.reply.enabled;
        // Enabling replies still requires a tested inspection guard, but an unrelated
        // lane's version or expired receipts do not otherwise block this write.
        if (scope && scope !== channel && !newlyGuarded) continue;
        profileFor(settings);
        const changed = testSpec(channel, settings) !== testSpec(channel, old[channel]);
        const needsTest = credentials
          ? credentialsChanged || changed || (settings.enabled && !old[channel].enabled) || newlyGuarded
          : (settings.enabled || guarded) && (newlyGuarded || !old[channel].enabled || changed);
        if (needsTest) {
          const trial = tested.get(testKey(channel, settings, credentials));
          const at = now();
          if (!trial || at < trial.at || at >= trial.until) {
            throw issue(409, scope === 'reply' && newlyGuarded ? 'inspection_test_required' : 'test_required');
          }
        }
      }
      if (stored && !credentialChanges.size && etag(next) === etag(old)) return { ...describe(scope), changed: false };
      const revision = customLanes.length ? randomUUID() : undefined;
      const nextRevisions = Object.fromEntries(CHANNELS.map(channel => [channel,
        credentialChanges.has(channel) ? randomUUID() : credentialRevisions[channel]]));
      try {
        await fs.mkdir(runtimeDir, { recursive: true, mode: 0o700 });
        if (revision) {
          // Prepare the metadata before atomically switching the active snapshot. It contains no credentials.
          await replaceDocument(revisionFile, { version: 1, revision,
            lanes: Object.fromEntries(customLanes.map(channel => [channel, nextRevisions[channel]])) });
          // The sidecar is the whole active snapshot. Leave the older version 1 fallback untouched.
          await replaceDocument(customFile, { version: 1, revision, settings: next, custom: nextCustom });
        } else {
          await replaceDocument(file, { version: 1, settings: next });
          if (stored?.revision) {
            await fs.unlink(customFile);
            await fs.unlink(revisionFile).catch(() => {}); // Unused once the active sidecar is gone.
            await syncDirectory(runtimeDir);
          }
        }
      } catch { storageFailed = true; throw issue(503, 'settings_unavailable'); }
      for (const channel of credentialChanges) {
        const key = nextCustom[channel] && testKey(channel, next[channel], nextCustom[channel]);
        const accepted = tested.get(key);
        credentialRevisions[channel] = nextRevisions[channel];
        for (const entry of tested.keys()) if (entry.startsWith(trialPrefix(channel))) tested.delete(entry);
        if (accepted) tested.set(key, accepted);
      }
      stored = { settings: next, custom: nextCustom, revision };
      clients.clear();
      return { ...describe(scope), changed: true };
    });
    applying = task.catch(() => {});
    return task;
  }

  const peek = channel => {
    const settings = (stored?.settings ?? defaults)[channel];
    const entry = usage[channel];
    const time = now();
    return { profile: settings?.profile, enabled: settings?.enabled, active: entry?.active ?? 0,
      used: entry?.arrivals.filter(at => at > time - 60_000).length ?? 0, perMinute: stored ? settings?.perMinute : null };
  };
  return Object.freeze({ ready, read, write, select, acquire, test, peek });
}

module.exports = { createDanmakuHarnessSettings };
