'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { ContentError } = require('./_content');
const { cleanDanmakuText } = require('./_danmaku-filter');
const { overall } = require('../assets/port-score');
const { AI_NICKNAME, AI_COLOR, cleanAiText, validDanmakuAiPage, MAX_PUBLIC_AI_CPS, DANMAKU_QUESTION_TTL_MS } = require('./_danmaku-relations');
const { createDshGatewayClient } = require('./_dsh-gateway-client');
const { createDanmakuHarness } = require('./_danmaku-harness');
const {
  pageForFact, resolveDanmakuLocale, planDanmakuSiteReply, answerDanmakuSiteReply, isDanmakuFollowup, resolveDanmakuFollowup,
} = require('./_danmaku-site-facts');
const { normalizeSearchSource } = require('../assets/danmaku-answer-links');
const { normalizePublicHost } = require('./_danmaku-link-rules');
const {
  createDanmakuInspection, inspectDanmakuLinks, redactDanmakuLongDigits, inspectionSettingsEtag, DEFAULT_INSPECTION_SETTINGS,
} = require('./_danmaku-inspection');

const WORKSPACE = 'Ramirinko弹幕检查';
const SKILL = 'ramirinko-danmaku-inspection';
const SKILL_SOURCE = path.join(__dirname, '..', 'dsh', WORKSPACE, 'SKILL.md');
const MAX_QUESTIONS = 8;
const SITE_SKILLS_PER_ACTOR = 3;
const GUEST_QUESTION_COOLDOWN_MS = 60_000;
const MEMBER_QUESTION_COOLDOWN_MS = 5_000;
const MAX_RECENT_QUESTIONS = 256;
const CONVERSATION_TTL_MS = 10 * 60_000;
const MAX_CONVERSATIONS = 256;
const FOLLOWUP_CLARIFICATION = Object.freeze({
  'zh-CN': '我没找到你指的内容。可以引用我的上一条回复，或者告诉我具体名称。',
  'zh-Hant': '我沒找到你指的內容。可以引用我的上一則回覆，或者告訴我具體名稱。',
  en: 'I couldn’t tell what you meant. Reply to my earlier answer, or tell me what it’s called.',
  ja: 'どの話か分かりませんでした。前の回答に返信するか、名前を教えてください。',
});
const QUESTION_TIMEOUT_MS = DANMAKU_QUESTION_TTL_MS;
const QUESTION_FALLBACKS = Object.freeze({
  'zh-CN': ['我只回答与本站及其追踪项目有关的问题。', '本站目前没有足够的公开资料回答这个问题。'],
  'zh-Hant': ['我只回答與本站及其追蹤專案有關的問題。', '本站目前沒有足夠的公開資料回答這個問題。'],
  en: ['I only answer questions about this site and the projects it tracks.', 'There is not enough public information to answer that yet.'],
  ja: ['このサイトと、ここで追跡しているプロジェクトについてお答えします。', 'この質問に答えられる公開情報がまだありません。'],
});
const MENTION_FALLBACKS = Object.freeze({
  'zh-CN': ['我在，请补充问题，或回复具体弹幕举报。', '该弹幕未达到处理标准，未执行处罚。', '已按本站规则处理所指向的弹幕。'],
  'zh-Hant': ['我在，請補充問題，或回覆具體彈幕舉報。', '該彈幕未達處理標準，未執行處罰。', '已按本站規則處理所指向的彈幕。'],
  en: ['I’m here. Add a question or reply to a specific danmaku to report it.', 'That message did not meet the action threshold.', 'The reported message was handled under the site rules.'],
  ja: ['います。質問を補足するか、対象の弾幕に返信して報告してください。', 'その弾幕は対応基準に達していないため、処分していません。', '報告された弾幕をサイトの規則に従って処理しました。'],
});
const PUBLISH_FALLBACKS = Object.freeze({
  'zh-CN': { greeting: '我在。你想问什么？', about: '这是本站根据社区资料整理的进度，不是游戏厂商发布的公告。',
    unavailable: '这条回复暂时无法显示，可以在站内查看相关资料。' },
  'zh-Hant': { greeting: '我在。你想問什麼？', about: '這是本站根據社區資料整理的進度，不是遊戲廠商發布的公告。',
    unavailable: '這則回覆暫時無法顯示，可以在站內查看相關資料。' },
  en: { greeting: 'I’m here. What would you like to ask?', about: 'This is a community tracker, not an official announcement from the game publisher.',
    unavailable: 'This answer could not be shown. You can still check the information on the site.' },
  ja: { greeting: 'います。何を聞きたいですか？', about: 'これはコミュニティの情報をまとめた進捗で、ゲーム会社の公式発表ではありません。',
    unavailable: '回答を表示できませんでした。関連情報はサイト内で確認できます。' },
});
const MAX_SUBMISSIONS = 256;
const LINK_WAIT_MS = 90_000; // Below the public review and outbox TTLs (120 s).
const DECISION_WAIT_MS = 38_000;
const MESSAGE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const SAFE_CATEGORIES = new Set(['harassment', 'targeted_insult', 'incitement', 'threat', 'explicit_sexual', 'spam', 'doxxing']);
const SAFE_DISCUSSION = new Set(['clean', 'political_discussion', 'criticism', 'disagreement']);
const PROVIDER_ACTIVITY_PHASES = new Set(['waiting', 'thinking', 'writing', 'retry']);
const safeCode = code => typeof code === 'string' && /^[a-z_]{1,48}$/u.test(code) ? code : 'unavailable';
const hostKey = name => name.toLowerCase().replace(/\.$/u, '');

function publicSiteFacts(snapshot) {
  const { content, updatedAt } = snapshot ?? {};
  const timestamp = Date.parse(updatedAt);
  if (!content || !Number.isFinite(timestamp)) return [];
  const asOf = new Date(timestamp).toISOString();
  const result = [];
  const add = (id, text, source = '/api/content') => {
    if (typeof text !== 'string') return;
    const value = [...text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').trim()].slice(0, 320).join('');
    if (value) result.push({ id, text: value, source, asOf });
  };
  add('site.about', '本站是 GTA VI PC 移植的非官方社区观测站。本站进度不是 Rockstar Games 的官方公告或发售日期。');
  add('roadmap.playability', content.roadmap?.playability?.summary);
  const progress = content.roadmap?.gameplayProgress;
  add('roadmap.gameplay', [progress?.title, progress?.note].filter(value => typeof value === 'string').join('：'));
  const projects = content.projects ?? [];
  const privateProjects = content.roadmap?.privateRepositories ?? (content.roadmap?.communityBuild ? [content.roadmap.communityBuild] : []);
  const scores = overall([...projects, ...privateProjects]);
  if (scores.leader) add('roadmap.score', `本站评分 ${scores.score}/100，榜首 ${scores.leader.project.title}，最远阶段为${scores.furthestMilestoneLabel}。`, '/api/dashboard');
  const latestNews = [...(content.news ?? [])].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  for (const [index, item] of latestNews.slice(0, 3).entries()) {
    const factId = index === 0 ? 'news.latest' : `news.${createHash('sha256').update(String(item?.id ?? item?.title)).digest('hex').slice(0, 12)}`;
    if (typeof item?.title === 'string') add(factId,
      [item.date, item.title].filter(value => typeof value === 'string').join(' '), '/api/dashboard');
  }
  for (const [index, item] of (content.announcements?.items ?? []).slice(0, 2).entries()) {
    if (typeof item?.title === 'string') add(`cyberleek.${index + 1}`, [item.title, item.summary].filter(value => typeof value === 'string').join('；'));
  }
  for (const { project: item, score } of scores.ranked.slice(0, 3)) {
    if (typeof item?.title === 'string') add(`archive.${createHash('sha256').update(String(item.repo ?? item.id ?? item.title)).digest('hex').slice(0, 12)}`,
      [item.title, `本站评分 ${score}/100`, item.progress ?? item.summary]
        .filter(value => typeof value === 'string').join('。'), '/api/dashboard');
  }
  return result.slice(0, 12);
}

const moderationTimeout = () => Object.assign(new Error('Moderation result unavailable'), { code: 'review_timeout' });

function citationsFromFacts(sourceIds, facts) {
  const citations = new Map();
  for (const id of sourceIds) {
    const fact = facts.find(entry => entry.id === id);
    if (!fact) continue;
    const url = normalizeSearchSource(fact.source);
    if (url) citations.set(url, { url });
    else {
      const page = pageForFact(fact);
      if (validDanmakuAiPage(page)) citations.set(page, { page });
    }
    if (citations.size === 5) break;
  }
  return [...citations.values()];
}

function createSkillManager(workspace) {
  let tail = Promise.resolve();
  const manageable = Boolean(workspace && path.isAbsolute(workspace) && path.basename(path.resolve(workspace)) === WORKSPACE);
  async function paths(create) {
    const root = path.resolve(workspace);
    if (!(await fs.lstat(root)).isDirectory() || path.relative(root, await fs.realpath(root)) !== '') throw new Error('workspace');
    let dir = root;
    for (const component of ['.agents', 'skills', SKILL]) {
      dir = path.join(dir, component);
      if (create) await fs.mkdir(dir, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      if (!(await fs.lstat(dir)).isDirectory() || path.relative(dir, await fs.realpath(dir)) !== '') throw new Error('skill directory');
    }
    return { dir, file: path.join(dir, 'SKILL.md') };
  }
  async function read(file) {
    const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!stat) return null;
    if (!stat.isFile() || stat.size > 32 * 1024) throw new Error('skill file');
    return fs.readFile(file);
  }
  async function installed() {
    if (!manageable) return false;
    try {
      const target = await paths(false);
      const current = await read(target.file);
      return current?.equals(await read(SKILL_SOURCE)) === true;
    } catch { return false; }
  }
  function change(install) {
    const task = tail.then(async () => {
      if (!manageable) return { installed: false, manageable: false, message: '请在部署端指定专用 DSH 工作目录，再安装内置技能。' };
      try {
        const source = await read(SKILL_SOURCE);
        if (!source?.length) throw new Error('skill source');
        const target = await paths(install).catch(error => { if (!install && error.code === 'ENOENT') return null; throw error; });
        const current = target && await read(target.file);
        if (current && !current.equals(source)) throw new ContentError(409, '工作目录已有不同版本的技能，未覆盖或移除。');
        if (install && !current) {
          const temp = path.join(target.dir, `${randomUUID()}.tmp`);
          try {
            await fs.writeFile(temp, source, { flag: 'wx', mode: 0o600 });
            await fs.link(temp, target.file);
          } finally { await fs.unlink(temp).catch(() => {}); }
        } else if (!install && current) await fs.unlink(target.file);
        return { installed: install, manageable, message: install ? '已安装内置技能。请在 DSH 重新打开纪检工作目录。' : '已卸载内置技能，未删除工作目录或历史。' };
      } catch (error) {
        if (error instanceof ContentError) throw error;
        throw new ContentError(503, '无法更改 DSH 工作目录中的技能，请检查目录和部署权限。');
      }
    });
    tail = task.catch(() => {});
    return task;
  }
  return { installed, manageable, change };
}

function inspectLinks(text) {
  const { links, rejection } = inspectDanmakuLinks(text);
  return { found: Boolean(rejection || links.length), safe: !rejection, links,
  };
}

// Release the queue on timeout/cancellation even if a provider or fact lookup is slow to stop.
async function runAbortable(signal, run) {
  signal.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run();
    })]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function createSiteDanmakuInspection({
  runtimeDir, now = Date.now, publicOrigin, getFacts = () => [],
  getNativeFacts, getSiteFacts, searchSiteFacts, suggestPage,
  gatewayOrigin = process.env.TRACKER_DSH_GATEWAY_ORIGIN || '',
  apiKey = process.env.TRACKER_DSH_GATEWAY_KEY || '',
  allowedSessionId = process.env.TRACKER_DSH_INSPECTION_SESSION_ID || '',
  allowedMaintenanceId = process.env.TRACKER_DSH_MAINTENANCE_SESSION_ID || '',
  linkHosts = process.env.TRACKER_DANMAKU_LINK_HOSTS || '',
  linkRules, linkRuleAudit,
  workspace = process.env.TRACKER_DSH_SKILL_WORKSPACE || '',
  clientFactory = createDshGatewayClient,
  nativeApiKey = process.env.TRACKER_DANMAKU_AI_KEY || '',
  nativeModel = process.env.TRACKER_DANMAKU_AI_MODEL || undefined,
  providerMode = process.env.TRACKER_DANMAKU_AI_PROVIDER || (nativeApiKey ? 'native' : 'dsh'),
  nativeClientFactory = createDanmakuHarness,
  harnessSettings, harnessRuns,
  pollIntervalMs = 800,
} = {}) {
  const native = providerMode === 'native';
  const hasSiteTools = typeof getSiteFacts === 'function';
  const keyConfigured = native ? typeof nativeApiKey === 'string' && !!nativeApiKey.trim() : Boolean(apiKey);
  const store = createDanmakuInspection({ runtimeDir, now });
  const skills = createSkillManager(providerMode === 'dsh' || harnessSettings ? workspace : '');
  let nativeClient, dshClient, dshSignature;
  const isNative = value => typeof value?.runModeration === 'function';
  const configuredHosts = new Set();
  for (const value of String(linkHosts).split(',').slice(0, 64)) {
    try { configuredHosts.add(normalizePublicHost(value.trim())); } catch { /* Ignore invalid deployment entries. */ }
  }
  try { if (publicOrigin) configuredHosts.add(normalizePublicHost(new URL(publicOrigin).hostname)); } catch { /* No implicit host. */ }
  const safeReviewUrl = entry => {
    try {
      const url = new URL(entry.href);
      return ['https:', 'http:'].includes(url.protocol) &&
        !entry.risks.some(risk => !['http', 'idn'].includes(risk)) &&
        ![...url.searchParams.keys(), ...url.searchParams.values()]
          .some(value => /[:\\/]|[\p{Cc}\p{Cf}]/u.test(value));
    } catch { return false; }
  };
  const trustedLink = check => check.safe && check.links.length > 0 && check.links.every(safeReviewUrl);

  async function linkPolicy(text) {
    const check = inspectLinks(text);
    if (!check.found) return { decision: 'allow', hosts: [] };
    if (!check.safe || check.links.length === 0) {
      return { decision: 'deny', hosts: [], code: 'unsafe_link' };
    }
    const hosts = [];
    for (const entry of check.links) {
      if (!safeReviewUrl(entry)) return { decision: 'deny', hosts, code: 'unsafe_link' };
      try {
        const host = normalizePublicHost(new URL(entry.href).hostname);
        hosts.push(host);
      } catch {
        return { decision: 'deny', hosts, code: 'unsafe_link' };
      }
    }
    const uniqueHosts = [...new Set(hosts)];
    const matches = new Map();
    if (linkRules) {
      if (typeof linkRules.match !== 'function') return { decision: 'unavailable', hosts: uniqueHosts, code: 'link_rules_unavailable' };
      try {
        for (const host of uniqueHosts) {
          const match = await linkRules.match(host);
          if (!match || !['allow', 'deny', 'review'].includes(match.decision)) throw new Error('Invalid link-rule result');
          matches.set(host, match.decision);
        }
      } catch (error) {
        return { decision: 'unavailable', hosts: uniqueHosts, code: safeCode(error?.code) === 'unavailable'
          ? 'link_rules_unavailable' : safeCode(error?.code) };
      }
    }
    if (uniqueHosts.some(host => matches.get(host) === 'deny')) {
      return { decision: 'deny', hosts: uniqueHosts, code: 'unsafe_link' };
    }
    if (uniqueHosts.every(host => configuredHosts.has(host) || matches.get(host) === 'allow')) {
      return { decision: 'allow', hosts: uniqueHosts };
    }
    return { decision: 'review', hosts: uniqueHosts };
  }

  async function recordAiMany(hosts, decision) {
    if (!linkRules) return;
    const before = linkRuleAudit && typeof linkRules.recordAiManyWithChanges !== 'function' && typeof linkRules.read === 'function'
      ? await linkRules.read() : null;
    let updated, changes;
    if (linkRuleAudit && typeof linkRules.recordAiManyWithChanges === 'function') {
      const outcome = await linkRules.recordAiManyWithChanges(hosts, decision);
      updated = outcome.results;
      changes = outcome.changes;
    } else if (typeof linkRules.recordAiMany === 'function') updated = await linkRules.recordAiMany(hosts, decision);
    else if (hosts.length === 1 && typeof linkRules.recordAi === 'function') {
      // Preserve compatibility for a one-host legacy store. Multiple independent
      // writes could leave a partially trusted multi-link message, so fail closed.
      updated = await linkRules.recordAi(hosts[0], decision);
    } else {
      throw Object.assign(new Error('Atomic link-rule batch updates are unavailable'), { code: 'link_rules_unavailable' });
    }
    if (linkRuleAudit) {
      if (!Array.isArray(changes) && before) {
        const results = Array.isArray(updated) ? updated : [updated];
        changes = [];
        for (const [index, host] of hosts.entries()) {
          const result = results[index];
          if (result?.rule?.source !== 'ai' || !['allow', 'deny'].includes(result.decision)) continue;
          const previousAllow = before.allow.some(rule => rule.host === host);
          const previousDeny = before.deny.some(rule => rule.host === host);
          const fromBucket = previousAllow ? 'allow' : previousDeny ? 'deny' : null;
          const toBucket = result.decision;
          if (fromBucket === toBucket && (previousAllow || previousDeny)) continue;
          changes.push({ action: fromBucket && fromBucket !== toBucket ? 'move' : 'add', host, fromBucket, toBucket });
        }
      }
      for (const change of changes || []) await linkRuleAudit.append({ ...change, source: 'auto' });
    }
    return updated;
  }
  let settings = DEFAULT_INSPECTION_SETTINGS;
  let configLoaded = false;
  let skillInstalled = false;
  let generation = 0;
  let hooks;
  let running, replyWorker;
  let dshTail = Promise.resolve();
  const moderationInFlight = new Set();
  let closed = false;
  let submitting = 0;
  let timer;
  let pruningTimer;
  let healthDeadline = 0;
  let healthCall;
  let retryAfter = 0, replyRetryAfter = 0;
  let lastError;
  const pendingLinks = new Map();
  const questions = [];
  let activeQuestion;
  let activeBatch;
  const recentQuestions = new Map();
  const conversations = new Map(); // Only successful public exchanges; keys are existing opaque sender subjects.
  const offsets = new Map();
  let pinned = '';
  try {
    const url = new URL(gatewayOrigin);
    if (url.href === `${url.origin}/` && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) pinned = url.origin;
  } catch { /* A deployment must opt in and pin the local gateway. */ }

  function dsh() {
    if (!apiKey || closed || !configLoaded) return null;
    const { baseUrl, inspectionSessionId, maintenanceSessionId } = settings.dsh;
    if ((skills.manageable && !skillInstalled) || !baseUrl || baseUrl !== pinned ||
        !allowedSessionId || inspectionSessionId !== allowedSessionId) return null;
    const maintenance = maintenanceSessionId && maintenanceSessionId === allowedMaintenanceId && maintenanceSessionId !== inspectionSessionId;
    const signature = `${baseUrl} ${inspectionSessionId} ${maintenance || ''}`;
    if (dshSignature !== signature) {
      dshSignature = signature;
      try { dshClient = clientFactory({ baseUrl, apiKey, inspectionSessionId,
        ...(maintenance && { maintenanceSessionId, allowMaintenanceHistory: true }), timeoutMs: 4000 }); }
      catch { dshClient = null; }
    }
    return dshClient;
  }

  function client(channel = 'inspection', guard = false) {
    if (closed || !configLoaded) return null;
    const chosen = harnessSettings?.select(channel, { guard });
    if (chosen !== undefined) return chosen?.profile === 'dsh' ? dsh() : chosen?.provider ?? null;
    if (!keyConfigured) return null;
    if (native) {
      if (nativeClient === undefined) {
        try {
          const harness = nativeClientFactory({ apiKey: nativeApiKey, model: nativeModel, fetch: globalThis.fetch });
          nativeClient = ['runSiteQuestion', 'runModeration', 'health'].every(method => typeof harness?.[method] === 'function') ? harness : null;
        } catch { nativeClient = null; }
      }
      return nativeClient;
    }
    // Don't silently fall back to a different provider on a configuration typo.
    return providerMode === 'dsh' ? dsh() : null;
  }

  const initial = Promise.all([store.readSettings(), skills.installed(), harnessSettings?.ready]).then(([value, installed]) => {
    settings = value;
    skillInstalled = installed;
    configLoaded = true;
  }, () => { /* Keep links closed and ordinary chat independent of AI storage. */ });

  const canReviewLink = () => settings.enabled && settings.verifyLinks && Boolean(client());
  const canAnswer = () => settings.enabled && settings.botReplies && Boolean(client('reply')) &&
    Boolean(client('inspection', true)) && hooks?.isActive?.() !== false;
  const independentlyScheduled = () => Boolean(harnessSettings &&
    (isNative(client('reply')) || isNative(client('inspection', true))));

  let pendingRunWrites = 0;
  // Original rejected messages are visible to the owner only. Never copy raw moderation
  // input or link credentials into the journal; retain a small, volatile snapshot for 24 hours.
  const rejectedOriginals = new Map();
  const REJECTED_ORIGINAL_TTL = 86_400_000;
  function pruneRejectedOriginals(time) {
    for (const [id, row] of rejectedOriginals) if (time - row.at >= REJECTED_ORIGINAL_TTL) rejectedOriginals.delete(id);
  }
  function getRejectedMessage(id) {
    pruneRejectedOriginals(Date.now());
    const row = rejectedOriginals.get(id);
    return row && { id, text: row.text };
  }

  function recordRun({ elapsedMs, code, originalText, ...row }) {
    if (harnessRuns && row.channel === 'inspection' && row.status === 'rejected' &&
        MESSAGE_ID.test(row.messageId) && typeof originalText === 'string' && cleanDanmakuText(originalText) === originalText) {
      const at = Date.now();
      pruneRejectedOriginals(at);
      rejectedOriginals.delete(row.messageId);
      rejectedOriginals.set(row.messageId, { at, text: originalText });
      if (rejectedOriginals.size > 512) rejectedOriginals.delete(rejectedOriginals.keys().next().value);
    }
    if (!harnessRuns || pendingRunWrites >= 64) return;
    pendingRunWrites++;
    const aliases = { channel_budget: 'budget_exhausted', channel_busy: 'rate_limited', link_preflight: 'unsafe_link' };
    void Promise.resolve().then(() => harnessRuns.record({ ...row, totalMs: elapsedMs, code: aliases[code] ?? code }))
      .catch(() => {}).finally(() => { pendingRunWrites--; });
  }

  async function dispatch(provider, channel, epoch, deadline, signal, operation) {
    const run = async () => {
      let release;
      while (!release) {
        signal?.throwIfAborted();
        if (closed || generation !== epoch || Date.now() >= deadline) throw moderationTimeout();
        try { release = harnessSettings?.acquire(channel) ?? (() => {}); }
        catch (error) {
          if (error.code !== 'channel_busy') throw error;
          await delay(75, undefined, { signal, ref: false });
        }
      }
      try { return await operation(); }
      finally { release(); }
    };
    if (isNative(provider) || !harnessSettings) return run();
    // The provisioned compatibility provider is one DSH session, never run two turns in it.
    const task = dshTail.then(run);
    dshTail = task.catch(() => {});
    return task;
  }

  function state() {
    const actual = harnessSettings?.select('inspection', { guard: true });
    return { settings, etag: inspectionSettingsEtag(settings), provider: actual === undefined ? (native ? 'native' : 'dsh') : actual?.profile === 'dsh' ? 'dsh' : 'native',
      keyConfigured: actual === undefined ? keyConfigured : Boolean(actual?.profile === 'dsh' ? apiKey : actual?.provider), configured: Boolean(client()),
      skillManageable: skills.manageable, skillInstalled };
  }

  async function readConfig() {
    await initial;
    settings = await store.readSettings();
    skillInstalled = await skills.installed();
    configLoaded = true;
    return state();
  }

  async function saveConfig(next, etag) {
    await initial;
    settings = await store.writeSettings(next, { ifMatch: etag });
    configLoaded = true;
    generation++;
    retryAfter = 0;
    healthDeadline = 0;
    cancelQuestions('settings_changed');
    activeBatch?.abort();
    if (native || harnessSettings) await Promise.all([...pendingLinks.keys()].map(resolveUnavailable));
    kick();
    return state();
  }

  async function healthDsh() {
    await initial;
    return checkHealth(dsh());
  }

  async function checkHealth(...providers) {
    if (providers.some(provider => !provider)) return { ok: false, code: 'not_configured' };
    try {
      const results = await Promise.all([...new Set(providers)].map(provider => provider.health()));
      const failed = results.findIndex(value => value?.ok !== true);
      return failed !== -1 ? { ok: false, code: safeCode(results[failed]?.code) } : { ok: true };
    } catch { return { ok: false, code: 'unavailable' }; }
  }

  async function health() {
    await initial;
    if (healthCall) return healthCall;
    if (Date.now() < healthDeadline) return { ok: false, code: 'wait_before_retry' };
    const provider = client('reply');
    const guard = client('inspection', true);
    if (!provider || !guard) return { ok: false, code: 'not_configured' };
    healthDeadline = Date.now() + 1500;
    healthCall = checkHealth(provider, guard).finally(() => { healthCall = undefined; });
    return healthCall;
  }

  async function readAudit() {
    const rows = await store.listAudit();
    return { entries: rows.slice(-100).reverse(), ...(lastError && { lastError }) };
  }

  async function manageSkill(install) {
    await initial;
    const response = await skills.change(install);
    if (skills.manageable && skillInstalled !== response.installed) {
      skillInstalled = response.installed;
      generation++;
      cancelQuestions(skillInstalled ? 'settings_changed' : 'channel_disabled');
      if (!skillInstalled) {
        await Promise.all([...pendingLinks.keys()].map(resolveUnavailable));
      } else kick();
    }
    return { ...response, configured: Boolean(client()) };
  }

  function clearLink(id, outcome) {
    const task = pendingLinks.get(id);
    if (!task) return;
    pendingLinks.delete(id);
    clearTimeout(task.timer);
    task.controller?.abort();
    task.resolve(outcome);
  }

  async function resolveUnavailable(id) {
    clearLink(id, 'unavailable');
    await store.resolveLink({ messageId: id, decision: 'unavailable', confidence: 0 }).catch(() => {});
  }

  async function review({ id, text }) {
    const receivedAt = Date.now();
    const expires = receivedAt + LINK_WAIT_MS;
    await initial;
    if (closed || pendingLinks.size >= 192 || Date.now() >= expires) return 'unavailable';
    const policy = await linkPolicy(text);
    const verificationEnabled = settings.enabled && settings.verifyLinks;
    const reviewAvailable = policy.decision === 'review' ? canReviewLink() :
      policy.decision === 'allow' || policy.decision === 'deny' ? verificationEnabled : false;
    const epoch = generation;
    const queued = await store.submit({ messageId: id, text }, { reviewAvailable });
    if (closed || queued.linkStatus !== 'pending') {
      const rejected = policy.decision === 'deny' || !inspectLinks(text).safe;
      recordRun({ id, messageId: id, channel: 'inspection', trigger: 'link', at: Date.now(), status: rejected ? 'rejected' : 'failed',
        elapsedMs: Date.now() - receivedAt, originalText: text, code: rejected ? 'unsafe_link' : policy.code ?? 'not_configured' });
      return rejected ? 'rejected' : 'unavailable';
    }
    if (epoch !== generation) {
      await resolveUnavailable(id);
      return 'unavailable';
    }
    if (policy.decision === 'deny') {
      await store.resolveLink({ messageId: id, decision: 'rejected', confidence: 0 });
      recordRun({ id, messageId: id, channel: 'inspection', trigger: 'link', at: Date.now(), status: 'rejected',
        elapsedMs: Date.now() - receivedAt, originalText: text, code: 'unsafe_link' });
      return 'rejected';
    }
    if (policy.decision === 'unavailable') {
      await resolveUnavailable(id);
      recordRun({ id, messageId: id, channel: 'inspection', trigger: 'link', at: Date.now(), status: 'failed',
        elapsedMs: Date.now() - receivedAt, code: policy.code ?? 'link_rules_unavailable' });
      return 'unavailable';
    }
    if (policy.decision === 'allow') {
      const status = await store.resolveLink({ messageId: id, decision: 'approved', confidence: 1 });
      const outcome = status.linkStatus === 'approved' ? 'approved' : 'rejected';
      recordRun({ id, messageId: id, channel: 'inspection', trigger: 'link', at: Date.now(), status: 'allowed',
        elapsedMs: Date.now() - receivedAt });
      return outcome;
    }
    const remaining = expires - Date.now();
    if (remaining <= 0) {
      void resolveUnavailable(id);
      return 'unavailable';
    }
    const outcome = new Promise(resolve => {
      const timer = setTimeout(() => void resolveUnavailable(id), remaining).unref();
      pendingLinks.set(id, { text, resolve, timer, generation, expires, receivedAt, ...(native || harnessSettings ? { controller: new AbortController() } : {}) });
    });
    kick();
    return outcome;
  }

  // Redact contact details before provider calls. A link review retains its checked textual destination.
  function publicPromptText(text, redactDigits = true) {
    if (typeof text !== 'string') return '';
    const clean = text.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, '[email removed]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/gu, '[address removed]');
    return (redactDigits ? redactDanmakuLongDigits(clean) : clean).replace(/\p{Cf}+/gu, ' ').trim();
  }

  function contextPromptText(text) {
    return publicPromptText(text)
      .replace(/(?:https?:\/\/|www\.)[^\s<>]+/giu, '[link removed]')
      .trim();
  }

  function rememberConversation(job, question, reference) {
    if (!job.mentioned || !job.subject || !job.replyId || !question || !hooks?.getPublicReply) return;
    const anchorId = job.followup && reference?.anchorId ? reference.anchorId : job.id;
    conversations.delete(job.subject);
    if (conversations.size >= MAX_CONVERSATIONS) conversations.delete(conversations.keys().next().value);
    conversations.set(job.subject, { replyId: job.replyId, anchorId, expires: now() + CONVERSATION_TTL_MS });
  }

  function readConversation(job) {
    if ((!job.botQuoteId && !job.followup) || !hooks?.getPublicReply) return;
    const saved = conversations.get(job.subject);
    const fresh = saved && saved.expires > now() ? saved : undefined;
    if (saved && !fresh) conversations.delete(job.subject);
    const replyId = job.botQuoteId ?? fresh?.replyId;
    const reply = replyId && hooks.getPublicReply(replyId);
    if (reply?.kind !== 'ai' || reply.uid !== 0 || reply.nickname !== AI_NICKNAME || reply.color !== AI_COLOR || !reply.replyTo) return;
    const source = hooks.getPublicReply(reply.replyTo);
    const ownAnchor = fresh?.replyId === replyId && source && hooks.getPublicReply(fresh.anchorId);
    if (!ownAnchor && !job.botQuoteId) return;
    // Direct quotes intentionally select a public bot exchange, never later messages from its author.
    const anchor = ownAnchor || source;
    const priorQuestion = anchor?.kind === undefined && anchor?.text ? anchor.text.replaceAll(`@${AI_NICKNAME}`, ' ') : '';
    const question = contextPromptText(priorQuestion).slice(0, 300);
    const answer = contextPromptText(reply.text).slice(0, 300);
    if (!answer) return;
    return { replyId, sourceId: source?.id, anchorId: anchor?.id, question, answer,
      ...(validDanmakuAiPage(reply.page) && { page: reply.page }),
      ...(reply.citations && { citations: reply.citations.filter(citation => validDanmakuAiPage(citation.page)) }),
    };
  }

  function conversationContext(previous, native) {
    const line = (name, text) => native ? { text: `${name}: ${text}` } : { name, text: `${name}: ${text}` };
    return [...(previous.question ? [line('Previous question', previous.question)] : []),
      line('Previous bot answer (context only)', previous.answer)];
  }

  function finishQuestion(job) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer);
    job.controller?.abort();
    const position = questions.indexOf(job);
    if (position !== -1) questions.splice(position, 1);
    hooks?.thinking?.(job.id, 'done');
    recordRun({ id: job.id, messageId: job.id, channel: 'reply', trigger: 'mention', at: Date.now(),
      status: job.status ?? 'cancelled', elapsedMs: Date.now() - job.turnStartedAt,
      ...(job.startedAt !== undefined && { queueMs: job.startedAt - job.turnStartedAt }),
      ...(job.firstOutputAt !== undefined && { firstOutputMs: job.firstOutputAt - job.turnStartedAt }),
      ...(job.replyId && { replyId: job.replyId }), ...(job.code && { code: job.code }), ...(job.locale && { locale: job.locale }) });
  }

  function cancelQuestion(id) {
    const job = activeQuestion?.id === id ? activeQuestion : questions.find(item => item.id === id);
    if (job) { job.status ??= 'cancelled'; job.code ??= 'removed'; finishQuestion(job); }
  }

  function cancelQuestions(code = 'aborted') {
    for (const job of [...questions]) { job.status ??= 'cancelled'; job.code ??= code; finishQuestion(job); }
    if (activeQuestion) { activeQuestion.status ??= 'cancelled'; activeQuestion.code ??= code; finishQuestion(activeQuestion); }
  }

  function questionActivity(job, activity) {
    if (job.done) return;
    const { phase, rateLimited, cps } = activity;
    const toolName = phase === 'tool' ? activity.toolName : undefined;
    const time = Date.now();
    if (time >= job.expires) return;
    const sameStage = job.activity?.phase === phase && job.activity?.toolName === toolName;
    const phaseStartedAt = sameStage ? job.activity.phaseStartedAt :
      Math.max(job.turnStartedAt, job.activity?.phaseStartedAt ?? time, time);
    const firstThinking = phase === 'thinking' && (!job.hasThought || job.activity?.firstThinking === true);
    if (phase === 'thinking') job.hasThought = true;
    if (phase === 'writing') job.firstOutputAt ??= time;
    job.activity = { phase, turnStartedAt: job.turnStartedAt, phaseStartedAt,
      ...(toolName && { toolName }),
      ...(firstThinking && { firstThinking: true }),
      ...(phase === 'retry' && typeof rateLimited === 'boolean' && { rateLimited }),
      ...((phase === 'thinking' || phase === 'writing') && Number.isFinite(cps) && cps >= 0 && cps <= MAX_PUBLIC_AI_CPS && { cps }),
    };
    hooks?.thinking?.(job.id, 'pending', job.activity);
  }

  function admissionHint({ id, mentioned }, status) {
    if (mentioned !== true) return;
    const code = status === 'busy' ? 'queue_full' : 'unavailable';
    recordRun({ id, messageId: id, channel: 'reply', trigger: 'mention', at: Date.now(), status: 'suppressed', code });
    return { status };
  }

  function describeQuestion({ question, mentioned, botQuoteId, replyTo }, native) {
    let text = typeof question === 'string' ? question : '';
    if (native) {
      // The locally approved link is used for moderation, not fact lookup or generation.
      for (const { start, end } of inspectLinks(text).links.slice().reverse()) {
        text = text.slice(0, start) + '[link removed]' + text.slice(end);
      }
    }
    text = native ? contextPromptText(text) : publicPromptText(text);
    const locale = resolveDanmakuLocale(undefined, text || '哦鲸鲸');
    const followup = mentioned === true && (!replyTo || botQuoteId) && isDanmakuFollowup(text);
    const plan = hasSiteTools && !followup && !botQuoteId ? planDanmakuSiteReply(text, locale) : undefined;
    return { text, locale, followup, plan };
  }

  // Consume the window only after a synchronous publish succeeds. A link awaiting review
  // can precheck here, but must check again at its eventual publication boundary.
  function botSendCooldown(message) {
    const { subject, signedIn } = message;
    const time = now();
    for (const [key, until] of recentQuestions) if (until <= time) recentQuestions.delete(key);
    const actor = signedIn ? `member:${subject}` : `guest:${subject}`;
    let key = actor;
    let availableAt = recentQuestions.get(key) ?? time;
    if (!signedIn) {
      const { plan } = describeQuestion(message, isNative(client('reply')));
      if (plan) {
        const prefix = `${actor}:site-skill:`;
        key = prefix + (plan.kind === 'latest-news' ? 'news' : plan.page);
        const siblingDeadlines = [...recentQuestions].flatMap(([candidate, until]) => candidate.startsWith(prefix) ? [until] : []);
        availableAt = Math.max(recentQuestions.get(key) ?? time,
          siblingDeadlines.length >= SITE_SKILLS_PER_ACTOR ? Math.min(...siblingDeadlines) : time);
      }
    }
    if (availableAt > time) return { retryAt: availableAt };
    if (recentQuestions.size >= MAX_RECENT_QUESTIONS) return { busy: true };
    const duration = signedIn ? MEMBER_QUESTION_COOLDOWN_MS : GUEST_QUESTION_COOLDOWN_MS;
    return { recordPublished: () => recentQuestions.set(key, time + duration) };
  }

  function queueQuestion(message) {
    const { id, question, mentioned, botQuoteId, subject, context, reportCandidates } = message;
    if (!question && mentioned !== true) return;
    if (!hooks?.getMessage(id) || !canAnswer()) return admissionHint(message, 'unavailable');
    if (questions.length + Number(Boolean(activeQuestion)) >= MAX_QUESTIONS) return admissionHint(message, 'busy');
    const native = isNative(client('reply'));
    const { text, locale, followup, plan } = describeQuestion(message, native);
    if (!text && mentioned !== true) return;
    const isolated = followup || botQuoteId;
    const safeContext = !isolated && Array.isArray(context) ? context.slice(0, 10).flatMap(item => {
      const value = contextPromptText(item?.text).slice(0, 400);
      if (!value) return [];
      if (native) return [{ text: value }];
      const name = contextPromptText(item?.name).slice(0, 64);
      return name ? [{ name, text: value }] : [];
    }) : [];
    const safeCandidates = !isolated && Array.isArray(reportCandidates) ? reportCandidates.slice(0, 10).flatMap(item => {
      if (!MESSAGE_ID.test(item?.id) || item.id === id || typeof item.text !== 'string') return [];
      const value = contextPromptText(item.text).slice(0, 400);
      return value && !inspectLinks(value).found ? [{ id: item.id, text: value }] : [];
    }) : [];
    const turnStartedAt = Date.now();
    const job = { id, question: text, mentioned: mentioned === true, subject, botQuoteId, followup,
      context: safeContext, reportCandidates: safeCandidates,
      locale, plan, epoch: generation, turnStartedAt, expires: turnStartedAt + QUESTION_TIMEOUT_MS,
      ...(native || hasSiteTools || isNative(client('inspection', true)) ? { controller: new AbortController() } : {}) };
    job.timer = setTimeout(() => { job.status = 'failed'; job.code ??= 'timeout'; finishQuestion(job); }, QUESTION_TIMEOUT_MS).unref();
    questions.push(job);
    if (native) questionActivity(job, { phase: 'waiting' });
    else hooks?.thinking?.(id, 'pending');
  }

  function recordLinkRejection(message, code = 'unsafe_link') {
    if (closed || submitting >= MAX_SUBMISSIONS) return;
    recordRun({ id: message.id, messageId: message.id, channel: 'inspection', trigger: 'link', at: Date.now(),
      status: code === 'unsafe_link' ? 'rejected' : 'failed', code, originalText: message.text });
    submitting++;
    void initial.then(() => store.submit({ messageId: message.id, text: message.text }, { reviewAvailable: false }))
      .catch(error => { lastError = safeCode(error.code); }).finally(() => { submitting--; });
  }

  function observe(message, { variantMatch = () => false } = {}) {
    if (!message || message.kind !== undefined || message.system === true || message.scheduled === true) return;
    if (closed || (configLoaded && !settings.enabled)) return admissionHint(message, 'unavailable');
    if (submitting >= MAX_SUBMISSIONS) return admissionHint(message, 'busy');
    submitting++;
    return initial.then(async () => {
      if (closed || !settings.enabled) return admissionHint(message, 'unavailable');
      if (client('inspection') && !inspectLinks(message.text).found) {
        await store.submit({ messageId: message.id, text: message.text }, { variantMatch: settings.checkVariants && variantMatch() });
      }
      const admission = queueQuestion(message);
      // DSH is called only by drain after the source message is in the local outbox and FIFO.
      kick();
      return admission;
    }).catch(error => {
      lastError = safeCode(error?.code);
      return admissionHint(message, 'unavailable');
    }).finally(() => { submitting--; });
  }

  async function result(provider, ticket, epoch, deadline = Date.now() + DECISION_WAIT_MS, signal) {
    while (!closed && epoch === generation && Date.now() < deadline) {
      signal?.throwIfAborted();
      const response = await provider.readResult(ticket);
      signal?.throwIfAborted();
      if (response.status === 'complete') return response.result;
      await delay(pollIntervalMs, undefined, { ref: false, signal });
    }
    const error = new Error('DSH result unavailable');
    error.code = 'review_timeout';
    throw error;
  }

  async function moderate(provider, items, epoch, deadline = Date.now() + DECISION_WAIT_MS, signal) {
    if (!provider) throw Object.assign(new Error('Provider unavailable'), { code: 'not_configured' });
    return dispatch(provider, 'inspection', epoch, deadline, signal, async () => {
      if (isNative(provider)) return provider.runModeration({ items, signal });
      const ticket = await provider.submitModeration({ items });
      const cap = harnessSettings?.select('inspection', { guard: true })?.settings.timeoutMs;
      return result(provider, ticket, epoch, cap ? Math.min(deadline, Date.now() + cap) : deadline, signal);
    });
  }

  async function performLink(provider, job) {
    const id = job.messageIds[0];
    const link = pendingLinks.get(id);
    const native = isNative(provider);
    const started = Date.now();
    const log = (status, code) => {
      if (link) recordRun({ id, messageId: id, channel: 'inspection', trigger: 'link', at: Date.now(), status,
        queueMs: Math.max(0, started - link.receivedAt), elapsedMs: Date.now() - link.receivedAt,
        originalText: link.text, ...(code && { code }) });
    };
    const isCurrent = () => link && pendingLinks.get(id) === link && !closed &&
      link.generation === generation && Date.now() < link.expires && canReviewLink();
    if (!isCurrent()) return resolveUnavailable(id);
    try {
      const beforeProvider = await linkPolicy(link.text);
      if (!isCurrent()) return resolveUnavailable(id);
      if (beforeProvider.decision === 'unavailable') return resolveUnavailable(id);
      if (beforeProvider.decision === 'deny') {
        const status = await store.resolveLink({ messageId: id, decision: 'rejected', confidence: 0 });
        log('rejected', 'unsafe_link');
        clearLink(id, status.linkStatus === 'rejected' ? 'rejected' : 'unavailable');
        return;
      }
      if (beforeProvider.decision === 'allow') {
        const status = await store.resolveLink({ messageId: id, decision: 'approved', confidence: 1 });
        log(status.linkStatus === 'approved' ? 'allowed' : 'rejected');
        clearLink(id, status.linkStatus === 'approved' ? 'approved' : 'rejected');
        return;
      }
      if (!trustedLink(inspectLinks(link.text))) return resolveUnavailable(id);
      const clean = publicPromptText(link.text, native).replace(/([?#])[^\s，。！？；）】]*/gu, '$1[removed]');
      const items = [{ id, text: clean, linkStatus: 'verified' }];
      const { decisions } = await (native
        ? runAbortable(link.controller.signal, () => moderate(provider, items, link.generation, link.expires, link.controller.signal))
        : moderate(provider, items, link.generation, link.expires));
      if (!isCurrent()) return resolveUnavailable(id);
      const decision = decisions.find(entry => entry.id === id);
      const finalPolicy = await linkPolicy(link.text);
      if (!isCurrent() || finalPolicy.decision === 'unavailable') return resolveUnavailable(id);

      let modelDecision = decision?.action === 'allow' ? 'approved' : 'rejected';
      let confidence = decision?.confidence ?? 0;
      if (finalPolicy.decision === 'deny') {
        modelDecision = 'rejected';
        confidence = 0;
      } else if (finalPolicy.decision === 'allow') {
        modelDecision = 'approved';
        confidence = 1;
      } else if (['allow', 'reject'].includes(decision?.action)) {
        const effectiveDecision = decision.action === 'allow' && decision.confidence >= settings.policy.linkApprovalConfidence
          ? 'approved' : 'rejected';
        await recordAiMany(finalPolicy.hosts, effectiveDecision);
        if (!isCurrent()) return resolveUnavailable(id);
        const afterWrite = await linkPolicy(link.text);
        if (!isCurrent() || afterWrite.decision === 'unavailable') return resolveUnavailable(id);
        if (afterWrite.decision === 'deny') {
          modelDecision = 'rejected';
          confidence = 0;
        } else if (afterWrite.decision === 'allow') {
          modelDecision = 'approved';
          confidence = 1;
        }
      }
      const status = await store.resolveLink({ messageId: id, decision: modelDecision, confidence });
      const outcome = status.linkStatus === 'approved' ? 'approved' : 'rejected';
      const live = isCurrent();
      log(live ? (outcome === 'approved' ? 'allowed' : 'rejected') : 'cancelled');
      clearLink(id, live ? outcome : 'unavailable');
    } catch (error) {
      log(link.controller?.signal.aborted ? 'cancelled' : 'failed', safeCode(error?.code));
      if (link.controller?.signal.aborted) return;
      await resolveUnavailable(id);
      throw error;
    }
  }

  async function reviewBatch(provider, inputs, epoch) {
    if (!isNative(provider)) return moderate(provider, inputs, epoch);
    const controller = activeBatch = new AbortController();
    const deadline = Date.now() + DECISION_WAIT_MS;
    const timer = setTimeout(() => controller.abort(moderationTimeout()), DECISION_WAIT_MS).unref();
    try {
      const review = await runAbortable(controller.signal, () => moderate(provider, inputs, epoch, deadline, controller.signal));
      if (Date.now() >= deadline) {
        controller.abort(moderationTimeout());
        throw controller.signal.reason;
      }
      return review;
    } finally {
      clearTimeout(timer);
      activeBatch = undefined;
    }
  }

  async function applyModerationDecision(verdict, original, epoch) {
    if (closed || generation !== epoch || !settings.enabled || !['reject', 'review'].includes(verdict?.action) ||
        !original || original.protected || !SAFE_CATEGORIES.has(verdict.category)) return null;
    if (verdict.action === 'review' && verdict.confidence >= settings.policy.muteConfidence) return null;
    if (original.subject) await hooks.persistSubjectKey?.();
    const ruling = await store.recordModeration({ messageId: verdict.id, category: verdict.category, confidence: verdict.confidence,
      priorViolations: 0, ...(original.subject && { subjectKey: original.subject }) });
    if (closed || generation !== epoch || !ruling.newlyRecorded || !ruling.countsAsStrike) return { ruling, applied: false };
    const requestedAction = ruling.action === 'mute' ? 'mute' : 'remove';
    const result = await hooks.apply(verdict.id, { action: requestedAction,
      ...(ruling.muteMinutes && { muteMinutes: ruling.muteMinutes }) });
    // New adapters report the action that actually happened. Keep boolean compatibility
    // for isolated fixtures, where the requested action is the only available evidence.
    const applied = result === true || result?.applied === true;
    const action = result === true ? requestedAction : result?.action;
    if (!applied || !['mute', 'remove'].includes(action)) return { ruling, applied: false };
    const muteMinutes = action === 'mute' && Number.isInteger(result?.muteMinutes)
      ? result.muteMinutes : action === 'mute' ? ruling.muteMinutes : undefined;
    if (action === 'mute' && (!Number.isInteger(muteMinutes) || muteMinutes < 1 || muteMinutes > 1440)) {
      return { ruling, applied: false };
    }
    return { ruling, applied: true, action, ...(action === 'mute' && { muteMinutes }) };
  }

  async function performBatch(provider, job) {
    const offset = offsets.get(job.id) ?? 0;
    const next = offset + 1;
    const id = job.messageIds[offset];
    const original = id && hooks?.getMessage(id);
    const text = publicPromptText(original?.text);
    const epoch = generation;
    if (moderationInFlight.has(id)) return false;
    if (text && original && !original.protected && !inspectLinks(original.text).found) {
      const started = Date.now();
      const trigger = job.reasons[0];
      const runId = randomUUID();
      const log = (status, code, outcome) => recordRun({ id: runId, messageId: id, channel: 'inspection', trigger, at: Date.now(), status, originalText: original.text,
        elapsedMs: Date.now() - started, ...(code && { code }), ...(outcome?.action && { action: outcome.action }),
        ...(outcome?.action === 'mute' && { muteMinutes: outcome.muteMinutes }) });
      moderationInFlight.add(id);
      try {
        const { decisions } = await reviewBatch(provider, [{ id, text, linkStatus: 'none' }], epoch);
        const verdict = decisions.find(item => item.id === id);
        const action = verdict && await applyModerationDecision(verdict, hooks?.getMessage(id), epoch);
        const status = action?.applied ? 'rejected' : verdict?.action === 'allow' ? 'allowed' : verdict ? 'review' : 'failed';
        const code = action?.applied ? (action.action === 'mute' ? 'muted' : 'removed')
          : verdict?.action === 'allow' ? undefined : verdict ? 'not_accepted' : 'invalid_result';
        log(status, code, action?.applied ? action : undefined);
      } catch (error) { log('failed', safeCode(error.code)); throw error; }
      finally { moderationInFlight.delete(id); }
    }
    if (next >= job.messageIds.length) {
      offsets.delete(job.id);
      await store.acknowledgeJob(job.id);
    } else offsets.set(job.id, next);
    return true;
  }

  async function performReportedMessage(provider, job, targetId) {
    const candidate = job.reportCandidates.find(item => item.id === targetId);
    const original = hooks?.getMessage(targetId);
    const text = publicPromptText(original?.text);
    if (!candidate || !MESSAGE_ID.test(targetId) || !text || !original || original.protected || original.links?.length ||
        inspectLinks(original.text).found || Date.now() >= job.expires) return false;
    if (!provider || moderationInFlight.has(targetId)) return false;
    const started = Date.now();
    const runId = randomUUID();
    const log = (status, code, outcome) => recordRun({ id: runId, requestId: job.id, messageId: targetId, channel: 'inspection', trigger: 'report', at: Date.now(), status, originalText: original.text,
      elapsedMs: Date.now() - started, ...(code && { code }), ...(outcome?.action && { action: outcome.action }),
      ...(outcome?.action === 'mute' && { muteMinutes: outcome.muteMinutes }) });
    moderationInFlight.add(targetId);
    let queued;
    try {
      queued = await store.requestReportReview({ messageId: targetId, text: original.text });
      if (!queued.available) return false;
      const { decisions } = await moderate(provider, [{ id: targetId, text, linkStatus: 'none' }], job.epoch, job.expires,
        job.controller?.signal);
      if (closed || job.done || job.epoch !== generation || !canAnswer()) return false;
      const verdict = decisions.find(item => item.id === targetId);
      if (!verdict) return false;
      const applied = await applyModerationDecision(verdict, hooks?.getMessage(targetId), job.epoch);
      const status = applied?.applied ? 'rejected' : verdict.action === 'allow' ? 'allowed' : 'review';
      const code = applied?.applied ? (applied.action === 'mute' ? 'muted' : 'removed')
        : verdict.action === 'allow' ? undefined : 'not_accepted';
      log(status, code, applied?.applied ? applied : undefined);
      return applied?.applied === true;
    } catch (error) { log('failed', safeCode(error.code)); throw error; }
    finally {
      // A standalone report whose provider receipt is ambiguous must not be resubmitted as a batch.
      if (queued?.queued) await store.acknowledgeJob(queued.jobId).catch(() => {});
      moderationInFlight.delete(targetId);
    }
  }

  async function performQuestion(provider, job) {
    const native = isNative(provider);
    let reference;
    const answer = (text, navigation, remember = true) => {
      const sent = hooks?.answer(text, job.id, navigation, id => { job.replyId = id; });
      job.status = sent === false ? 'suppressed' : 'published';
      job.code = sent === false ? 'publish_rejected' : undefined;
      if (sent && remember) rememberConversation(job, job.question, reference);
      return sent;
    };
    const isCurrent = () => !closed && !job.done && job.epoch === generation && Date.now() < job.expires && canAnswer();
    const original = hooks?.getMessage(job.id);
    if (!isCurrent() || !original) return;
    if (!original.links) {
      const text = publicPromptText(original.text);
      if (!text || inspectLinks(text).found) return;
      const start = Date.now();
      const review = await moderate(client('inspection', true), [{ id: job.id, text, linkStatus: 'none' }], job.epoch, job.expires, job.controller?.signal);
      const allowed = review.decisions.some(row => row.id === job.id && row.action === 'allow' &&
        SAFE_DISCUSSION.has(row.category) && row.confidence >= .90);
      recordRun({ id: job.id, messageId: job.id, channel: 'inspection', trigger: 'mention_input', at: Date.now(),
        status: allowed ? 'allowed' : 'review', elapsedMs: Date.now() - start, ...(!allowed && { code: 'not_accepted' }) });
      if (!allowed) { job.status = 'suppressed'; job.code = 'input_review'; return; }
    }
    if (!isCurrent() || !hooks?.getMessage(job.id)) return;
    let { question } = job;
    const fallback = PUBLISH_FALLBACKS[resolveDanmakuLocale(undefined, question || original.text)];
    reference = readConversation(job);
    if (!reference && (job.followup || job.botQuoteId)) {
      answer(FOLLOWUP_CLARIFICATION[job.locale], undefined, false);
      return;
    }
    const context = reference ? conversationContext(reference, native) : job.context;
    const referenceFacts = reference && { question: reference.question,
      page: reference.page, citations: reference.citations };
    const signal = job.controller?.signal;
    let intent;
    const replyDeadline = Math.min(job.expires, harnessSettings?.select('reply')?.settings.timeoutMs ?
      job.startedAt + harnessSettings.select('reply').settings.timeoutMs : job.expires);
    const run = op => dispatch(provider, 'reply', job.epoch, replyDeadline, signal, op);
    const onActivity = activity => {
      if (PROVIDER_ACTIVITY_PHASES.has(activity?.phase) && isCurrent()) questionActivity(job, activity);
    };
    const currentMessage = () => isCurrent() && hooks?.getMessage(job.id) && (!reference ||
      [reference.replyId, reference.sourceId, reference.anchorId].every(id => !id || hooks.getPublicReply(id)));
    async function readSite(question, locale) {
      questionActivity(job, { phase: 'tool', toolName: 'site-facts' });
      try {
        const facts = await getSiteFacts({ question, context, locale, signal, ...(referenceFacts && { reference: referenceFacts }) });
        return Array.isArray(facts) ? facts : [];
      } catch { return []; }
    }
    function answerFromSkill(plan, facts, locale) {
      const publish = reply => {
        const text = cleanAiText(reply?.text);
        if (!text || inspectLinks(text).found || !Array.isArray(reply.sourceIds) || !reply.sourceIds.length ||
            !reply.sourceIds.every(id => facts.some(fact => fact.id === id))) return null;
        // The verified page is also the single source link. A hidden localized page stays hidden.
        return answer(text, validDanmakuAiPage(reply.page) ? { page: reply.page } : undefined) !== false;
      };
      const reply = answerDanmakuSiteReply(plan, facts, locale);
      const sent = publish(reply);
      if (sent !== true && reply?.sourceIds.includes('news.latest') && currentMessage()) {
        // A filtered headline should not leave visitors guessing where the timeline is.
        const fallback = answerDanmakuSiteReply({ kind: 'navigation', page: 'news' }, facts, locale);
        if (publish(fallback) !== null) return true;
      }
      return sent !== null; // Never route a policy-rejected reply around the word filter.
    }
    let localFacts;
    const navigationQuestion = hasSiteTools && referenceFacts && resolveDanmakuFollowup(question, referenceFacts, job.locale);
    const directPlan = job.plan ?? (hasSiteTools && (navigationQuestion || job.botQuoteId) ?
      planDanmakuSiteReply(navigationQuestion || question, job.locale) : undefined);
    if (directPlan && !original.links) {
      // Same fresh fact reader and publication policy for linked questions, never reuse old answer text as a fact.
      questionActivity(job, { phase: 'skill' });
      const facts = await readSite(navigationQuestion || question, job.locale);
      if (!currentMessage() || answerFromSkill(directPlan, facts, job.locale)) return;
      if (!navigationQuestion) localFacts = facts;
    }
    if (native && typeof provider.runMention === 'function') {
      intent = await run(() => provider.runMention({ message: contextPromptText(publicPromptText(original.text)), question, context,
        reportCandidates: job.reportCandidates, signal, onActivity, ...(harnessSettings && { reportOutput: true }) }));
    } else if (!native && job.mentioned) {
      if (typeof provider.submitMention !== 'function') {
        lastError = 'provider_unsupported';
        return;
      }
      intent = await run(async () => {
        const ticket = await provider.submitMention({ message: contextPromptText(publicPromptText(original.text)), question, context,
          reportCandidates: job.reportCandidates });
        return result(provider, ticket, job.epoch, replyDeadline, signal);
      });
    }
    if (intent) {
      if (!currentMessage()) return;
      // A scoped follow-up is not a bare mention just because the classifier couldn't rewrite it.
      if (reference && /[\p{L}\p{N}]/u.test(question) && (intent.intent === 'unresolved' ||
          (job.followup && intent.intent === 'chat'))) intent = { intent: 'question', question };
      if (intent?.intent === 'chat' && typeof intent.answer === 'string') {
        if (answer(intent.answer) === false && intent.answer !== fallback.greeting && isCurrent()) {
          answer(fallback.greeting);
        }
        return;
      }
      const locale = resolveDanmakuLocale(undefined, original.text);
      if (intent?.intent === 'report' && job.reportCandidates.some(item => item.id === intent.targetId)) {
        const applied = await performReportedMessage(client('inspection', true), job, intent.targetId);
        if (currentMessage()) answer(MENTION_FALLBACKS[locale][applied ? 2 : 1], undefined, false);
        return;
      }
      if (intent?.intent === 'unresolved') {
        answer(reference ? FOLLOWUP_CLARIFICATION[job.locale] : MENTION_FALLBACKS[locale][0], undefined, false);
        return;
      }
      if (intent?.intent !== 'question' || typeof intent.question !== 'string' || !intent.question.trim()) return;
      const routedQuestion = contextPromptText(intent.question).slice(0, 400);
      if (!routedQuestion) return;
      if (routedQuestion !== question) localFacts = undefined;
      question = routedQuestion;
    }
    if (!question) question = '你好';
    const locale = reference ? job.locale : resolveDanmakuLocale(undefined, question);
    let facts, reply;
    if (native && getNativeFacts) {
      // Keep the existing injectable inference fixture/adapter contract.
      questionActivity(job, { phase: 'tool' });
      facts = await getNativeFacts({ question, context, signal });
    } else if (hasSiteTools) {
      const plan = !original.links && !localFacts ? planDanmakuSiteReply(question, locale) : undefined;
      if (plan) questionActivity(job, { phase: 'skill' });
      const local = localFacts ?? await readSite(question, locale);
      if (!currentMessage()) return;
      if (plan && answerFromSkill(plan, local, locale)) return;
      const web = searchSiteFacts ? await searchSiteFacts({ question, locale, signal, onLookup() {
        if (currentMessage()) questionActivity(job, { phase: 'tool', toolName: 'web-search' });
      } }) : [];
      // Prefer the topic-specific current evidence; the legacy projection is only a fallback when the reader failed.
      facts = [...(local.length ? local : getFacts()).slice(0, 12 - web.length), ...web];
    } else facts = getFacts();
    if (!currentMessage()) return;
    if (native) {
      reply = await run(() => provider.runSiteQuestion({ question, context, facts, signal, onActivity }));
    } else {
      if (hasSiteTools) questionActivity(job, { phase: 'waiting' });
      reply = await run(async () => {
        const ticket = await provider.submitSiteQuestion({ question, context, facts });
        return result(provider, ticket, job.epoch, replyDeadline, signal);
      });
    }
    if (!currentMessage()) return;
    const candidate = reply.status === 'answered' && Array.isArray(reply.sourceIds) && reply.sourceIds.length &&
      reply.sourceIds.every(id => facts.some(fact => fact.id === id)) ? cleanAiText(reply.answer) : null;
    const verifiedAnswer = candidate && !inspectLinks(candidate).found;
    const outside = reply.status === 'out_of_scope';
    const text = verifiedAnswer ? candidate : native || hasSiteTools
      ? QUESTION_FALLBACKS[locale][outside ? 0 : 1]
      : outside ? '我只回答本站的导航、公告和进度问题。' : '本站目前没有足够的已核实资料来回答这个问题。';
    let page;
    if ((native || hasSiteTools) && reply.status !== 'out_of_scope') {
      try { page = suggestPage?.(question, locale); } catch { /* Navigation is optional. */ }
    }
    const navigation = validDanmakuAiPage(page) ? { page } : {};
    const citations = (native || hasSiteTools) && verifiedAnswer ? citationsFromFacts(reply.sourceIds, facts) : [];
    if (citations.length) navigation.citations = citations;
    const sent = answer(text, Object.keys(navigation).length ? navigation : undefined);
    if (sent !== false || !verifiedAnswer || !isCurrent() || !hooks?.getMessage(job.id)) return;
    // A model reply may still fail the local publication policy. Only retry from a cited,
    // site-authored fact or a fixed status message, through the same publishing hook and word filter.
    if (reply.sourceIds.includes('site.about') && text !== fallback.about && answer(fallback.about) !== false) return;
    if (text !== fallback.unavailable && currentMessage()) answer(fallback.unavailable, undefined, false);
  }

  async function runNextQuestion() {
    const provider = client('reply');
    if (!questions.length || activeQuestion || !canAnswer() || !provider) return false;
    const question = activeQuestion = questions.shift();
    question.startedAt = Date.now();
    const timeout = harnessSettings?.select('reply')?.settings.timeoutMs;
    const cutoff = timeout && setTimeout(() => {
      question.status = 'failed';
      question.code = 'timeout';
      finishQuestion(question);
    }, timeout).unref();
    try {
      if (question.controller) await runAbortable(question.controller.signal, () => performQuestion(provider, question));
      else await performQuestion(provider, question);
    } catch (error) {
      if (!question.done && !question.controller?.signal.aborted) {
        question.status = 'failed';
        question.code = safeCode(error?.code);
        throw error;
      }
    } finally {
      clearTimeout(cutoff);
      finishQuestion(question);
      activeQuestion = undefined;
    }
    return true;
  }

  async function drain() {
    if (!settings.enabled || !hooks || Date.now() < retryAfter) return;
    for (let step = 0; !closed && step < 16 && settings.enabled; step++) {
      const provider = client();
      const split = independentlyScheduled();
      if (!provider && split) return;
      const epoch = generation;
      const jobs = provider ? await store.listOutbox() : [];
      if (closed || epoch !== generation) continue;
      const liveJobs = new Set(jobs.map(job => job.id));
      for (const id of offsets.keys()) if (!liveJobs.has(id)) offsets.delete(id);
      const eligible = jobs.filter(job => !moderationInFlight.has(job.messageIds[offsets.get(job.id) ?? 0]));
      const urgent = eligible.find(job => job.kind === 'link') ?? eligible.find(job => job.kind === 'priority');
      const job = urgent ?? ((split || !questions.length) && eligible[0]);
      try {
        if (job?.kind === 'link') await performLink(provider, job);
        else if (job) await performBatch(provider, job);
        else if (split || !await runNextQuestion()) return;
      } catch (error) {
        if (job && job.kind !== 'link') {
          offsets.delete(job.id);
          await store.acknowledgeJob(job.id).catch(() => {});
        }
        if (closed || generation !== epoch) continue;
        throw error; // An ambiguous provider receipt is not safe to replay.
      }
    }
  }

  function kick() {
    if (closed) return;
    if (!running) running = initial.then(drain).catch(error => {
      lastError = safeCode(error?.code);
      retryAfter = Date.now() + 7000;
    }).finally(() => { running = undefined; });
    if (independentlyScheduled() && !replyWorker && questions.length && Date.now() >= replyRetryAfter) {
      replyWorker = initial.then(async () => {
        for (let step = 0; step < MAX_QUESTIONS && independentlyScheduled() && await runNextQuestion(); step++) { /* FIFO */ }
      }).catch(error => {
        lastError = safeCode(error?.code);
        replyRetryAfter = Date.now() + 3000;
      }).finally(() => { replyWorker = undefined; });
    }
  }

  async function providerChanged() {
    generation++;
    retryAfter = replyRetryAfter = healthDeadline = 0;
    cancelQuestions('settings_changed');
    activeBatch?.abort();
    await Promise.all([...pendingLinks.keys()].map(resolveUnavailable));
    kick();
  }

  async function harnessStatus() {
    await initial;
    const jobs = await store.listOutbox();
    return {
      inspection: { ...harnessSettings?.peek('inspection'), queued: jobs.length,
        active: Number(!!activeBatch) || harnessSettings?.peek('inspection').active || 0, available: settings.enabled && !!client() },
      reply: { ...harnessSettings?.peek('reply'), queued: questions.length, active: Number(!!activeQuestion), available: canAnswer() },
    };
  }

  async function previewReview(id) {
    await initial;
    const provider = client('inspection');
    const original = MESSAGE_ID.test(id) ? hooks?.getMessage(id) : undefined;
    if (!provider || !original?.text || original.protected) throw Object.assign(new Error('Sample no longer available'), { status: 409, code: 'sample_unavailable' });
    const check = inspectLinks(original.text);
    const policy = check.found ? await linkPolicy(original.text) : null;
    if (check.found && (policy.decision === 'deny' || policy.decision === 'unavailable')) {
      return { ok: true, status: 'rejected', code: policy.code ?? 'unsafe_link' };
    }
    const text = publicPromptText(original.text).replace(/([?#])[^\s，。！？；）】]*/gu, '$1[removed]');
    const result = await moderate(provider, [{ id, text, linkStatus: check.found ? 'verified' : 'none' }], generation);
    return { ok: true, status: result.decisions.some(row => row.id === id && row.action === 'allow') ? 'allowed' : 'review' };
  }

  return {
    readConfig, saveConfig, readAudit, health, canReviewLink, canAnswer, botSendCooldown, review, linkPolicy, observe, recordLinkRejection,
    manageSkill, cancelQuestion, healthDsh, harnessStatus, providerChanged, previewReview, getRejectedMessage,
    cancelNativeQuestions() { if (native || harnessSettings) cancelQuestions('channel_disabled'); },
    start(callbacks) {
      if (timer || closed) return;
      hooks = callbacks;
      kick();
      timer = setInterval(kick, 3000).unref();
      pruningTimer = setInterval(() => {
        pruneRejectedOriginals(Date.now());
        void store.prune().catch(() => {});
      }, 60 * 60_000).unref();
    },
    close() {
      closed = true;
      clearInterval(timer);
      clearInterval(pruningTimer);
      conversations.clear();
      rejectedOriginals.clear();
      cancelQuestions('unavailable');
      activeBatch?.abort();
      const links = [...pendingLinks.keys()];
      const awaitNative = native || Boolean(harnessSettings);
      if (!awaitNative) for (const id of links) clearLink(id, 'unavailable');
      const pending = awaitNative ? links.map(resolveUnavailable) : [];
      return initial.then(async () => {
        if (awaitNative) await Promise.all([running, replyWorker, ...pending]);
        await store.flush();
        await harnessRuns?.flush();
      });
    },
  };
}

module.exports = { createSiteDanmakuInspection, publicSiteFacts, inspectLinks };
