'use strict';

const { createHash } = require('node:crypto');
const { localizePublicContent, localizeDashboard } = require('./_content-locale');
const { HARDWARE_REFRESH_MS } = require('./_hardware-check');
const links = require('../assets/danmaku-answer-links');
const { matchesDownloadCatalogTopic, planDownloadCatalogReply, buildDownloadCatalogFacts, answerDownloadCatalogReply } = require('./_danmaku-download-facts');
const { planPublicPageGuide, buildPublicPageGuide } = require('./_danmaku-page-guide');
const { publicMetricsTopics, planPublicMetricsReply, buildPublicMetricsFacts } = require('./_danmaku-public-metrics');
const { readPublicSiteGuide, planSiteComponent, buildSiteComponentFact, siteComponentPage } = require('./_site-guide-public');
const { maintenanceRequest, maintenanceFacts } = require('./_site-maintenance-public');
const { pageForFact, resolveDanmakuLocale, resolveDanmakuPage } = links;

const MAX_FACTS = 12;
const MAX_LOCAL_ANSWER = 112;
const MAX_LOCAL_QUESTION_UNITS = 240;
const NON_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;
const QQ_TTL_MS = 20 * 60_000; // Same expiry as /api/content and the homepage.
const CONTENT = '/api/content';
const DASHBOARD = '/api/dashboard';
const NOTICES = '/api/site-notices';
const SPONSORS = '/api/sponsors';
const HARDWARE = '/api/hardware-check';
const locales = { 'zh-CN': 0, 'zh-Hant': 0, en: 1, ja: 2 };
let toTraditional;
const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const traditional = text => (toTraditional ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' }))(text);
const traditionalPatterns = new Map();
function matches(pattern, text) {
  if (pattern.test(text)) return true;
  if (!HAN.test(text)) return false;
  if (!traditionalPatterns.has(pattern)) traditionalPatterns.set(pattern, new RegExp(traditional(pattern.source), pattern.flags));
  return traditionalPatterns.get(pattern).test(text);
}
function localized(locale, [zh, en, ja]) {
  return locale === 'zh-Hant' ? traditional(zh) : [zh, en, ja][locales[locale]];
}

const TOPICS = [
  ['config-check', /配置|显卡|显存|内存|处理器|能跑|带得动|\b(?:hardware|specs?|gpu|cpu|ram|vram|can i run|can my pc run)\b|\b(?:16|20|30|40|50)\d{2}(?:\s*(?:ti|super))?\b(?=.{0,16}(?:能玩|能跑|can run|動き))|\b(?:rtx|gtx|rx)\s*\d{3,4}\b|動作環境|動くの|動きます|スペック|グラボ|メモリ/],
  ['groups', /qq群|(?:[一二两三四五六七八九十\d]+群)|加群|进群|群聊|群号|群满|交流群|几个群|多少群|\b(?:qq|groups?)\b|グループ/],
  ['register', /注册|开户|创建(?:帐|账)户|\b(?:register|sign up|registration|create an account)\b|アカウント(?:登録|作成)|新規登録/],
  ['login', /登录|登入|账号|帐号|账户|帐户|\b(?:log ?in|sign in|account)\b|ログイン/],
  ['downloads', /下载|磁力|\btorrent\b|\bdownloads?\b|ダウンロード|入手先/],
  ['credits', /鸣谢|致谢|赞助|捐助|\b(?:credits|sponsors?|donations?|thanks page)\b|協賛|支援者|謝辞|寄付/],
  ['obs', /\bobs\b|浏览器源|ブラウザソース/],
  ['rss', /\brss\b|订阅|購読|\bnews feed\b/],
  ['feedback', /反馈|提意见|报错|\b(?:feedback|report a bug)\b|フィードバック|不具合報告/],
  ['mirror', /备用站|备站|镜像站|主站.{0,8}(?:挂|断|下线|打不开)|\b(?:mirror|failover|backup site|main site is down)\b|ミラー|予備サイト/],
  ['announcements', /\bcyberleek\b|公告|通知|\b(?:announcements?|site notices?|checksums?|sha[- ]?256)\b|哈希|校验|告知|お知らせ|アナウンス|ハッシュ/],
  ['news', /新闻|时间线|新动态|最新(?:动态|消息|资讯|情報)|\b(?:news|timeline)\b|ニュース|タイムライン|新着/],
  ['repo.cgbj', /\bcgbj\b/],
  ['repos', /仓库|工程档案|私有构建|\b(?:repos?|repositories|repository|archive|forks?|stars?|push(?:ed)?|commits?|github)\b|リポジトリ|開発記録|アーカイブ/],
  ['roadmap', /进度|进展|移植|评分|得分|榜首|分数|榜单|里程碑|(?:帧|能玩|发售|发布时间)|\b(?:progress|roadmap|fps|frame rate|playable|score|milestones?|release date|when can (?:i|we) play)\b|進捗|移植|フレーム|遊べ|プレイ可能|発売日/],
  ['about', /官网|官方|关于本站|什么网站|\b(?:official|about (?:this|the) site|rockstar)\b|^about[?!.]*$|公式|サイト情報|何のサイト/],
  ['home', /首页|主页|\b(?:home ?page|home)\b|ホーム/],
];
const NAVIGATION = /在哪|哪里|哪儿|哪看|去哪|怎么(?:去|打开|进|看|注册|登录|加群|下载|订阅|找)|如何(?:去|打开|注册|登录|加群|下载|订阅)|跳转|转到|前往|带我|打开|入口|备(?:用)?站|主站.{0,8}(?:挂|断|下线|打不开)|帮我测|^(?:请)?(?:看|去|找)|\b(?:where|open|take me|go to|show me|join|subscribe)\b|\bhow (?:to|do i|can i) (?:register|log ?in|sign in|sign up|create an account|set up|connect)\b|どこ|開いて|開く|入口|飛んで|方法|ミラー/;
const BARE_PAGE = /^(?:首页|主页|新闻|时间线|移植进度|进度|榜单|仓库|工程档案|配置(?:预估|检测)|关于本站|注册|登录|qq群|交流群|鸣谢|下载(?:区)?|站公告|反馈|备(?:用)?站|home|news|timeline|progress|archive|hardware check|about|sign in|login|register|qq groups|credits|downloads?|obs(?: setup)?|rss(?: feed)?|feedback|mirror(?: site)?|ホーム|ニュース|移植進捗|開発記録|動作目安|サイト情報|ログイン|新規登録|qq グループ|謝辞|ダウンロード|サイト告知|obs 設定|rss 購読|フィードバック|ミラーサイト)[?？!！。]*$/;
const ASKS_PERFORMANCE = /帧|\bfps\b|frame rate|フレーム/;
const ASKS_GITHUB = /分叉|星标|推送|提交|更新频率|\b(?:forks?|stars?|push(?:ed)?|commits?|github)\b|フォーク|スター|プッシュ|コミット/;
const LINKS_IN_QUESTION = /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i;
const EXPLICIT_REFERENCE = /^(?:那(?:它|他|这个|这项|这仓库|个)|这(?:个|项|仓库)(?:呢|的)|它(?:呢|的)|(?:and |what about |how about )?(?:it|that (?:one|repo|build))(?:\b|['’])|それ|その(?:プロジェクト|リポジトリ))/;

const query = value => typeof value === 'string' ? value.slice(0, 800).normalize('NFKC').toLowerCase().trim() : '';
function topicsFor(text) {
  const catalog = matchesDownloadCatalogTopic(text);
  return [...new Set([...(catalog ? ['download-catalog'] : []), ...publicMetricsTopics(text),
    ...TOPICS.filter(([key, pattern]) => !(catalog && key === 'downloads') && matches(pattern, text)).map(([key]) => key)])];
}

function suggestDanmakuPage(question, locale) {
  locale = resolveDanmakuLocale(locale, question);
  const text = query(question);
  const plan = planDanmakuSiteReply(question, locale);
  if (plan) return resolveDanmakuPage(plan.page, locale) ? plan.page : undefined;
  if (LINKS_IN_QUESTION.test(text) || (!matches(NAVIGATION, text) && !matches(BARE_PAGE, text))) return undefined;
  const topics = topicsFor(text);
  // Prefer a more specific destination over the associated generic topic.
  const remaining = topics.filter(key => !(key === 'login' && topics.includes('register')) &&
    !(key === 'news' && topics.includes('rss')) && !(key === 'repos' && topics.includes('repo.cgbj')) &&
    !(key === 'roadmap' && topics.some(topic => ['repo.cgbj', 'repos', 'config-check', 'obs'].includes(topic))));
  if (remaining.length !== 1) return undefined;
  const [key] = remaining;
  return resolveDanmakuPage(key, locale) ? key : undefined;
}

// Keep this allowlist narrower than the model-facing topic classifier. Each
// pattern consumes the entire request, not just the destination or the keyword.
const LOCAL_REPLY_INTENTS = [
  ['navigation', 'downloads', [
    /^(?:请问 ?)?(?:(?:本站|网站|首页)(?:的)? ?)?下载(?:分?区|页面|入口)(?:在(?:哪[里裡儿]?|什么地方)(?:看)?|怎么(?:进|找|打开))(?:啊|呀|呢)?$/,
    /^(?:请问 ?)?(?:我)?(?:在?哪[里裡儿]?(?:能|可以)?|怎么|如何)(?:找到?|进入|打开)(?:(?:本站|首页)的?)?下载(?:分?区|页面|入口)$/,
    /^(?:where (?:is|are|can i find|do i find) |(?:please )?open )(?:the )?(?:downloads|downloads? (?:section|page|center))(?: on (?:this site|the homepage))?$/,
    /^(?:(?:このサイトの|トップページの)?ダウンロード(?:一覧|欄|ページ|セクション)?(?:は|の入口は)?どこ(?:ですか|にありますか)?|ダウンロード(?:一覧|欄|ページ)を開いて(?:ください)?)$/,
  ]],
  ['navigation', 'register', [
    /^(?:请问 ?)?(?:我|要)?(?:怎么|怎样|如何|在哪[里裡儿]?)(?:在(?:本站|网站))?(?:注册(?:(?:本站|网站)(?:的)?)?(?:[账帐][号户])?|(?:创建|开通)(?:本站的?)?[账帐][号户])(?:啊|呀|呢)?$/,
    /^(?:请问 ?)?(?:注册(?:[账帐][号户])?|创建[账帐][号户])(?:的)?(?:入口|页面)(?:在)?哪[里裡儿]?$/,
    /^(?:how (?:do i |can i |to )|where (?:do|can) i )(?:register(?: for an account)?|sign up|create an account)(?: (?:on|for) this site)?$/,
    /^where (?:is|can i find) (?:the )?(?:registration|sign[ -]up) (?:page|form)(?: on this site)?$/,
    /^(?:(?:このサイトの)?(?:アカウントの?登録|アカウントの?作成|新規登録)(?:(?:は)?(?:どこ(?:ですか|でできますか)?|どうすれば(?:いい|よい)ですか)|の?方法(?:は|を教えて(?:ください)?)?)|(?:このサイトで)?アカウントを作成するには)$/,
  ]],
  ['navigation', 'login', [
    /^(?:请问 ?)?(?:我|要)?(?:怎么|怎样|如何|在哪[里裡儿]?)(?:登录|登入)(?:(?:(?:本站|网站|我)(?:的)?)?[账帐][号户]|本站|网站)?(?:啊|呀|呢)?$/,
    /^(?:请问 ?)?(?:登录|登入|[账帐][号户])(?:的)?(?:入口|页面)(?:在)?哪[里裡儿]?$/,
    /^(?:how (?:do i |can i |to )|where (?:do|can) i )(?:log ?in|sign in)(?:(?: ?to| on) (?:this site|my account))?$/,
    /^where (?:is|can i find) (?:the )?(?:log[ -]?in|sign[ -]in|account) (?:page|form)(?: on this site)?$/,
    /^(?:(?:このサイトの)?ログイン(?:ページ)?(?:(?:は)?(?:どこ(?:ですか|でできますか)?|どうすれば(?:いい|よい)ですか)|の?方法(?:は|を教えて(?:ください)?)?)|(?:どうやって|どうすれば)ログインできますか)$/,
  ]],
  ['navigation', 'news', [
    /^(?:请问 ?)?(?:(?:本站|站内|首页)(?:的)? ?)?(?:新闻(?:时间线)?|时间线)(?:在哪[里裡儿]?(?:看)?|哪[里裡]看|怎么(?:看|打开))$/,
    /^(?:where (?:is|can i find) (?:the )?(?:news|news timeline|timeline)(?: on (?:this site|the homepage))?|(?:please )?open (?:the )?news timeline)$/,
    /^(?:このサイトの)?(?:ニュース(?:欄|タイムライン)?|タイムライン)はどこ(?:ですか|で見られますか)?$/,
  ]],
  ['latest-news', 'news', [
    /^(?:请问 ?)?(?:(?:告诉我|给我看看|想看|看看|看一下) ?)?(?:(?:本站|站内|全站|网站|首页)(?:的)? ?)?(?:有(?:没有|什么|哪些))?最新(?:的)?(?:一条)?(?:新闻|消息|动态|资讯)(?:(?:有|是)?(?:什么|哪些)|吗|呢|呀)?$/,
    /^(?:(?:what(?:['’]s| is)|show me|tell me|any) )?(?:the )?(?:latest (?:site )?news|latest (?:site|sitewide|site-wide) updates?)(?: (?:on|from) (?:this|the) (?:site|website))?$/,
    /^what(?:['’]s| is) (?:new|the latest update) (?:on|from) this (?:site|website)$/,
    /^(?:(?:このサイト|サイト全体|サイト)の)?(?:最新の?ニュース|最新情報|新着ニュース)(?:を教えて(?:ください)?|は何ですか|はありますか)?$/,
  ]],
  ['roadmap-stagnation', 'roadmap', [
    /^(?:(?:请问|我想问|想问)[,， ]*)?(?:为什么|为何|怎么(?:会|现在|目前|还)?|为啥|咋(?:现在|还)?)(?:(?:本站|网站)(?:的)?)?(?:(?:GTA ?VI ?)?(?:PC ?)?移植(?:的)?)?(?:进度|进展)(?:目前|现在|当前|最近)?(?:还是|仍然|仍旧|一直|还在|还)?(?:停滞|停住|卡住|没有变化|没有进展|没有更新|没变化|没进展|没更新|不动)(?:了)?(?:吗|呢|啊|呀)?$/u,
    /^(?:why (?:is|does|has) (?:the )?(?:(?:gta ?vi )?(?:pc )?port(?:ing )?)?progress (?:still )?(?:stalled|stuck|unchanged|not (?:moving|progressing|updating|changing))|why (?:hasn't|has not) (?:the )?(?:(?:gta ?vi )?(?:pc )?port(?:ing )?)?progress (?:moved|advanced|changed|updated)(?: lately| recently)?|why (?:is|does) (?:the )?(?:port )?progress (?:not )?(?:moving|progressing|updating))$/u,
    /^(?:(?:なぜ|どうして)(?:今|最近)?)(?:(?:このサイトの)?(?:GTA ?VI ?の)?PC移植(?:の)?|移植(?:の)?)?進捗(?:は|が)?(?:(?:今も|まだ|ずっと|現在も))?(?:停滞(?:したまま|して(?:いる|います|いますか))?|止まったまま|止まって(?:いる|います)|進んでいない)(?:の(?:は|ですか))?(?:なぜ|ですか|でしょうか)?$/u,
  ]],
];

function planDanmakuSiteReply(question, locale) {
  // Reject, rather than truncate, a long question whose suffix could change the intent.
  if (typeof question !== 'string' || question.length > MAX_LOCAL_QUESTION_UNITS || question.search(NON_TEXT) !== -1) return undefined;
  const text = query(question).replace(/裏/g, '裡').replace(/ +/g, ' ').replace(/ *[?!.。]+$/u, '');
  for (const [kind, page, patterns] of LOCAL_REPLY_INTENTS) {
    // Downloads is an internal intent key even in English; only the answer exposes navigation.
    if ((page === 'downloads' || resolveDanmakuPage(page, locale)) && patterns.some(pattern => matches(pattern, text))) {
      return { kind, page };
    }
  }
  if (planDownloadCatalogReply(question, locale)) return { kind: 'download-catalog', page: 'download-catalog' };
  const maintenance = maintenanceRequest(question);
  if (maintenance) return { kind: 'maintenance', page: 'maintenance', topic: maintenance };
  const component = planSiteComponent(question);
  if (component) return { kind: 'component', page: siteComponentPage(component), component };
  const metric = planPublicMetricsReply(question, locale);
  if (metric && Object.hasOwn(METRIC_SUMMARIES, metric)) return { kind: 'metric', page: metric };
  const guide = planPublicPageGuide(question, locale);
  return guide ? { kind: 'guide', page: guide } : undefined;
}

// Whole-question forms only. Recognition can select conversational context;
// only the location forms may turn into a deterministic navigation skill.
const ZH_DEICTIC = '(?:(?:那(?:么)?|所以)[,、]? ?)?(?:[那这](?:个|条|项|些)|它(?:们)?|刚才(?:那个)?|同一个)';
const ZH_CONTROL = '(?:按钮|页面|入口|分区|板块|功能|链接)';
const ZH_WHERE = '(?:在?哪(?:[里裡儿])?|哪(?:[里裡儿])?看|在什么位置|从哪(?:[里裡儿])?(?:点|进|打开)|怎么(?:打开|进入|找到|查看))';
const EN_DEICTIC = '(?:it|(?:that|this|the same)(?: one)?)';
const EN_CONTROL = '(?:(?:that|this|the same) (?:button|page|section|link|entry))';
const JA_PREFIX = '(?:(?:で|じゃあ|では|それで)[、 ]*)?';
const JA_CONTROL = '(?:あの|その|この|さっきの|同じ)(?:ボタン|ページ|入口|欄|リンク)';
const JA_WHERE = '(?:は)?どこ(?:ですか|に(?:ある|ありますか)|で見られますか)?';
const NAVIGATION_FOLLOWUPS = [
  new RegExp(`^${ZH_DEICTIC} ?${ZH_CONTROL}? ?${ZH_WHERE}(?:呢|啊)?$`, 'u'),
  new RegExp(`^(?:(?:and|so|then)[, ]+)?(?:where(?: is| are|'s| (?:can|do) i find) (?:${EN_DEICTIC}|${EN_CONTROL})(?: again)?|(?:please )?take me to ${EN_CONTROL})$`, 'u'),
  new RegExp(`^${JA_PREFIX}(?:${JA_CONTROL}(?:は|${JA_WHERE})|(?:それ|あれ)${JA_WHERE})$`, 'u'),
];
const REFERENCE_FOLLOWUPS = [
  new RegExp(`^${ZH_DEICTIC} ?(?:${ZH_CONTROL}|公告|新闻|消息|仓库|项目|构建)?(?:呢|怎么样|是什么|怎么了)?$`, 'u'),
  new RegExp(`^${ZH_DEICTIC} ?(?:仓库|项目|构建)?(?:的)?(?:最新|最近|当前)?(?:消息|新闻|动态|提交|星标|分叉|评分|进度|帧数|fps)(?:呢|是什么|有?多少)?$`, 'u'),
  /^(?:(?:and|so|then)[, ]+)?(?:(?:what|how) about |what is )?(?:it|(?:that|this|the same)(?: (?:one|button|page|section|notice|announcement|repo|repository|project|build))?)$/u,
  /^(?:(?:and|so|then) )?(?:its|(?:that|this)(?: (?:one|repo|repository|project|build))?'s) (?:latest |recent |current )?(?:news|updates|commits|stars|forks|score|progress|fps)$/u,
  /^(?:(?:what|how) about (?:it|that one), how many (?:stars|forks|commits)|(?:and )?how many (?:stars|forks|commits)(?: (?:for|on) (?:it|that one|that repo)| does (?:it|that (?:one|repo)) have))$/u,
  new RegExp(`^${JA_PREFIX}(?:(?:それ|あれ)|(?:その|あの|この)(?:ボタン|ページ|お知らせ|リポジトリ|プロジェクト|ビルド))(?:は(?:何ですか|どう(?:ですか|なりましたか)?)?)?$`, 'u'),
  new RegExp(`^${JA_PREFIX}(?:それの|あれの|その(?:リポジトリ|プロジェクト|ビルド)の)(?:最新の?|最近の|現在の)?(?:ニュース|コミット|スター|フォーク|評価|進捗|フレームレート|fps)(?:は(?:何ですか|どれくらいですか)?)?$`, 'u'),
];
const FOLLOWUP_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const MAX_FOLLOWUP_CITATIONS = 5; // Public AI replies carry at most five citations.
const NAVIGATION_PLANS = new Set(['component', 'guide', 'navigation']);
const PROJECT_TOPICS = new Set(['repos', 'repo.cgbj', 'news', 'roadmap']);
const SITE_QUALIFIER = /本站|站内|这个网站|\b(?:this|your) (?:site|website)\b|このサイト|当サイト/u;
const SITE_NOTICE_QUESTIONS = [
  /^(?:(?:首页的?|本站的?|网站的?)?(?:站公告|公告栏)|(?:本站|网站|首页)的?公告)(?:是什么|说了什么|写了什么|在哪里|在哪)?$/u,
  /^(?:what (?:does|do|is|are) |tell me about )?(?:the )?(?:site|homepage) (?:notices?|announcements?)(?: say| about)?$/u,
  /^(?:(?:この|当)?サイトの?)(?:お知らせ|告知|アナウンス)(?:の中国語)?(?:について|は(?:何(?:ですか|を言ってますか|を言っていますか|と書いてありますか)))?$/u,
];

function followupText(value) {
  if (typeof value !== 'string' || value.length > MAX_LOCAL_QUESTION_UNITS || value.search(NON_TEXT) !== -1 ||
      FOLLOWUP_IGNORABLE.test(value)) return '';
  const text = value.normalize('NFKC').toLowerCase().replace(/’/g, "'").replace(/裏/g, '裡');
  if (text.length > MAX_LOCAL_QUESTION_UNITS || text.search(NON_TEXT) !== -1 || LINKS_IN_QUESTION.test(text)) return '';
  return text.trim().replace(/ +/g, ' ').replace(/[?!.。]+$/u, '').trimEnd();
}

function followupKind(question) {
  const text = followupText(question);
  if (!text) return undefined;
  if (NAVIGATION_FOLLOWUPS.some(pattern => matches(pattern, text))) return 'navigation';
  if (REFERENCE_FOLLOWUPS.some(pattern => matches(pattern, text))) return 'reference';
}

function isDanmakuFollowup(question) {
  return followupKind(question) !== undefined;
}

function previousNavigationPage(previous, locale) {
  const { question, page, citations } = previous;
  if (Array.isArray(citations) && citations.length > MAX_FOLLOWUP_CITATIONS) return undefined;
  // Page metadata may outlive the source question. URLs are never candidates.
  const pages = new Set();
  if (resolveDanmakuPage(page, 'zh-CN')) pages.add(page);
  for (const citation of Array.isArray(citations) ? citations : []) {
    if (citation && Object.hasOwn(citation, 'page') && Object.keys(citation).length === 1 &&
        resolveDanmakuPage(citation.page, 'zh-CN')) pages.add(citation.page);
  }
  const text = followupText(question);
  if (text) {
    const priorPlan = planDanmakuSiteReply(question, locale);
    if (priorPlan && NAVIGATION_PLANS.has(priorPlan.kind)) pages.add(priorPlan.page);
    else if (SITE_NOTICE_QUESTIONS.some(pattern => matches(pattern, text))) pages.add('announcements');
  }
  return pages.size === 1 ? pages.values().next().value : undefined;
}

function resolveDanmakuFollowup(question, previous, locale) {
  if (!previous || followupKind(question) !== 'navigation') return undefined;
  locale = resolveDanmakuLocale(locale, question);
  const page = previousNavigationPage(previous, locale);
  const target = resolveDanmakuPage(page, locale);
  if (!target) return undefined;
  // Component route labels are actions. Use its public guide title when it
  // identifies one component, and always let today's planner validate it.
  const titles = page.startsWith('component.') ? readPublicSiteGuide(locale).components.filter(row => row.page === page) : [];
  if (titles.length > 1) return undefined;
  const title = titles[0]?.title ?? target.label;
  const standalone = localized(locale, [`${title}在哪？`, `Where can I find ${title}?`, `${title}はどこですか？`]);
  const plan = planDanmakuSiteReply(standalone, locale);
  return plan?.page === page && NAVIGATION_PLANS.has(plan.kind) ? standalone : undefined;
}

const rows = value => Array.isArray(value) ? value : [];
const count = value => Number.isSafeInteger(value) && value >= 0;
const score = value => Number.isFinite(value) && value >= 0 && value <= 100;
const shortId = key => createHash('sha256').update(key).digest('hex').slice(0, 12);
const day = date => date.slice(0, 10);

// Date-only editorial records have day precision; the wire format requires UTC.
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return undefined;
  const calendar = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed) && Number.isFinite(calendar) && day(new Date(calendar).toISOString()) === day(value)) {
    return new Date(parsed).toISOString();
  }
}

// Editorial text is still data. Drop suspect free-text fields, not just the link
// property: titles and summaries can themselves contain paths, invites or contacts.
const DISALLOWED_TEXT = /(?:[<>`\[\]\\@]|\/\/|(?:^|\s)\/(?=[a-z])|&(?:#\w+|[a-z]+);|\b0x[a-f0-9]{32,}\b|[a-z][a-z0-9+.-]*:\/\/|(?:https?|magnet|mailto|javascript|data):|\bwww\.|[\w.-]+\.[a-z]{2,}\b|[\w.-]+\s*\/\s*[\w.-]+|[\w.+-]+@|\b\d{5,}\b|(?:\d[ .()-]?){8,}\d|\b(?:invite|qr|contact)\s*[:：]|(?:群号|群號|邀请码|邀請碼|联系方式|聯絡方式)\s*[:：])/i;
function editorial(value, limit = 220) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(NON_TEXT, ' ').replace(/\s+/gu, ' ').trim();
  if (!text || DISALLOWED_TEXT.test(text.normalize('NFKC'))) return undefined;
  const characters = [...text];
  return characters.length > limit ? characters.slice(0, limit - 1).join('') + '…' : text;
}

const STAGES = {
  groundwork: ['基础工程', 'groundwork', '基盤技術'],
  loads: ['加载启动', 'loading', '読み込み'],
  boots: ['首帧画面', 'first frame', '最初のフレーム'],
  menu: ['进入菜单', 'menu reached', 'メニュー到達'],
  ingame: ['进入游戏', 'in-game', 'ゲーム内に到達'],
  prison: ['进入监狱序章', 'prison prologue', '刑務所の序章'],
  stable: ['完整可玩', 'fully playable', '全編プレイ可能'],
};
const milestone = (value, locale, modelVersion) => value === 'stable' && modelVersion >= 5
  ? localized(locale, ['画面与帧率达标', 'visual and frame-rate targets met', '画質とフレームレートの目標を達成'])
  : Object.hasOwn(STAGES, value) ? localized(locale, STAGES[value]) : undefined;
const PROJECT_STATUS = {
  progress: ['开发中', 'in development', '開発中'],
  early: ['早期或暂停', 'early or paused', '初期段階または休止中'],
  tool: ['辅助工具', 'supporting tool', '補助ツール'],
  reference: ['参考资料', 'reference material', '参考資料'],
};

const FAQ = {
  home: ['site.about', CONTENT, '本站是 GTA VI PC 移植的非官方社区观测站，与 Rockstar Games 无关。',
    'This is an unofficial tracker of community GTA VI PC port efforts, not affiliated with Rockstar Games.', 'ここは GTA VI の PC 移植を追う非公式のコミュニティサイトで、Rockstar Games とは無関係です。'],
  roadmap: ['roadmap.method', DASHBOARD, '移植分数是本站对社区证据的评估，不是 FPS、完工百分比或官方发售消息。',
    'Port scores are this tracker’s assessment of community evidence, not FPS, percent complete or an official release update.', '移植スコアはコミュニティの証拠に基づく当サイトの評価で、FPS・完成率・公式の発売情報ではありません。'],
  news: ['page.news', DASHBOARD, '在首页打开「新闻时间线」，查看已发布的社区动态和更正。',
    'Open the homepage news timeline for community updates and corrections.', 'トップページの「ニュースタイムライン」でコミュニティの動向と訂正を確認できます。'],
  repos: ['page.repos', DASHBOARD, '首页的工程档案展示本站收录的公开项目与私有构建的公开记录。',
    'The homepage archive lists public projects and the public records of private builds.', 'トップページの開発記録には公開プロジェクトと非公開ビルドの公開記録があります。'],
  'config-check': ['hardware.estimate', HARDWARE, '电脑配置预估对照显卡、处理器、内存和储存，对比目标档位；结果在浏览器计算，不保证帧数或能运行。',
    'PC Check compares GPU, CPU, RAM and storage with target tiers in your browser. It does not guarantee FPS or playability.', '動作目安はブラウザーで GPU・CPU・メモリー・ストレージを目標設定と比較します。FPS や動作を保証するものではありません。'],
  login: ['account.login', CONTENT, '在账户页输入用户名和密码，点击「登录并继续」。不要在弹幕里发密码。',
    'Enter your username and password on the account page, then select “登录并继续” (Sign in). Keep credentials private.',
    'アカウントページでユーザー名とパスワードを入力し、「登录并继续」（ログイン）を選びます。弾幕にパスワードを書かないでください。'],
  register: ['account.register', CONTENT, '在账户页选择「创建账户」，填写昵称、用户名和密码；邮箱可选。',
    'On the account page, choose “创建账户” (Create account). Add a nickname, username and password; email is optional.',
    'アカウントページで「创建账户」（アカウント作成）を選び、表示名、ユーザー名、パスワードを入力します。メールアドレスは任意です。'],
  groups: ['community.groups', CONTENT, '在首页展开 QQ 交流群，查看加入入口。本站不能代加群，人数会变化。',
    'Open QQ Groups on the homepage to see join options. The site cannot join for you, and occupancy can change.', 'トップページの QQ グループを開くと参加先を確認できます。代理参加はできず、人数は変動します。'],
  credits: ['community.credits', SPONSORS, '鸣谢页展示公开的赞助鸣谢；请到该页查阅，不能代申请或承诺收录。',
    'See the Credits page for public sponsor acknowledgments. The bot cannot apply for you or promise a listing.', '公開の支援者への謝辞は謝辞ページで確認できます。代理申請や掲載の確約はできません。'],
  obs: ['page.obs', CONTENT, '在 OBS 配置页选控件并生成浏览器源地址，再复制到 OBS 的浏览器源设置。',
    'Choose a widget in OBS Setup and copy its generated address into an OBS Browser Source.', 'OBS 設定でウィジェットを選び、生成したアドレスを OBS のブラウザーソースに貼り付けます。'],
  rss: ['page.rss', DASHBOARD, '本站提供新闻时间线的 RSS 订阅，可用订阅阅读器添加。',
    'The news timeline has an RSS feed that you can add to a feed reader.', 'ニュースには RSS フィードがあり、フィードリーダーに追加できます。'],
  feedback: ['page.feedback', CONTENT, '反馈建议页可提交问题或更正；请附上具体条目，不要填写密码等隐私。',
    'Use Feedback to report an issue or correction. Identify the entry, but omit passwords and other private details.', '問題や訂正はフィードバックへ。対象の項目を記載し、パスワードなどの個人情報は書かないでください。'],
  mirror: ['site.mirror', CONTENT, '主站不可用时可尝试备用站查看公开内容；账号、反馈等服务不保证离线可用。',
    'If the main site is unavailable, try the mirror for public content. Account and feedback services may not work offline.', 'メインサイトに接続できない場合はミラーで公開情報を確認できます。アカウントやフィードバックはオフラインでは動作しない場合があります。'],
  announcements: ['page.announcements', CONTENT, '首页站公告收录社区公告。校验值一致仅核对文件是否匹配，不能证明文件安全。',
    'The homepage lists community notices. A matching checksum verifies file integrity, not file safety.', 'コミュニティの告知はトップページにあります。チェックサムの一致はファイルの整合性を示すだけで、安全性は保証しません。'],
};
const METRIC_SUMMARIES = Object.freeze({
  countdown: 'countdown.summary', traffic: 'traffic.summary', music: 'music.summary', 'config-check': 'hardware.targets',
});
const DOWNLOADS_ID = 'downloads.availability';
const DOWNLOADS_EN = 'The English site hides its downloads section.';
const LOCAL_DOWNLOADS_COPY = ['「下载分区」在首页。具体条目和发布说明以页面为准。', DOWNLOADS_EN,
  'トップページの「ダウンロード一覧」をご覧ください。掲載内容はページでご確認ください。'];
// Also reject relative URLs, alternate schemes and internationalized domains.
const LOCAL_NEWS_LINK = /[\/\[\]@]|\b(?:file|blob|vbscript):|[\p{L}\p{N}-]+\.\p{L}[\p{L}\p{M}]+|\b(?:\d{1,3}[.。]){3}\d{1,3}\b/iu;
// An ideographic full stop is usually prose (e.g.「削除。PortWatch」). It may
// also delimit a domain, but only treat it as such before a recognized suffix.
const CJK_DOT_DOMAIN = /[\p{L}\p{N}-]。(?:(?:com|org|net|edu|gov|io|ai|dev|app|cn|jp|uk|top|me|xyz|info|co|tv|gg|link|shop|online|site|cloud|中国|中國|日本|みんな|рф|xn--[a-z0-9-]+))(?![\p{L}\p{M}\p{N}-])/iu;
const hasLocalNewsLink = text => LOCAL_NEWS_LINK.test(text) || CJK_DOT_DOMAIN.test(text);

function localNewsText(fact) {
  const value = fact?.text;
  if (typeof value !== 'string' || value.length > 800) return undefined;
  // Use the timeline's displayed calendar date, not the UTC date of asOf.
  const parts = /^((\d{4}-\d\d-\d\d)(?:（更正）| \(correction\)|（訂正）)?) (.+)$/u.exec(value);
  if (!parts || !timestamp(parts[2])) return undefined;
  const [, prefix, , rawTitle] = parts;
  const title = rawTitle.normalize('NFC');
  const folded = title.normalize('NFKC');
  // Validate before and after truncation: a partial last token can look like a domain.
  if (hasLocalNewsLink(folded)) return undefined;
  const text = editorial(title, MAX_LOCAL_ANSWER - [...prefix].length - 1);
  if (text && !hasLocalNewsLink(text.normalize('NFKC'))) return prefix + ' ' + text;
  return undefined;
}

function answerDanmakuSiteReply(plan, facts, locale) {
  locale = resolveDanmakuLocale(locale);
  if (!plan || !Array.isArray(facts)) return undefined;
  const { kind, page = kind === 'latest-news' ? 'news' : undefined } = plan;
  // Only accept local facts that resolve to the expected page and locale, never an href.
  const find = id => facts.find(fact => fact?.id === id && pageForFact(fact) === page &&
    (fact.source.endsWith('?lang=' + locale) || !fact.source.includes('?')) &&
    typeof fact.text === 'string' && Boolean(fact.text.trim()));
  const reply = (text, id) => ({ text, page: resolveDanmakuPage(page, locale) ? page : undefined, sourceIds: [id] });
  if (kind === 'download-catalog' && page === 'download-catalog') return answerDownloadCatalogReply(facts);
  if (kind === 'maintenance' || kind === 'component') {
    const id = kind === 'maintenance' ? 'maintenance-public.summary' : `component.${plan.component}`;
    const fact = find(id);
    return fact && [...fact.text].length <= MAX_LOCAL_ANSWER ? reply(fact.text, id) : undefined;
  }
  if (kind === 'metric' || kind === 'guide') {
    const id = kind === 'metric' && Object.hasOwn(METRIC_SUMMARIES, page) ? METRIC_SUMMARIES[page] : `guide.${page}`;
    const fact = find(id);
    return fact && [...fact.text].length <= MAX_LOCAL_ANSWER ? reply(fact.text, id) : undefined;
  }
  if (kind === 'latest-news' && page === 'news') {
    const text = localNewsText(find('news.latest'));
    if (text) return reply(text, 'news.latest');
  } else if (kind === 'roadmap-stagnation' && page === 'roadmap') {
    const fact = find('roadmap.stagnation');
    if (fact && [...fact.text].length <= MAX_LOCAL_ANSWER) return reply(fact.text, fact.id);
    const method = find('roadmap.method');
    if (method) return reply(localized(locale, [
      '本站评分衡量社区证据，不是完工率；本次公开资料未说明进度停滞原因。',
      'Port scores assess community evidence, not completion; these facts give no reason for stalled progress.',
      '移植評価はコミュニティの証拠に基づき、完成率ではありません。停滞の理由は資料にありません。',
    ]), method.id);
  } else if (kind !== 'navigation' || !['downloads', 'register', 'login', 'news'].includes(page)) return undefined;
  const id = page === 'downloads' ? DOWNLOADS_ID : FAQ[page][0];
  const fact = find(id);
  if (!fact) return undefined;
  if (page === 'downloads') return reply(localized(locale, LOCAL_DOWNLOADS_COPY), id);
  // Use the bundled navigation copy, not arbitrary text carried on a fact row.
  return reply(localized(locale, FAQ[page].slice(2)), id);
}

const DEFAULT_TOPICS = ['home', 'roadmap', 'news', 'config-check', 'downloads', 'login', 'groups', 'credits', 'obs', 'rss', 'feedback', 'mirror'];
const DASHBOARD_TOPICS = new Set(['roadmap', 'news', 'repos', 'repo.cgbj']);
const CONTENT_TOPICS = new Set(['roadmap', 'repos', 'repo.cgbj', 'downloads', 'groups', 'announcements', 'countdown']);

function aliasKey(value) {
  const text = query(value).replace(/[._/-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return HAN.test(text) && !KANA.test(text) ? traditional(text) : text;
}
const GENERIC_ALIASES = new Set(['gta', 'gta vi', 'gta 6', 'gta6', 'pc port', 'gta vi pc', 'gta6 pc', 'pc', 'rockstar']);
function projectMatch(text, aliases) {
  const queryWords = ` ${aliasKey(text).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/ +/g, ' ')} `;
  const latinWords = queryWords.replace(/[^a-z0-9 ]+/g, ' ').replace(/ +/g, ' ');
  return aliases.some(alias => {
    const word = aliasKey(alias);
    if (word.length < 2 || GENERIC_ALIASES.has(word)) return false;
    if (/^[a-z0-9 ]+$/.test(word)) {
      // Han/kana often adjoin Latin repository names without spaces.
      return latinWords.includes(` ${word} `);
    }
    return queryWords.includes(word);
  });
}

function groupIndex(text) {
  const match = /(?<!\d)(?:第\s*)?(\d+|[一二两兩三四五六七八九十])\s*(?:群|グループ)|\bgroup\s*#?\s*(\d+)\b/u.exec(text);
  if (!match) return undefined;
  const part = match[1] || match[2];
  return /^\d+$/.test(part) ? Number(part) : '一二三四五六七八九十'.indexOf(part === '两' || part === '兩' ? '二' : part) + 1;
}

/** Readers are read-only, zero-argument accessors for the public GET payloads in
 * their default locale, or null. A dashboard accessor must not record history.
 * If every selected reader is synchronous, getFacts returns an array directly;
 * if a reader returns a promise, await getFacts. Missing readers fail closed.
 * An optional reference is a server-selected public exchange. Only its
 * question can scope a non-navigation follow-up to fresh public facts.
 */
function createDanmakuSiteFacts({ readContent, readDashboard, readNotices, readSponsors, readHardware,
  readDownloads, readTraffic, readMusic, readMaintenance, now = Date.now } = {}) {
  return function getFacts({ question, context, locale, reference } = {}) {
    locale = resolveDanmakuLocale(locale, question);
    const text = query(question);
    const plan = planDanmakuSiteReply(question, locale);
    if (plan?.kind === 'component') {
      const fact = buildSiteComponentFact(plan.component, locale, new Date(now()).toISOString());
      return fact ? [fact] : [];
    }
    if (plan?.kind === 'maintenance') {
      return Promise.resolve().then(() => readMaintenance?.(locale)).catch(() => null)
        .then(data => maintenanceFacts(plan.topic, data, locale, new Date(now()).toISOString()));
    }
    if (plan?.kind === 'guide') {
      // Fixed page help does not need a snapshot or a model. No arbitrary URL is read.
      const observed = new Date(now()).toISOString();
      const fact = buildPublicPageGuide(plan.page, locale, observed);
      const result = fact ? [fact] : [];
      // Also keep the existing basic reference ID for model prompts and any legacy fixture.
      if (Object.hasOwn(FAQ, plan.page)) {
        const [id, source, ...text] = FAQ[plan.page];
        const path = source === CONTENT || source === DASHBOARD ? `${source}?lang=${locale}` : source;
        result.push({ id, source: path, text: localized(locale, text), asOf: observed });
      }
      return result;
    }
    const directReader = plan?.kind === 'metric' || plan?.kind === 'download-catalog';
    const found = directReader ? [plan.page] : topicsFor(text);
    if (plan && !found.includes(plan.page)) found.unshift(plan.page);
    const referential = reference != null && !plan && followupKind(question) === 'reference';
    const priorText = referential ? followupText(reference.question) : '';
    const priorPlan = priorText ? planDanmakuSiteReply(reference.question, locale) : undefined;
    const priorTopics = priorText && !priorPlan ? topicsFor(priorText) : [];
    if (!found.length && priorText) {
      if (priorPlan?.kind === 'component' && resolveDanmakuPage(priorPlan.page, locale)) {
        const fact = buildSiteComponentFact(priorPlan.component, locale, new Date(now()).toISOString());
        return fact ? [fact] : [];
      }
      if (priorPlan && resolveDanmakuPage(priorPlan.page, locale)) found.push(priorPlan.page);
      else if (SITE_NOTICE_QUESTIONS.some(pattern => matches(pattern, priorText))) found.push('announcements');
      else if (priorTopics.length === 1 && matches(SITE_QUALIFIER, priorText)) found.push(priorTopics[0]);
    }
    const requested = found.filter(topic => !(topic === 'login' && found.includes('register')) && !(topic === 'news' && found.includes('rss')));
    // Scope a project question only if the current snapshot uniquely matches
    // a project from the prior question. The prior answer and citations never
    // enter fact selection. Legacy callers still use their ambient context.
    const referenceProject = priorText && !priorPlan && priorTopics.every(topic => PROJECT_TOPICS.has(topic)) &&
      requested.every(topic => PROJECT_TOPICS.has(topic)) ? priorText : '';
    const ambientProject = reference == null && matches(EXPLICIT_REFERENCE, text) && Array.isArray(context) ? query(context.at(-1)?.text) : '';
    const contextText = referenceProject || ambientProject;
    const reads = [
      [readContent, requested.some(key => CONTENT_TOPICS.has(key)) || Boolean(ambientProject) || /\bcgbj\b/.test(referenceProject)],
      [readDashboard, requested.some(key => DASHBOARD_TOPICS.has(key)) || (!requested.length && Boolean(text)) || Boolean(contextText)],
      [readNotices, requested.includes('announcements') && !/\bcyberleek\b/.test(text)],
      [readSponsors, requested.includes('credits')],
      [readHardware, requested.includes('config-check')],
      [readDownloads, requested.includes('download-catalog')],
      [readTraffic, requested.includes('traffic')],
      [readMusic, requested.includes('music')],
    ].map(([read, needed]) => {
      if (!needed || typeof read !== 'function') return null;
      try {
        const value = read();
        return value && typeof value.then === 'function' ? Promise.resolve(value).catch(() => null) : value;
      } catch { return null; }
    });
    const build = snapshots => buildFacts({ snapshots, requested, text, contextText, locale, referential,
      globalLatest: plan?.kind === 'latest-news', roadmapStagnation: plan?.kind === 'roadmap-stagnation',
      metricQuestion: plan?.kind === 'metric' ? plan.page : '', observed: new Date(now()).toISOString() });
    return reads.some(value => value && typeof value.then === 'function') ? Promise.all(reads).then(build) : build(reads);
  };
}

function buildFacts({ snapshots: [snapshot, rawDashboard, notices, sponsors, hardware, files, traffic, music], requested, text,
  contextText, locale, referential, globalLatest, roadmapStagnation, metricQuestion, observed }) {
  const content = snapshot?.content && localizePublicContent(snapshot.content, locale);
  const dashboard = rawDashboard && localizeDashboard(rawDashboard, locale);
  const projects = rows(dashboard?.projects).filter(p => p && p.private !== true &&
    (!p.visibility || p.visibility === 'public') && typeof p.repo === 'string' && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(p.repo));
  const originalNames = new Map(rows(rawDashboard?.projects).map(p => [p?.repo, p?.title]));
  const aliases = p => [p.repo, p.repo.split('/')[1], p.title, originalNames.get(p.repo)];
  // Generic words in the site-wide news skill or a strict referential question
  // can coincide with repo aliases (e.g. "latest" or "news").
  const directProjects = globalLatest || referential ? [] : projects.filter(p => projectMatch(text, aliases(p)));
  const inherited = !directProjects.length && !requested.includes('repo.cgbj') && contextText
    ? projects.filter(p => projectMatch(contextText, aliases(p))) : [];
  const contextualCgbj = !directProjects.length && !requested.includes('repo.cgbj') && /\bcgbj\b/.test(contextText);
  const cgbjAsked = requested.includes('repo.cgbj') || (contextualCgbj && !inherited.length);
  const matchingProjects = directProjects.length ? directProjects : inherited.length === 1 && !contextualCgbj ? inherited : [];
  const topics = requested.length ? [...requested] : cgbjAsked ? ['repo.cgbj'] : matchingProjects.length ? ['repos'] : DEFAULT_TOPICS;
  if (requested.length && cgbjAsked && !topics.includes('repo.cgbj')) topics.push('repo.cgbj');
  if (cgbjAsked && !matchingProjects.length && topics.includes('repos')) topics.splice(topics.indexOf('repos'), 1);
  if (requested.length && matchingProjects.length && !topics.includes('repos')) {
    if (topics.includes('roadmap') && !topics.includes('news')) topics.unshift('repos');
    else topics.push('repos');
  }
  if (topics.includes('news') && cgbjAsked) {
    topics.splice(topics.indexOf('news'), 1);
    topics.unshift('news');
  }

  const result = new Map();
  const editableAt = timestamp(snapshot?.updatedAt);
  const contentAt = editableAt || observed;
  const dashboardAt = timestamp(dashboard?.updatedAt) || contentAt;
  const copy = (...translations) => localized(locale, translations);
  function add(id, value, source, asOf = observed) {
    if (!value || result.has(id) || result.size >= MAX_FACTS) return;
    const path = source === CONTENT || source === DASHBOARD ? `${source}?lang=${locale}` : source;
    result.set(id, { id, text: value, source: path, asOf });
  }
  const faq = key => {
    const [id, source, ...translations] = FAQ[key];
    add(id, copy(...translations), source);
  };
  const addFacts = list => {
    for (const { id, text, source, asOf } of list) add(id, text, source, asOf);
  };
  const addMetrics = topic => addFacts(buildPublicMetricsFacts(topic, { countdown: content?.countdown, hardware, traffic,
    music, question: text, locale, observed, contentAt }));
  const progress = dashboard?.progress;
  const ranked = rows(progress?.ranked);
  const rankFor = (...ids) => ranked.find(row => row && ids.includes(row.id));
  const isCgbj = p => typeof p?.title === 'string' && p.title.trim().toLowerCase() === 'cgbj';
  const legacyCgbj = isCgbj(rawDashboard?.communityBuild);
  const asksPerformance = matches(ASKS_PERFORMANCE, text);
  const asksGitHub = matches(ASKS_GITHUB, text);

  function addPerformance(id, label, portProgress, source, rank) {
    if (!asksPerformance) return;
    if (progress?.modelVersion >= 5) {
      const evidence = portProgress?.gta?.qualityV5?.evidence;
      const date = timestamp(evidence?.observedOn);
      const fps = rank?.benchmarkFps;
      if (!date || !['demonstrated', 'reproduced'].includes(evidence.level) || !Number.isFinite(fps) || fps < 0 || fps > 1000) return;
      const measured = Math.round(fps * 10) / 10;
      if (rank.benchmarkFpsMethod === 'normalized') {
        const upper = rank.benchmarkFpsUpper;
        if (!Number.isFinite(upper) || upper < fps || upper > 1000) return;
        const range = `${measured}–${Math.round(upper * 10) / 10}`;
        add(`${id}.performance`, copy(
          `${label} 在 ${day(date)} 的证据折算到评分机为 ${range} FPS（估算，非评分机实测）；仅限该构建和测试条件。`,
          `${label} evidence on ${day(date)} estimates ${range} FPS on the reference PC (not a direct measurement); limited to that build and test conditions.`,
          `${label} の ${day(date)} の証拠から基準 PC で ${range} FPS と推定（実測値ではありません）。そのビルドと試験条件に限ります。`,
        ), source, date);
        return;
      }
      if (rank.benchmarkFpsMethod != null && rank.benchmarkFpsMethod !== 'direct') return;
      add(`${id}.performance`, copy(
        `${label} 在 ${day(date)} 的评分机原生 1080p 记录为 ${measured} FPS；仅限该次测试。`,
        `${label} measured ${measured} FPS at native 1080p on the reference PC on ${day(date)}; this applies to that test only.`,
        `${label} は ${day(date)} の基準 PC テストでネイティブ 1080p、${measured} FPS でした。その試験の結果に限ります。`,
      ), source, date);
      return;
    }
    const { performance, evidence } = portProgress?.gta?.quality ?? {};
    const date = timestamp(evidence?.observedOn);
    if (!date || !['demonstrated', 'reproduced'].includes(evidence.level) ||
      !Number.isFinite(performance?.fps) || performance.fps < 0 || performance.fps > 240 ||
      !Number.isFinite(performance?.minutes) || performance.minutes < 1 || performance.minutes > 120) return;
    const { fps, minutes } = performance;
    add(`${id}.performance`, copy(
      `${label} 在 ${day(date)} 的记录为 ${fps} FPS（${minutes} 分钟）；仅限该次测试。`,
      `${label} evidence on ${day(date)}: ${fps} FPS over ${minutes} min in that test only.`,
      `${day(date)} の ${label} の記録は ${fps} FPS（${minutes} 分間）です。その試験の結果に限ります。`,
    ), source, date);
  }

  function addCgbj() {
    const build = rows(dashboard?.privateRepositories).find(p => p?.slug === 'cgbj' || p?.id === 'private-repo-cgbj') ||
      (legacyCgbj ? dashboard.communityBuild : null);
    const editorialBuild = rows(content?.roadmap?.privateRepositories).find(p => p?.id === 'cgbj') ||
      (isCgbj(snapshot?.content?.roadmap?.communityBuild) ? content.roadmap.communityBuild : null);
    if (!build && !editorialBuild) return;
    const rank = legacyCgbj ? rankFor('private-repo-cgbj', 'community-build') : rankFor('private-repo-cgbj');
    const grade = score(rank?.score) ? rank.score.toFixed(1) : null;
    const stage = grade !== null && milestone(rank?.reached, locale, progress?.modelVersion);
    const pp = (build || editorialBuild).portProgress;
    const asOf = timestamp(pp?.assessedAt) || (build ? dashboardAt : contentAt);
    addPerformance('repo.cgbj', 'CGBJ', pp, build ? DASHBOARD : CONTENT, rank);
    add('repo.cgbj', copy(
      `CGBJ 是站内档案收录的私有构建。${grade === null ? '本次没有已核实的评分。' : `本站评分 ${grade}/100${stage ? `，阶段：${stage}` : ''}。`}`,
      `CGBJ is a private build listed in the site's archive. ${grade === null ? 'No verified score is available in this snapshot.' : `Tracker score: ${grade}/100${stage ? `; stage: ${stage}` : ''}.`}`,
      `CGBJ は開発記録に掲載された非公開ビルドです。${grade === null ? '今回の記録に確認済みスコアはありません。' : `当サイトの評価は ${grade}/100${stage ? `、段階は「${stage}」` : ''}です。`}`,
    ), build ? DASHBOARD : CONTENT, asOf);
  }

  function addProject(p) {
    const slug = shortId(p.repo.toLowerCase());
    const label = editorial(p.title, 85) || editorial(p.repo.split('/')[1], 85);
    if (!label) return;
    const rank = rankFor(p.id || p.repo.replace('/', '__'));
    const grade = score(rank?.score) ? rank.score.toFixed(1) : null;
    const stage = grade !== null && milestone(rank?.reached, locale, progress?.modelVersion);
    const detail = editorial(p.progress, 160) || editorial(p.summary, 160);
    const status = Object.hasOwn(PROJECT_STATUS, p.status) ? localized(locale, PROJECT_STATUS[p.status]) : null;
    const asOf = timestamp(p.portProgress?.assessedAt) || dashboardAt;
    const addArchive = () => add(`archive.${slug}`, copy(
      `工程档案：${label}${status ? `（${status}）` : ''}。${grade === null ? '' : `本站评分 ${grade}/100${stage ? `，阶段：${stage}` : ''}。`}${detail || ''}`,
      `Archive: ${label}${status ? ` (${status})` : ''}. ${grade === null ? '' : `Tracker score ${grade}/100${stage ? `; stage: ${stage}` : ''}. `}${detail || ''}`.trim(),
      `開発記録：${label}${status ? `（${status}）` : ''}。${grade === null ? '' : `当サイトの評価 ${grade}/100${stage ? `、段階：${stage}` : ''}。`}${detail || ''}`,
    ), DASHBOARD, asOf);
    const { stars, forks, pushedAt } = p.github ?? {};
    const push = timestamp(pushedAt);
    addPerformance(`archive.${slug}`, label, p.portProgress, DASHBOARD, rank);
    if (!asksGitHub) addArchive();
    if ((!count(stars) && !count(forks) && !push) || (asksPerformance && !asksGitHub)) {
      if (asksGitHub) addArchive();
      return;
    }
    const cacheAt = timestamp(dashboard.generatedAt);
    const stale = dashboard.stale !== false || dashboard.rateLimited === true || !cacheAt;
    add(`repo.${slug}`, copy(
      `${label} 的 GitHub 缓存记录${stale ? '（可能已过期）' : ''}：星标 ${count(stars) ? stars : '未知'}，分叉 ${count(forks) ? forks : '未知'}，最后推送 ${push ? day(push) : '未知'}。`,
      `${label} GitHub cache${stale ? ' (may be stale)' : ''}: stars ${count(stars) ? stars : 'unknown'}, forks ${count(forks) ? forks : 'unknown'}, last push ${push ? day(push) : 'unknown'}.`,
      `${label} の GitHub キャッシュ${stale ? '（古い可能性あり）' : ''}：スター ${count(stars) ? stars : '不明'}、フォーク ${count(forks) ? forks : '不明'}、最終プッシュ ${push ? day(push) : '不明'}。`,
    ), DASHBOARD, cacheAt || (!count(stars) && !count(forks) ? push : observed));
    if (asksGitHub) addArchive();
  }

  const fns = {
    home: () => faq('home'),
    about: () => faq('home'),
    roadmap() {
      if (cgbjAsked || matchingProjects.length) {
        faq('roadmap');
        return;
      }
      const summary = editorial(content?.roadmap?.playability?.summary, 240);
      if (summary) add('roadmap.playability', copy(`本站可玩性记录：${summary}`, `Tracker playability note: ${summary}`, `当サイトの動作記録：${summary}`), CONTENT, contentAt);
      const leader = projects.find(p => (p.id || p.repo.replace('/', '__')) === progress?.leaderId);
      const privateLeader = progress?.leaderId === 'private-repo-cgbj' ||
        (progress?.leaderId === 'community-build' && legacyCgbj);
      const leaderName = leader ? editorial(leader.title, 85) : privateLeader ? 'CGBJ' : undefined;
      const furthest = milestone(progress?.furthestMilestone, locale, progress?.modelVersion);
      if (score(progress?.score) && (progress.rankedCount > 0 || ranked.length > 0)) {
        const grade = progress.score.toFixed(1);
        add('roadmap.score', copy(`本站领先评分 ${grade}/100${leaderName ? `，领先项目 ${leaderName}` : ''}${furthest ? `，最远阶段：${furthest}` : ''}。`,
          `Leading tracker score: ${grade}/100${leaderName ? ` (${leaderName})` : ''}${furthest ? `; furthest stage: ${furthest}` : ''}.`,
          `当サイトの最高評価：${grade}/100${leaderName ? `（${leaderName}）` : ''}${furthest ? `、最遠段階：${furthest}` : ''}。`), DASHBOARD, dashboardAt);
      }
      const completed = rows(content?.roadmap?.gameplayProgress?.milestones).filter(row => row?.status === 'completed').at(-1);
      const stage = editorial(completed?.label, 65);
      if (stage) add('roadmap.gameplay', copy(`本站核实的游戏内阶段：${stage}。`, `Verified in-game milestone in the tracker: ${stage}.`, `当サイトが確認したゲーム内の段階：${stage}。`), CONTENT, contentAt);
      if (roadmapStagnation && dashboard) {
        const snapshotAt = timestamp(dashboard.generatedAt) || dashboardAt;
        const snapshotDay = new Date(Date.parse(snapshotAt) + 8 * 60 * 60_000).toISOString().slice(0, 10);
        const scoreKnown = score(progress?.score) && (progress.rankedCount > 0 || ranked.length > 0);
        const grade = scoreKnown ? progress.score.toFixed(1) : '';
        const recordedStage = milestone(progress?.furthestMilestone, locale, progress?.modelVersion) || stage;
        const status = scoreKnown ? copy(
          `截至${snapshotDay}，本站最高评分 ${grade}/100${recordedStage ? `，最远阶段${recordedStage}` : ''}；这是证据评分，未记录停滞原因。`,
          `As of ${snapshotDay}: top score ${grade}/100${recordedStage ? `, furthest: ${recordedStage}` : ''}. Not completion; no stall cause is recorded.`,
          `${snapshotDay}時点：最高評価${grade}/100${recordedStage ? `、最遠段階は${recordedStage}` : ''}。完成率ではなく、停滞理由は未記録。`,
        ) : recordedStage ? copy(
          `截至${snapshotDay}，已核实阶段为${recordedStage}；当前快照未记录停滞原因。`,
          `As of ${snapshotDay}, verified stage: ${recordedStage}; the snapshot records no stall cause.`,
          `${snapshotDay}時点で確認済みの段階は${recordedStage}。停滞理由は記録されていません。`,
        ) : copy(
          `截至${snapshotDay}，公开快照没有可核实的总体评分或游戏内阶段，也未记录停滞原因。`,
          `As of ${snapshotDay}, no verified overall score or game stage is listed; no stall cause is recorded.`,
          `${snapshotDay}時点で確認できる総合評価・ゲーム内段階はなく、停滞理由も記録されていません。`,
        );
        add('roadmap.stagnation', status, DASHBOARD, snapshotAt);
      }
      faq('roadmap');
    },
    news() {
      const scoped = cgbjAsked || matchingProjects.length > 0;
      const editorialNews = rows(dashboard?.timeline).filter(n => (n?.kind === 'milestone' || (!n?.kind && typeof n?.id === 'string')) && timestamp(n.date))
        .sort((a, b) => timestamp(b.date).localeCompare(timestamp(a.date)));
      // Latest is the latest editorial entry, never an unreviewed commit or a
      // previous entry passed off as current when the newest title is not safe.
      const newest = editorialNews[0];
      const entries = scoped ? editorialNews.filter(n => (cgbjAsked && /\bcgbj\b/.test(query(n.title))) ||
        matchingProjects.some(p => (typeof n.repo === 'string' && n.repo.toLowerCase() === p.repo.toLowerCase()) ||
          projectMatch(n.title, [p.title, p.repo.split('/')[1]]))) : editorialNews;
      for (const [index, item] of entries.slice(0, 3).entries()) {
        const title = editorial(item.title, 250);
        if (!title) continue;
        const id = item === newest && !scoped ? 'news.latest' : `news.${shortId(String(item.id || `${item.date}:${index}`))}`;
        const date = timestamp(item.date);
        const correction = item.correction === true ? copy('（更正）', ' (correction)', '（訂正）') : '';
        add(id, `${item.date.slice(0, 10)}${correction} ${title}`, DASHBOARD, date);
      }
      faq('news');
    },
    repos() {
      for (const project of matchingProjects.slice(0, 4)) addProject(project);
      faq('repos');
    },
    'repo.cgbj'() { addCgbj(); faq('repos'); },
    'config-check'() {
      faq('config-check');
      if (metricQuestion === 'config-check' || publicMetricsTopics(text).includes('config-check')) addMetrics('config-check');
      const synced = timestamp(hardware?.syncedAt);
      if (!synced || synced > observed || !['gpus', 'cpus', 'targets', 'storage'].every(key => rows(hardware[key]).length)) return;
      const stale = hardware.stale === true || Date.parse(observed) - Date.parse(synced) >= HARDWARE_REFRESH_MS;
      add('hardware.snapshot', stale ? copy('硬件参考数据已陈旧，当前估算可能使用上次同步结果。',
        'The hardware reference data is stale; estimates may use the last successful sync.', 'ハードウェアの参照データは古く、前回の同期結果を使用する場合があります。') :
        copy('配置预估有已同步的硬件参考数据。', 'PC Check has a synced hardware reference snapshot.', '動作目安には同期済みの参照データがあります。'), HARDWARE, synced);
    },
    countdown: () => addMetrics('countdown'),
    traffic: () => addMetrics('traffic'),
    music: () => addMetrics('music'),
    'download-catalog': () => addFacts(buildDownloadCatalogFacts({ files, question: text, locale, observed })),
    downloads() {
      const items = content?.downloads?.items;
      let value;
      if (locale === 'en') value = DOWNLOADS_EN;
      else if (topics === DEFAULT_TOPICS) value = copy('首页下载区展示公开条目；请到页面核对具体资源和发布说明。', '',
        '公開資料はトップページのダウンロード欄に掲載されます。各項目と公開時の説明をご確認ください。');
      else if (!Array.isArray(items)) value = copy('本次无法确认下载条目；请查看首页下载区。', '', '今回の記録ではダウンロード項目を確認できません。トップページのダウンロード欄をご覧ください。');
      else if (items.length === 0) value = copy('本次快照的首页下载区没有条目。', '', '今回の記録ではダウンロード欄に項目がありません。');
      else value = copy('首页下载区有已发布条目；请在页面选择条目并核对发布说明。', '', 'ダウンロード欄に掲載項目があります。項目を選び、公開時の説明をご確認ください。');
      add(DOWNLOADS_ID, value, CONTENT, locale === 'en' ? observed : contentAt);
    },
    groups() {
      const ordinal = groupIndex(text);
      const groups = content?.community?.groups;
      if (Array.isArray(groups)) {
        if (ordinal === undefined) add('community.groups-count', copy(`本次快照列出 ${groups.length} 个 QQ 交流群。`,
          `The public snapshot lists ${groups.length} QQ groups.`, `今回の公開記録には QQ グループが ${groups.length} 件あります。`), CONTENT, contentAt);
        // Only an unambiguous ordinal derived from the display name leaves this
        // projection; never return a name, join link, QQ number, or avatar.
        const slots = ordinal !== undefined ? [ordinal] : [...new Set(groups.map(group => groupIndex(query(group?.name))).filter(Boolean))];
        for (const index of slots.slice(0, 4)) {
          const matches = groups.filter(group => groupIndex(query(group?.name)) === index);
          if (matches.length !== 1) continue;
          const group = matches[0];
          const headcount = group.occupancy?.memberCount;
          const seenAt = timestamp(group.occupancy?.observedAt);
          const age = Date.parse(observed) - Date.parse(seenAt);
          const fresh = count(headcount) && headcount <= 100000 && age >= -60_000 && age < QQ_TTL_MS;
          const known = fresh && count(group.capacity) && group.capacity > 0;
          const full = known && headcount >= group.capacity;
          const near = known && !full && headcount * 100 >= group.capacity * 98;
          const value = known ? copy(`第 ${index} 群：快照为 ${headcount}/${group.capacity} 人，${full ? '已满' : near ? '接近满员' : '未达容量'}。`,
            `Group ${index}: ${headcount} of ${group.capacity} places at last observation; ${full ? 'at capacity' : near ? 'near capacity' : 'below capacity'}.`,
            `第 ${index} グループ：観測時は ${headcount} 人（定員 ${group.capacity} 人）で、${full ? '定員に達しています' : near ? 'ほぼ満員です' : '定員未満です'}。`) :
            copy(`第 ${index} 群：没有足够的新鲜人数及容量数据，不能确认是否已满。`, `Group ${index}: no fresh count and capacity pair to confirm whether it is full.`,
              `第 ${index} グループ：新しい人数と定員の情報がそろわず、満員かは確認できません。`);
          add(`community.group-${index}`, value, CONTENT, known ? seenAt : observed);
        }
      }
      faq('groups');
    },
    credits() {
      faq('credits');
      if (Array.isArray(sponsors?.sponsors)) {
        const n = sponsors.sponsors.length;
        add('community.credits-count', copy(`鸣谢页的公开快照共有 ${n} 条赞助鸣谢。`, `The public Credits snapshot contains ${n} sponsor acknowledgment${n === 1 ? '' : 's'}.`,
          `公開の謝辞には支援者への謝辞が ${n} 件あります。`), SPONSORS, timestamp(sponsors.updatedAt) || observed);
      }
    },
    announcements() {
      if (notices && typeof notices.header === 'string') {
        const notice = editorial(notices.header, 215) || editorial(notices.popup?.title, 215);
        if (notice) add('maintenance.notice', notice, NOTICES, timestamp(notices.updatedAt) || observed);
      }
      const list = content?.announcements;
      const cyberleek = typeof list?.source === 'string' && /^https:\/\/(?:cyberleek-mirror|cyberleek)\.github\.io(?:\/|$)/i.test(list.source);
      const entries = rows(list?.items).filter(item => timestamp(item?.datetime)).sort((a, b) => timestamp(b.datetime).localeCompare(timestamp(a.datetime)));
      for (const [i, item] of entries.slice(0, 2).entries()) {
        const title = editorial(item.title, 240);
        if (!title || (/\bcyberleek\b/.test(text) && !cyberleek && !/\bcyberleek\b/i.test(title))) continue;
        add(cyberleek ? `cyberleek.${i + 1}` : `announcement.${shortId(`${item.datetime}:${i}`)}`,
          `${item.datetime.slice(0, 10)} ${cyberleek ? 'Cyberleek · ' : ''}${title}`, CONTENT, timestamp(item.datetime));
      }
      faq('announcements');
    },
  };
  for (const topic of topics) {
    if ((topics !== DEFAULT_TOPICS || topic === 'downloads') && Object.hasOwn(fns, topic)) fns[topic]();
    else if (Object.hasOwn(FAQ, topic)) faq(topic);
  }
  return [...result.values()];
}

module.exports = { ...links, createDanmakuSiteFacts, suggestDanmakuPage, planDanmakuSiteReply, answerDanmakuSiteReply, isDanmakuFollowup, resolveDanmakuFollowup };
