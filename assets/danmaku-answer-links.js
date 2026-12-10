(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DanmakuAnswerLinks = factory();
})(globalThis, function () {
  'use strict';

  const locales = { 'zh-CN': 0, 'zh-Hant': 1, en: 2, ja: 3 };
  const COMPONENT_SOURCE = Object.freeze([
    ['home.hero', '/#top', ['首页首屏', 'Homepage hero', 'トップページのヒーロー'], ['位于首页最上方，展示站点封面与简介。', "The site's cover and overview at the top of the home page.", 'ホームページ最上部にあるサイトのカバーと概要です。']],
    ['home.playability', '/#port-progress', ['可玩性摘要', 'Playability summary', 'プレイ可能性の概要'], ['首页首屏显示当前可玩情况，并提供电脑配置预估入口。', 'The homepage shows the current playability verdict and links to the hardware checker.', 'ホームの冒頭でプレイ可能かを確認し、PC スペックの目安も調べられます。']],
    ['home.progress', '/#gameplay-progress', ['移植进度面板', 'Porting progress panel', '移植進捗パネル'], ['位于首页内容区，展示移植路线阶段与进度。', 'In the home page content, showing porting milestones and progress.', 'ホームページ本文にあり、移植の段階と進捗を表示します。']],
    ['home.countdown', '/#community-event', ['社区倒计时', 'Community countdown', 'コミュニティのカウントダウン'], ['位于首页内容区前段，显示社区活动倒计时。', 'Near the start of the home page content, showing the community countdown.', 'ホームページ本文の前方にあるコミュニティのカウントダウンです。']],
    ['home.timeline', '/#timeline', ['新闻时间线', 'News timeline', 'ニュースタイムライン'], ['位于首页中段，汇总新闻时间线并提供 RSS 入口。', 'Midway down the home page, with the news timeline and RSS link.', 'ホームページ中ほどにあり、ニュース一覧と RSS へのリンクがあります。']],
    ['home.community-rating', '/GTA6PC-PortTracker/community-rating/', ['社区自评', 'Community ratings', 'コミュニティ評価'], ['点击首页的「社区评分榜」进入评分页。榜单公开，登录后可为仓库评分或修改自己的评分。', 'Select the leaderboard title on the homepage to rate a repository. Anyone can see the rankings; sign in to submit or edit your rating.', 'ホームのランキング見出しから評価ページを開けます。閲覧は自由で、評価の投稿・変更にはログインが必要です。']],
    ['home.downloads', '/#downloads', ['首页下载区', 'Home page downloads section', 'ホームのダウンロード欄'], ['位于新闻时间线下方；完整文件清单在「文件下载」页面。', 'Below the news timeline. The full catalog is on the File Downloads page.', 'ニュースタイムラインの下にあります。全ファイルは配布ファイルのページで確認できます。']],
    ['home.archive', '/#dashboard', ['首页工程档案', 'Home page project archive', 'ホームのプロジェクト一覧'], ['位于首页靠下位置，以项目卡片展示工程档案。', 'Lower on the home page, where project archive cards are listed.', 'ホームページ下部にある、プロジェクトカード形式の開発記録です。']],
    ['home.about', '/#about', ['首页页脚说明', 'Home page footer information', 'ホームのフッター情報'], ['位于首页页脚，包含本站说明及反馈、鸣谢入口。', 'In the home page footer, with site information, feedback and credits links.', 'ホームページのフッターにあり、サイト説明・フィードバック・謝辞へのリンクがあります。']],
    ['shared.primary-nav', '/', ['网站主导航', 'Primary site navigation', 'サイトのメインナビゲーション'], ['访客页面顶部的公开导航区；含主页、鸣谢与关于等入口。', 'The public navigation at the top of visitor pages, including Home, Credits and About.', '各公開ページの上部にあるナビゲーションで、ホーム・謝辞・サイト情報などへ移動できます。']],
    ['shared.menu-button', '/#menuToggle', ['网站菜单按钮', 'Site menu button', 'サイトメニューボタン'], ['位于访客页面右上方，点击后打开站点导航菜单。', 'At the upper right of visitor pages; select it to open site navigation.', '公開ページの右上にあり、選択するとサイトメニューが開きます。']],
    ['shared.menu', '/#siteMenu', ['网站菜单面板', 'Site menu panel', 'サイトメニュー'], ['位于顶栏菜单按钮打开的导航面板中。', 'The navigation panel opened from the top-bar menu button.', '上部メニューボタンから開くナビゲーションパネルです。']],
    ['shared.qq-groups', '/#qqMenu', ['QQ 交流群入口', 'QQ groups panel', 'QQ グループパネル'], ['位于首页首屏之后的 QQ 群菜单；展开后查看群组入口。', 'On the home page below the hero; expand the QQ panel to see group links.', 'ホームページのヒーロー下にあります。QQ パネルを展開するとグループへのリンクが見られます。']],
    ['shared.traffic', '/#trafficBoard', ['访问统计面板', 'Traffic statistics panel', 'アクセス統計パネル'], ['位于首页右下角状态圆点；展开后查看在线人数与访问趋势。', 'At the bottom-right status dot on the home page; expand it for online and visit trends.', 'ホームページ右下のステータス表示にあり、展開するとオンライン人数とアクセス推移を確認できます。']],
    ['shared.music-button', '/#musicToggle', ['音乐播放器按钮', 'Music player button', '音楽プレーヤーボタン'], ['位于访客页面顶栏；点击音乐图标展开播放器。', 'In the visitor-page top bar; select the music icon to open the player.', '公開ページの上部バーにある音楽アイコンを選ぶとプレーヤーが開きます。']],
    ['shared.music-panel', '/#musicToggle', ['音乐播放器面板', 'Music player panel', '音楽プレーヤーパネル'], ['从顶栏音乐按钮打开；面板含曲目、播放进度及控制按钮。', 'Open it from the top-bar music button; it contains tracks, progress and controls.', '上部バーの音楽ボタンから開きます。曲一覧・再生位置・操作ボタンがあります。']],
    ['shared.music-previous', '/#musicToggle', ['上一首按钮', 'Previous track button', '前の曲ボタン'], ['先点顶栏音乐图标打开播放器，再使用面板中的上一首按钮。', 'Open the player from the top-bar music icon, then select Previous in its panel.', '上部バーの音楽アイコンで開き、パネル内の「前の曲」を選びます。']],
    ['shared.music-play', '/#musicToggle', ['播放按钮', 'Play button', '再生ボタン'], ['先点顶栏音乐图标打开播放器，再使用面板中央的播放按钮。', 'Open the player from the top-bar music icon, then use the central Play button.', '上部バーの音楽アイコンで開き、パネル中央の再生ボタンを使います。']],
    ['shared.music-next', '/#musicToggle', ['下一首按钮', 'Next track button', '次の曲ボタン'], ['先点顶栏音乐图标打开播放器，再使用面板中的下一首按钮。', 'Open the player from the top-bar music icon, then select Next in its panel.', '上部バーの音楽アイコンで開き、パネル内の「次の曲」を選びます。']],
    ['shared.danmaku-toggle', '/#floatingWidgetDock', ['弹幕输入栏按钮', 'Danmaku composer button', '弾幕入力ボタン'], ['位于页面右下角悬浮工具栏；点击弹幕按钮展开输入栏。', 'In the floating toolbar at the bottom right; select Danmaku to open the composer.', 'ページ右下のフローティングツールバーにあり、弾幕ボタンで入力欄を開きます。']],
    ['shared.danmaku-input', '/#floatingWidgetDock', ['弹幕输入框', 'Danmaku input field', '弾幕入力欄'], ['先在页面右下角打开弹幕输入栏，文本框位于输入栏中。', 'Open the bottom-right Danmaku composer; the text field is inside it.', 'ページ右下の弾幕入力欄を開くと、その中にテキスト入力欄があります。']],
    ['shared.danmaku-send', '/#floatingWidgetDock', ['发送弹幕按钮', 'Send danmaku button', '弾幕送信ボタン'], ['先打开右下角弹幕输入栏；输入框旁的勾选按钮用于发送。', 'Open the bottom-right composer; use the checkmark button beside the input to send.', '右下の入力欄を開き、入力欄横のチェックボタンで送信します。']],
    ['shared.danmaku-history', '/#floatingWidgetDock', ['历史弹幕按钮', 'Danmaku history button', '弾幕履歴ボタン'], ['位于页面右下角弹幕工具栏；选择历史按钮展开历史弹幕。', 'In the bottom-right Danmaku toolbar; select History to open past messages.', 'ページ右下の弾幕ツールバーにあり、履歴ボタンで過去の投稿を開きます。']],
    ['shared.danmaku-display', '/#floatingWidgetDock', ['弹幕显示开关', 'Danmaku visibility switch', '弾幕表示スイッチ'], ['位于页面右下角弹幕工具栏，可切换弹幕显示。', 'In the bottom-right Danmaku toolbar; it toggles message visibility.', 'ページ右下の弾幕ツールバーにあり、弾幕の表示を切り替えます。']],
    ['download.page', '/GTA6PC-PortTracker/download/#content', ['文件下载页面', 'File Downloads page', 'ファイルダウンロードページ'], ['从公开导航进入；此页正文展示当前上架的文件目录。', 'Open it from public navigation; the page body lists currently published files.', '公開ナビゲーションから開きます。本文に現在公開中のファイル一覧があります。']],
    ['download.catalog', '/GTA6PC-PortTracker/download/#downloadCatalogList', ['上架文件列表', 'Published file list', '公開ファイル一覧'], ['位于文件下载页正文，列出当前上架文件。', 'In the File Downloads page body, listing currently published files.', 'ファイルダウンロードページ本文にある、現在公開中のファイル一覧です。']],
    ['download.status', '/GTA6PC-PortTracker/download/#downloadCatalogStatus', ['文件目录状态', 'File catalog status', 'ファイル一覧の状態'], ['位于文件下载页标题下方，显示目录读取状态。', 'Below the File Downloads heading, showing catalog loading status.', 'ファイルダウンロードの見出しの下にあり、一覧の読み込み状態を表示します。']],
    ['download.retry', '/GTA6PC-PortTracker/download/#downloadCatalogRetry', ['重新读取目录按钮', 'Reload catalog button', '一覧の再読み込みボタン'], ['文件目录读取失败时，状态区会显示重新读取按钮。', 'The status area shows Reload when the file catalog cannot be loaded.', '一覧を読み込めない場合、状態欄に再読み込みボタンが表示されます。']],
    ['hardware.page', '/GTA6PC-PortTracker/can-i-run/#hardwareCheckMain', ['电脑配置预估页面', 'PC hardware check page', 'PC 構成チェックページ'], ['从首页配置预估入口进入；页面主体包含配置表单与估算结果。', 'Open from the home page PC Check link; the page has inputs and estimated results.', 'ホームページの PC 構成チェックから開きます。構成入力と推定結果があります。']],
    ['hardware.target', '/GTA6PC-PortTracker/can-i-run/#hcTarget', ['目标档位选择器', 'Target tier selector', '目標ティア選択'], ['位于配置预估表单顶部，用于选择目标画质档位。', 'At the top of the hardware form, for choosing a target quality tier.', '構成フォームの上部にあり、目標画質を選びます。']],
    ['hardware.gpu', '/GTA6PC-PortTracker/can-i-run/#hcGpuSearch', ['显卡搜索框', 'GPU search field', 'GPU 検索欄'], ['位于配置预估表单中，用于搜索并选择显卡型号。', 'In the hardware form, for searching and selecting a GPU model.', '構成フォーム内にあり、GPU モデルを検索して選びます。']],
    ['hardware.cpu', '/GTA6PC-PortTracker/can-i-run/#hcCpuSearch', ['处理器搜索框', 'CPU search field', 'CPU 検索欄'], ['位于配置预估表单中，用于搜索并选择处理器型号。', 'In the hardware form, for searching and selecting a CPU model.', '構成フォーム内にあり、CPU モデルを検索して選びます。']],
    ['hardware.ram', '/GTA6PC-PortTracker/can-i-run/#hcRam', ['内存容量输入框', 'Memory capacity field', 'メモリ容量入力欄'], ['位于配置预估表单中，填写内存容量。', 'In the hardware form, for entering installed memory capacity.', '構成フォーム内にあり、搭載メモリ容量を入力します。']],
    ['hardware.storage', '/GTA6PC-PortTracker/can-i-run/#hcStorage', ['储存容量输入框', 'Storage capacity field', 'ストレージ容量入力欄'], ['位于配置预估表单中，填写可用储存空间。', 'In the hardware form, for entering available storage capacity.', '構成フォーム内にあり、使用可能なストレージ容量を入力します。']],
    ['hardware.results', '/GTA6PC-PortTracker/can-i-run/#hardwareResults', ['配置估算结果区', 'Hardware estimate results', '構成の推定結果'], ['位于配置输入项下方，展示硬件配置对照结果。', 'Below the hardware inputs, showing the configuration comparison results.', '構成入力欄の下にあり、ハードウェア構成の比較結果を表示します。']],
    ['hardware.source', '/GTA6PC-PortTracker/can-i-run/#hardwareSource', ['硬件数据来源说明', 'Hardware data sources', 'ハードウェアデータの出典'], ['位于配置预估页面结果下方，说明数据来源与更新时间。', 'Below the results, describing data sources and the last update.', '推定結果の下にあり、データ出典と更新時刻を説明します。']],
    ['about.page', '/GTA6PC-PortTracker/about/#aboutMain', ['关于本站页面', 'About page', 'サイト情報ページ'], ['从公开导航的「关于」进入；页面介绍本站范围与方法。', 'Open About from public navigation for the site scope and methodology.', '公開ナビゲーションの「サイト情報」から開き、対象範囲と方法を確認できます。']],
    ['about.scope', '/GTA6PC-PortTracker/about/#scope', ['观测范围说明', 'Coverage scope section', '観測範囲の説明'], ['位于关于本站页面，说明收录范围。', 'On the About page, describing what the tracker covers.', 'サイト情報ページにあり、追跡対象の範囲を説明します。']],
    ['about.evidence', '/GTA6PC-PortTracker/about/#evidence', ['评分与证据说明', 'Scoring and evidence section', '評価と根拠の説明'], ['位于关于本站页面，说明评分方法与证据标准。', 'On the About page, explaining scoring and evidence standards.', 'サイト情報ページにあり、評価方法と根拠の基準を説明します。']],
    ['about.sources', '/GTA6PC-PortTracker/about/#sources', ['公开来源列表', 'Public sources section', '公開情報源一覧'], ['位于关于本站页面，列出公开信息来源。', 'On the About page, listing public information sources.', 'サイト情報ページにあり、公開情報源を一覧できます。']],
    ['about.contact', '/GTA6PC-PortTracker/about/#contactTitle', ['联系与反馈说明', 'Contact and feedback section', '連絡・フィードバック欄'], ['位于关于本站页面下方，说明联系和反馈方式。', 'Toward the bottom of the About page, with contact and feedback details.', 'サイト情報ページの下部にあり、連絡・フィードバック方法を説明します。']],
    ['feedback.form', '/GTA6PC-PortTracker/feedback/#feedbackForm', ['反馈表单', 'Feedback form', 'フィードバックフォーム'], ['从公开导航的「反馈建议」进入；表单位于页面主体。', 'Open Feedback from public navigation; the form is in the page body.', '公開ナビゲーションの「フィードバック」から開き、本文のフォームを使います。']],
    ['feedback.input', '/GTA6PC-PortTracker/feedback/#feedbackText', ['反馈内容输入框', 'Feedback message field', 'フィードバック入力欄'], ['位于反馈表单内，用于填写建议或问题。', 'Inside the feedback form, for entering a suggestion or issue.', 'フィードバックフォーム内にあり、提案や問題を入力します。']],
    ['feedback.submit', '/GTA6PC-PortTracker/feedback/#feedbackSubmit', ['提交反馈按钮', 'Submit feedback button', 'フィードバック送信ボタン'], ['位于反馈表单末尾；填写内容后点击提交。', 'At the end of the feedback form; submit after entering a message.', 'フィードバックフォームの末尾にあり、内容を入力して送信します。']],
    ['thanks.page', '/GTA6PC-PortTracker/thanks/#thanksMain', ['社区鸣谢页面', 'Community credits page', 'コミュニティ謝辞ページ'], ['从公开导航的「鸣谢」进入；页面展示社区支持者。', 'Open Credits from public navigation to see community supporters.', '公開ナビゲーションの「謝辞」から開き、コミュニティの支援者を確認できます。']],
    ['thanks.list', '/GTA6PC-PortTracker/thanks/#sponsorList', ['鸣谢名单', 'Credits list', '謝辞一覧'], ['位于鸣谢页面主体，展示公开鸣谢名单。', 'In the body of the Credits page, showing the public acknowledgements.', '謝辞ページ本文にある公開の支援者一覧です。']],
    ['thanks.retry', '/GTA6PC-PortTracker/thanks/#retrySponsors', ['重试读取鸣谢按钮', 'Retry credits loading button', '謝辞の再読み込みボタン'], ['鸣谢名单读取失败时，状态区会显示重试按钮。', 'The status area shows Retry if the credits list cannot be loaded.', '謝辞一覧を読み込めない場合、状態欄に再試行ボタンが表示されます。']],
    ['obs.widget', '/obs/#obsWidget', ['OBS 浏览器组件', 'OBS browser widget', 'OBS ブラウザーウィジェット'], ['打开 OBS 配置页即可预览公开的移植进度组件。', 'Open the OBS setup page to preview the public porting-progress widget.', 'OBS 設定ページで公開の移植進捗ウィジェットをプレビューできます。']],
    ['obs.body', '/obs/#obsBody', ['OBS 组件内容区', 'OBS widget content area', 'OBS ウィジェット本文'], ['位于 OBS 组件中央，显示公开进度内容。', 'At the center of the OBS widget, showing public progress content.', 'OBS ウィジェット中央にあり、公開進捗を表示します。']],
    ['obs.source', '/obs/#obsSource', ['OBS 数据来源标注', 'OBS data source label', 'OBS データ出典表示'], ['位于 OBS 组件底部，标注数据来源站点。', 'At the bottom of the OBS widget, identifying the data source site.', 'OBS ウィジェット下部にあり、データ提供元を表示します。']],
  ]);

  const DANMAKU_COMPONENTS = Object.freeze(Object.fromEntries(COMPONENT_SOURCE.map(([id, href, title, summary]) => [
    id,
    Object.freeze({
      id,
      page: `component.${id}`,
      href,
      title: Object.freeze(title),
      summary: Object.freeze(summary),
    }),
  ])));
  // The account host serves both forms at its root. Use the archive section for
  // CGBJ because the individual card's anchor differs on legacy snapshots.
  const DANMAKU_PAGES = Object.freeze(Object.fromEntries(Object.entries({
    home: ['/', '首页', '首頁', 'Home', 'ホーム'],
    roadmap: ['/#gameplay-progress', '移植进度', '移植進度', 'Progress', '移植進捗'],
    news: ['/#timeline', '新闻时间线', '新聞時間線', 'Timeline', 'ニュース'],
    repos: ['/#dashboard', '工程档案', '工程檔案', 'Archive', '開発記録'],
    'repo.cgbj': ['/#dashboard', '工程档案', '工程檔案', 'Archive', '開発記録'],
    'config-check': ['/GTA6PC-PortTracker/can-i-run/', '配置预估', '配置預估', 'PC Check', '動作目安'],
    about: ['/GTA6PC-PortTracker/about/', '关于本站', '關於本站', 'About', 'サイト情報'],
    login: ['https://account.vi.ramirinko.top/', '登录', '登錄', 'Sign in', 'ログイン'],
    register: ['https://account.vi.ramirinko.top/', '注册', '註冊', 'Register', 'アカウント作成'],
    groups: ['/#qqMenu', 'QQ 交流群', 'QQ 交流群', 'QQ Groups', 'QQ グループ'],
    credits: ['/GTA6PC-PortTracker/thanks/', '鸣谢', '鳴謝', 'Credits', '謝辞'],
    downloads: ['/#downloads', '下载区', '下載區', 'Downloads', 'ダウンロード'],
    'download-catalog': ['/GTA6PC-PortTracker/download/', '文件下载', '檔案下載', 'File Downloads', 'ファイルダウンロード'],
    countdown: ['/#community-event', '社区倒计时', '社群倒數計時', 'Community Countdown', 'コミュニティのカウントダウン'],
    traffic: ['/#trafficBoard', '访问统计', '瀏覽統計', 'Site Traffic', 'アクセス統計'],
    music: ['/#musicToggle', '音乐播放器', '音樂播放器', 'Music Player', '音楽プレーヤー'],
    maintenance: ['/GTA6PC-PortTracker/api/site-maintenance', '公开维护资料', '公開維護資料', 'Public maintenance notes', '公開メンテナンス資料'],
    'component.menu': ['/#siteMenu', '打开网站菜单', '開啟網站選單', 'Open site menu', 'メニューを開く'],
    'component.live-chat': ['/#danmakuToggle', '打开实时弹幕', '開啟即時彈幕', 'Open live danmaku', '弾幕を開く'],
    'component.chat-history': ['/#danmakuHistoryToggle', '打开历史弹幕', '開啟歷史彈幕', 'Open danmaku history', '弾幕履歴を開く'],
    'component.style': ['/#danmakuOptions', '打开弹幕样式', '開啟彈幕樣式', 'Open danmaku style', '弾幕の表示設定を開く'],
    'component.scoring': ['/#portScoreDialog', '查看评分规则', '查看評分規則', 'See scoring rules', '評価基準を見る'],
    'component.hardware-form': ['/GTA6PC-PortTracker/can-i-run/#hardwareConfigTitle', '选择电脑配置', '選擇電腦配置', 'Select hardware', '構成を選択'],
    'component.hardware-targets': ['/GTA6PC-PortTracker/can-i-run/#hardwareTargets', '查看目标配置表', '查看目標配置表', 'View target table', '目標別の基準値を見る'],
    'component.hardware-results': ['/GTA6PC-PortTracker/can-i-run/#hardwareResults', '查看对照结果', '查看對照結果', 'View comparison results', '比較結果を見る'],
    'component.evidence': ['/GTA6PC-PortTracker/about/#evidence', '查看证据说明', '查看證據說明', 'Read evidence guide', '根拠の説明を見る'],
    'component.sources': ['/GTA6PC-PortTracker/about/#sources', '查看公开来源', '查看公開來源', 'See public sources', '公開情報源を見る'],
    'component.feedback-form': ['/GTA6PC-PortTracker/feedback/#feedbackForm', '前往反馈表单', '前往反饋表單', 'Open feedback form', 'フィードバックフォームへ'],
    'component.obs-progress': ['/obs/#obsConfigProgress', '配置移植进度', '配置移植進度', 'Set up OBS progress', 'OBS の移植進捗を設定'],
    'component.obs-timeline': ['/obs/#obsConfigTimeline', '配置新闻时间线', '配置新聞時間線', 'Set up OBS timeline', 'OBS のタイムラインを設定'],
    'component.obs-archive': ['/obs/#obsConfigArchive', '配置工程档案', '配置工程檔案', 'Set up OBS archive', 'OBS の開発記録を設定'],
    'component.obs-danmaku': ['/obs/#obsConfigDanmaku', '配置实时弹幕', '配置即時彈幕', 'Set up OBS danmaku', 'OBS の弾幕を設定'],
    'component.obs-online': ['/obs/#obsConfigOnline', '配置在线人数', '配置線上人數', 'Set up OBS online count', 'OBS のオンライン人数を設定'],
    obs: ['/obs/', 'OBS 配置', 'OBS 配置', 'OBS Setup', 'OBS 設定'],
    rss: ['/rss.xml', 'RSS 订阅', 'RSS 訂閱', 'RSS Feed', 'RSS 購読'],
    feedback: ['/GTA6PC-PortTracker/feedback/', '反馈建议', '反饋建議', 'Feedback', 'フィードバック'],
    mirror: ['https://vix.ramirinko.top/', '备用站', '備用站', 'Mirror Site', 'ミラーサイト'],
    announcements: ['/GTA6PC-PortTracker/community-rating/', '社区自评', '社區自評', 'Community Ratings', 'コミュニティ評価'],
  }).map(([key, [href, ...labels]]) => [key, Object.freeze({ href, label: Object.freeze(labels) })])));

  function resolveDanmakuLocale(locale, question = '') {
    const code = typeof locale === 'string' ? locale.trim().toLowerCase() : '';
    if (/^zh(?:-hant(?:-[a-z]{2})?|-tw|-hk|-mo)$/.test(code)) return 'zh-Hant';
    if (/^zh(?:-hans(?:-[a-z]{2})?|-cn|-sg)?$/.test(code)) return 'zh-CN';
    if (/^en(?:-[a-z]{2})?$/.test(code)) return 'en';
    if (/^ja(?:-jp)?$/.test(code)) return 'ja';
    if (typeof question !== 'string') return 'zh-CN';
    const text = question.slice(0, 800).normalize('NFKC');
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
    if (/\p{Script=Han}/u.test(text)) {
      return /[問關於進體聞檔腦預顯憶處儲備鏡轉這裡時麼註錄載組報贊鳴電還嗎會說評幀頁滿發現測遊網點開為個謝灣]/u.test(text) ? 'zh-Hant' : 'zh-CN';
    }
    return /[a-z]/i.test(text) ? 'en' : 'zh-CN';
  }

  function resolveDanmakuPage(pageKey, locale) {
    if (typeof pageKey !== 'string' || !Object.hasOwn(DANMAKU_PAGES, pageKey)) return null;
    locale = resolveDanmakuLocale(locale);
    if (pageKey === 'downloads' && locale === 'en') return null;
    const { href, label } = DANMAKU_PAGES[pageKey];
    // Do not add a path, query, fragment or return parameter to either origin.
    const [path, fragment] = href.startsWith('/') ? href.split('#') : [];
    return { href: path ? `${path}?lang=${locale}${fragment ? '#' + fragment : ''}` : href, label: label[locales[locale]] };
  }

  const LOCALIZED_SOURCE = /^\/api\/(content|dashboard|site-notices|sponsors|hardware-check)(?:\?lang=(?:zh-CN|zh-Hant|en|ja))?$/u;
  const EXACT_SOURCES = new Map([['/GTA6PC-PortTracker/api/downloads', 'downloads'], ['/GTA6PC-PortTracker/api/traffic', 'traffic'], ['/GTA6PC-PortTracker/api/music/playlist', 'music/playlist'],
    ['/GTA6PC-PortTracker/api/site-guide', 'site-guide'], ['/GTA6PC-PortTracker/api/site-maintenance', 'site-maintenance']]);
  const COMPONENT_ALIASES = Object.freeze({ language:'component.menu', music:'music', traffic:'traffic', groups:'groups',
    gameplay:'roadmap', timeline:'news', archive:'repos', notices:'announcements', catalog:'download-catalog', credits:'credits' });
  const GUIDE_PAGES = new Set(['home', 'about', 'config-check', 'roadmap', 'repos', 'groups', 'credits', 'obs', 'rss', 'feedback', 'mirror', 'announcements']);
  function localFactSource(value) {
    if (typeof value !== 'string' || value.length > 64) return null;
    const match = LOCALIZED_SOURCE.exec(value);
    return match?.[0] === value ? match[1] : EXACT_SOURCES.get(value) ?? null;
  }
  const ID = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
  const contentPages = Object.freeze({
    'site.about': 'about', 'site.mirror': 'mirror', 'account.login': 'login', 'account.register': 'register',
    'page.obs': 'obs', 'page.feedback': 'feedback', 'page.announcements': 'announcements',
  });
  const dashboardPages = Object.freeze({ 'page.news': 'news', 'page.repos': 'repos', 'page.rss': 'rss' });

  // Citation routing uses the combination of a recognized fact ID and public
  // source. Ignore all other fields (including any caller-supplied href).
  function pageForFact(fact) {
    if (!fact || typeof fact !== 'object' || !Object.hasOwn(fact, 'id') || !Object.hasOwn(fact, 'source')) return null;
    const { id, source } = fact;
    const route = localFactSource(source);
    if (typeof id !== 'string' || ID.exec(id)?.[0] !== id || !route) return null;
    switch (route) {
      case 'content':
        if (id.startsWith('guide.') && GUIDE_PAGES.has(id.slice(6))) return id.slice(6);
        if (id === 'countdown.summary') return 'countdown';
        if (Object.hasOwn(contentPages, id)) return contentPages[id];
        if (/^roadmap\..+/.test(id)) return 'roadmap';
        if (id === 'repo.cgbj' || id === 'repo.cgbj.performance') return 'repos';
        if (/^community\.groups?(?:[.-].+)?$/.test(id)) return 'groups';
        if (/^downloads\..+/.test(id)) return 'downloads';
        if (/^(?:cyberleek|announcement)\..+/.test(id)) return 'announcements';
        break;
      case 'dashboard':
        if (Object.hasOwn(dashboardPages, id)) return dashboardPages[id];
        if (/^news\..+/.test(id)) return 'news';
        if (/^(?:repo|archive)\..+/.test(id)) return 'repos';
        if (/^roadmap\..+/.test(id)) return 'roadmap';
        break;
      case 'site-notices':
        if (id === 'maintenance' || /^maintenance\..+/.test(id)) return 'announcements';
        break;
      case 'sponsors':
        if (id === 'community.credits' || id === 'community.credits-count') return 'credits';
        break;
      case 'hardware-check':
        if (/^hardware\..+/.test(id)) return 'config-check';
        break;
      case 'downloads':
        if (/^download-catalog\.(?:summary|file\.[a-f0-9]{12})$/u.test(id)) return 'download-catalog';
        break;
      case 'traffic':
        if (id === 'traffic.summary') return 'traffic';
        break;
      case 'music/playlist':
        if (id === 'music.summary') return 'music';
        break;
      case 'site-guide': {
        if (!id.startsWith('component.')) return null;
        const component = id.slice(10);
        if (Object.hasOwn(COMPONENT_ALIASES, component)) return COMPONENT_ALIASES[component];
        if (Object.hasOwn(DANMAKU_PAGES, id)) return id;
        break;
      }
      case 'site-maintenance':
        if (id === 'maintenance-public.summary' || /^maintenance-public\.entry\.[a-z][a-z0-9-]{1,40}$/u.test(id)) return 'maintenance';
        break;
    }
    return null;
  }

  const SEARCH_HOSTS = new Set([
    'rockstargames.com', 'www.rockstargames.com', 'support.rockstargames.com',
    'take2games.com', 'www.take2games.com', 'ir.take2games.com',
  ]);
  const INVALID_URL_TEXT = /[\s\\<>"`\p{Cc}\p{Cf}\p{Cs}]/u;
  // Check the raw authority as well: URL alone would silently normalize an
  // explicit default port, an empty userinfo section, or backslashes.
  function normalizeSearchSource(value) {
    if (typeof value !== 'string' || value.length > 1024 || INVALID_URL_TEXT.test(value)) return null;
    const authority = /^https:\/\/([a-z0-9.-]+)(?=[/?#]|$)/i.exec(value);
    const host = authority?.[1].toLowerCase();
    if (!SEARCH_HOSTS.has(host)) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== host || url.username || url.password || url.port) return null;
      const path = url.pathname;
      if (path.length > 768 || path.includes('//') || /%(?:25|2f|5c)/i.test(path) ||
        /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\\<>"`@?#]/u.test(decodeURIComponent(path))) return null;
      url.pathname = path.replace(/%[a-f\d]{2}/gi, hex => {
        const char = String.fromCharCode(parseInt(hex.slice(1), 16));
        return /^[a-z\d._~-]$/i.test(char) ? char : hex.toUpperCase();
      });
      url.search = '';
      url.hash = '';
      return url.href.length <= 1024 ? url.href : null;
    } catch { return null; }
  }

  function validLocalFactSource(id, source) {
    const route = localFactSource(source);
    if (!route || typeof id !== 'string') return false;
    // New data sources are not generic fact buckets. Bind each to its reviewed public fact family.
    return !EXACT_SOURCES.has(source) || pageForFact({ id, source }) !== null;
  }

  return Object.freeze({ DANMAKU_PAGES, resolveDanmakuLocale, resolveDanmakuPage, pageForFact, validLocalFactSource, normalizeSearchSource });
});
