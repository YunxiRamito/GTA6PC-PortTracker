'use strict';
const links = require('../assets/danmaku-answer-links');
const { DANMAKU_PAGES, resolveDanmakuLocale, resolveDanmakuPage } = links;
const SOURCE = '/api/site-guide';
const NON_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const entries = [
  ['menu','component.menu', ['网站菜单','Site menu','サイトメニュー'], ['顶栏右侧点「菜单」，可展开章节、语言和站外入口。','Open Menu at the right of the site header for sections, languages and site links.','上部バー右側のメニューに、項目、言語、外部リンクがあります。'], /(?:网站|站点|导航)?菜单|\b(?:site |navigation )?menu\b|(?:サイト)?メニュー/iu],
  ['language','component.menu', ['语言切换','Language selector','言語切り替え'], ['打开顶栏右侧「菜单」；语言选择在抽屉底部。','Open Menu in the top bar. The language selector is at the bottom of the drawer.','上部バーのメニューを開くと、下部に言語切り替えがあります。'], /切换语言|语言切换|语言(?:选择|设置)|\blanguage (?:selector|switcher|settings)\b|言語切り替え|言語選択/iu],
  ['live-chat','component.live-chat', ['实时弹幕','Live danmaku','リアルタイム弾幕'], ['页面右下角点「弹」打开输入栏；普通弹幕可用访客身份发送。','Open the Danmaku control at the bottom right to show the composer.','画面右下の弾幕ボタンで入力欄を開けます。'], /实时弹幕|弹幕(?:输入|发送)?(?:框|栏|组件)|\b(?:live danmaku|danmaku composer|chat box)\b|リアルタイム弾幕|弾幕入力欄/iu],
  ['chat-history','component.chat-history', ['历史弹幕','Danmaku history','弾幕履歴'], ['打开右下角弹幕输入栏，再点时钟按钮查看历史弹幕。','Open the composer at bottom right, then select the clock button to view history.','右下の弾幕入力欄を開き、時計ボタンを押すと履歴が表示されます。'], /历史弹幕|弹幕历史|\b(?:danmaku|chat) history\b|弾幕履歴/iu],
  ['style','component.style', ['弹幕样式','Danmaku appearance','弾幕の表示設定'], ['打开右下角弹幕输入栏，再点「样式」调整公开发送样式。','Open the composer at bottom right, then select Style to change the appearance.','右下の弾幕入力欄を開き、「スタイル」で表示を調整できます。'], /弹幕(?:的)?(?:样式|颜色设置)|\bdanmaku (?:style|appearance)\b|弾幕(?:の)?(?:スタイル|表示設定)/iu],
  ['music','music', ['音乐播放器','Music player','音楽プレーヤー'], ['点顶栏的音符按钮可以打开音乐播放器；播放需自行点击。','Select the music note in the top bar to open the player. Playback is manual.','上部バーの音符ボタンでプレーヤーが開きます。再生は手動です。'], /音乐播放器|播放器|\bmusic player\b|音楽プレーヤー/iu],
  ['traffic','traffic', ['访问统计面板','Site traffic panel','アクセス統計パネル'], ['点页面右下角的在线数字，可展开访问统计和趋势。','Select the online count at the bottom right to open traffic stats and trends.','右下のオンライン人数を押すとアクセス統計と推移が開きます。'], /访问统计(?:面板)?|访问趋势|在线人数(?:面板|(?:在哪里看)|(?:在哪看))|\b(?:site )?traffic (?:panel|stats|chart)\b|アクセス統計(?:パネル)?/iu],
  ['groups','groups', ['QQ 交流群','QQ Groups','QQ グループ'], ['打开首页的「QQ 交流群」查看公开入口；是否能加入以群内状态为准。','Open QQ Groups on the homepage for the published join options.','トップページの QQ グループから公開されている参加先を確認できます。'], /(?:qq ?)?交流群|qq ?群|\bqq groups?\b|qq ?グループ/iu],
  ['scoring','component.scoring', ['评分方法','Scoring method','スコアの算出方法'], ['首页移植总进度区域可打开评分标准，查看证据、阶段和计分方式。','Use the scoring control in the homepage progress section to see the evidence and scoring rules.','トップページの移植進捗欄で、証拠と採点基準を確認できます。'], /评分(?:标准|方法|规则)(?:按钮|说明)?|\bscoring (?:method|criteria|rules)\b|採点基準|スコアの算出方法/iu],
  ['gameplay','roadmap', ['游戏内阶段','In-game milestones','ゲーム内の段階'], ['首页「可玩情况」下方列出游戏内阶段，点阶段可查看公开证据。','The homepage progress section lists in-game milestones and their available evidence.','トップページの移植進捗欄にゲーム内の段階と公開資料があります。'], /游戏内阶段|可玩情况(?:组件|面板)?|\bin.game milestones\b|ゲーム内の段階/iu],
  ['timeline','news', ['新闻时间线','News timeline','ニュースタイムライン'], ['首页的「新闻时间线」收录社区动态和更正；版块标题旁可订阅 RSS。','Find the News Timeline on the homepage. Its header also links to RSS.','トップページにニュースタイムラインがあり、見出しから RSS を購読できます。'], /新闻时间线|\bnews timeline\b|ニュースタイムライン/iu],
  ['archive','repos', ['工程档案','Project archive','開発記録'], ['首页「工程档案」可查看各工程的公开记录与评分依据。','The Project Archive on the homepage lists public project records and evidence.','トップページの開発記録で、各プロジェクトの公開記録を確認できます。'], /工程档案|\bproject archive\b|開発記録/iu],
  ['notices','announcements', ['站公告','Site notices','サイト告知'], ['首页的「站公告」集中显示已发布的站务与 Cyberleek 公告。','Find published site and Cyberleek notices in the homepage Site Notices section.','トップページのサイト告知欄に、公開された案内と Cyberleek のお知らせがあります。'], /站公告|公告栏|\bsite notices\b|サイト告知/iu],
  ['catalog','download-catalog', ['文件下载','File Downloads','ファイルダウンロード'], ['「文件下载」是独立目录，站点菜单中有入口；它不是首页的下载分区。','File Downloads is a separate directory linked from Menu, not the homepage downloads section.','ファイルダウンロードはメニューから開ける独立した一覧です。'], /文件下载(?:按钮|入口)|\bfile downloads (?:button|entry|link)\b|ファイルダウンロードの入口/iu],
  ['hardware-form','component.hardware-form', ['配置预估表单','PC Check form','動作目安フォーム'], ['在「配置预估」页选择显卡、处理器、内存等；本站只提供对照，不保证帧率。','Choose hardware on the PC Check page. The comparison does not guarantee frame rates.','動作目安ページで構成を選びます。比較結果はフレームレートを保証しません。'], /配置预估表单|配置(?:选择器|输入区)|\b(?:pc check|hardware) form\b|動作目安フォーム/iu],
  ['hardware-targets','component.hardware-targets', ['目标配置表','Hardware target table','目標別の基準値'], ['「配置预估」页下方有目标配置表，列出参考档位及分数线。','The target table is below the comparison area on the PC Check page.','動作目安ページの下部に目標別の基準値があります。'], /目标配置表|硬件参考表|\b(?:hardware )?target table\b|目標別の基準値/iu],
  ['hardware-results','component.hardware-results', ['对照结果','Comparison results','比較結果'], ['「配置预估」页的对照结果在输入区域之后；实际结果只在你当前浏览器计算。','Comparison Results follows the inputs on PC Check. Your result is computed in your browser.','動作目安では、入力欄の次に比較結果があります。結果はブラウザー内で計算されます。'], /配置(?:的)?对照结果|配置(?:预估)?结果(?:区域|面板)?|\b(?:pc check |hardware )?comparison results\b|比較結果/iu],
  ['evidence','component.evidence', ['证据说明','Evidence guide','根拠の説明'], ['「关于本站」页有证据说明，区分来源和可复核程度。','See Evidence on the About page for the source and verification criteria.','サイト情報の根拠欄に、情報源と検証基準の説明があります。'], /证据说明|证据等级说明|\bevidence guide\b|根拠の説明/iu],
  ['sources','component.sources', ['来源说明','Sources','情報源'], ['「关于本站」页下方有公开来源说明。','See the public sources section on the About page.','サイト情報ページの下部に公開情報源の説明があります。'], /来源说明|资料来源|\b(?:site )?sources (?:section|guide)\b|情報源(?:の説明)?/iu],
  ['feedback-form','component.feedback-form', ['反馈表单','Feedback form','フィードバックフォーム'], ['在「反馈建议」页填写内容后，自己点击「发送反馈」。请勿附上密码或联系方式。','Enter your note on Feedback, then use Send feedback. Omit passwords and contact details.','フィードバックに記入し、送信ボタンを押します。パスワードや連絡先は記入しないでください。'], /反馈表单|发送反馈按钮|\bfeedback form\b|フィードバックフォーム/iu],
  ['credits','credits', ['社区鸣谢','Community credits','コミュニティへの謝辞'], ['顶栏或页脚的「鸣谢」进入公开鸣谢页。','Use Credits in the top bar or footer to open public acknowledgments.','上部バーまたはフッターの「謝辞」から公開の謝辞を確認できます。'], /社区鸣谢|鸣谢入口|\b(?:community )?credits(?: link)?\b|コミュニティへの謝辞/iu],
  ['obs-progress','component.obs-progress',['OBS 移植进度','OBS porting progress','OBS 移植進捗'],['在「OBS 配置」页选择「移植进度」卡片，再按页面说明配置浏览器源。','On OBS Setup, select Porting Progress and follow the Browser source instructions.','OBS 設定で移植進捗を選び、ブラウザーソースの手順に沿って設定します。'], /\bobs\b.*(?:移植进度|port(?:ing)? progress|移植進捗)/iu],
  ['obs-timeline','component.obs-timeline',['OBS 新闻时间线','OBS news timeline','OBS ニュースタイムライン'],['在「OBS 配置」页选择「新闻时间线」卡片，再按页面说明配置浏览器源。','On OBS Setup, select News Timeline and follow the Browser source instructions.','OBS 設定でニュースタイムラインを選び、ブラウザーソースの手順に沿って設定します。'], /\bobs\b.*(?:新闻时间线|news timeline|ニュースタイムライン)/iu],
  ['obs-archive','component.obs-archive',['OBS 工程档案','OBS project archive','OBS 開発記録'],['在「OBS 配置」页选择「工程档案」卡片，再按页面说明配置浏览器源。','On OBS Setup, select Project Archive and follow the Browser source instructions.','OBS 設定で開発記録を選び、ブラウザーソースの手順に沿って設定します。'], /\bobs\b.*(?:工程档案|project archive|開発記録)/iu],
  ['obs-danmaku','component.obs-danmaku',['OBS 实时弹幕','OBS live danmaku','OBS リアルタイム弾幕'],['在「OBS 配置」页选择「实时弹幕」卡片，再按页面说明配置浏览器源。','On OBS Setup, select Live Danmaku and follow the Browser source instructions.','OBS 設定でリアルタイム弾幕を選び、ブラウザーソースの手順に沿って設定します。'], /\bobs\b.*(?:实时弹幕|live danmaku|リアルタイム弾幕)/iu],
  ['obs-online','component.obs-online',['OBS 在线人数','OBS online count','OBS オンライン人数'],['在「OBS 配置」页选择「在线人数」卡片，再按页面说明配置浏览器源。','On OBS Setup, select Online Count and follow the Browser source instructions.','OBS 設定でオンライン人数を選び、ブラウザーソースの手順に沿って設定します。'], /\bobs\b.*(?:在线人数|online (?:count|users)|オンライン人数)/iu],
];
const table = new Map(entries.map(row => [row[0], row]));
const localeIndex = { 'zh-CN': 0, 'zh-Hant': 0, en: 1, ja: 2 };
let cn2tw;
const traditionalPatterns = new Map();
const traditional = value => (cn2tw ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' }))(value);
const copy = (locale, text) => locale === 'zh-Hant' ? traditional(text[0]) : text[localeIndex[locale]];
function readPublicSiteGuide(locale) {
  locale = resolveDanmakuLocale(locale);
  const pages = Object.keys(DANMAKU_PAGES).filter(id => !id.startsWith('component.')).flatMap(id => {
    const target = resolveDanmakuPage(id, locale);
    return target ? [{ id, ...target }] : [];
  });
  return { locale, pages, components: entries.map(([id, page, titles, summaries]) => ({ id, page,
    title: copy(locale, titles), summary: copy(locale, summaries), href: resolveDanmakuPage(page, locale)?.href })).filter(row => row.href) };
}

function localizedPattern(pattern, text) {
  if (pattern.test(text) || !/\p{Script=Han}/u.test(text)) return pattern;
  if (!traditionalPatterns.has(pattern)) traditionalPatterns.set(pattern, new RegExp(traditional(pattern.source), pattern.flags));
  return traditionalPatterns.get(pattern);
}
const LOCATION = /^(?:请问 ?)?(?:在哪里(?:找到?|打开|查看|看)?|怎么(?:找到?|打开|进入|看)|如何(?:找到?|打开|进入|查看)|(?:请)?(?:打开|前往|跳转到)|带我去|where (?:is|are|can i (?:find|open|see)) |(?:please )?(?:open|show me|take me to) )|(?:在(?:哪(?:里|儿)?|什么位置)(?:看)?|怎么(?:打开|找|看)|在哪里能找到|はどこ(?:ですか|にありますか|で見られますか)?|を開いて(?:ください)?)$/iu;
const UNSAFE = /[\/@\\<>#;；]|[a-z]+:\/\/|\b(?:admin|password|token|private|ignore|not|except|and then|instead|delete|download gta)\b|(?:后台|应急|恢复码|密码|私有|不要|不是|别打开|同时|然后|以及|或者|多少钱)|(?:管理画面|パスワード|非公開|ではなく|開かない)/iu;
function planSiteComponent(question) {
  if (typeof question !== 'string' || question.length > 170 || NON_TEXT.test(question)) return;
  const text = question.normalize('NFKC').toLowerCase().trim().replace(/[?!。！]+$/u, '').trim();
  const location = localizedPattern(LOCATION, text);
  if (localizedPattern(UNSAFE, text).test(text) || !location.test(text)) return;
  const target = text.replace(location, '').trim().replace(/^(?:本站(?:的)?|本页(?:的)?|首页(?:的)?|the |this site's )/u, '').trim();
  if (!target || /[、,，]|\b(?:and|or)\b|(?:和|与|及).{2,}/iu.test(target)) return;
  const matched = entries.filter(row => {
    const match = localizedPattern(row[4], target).exec(target);
    return match?.[0] === target;
  });
  return matched.length === 1 ? matched[0][0] : undefined;
}

function buildSiteComponentFact(id, locale, observed) {
  const row = table.get(id);
  if (!row || !Number.isFinite(Date.parse(observed))) return;
  return { id: `component.${id}`, text: copy(resolveDanmakuLocale(locale), row[3]), source: SOURCE, asOf: observed };
}
function siteComponentPage(id) { return table.get(id)?.[1]; }
module.exports = { readPublicSiteGuide, planSiteComponent, buildSiteComponentFact, siteComponentPage };
