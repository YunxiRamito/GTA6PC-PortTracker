'use strict';

const { cleanDanmakuText } = require('./_danmaku-filter');
const { UUID } = require('./_danmaku-mutes');
const { resolveDanmakuPage, normalizeSearchSource } = require('../assets/danmaku-answer-links');

const AI_NICKNAME = '哦鲸鲸';
const AI_COLOR = 'ai-blue';
const MAX_MENTIONS = 5;
const MAX_PUBLIC_AI_CPS = 200;
const DANMAKU_QUESTION_TTL_MS = 120_000;
const MAX_AI_CITATIONS = 5;
// Leave room for the full AI message and envelope in the 2 KiB history journal.
const MAX_AI_CITATION_BYTES = 1024;

function cleanAiText(value) {
  if (typeof value !== 'string') return;
  const text = [...value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').normalize('NFC').trim()].slice(0, 112).join('').trim();
  if (text) return text;
}

function mentionLabel(value) {
  return typeof value === 'string' && value.length <= 32 && cleanDanmakuText(value) === value && !value.includes('@');
}

function validMentionUids(value) {
  return Array.isArray(value) && value.length <= MAX_MENTIONS && new Set(value).size === value.length &&
    value.every(uid => Number.isSafeInteger(uid) && uid >= 0);
}

function hasMention(text, name) {
  let start = -1;
  const token = `@${name}`;
  while ((start = text.indexOf(token, start + 1)) !== -1) {
    if (/(?:^|[\s([{（【《「『，。！？、；：,;\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])$/u.test(text.slice(0, start)) &&
        /^(?:$|[\s)\]}）】》」』，。！？、；：,;!?:]|\.(?![\p{L}\p{N}]))/u.test(text.slice(start + token.length))) return true;
  }
  return false;
}

function validLink(target, label) {
  if (typeof target !== 'string' || target.length > 512 || !label || /[\s\p{Cc}\p{Cf}\\]/u.test(label)) return false;
  try {
    const href = new URL(target);
    const source = new URL(/^https?:\/\//i.test(label) ? label : `https://${label}`);
    return ['https:', 'http:'].includes(href.protocol) && !href.username && !href.password &&
      href.href === target && href.href === source.href;
  } catch { return false; }
}

function validDanmakuAiPage(page) {
  // Validate only the shared page key. The viewer's locale controls its destination and label.
  return typeof page === 'string' && Boolean(resolveDanmakuPage(page, 'zh-CN'));
}

function publicAiCitations(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_AI_CITATIONS) return;
  const citations = new Map();
  let bytes = 2; // Array brackets.
  for (const citation of value) {
    if (!citation || typeof citation !== 'object' || Object.keys(citation).length !== 1) return;
    let entry;
    if (Object.hasOwn(citation, 'page') && validDanmakuAiPage(citation.page)) entry = { page: citation.page };
    else if (Object.hasOwn(citation, 'url') && typeof citation.url === 'string' && normalizeSearchSource(citation.url) === citation.url) {
      entry = { url: citation.url };
    } else return;
    const key = entry.page ?? entry.url;
    if (citations.has(key)) continue;
    const size = Buffer.byteLength(JSON.stringify(entry)) + Number(citations.size > 0);
    if (bytes + size > MAX_AI_CITATION_BYTES) continue;
    bytes += size;
    citations.set(key, entry);
  }
  return [...citations.values()];
}

// Relations are public metadata, never a copy of another message or an account record.
function publicRelations(message) {
  const { id, text, replyTo, mentions, links, kind, uid, page, citations } = message;
  const relations = {};
  if (uid !== undefined) {
    if (kind !== 'ai' || uid !== 0) return null;
    relations.uid = 0;
  } else if (kind === 'ai') return null;
  if (page !== undefined) {
    if (kind !== 'ai' || !validDanmakuAiPage(page)) return null;
    relations.page = page;
  }
  if (citations !== undefined) {
    if (kind !== 'ai') return null;
    const sources = publicAiCitations(citations);
    if (!sources) return null;
    if (sources.length) relations.citations = sources;
  }
  if (replyTo !== undefined) {
    if (typeof replyTo !== 'string' || !UUID.test(replyTo) || replyTo === id || kind === 'moderation') return null;
    relations.replyTo = replyTo;
  }
  if (mentions !== undefined) {
    if (kind !== undefined || !Array.isArray(mentions) || !mentions.length ||
        !validMentionUids(mentions.map(entry => entry?.uid)) || !mentions.every(entry =>
          entry && mentionLabel(entry.name) && (entry.uid !== 0 || entry.name === AI_NICKNAME) && hasMention(text, entry.name))) return null;
    relations.mentions = mentions.map(({ uid, name }) => ({ uid, name }));
  }
  if (links !== undefined) {
    if (kind !== undefined || !Array.isArray(links) || !links.length || links.length > 3) return null;
    let previous = 0;
    for (const link of links) {
      if (!link || !Number.isInteger(link.start) || !Number.isInteger(link.end) || link.start < previous ||
          link.end <= link.start || link.end > text.length || !validLink(link.url, text.slice(link.start, link.end))) return null;
      previous = link.end;
    }
    relations.links = links.map(({ start, end, url }) => ({ start, end, url }));
  }
  return relations;
}

module.exports = { AI_NICKNAME, AI_COLOR, cleanAiText, validMentionUids, mentionLabel, hasMention, publicRelations, validDanmakuAiPage, MAX_PUBLIC_AI_CPS, DANMAKU_QUESTION_TTL_MS };
