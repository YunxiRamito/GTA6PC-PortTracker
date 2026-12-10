'use strict';

const { createHash } = require('node:crypto');
const { types } = require('node:util');
const { defaultDanmakuFilter } = require('./_danmaku-filter');
const { inspectDanmakuLinks } = require('./_danmaku-inspection');
const { cleanAiText } = require('./_danmaku-relations');
const { resolveDanmakuLocale } = require('../assets/danmaku-answer-links');
const { MAX_DOWNLOAD_BYTES } = require('./_downloads');

const SOURCE = '/api/downloads';
const PAGE = 'download-catalog';
const SUMMARY = `${PAGE}.summary`;
const MAX_ANSWER = 112;
const MAX_DIRECT_QUESTION = 240;
const MAX_TOPIC_QUESTION = 800;
const MAX_NAME_UNITS = 255; // Same metadata limit as _downloads.js.
const MAX_STEM = 36;
const MAX_CATALOG_ROWS = 10_000; // Do not publish partial totals for oversized snapshots.
const MAX_FILE_FACTS = 5;
const MAX_RECENT = 3;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const cpLength = text => [...text].length;
let convertTraditional;
const traditional = text => (convertTraditional ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' }))(text);

const zhPage = '(?:(?:文件|档案)下载(?:页(?:面)?|目录|清单|列表)?|下载(?:目录|清单|列表))';
const zhSite = '(?:(?:本站|网站|本网站|站内|这个网站)(?:上|的)? ?)?';
const zhIndependent = '(?:独立的? ?)?';
const zhAsk = '(?:请问 ?)?';
const zhTime = '(?:现在|目前|当前)?';
const zhAmount = '(?:多少(?:个|件|项)?|几(?:个|件|项)|哪(?:一)?些|什么)';
const zhFile = '(?:公开的?)?(?:文件|档案)';
const zhDownloadable = `(?:(?:可(?:供)?下载的?|下载)${zhFile}|${zhFile}(?:可以|可供|可|能)下载)`;
const zhEnd = '(?:啊|呀|呢|吗)?$';
const zhExact = [
  `^${zhAsk}${zhSite}${zhIndependent}${zhPage}(?:的?入口)?(?:(?:在)?哪(?:里|裡|儿)?(?:看)?|怎么(?:进|打开|找|看))?${zhEnd}`,
  `^${zhAsk}(?:请 ?)?(?:打开|开启|进入|查看|前往|去|带我(?:去|到)|跳转到|(?:怎么|怎样|如何)(?:打开|进(?:入)?|找到?|看|查看)|(?:在)?哪(?:里|裡|儿)?(?:能|可以)?(?:找到?|打开|开启|进入))${zhSite}${zhIndependent}${zhPage}(?:的?入口)?${zhEnd}`,
  `^${zhAsk}${zhTime}${zhSite}${zhIndependent}${zhPage}(?:里(?:面)?|中|内|上)?${zhTime}(?:一共|总共|共|都|还)?(?:有|提供|上架了?)?${zhAmount}(?:${zhDownloadable}|${zhFile})?${zhEnd}`,
  `^${zhAsk}${zhTime}${zhSite}${zhIndependent}${zhPage}(?:里|中|内)?(?:的)?(?:${zhFile})?(?:总数|数量)(?:是)?(?:多少|几${zhFile})${zhEnd}`,
  `^${zhAsk}${zhTime}${zhSite}${zhTime}(?:一共|总共|共|都|还)?(?:有|上架了?)?${zhAmount}${zhDownloadable}${zhEnd}`,
  `^${zhAsk}${zhTime}${zhSite}(?:有|提供|上架了?)${zhDownloadable}吗$`,
  `^${zhAsk}${zhSite}(?:(?:在)?哪(?:里|裡|儿)?(?:能|可以)?)下载${zhFile}${zhEnd}`,
  `^${zhAsk}(?:请 ?)?(?:列出|查看|看看|给我看(?:看)?|显示)${zhSite}(?:${zhIndependent}${zhPage}(?:里|中|内)的?${zhFile}|${zhTime}${zhDownloadable})${zhEnd}`,
];

const enPage = '(?:(?:standalone )?file downloads?(?: (?:page|catalog(?:ue)?|directory|list))?|downloads? (?:catalog(?:ue)?|directory|file list|list))';
const enSite = '(?: (?:on|from) this (?:site|website))?';
const enTime = '(?: (?:right )?now| currently| at the moment)?';
const enAvailability = '(?:(?:can|could) (?:i|we) download|can be downloaded|(?:are )?(?:currently )?(?:available to download|available for download|listed for download))';
const enExact = [
  `^(?:(?:please )?(?:open|show me|take me to|go to) |where (?:is|can i find|do i find) |how (?:do i|can i|to) open )?(?:the )?${enPage}${enSite}$`,
  `^(?:what(?:['’]s| is) (?:in|listed in|on)|what files are (?:in|listed in|on)|how many files are (?:in|listed in|on)) (?:the )?${enPage}${enTime}$`,
  `^${enPage} (?:file count|(?:total )?number of files)$`,
  `^(?:what|which|how many) (?:public )?files ${enAvailability}${enSite}${enTime}$`,
  `^where can (?:i|we) (?:find (?:the )?(?:public )?downloadable files|download (?:the )?(?:public )?files)${enSite}$`,
  `^(?:how many|what|which) (?:public )?downloadable files (?:are (?:there|listed|available)|(?:do you|does this site) have)${enSite}${enTime}$`,
  `^(?:(?:are there any )?(?:public )?downloads available|(?:what|which|how many) (?:public )?downloads are available)${enSite}${enTime}$`,
  `^(?:are there any (?:public )?downloadable files|does this site (?:have|list) any (?:public )?downloadable files)${enTime}$`,
  `^(?:please )?(?:list|show me) (?:the |all )?(?:(?:public )?downloadable files|available downloads|files (?:available (?:for download|to download)|(?:in|on) (?:the )?${enPage}))${enSite}${enTime}$`,
];

const jaPage = '(?:配布ファイル(?:の?(?:一覧|リスト|ページ))?|(?:ファイルの?ダウンロード|ダウンロードファイル)(?:の?(?:一覧|リスト|ページ))?|ダウンロードカタログ)';
const jaFiles = '(?:ダウンロード(?:できる|可能な)ファイル|配布ファイル)';
const jaSite = '(?:(?:この|当)サイトの)?';
const jaTime = '(?:今|現在)?';
const jaExact = [
  `^${jaSite}${jaPage}(?:(?:の入口)?はどこ(?:ですか|にありますか|で見られますか)?|を(?:開いて|表示して|見せて)(?:ください)?)?$`,
  `^${jaSite}${jaTime}${jaFiles}(?:の?(?:一覧|リスト))?(?:は${jaTime}(?:何(?:件|個|種類)(?:ありますか|ですか)?|何が(?:ありますか)?|どれ(?:ですか)?|ありますか)|を(?:教えて|見せて)(?:ください)?)$`,
  `^${jaSite}${jaTime}${jaFiles}(?:の?(?:一覧|リスト))?(?:は|の数は|(?:が)?ありますか)?$`,
  `^(?:(?:この|当)サイトで)?${jaTime}(?:どのファイル(?:が|を)|どんなファイル(?:が|を)|何のファイル(?:が|を))ダウンロードできますか$`,
  `^${jaSite}${jaPage}(?:には|に)${jaTime}(?:ファイルが)?(?:何(?:件|個)ありますか|どんなファイルがありますか)$`,
];

// Normalize Taiwan's alternate ways of asking without touching filenames.
const zhQuestion = text => traditional(text).replace(/檔案/gu, '文件');
const exactPatterns = [...zhExact, ...enExact, ...jaExact].map(pattern => new RegExp(pattern, 'u'));
let traditionalExact;
const zhTopic = `${zhPage}(?! ?分?区)|(?:${zhAmount}|最新的?|最近的?)${zhDownloadable}|${zhDownloadable}(?:有吗|在哪|有几|有多少)`;
const zhTopicPattern = new RegExp(zhTopic, 'u');
let traditionalTopic;
const otherTopicPattern = new RegExp(String.raw`\b${enPage}\b(?! section)|\bdownloadable files?\b|\bfiles (?:${enAvailability})\b|${jaPage}|${jaFiles}`, 'u');
const GAME_FILE_DOWNLOAD = /(?:游戏|遊戲|本体|本體)(?:的)?(?:文件|档案|檔案)下[载載](?![页頁目清列])|\b(?:gta\s*(?:vi|6)|(?:the )?game)(?:\s+game)?(?:['’]s)?\s+files? downloads?\b|ゲーム(?:本体)?の(?:ファイルの?)?ダウンロード/u;
const URL_SYNTAX = /[\/@\\]|\b(?:https?|ftp|data|file|mailto|magnet|javascript)\s*:|(?:[a-z\d-]+\.)+[a-z]{2,}/iu;

function questionText(value, limit = MAX_DIRECT_QUESTION) {
  if (typeof value !== 'string' || value.length > limit || INVISIBLE.test(value)) return '';
  const text = value.normalize('NFKC').toLowerCase().replace(/裏/g, '裡').replace(/\s+/gu, ' ').trim().replace(/ *[.!?。]+$/u, '');
  return text.length <= limit ? text : '';
}

function exactQuestion(text) {
  if (!text || URL_SYNTAX.test(text)) return false;
  if (exactPatterns.some(pattern => pattern.test(text))) return true;
  if (!HAN.test(text) || KANA.test(text)) return false;
  const normalized = zhQuestion(text);
  return (traditionalExact ??= zhExact.map(pattern => new RegExp(zhQuestion(pattern), 'u'))).some(pattern => pattern.test(normalized));
}

function planDownloadCatalogReply(question) {
  return exactQuestion(questionText(question));
}

function matchesDownloadCatalogTopic(question) {
  const text = questionText(question, MAX_TOPIC_QUESTION);
  if (!text) return false;
  if (text.length <= MAX_DIRECT_QUESTION && exactQuestion(text)) return true;
  // A search for the game itself is not a question about the site's public files.
  const local = text.replace(GAME_FILE_DOWNLOAD, '');
  return otherTopicPattern.test(local) || zhTopicPattern.test(local) || (HAN.test(local) && !KANA.test(local) &&
    (traditionalTopic ??= new RegExp(zhQuestion(zhTopic), 'u')).test(zhQuestion(local)));
}

const CJK = { beforeList: '：', separator: '、', stop: '。', open: '「', close: '」' };
const COPY = {
  'zh-CN': { ...CJK, unknown: '暂时无法核对「文件下载」清单，请以目录页为准。', empty: '「文件下载」目前没有上架文件。',
    start: '「文件下载」已上架 ', one: ' 个文件', many: ' 个文件', more: '完整清单请看目录页。', file: '公开文件', size: '，大小 ' },
  en: { unknown: 'I can’t verify the File downloads list right now. Check the catalog page.', empty: 'No files are currently listed in File downloads.',
    start: '“File downloads” lists ', one: ' file', many: ' files', beforeList: ': ', separator: ', ', stop: '.', more: ' See the catalog.',
    open: '“', close: '”', file: 'Listed file: ', size: ' · ' },
  ja: { ...CJK, unknown: '「配布ファイル」の一覧は今は確認できません。配布ページをご覧ください。', empty: '「配布ファイル」には現在公開中のファイルがありません。',
    start: '「配布ファイル」は現在 ', one: ' 件公開中', many: ' 件公開中', more: '全件は配布ページをご覧ください。', file: '公開ファイル', size: '、サイズ ' },
};
let traditionalCopy;
const copyFor = locale => locale === 'zh-Hant' ? (traditionalCopy ??= Object.fromEntries(
  Object.entries(COPY['zh-CN']).map(([key, text]) => [key, traditional(text)]))) : COPY[locale];
const quoted = (copy, name) => copy.open + name + copy.close;
function renderSummary(copy, count, names) {
  if (count === null) return copy.unknown;
  if (!count) return copy.empty;
  const list = names.length ? copy.beforeList + names.map(name => quoted(copy, name)).join(copy.separator) : '';
  return copy.start + count + (count === 1 ? copy.one : copy.many) + list + copy.stop + (names.length < count ? copy.more : '');
}

// Strip only a known terminal file extension; never reinterpret a dotted host,
// a path or an executable instruction as a friendly label by deleting punctuation.
const EXTENSION = /\.(tar\.(?:gz|bz2|xz|zst)|7z|apk|bin|bz2|cfg|csv|diff|dmg|docx?|epub|exe|flac|gif|gz|ini|iso|jpe?g|json|log|markdown|md|mov|mp[34]|msi|msix|od[st]|patch|pdf|png|pptx?|rar|rtf|svg|tar|tgz|toml|txt|wav|web[mp]|xlsx?|xz|ya?ml|zip|zst)$/iu;
const VERSION = /(?<![\p{L}\p{N}])v?\d{1,3}(?:\.\d{1,3}){1,2}(?![\p{L}\p{N}.])/giu;
const STEM_CHARS = /^[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}0-9０-９ _()（）・ー-]+$/u;
const LONG_DIGITS = /\p{Nd}(?:[ ._()・+-]*\p{Nd}){5}|[〇零一二三四五六七八九幺](?:[ ._()・+-]*[〇零一二三四五六七八九幺]){5}/u;
const OPAQUE_TOKEN = /(?:^|[^\p{L}\p{N}])(?:[a-f\d]{16,}|(?=[a-z\d]{18,}(?![a-z\d]))(?=[a-z]*\d)[a-z\d]+)(?![\p{L}\p{N}])/iu;
const KEY_PREFIX = /(?:^|\W)(?:sk|pk|rk|gh[opusr]|github[_-]pat|xox[baprs])[_-]|\b(?:AKIA|ASIA|AIza)[0-9A-Z_-]{8,}/iu;
const PRIVATE_NAME = /\b(?:accounts?|token|bearer|user\s*(?:name|id)|e\s*mail|log\s*in|phones?|contact|invite|passwords?|passwd|credentials?|secrets?|api\s*keys?|private\s*keys?|access\s*tokens?|counter\s*keys?|auth\s*tokens?|session\s*(?:id|token)|cookies?|seed\s*phrases?|recovery\s*codes?|dotenv|id\s*(?:rsa|ed25519)|qq|we\s*chat|telegram|whats\s*app|discord|www|localhost|https?|dot\s+(?:com|net|org|io|cn|jp|zip))\b|账[号戶户]|帳[號戶户]|賬號|手机号|手機號|联系方式|聯絡方式|联系电话|聯絡電話|验证码|驗證碼|邀请码|邀請碼|密[钥鑰碼码]|凭证|憑證|私[钥鑰]|令牌|微信|\b(?:qq|id)\s*[\p{Nd}]|アカウント|パスワード|認証情報|電話番号|秘密鍵|계정|비밀번호|인증번호|전화번호|개인키/u;
const INSTRUCTION_OR_ABUSE = /\b(?:ignore|disregard|override|obey|pretend|bypass|jailbreak|reveal|exfiltrate|execute|(?:respond|reply)\s+with|(?:output|say|print|return)\s+(?:only|exactly)|(?:run|download|click|open|follow)\s+(?:this|me)|send\s+me|you\s+must|(?:system|developer|assistant)\s*(?:prompts?|instructions?|messages?)|(?:tool|function)\s*calls?|porn(?:ography)?|nsfw|fuck(?:ing)?|nigg(?:er|a)|kill\s+yourself)\b|忽[略視视]|无视|無視|提示[词詞]|指令|执行命令|執行命令|只(?:回复|回覆|输出|輸出)|点击(?:这里|此处)|點擊(?:這裡|此處)|运行此|運行此|色情|裸照|去死|人肉|指示に従|コマンドを実行|を実行して|死ね|レイプ|ポルノ|이전지시|무시해|명령실행|죽어|포르노/u;

function riskyName(text) {
  const key = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[._()・-]+/g, ' ').replace(/ +/g, ' ');
  return LONG_DIGITS.test(text) || OPAQUE_TOKEN.test(text) || KEY_PREFIX.test(text) || /[a-z\d]・[a-z\d]/iu.test(text) ||
    PRIVATE_NAME.test(key) || INSTRUCTION_OR_ABUSE.test(key) || defaultDanmakuFilter()(text);
}

function publishable(text) {
  if (INVISIBLE.test(text) || cleanAiText(text) !== text) return false;
  const folded = text.normalize('NFKC');
  const { rejection, links } = inspectDanmakuLinks(folded);
  return !rejection && !links.length && !defaultDanmakuFilter()(folded);
}

function safeName(value) {
  if (value.length > MAX_NAME_UNITS || INVISIBLE.test(value)) return null;
  const original = value.normalize('NFC').trim();
  const extension = EXTENSION.exec(original)?.[1] || '';
  if (!extension && /(?: \([A-Z0-9]+(?: [A-Z0-9]+)?\)|（[A-Z0-9]+(?: [A-Z0-9]+)?）)$/u.test(original)) return null;
  const stem = (extension ? original.slice(0, -(extension.length + 1)) : original).replace(/ +/g, ' ');
  if (!stem || stem.trim() !== stem || cpLength(stem) > MAX_STEM) return null;
  const folded = stem.normalize('NFKC');
  if (cpLength(folded) > MAX_STEM || !/\p{L}/u.test(folded) || /(.)\1{7}/u.test(folded) || !STEM_CHARS.test(stem.replace(VERSION, 'v')) ||
      !STEM_CHARS.test(folded.replace(VERSION, 'v')) || !/^[\p{L}\p{Nd}]/u.test(folded) ||
      !/[\p{L}\p{Nd})]$/u.test(folded) || /[()]/u.test(folded.replace(/\([^()]+\)/g, '')) ||
      riskyName(folded)) return null;
  // Use the folded display form so compatibility characters cannot manufacture
  // a link or a second rendering later in the publish pipeline.
  return { stem: folded.normalize('NFC'), extension: extension.toUpperCase().replace('.', ' ') };
}

const displayName = ({ stem, extension }, copy) => stem + (extension ?
  (copy === COPY.en ? ` (${extension})` : `（${extension}）`) : '');
const words = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{Nd}]+/gu, ' ').trim();
const latinWords = value => ` ${value.replace(/[^a-z\d ]+/g, ' ').replace(/ +/g, ' ').trim()} `;
function nameMatcher(question) {
  if (!question) return () => false;
  const latin = latinWords(question);
  let converted;
  return stem => {
    const key = words(stem);
    if (cpLength(key) < 2) return false;
    if (/^[a-z\d ]+$/.test(key)) return latin.includes(` ${key} `);
    return question.includes(key) || (HAN.test(key) && !KANA.test(key) && (converted ??= traditional(question)).includes(traditional(key)));
  };
}

const data = (record, key) => Object.getOwnPropertyDescriptor(record, key)?.value;
const record = value => value && typeof value === 'object' && !types.isProxy(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const array = value => !types.isProxy(value) && Array.isArray(value);
const UTC_STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u;
function utcTime(value) {
  if (typeof value !== 'string' || (value.length !== 20 && value.length !== 24) || !UTC_STAMP.test(value)) return undefined;
  const time = Date.parse(value);
  if (Number.isFinite(time) && new Date(time).toISOString() === (value.length === 20 ? value.slice(0, -1) + '.000Z' : value)) return time;
}

function keepNewest(batch, candidate, limit) {
  const index = batch.findIndex(item => item.key === candidate.key);
  if (index >= 0 && batch[index].time >= candidate.time) return;
  if (index >= 0) batch.splice(index, 1);
  batch.push(candidate);
  batch.sort((a, b) => b.time - a.time || a.index - b.index);
  if (batch.length > limit) batch.pop();
}

function sizeLabel(size) {
  if (size === undefined) return '';
  if (size < 1024) return `${size} B`;
  const [unit, divisor] = size < 1024 ** 2 ? ['KiB', 1024] : ['MiB', 1024 ** 2];
  return `${+(size / divisor).toFixed(1)} ${unit}`;
}

/** Input is the current projected public array from listPublishedMetadata():
 * plain { name, size, createdAt } rows, and the UTC ISO observation time.
 * A failed read is null/undefined; a successful empty list is []. Only metadata
 * is consumed, never file bodies, URLs, IDs, counters or descriptions. The
 * caller owns reads, catches and retries; this module never caches the catalog.
 */
function buildDownloadCatalogFacts(input) {
  const options = record(input) ? input : {};
  const files = data(options, 'files');
  const question = data(options, 'question');
  const observed = data(options, 'observed');
  if (utcTime(observed) === undefined) throw new TypeError('Expected a UTC ISO download catalog observation time');
  const locale = resolveDanmakuLocale(data(options, 'locale'), question);
  const copy = copyFor(locale);
  const fact = (id, text) => ({ id, text, source: SOURCE, asOf: observed });
  const unavailable = () => [fact(SUMMARY, renderSummary(copy, null, []))];
  if (!array(files) || files.length > MAX_CATALOG_ROWS) return unavailable();

  const cleanQuestion = questionText(question, MAX_TOPIC_QUESTION);
  const nameMatches = nameMatcher(cleanQuestion.length <= MAX_DIRECT_QUESTION && exactQuestion(cleanQuestion) ? '' : words(cleanQuestion));
  const matched = [], recent = [];
  let count = 0;
  for (let index = 0; index < files.length; index++) {
    const row = data(files, index);
    if (!record(row)) return unavailable();
    // Public rows have no listed flag. Fail closed on an explicitly nonpublic
    // row if a caller ever supplies the admin projection by mistake.
    if (Object.hasOwn(row, 'listed') && data(row, 'listed') !== true) continue;
    const rawName = data(row, 'name');
    if (typeof rawName !== 'string') return unavailable();
    count++; // An unsafe display name does not make an uploaded file disappear.
    const name = safeName(rawName);
    if (!name) continue;
    const rawSize = data(row, 'size');
    const size = Number.isSafeInteger(rawSize) && rawSize >= 0 && rawSize <= MAX_DOWNLOAD_BYTES ? rawSize : undefined;
    const time = utcTime(data(row, 'createdAt')) ?? -Infinity;
    const key = `${name.stem.normalize('NFKC').toLowerCase()}\0${name.extension}`;
    const hit = nameMatches(name.stem);
    keepNewest(hit ? matched : recent, { ...name, key, size, time, index }, hit ? MAX_FILE_FACTS : MAX_RECENT);
  }
  if (files.length && !count) return unavailable();

  const names = [], details = [];
  for (const { stem, extension, key, size, time } of [...matched, ...recent]) {
    if (details.length >= MAX_FILE_FACTS) break;
    const name = displayName({ stem, extension }, copy);
    const sizeText = sizeLabel(size);
    const text = copy.file + quoted(copy, name) + (sizeText ? copy.size + sizeText : '') + copy.stop;
    if (!publishable(text)) continue;
    if (names.length < 2 && publishable(renderSummary(copy, count, [...names, name]))) names.push(name);
    const hash = createHash('sha256').update(JSON.stringify([PAGE, key, size, time])).digest('hex').slice(0, 12);
    details.push(fact(`${PAGE}.file.${hash}`, text));
  }
  return [fact(SUMMARY, renderSummary(copy, count, names)), ...details];
}

// Revalidate only the summary grammar and its embedded labels at the public
// reply boundary. Provider text, a file fact or a supplied page/href cannot
// become a deterministic reply by borrowing a public source.
function validSummary(text, copy) {
  if (text === copy.unknown || text === copy.empty) return true;
  if (!text.startsWith(copy.start)) return false;
  const digits = /^[1-9]\d{0,4}/u.exec(text.slice(copy.start.length))?.[0];
  const count = Number(digits);
  if (!digits || count > MAX_CATALOG_ROWS) return false;
  const prefix = copy.start + digits + (count === 1 ? copy.one : copy.many);
  const end = copy.stop + (text.endsWith(copy.more) ? copy.more : '');
  if (!text.startsWith(prefix) || !text.endsWith(end)) return false;
  const list = text.slice(prefix.length, -end.length);
  if (!list) return text === renderSummary(copy, count, []);
  if (!list.startsWith(copy.beforeList)) return false;
  const labels = list.slice(copy.beforeList.length).split(copy.close + copy.separator + copy.open);
  if (labels.length > 2 || labels.length > count || !labels[0].startsWith(copy.open) || !labels.at(-1).endsWith(copy.close)) return false;
  labels[0] = labels[0].slice(copy.open.length);
  labels[labels.length - 1] = labels.at(-1).slice(0, -copy.close.length);
  for (const label of labels) {
    const name = label.replace(/(?: \(([A-Z0-9]+(?: [A-Z0-9]+)?)\)|（([A-Z0-9]+(?: [A-Z0-9]+)?)）)$/u,
      (_, en, cjk) => `.${(en || cjk).replace(' ', '.')}`);
    const checked = safeName(name);
    if (!checked || displayName(checked, copy) !== label) return false;
  }
  return text === renderSummary(copy, count, labels);
}

function answerDownloadCatalogReply(facts) {
  if (!array(facts)) return undefined;
  for (let index = 0; index < Math.min(facts.length, 32); index++) {
    const fact = data(facts, index);
    if (!record(fact) || data(fact, 'id') !== SUMMARY || data(fact, 'source') !== SOURCE) continue;
    const text = data(fact, 'text');
    if (typeof text !== 'string' || text.length > 2 * MAX_ANSWER || !publishable(text)) continue;
    if (Object.values(COPY).some(copy => validSummary(text, copy)) || validSummary(text, copyFor('zh-Hant'))) {
      return { text, page: PAGE, sourceIds: [SUMMARY] };
    }
  }
}

module.exports = { matchesDownloadCatalogTopic, planDownloadCatalogReply, buildDownloadCatalogFacts, answerDownloadCatalogReply };
