'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { BlockList, isIP } = require('node:net');
const path = require('node:path');
const { ContentError } = require('./_content');
const { cleanDanmakuText, createDanmakuFilter } = require('./_danmaku-filter');

const INSPECTION_DIRECTORY = 'Ramirinko弹幕检查';
const BOT_IDENTITY = Object.freeze({ uid: 0, nickname: '哦鲸鲸', kind: 'ai', color: 'ai-blue' });
const INSPECTION_POLICY = Object.freeze({
  linkApprovalConfidence: 0.95, warnConfidence: 0.85, muteConfidence: 0.95, repeatWindowDays: 7,
  muteMinutes: Object.freeze([30, 180, 1440]),
});
const DEFAULT_INSPECTION_SETTINGS = Object.freeze({
  enabled: false, cadence: 10, verifyLinks: true, checkLongDigits: true, checkVariants: true, botReplies: false,
  dsh: Object.freeze({ baseUrl: '', inspectionSessionId: '', maintenanceSessionId: '' }), policy: INSPECTION_POLICY,
});

const DAY = 86_400_000;
const LINK_TTL = 2 * 60_000;
const AUDIT_TTL = 30 * DAY;
const MAX_AUDIT = 2000;
const MAX_OUTBOX = 256;
const MAX_BATCH = 100;
// Six decimal digits or more; formatting-only gaps don't break the run.
const LONG_DIGITS = /\p{Nd}(?:\p{Cf}*\p{Nd}){5,}/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const SESSION_REFERENCE = /^(?:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127})?$/u;
const violations = new Set(['harassment', 'targeted_insult', 'incitement', 'threat', 'doxxing', 'explicit_sexual', 'spam']);
const nonViolations = new Set(['clean', 'unclear', 'political_discussion', 'criticism', 'disagreement']);
const variantHint = createDanmakuFilter(['瑟琴', '涩情', '煞笔', '亻尔女马']);
const own = Object.hasOwn;

function exactObject(value, keys) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => own(value, key) && own(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

const invalid = message => new ContentError(400, message);
const unavailable = () => new ContentError(503, 'AI 巡检存储暂时不可用');
const validId = value => typeof value === 'string' && value.length === 36 && UUID.test(value);
const validSubjectKey = value => typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/u.test(value);
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
const validConfidence = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const wholePercent = (value, min) => validConfidence(value) && value >= min && value === Math.round(value * 100) / 100;
const wholeBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function validateInspectionPolicy(input) {
  if (!exactObject(input, ['linkApprovalConfidence', 'warnConfidence', 'muteConfidence', 'repeatWindowDays', 'muteMinutes'])) {
    throw invalid('请提交完整的 AI 巡检处罚规则');
  }
  const { linkApprovalConfidence, warnConfidence, muteConfidence, repeatWindowDays, muteMinutes } = input;
  if (!wholePercent(linkApprovalConfidence, .90) || !wholePercent(warnConfidence, .75) || !wholePercent(muteConfidence, .95) ||
      warnConfidence > muteConfidence || !wholeBetween(repeatWindowDays, 1, 30) ||
      !Array.isArray(muteMinutes) || muteMinutes.length !== 3 || ![0, 1, 2].every(index => own(muteMinutes, index) &&
        wholeBetween(muteMinutes[index], 1, 1440) && (index === 0 || muteMinutes[index - 1] < muteMinutes[index]))) {
    throw invalid('AI 巡检置信度须为有效的整数百分比，禁言时长须为递增的 1–1440 分钟');
  }
  return { linkApprovalConfidence, warnConfidence, muteConfidence, repeatWindowDays, muteMinutes: [...muteMinutes] };
}

function normalizeDshOrigin(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 96 || value.trim() !== value ||
      !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/iu.test(value)) {
    throw invalid('DSH 地址须为本机 HTTP 或 HTTPS 源地址');
  }
  try {
    const url = new URL(value);
    if (url.port === '0') throw new Error();
    return url.origin;
  } catch {
    throw invalid('DSH 地址的端口无效');
  }
}

function validateInspectionSettings(input) {
  const switches = ['enabled', 'verifyLinks', 'checkLongDigits', 'checkVariants', 'botReplies'];
  if (!exactObject(input, [...switches, 'cadence', 'dsh', 'policy']) || switches.some(key => typeof input[key] !== 'boolean') ||
      !wholeBetween(input.cadence, 1, MAX_BATCH) ||
      !exactObject(input.dsh, ['baseUrl', 'inspectionSessionId', 'maintenanceSessionId'])) {
    throw invalid('AI 巡检设置字段无效；批次大小须为 1–100 条');
  }
  const { baseUrl, inspectionSessionId, maintenanceSessionId } = input.dsh;
  if (![inspectionSessionId, maintenanceSessionId].every(value => typeof value === 'string' && value.length <= 128 &&
      !/\s/u.test(value) && SESSION_REFERENCE.test(value))) {
    throw invalid('DSH 会话 ID 格式无效');
  }
  return {
    enabled: input.enabled, cadence: input.cadence, verifyLinks: input.verifyLinks, checkLongDigits: input.checkLongDigits,
    checkVariants: input.checkVariants, botReplies: input.botReplies,
    dsh: { baseUrl: normalizeDshOrigin(baseUrl), inspectionSessionId, maintenanceSessionId }, policy: validateInspectionPolicy(input.policy),
  };
}

function inspectionSettingsEtag(input) {
  const settings = validateInspectionSettings(input);
  return `"${createHash('sha256').update(JSON.stringify(settings)).digest('hex')}"`;
}

const nonPublicV4 = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) nonPublicV4.addSubnet(address, bits);
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const nonPublicV6 = new BlockList();
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  nonPublicV6.addSubnet(address, bits, 'ipv6');
}

const localSuffix = /(?:^|\.)(?:localhost|local|internal|lan|home|home\.arpa|onion|corp|test|invalid|example)$/u;
const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const bareSuffix = /\.(?:com|org|net|edu|gov|io|dev|app|cn|jp|uk|top|me|xyz|info|co|tv|gg|link)$/iu;
// Only the links returned here may become clickable. Bare suffixes are intentionally conservative.
const linkStart = () => /[a-z][a-z0-9+.-]*:\/\/|https?:[/\\]|(?:javascript|vbscript|file|blob):(?=\S)|data:(?=[,;]|[^\s<>,]+\/[^\s<>]*,)|\/\/(?=[\p{L}\p{N}\[(])|localhost(?=:\d|\/)|www\.|[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+/giu;
const terminator = /[\p{White_Space}<>"'`，。、！？；：（）【】《》“”‘’]/u;
const brackets = { ')': '(', ']': '[', '}': '{' };
const isBareAddress = (prefix, rest) =>
  /^localhost$/iu.test(prefix) || /^www\./iu.test(prefix) || bareSuffix.test(prefix) ||
  ((isIP(prefix) === 4 || localSuffix.test(prefix.toLowerCase())) && /^(?::\d|\/)/u.test(rest));

function trimLinkEnd(raw) {
  const balance = { '(': 0, '[': 0, '{': 0 };
  let end = raw.length;
  for (const char of raw) {
    if (own(balance, char)) balance[char]++;
    else if (own(brackets, char)) balance[brackets[char]]--;
  }
  while (end > 0) {
    const char = raw[end - 1];
    if (/[.,;!?。]/u.test(char)) end--;
    else if (own(brackets, char) && balance[brackets[char]] < 0) {
      balance[brackets[char]]++;
      end--;
    } else break;
  }
  return raw.slice(0, end);
}

function preflight(raw, fuzzy) {
  if (/[\\\p{Cc}\p{Cf}\p{Cs}]/u.test(raw)) return 'ambiguous_url';
  const explicit = /^https?:\/\//iu.exec(raw);
  if (!fuzzy && !explicit) return raw.startsWith('//') ? 'ambiguous_url' : 'unsafe_scheme';
  const authority = (explicit ? raw.slice(explicit[0].length) : raw).split(/[/?#]/u, 1)[0];
  if (!authority || /[@%]/u.test(authority)) return 'ambiguous_authority';
  let url;
  try { url = new URL(explicit ? raw : `https://${raw}`); }
  catch { return 'invalid_url'; }
  const literal = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  const ip = isIP(literal);
  const risks = [];
  if (ip === 4) {
    if (nonPublicV4.check(literal)) return 'non_public_host';
    if (authority.split(':', 1)[0] !== literal) return 'ambiguous_ip';
    risks.push('ip-literal');
  } else if (ip === 6) {
    if (!globalV6.check(literal, 'ipv6') || nonPublicV6.check(literal, 'ipv6')) return 'non_public_host';
    risks.push('ip-literal');
  } else {
    const host = literal.replace(/\.$/u, '');
    if (!host.includes('.') || localSuffix.test(host)) return 'non_public_host';
    if (host.length > 253 || !host.split('.').every(label => hostLabel.test(label))) return 'invalid_url';
    if (/[^\x00-\x7f]/u.test(authority) || /(?:^|\.)xn--/u.test(host)) risks.push('idn');
  }
  if (url.port === '0' || url.href.length > 512) return 'invalid_url';
  if (url.protocol === 'http:') risks.push('http');
  if (url.port) risks.push('non-default-port');
  return { href: url.href, hostname: url.hostname, risks };
}

function hasLongDigits(text) {
  return LONG_DIGITS.test(text.normalize('NFKC'));
}

function redactDanmakuLongDigits(text) {
  // Fold numeric runs for detection without normalizing the rest of the prompt.
  return text.replace(/\p{N}(?:\p{Cf}*\p{N})*/gu, run =>
    hasLongDigits(run) ? '[long number removed]' : run);
}

function inspectDanmakuLinks(text) {
  if (typeof text !== 'string' || text.length > 4096) throw invalid('弹幕文本格式无效');
  const starts = linkStart();
  const links = [];
  for (let match; (match = starts.exec(text));) {
    const { index: start } = match;
    const prefix = match[0];
    const fuzzy = !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(prefix);
    const before = text[start - 1] ?? '';
    if (/[a-z\d_.@%/+-]/iu.test(before) || (prefix === '//' && before === ':') ||
        (fuzzy && !isBareAddress(prefix, text.slice(starts.lastIndex)))) continue;
    let end = starts.lastIndex;
    while (end < text.length && !terminator.test(text[end])) end++;
    const raw = trimLinkEnd(text.slice(start, end));
    starts.lastIndex = end;
    if (fuzzy && raw.includes('@') && raw.indexOf('@') < raw.search(/[/?#]|$/u)) continue;
    const result = preflight(raw, fuzzy);
    if (typeof result === 'string') return { links: [], rejection: result };
    if (links.length === 3) return { links: [], rejection: 'too_many_links' };
    links.push({ start, end: start + raw.length, ...result });
  }
  return { links, rejection: null };
}

function decideModerationAction(input, policy = INSPECTION_POLICY) {
  if (!exactObject(input, ['category', 'confidence', 'priorViolations']) ||
      (!violations.has(input.category) && !nonViolations.has(input.category)) || !validConfidence(input.confidence) ||
      !Number.isSafeInteger(input.priorViolations) || input.priorViolations < 0) throw invalid('AI 巡检判定格式无效');
  const { category, confidence, priorViolations } = input;
  const { warnConfidence, muteConfidence, muteMinutes } = validateInspectionPolicy(policy);
  if (category === 'unclear') return { action: 'review', muteMinutes: 0, countsAsStrike: false };
  if (!violations.has(category)) return { action: 'none', muteMinutes: 0, countsAsStrike: false };
  if (confidence < warnConfidence) return { action: 'review', muteMinutes: 0, countsAsStrike: false };
  if (confidence < muteConfidence || priorViolations === 0) {
    return { action: 'warn', muteMinutes: 0, countsAsStrike: confidence >= muteConfidence };
  }
  return { action: 'mute', muteMinutes: muteMinutes[Math.min(priorViolations - 1, muteMinutes.length - 1)], countsAsStrike: true };
}

const files = Object.freeze({ state: 'settings.json', audit: 'audit.jsonl', outbox: 'outbox.jsonl', transaction: 'transaction.json' });
const journalReasons = new Set(['cadence', 'link', 'long_digits', 'variant', 'report']);
const linkRejections = new Set([
  'unsafe_scheme', 'ambiguous_url', 'ambiguous_authority', 'invalid_url', 'non_public_host', 'ambiguous_ip', 'too_many_links',
  'inspection_disabled', 'link_verification_disabled', 'review_unavailable', 'queue_full', 'dsh_rejected', 'low_confidence', 'expired',
]);
const corrupt = () => new Error('Invalid inspection storage');
const emptyBatch = () => ({ startedAt: null, messageIds: [] });
const validIds = (value, max) => Array.isArray(value) && value.length <= max && [...value].every(validId) && new Set(value).size === value.length;

function validateState(value) {
  if (!exactObject(value, ['version', 'settings', 'batch']) || value.version !== 1 ||
      !exactObject(value.batch, ['startedAt', 'messageIds']) || !validIds(value.batch.messageIds, MAX_BATCH) ||
      (value.batch.messageIds.length ? !validTime(value.batch.startedAt) : value.batch.startedAt !== null)) throw corrupt();
  const settings = validateInspectionSettings(value.settings);
  if (value.batch.messageIds.length >= settings.cadence || (!settings.enabled && value.batch.messageIds.length)) throw corrupt();
  return { ...value, settings };
}

function validateJob(row) {
  if (!exactObject(row, ['id', 'at', 'kind', 'messageIds', 'reasons']) || !validId(row.id) || !validTime(row.at) ||
      !validIds(row.messageIds, row.kind === 'batch' ? MAX_BATCH : 1) || !row.messageIds.length ||
      !Array.isArray(row.reasons) || !row.reasons.length || new Set(row.reasons).size !== row.reasons.length ||
      !row.reasons.every(reason => journalReasons.has(reason))) throw corrupt();
  if (row.kind === 'batch' && row.reasons.length === 1 && row.reasons[0] === 'cadence') return;
  if (row.kind === 'link' && row.reasons.includes('link') && !row.reasons.includes('cadence')) return;
  if (row.kind === 'priority' && row.reasons.every(reason => reason === 'long_digits' || reason === 'variant' || reason === 'report')) return;
  throw corrupt();
}

function validateAudit(row) {
  if (!validTime(row?.at)) throw corrupt();
  if (row.event === 'link' && exactObject(row, ['at', 'event', 'messageId', 'status', 'reason']) && validId(row.messageId) &&
      (row.status === 'rejected' ? linkRejections.has(row.reason) : ['pending', 'approved'].includes(row.status) && row.reason === null)) return;
  if (row.event === 'moderation' && exactObject(row, ['at', 'event', 'messageId', 'category', 'confidence', 'priorViolations', 'decision',
    ...(own(row, 'subjectKey') ? ['subjectKey'] : [])]) && (!own(row, 'subjectKey') || validSubjectKey(row.subjectKey)) &&
      validId(row.messageId) && violations.has(row.category) && validConfidence(row.confidence) && row.confidence >= .75 &&
      Number.isSafeInteger(row.priorViolations) && row.priorViolations >= 0 &&
      exactObject(row.decision, ['action', 'muteMinutes', 'countsAsStrike'])) {
    const { action, muteMinutes, countsAsStrike } = row.decision;
    if (action === 'warn' && muteMinutes === 0 && typeof countsAsStrike === 'boolean' &&
        (!countsAsStrike || (row.confidence >= .95 && row.priorViolations === 0))) return;
    if (action === 'mute' && countsAsStrike === true && row.priorViolations > 0 &&
        row.confidence >= .95 && wholeBetween(muteMinutes, 1, 1440)) return;
  }
  if (row.event === 'queue_full' && exactObject(row, ['at', 'event', 'kind', 'count']) &&
      ((row.kind === 'priority' && row.count === 1) || (row.kind === 'batch' && wholeBetween(row.count, 1, MAX_BATCH)))) return;
  throw corrupt();
}

function validateRecords(rows, max, validate) {
  if (!Array.isArray(rows) || rows.length > max) throw corrupt();
  for (const row of rows) validate(row);
  return rows;
}

function validateOutbox(rows) {
  validateRecords(rows, MAX_OUTBOX, validateJob);
  const ids = rows.map(row => row.id);
  const messages = rows.flatMap(row => row.messageIds);
  if (new Set(ids).size !== ids.length || new Set(messages).size !== messages.length) throw corrupt();
  return rows;
}

const codecs = Object.freeze({
  state: { max: 8192, validate: validateState },
  audit: { max: 1024 * 1024, validate: rows => validateRecords(rows, MAX_AUDIT, validateAudit), lines: true },
  outbox: { max: 2 * 1024 * 1024, validate: validateOutbox, lines: true },
});
const encode = (key, value) => codecs[key]?.lines ? value.map(row => `${JSON.stringify(row)}\n`).join('') : `${JSON.stringify(value)}\n`;
const decode = (key, text) => codecs[key].validate(codecs[key].lines ?
  (text === '' ? [] : text.replace(/\n$/u, '').split('\n').map(line => JSON.parse(line))) : JSON.parse(text));

function createDanmakuInspection({ runtimeDir = process.env.TRACKER_RUNTIME_DIR || path.join(__dirname, '..', '.runtime'), now = Date.now } = {}) {
  const directory = path.resolve(runtimeDir, INSPECTION_DIRECTORY);
  let cache;
  let pending = Promise.resolve();

  async function syncDirectory() {
    if (process.platform === 'win32') return;
    const handle = await fs.open(directory, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  }

  async function atomicWrite(key, value) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(directory)).isDirectory()) throw corrupt();
    const target = path.join(directory, files[key]);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      const handle = await fs.open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(encode(key, value), 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
      await fs.rename(temp, target);
      await syncDirectory();
    } finally {
      await fs.unlink(temp).catch(() => {});
    }
  }

  async function read(key, max) {
    const file = path.join(directory, files[key]);
    const stat = await fs.lstat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stat) return undefined;
    if (!stat.isFile() || stat.size > max) throw corrupt();
    const bytes = await fs.readFile(file);
    if (bytes.length > max) throw corrupt();
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  async function finishTransaction(changes) {
    for (const [key, value] of Object.entries(changes)) await atomicWrite(key, value);
    await fs.unlink(path.join(directory, files.transaction));
    await syncDirectory();
  }

  async function load() {
    const snapshot = { state: { version: 1, settings: DEFAULT_INSPECTION_SETTINGS, batch: emptyBatch() }, audit: [], outbox: [] };
    const entry = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!entry) return snapshot;
    if (!entry.isDirectory()) throw corrupt();
    const transaction = await read('transaction', 4 * 1024 * 1024);
    if (transaction !== undefined) {
      const data = JSON.parse(transaction);
      const keys = Object.keys(data?.changes ?? {});
      if (!exactObject(data, ['version', 'changes']) || data.version !== 1 || keys.length < 2 ||
          !exactObject(data.changes, keys) || keys.some(key => !own(codecs, key))) throw corrupt();
      for (const key of keys) data.changes[key] = codecs[key].validate(data.changes[key]);
      await finishTransaction(data.changes);
    }
    for (const [key, { max }] of Object.entries(codecs)) {
      const text = await read(key, max);
      if (text !== undefined) snapshot[key] = decode(key, text);
    }
    for await (const entry of await fs.opendir(directory)) {
      const match = /^(?:settings\.json|audit\.jsonl|outbox\.jsonl|transaction\.json)\.([a-z0-9-]{36})\.tmp$/u.exec(entry.name);
      if (entry.isFile() && match && validId(match[1])) await fs.unlink(path.join(directory, entry.name));
    }
    return snapshot;
  }

  // Serialize writes and replay any durable transaction before reading its component files.
  function run(operation) {
    const task = pending.then(async () => {
      let snapshot;
      try { snapshot = cache ??= await load(); }
      catch { throw unavailable(); }
      const at = now();
      if (!validTime(at)) throw unavailable();
      const draft = { ...snapshot };
      pruneDraft(draft, at);
      const result = operation(draft, at);
      const changes = Object.fromEntries(Object.keys(codecs).filter(key => draft[key] !== snapshot[key]).map(key => [key, draft[key]]));
      const keys = Object.keys(changes);
      try {
        if (keys.length === 1) await atomicWrite(keys[0], changes[keys[0]]);
        else if (keys.length > 1) {
          await atomicWrite('transaction', { version: 1, changes });
          await finishTransaction(changes);
        }
      } catch {
        cache = undefined;
        throw unavailable();
      }
      cache = draft;
      return structuredClone(result);
    });
    pending = task.catch(() => {});
    return task;
  }

  function appendAudit(draft, row) {
    draft.audit = [...draft.audit.slice(-(MAX_AUDIT - 1)), row];
  }

  function linkResult(draft, messageId) {
    if (draft.outbox.some(job => job.kind === 'link' && job.messageIds[0] === messageId)) return { linkStatus: 'pending', reason: null };
    for (let index = draft.audit.length - 1; index >= 0; index--) {
      const row = draft.audit[index];
      if (row.event === 'link' && row.messageId === messageId && row.status !== 'pending') return { linkStatus: row.status, reason: row.reason };
    }
    return { linkStatus: 'none', reason: null };
  }

  function pruneDraft(draft, at) {
    const kept = draft.audit.filter(row => at - row.at < AUDIT_TTL);
    if (kept.length !== draft.audit.length) draft.audit = kept;
    const live = draft.outbox.filter(job => at - job.at < (job.kind === 'link' ? LINK_TTL : DAY));
    if (live.length !== draft.outbox.length) {
      for (const job of draft.outbox) {
        if (job.kind === 'link' && at - job.at >= LINK_TTL) {
          appendAudit(draft, { at, event: 'link', messageId: job.messageIds[0], status: 'rejected', reason: 'expired' });
        }
      }
      draft.outbox = live;
    }
    if (draft.state.batch.startedAt !== null && at - draft.state.batch.startedAt >= DAY) {
      draft.state = { ...draft.state, batch: emptyBatch() };
    }
  }

  async function writeSettings(input, { ifMatch } = {}) {
    if (typeof ifMatch !== 'string' || !ifMatch) throw new ContentError(428, '请先读取巡检设置，再使用 If-Match 保存');
    const settings = validateInspectionSettings(input);
    return run((draft, at) => {
      const previous = draft.state.settings;
      if (ifMatch !== inspectionSettingsEtag(previous)) throw new ContentError(412, '巡检设置已更新，请重新读取后合并修改');
      const connectionChanged = previous.dsh.baseUrl !== settings.dsh.baseUrl ||
        previous.dsh.inspectionSessionId !== settings.dsh.inspectionSessionId;
      draft.state = { version: 1, settings, batch: settings.enabled && settings.cadence === previous.cadence ? draft.state.batch : emptyBatch() };
      if (!settings.enabled || !settings.verifyLinks || connectionChanged) {
        const reason = !settings.enabled ? 'inspection_disabled' : !settings.verifyLinks ? 'link_verification_disabled' : 'review_unavailable';
        for (const job of draft.outbox) {
          if (job.kind === 'link') appendAudit(draft, { at, event: 'link', messageId: job.messageIds[0], status: 'rejected', reason });
        }
        const retained = settings.enabled ? draft.outbox.filter(job => job.kind !== 'link') : [];
        if (retained.length !== draft.outbox.length) draft.outbox = retained;
      }
      return settings;
    });
  }

  function queue(draft, at, kind, messageIds, reasons) {
    if (draft.outbox.length >= MAX_OUTBOX) return null;
    const job = { id: randomUUID(), at, kind, messageIds, reasons };
    draft.outbox = [...draft.outbox, job];
    return job;
  }

  async function submit(input, { reviewAvailable = false, variantMatch = false } = {}) {
    if (!exactObject(input, ['messageId', 'text']) || !validId(input.messageId) || typeof input.text !== 'string' ||
        input.text.length > 120 || !cleanDanmakuText(input.text) || typeof reviewAvailable !== 'boolean' ||
        typeof variantMatch !== 'boolean') throw invalid('AI 巡检消息格式无效');
    const { messageId, text } = input;
    const { links, rejection } = inspectDanmakuLinks(text);
    return run((draft, at) => {
      if (linkResult(draft, messageId).linkStatus !== 'none' || draft.state.batch.messageIds.includes(messageId) ||
          draft.outbox.some(job => job.messageIds.includes(messageId))) throw new ContentError(409, '此弹幕已提交巡检');
      const settings = draft.state.settings;
      const triggers = [];
      if (settings.enabled) {
        if (settings.checkLongDigits && hasLongDigits(text)) triggers.push('long_digits');
        if (settings.checkVariants && (variantMatch || variantHint(text))) triggers.push('variant');
      }
      if (links.length || rejection) {
        const reasons = ['link', ...triggers];
        const blocked = rejection || (!settings.enabled ? 'inspection_disabled' : !settings.verifyLinks ? 'link_verification_disabled' :
          !reviewAvailable ? 'review_unavailable' : null);
        const job = blocked ? null : queue(draft, at, 'link', [messageId], reasons);
        const linkStatus = job ? 'pending' : 'rejected';
        const reason = job ? null : blocked ?? 'queue_full';
        appendAudit(draft, { at, event: 'link', messageId, status: linkStatus, reason });
        return { linkStatus, reason, triggers: reasons, jobs: job ? [job] : [] };
      }
      let job;
      if (triggers.length) {
        job = queue(draft, at, 'priority', [messageId], triggers);
        if (!job) appendAudit(draft, { at, event: 'queue_full', kind: 'priority', count: 1 });
      } else if (settings.enabled) {
        const { startedAt, messageIds } = draft.state.batch;
        const ids = [...messageIds, messageId];
        const due = ids.length === settings.cadence;
        draft.state = { ...draft.state, batch: due ? emptyBatch() : { startedAt: startedAt ?? at, messageIds: ids } };
        if (due) {
          triggers.push('cadence');
          job = queue(draft, at, 'batch', ids, triggers);
          if (!job) appendAudit(draft, { at, event: 'queue_full', kind: 'batch', count: ids.length });
        }
      }
      return { linkStatus: 'none', reason: triggers.length && !job ? 'queue_full' : null, triggers, jobs: job ? [job] : [] };
    });
  }

  async function requestReportReview(input) {
    if (!exactObject(input, ['messageId', 'text']) || !validId(input.messageId) || typeof input.text !== 'string' ||
        input.text.length > 120 || !cleanDanmakuText(input.text)) throw invalid('举报复核消息格式无效');
    const { links, rejection } = inspectDanmakuLinks(input.text);
    if (links.length || rejection) throw invalid('含链接的弹幕不能通过举报复核入口提交');
    const { messageId, text } = input;
    return run((draft, at) => {
      if (!draft.state.settings.enabled) return { available: false, jobId: null, queued: false };
      const existing = draft.outbox.find(job => job.messageIds.includes(messageId));
      if (existing) return existing.kind === 'link'
        ? { available: false, jobId: null, queued: false }
        : { available: true, jobId: existing.id, queued: false };
      if (draft.outbox.length >= MAX_OUTBOX) {
        appendAudit(draft, { at, event: 'queue_full', kind: 'priority', count: 1 });
        return { available: false, jobId: null, queued: false };
      }
      const wasBatched = draft.state.batch.messageIds.includes(messageId);
      const remaining = wasBatched ? draft.state.batch.messageIds.filter(id => id !== messageId) : draft.state.batch.messageIds;
      const job = queue(draft, at, 'priority', [messageId], ['report']);
      if (!job) {
        appendAudit(draft, { at, event: 'queue_full', kind: 'priority', count: 1 });
        return { available: false, jobId: null, queued: false };
      }
      if (wasBatched) draft.state = { ...draft.state, batch: remaining.length
        ? { ...draft.state.batch, messageIds: remaining } : emptyBatch() };
      return { available: true, jobId: job.id, queued: true };
    });
  }

  async function resolveLink(input) {
    if (!exactObject(input, ['messageId', 'decision', 'confidence']) || !validId(input.messageId) ||
        !['approved', 'rejected', 'unavailable'].includes(input.decision) || !validConfidence(input.confidence)) {
      throw invalid('链接巡检判定格式无效');
    }
    const { messageId, decision, confidence } = input;
    return run((draft, at) => {
      const current = linkResult(draft, messageId);
      if (current.linkStatus !== 'pending') return { ...current, changed: false };
      let reason = null;
      if (decision === 'unavailable') reason = 'review_unavailable';
      else if (decision === 'rejected') reason = 'dsh_rejected';
      else if (confidence < draft.state.settings.policy.linkApprovalConfidence) reason = 'low_confidence';
      const linkStatus = reason ? 'rejected' : 'approved';
      draft.outbox = draft.outbox.filter(job => job.kind !== 'link' || job.messageIds[0] !== messageId);
      appendAudit(draft, { at, event: 'link', messageId, status: linkStatus, reason });
      return { linkStatus, reason, changed: true };
    });
  }

  async function getLinkStatus(messageId) {
    if (!validId(messageId)) throw invalid('弹幕 ID 无效');
    return run(draft => linkResult(draft, messageId));
  }

  async function acknowledgeJob(id) {
    if (!validId(id)) throw invalid('巡检任务 ID 无效');
    return run(draft => {
      const rest = draft.outbox.filter(job => job.id !== id || job.kind === 'link');
      if (rest.length === draft.outbox.length) return false;
      draft.outbox = rest;
      return true;
    });
  }

  async function recordModeration(input) {
    const extras = input && typeof input === 'object' ? ['priorViolations', 'subjectKey'].filter(key => own(input, key)) : [];
    if (!exactObject(input, ['messageId', 'category', 'confidence', ...extras]) || !validId(input.messageId) ||
        (input.subjectKey !== undefined && !validSubjectKey(input.subjectKey))) {
      throw invalid('弹幕巡检判定格式无效');
    }
    const { messageId, category, confidence, subjectKey, priorViolations: fallbackCount = 0 } = input;
    if (!Number.isSafeInteger(fallbackCount) || fallbackCount < 0) throw invalid('巡检违规次数无效');
    return run((draft, at) => {
      const { policy } = draft.state.settings;
      // Count only recorded high-confidence strikes in the configured rolling window.
      const priorViolations = subjectKey === undefined ? fallbackCount : draft.audit.filter(row => row.event === 'moderation' &&
        row.subjectKey === subjectKey && row.decision.countsAsStrike && row.at <= at && at - row.at < policy.repeatWindowDays * DAY).length;
      const verdict = { category, confidence, priorViolations };
      const decision = decideModerationAction(verdict, policy);
      const previous = draft.audit.find(row => row.event === 'moderation' && row.messageId === messageId);
      if (previous) return { ...previous.decision, newlyRecorded: false };
      if (!draft.outbox.some(job => job.kind !== 'link' && job.messageIds.includes(messageId))) {
        throw new ContentError(409, '弹幕不在有效巡检任务中');
      }
      const newlyRecorded = decision.action === 'warn' || decision.action === 'mute';
      if (newlyRecorded) appendAudit(draft, { at, event: 'moderation', messageId, ...verdict, decision,
        ...(subjectKey && decision.countsAsStrike ? { subjectKey } : {}) });
      return { ...decision, newlyRecorded };
    });
  }

  return {
    readSettings: () => run(draft => draft.state.settings), writeSettings, submit, requestReportReview, resolveLink, getLinkStatus,
    listOutbox: () => run(draft => draft.outbox), acknowledgeJob, recordModeration,
    listAudit: () => run(draft => draft.audit.map(({ subjectKey, ...row }) => row)),
    prune: () => run(() => undefined), flush: () => pending,
  };
}

module.exports = {
  createDanmakuInspection, validateInspectionSettings, validateInspectionPolicy, inspectionSettingsEtag,
  inspectDanmakuLinks, redactDanmakuLongDigits, decideModerationAction, DEFAULT_INSPECTION_SETTINGS, INSPECTION_POLICY, BOT_IDENTITY,
};
