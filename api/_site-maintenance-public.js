'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { resolveDanmakuLocale, resolveDanmakuPage } = require('../assets/danmaku-answer-links');
const { inspectDanmakuLinks } = require('./_danmaku-inspection');
const DEFAULT = path.join(__dirname, 'site-maintenance-public.txt');
const LIMIT = 24 * 1024;
const PAGES = new Set(['about', 'news', 'roadmap', 'repos', 'announcements', 'download-catalog']);
const KINDS = new Set(['guide', 'publication']);
const ID = /^[a-z][a-z0-9-]{1,40}$/u;
const localeIndex = { 'zh-CN': 0, 'zh-Hant': 0, en: 1, ja: 2 };
const unavailable = () => ({ available: false, updatedAt: null, entries: [] });
let toTraditional;
const record = o => o && typeof o === 'object' && !Array.isArray(o);
const exact = (o, keys) => record(o) && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const isoTime = t => typeof t === 'string' && t.length === 24 && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;

function safeText(text, length) {
  if (typeof text !== 'string' || !text || text !== text.trim() || [...text].length > length ||
      /[<>{}\[\]@`\\/]|[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|(?:\d[ .-]?){8,}\d|\b(?:sk-|ghp_|gho_|xox[baprs]-)[\w-]+|(?:密码|密碼|令牌|密钥|金鑰|password|secret|api[- ]?key)\s*[:=]/iu.test(text)) return false;
  const { links, rejection } = inspectDanmakuLinks(text.normalize('NFKC'));
  return !rejection && !links.length;
}
function localized(value, locale) {
  const result = value[localeIndex[locale]];
  return locale === 'zh-Hant' ? (toTraditional ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' }))(result) : result;
}
function parse(raw, locale, now) {
  if (!exact(raw, ['version','updatedAt','entries']) || raw.version !== 1 || !isoTime(raw.updatedAt) || Date.parse(raw.updatedAt) > now ||
      !Array.isArray(raw.entries) || !raw.entries.length || raw.entries.length > 16) throw new Error('invalid public maintenance export');
  const ids = new Set();
  const entries = raw.entries.map(row => {
    if (!exact(row, ['id','kind','title','summary','page']) || !ID.test(row.id) || ids.has(row.id) || !KINDS.has(row.kind) || !PAGES.has(row.page) ||
        !Array.isArray(row.title) || row.title.length !== 3 || !row.title.every(t => safeText(t, 62)) ||
        !Array.isArray(row.summary) || row.summary.length !== 3 || !row.summary.every(t => safeText(t, 285))) throw new Error('invalid public entry');
    ids.add(row.id);
    const title = localized(row.title, locale), summary = localized(row.summary, locale);
    if (!safeText(title, 62) || !safeText(summary, 285)) throw new Error('invalid localized entry');
    return { id: row.id, kind: row.kind, title, summary, href: resolveDanmakuPage(row.page, locale).href };
  });
  return { available: true, updatedAt: raw.updatedAt, entries };
}
async function readFile(file) {
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > LIMIT || !before.size) throw new Error('invalid publication file');
  const handle = await fs.open(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : (constants.O_NOFOLLOW | constants.O_NONBLOCK)));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > LIMIT || !opened.size) throw new Error('publication changed');
    const buffer = Buffer.alloc(LIMIT + 1);
    let len = 0;
    while (len < buffer.length) {
      const { bytesRead } = await handle.read(buffer, len, buffer.length - len, len);
      if (!bytesRead) break;
      len += bytesRead;
    }
    if (!len || len > LIMIT) throw new Error('publication too large');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, len)));
  } finally { await handle.close(); }
}
function createPublicSiteMaintenance({ publicationFile, now = Date.now } = {}) {
  // An operator may opt in only a dedicated, already-reviewed publication file, not a workspace or arbitrary path.
  const approved = typeof publicationFile === 'string' && path.isAbsolute(publicationFile) &&
    path.basename(publicationFile) === 'site-maintenance-public.json' && path.normalize(publicationFile) === publicationFile;
  return { async read(lang) {
    if (publicationFile && !approved) return unavailable();
    try {
      let raw;
      if (approved) {
        try { raw = await readFile(publicationFile); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return parse(raw ?? await readFile(DEFAULT), resolveDanmakuLocale(lang), now());
    } catch { return unavailable(); }
  } };
}
function validatePublicSiteMaintenanceResponse(value, locale) {
  if (!exact(value,['available','updatedAt','entries']) || value.available !== true || !isoTime(value.updatedAt) ||
      !Array.isArray(value.entries) || value.entries.length < 1 || value.entries.length > 16) return unavailable();
  const hrefs = new Set([...PAGES].map(page => resolveDanmakuPage(page, locale)?.href).filter(Boolean));
  const ids = new Set();
  for (const row of value.entries) {
    if (!exact(row,['id','kind','title','summary','href']) || !ID.test(row.id) || ids.has(row.id) || !KINDS.has(row.kind) ||
        !safeText(row.title, 62) || !safeText(row.summary, 285) || !hrefs.has(row.href)) return unavailable();
    ids.add(row.id);
  }
  return value;
}
function maintenanceRequest(question) {
  if (typeof question !== 'string' || question.length > 160 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(question)) return;
  const value = question.normalize('NFKC').toLowerCase().trim().replace(/[!?。]+$/u,'');
  if (/^(?:(?:本站|网站|dsh)的?)?(?:公开|公開)?(?:维护|維護)(?:文档|文檔|文件|摘要|手册|手冊|流程)(?:在哪(?:里|裡)?|是什么|怎么做)?$/u.test(value) ||
      /^(?:(?:where (?:is|are)|show me) (?:the )?)?(?:(?:site|dsh) )?(?:public )?maintenance (?:guide|process|docs|documents|summary)$/u.test(value) ||
      /^(?:(?:サイト|dsh)の)?(?:公開)?メンテナンス(?:資料|手順|文書|概要)(?:はどこですか|を見せて)?$/u.test(value)) return 'guide';
  if (/^(?:(?:本站|网站|dsh)的?)?(?:最近|最新)(?:公开|公開)?(?:维护|維護)(?:了什么|了什麼|记录|記錄|摘要|报告|報告)?$/u.test(value) ||
      /^(?:(?:show me|what is) (?:the )?)?(?:latest|recent) (?:public )?(?:site |dsh )?maintenance(?: (?:report|update|summary))?$/u.test(value) ||
      /^(?:最新|最近)の(?:公開)?メンテナンス(?:記録|概要|レポート)(?:を教えて)?$/u.test(value)) return 'publication';
}
function maintenanceFacts(kind, snapshot, locale, observed) {
  locale = resolveDanmakuLocale(locale);
  const data = validatePublicSiteMaintenanceResponse(snapshot, locale);
  const found = data.entries.filter(row => row.kind === kind);
  const rows = kind === 'publication' ? found.slice(0, 3) : found.slice(0, 4);
  const head = !data.available
    ? ['公开维护资料暂时不可用；不会读取私有工作区。','The reviewed maintenance material is unavailable. Private files are not accessible.','公開メンテナンス資料を確認できません。非公開ファイルは参照しません。']
    : !rows.length ? ['当前没有已审核发布的维护简报；请以新闻时间线和公开数据为准。','No reviewed maintenance report is published. Consult the timeline and current public data.','確認済みのメンテナンス報告は未公開です。ニュースや公開データをご覧ください。']
      : null;
  const text = head ? localized(head, locale) : [...rows[0].summary].slice(0, 111).join('') + ([...rows[0].summary].length > 111 ? '…' : '');
  return [{ id:'maintenance-public.summary', text, source:'/api/site-maintenance', asOf:data.updatedAt ?? observed },
    ...rows.map(row=>({ id:`maintenance-public.entry.${row.id}`, text:row.summary, source:'/api/site-maintenance', asOf:data.updatedAt }))];
}
module.exports = { createPublicSiteMaintenance, validatePublicSiteMaintenanceResponse, maintenanceRequest, maintenanceFacts };
