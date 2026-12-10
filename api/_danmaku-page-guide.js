'use strict';

const { resolveDanmakuLocale } = require('../assets/danmaku-answer-links');

const SOURCE = '/api/content';
const MAX_QUESTION_UNITS = 240;
const MAX_ANSWER_CODE_POINTS = 112;
const NON_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const whole = pattern => new RegExp(`^(?:${pattern})$`, 'u');
const alternate = (...patterns) => patterns.filter(Boolean).join('|');

const ZH_HOW = '(?:怎么|怎样|如何|要怎么|该怎么|该如何)';
const ZH_PLACE = '(?:哪里|哪儿|哪|什么地方|哪个位置)';
const ZH_WHERE = `(?:在|去)?${ZH_PLACE}`;
const ZH_I = '(?:我(?:要|想|该)?)?';
const EN_HOW = 'how (?:do i |can i |should i |to )';
const ZH_SITE = '(?:这(?:个|家)?(?:网站|站点|站)|本站|本网站|该(?:网站|站))';
const ZH_TOPIC_PREFIX = '(?:(?:本站|网站|站内|首页|主页)(?:的)? ?)?';
const JA_TOPIC_PREFIX = '(?:(?:このサイト|当サイト|トップページ)の ?)?';
const ZH_CONFIG = '(?:电脑|硬[件体]|pc ?)?(?:配置|配备)(?:预估|估算|检测|检查|对照)|硬件(?:预估|对照|检测)|(?:电脑|pc ?)配置工具';
const ZH_GROUP = 'qq ?(?:交流|社区)?群(?:聊|组)?|(?:社区)?交流群';
const OBS_ZH = '(?:(?:移植)?进度|(?:新闻)?时间线|工程档案|(?:实时|即时|直播)?弹幕|在线人数)';
const OBS_SETUP_ZH = 'obs ?(?:配置|设置|设定|浏览器(?:源|来源)|控件|组件)';
const OBS_WIDGET_ZH = `obs ?(?:的 ?)?${OBS_ZH}(?: ?(?:控件|组件|浏览器(?:源|来源)))?`;
const OBS_ACTION_ZH = '(?:显示|添加|导入|配置|设置|设定|使用|看)';
const OBS_EN = '(?:port(?:ing)? progress|news timeline|project archive|live danmaku|online (?:users|count))';
const OBS_JA = '(?:移植進捗|ニュースタイムライン|プロジェクト一覧|リアルタイム弾幕|オンライン人数)';

// Terms, page-specific requests and copy each use [zh-CN, en, ja]. The only
// lookup is this fixed public help; neither visitor settings nor page data are read.
const GUIDES = {
  about: {
    names: [
      '关于(?:本站|网站|我们)|(?:本站|网站|站点)介绍|关于页',
      'about(?: us| this site| the site)?|(?:site|website) (?:info(?:rmation)?|overview)',
      'サイト情報|(?:この|当)サイト(?:について|の紹介)|サイト(?:概要|紹介)',
    ],
    asks: [
      `这是(?:个|一个)?什么(?:网站|站点)|这是做什么的(?:网站|站点)|${ZH_SITE}(?:是?(?:做什么(?:的)?|干什么的)|是什么(?:样的)?(?:网站|站点)|有什么(?:用|用途|用处))`,
      "what (?:kind of (?:site|website) is this|(?:is|does) this (?:site|website)(?: (?:for|about|do|track|cover))?)|what's this (?:site|website)(?: (?:for|about))?",
      '(?:ここ|このサイト|当サイト)は(?:何のサイト|どんなサイト|何のためのサイト|何を(?:扱う|紹介する|追う)サイト)(?:ですか|でしょうか)?',
    ],
    copy: [
      '本站是独立的 GTA VI PC 移植观测站，不是官方站。「关于本站」说明观测范围、评分方法和公开来源。',
      'An unofficial GTA VI PC port tracker. About explains what we track, how we score it, and the sources we use.',
      'GTA VI の PC 移植を追う非公式サイトです。「サイト情報」で対象範囲、評価方法、公開情報源を確認できます。',
    ],
  },
  'config-check': {
    names: [
      ZH_CONFIG,
      'pc (?:hardware |compatibility )?(?:check|checker)|pc specs? check(?:er)?|hardware (?:check(?:er)?|comparison|estimat(?:e|or))|can i run(?: it)? (?:page|tool)',
      'pc ?(?:構成|スペック)(?:チェック|目安)|動作(?:環境の目安|環境チェック|目安|チェック)|ハードウェア(?:構成)?(?:チェック|比較)',
    ],
    asks: [`${ZH_I}(?:${ZH_HOW}|${ZH_WHERE}(?:可以|能)?)(?:做|进行)(?:${ZH_CONFIG})`],
    copy: [
      '在「电脑配置预估」选目标档位，填写显卡、处理器、内存和储存。结果在浏览器内对照社区估算，不是实测。',
      'Choose a target, GPU, CPU, RAM and storage. The comparison uses community estimates and stays in your browser.',
      '「PC 構成チェック」で目標設定、GPU、CPU、メモリー、ストレージを選びます。ブラウザー内でコミュニティの目安と比較し、実測は行いません。',
    ],
  },
  roadmap: {
    names: [
      '(?:pc ?)?移植(?:进度|路线(?:图)?|评分规则|里程碑)|(?:游戏内|总)?进度(?:面板)?|评分规则|路线图',
      '(?:pc )?port(?:ing)? (?:progress|roadmap|scoring rules)|(?:overall |in-game )?progress(?: panel)?|roadmap|scoring rules',
      '移植(?:の)?(?:進捗|進度|ロードマップ)|(?:ゲーム内|全体の)?進捗|ロードマップ|(?:移植)?スコアの計算方法',
    ],
    copy: [
      '首页「移植进度」展示里程碑，点分数旁的「评分规则」查看依据。分数用于比较工程进展，不是游戏完成比例。',
      'See milestones and Scoring rules in the progress panel. The score compares projects, not game completion.',
      'トップの移植進捗で到達段階を確認できます。点数横の「スコアの計算方法」を参照してください。点数は移植作業の比較用で、ゲームの完成度ではありません。',
    ],
  },
  repos: {
    names: [
      '工程档案|项目档案|开发记录|仓库|(?:项目|专案|仓库)(?:列表|一览)|社区项目(?:列表)?',
      '(?:(?:project|repository|engineering|development) )?archive|(?:project|repo(?:sitory)?) (?:list|directory)|community projects',
      '開発記録|(?:プロジェクト|リポジトリ)(?:の)?(?:一覧|アーカイブ)|コミュニティ(?:の)?プロジェクト',
    ],
    asks: [
      `${ZH_HOW}(?:在工程档案(?:里|中)?)?展开全部项目`,
      `${EN_HOW}(?:show|expand) all projects(?: in (?:the )?(?:project )?archive)?`,
      '(?:プロジェクト一覧で)?すべてのプロジェクトを表示するには',
    ],
    copy: [
      '首页「工程档案」列出收录的项目和进展。想看更多，可在列表下方点「展开全部项目」。',
      'Open Project Archive on Home for project updates. Select Show all projects to expand the list.',
      'トップの「プロジェクト一覧」で掲載プロジェクトの進捗を確認できます。「すべてのプロジェクトを表示」で一覧が開きます。',
    ],
  },
  groups: {
    names: [
      `${ZH_GROUP}|社区群组|加群入口`,
      'qq (?:community )?groups?|community qq groups?|qq group (?:join )?(?:page|link)',
      'qq ?(?:交流 ?|コミュニティ ?)?グループ|交流グループ',
    ],
    asks: [
      `${ZH_I}(?:${ZH_HOW}|${ZH_WHERE}(?:可以|能)?) ?(?:加群|进群|(?:加|加入|进) ?(?:本站的?)?(?:${ZH_GROUP}))|(?:${ZH_GROUP}) ?${ZH_HOW}(?:加|加入|进|参加)`,
      `(?:${EN_HOW}|where (?:do|can) i )join (?:the |a |your )?qq (?:community )?groups?`,
      '(?:qq ?グループ|交流グループ)(?:(?:への|の)参加方法(?:は|を教えて(?:ください)?)?|に(?:どうやって ?)?参加(?:するには|する方法は|できますか))|(?:どうやって|どこから) ?qq ?グループに参加できますか',
    ],
    copy: [
      '在首页展开「QQ 交流群」。选一个未满的群，点「加入」后到 QQ 继续。',
      'Open QQ groups on Home. Pick a group that has room, then select Join and continue in QQ.',
      'トップの「QQ グループ」を開き、空きのあるグループで「参加」を押して QQ で手続きを続けてください。',
    ],
  },
  credits: {
    names: [
      '(?:社区)?鸣谢|致谢|(?:公开)?赞助(?:者)?名单',
      '(?:community )?(?:credits|thanks)|(?:public )?sponsor (?:list|acknowledg(?:e)?ments)',
      '(?:コミュニティへの)?謝辞|感謝|(?:スポンサー|支援者|協賛者)(?:一覧|リスト)',
    ],
    copy: [
      '打开菜单里的「鸣谢」，查看公开的赞助者名单。这些赞助用于服务器和站点日常维护。',
      'From the menu, open Thanks to see public acknowledgments for sponsors of the servers and site upkeep.',
      'メニューの「感謝」では、サーバーやサイトの維持を支える支援者への謝辞を公開しています。',
    ],
  },
  obs: {
    names: [
      `obs|${OBS_SETUP_ZH}|${OBS_WIDGET_ZH}|${OBS_ZH} ?obs(?: ?(?:控件|组件|浏览器源))?|(?:配置|设置|设定|导入) ?(?:到|至) ?obs`,
      `obs(?: (?:setup|configuration|settings|browser sources?|widgets?|overlays?))?|set up obs|obs ${OBS_EN}(?: (?:widget|overlay|browser source))?|obs (?:widget|overlay|browser source) for (?:the )?${OBS_EN}`,
      `obs(?: ?(?:設定|ブラウザ(?:ー)?ソース|ウィジェット))?|obs ?を設定|obs ?(?:の ?)?${OBS_JA}(?: ?(?:ウィジェット|ブラウザソース))?|${OBS_JA}(?:の|用) ?obs`,
    ],
    asks: [
      alternate(
        `${ZH_HOW} ?(?:把)?(?:本站的?)?${OBS_ZH} ?(?:导入(?:到)?|添?加(?:到|进)|接到|加入) ?obs`,
        `${OBS_ZH} ?${ZH_HOW} ?(?:导入(?:到)?|添?加(?:到|进)) ?obs`,
        `${ZH_HOW} ?(?:在|用) ?obs ?(?:里|中)? ?${OBS_ACTION_ZH} ?${OBS_ZH}`,
        `obs ?${ZH_HOW} ?${OBS_ACTION_ZH} ?${OBS_ZH}`,
        `${OBS_WIDGET_ZH} ?${ZH_HOW} ?${OBS_ACTION_ZH}`,
        `${ZH_HOW} ?(?:配置|设置|设定) ?(?:obs|${OBS_SETUP_ZH})`,
      ),
      `${EN_HOW}(?:${alternate(
        `(?:add|import|show|display|use|set up|configure) (?:the )?${OBS_EN}(?: (?:widget|overlay))? (?:to|in|with) obs`,
        `(?:use|set up|configure) (?:the )?obs(?: browser source)? (?:for|to show) (?:the )?${OBS_EN}`,
        `(?:set up|configure) (?:the )?obs(?: ${OBS_EN})?(?: (?:browser sources?|widget|overlay))?`,
      )})`,
      `(?:obs ?(?:で|に) ?${OBS_JA} ?を|${OBS_JA} ?を ?obs ?(?:で|に)) ?(?:表示する|追加する|設定する|取り込む)(?:には|方法(?:は|を教えてください)?)`,
    ],
    copy: [
      '选移植进度、新闻时间线、工程档案、实时弹幕或在线人数，点「导入到 OBS」配置，再点「复制链接」粘贴到 OBS 的「浏览器」源。新闻和档案可调条数，弹幕可屏蔽游客。',
      'Porting Progress, News Timeline, Project Archive, Live Danmaku, Online Users: Add to OBS → Copy link → Browser.',
      '移植進捗、ニュースタイムライン、プロジェクト一覧、リアルタイム弾幕、オンライン人数から選択。「OBS に追加」で設定し、「リンクをコピー」で OBS の「ブラウザ」ソースに貼り付けます。',
    ],
  },
  rss: {
    names: [
      '(?:(?:本站|网站|新闻时间线)(?:的)? ?)?rss(?: ?(?:订阅(?:源|地址|链接|连结)?|源|链接|连结|地址))?',
      '(?:(?:news(?: timeline)?|site) )?rss(?: (?:feed|subscription))?(?: (?:link|address|url))?',
      '(?:ニュース(?:タイムライン)?の ?)?rss(?: ?(?:フィード|購読|配信|登録|リンク|url))?',
    ],
    asks: [
      `(?:${ZH_HOW}|${ZH_WHERE}(?:可以|能)?) ?订阅 ?(?:(?:本站|新闻时间线)(?:的)? ?)?rss(?: ?(?:订阅源|源))?|${ZH_HOW} ?用 ?rss ?订阅(?:本站(?:的)?(?:新闻)?|新闻时间线)`,
      `(?:${EN_HOW}|where (?:can|do) i )subscribe to (?:the )?(?:news(?: timeline)? )?rss(?: feed)?|${EN_HOW}subscribe to (?:the )?news timeline (?:via|with) rss`,
      'rss ?(?:フィード)?(?:を|で)(?:購読|登録)する(?:には|方法(?:は|を教えてください)?)|(?:どうやって|どこで) ?rss ?(?:フィード)?を(?:購読|登録)できますか',
    ],
    copy: [
      '新闻时间线标题旁有 RSS 按钮。把订阅链接添加到 RSS 阅读器，就能订阅时间线更新。',
      'Add the news timeline RSS link to your feed reader. The same link is next to the timeline heading.',
      'ニュースタイムラインの見出し横にある RSS リンクをフィードリーダーに追加すると、更新を購読できます。',
    ],
  },
  feedback: {
    names: [
      '(?:网站|站点|本站)?(?:反馈(?:建议|表单|回复)?|(?:意见)?回馈(?:表单|回复)?|意见反馈|建议反馈|问题反馈)',
      '(?:site )?feedback(?: (?:form|replies))?|(?:site )?suggestion form|bug report form',
      'ご?意見(?:・(?:ご)?要望)?|フィードバック(?:フォーム|の返信)?|不具合報告(?:フォーム)?',
    ],
    asks: [
      `${ZH_I}(?:${ZH_HOW}|${ZH_WHERE}(?:可以|能)?) ?(?:反馈(?:问题)?|(?:发送|送出|提交)(?:反馈|意见|使用建议)|(?:发送|送出|提交|提供) ?(?:意见)?回馈|给(?:本站|网站)提建议|提(?:使用)?建议|报错|(?:报告|反馈)(?:网站|站点|页面)(?:的)?(?:错误|问题))|我想(?:提交反馈|反馈(?:个|一个)问题)`,
      `(?:${EN_HOW}|where (?:can|do) i )(?:(?:send|submit|give|leave) (?:site )?feedback|report (?:a )?(?:site )?(?:bug|problem)|(?:send|submit|leave) (?:a )?suggestion)`,
      '(?:どうやって|どこ(?:で|から)) ?(?:フィードバック|(?:ご)?意見|(?:ご)?要望|不具合)を(?:送れますか|送信できますか|報告できますか|送ればいいですか)|(?:フィードバック|(?:ご)?意見|不具合)はどこから(?:送れますか|報告できますか)',
    ],
    copy: [
      '在「反馈建议」写清页面或问题，不填隐私信息，点「发送反馈」。看回复时，请用同一浏览器和站点地址。',
      'Name the page or issue, omit private info, then click Send feedback. Check replies on the same site and browser.',
      'ページ名や状況を書き、個人情報は入れずに「フィードバックを送る」を押してください。返信は同じブラウザーで同じサイトのアドレスを開いて確認できます。',
    ],
  },
  mirror: {
    names: [
      '备用(?:站|网站|入口)|备站|备援(?:站|网站)|镜像(?:站|网站)',
      '(?:backup|failover) site|(?:public )?mirror(?: site)?|site mirror',
      'ミラーサイト|予備サイト|バックアップサイト',
    ],
    copy: [
      '主站不可用时，可从备用站查看公开内容。账号、反馈等服务可能暂不可用。',
      'Use the mirror for public pages if the main site is down. Account and feedback services may be unavailable.',
      'メインサイトに接続できないときは、ミラーサイトで公開ページを閲覧できます。ログインやフィードバックは使えない場合があります。',
    ],
  },
  announcements: {
    names: [
      '(?:本站|站内|网站|社区|站点|站|cyberleek ?)?公告(?:(?:的)?原文)?',
      '(?:site |community |cyberleek |original )?announcements?|(?:site|community) notices?',
      '(?:(?:サイト|コミュニティ|cyberleek) ?の ?)?(?:お知らせ|告知)(?:の原文)?|サイト告知',
    ],
    copy: [
      '在首页「站公告」查看社区公告。有对应按钮时，可点「展开更多公告」或「查看公告原文」。',
      'Open Site announcements on Home. Use “Show more announcements” or “View original announcements” if available.',
      'トップの「サイトのお知らせ」を開きます。ボタンがあれば「お知らせをもっと見る」や「お知らせの原文を見る」を選べます。',
    ],
  },
  home: {
    names: [
      '(?:(?:本站|网站|主站)的?)?(?:首页|主页|主页面)',
      'home(?:[ -]?page)?|main page|front page',
      'ホーム(?:ページ)?|トップ(?:ページ)?|メインページ',
    ],
    asks: ['(?:首页|主页)怎么回去', undefined, '(?:ホーム|トップ)(?:ページ)? ?(?:へ|に) ?戻る(?:には|方法(?:は|を教えてください)?)'],
    copy: [
      '首页汇总社区移植进度、近期动态和站公告。可用顶部导航跳到所需分区。',
      'Home shows porting progress, recent updates and site notices. Use the top navigation or browse the sections.',
      'トップページでは移植進捗、最近の動き、サイトのお知らせを確認できます。上部のナビから各欄へ移動できます。',
    ],
  },
};

const HAN_ALIAS = '[\\p{Script=Han}a-z]+(?: [\\p{Script=Han}a-z]+)*';
const JA_ALIAS = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}a-zー・]+(?: [\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}a-zー・]+)*';

function chinese(topic) {
  const see = '(?:找到|找|打开|进入|进(?:去)?|查看|看到|看|访问|前往|跳到|回到|返回|回|去)';
  const where = (lead, place) => `${lead}${topic} ?${place}(?:(?:可以|能)?${see})?`;
  const locationQueries = ['(?:在|去)', ''].flatMap(prefix => [where('', `${prefix}${ZH_PLACE}`),
    where('(?:能|可以)告诉我 ?', `${prefix}${ZH_PLACE}`)]);
  return [
    ...locationQueries,
    `${topic} ?${ZH_HOW}(?:${see}|使用|用)`,
    `${topic} ?(?:是)?(?:做什么的|干什么的|有什么(?:用途|用处|用)|能做什么)`,
    `${ZH_I}(?:${ZH_HOW}|${ZH_WHERE}(?:可以|能)?) ?(?:${see}|使用|用) ?${topic}`,
    `(?:请|麻烦)?(?:带我(?:去|到|回)|打开|前往|跳到|回到|返回) ?${topic}`,
  ].map(pattern => `(?:请问[,，]? ?)?(?:${pattern})(?:吗|么|啊|呀|呢)?`);
}

function english(topic) {
  const see = '(?:find|see|view|open|access|reach|look for)';
  return [
    `where(?: is| are|'s) ${topic}`,
    `where(?: is| are|'s) ${topic} located`,
    `where (?:can|do) i ${see} ${topic}`,
    `${EN_HOW}(?:${see}|use|get to|get back to|go to|go back to|return to|navigate to) ${topic}`,
    `what(?: is| are|'s) ${topic} used for`,
    `what(?: is| are|'s) ${topic} for`,
    `what does ${topic} do`,
    `what (?:can i do with|is the purpose of) ${topic}`,
    `(?:(?:please|could you|can you) )?(?:open|show me|take me to|go to|take me back to) ${topic}`,
  ];
}

function japanese(topic) {
  const where = 'どこ(?:ですか|にあり(?:ますか)?|にある(?:の)?|で(?:見(?:られますか|られる|れますか)|確認できますか)|から開けますか)?';
  return [
    `${topic} ?(?:は|って) ?${where}`,
    `${topic} ?${where}`,
    `${topic} ?(?:は|って) ?何(?:のため(?:の(?:ページ|機能))?|に使う(?:の|ページ)?|に使いますか|ができる|をする(?:場所|ページ)?)(?:ですか|でしょうか)?`,
    `${topic} ?の ?(?:使い方|開き方|見方)(?:は|を教えて(?:ください)?|が知りたい)?`,
    `${topic} ?(?:は|を) ?(?:どう(?:やって|すれば) ?(?:使う|開く|見る|使えますか|開けますか|見られますか|使えばいいですか)|どう(?:使えば|開けば|見れば)いいですか|(?:使う|開く|見る)には|(?:開いて|見せて)(?:ください)?)`,
    `(?:どこ(?:で|から)|どうやって|どうすれば) ?${topic} ?(?:を|が) ?(?:見られますか|見れますか|確認できますか|開けますか|使えますか|見られる|開ける)`,
    `(?:どこ(?:で|から)|どうやって|どうすれば) ?${topic} ?(?:見られますか|見れますか|確認できますか|開けますか|使えますか|見られる|開ける)`,
  ];
}

const EN_LOCATION = ' on (?:this|the) (?:site|website|home ?page)| in the (?:site )?menu';
const EN_ALIAS = '[a-z]+(?:[ -][a-z]+)*';
function allowQuoted(aliases, index) {
  const bare = `(?:${aliases})`;
  return index === 0 ? `(?:${bare}|「${bare}」|“${bare}”)` : index === 2 ? `(?:${bare}|「${bare}」)` : bare;
}
const TOPIC_FORMS = [
  alias => `${ZH_TOPIC_PREFIX}${allowQuoted(alias, 0)}(?: ?的?(?:页(?:面)?|分区|板块|入口))?`,
  alias => `(?:the |this |your )?(?:${alias})(?: (?:page|section|entry|panel|tool))?`,
  alias => `${JA_TOPIC_PREFIX}${allowQuoted(alias, 2)}(?: ?(?:の?ページ|欄|セクション|の入口|の場所))?`,
];
const TOPIC_PATTERNS = [HAN_ALIAS, EN_ALIAS, JA_ALIAS].map((alias, index) => TOPIC_FORMS[index](alias));

// Each whole-question syntax captures a potential single topic. A separate
// exact matcher must consume that whole topic before it can become a page key.
const SYNTAXES = [chinese, english, japanese].map((grammar, index) =>
  grammar(`(?<topic>${TOPIC_PATTERNS[index]})`).flatMap(pattern => index === 1
    ? [whole(pattern), whole(`(?:${pattern})(?:${EN_LOCATION})`)] : [whole(pattern)]));
const MATCHERS = Object.entries(GUIDES).map(([page, { names, asks = [] }]) => [page, names.map((aliases, index) => ({
  alias: whole(TOPIC_FORMS[index](aliases)),
  specific: asks[index] && whole(index === 0 ? `(?:请问[,，]? ?)?(?:${asks[index]})(?:吗|么|啊|呀|呢)?`
    : index === 1 ? `(?:${asks[index]})(?:${EN_LOCATION})?` : asks[index]),
}))]);

let toTraditional;
function traditional(value) {
  toTraditional ??= require('../assets/vendor/opencc-cn2t-1.4.2.js').Converter({ from: 'cn', to: 'tw' });
  return toTraditional(value);
}
const traditionalPatterns = new Map();
function traditionalPattern(pattern) {
  if (!traditionalPatterns.has(pattern)) traditionalPatterns.set(pattern, new RegExp(traditional(pattern.source), pattern.flags));
  return traditionalPatterns.get(pattern);
}

function planPublicPageGuide(question, _locale) {
  // The reply locale doesn't restrict what language a visitor can type. Never
  // classify a prefix, strip a clause, or use context to fill in a destination.
  if (typeof question !== 'string' || question.length > MAX_QUESTION_UNITS || NON_TEXT.test(question)) return undefined;
  const normalized = question.normalize('NFKC').toLowerCase();
  if (normalized.length > MAX_QUESTION_UNITS || NON_TEXT.test(normalized)) return undefined;
  const text = normalized.replace(/裏/g, '裡').replace(/’/g, "'").trim().replace(/ +/g, ' ').replace(/ *[?!.。]+$/u, '');
  if (!text) return undefined;
  const han = HAN.test(text);
  const mightBeTraditional = han && !KANA.test(text);
  const candidates = SYNTAXES.map((patterns, index) => {
    const topics = new Set();
    const forms = index === 0 && mightBeTraditional ? [...patterns, ...patterns.map(traditionalPattern)] : patterns;
    for (const pattern of forms) {
      const found = pattern.exec(text)?.groups.topic;
      if (found) topics.add(found);
    }
    return [...topics];
  });
  let match;
  for (const [page, matchers] of MATCHERS) {
    const accepted = matchers.some(({ alias, specific }, index) => {
      const matches = (pattern, value) => pattern.test(value) || (index === 0 && mightBeTraditional && traditionalPattern(pattern).test(value));
      return (specific && matches(specific, text)) || candidates[index].some(candidate => matches(alias, candidate));
    });
    if (!accepted) continue;
    if (match !== undefined) return undefined;
    match = page;
  }
  return match;
}

function buildPublicPageGuide(page, locale, observed) {
  if (typeof page !== 'string' || !Object.hasOwn(GUIDES, page)) return undefined;
  const [zh, en, ja] = GUIDES[page].copy;
  const language = resolveDanmakuLocale(locale);
  const text = language === 'zh-Hant' ? traditional(zh) : language === 'en' ? en : language === 'ja' ? ja : zh;
  if ([...text].length > MAX_ANSWER_CODE_POINTS) return undefined;
  return { id: `guide.${page}`, text, source: SOURCE, asOf: observed };
}

module.exports = { planPublicPageGuide, buildPublicPageGuide };
