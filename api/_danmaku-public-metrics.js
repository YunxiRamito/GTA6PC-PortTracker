'use strict';

const { HARDWARE_PATH, HARDWARE_REFRESH_MS, validateHardwareSnapshot } = require('./_hardware-check');
const { resolveDanmakuLocale } = require('../assets/danmaku-answer-links');

const MAX_DIRECT_QUESTION = 240;
const NON_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const SITE = '(?:(?:本站|本[网網]站|[网網]站|站[点點]|站[内內]|[这這][个個]站|[首主][页頁])(?:的)? ?)?';
const WHEN = '(?:[现現]在|[当當]前|目前|此刻) ?';
const WHERE = '(?:在?(?:哪[里裡裏儿兒]?|哪[个個]地方|什么地方|甚麼地方)(?:(?:可以|能)?[看找])?|(?:怎[么麼]|如何)(?:[进進]|打[开開]|找|(?:查)?看))';
const HOW_MANY = '(?:多少|[几幾])';
const PEOPLE = `${HOW_MANY}(?:[个個]人|人)?`;
const COUNTDOWN = '倒(?:[计計][时時]|[数數](?:[计計][时時])?)';
const ONLINE = '(?:在[线線]上?|[线線]上)';
const VISIT = '(?:[访訪][问問]|造[访訪]|[浏瀏][览覽])';
const VISITS = `(?:(?:[总總]|累[计計])(?:[页頁]面)?${VISIT}(?:量|次[数數])|(?:[页頁]面)?[访訪][问問]量)`;
const MUSIC = '(?:(?:音[乐樂])?歌[单單]|播放(?:列表|清[单單]))';
const HARDWARE_TOOL = '(?:硬[件體](?:配置)?|(?:[电電][脑腦])?配置(?:[预預]估)?)';
const TABLE = `(?:${HARDWARE_TOOL}(?:的)? ?)?目[标標](?:配置|[设設]定)?表`;
const TIER = '(?:[档檔]位|[档檔]|[级級][别別])';
const TIERS = `(?:${HARDWARE_TOOL}(?:的)? ?(?:目[标標])?|目[标標]|[参參]考)(?:的)? ?${TIER}`;
const END_TIME = '(?:(?:什[么麼]|甚[么麼])[时時]候|哪一天|[哪几幾]天|[几幾][点點]|何[时時])';
const TIME_LEFT = '(?:多久|多[长長][时時][间間]|(?:[几幾]|多少)(?:天|小[时時]|分[钟鐘]|秒)|多少[时時][间間])';
const REMAINING = `(?:[还還]?(?:有|剩(?:下)?)|[还還]要) ?${TIME_LEFT}`;
const whole = (...parts) => new RegExp(`^(?:${parts.join('|')})$`, 'u');
const chinese = (...parts) => new RegExp(`^(?:[请請][问問] ?)?(?:${parts.join('|')})(?:啊|呀|呢|[吗嗎])?$`, 'u');

// Topic hints select public readers for model-assisted questions. The separate
// whole-utterance allowlist is the only path to bypassing model routing.
const TOPIC_HINTS = {
  countdown: new RegExp(`${COUNTDOWN}|\\bcountdown\\b|カウントダウン`, 'u'),
  traffic: new RegExp(`${ONLINE}(?:人[数數]|(?:有)?${HOW_MANY}(?:[个個]人|人))|${HOW_MANY}(?:[个個])?人${ONLINE}|${VISITS}|[访訪][问問][统統][计計]|\\b(?:site traffic|(?:total |page )visits|online (?:count|users|people|visitors)|(?:users|people|visitors) online)\\b|オンライン(?:人数|数)|(?:何人(?:が)?オンライン|オンライン(?:は)?(?:今)?何人)|(?:総|累計)?アクセス(?:数|統計)|同時接続数`, 'u'),
  music: new RegExp(`${MUSIC}|\\b(?:site music|playlist)\\b|プレイリスト`, 'u'),
  'config-check': new RegExp(`${TABLE}|${TIERS}|(?:[储儲]存|存[储儲])(?:的)?[参參]考[线線]|\\b(?:hardware (?:target )?tiers?|target (?:thresholds?|tiers?|(?:configuration )?table)|storage threshold)\\b|目標(?:別の基準値|構成表)|ハードウェアの目標段階`, 'u'),
};

const SITE_EN = "(?:(?:this site|the site|this website|the website|the homepage|our site)(?:'s)? |(?:the )?site )?";
const NOW_EN = '(?: (?:right )?now| at the moment| currently)?';
const MUSIC_EN = `(?:the )?${SITE_EN}(?:music )?playlist`;
const TABLE_EN = `(?:the )?${SITE_EN}(?:hardware )?target (?:thresholds|(?:configuration )?table)`;
const TIERS_EN = '(?:hardware(?: target)?|target|reference|configuration) tiers';
const SITE_JA = '(?:(?:このサイト|当サイト|サイト|トップページ)の)?';
const ONLINE_JA = '(?:オンライン人数|同時接続数)';
const VISITS_JA = '(?:(?:総|累計)アクセス数|累計訪問数|アクセス総数)';
const TABLE_JA = '(?:目標構成表|目標別の基準値|目標の設定表)';
const TIERS_JA = '(?:(?:ハードウェアの)?目標(?:の設定|設定|段階)?|設定の段階|構成の段階)';
const WHERE_JA = 'どこ(?:で見られ(?:る|ますか)|にあり(?:ますか|ます)|にある)?';

const REPLY_PATTERNS = [
  ['countdown', [
    chinese(`${SITE}(?:${WHEN})?(?:社[区區])?${COUNTDOWN}(?:${WHERE}|${REMAINING}(?:[结結]束)?|(?:到|[结結]束)[时時][间間]|到${END_TIME}|${END_TIME}[结結]束|[结結]束了)?`,
      `${SITE}(?:距(?:[离離])?|[离離])(?:社[区區])?${COUNTDOWN}(?:[结結]束)?${REMAINING}`, `${SITE}${REMAINING}(?:到)?${COUNTDOWN}[结結]束`,
      `${SITE}${END_TIME}(?:是)?${COUNTDOWN}[结結]束`),
    whole(`(?:the )?${SITE_EN}(?:community )?countdown`,
      `(?:when (?:does|will)|where (?:is|can i see)) (?:the )?${SITE_EN}(?:community )?countdown(?: (?:end|finish))?`,
      `how (?:long|much time) (?:is )?(?:left|remaining) (?:on|in|until) (?:the )?${SITE_EN}(?:community )?countdown`,
      `how long (?:until|till) (?:the )?${SITE_EN}(?:community )?countdown ends`),
    whole(`${SITE_JA}カウントダウン(?:は|の)?(?:あと(?:何日|何時間|何分|何秒|どのくらい)|いつ(?:まで|終わる)?|終了時刻|${WHERE_JA}|終わった)?(?:ですか|です|か)?`),
  ]],
  ['traffic', [
    chinese(`${SITE}(?:${WHEN})?${ONLINE}人[数數](?:是?${PEOPLE})?`, `${SITE}(?:${WHEN})?${ONLINE}(?:有)?${PEOPLE}`,
      `${SITE}(?:${WHEN})?(?:有)?${HOW_MANY}(?:[个個])?人${ONLINE}`, `${SITE}(?:${WHEN})?${VISITS}(?:(?:是|有)?${HOW_MANY}(?:次|[笔筆])?)?`,
      `${SITE}(?:一共|共|累[计計])(?:有)?${HOW_MANY}次${VISIT}`),
    whole(`(?:what(?: is|'s) (?:the )?)?${SITE_EN}(?:current )?(?:online (?:count|users|visitors|people)|(?:people|users|visitors) online)${NOW_EN}`,
      `how many (?:(?:people|users|visitors|browsers) )?(?:are )?online(?: on (?:this|the) site)?${NOW_EN}`,
      `(?:what(?: is|'s) (?:the )?)?${SITE_EN}(?:total (?:number of )?(?:page )?visits|page visit count)(?: (?:for|on) (?:this|the) site)?`,
      'how many total (?:page )?visits', 'how many (?:site |page )?visits (?:does (?:this|the) (?:site|website) have|in total)'),
    whole(`${SITE_JA}(?:(?:今|現在)の)?${ONLINE_JA}(?:は)?(?:(?:今)?何人)?(?:ですか|か)?`,
      '(?:今|現在)?(?:何人(?:が)?オンライン|オンライン(?:は)?(?:今)?何人)(?:ですか|か)?',
      `${SITE_JA}${VISITS_JA}(?:は(?:何件|何回|いくつ|どれくらい)?)?(?:ですか|か)?`),
  ]],
  ['music', [
    chinese(`${SITE}${MUSIC}(?:入口(?:${WHERE})?|${WHERE}|(?:[里裡裏](?:面)?|[内內中])?(?:(?:一共|共)有?|有)?${HOW_MANY}首(?:歌曲?|曲目)?)`,
      `${SITE}(?:怎[么麼]|如何)(?:打[开開]|(?:查)?看|找)${MUSIC}`, `${SITE}${MUSIC}曲目[数數](?:是?${HOW_MANY})?`,
      `${SITE}音[乐樂]播放器(?:入口(?:${WHERE})?|${WHERE})`),
    whole(`(?:where (?:is|can i find)|how (?:do i|to) (?:open|find)) ${MUSIC_EN}`, `${MUSIC_EN} (?:entry|location)`,
      `how many (?:tracks|songs) (?:are (?:there )?)?(?:in|on) ${MUSIC_EN}`, `how many (?:tracks|songs) does ${MUSIC_EN} have`),
    whole(`${SITE_JA}プレイリスト(?:の曲数(?:は)?|(?:は|には?)?(?:${WHERE_JA}|何曲(?:入って(?:いる|いますか)|ある|ありますか)?))(?:ですか|か)?`),
  ]],
  ['config-check', [
    chinese(`${SITE}${TABLE}(?:入口(?:${WHERE})?|${WHERE})`, `${SITE}${TABLE}(?:(?:一共|共)有?|有)?${HOW_MANY}(?:[个個][档檔]位|[档檔])`,
      `${SITE}${TIERS}(?:(?:一共|共)有?|有)?${HOW_MANY}(?:[个個]|[档檔])?`, `${SITE}(?:(?:一共|共)有?|有)?${HOW_MANY}(?:[个個])?${TIERS}`,
      `${SITE}${HARDWARE_TOOL}(?:(?:一共|共)有?|有)?${HOW_MANY}(?:[个個])?${TIER}`, `${SITE}(?:怎[么麼]|如何)(?:打[开開]|(?:查)?看|找)${TABLE}`),
    whole(`where (?:is|are|can i find) ${TABLE_EN}`, `how many ${TIERS_EN}(?: are (?:there|listed)(?: in ${TABLE_EN})?)?`,
      `how many (?:${TIERS_EN}|tiers) (?:are (?:there )?in ${TABLE_EN}|does ${TABLE_EN} (?:have|list))`),
    whole(`${SITE_JA}${TABLE_JA}(?:の場所|は?${WHERE_JA})(?:ですか|か)?`, `${SITE_JA}(?:${TIERS_JA}|${TABLE_JA})(?:は|に)?何(?:段階|種類)(?:ありますか|ある|ですか|か)?`),
  ]],
];

function questionText(question, limit, exact = false) {
  if (typeof question !== 'string' || (exact && (question.length > limit || NON_TEXT.test(question)))) return '';
  return question.slice(0, limit).normalize('NFKC').toLowerCase().replace(/’/gu, "'")
    .trim().replace(/ +/g, ' ').replace(/ *[?!.。]+$/u, '');
}

function publicMetricsTopics(question) {
  const text = questionText(question, 800);
  return REPLY_PATTERNS.filter(([topic, patterns]) => TOPIC_HINTS[topic].test(text) || patterns.some(pattern => pattern.test(text))).map(([topic]) => topic);
}

function planPublicMetricsReply(question, locale) {
  const text = questionText(question, MAX_DIRECT_QUESTION, true);
  // As with the other local skills, allow all four input languages regardless
  // of the requested answer locale. Use the locale when building the facts.
  const matched = REPLY_PATTERNS.filter(([, patterns]) => patterns.some(pattern => pattern.test(text)));
  return matched.length === 1 ? matched[0][0] : undefined;
}

let toTraditional;
const copy = (locale, zh, en, ja) => locale === 'zh-Hant'
  ? (toTraditional ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' }))(zh)
  : (locale === 'en' ? en : locale === 'ja' ? ja : zh);
const nonnegativeInt = value => Number.isSafeInteger(value) && value >= 0;
const number = new Intl.NumberFormat('en-US'); // Groups long counters instead of emitting long digit runs.

const INSTANT = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
function timestamp(value) {
  const shape = typeof value === 'string' && INSTANT.exec(value);
  if (!shape || shape[0] !== value) return undefined;
  const day = new Date(`${shape[1]}T00:00:00Z`);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== shape[1]) return undefined;
  const iso = new Date(ms).toISOString();
  return iso.length === 24 ? iso : undefined;
}

function beijingTime(iso) {
  return new Date(Date.parse(iso) + 8 * 60 * 60_000).toISOString().slice(0, -1).replace('T', ' ').replace(/\.000$/, '');
}

const ASKS_REMAINING = new RegExp(`${REMAINING}|how (?:long|much time).*(?:left|remaining|until|till)|あと(?:何日|何時間|何分|何秒|どのくらい)`, 'u');

function countdownCopy(countdown, observed, asksRemaining, localized) {
  const enabled = countdown?.enabled;
  if (enabled === false) return localized('首页目前未显示社区倒计时。',
    'The homepage countdown is hidden.', 'トップページのカウントダウンは現在非表示です。');
  const target = enabled === true || enabled === undefined ? timestamp(countdown?.target) : undefined;
  if (!target) return localized('暂时无法确认社区倒计时，请查看首页。',
    'The countdown time is unconfirmed. Check the homepage.', 'カウントダウンの時刻は未確認です。トップページをご確認ください。');
  const time = beijingTime(target);
  const remaining = Math.ceil((Date.parse(target) - Date.parse(observed)) / 1000);
  if (remaining <= 0) return localized(`首页社区倒计时已结束：${time}（北京时间）。不代表游戏已发布。`,
    `The site countdown ended at ${time} (Beijing, UTC+8). This does not confirm a release.`,
    `サイトのカウントダウンは ${time}（北京時間）に終了しました。ゲームの公開を示すものではありません。`);
  if (asksRemaining) {
    const [d, h, m, s] = [Math.floor(remaining / 86_400), Math.floor(remaining / 3600) % 24, Math.floor(remaining / 60) % 60, remaining % 60];
    return localized(`社区倒计时约剩 ${d} 天 ${h} 小时 ${m} 分 ${s} 秒，目标 ${time}（北京时间），非官方发售。`,
      `Countdown: ${d}d ${h}h ${m}m ${s}s left; ${time} (Beijing, UTC+8). Not a release date.`,
      `カウントダウンは残り約 ${d} 日 ${h} 時間 ${m} 分 ${s} 秒。${time}（北京時間）。公式発売日ではありません。`);
  }
  return localized(`首页社区倒计时目标：${time}（北京时间 UTC+8），不是官方发售时间。`,
    `Site countdown target: ${time} (Beijing, UTC+8). Not an official release date.`,
    `サイトのカウントダウンは ${time}（北京時間、UTC+8）まで。公式の発売時刻ではありません。`);
}

function trafficCopy(traffic, localized) {
  const { online, totalVisits, scope, peerFresh } = traffic ?? {};
  if (!nonnegativeInt(online) || !nonnegativeInt(totalVisits)) return localized(
    '暂时无法确认在线人数和访问量，可查看页面右下角的访问统计。',
    'Traffic counts are unavailable. Check the online counter at the bottom right.',
    'オンライン人数とアクセス数は未確認です。画面右下のアクセス統計をご確認ください。');
  const o = number.format(online);
  const v = number.format(totalVisits);
  if (scope === 'combined' && peerFresh === true) return localized(
    `两站合计：估算在线 ${o} 人，累计页面访问 ${v} 次。`, `Both sites: ~${o} online; ${v} total page visits.`,
    `両サイト合計：推定オンライン ${o} 人、累計アクセス ${v} 回。`);
  if (scope === 'combined' && peerFresh === false) return localized(
    `本站估算在线 ${o} 人；累计页面访问 ${v} 次（另一站如有上次记录则计入）。`,
    `Local online: ~${o}; ${v} page visits (incl. cached peer total if any).`,
    `このサイトで推定 ${o} 人がオンライン。累計 ${v} 回（もう一方の前回集計があれば含む）。`);
  if (scope === 'local') return localized(
    `本站估算在线 ${o} 人，累计页面访问 ${v} 次。`, `This site: ~${o} online; ${v} total page visits.`,
    `このサイト：推定オンライン ${o} 人、累計アクセス ${v} 回。`);
  return localized(`公开统计：估算在线 ${o} 人，累计页面访问 ${v} 次。统计范围未确认。`,
    `Public stats: ~${o} online; ${v} total page visits. Scope unconfirmed.`,
    `公開統計：推定オンライン ${o} 人、累計アクセス ${v} 回。集計範囲は未確認です。`);
}

function musicCopy(trackCount, localized) {
  if (trackCount === undefined) return localized('暂时无法确认歌单曲目；可从页眉打开「音乐播放器」。',
    'The playlist count is unavailable. Open the Music player in the site header.',
    '曲数は未確認です。ページ上部の音楽プレーヤーからプレイリストを開けます。');
  if (trackCount === 0) return localized('歌单快照没有曲目；可从页眉打开「音乐播放器」。',
    'The playlist snapshot has no tracks. Open the Music player in the site header.',
    '取得済みのプレイリストに曲はありません。音楽プレーヤーはページ上部にあります。');
  return localized(`歌单快照收录 ${trackCount} 首；从页眉打开「音乐播放器」可查看。`,
    `The playlist snapshot lists ${trackCount} ${trackCount === 1 ? 'track' : 'tracks'}. Open the Music player in the site header.`,
    `取得済みのプレイリストには ${trackCount} 曲あります。ページ上部の音楽プレーヤーで確認できます。`);
}

// Display names mirror assets/hardware-check.js. Even validated upstream labels
// are free text; only known local display names and numeric thresholds leave here.
const HARDWARE_TIERS = {
  '1080p-low': ['1080p · 低画质', '1080p · Low', '1080p · 低設定', /1080p.{0,6}(?:低|low)/u],
  'series-s': ['Xbox Series S 水平', 'Xbox Series S class', 'Xbox Series S 相当', /series[ -]+s\b/u],
  '1080p-high': ['1080p · 高画质', '1080p · High', '1080p · 高設定', /1080p.{0,6}(?:高|high)/u],
  'xbox-parity': ['Xbox Series X 水平', 'Xbox Series X class', 'Xbox Series X 相当', /series[ -]+x\b|xbox[ -]+parity/u],
  '1440p-high': ['1440p · 高画质', '1440p · High', '1440p · 高設定', /1440p/u],
  '4k-ultra': ['4K · 极高画质', '4K · Ultra', '4K · 最高設定', /(?:^|[^0-9])4k/u],
};

function hardwareFacts(hardware, question, observed, localized) {
  const fact = (id, text, asOf = observed) => ({ id, text, source: HARDWARE_PATH, asOf });
  const summary = (text, asOf) => fact('hardware.targets', text, asOf);
  let snapshot;
  // Reuse the API's snapshot schema; never turn browser selections into facts.
  try { snapshot = validateHardwareSnapshot(hardware); } catch { /* No verified snapshot. */ }
  if (!snapshot || snapshot.syncedAt > observed || (hardware.stale !== undefined && typeof hardware.stale !== 'boolean')) {
    return [summary(localized('暂时无法确认档位；目标配置表在「配置预估」页。',
      'Target tiers are unconfirmed. See the target table on the PC Check page.',
      '設定の段階数は未確認です。「動作目安」ページの「目標別の基準値」をご確認ください。'))];
  }
  if (hardware.stale === true || Date.parse(observed) - Date.parse(snapshot.syncedAt) >= HARDWARE_REFRESH_MS) {
    return [summary(localized('硬件快照已过期，无法确认当前档位。可在「配置预估」查看上次同步的表。',
      'The hardware snapshot is stale. See the last synced target table on the PC Check page.',
      '構成データが古いため、現在の設定は未確認です。「動作目安」で前回の表を確認できます。'), snapshot.syncedAt)];
  }
  const count = snapshot.targets.length;
  const result = [summary(localized(`「配置预估」的目标配置表有 ${count} 个参考档位，储存参考线统一为 1.0 分。`,
    `The PC Check target table lists ${count} ${count === 1 ? 'tier' : 'tiers'}. All use a 1.0 storage threshold.`,
    `「動作目安」の基準表には ${count} 段階あります。ストレージは全設定で 1.0 が基準です。`), snapshot.syncedAt)];
  const text = questionText(question, 800);
  const targets = snapshot.targets.filter(row => Object.hasOwn(HARDWARE_TIERS, row.id));
  // Move any explicitly named tiers to the front without dropping other public facts.
  const matches = row => HARDWARE_TIERS[row.id][3].test(text);
  const ordered = [...targets.filter(matches), ...targets.filter(row => !matches(row))];
  for (const { id, gpuScore, cpuScore, ramGb, vramGb } of ordered.slice(0, 4)) {
    const [zh, en, ja] = HARDWARE_TIERS[id];
    result.push(fact(`hardware.target.${id}`, localized(
      `${zh}参考线：GPU ${gpuScore} 分，CPU ${cpuScore} 分，内存 ${ramGb} GB，显存 ${vramGb} GB。不是帧率实测。`,
      `${en} thresholds: GPU score ${gpuScore}, CPU score ${cpuScore}, RAM ${ramGb} GB, VRAM ${vramGb} GB. Not an FPS measurement.`,
      `${ja}の目安：GPU スコア ${gpuScore}、CPU スコア ${cpuScore}、メモリ ${ramGb} GB、VRAM ${vramGb} GB。実測 FPS ではありません。`), snapshot.syncedAt));
  }
  return result;
}

// Inputs are public, already-read aggregates: content.countdown, hardware-check
// snapshot, traffic readSnapshot/describe, and music { trackCount, fetchedAt }.
function buildPublicMetricsFacts(topic, { countdown, hardware, traffic, music, question, locale, observed = Date.now(), contentAt } = {}) {
  if (typeof observed === 'number' || observed instanceof Date) {
    const date = new Date(observed);
    observed = Number.isFinite(+date) ? date.toISOString() : undefined;
  }
  observed = timestamp(observed);
  if (!observed) return [];
  locale = resolveDanmakuLocale(locale, question);
  const localized = (...text) => copy(locale, ...text);
  const publishedAt = value => {
    const iso = timestamp(value);
    return iso && iso <= observed ? iso : undefined;
  };
  const fact = (id, text, source, asOf = observed) => [{ id, text, source, asOf }];
  switch (topic) {
    case 'countdown': {
      const asksRemaining = ASKS_REMAINING.test(questionText(question, 800));
      return fact('countdown.summary', countdownCopy(countdown, observed, asksRemaining, localized), '/api/content',
        asksRemaining ? observed : publishedAt(contentAt));
    }
    case 'traffic':
      return fact('traffic.summary', trafficCopy(traffic, localized), '/api/traffic');
    case 'music': {
      const fetchedAt = publishedAt(music?.fetchedAt);
      const trackCount = music?.trackCount;
      // The public playlist caps its list at 1,000 tracks. An observed empty
      // snapshot is different from an unavailable or malformed projection.
      const valid = fetchedAt && nonnegativeInt(trackCount) && trackCount <= 1000;
      return fact('music.summary', musicCopy(valid ? trackCount : undefined, localized), '/api/music/playlist', valid ? fetchedAt : observed);
    }
    case 'config-check':
      return hardwareFacts(hardware, question, observed, localized);
    default:
      return [];
  }
}

module.exports = { publicMetricsTopics, planPublicMetricsReply, buildPublicMetricsFacts };
