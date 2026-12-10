(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  // Traditional Chinese is derived from the Simplified source with the site’s cn → tw converter.
  const configWords = {
    title: ["哦鲸鲸 Harness · 站长控制台","哦鯨鯨 Harness · 站長控制台","OhJingJing Harness · Owner console","哦鯨鯨 Harness · サイト管理コンソール"],
    checkingSession: ["正在验证站长会话","正在驗證站長會話","Checking the owner session","管理者セッションを確認中"],
    checkingSessionNote: ["验证通过后才会显示控制台数据。","驗證通過後才會顯示控制台數據。","Console data is shown after verification.","確認が完了するとコンソールのデータが表示されます。"],
    checkingFailed: ["暂时无法验证会话","暫時無法驗證會話","Could not verify the session","セッションを確認できませんでした"],
    accessDenied: ["无权访问控制台","無權訪問控制台","Access denied","コンソールへのアクセス権がありません"],
    accessDeniedNote: ["此账号当前不可访问哦鲸鲸控制台。","此賬號當前不可訪問哦鯨鯨控制台。","This account cannot access the owner console.","このアカウントでは管理コンソールを利用できません。"],
    loginNeeded: ["请登录站长账号","請登錄站長賬號","Sign in as site owner","サイト管理者としてログインしてください"],
    loginNeededNote: ["登录会话尚未建立或已失效。","登錄會話尚未建立或已失效。","Your session is missing or has expired.","ログインしていないか、セッションの有効期限が切れています。"],
    login: ["站长登录","站長登錄","Owner sign-in","サイト管理者ログイン"],
    retry: ["重试","重試","Try again","再試行"],
    logout: ["退出登录","退出登錄","Sign out","ログアウト"],
    brand: ["哦鲸鲸控制台","哦鯨鯨控制台","OhJingJing Console","哦鯨鯨コンソール"],
    skip: ["跳到主要内容","跳到主要內容","Skip to main content","本文へ移動"],
    navigation: ["Harness 控制台导航","Harness 控制台導航","Harness console navigation","Harness コンソールのナビゲーション"],
    tabs: ["控制台页面","控制台頁面","Console tabs","コンソールのタブ"],
    overviewTab: ["总览","總覽","Overview","概要"],
    replyTab: ["回复历史","回覆歷史","Reply history","返信履歴"],
    inspectionTab: ["巡检记录","巡檢記錄","Inspection log","巡回ログ"],
    settingsTab: ["AI 设置","AI 設置","AI settings","AI 設定"],
    linkRulesTab: ["链接规则","連結規則","Link rules","リンクルール"],
    linkRulesEyebrow: ["链接审核","連結審核","Link moderation","リンク審査"],
    linkRulesIntro: ["查看 AI 与人工维护的域名白名单和黑名单。规则仅匹配规范化域名；新增、移动和删除都会先确认，并在保存后重新读取。","查看 AI 與人工維護的網域白名單和黑名單。規則僅比對正規化網域；新增、移動和刪除都會先確認，並在儲存後重新讀取。","Review AI-managed and manually maintained domain allow and deny lists. Rules match normalized hostnames only. Add, move, and delete actions require confirmation and reload after saving.","AI と手動で管理するドメインの許可・拒否リストを確認します。ルールは正規化したホスト名だけに一致します。追加・移動・削除は確認後に実行し、保存後に再読み込みします。"],
    linkRulesRefresh: ["重新读取","重新讀取","Reload rules","ルールを再読み込み"],
    linkRulesHost: ["域名","網域","Domain","ドメイン"],
    linkRulesHostPlaceholder: ["example.com","example.com","example.com","example.com"],
    linkRulesAllowLabel: ["白名单域名","白名單網域","Allowed domains","許可ドメイン"],
    linkRulesDenyLabel: ["黑名单域名","黑名單網域","Blocked domains","拒否ドメイン"],
    linkRulesAlreadyPresent: ["此域名已在目标列表中。","此網域已在目標清單中。","This domain is already in the target list.","このドメインは対象のリストに登録済みです。"],
    linkRulesHostPlaceholder: ["example.com","example.com","example.com","example.com"],
    linkRulesAllowLabel: ["白名单域名","白名單網域","Allowed domains","許可ドメイン"],
    linkRulesDenyLabel: ["黑名单域名","黑名單網域","Blocked domains","拒否ドメイン"],
    linkRulesBucket: ["加入列表","加入清單","Add to list","追加先"],
    linkRulesAllow: ["白名单","白名單","Allow list","許可リスト"],
    linkRulesDeny: ["黑名单","黑名單","Deny list","拒否リスト"],
    linkRulesAdd: ["添加规则","新增規則","Add rule","ルールを追加"],
    linkRulesAllowHint: ["后续链接通过本地安全预检后可直接放行。","後續連結通過本機安全預檢後可直接放行。","Future links can pass after the local safety check.","今後のリンクはローカルの安全確認後に通過できます。"],
    linkRulesDenyHint: ["匹配域名会被拦截；黑名单优先于白名单。","符合的網域會被攔截；黑名單優先於白名單。","Matching domains are blocked; the deny list takes precedence.","一致するドメインはブロックされます。拒否リストが優先されます。"],
    linkRulesEmpty: ["此列表暂无域名。","此清單目前沒有網域。","No domains in this list.","このリストにドメインはありません。"],
    linkRulesSourceAi: ["来源：AI 审核","來源：AI 審核","Source: AI review","取得元：AI 審査"],
    linkRulesSourceManual: ["来源：人工维护","來源：人工維護","Source: manual","取得元：手動"],
    linkRulesCreated: ["加入时间：{time}","加入時間：{time}","Added: {time}","追加日時：{time}"],
    linkRulesUpdated: ["更新时间：{time}","更新時間：{time}","Updated: {time}","更新日時：{time}"],
    linkRulesMove: ["移至{bucket}","移至{bucket}","Move to {bucket}","{bucket}へ移動"],
    linkRulesDelete: ["删除","刪除","Delete","削除"],
    linkRulesConfirmAdd: ["确认将 {host} 添加到{bucket}？","確認將 {host} 新增至{bucket}？","Add {host} to the {bucket}?","{host} を{bucket}に追加しますか？"],
    linkRulesConfirmMove: ["确认将 {host} 从{from}移动到{to}？","確認將 {host} 從{from}移至{to}？","Move {host} from {from} to {to}?","{host} を{from}から{to}へ移動しますか？"],
    linkRulesConfirmDelete: ["确认从{bucket}删除 {host}？","確認從{bucket}刪除 {host}？","Remove {host} from the {bucket}?","{host} を{bucket}から削除しますか？"],
    linkRulesSaved: ["规则已保存并读回。","規則已儲存並讀回。","Rule saved and verified by reading it back.","ルールを保存し、再読み込みで確認しました。"],
    linkRulesConflict: ["规则已被其他操作更新，已重新读取；请检查列表后重试。","規則已被其他操作更新，已重新讀取；請檢查清單後重試。","Rules changed elsewhere and have been reloaded. Review the lists before retrying.","他の操作でルールが更新されたため再読み込みしました。リストを確認してから再試行してください。"],
    linkRulesReadbackFailed: ["保存请求已完成，但无法确认最新读回结果。请重新读取后再操作。","儲存請求已完成，但無法確認最新讀回結果。請重新讀取後再操作。","The save request completed, but the latest state could not be verified. Reload before making another change.","保存リクエストは完了しましたが、最新状態を確認できません。再読み込み後に操作してください。"],
    linkRulesReloaded: ["规则列表已更新。","規則清單已更新。","Rule lists updated.","ルールリストを更新しました。"],
    linkRulesInvalidHost: ["请输入不含协议、端口或路径的公网域名。","請輸入不含通訊協定、連接埠或路徑的公用網域。","Enter a public hostname without a scheme, port, or path.","プロトコル・ポート・パスを含まない公開ホスト名を入力してください。"],
    linkRulesDateInvalid: ["时间不可用","時間無法使用","Time unavailable","時刻を表示できません"],
    error_invalid_link_rule: ["域名格式无效或规则请求不完整。","網域格式無效或規則請求不完整。","Invalid hostname or incomplete rule request.","ホスト名が無効か、ルールのリクエストが不完全です。"],
    error_link_rules_etag_mismatch: ["规则已被其他操作修改，正在重新读取。","規則已被其他操作修改，正在重新讀取。","Rules were changed elsewhere. Reloading the latest version.","他の操作でルールが変更されました。最新状態を再読み込みします。"],
    error_link_rules_unavailable: ["规则暂时无法读取或保存。","規則目前無法讀取或儲存。","Rules can’t be read or saved right now.","現在、ルールを読み込みまたは保存できません。"],
    overviewEyebrow: ["运行状态","運行狀態","Runtime status","稼働状況"],
    overviewIntro: ["分别查看巡检与回复的排队、预算和耗时。","分別查看巡檢與回覆的排隊、預算和耗時。","See queue depth, request limits, and processing times for inspection and replies.","巡回と返信それぞれの待機件数、リクエスト上限、処理時間を確認できます。"],
    refreshStatus: ["更新状态","更新狀態","Refresh status","状態を更新"],
    replyIntro: ["查看处理结果、分阶段耗时和尚在公开历史中的问答。时间均为北京时间。","查看處理結果、分階段耗時和尚在公開歷史中的問答。時間均為北京時間。","See results, timing by stage, and questions and replies still in the public history. All times are Beijing time.","処理結果、段階別の所要時間、公開履歴に残っている質問と返信を確認できます。時刻はすべて北京時間です。"],
    inspectionIntro: ["失败也包含仅下架、未禁言的记录。模拟复跑不会发布弹幕或执行处罚。时间均为北京时间。","失敗也包含僅下架、未禁言的記錄。模擬復跑不會發布彈幕或執行處罰。時間均為北京時間。","Failed also covers removals without a mute. Simulated reruns do not post danmaku or apply penalties. All times are Beijing time.","失敗には、弾幕を削除しただけで投稿禁止にしていない記録も含まれます。シミュレーションでは投稿や処分は行いません。時刻はすべて北京時間です。"],
    settingsEyebrow: ["配置管理","配置管理","Configuration","構成管理"],
    settingsIntro: ["巡检和回复分别保存。需要测试时，测试通过后才能保存。","巡檢和回覆分別保存。需要測試時，測試通過後才能保存。","Save inspection and reply settings separately. If a test is required, it must pass before you save.","巡回と返信の設定は個別に保存します。テストが必要な場合は、合格してから保存してください。"],
    retryLoad: ["重试读取","重試讀取","Retry loading","読み込みを再試行"],
    reloadLane: ["重新读取此通道","重新讀取此通道","Reload this channel","このチャンネルを再読み込み"],
    customUnavailable: ["当前服务尚不支持自定义提供方。","當前服務尚不支持自定義提供方。","The current service does not support custom providers.","現在のサービスはカスタム提供元に対応していません。"],
    presetProfiles: ["预设提供方与密钥状态","預設提供方與密鑰狀態","Preset providers and key status","既定の提供元とキーの状態"],
    presetNote: ["预设中转由部署端管理。自定义端点和密钥状态显示在各通道卡片中，已保存的密钥不会回显。","預設中轉由部署端管理。自定義端點和密鑰狀態顯示在各通道卡片中，已保存的密鑰不會回顯。","Preset relays are managed at deployment. Custom endpoints and key status are shown per channel. Saved keys are never displayed.","既定の中継先はデプロイ側で管理します。カスタムの URL とキーの状態は各チャンネルに表示し、保存済みのキーは表示しません。"],
    relayEmpty: ["暂无已批准的中转站。","暫無已批准的中轉站。","No approved relays.","承認済みの中継先はありません。"],
    inspectionLane: ["巡检通道","巡檢通道","Inspection channel","巡回チャンネル"],
    replyLane: ["回复通道","回覆通道","Reply channel","返信チャンネル"],
    current: ["当前使用：{profile}","當前使用：{profile}","In use: {profile}","使用中：{profile}"],
    off: ["已停用","已停用","Disabled","無効"],
    enable: ["启用通道","啟用通道","Enable channel","チャンネルを有効にする"],
    provider: ["提供方","提供方","Provider","提供元"],
    profileDsh: ["现有 DSH（兼容）","現有 DSH（兼容）","Existing DSH (compatibility)","既存の DSH（互換）"],
    profileDeepseek: ["DeepSeek 直连","DeepSeek 直連","DeepSeek (direct)","DeepSeek（直接接続）"],
    profileCustom: ["自定义（OpenAI 兼容）","自定義（OpenAI 兼容）","Custom (OpenAI-compatible)","カスタム（OpenAI 互換）"],
    missingProfile: ["原提供方不可用","原提供方不可用","Previous provider unavailable","以前の提供元は使用できません"],
    configured: ["密钥已配置","密鑰已配置","Key configured","キー設定済み"],
    notConfigured: ["未配置密钥","未配置密鑰","No key configured","キー未設定"],
    customScope: ["自定义地址和密钥仅用于此通道。","自定義地址和密鑰僅用於此通道。","This endpoint and key are used only by this channel.","この URL とキーはこのチャンネル専用です。"],
    removeKey: ["保存为其他提供方时，将删除本通道的自定义密钥。","保存為其他提供方時，將刪除本通道的自定義密鑰。","Saving a different provider deletes this channel’s custom key.","別の提供元で保存すると、このチャンネルのカスタムキーが削除されます。"],
    model: ["模型 ID","模型 ID","Model ID","モデル ID"],
    modelPlaceholder: ["填写模型 ID","填寫模型 ID","Enter a model ID","モデル ID を入力"],
    dshNote: ["DSH 使用桥接端的模型，不在此处填写。","DSH 使用橋接端的模型，不在此處填寫。","DSH uses the model set by the bridge.","DSH はブリッジ側で設定したモデルを使用します。"],
    endpoint: ["API Base URL","API Base URL","API Base URL","API ベース URL"],
    apiKey: ["API 密钥","API 密鑰","API key","API キー"],
    reuseKey: ["留空则沿用此端点的已保存密钥；填写新值可更换。","留空則沿用此端點的已保存密鑰；填寫新值可更換。","Leave blank to keep the saved key for this endpoint. Enter a new key to replace it.","空欄ならこの URL の保存済みキーを再利用します。変更する場合は新しいキーを入力してください。"],
    endpointChanged: ["端点已更改，请为新端点重新输入密钥。","端點已更改，請為新端點重新輸入密鑰。","The endpoint changed. Enter the key for the new endpoint.","URL が変わりました。新しい URL 用のキーを入力してください。"],
    newKey: ["新密钥将在保存时写入，之后不会回显。","新密鑰將在保存時寫入，之後不會回顯。","The new key will be stored on save and won’t be shown again.","保存すると新しいキーが登録され、以後は表示されません。"],
    customTrust: ["只选你信任、可接收弹幕和站点公开资料的提供方。保存无需重新部署；运行失败时不会自动改用其他提供方。","只選你信任、可接收彈幕和站點公開資料的提供方。保存無需重新部署；運行失敗時不會自動改用其他提供方。","Only use providers you trust with danmaku messages and public site data. No redeploy is needed, and a failure won’t switch providers automatically.","弾幕コメントやサイトの公開情報を預けてもよい、信頼できる提供元だけを選んでください。再デプロイは不要で、障害時に別の提供元へ自動で切り替わることはありません。"],
    advanced: ["超时、并发与预算","超時、併發與預算","Timeout, concurrency and budget","タイムアウト・同時実行・上限"],
    timeoutLabel: ["超时（毫秒）","超時（毫秒）","Timeout (ms)","タイムアウト（ms）"],
    concurrency: ["并发数","併發數","Concurrent requests","同時実行数"],
    budget: ["每分钟上限","每分鐘上限","Requests per minute","1 分あたりの上限"],
    fifo: ["回复按入队顺序依次处理。","回覆按入隊順序依次處理。","Replies are processed in the order they arrive.","返信は受け付け順に処理されます。"],
    test: ["测试配置","測試配置","Test settings","設定をテスト"],
    laneTestNeeded: ["此通道需先测试。","此通道需先測試。","Test this channel before saving.","保存前にこのチャンネルをテストしてください。"],
    testing: ["正在测试连接和合成任务…","正在測試連接和合成任務…","Testing the connection and a synthetic task…","接続とサンプルタスクをテスト中…"],
    passed: ["测试通过 · {elapsed}","測試通過 · {elapsed}","Test passed · {elapsed}","テスト合格 · {elapsed}"],
    testChanged: ["测试期间设置已更改，请重新测试。","測試期間設置已更改，請重新測試。","Settings changed during the test. Test again.","テスト中に設定が変わりました。もう一度テストしてください。"],
    testExpired: ["测试已过期，请重新测试。","測試已過期，請重新測試。","The test has expired. Test again.","テストの有効期限が切れました。もう一度テストしてください。"],
    seconds: ["{value} 秒","{value} 秒","{value} s","{value} 秒"],
    loading: ["正在读取配置…","正在讀取配置…","Reading settings…","設定を読み込み中…"],
    saveLane: ["保存此通道","保存此通道","Save this channel","このチャンネルを保存"],
    saving: ["正在保存…","正在保存…","Saving…","保存中…"],
    saved: ["此通道已保存。","此通道已保存。","Channel saved.","このチャンネルを保存しました。"],
    reloaded: ["已读取此通道的最新设置。","已讀取此通道的最新設定。","Latest settings loaded for this channel.","このチャンネルの最新設定を読み込みました。"],
    error_invalid_settings: ["配置格式有误，请检查字段。","配置格式有誤，請檢查字段。","Invalid settings. Check the fields.","設定の形式が正しくありません。入力欄を確認してください。"],
    error_invalid_endpoint: ["请输入有效的 HTTPS API 基址，不要附带账号、密码、查询参数或片段。","請輸入有效的 HTTPS API 基址，不要附帶賬號、密碼、查詢參數或片段。","Enter a valid HTTPS API base URL without credentials, a query, or a fragment.","認証情報・クエリ・フラグメントを含まない有効な HTTPS API ベース URL を入力してください。"],
    error_key_required: ["请输入此端点的 API 密钥。","請輸入此端點的 API 密鑰。","Enter an API key for this endpoint.","この URL 用の API キーを入力してください。"],
    error_test_required: ["请先测试修改后的通道配置，测试有效期为 5 分钟。","請先測試修改後的通道配置，測試有效期為 5 分鐘。","Test the changed channel settings first. Tests are valid for five minutes.","変更したチャンネルを先にテストしてください。テストの有効期間は 5 分です。"],
    error_inspection_test_required: ["启用回复前，请先测试已保存的巡检配置。如果巡检也有改动，请先测试并保存巡检。","啟用回覆前，請先測試已保存的巡檢設定。如果巡檢也有變更，請先測試並保存巡檢。","Before enabling replies, test the saved inspection settings. If you edited inspection, test and save it first.","返信を有効にする前に、保存済みの巡回設定をテストしてください。巡回設定も変更した場合は、先にテストして保存してください。"],
    error_settings_changed: ["此通道的版本已变更。请先记下要保留的改动；重新读取会替换此通道的草稿。","此通道的版本已變更。請先記下要保留的變更；重新讀取會取代此通道的草稿。","This channel’s version has changed. Note any edits you want to keep; reloading replaces this channel’s draft.","このチャンネルのバージョンが変わりました。残したい変更は書き留めてください。再読み込みすると、このチャンネルの下書きが置き換わります。"],
    error_unknown_profile: ["当前提供方不可用，请重新选择。","當前提供方不可用，請重新選擇。","This provider is unavailable. Choose another.","この提供元は利用できません。選び直してください。"],
    error_not_configured: ["没有配置专用密钥或所需模型。","沒有配置專用密鑰或所需模型。","The required key or model is not configured.","必要なキーまたはモデルが設定されていません。"],
    error_model_unavailable: ["提供方没有返回该模型。","提供方沒有返回該模型。","The provider did not list this model.","提供元からこのモデルが返されませんでした。"],
    error_test_result_invalid: ["合成测试没有返回可验证的结果。","合成測試沒有返回可驗證的結果。","The synthetic test did not return a verifiable result.","サンプルテストで検証可能な結果が得られませんでした。"],
    error_rate_limited: ["上游或通道限流。","上游或通道限流。","The provider or channel is rate-limited.","提供元またはチャンネルでレート制限がかかりました。"],
    error_budget_exhausted: ["本分钟通道预算已用完。","本分鐘通道預算已用完。","This channel has reached its per-minute limit.","チャンネルが 1 分あたりの上限に達しました。"],
    error_unauthorized: ["上游认证失败。","上游認證失敗。","The provider rejected authentication.","提供元での認証に失敗しました。"],
    error_insufficient_balance: ["上游账户余额不足。","上游賬戶餘額不足。","The provider account has insufficient balance.","提供元のアカウント残高が不足しています。"],
    error_invalid_response: ["上游返回格式不兼容。","上游返回格式不兼容。","The provider returned an incompatible response.","提供元の応答形式に互換性がありません。"],
    error_invalid_result: ["模型输出未通过校验。","模型輸出未通過校驗。","The model output did not pass validation.","モデルの出力が検証に合格しませんでした。"],
    error_timeout: ["等待超时。","等待超時。","The request timed out.","リクエストがタイムアウトしました。"],
    error_review_timeout: ["巡检结果超时。","巡檢結果超時。","The inspection result timed out.","巡回結果の待機がタイムアウトしました。"],
    error_not_ready: ["服务尚未就绪。","服務尚未就緒。","The service is not ready.","サービスの準備ができていません。"],
    error_provider_unsupported: ["提供方不支持该任务。","提供方不支持該任務。","This provider does not support the task.","この提供元はタスクに対応していません。"],
    error_test_busy: ["测试暂时不可用，请稍后再试。","測試暫時不可用，請稍後再試。","Testing is busy. Try again shortly.","テストを実行できません。少し待ってから再試行してください。"],
    error_settings_unavailable: ["暂时无法读取或保存设置。","暫時無法讀取或保存設置。","Settings can’t be read or saved right now.","現在、設定を読み込みまたは保存できません。"],
    error_unavailable: ["服务暂时没有响应。","服務暫時沒有響應。","The service is temporarily unavailable.","サービスに一時的に接続できません。"],
    // History labels and outcomes are deliberately separate for the two channels.
    historyFilters: ["筛选记录","篩選記錄","Filter records","記録を絞り込み"],
    historyStatus: ["状态","狀態","Status","状態"],
    historyAllStates: ["所有状态","所有狀態","All statuses","すべての状態"],
    historyLocale: ["语言","語言","Language","言語"],
    historyAllLocales: ["所有语言","所有語言","All languages","すべての言語"],
    historyId: ["记录 ID","記錄 ID","Record ID","記録 ID"],
    historyExactId: ["输入完整 ID","輸入完整 ID","Enter the full ID","完全な ID を入力"],
    historyApply: ["筛选","篩選","Filter","絞り込む"],
    historyClear: ["清除","清除","Clear","クリア"],
    historyList: ["记录列表","記錄清單","Records","記録一覧"],
    historyMore: ["加载更早记录","載入更早記錄","Load older records","以前の記録を読み込む"],
    historyLoading: ["正在读取记录…","正在讀取記錄…","Loading records…","記録を読み込み中…"],
    historyEmpty: ["暂无匹配记录。","暫無符合的記錄。","No matching records.","一致する記録がありません。"],
    historyMoreMatches: ["这批没有匹配记录，还可查看更早记录。","這批沒有符合的記錄，還可查看更早記錄。","No matches in this batch. Older records are available.","この範囲に一致する記録はありません。以前の記録も確認できます。"],
    historyNoOlder: ["没有更早的匹配记录。","沒有更早的符合記錄。","No older matching records.","これより前に一致する記録はありません。"],
    inspectionAllowed: ["放行","放行","Allowed","通過"],
    inspectionMuted: ["禁言","禁言","Muted","投稿禁止"],
    inspectionFailed: ["失败","失敗","Failed","失敗"],
    replyReplied: ["已回复","已回覆","Replied","返信済み"],
    replyNotReplied: ["未回复","未回覆","Not replied","未返信"],
    replyError: ["错误","錯誤","Error","エラー"],
    historyTask: ["处理任务","處理任務","Task","処理タスク"],
    historyMention: ["弹幕回复","彈幕回覆","Danmaku reply","弾幕への返信"],
    historyInputCheck: ["回复前审核","回覆前審核","Pre-reply check","返信前の確認"],
    historyCadence: ["周期巡检","週期巡檢","Scheduled inspection","定期巡回"],
    historyBatch: ["批次巡检","批次巡檢","Batch inspection","一括巡回"],
    historyPriority: ["优先巡检","優先巡檢","Priority inspection","優先巡回"],
    historyLongDigits: ["长数字检查","長數字檢查","Long number check","長い数値の確認"],
    historyVariant: ["变体检查","變體檢查","Variant check","表記ゆれの確認"],
    historyLink: ["链接验证","連結驗證","Link check","リンク確認"],
    historyReport: ["举报复核","檢舉複核","Report review","通報の確認"],
    historyManual: ["手动操作","手動操作","Manual action","手動操作"],
    historySeconds: ["{value} 秒","{value} 秒","{value} s","{value} 秒"],
    historyTimings: ["排队 {queue} · 首次输出 {first} · 总计 {total}","排隊 {queue} · 首次輸出 {first} · 總計 {total}","Queue {queue} · First output {first} · Total {total}","待機 {queue}・最初の出力 {first}・合計 {total}"],
    historyQuestion: ["问题","問題","Question","質問"],
    historyAnswer: ["回复","回覆","Reply","返信"],
    historyCitations: ["公开引用：{sources}","公開引用：{sources}","Public sources: {sources}","公開情報源：{sources}"],
    historyDetails: ["请求详情","請求詳情","Request details","リクエストの詳細"],
    historyRequestId: ["关联请求 ID","關聯請求 ID","Related request ID","関連リクエスト ID"],
    historyMessageId: ["弹幕 ID","彈幕 ID","Danmaku ID","弾幕 ID"],
    historyReason: ["原因：{reason}","原因：{reason}","Reason: {reason}","理由：{reason}"],
    historyAction: ["处置结果","處置結果","Action taken","処分結果"],
    historyActionMuteMinutes: ["已禁言 {minutes} 分钟。","已禁言 {minutes} 分鐘。","Muted for {minutes} min.","{minutes} 分間の投稿禁止。"],
    historyActionMuted: ["已禁言，记录未提供禁言时长。","已禁言，記錄未提供禁言時長。","Muted; the record does not include the duration.","投稿禁止にしました。この記録では禁止期間を確認できません。"],
    historyActionRemoved: ["只下架弹幕，未执行禁言。","只下架彈幕，未執行禁言。","The danmaku was removed; no mute was applied.","弾幕のみ削除しました。投稿禁止にはしていません。"],
    historyActionUnconfirmed: ["未记录已执行的处罚。","未記錄已執行的處罰。","No applied penalty is recorded.","処分を実施した記録はありません。"],
    historyOriginal: ["原弹幕","原彈幕","Original danmaku","元の弾幕"],
    historyOriginalUnavailable: ["此记录未提供可查看的原文。","此記錄未提供可查看的原文。","No original text is available for this record.","この記録では元の本文を確認できません。"],
    historyReplyCancelled: ["回复任务已取消，未记录取消原因。","回覆任務已取消，未記錄取消原因。","The reply was canceled. No cancellation reason was recorded.","返信が取り消されました。取り消し理由は記録されていません。"],
    historyReplySkipped: ["回复没有发布，未记录具体原因。","回覆沒有發布，未記錄具體原因。","No reply was posted. No specific reason was recorded.","返信は投稿されませんでした。詳しい理由は記録されていません。"],
    historyReplyFailed: ["回复处理失败，未记录具体原因。","回覆處理失敗，未記錄具體原因。","The reply failed. No specific reason was recorded.","返信の処理に失敗しました。詳しい理由は記録されていません。"],
    historyReplyUnknown: ["记录没有可识别的回复结果。","記錄沒有可識別的回覆結果。","The record has no recognized reply outcome.","この記録の返信結果を判別できません。"],
    historyInspectionRejected: ["弹幕未获放行。","彈幕未獲放行。","The inspection did not allow the danmaku.","巡回で弾幕は通過しませんでした。"],
    historyInspectionReview: ["本次巡检未能直接放行，需复核。","本次巡檢未能直接放行，需複核。","The inspection did not clear the danmaku; review was needed.","巡回では弾幕を通過させられず、再確認が必要でした。"],
    historyInspectionCancelled: ["巡检已取消，未记录取消原因。","巡檢已取消，未記錄取消原因。","The inspection was canceled. No reason was recorded.","巡回が取り消されました。理由は記録されていません。"],
    historyInspectionFailed: ["未取得放行结果，记录未说明具体原因。","未取得放行結果，記錄未說明具體原因。","No allow decision was obtained. No specific reason was recorded.","通過の結果が得られませんでした。詳しい理由は記録されていません。"],
    historyRecheck: ["隔离复跑","隔離復跑","Simulate again","再シミュレーション"],
    historyRechecking: ["正在模拟复跑…","正在模擬復跑…","Running simulation…","シミュレーション中…"],
    historySimAllowed: ["模拟结果：可放行，未执行处置。","模擬結果：可放行，未執行處置。","Simulation: would allow. No action was taken.","シミュレーション：通過。処分は行っていません。"],
    historySimReview: ["模拟结果：需复核，未执行处置。","模擬結果：需複核，未執行處置。","Simulation: would require review. No action was taken.","シミュレーション：要確認。処分は行っていません。"],
    historySimRejected: ["模拟结果：未通过，未执行处置。","模擬結果：未通過，未執行處置。","Simulation: would not pass. No action was taken.","シミュレーション：不通過。処分は行っていません。"],
    error_queue_full: ["回复队列已满。","回覆佇列已滿。","The reply queue is full.","返信の待ち行列がいっぱいです。"],
    error_input_review: ["原弹幕未通过回复前审核。","原彈幕未通過回覆前審核。","The danmaku did not pass the pre-reply check.","弾幕が返信前の確認を通過しませんでした。"],
    error_publish_rejected: ["回复未通过站点发布检查。","回覆未通過站點發布檢查。","The reply did not pass the site's publishing checks.","返信がサイトの公開チェックを通過しませんでした。"],
    error_publish_failed: ["站点未能发布回复。","站點未能發布回覆。","The site could not publish the reply.","サイトで返信を投稿できませんでした。"],
    error_no_output: ["模型未返回可用输出。","模型未回傳可用輸出。","The model returned no usable output.","モデルから利用できる出力がありませんでした。"],
    error_aborted: ["处理已中止。","處理已中止。","Processing was aborted.","処理が中断されました。"],
    error_channel_disabled: ["处理通道未启用。","處理通道未啟用。","The processing channel is disabled.","処理チャンネルが無効です。"],
    error_duplicate: ["这是重复请求。","這是重複請求。","This was a duplicate request.","リクエストが重複していました。"],
    error_transport_error: ["与模型服务的通信失败。","與模型服務的通訊失敗。","Communication with the model service failed.","モデルのサービスと通信できませんでした。"],
    error_upstream_rejected: ["提供方拒绝了请求。","提供方拒絕了請求。","The provider rejected the request.","提供元がリクエストを拒否しました。"],
    error_word_filter: ["内容未通过站点词库检查。","內容未通過站點詞庫檢查。","The content did not pass the site's word filter.","内容がサイトの用語フィルターを通過しませんでした。"],
    error_unsafe_link: ["链接未通过站点安全规则。","連結未通過站點安全規則。","The link did not pass the site's safety checks.","リンクがサイトの安全性チェックを通過しませんでした。"],
    error_sample_unavailable: ["该弹幕已不能从公开历史读取，无法复跑。","該彈幕已不能從公開歷史讀取，無法復跑。","The danmaku is no longer available from public history and cannot be rerun.","公開履歴から弾幕を取得できないため、再実行できません。"],
    error_gateway_unhealthy: ["模型网关未就绪。","模型閘道未就緒。","The model gateway is not ready.","モデルのゲートウェイが準備できていません。"],
    error_http_error: ["模型服务返回了 HTTP 错误。","模型服務傳回了 HTTP 錯誤。","The model service returned an HTTP error.","モデルのサービスから HTTP エラーが返されました。"],
    error_invalid_config: ["模型通道配置无效。","模型通道設定無效。","The model channel settings are invalid.","モデルのチャンネル設定が無効です。"],
    error_invalid_input: ["请求输入无效。","請求輸入無效。","The request input was invalid.","リクエストの入力が無効です。"],
    error_not_accepted: ["服务未接收本次请求。","服務未接收本次請求。","The service did not accept the request.","サービスがリクエストを受け付けませんでした。"],
    error_out_of_scope: ["问题超出回复范围。","問題超出回覆範圍。","The question was outside the scope of replies.","質問は返信の対象外でした。"],
    error_response_too_large: ["模型返回的内容超出大小限制。","模型傳回的內容超出大小限制。","The model response exceeded the size limit.","モデルの応答がサイズ上限を超えました。"],
    error_rpc_failed: ["处理服务调用失败。","處理服務呼叫失敗。","The request to the processing service failed.","処理サービスの呼び出しに失敗しました。"],
    error_ticket_expired: ["处理任务已过期。","處理任務已過期。","The processing task expired.","処理タスクの有効期限が切れました。"],
    error_turn_failed: ["模型未能完成本轮处理。","模型未能完成本輪處理。","The model did not complete this turn.","モデルがこの回の処理を完了できませんでした。"],
    error_wait_before_retry: ["服务要求稍后重试。","服務要求稍後重試。","The service asked to retry later.","サービスが後での再試行を要求しました。"],
    error_link_preflight: ["链接未通过预检。","連結未通過預檢。","The link did not pass the initial check.","リンクが事前確認を通過しませんでした。"],
    historyOtherReason: ["未提供可识别的原因（{code}）。","未提供可識別的原因（{code}）。","No readable reason was provided ({code}).","詳しい理由を判別できません（{code}）。"],
  };
  const localeIndex = { 'zh-CN': 0, 'zh-Hant': 1, en: 2, ja: 3 };
  const siteI18n = window.SiteI18n;
  const sharedConfigKeys = { skip: 'pages.shared.skip', retry: 'pages.shared.retry' };
  function configLocale() {
    if (Object.hasOwn(localeIndex, siteI18n?.locale)) return siteI18n.locale;
    // The private console must still work if shared assets cannot be loaded.
    const override = new URLSearchParams(location.search).get('lang');
    if (Object.hasOwn(localeIndex, override)) return override;
    for (const tag of [...(navigator.languages ?? []), navigator.language]) {
      if (!tag) continue;
      let parsed;
      try { parsed = new Intl.Locale(tag); } catch { continue; }
      const { language, script, region } = parsed;
      if (language === 'en' || language === 'ja') return language;
      if (language !== 'zh' && language !== 'yue') continue;
      if (script === 'Hans') return 'zh-CN';
      return script === 'Hant' || ['TW', 'HK', 'MO'].includes(region) || (language === 'yue' && !region) ? 'zh-Hant' : 'zh-CN';
    }
    return 'zh-CN';
  }
  const locale = configLocale();
  const useSiteI18n = siteI18n?.locale === locale && typeof siteI18n.register === 'function' && typeof siteI18n.t === 'function';
  if (useSiteI18n) {
    const hasConverter = typeof window.OpenCC?.Converter === 'function';
    siteI18n.register(Object.fromEntries(Object.entries(configWords)
      .filter(([key]) => !Object.hasOwn(sharedConfigKeys, key))
      .map(([key, [, traditional, en, ja]]) => [`pages.harness.${key}`, [en, ja, hasConverter ? undefined : traditional]])));
  }
  function t(key, values) {
    const words = configWords[key];
    if (useSiteI18n) return siteI18n.t(sharedConfigKeys[key] ?? `pages.harness.${key}`, words[0], values);
    const value = words[localeIndex[locale]];
    return values ? value.replace(/\{(\w+)\}/gu, (text, name) => Object.hasOwn(values, name) ? String(values[name]) : text) : value;
  }
  function localizeConfig(root) {
    for (const node of $$('[data-config-text]', root)) node.textContent = t(node.dataset.configText);
    for (const node of $$('[data-config-label]', root)) node.setAttribute('aria-label', t(node.dataset.configLabel));
    for (const node of $$('[data-config-placeholder]', root)) node.placeholder = t(node.dataset.configPlaceholder);
  }
  function configErrorText(code) {
    const key = `error_${code}`;
    return t(Object.hasOwn(configWords, key) ? key : 'error_unavailable');
  }
  document.documentElement.lang = locale;
  document.title = t('title');
  localizeConfig(document);
  // navigation.js resolves data-site-path first; the shared URL helper handles only same-origin links.
  if (Object.hasOwn(localeIndex, siteI18n?.preference)) {
    for (const link of $$('.site-topbar [data-site-path], #siteMenu [data-site-path]')) {
      const target = new URL(link.href);
      if (target.origin === location.origin) continue;
      target.searchParams.set('lang', siteI18n.preference);
      link.href = target.href;
    }
  }
  const channels = { inspection: '巡检', reply: '回复' };
  const historyStates = {
    inspection: { allowed: ['inspectionAllowed', 'success'], muted: ['inspectionMuted', 'warning'], failed: ['inspectionFailed', 'error'] },
    reply: { replied: ['replyReplied', 'success'], not_replied: ['replyNotReplied', 'warning'], error: ['replyError', 'error'] },
  };
  const historyTriggers = {
    mention: 'historyMention', mention_input: 'historyInputCheck', input_check: 'historyInputCheck', input_review: 'historyInputCheck',
    cadence: 'historyCadence', batch: 'historyBatch', priority: 'historyPriority', long_digits: 'historyLongDigits',
    variant: 'historyVariant', link: 'historyLink', report: 'historyReport', manual: 'historyManual',
  };
  const historyLanguages = { 'zh-CN': '简体中文', 'zh-Hant': '繁體中文', en: 'English', ja: '日本語' };
  const formatTime = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const decimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const number = v => Number.isFinite(v) && v >= 0 ? Math.round(v) : '—';
  const duration = v => Number.isFinite(v) && v >= 0 ? (v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} 秒`) : '—';
  const historyDuration = v => Number.isFinite(v) && v >= 0 ? (v < 1000 ? `${Math.round(v)} ms` : t('historySeconds', { value: decimal.format(v / 1000) })) : '—';
  const validReasonCode = code => typeof code === 'string' && /^[a-z][a-z0-9_]{0,39}$/u.test(code);
  function historyReason(code, fallback) {
    if (!validReasonCode(code)) return t(fallback);
    const key = `error_${code}`;
    return Object.hasOwn(configWords, key) ? t(key) : t('historyOtherReason', { code });
  }
  const newEl = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = String(text); if (className) node.className = className; return node; };
  const feedback = (node, message = '', mode = '') => { node.textContent = message; node.hidden = !message; node.dataset.tone = mode || 'info'; };
  let authenticated = false, tab = 'overview', configLoading = false, locked = false, linkRulesLoading = false;
  const cachedHistory = new Map();
  const laneRows = new Map();
  let linkRulesEtag = '';
  let linkRulesData = null;
  class ApiError extends Error {
    constructor(status, code) {
      const safeCode = validReasonCode(code) ? code : 'unavailable';
      super(historyReason(safeCode, 'error_unavailable'));
      this.status = status;
      this.code = safeCode;
    }
  }
  async function api(route, { method = 'GET', body, etag, session = false } = {}) {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 40000);
    try {
      const request = fetch(`/api/harness/${route}`, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: ctrl.signal,
        headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(etag && { 'If-Match': etag }) },
        ...(body !== undefined && { body: JSON.stringify(body) }) });
      body = undefined;
      const r = await request;
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        if (!session && [401, 403].includes(r.status)) revoke(r.status);
        throw new ApiError(r.status, data?.code);
      }
      return { data, etag: r.headers.get('ETag') };
    } finally { clearTimeout(timeout); }
  }
  function showConsole(ready) {
    $('#console').hidden = !ready;
    $('#access').hidden = ready;
    $('.skip-link').setAttribute('href', ready ? '#main' : '#access-title');
  }
  function revoke(status) {
    clearDraftKeys();
    authenticated = false; locked = true; laneRows.clear(); cachedHistory.clear();
    for (const id of ['#status-cards','#history-reply','#history-inspection','#config-lanes','#config-profiles','#link-allow-list','#link-deny-list']) $(id).replaceChildren();
    linkRulesData = null; linkRulesEtag = '';
    showConsole(false);
    $('#access-title').textContent = t(status === 403 ? 'accessDenied' : 'loginNeeded');
    $('#access-note').textContent = t(status === 403 ? 'accessDeniedNote' : 'loginNeededNote');
    $('#login-link').hidden = false; $('#access-retry').hidden = true;
    $('#access-title').focus();
  }
  async function establish() {
    try {
      const { data } = await api('session', { session: true });
      if (!data?.authenticated) return revoke(401);
      if (data.account?.role !== 'owner') return revoke(403);
      locked = false; authenticated = true; showConsole(true);
      for (const channel of Object.keys(channels)) initHistory(channel);
      select(tab);
    } catch (error) {
      if ([401,403].includes(error.status)) return revoke(error.status);
      $('#access-title').textContent = t('checkingFailed');
      $('#access-note').textContent = configErrorText('unavailable'); $('#access-retry').hidden = false; $('#login-link').hidden = false;
    }
  }
  function select(next) {
    if (!authenticated || !['overview','inspection','reply','config','link-rules'].includes(next)) return;
    if (tab === 'config' && next !== tab && clearDraftKeys()) refreshButtons();
    tab = next;
    $$('.console-tabs [role="tab"]').forEach(button => {
      const on = button.id === `tab-${next}`; button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      panel.inert = !on; clearTimeout(panel._hideTimer);
      panel.classList.remove('is-entering','is-leaving');
      if(on){panel.hidden=false;panel.classList.add('is-entering');}
      else if(!panel.hidden){panel.classList.add('is-leaving');panel._hideTimer=setTimeout(()=>{if(panel.inert)panel.hidden=true;},matchMedia('(prefers-reduced-motion: reduce)').matches?0:150);}
    });
    if (next === 'overview') void loadStatus();
    else if (next === 'config') {
      if (laneRows.size) refreshButtons();
      else void loadConfig();
    }
    else if (next === 'link-rules' && !linkRulesData) void loadLinkRules();
    else if (channels[next] && !cachedHistory.get(next)?.loaded) void loadHistory(next);
  }
  function validLinkRulesSnapshot(data, etag) {
    if (!data || !Array.isArray(data.allow) || !Array.isArray(data.deny) || typeof etag !== 'string' || !etag) return false;
    return [...data.allow, ...data.deny].every(rule => rule && typeof rule.host === 'string' &&
      ['ai', 'manual'].includes(rule.source) && typeof rule.createdAt === 'string' && Number.isFinite(Date.parse(rule.createdAt)) &&
      typeof rule.updatedAt === 'string' && Number.isFinite(Date.parse(rule.updatedAt)));
  }
  const linkRuleTime = value => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(date) : t('linkRulesDateInvalid');
  };
  function linkRuleBucketName(bucket) { return t(bucket === 'allow' ? 'linkRulesAllow' : 'linkRulesDeny'); }
  async function renderLinkRules() {
    if (!linkRulesData) return;
    for (const bucket of ['allow', 'deny']) {
      const list = $(`#link-${bucket}-list`), rules = linkRulesData[bucket];
      list.setAttribute('aria-label', t(bucket === 'allow' ? 'linkRulesAllowLabel' : 'linkRulesDenyLabel'));
      const nextHosts = new Set(rules.map(rule => rule.host));
      if (!motion.matches && typeof list.animate === 'function') {
        const leaving = [...list.children].filter(item => !nextHosts.has(item.dataset.host));
        await Promise.all(leaving.map(item => item.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-.2rem)' }],
          { duration: 140, easing: 'cubic-bezier(.22, 1, .36, 1)' }).finished.catch(() => {})));
      }
      const fragment = document.createDocumentFragment();
      for (const rule of rules) {
        const item = newEl('li', undefined, 'link-rule');
        item.dataset.host = rule.host;
        const info = newEl('div', undefined, 'link-rule-info');
        info.append(newEl('strong', rule.host, 'link-rule-host'));
        info.append(newEl('span', t(rule.source === 'ai' ? 'linkRulesSourceAi' : 'linkRulesSourceManual'), 'hint link-rule-source'));
        info.append(newEl('span', t('linkRulesCreated', { time: linkRuleTime(rule.createdAt) }), 'hint link-rule-time'));
        info.append(newEl('span', t('linkRulesUpdated', { time: linkRuleTime(rule.updatedAt) }), 'hint link-rule-time'));
        const actions = newEl('div', undefined, 'link-rule-actions');
        const other = bucket === 'allow' ? 'deny' : 'allow';
        const move = newEl('button', t('linkRulesMove', { bucket: linkRuleBucketName(other) }), 'button quiet');
        move.type = 'button'; move.disabled = linkRulesLoading;
        move.addEventListener('click', () => void changeLinkRule('move', rule.host, bucket, other));
        const remove = newEl('button', t('linkRulesDelete'), 'button quiet');
        remove.type = 'button'; remove.disabled = linkRulesLoading;
        remove.addEventListener('click', () => void changeLinkRule('delete', rule.host, bucket));
        actions.append(move, remove);
        item.append(info, actions);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      $(`#link-${bucket}-count`).textContent = new Intl.NumberFormat(locale).format(rules.length);
      reveal($(`#link-${bucket}-empty`), rules.length === 0);
    }
  }
  async function loadLinkRules({ quiet = false } = {}) {
    if (!authenticated || linkRulesLoading) return false;
    linkRulesLoading = true;
    $('#link-rules-refresh').disabled = true;
    $('#link-rules-form').setAttribute('aria-busy', 'true');
    for (const button of $$('.link-rule-actions button')) button.disabled = true;
    try {
      const { data, etag } = await api('link-rules');
      if (locked) return false;
      if (!validLinkRulesSnapshot(data, etag)) throw new ApiError(503, 'link_rules_unavailable');
      linkRulesData = data; linkRulesEtag = etag;
      await renderLinkRules();
      if (!quiet) configFeedback($('#link-rules-feedback'), t('linkRulesReloaded'), 'success');
      return true;
    } catch (error) {
      if (!locked) {
        linkRulesEtag = '';
        configFeedback($('#link-rules-feedback'), error instanceof ApiError ? error.message : t('error_link_rules_unavailable'), 'error');
      }
      return false;
    } finally {
      linkRulesLoading = false;
      if (!locked) {
        $('#link-rules-refresh').disabled = false;
        $('#link-rules-form').removeAttribute('aria-busy');
        for (const button of $$('.link-rule-actions button')) button.disabled = false;
      }
    }
  }
  async function changeLinkRule(operation, host, bucket, targetBucket) {
    if (!authenticated || locked || linkRulesLoading || !linkRulesEtag) return;
    const target = targetBucket || bucket;
    const prompt = operation === 'delete' ? t('linkRulesConfirmDelete', { host, bucket: linkRuleBucketName(bucket) }) :
      operation === 'move' ? t('linkRulesConfirmMove', { host, from: linkRuleBucketName(bucket), to: linkRuleBucketName(target) }) :
      t('linkRulesConfirmAdd', { host, bucket: linkRuleBucketName(target) });
    if (!window.confirm(prompt)) return;
    const expectedEtag = linkRulesEtag;
    linkRulesLoading = true;
    $('#link-rules-refresh').disabled = true;
    $('#link-rules-form').setAttribute('aria-busy', 'true');
    for (const button of $$('.link-rule-actions button')) button.disabled = true;
    try {
      const query = operation === 'delete' ? `?${new URLSearchParams({ host, bucket })}` : '';
      const method = operation === 'delete' ? 'DELETE' : operation === 'move' ? 'PATCH' : 'POST';
      await api(`link-rules${query}`, { method, body: method === 'DELETE' ? undefined : { host, bucket: target }, etag: expectedEtag });
      linkRulesLoading = false;
      const loaded = await loadLinkRules({ quiet: true });
      if (!loaded) {
        if (!locked) configFeedback($('#link-rules-feedback'), t('linkRulesReadbackFailed'), 'error');
        return;
      }
      const inTarget = linkRulesData[target].some(rule => rule.host === host);
      const stillInSource = linkRulesData[bucket]?.some(rule => rule.host === host);
      const verified = operation === 'delete' ? !stillInSource : inTarget && (operation !== 'move' || !stillInSource);
      configFeedback($('#link-rules-feedback'), verified ? t('linkRulesSaved') : t('linkRulesReadbackFailed'), verified ? 'success' : 'error');
      if (verified && operation === 'add') $('#link-rules-form').reset();
    } catch (error) {
      linkRulesLoading = false;
      if (locked) return;
      if (error instanceof ApiError && error.status === 412) {
        linkRulesEtag = '';
        const loaded = await loadLinkRules({ quiet: true });
        configFeedback($('#link-rules-feedback'), loaded ? t('linkRulesConflict') : t('error_link_rules_etag_mismatch'), loaded ? 'warning' : 'error');
        return;
      }
      configFeedback($('#link-rules-feedback'), error instanceof ApiError ? error.message : t('error_link_rules_unavailable'), 'error');
    } finally {
      if (!locked) {
        linkRulesLoading = false;
        $('#link-rules-refresh').disabled = false;
        $('#link-rules-form').removeAttribute('aria-busy');
        for (const button of $$('.link-rule-actions button')) button.disabled = false;
      }
    }
  }
  async function addLinkRule(event) {
    event.preventDefault();
    if (!authenticated || locked || linkRulesLoading) return;
    const form = $('#link-rules-form'), hostField = form.elements.host;
    const input = hostField.value.trim();
    let host = '';
    try {
      if (input.length <= 253 && !/[\s/:?#@*\[\]%\\]/u.test(input)) {
        const parsed = new URL(`http://${input}`);
        if (parsed.pathname === '/' && !parsed.search && !parsed.hash && !parsed.username && !parsed.password && !parsed.port) host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
      }
    } catch { /* The server remains the authority for hostname validation. */ }
    const bucket = form.elements.bucket.value;
    if (!host || host.length > 253 || !host.includes('.') || !['allow', 'deny'].includes(bucket)) {
      configFeedback($('#link-rules-feedback'), t('linkRulesInvalidHost'), 'error'); hostField.focus(); return;
    }
    const targetRule = linkRulesData?.[bucket]?.some(rule => rule.host.toLowerCase() === host);
    const other = bucket === 'allow' ? 'deny' : 'allow';
    const oppositeRule = linkRulesData?.[other]?.some(rule => rule.host.toLowerCase() === host);
    if (targetRule) {
      configFeedback($('#link-rules-feedback'), t('linkRulesAlreadyPresent'));
      return;
    }
    await changeLinkRule(oppositeRule ? 'move' : 'add', host, oppositeRule ? other : bucket, bucket);
  }
  function metricList(values) {
    const dl = newEl('dl', undefined, 'metric-list');
    for (const [key, value] of values) { dl.append(newEl('dt', key), newEl('dd', value)); }
    return dl;
  }
  async function loadStatus() {
    if (!authenticated || $('#status-refresh').disabled) return;
    $('#status-refresh').disabled = true;
    feedback($('#status-feedback'), '正在读取状态…');
    try {
      const { data } = await api('status'); if (locked) return;
      const list = [];
      for (const key of Object.keys(channels)) {
        const info = data?.channels?.[key] ?? {}, totals = data?.totals?.[key] ?? {};
        const card = newEl('section', undefined, 'panel stat-card');
        const badge = newEl('span', info.available ? '可用' : '不可用', 'badge'); badge.dataset.tone = info.available ? 'success' : 'error';
        const head = newEl('div', undefined, 'card-heading'); head.append(newEl('h2', `${channels[key]}通道`), badge); card.append(head);
        const timings = totals.timings ?? {};
        const stat = name => timings[name] ?? totals[name] ?? {};
        const provider = laneRows.get(key)?.profiles.find(row => row.id === info.provider)?.label ?? info.provider ?? '—';
        card.append(metricList([['提供方', provider], ['队列 / 处理中', `${number(info.queued)} / ${number(info.active)}`],['本分钟请求', info.perMinute == null ? `${number(info.used)}（沿用旧策略）` : `${number(info.used)} / ${number(info.perMinute)}`],
          ['7 天记录', number(totals.total)], ['失败 / 取消', `${number(totals.byStatus?.failed)} / ${number(totals.byStatus?.cancelled)}`],
          ['总耗时 p50 / p95', `${duration(stat('totalMs').p50)} / ${duration(stat('totalMs').p95)}`],['首段输出 p50 / p95', `${duration(stat('firstOutputMs').p50)} / ${duration(stat('firstOutputMs').p95)}`]]));
        list.push(card);
      }
      $('#status-cards').replaceChildren(...list);feedback($('#status-feedback'));
    } catch(error) { if (!locked) feedback($('#status-feedback'),error.message,'error'); }
    finally { $('#status-refresh').disabled = false; }
  }
  function initHistory(channel) {
    const pane = $(`#history-${channel}`);
    pane.replaceChildren($('#history-template').content.cloneNode(true));
    localizeConfig(pane);
    const form = $('form', pane), more = $('.history-more', pane), list = $('.record-list', pane), status = $('.feedback', pane);
    for (const [value, [label]] of Object.entries(historyStates[channel])) {
      const option = newEl('option', t(label));
      option.value = value;
      form.elements.state.append(option);
    }
    for (const [value, label] of Object.entries(historyLanguages)) {
      const option = newEl('option', label);
      option.value = value;
      form.elements.locale.append(option);
    }
    if (channel === 'inspection') {
      form.classList.add('inspection-filters');
      form.elements.locale.parentElement.hidden = true;
    }
    cachedHistory.set(channel, { form, more, list, status, loaded: false, loading: false, next: null });
    form.addEventListener('submit', event => { event.preventDefault(); void loadHistory(channel); });
    form.addEventListener('reset', () => setTimeout(() => void loadHistory(channel), 0));
    more.addEventListener('click', () => void loadHistory(channel, true));
  }

  function historyState(row, channel) {
    // Configuration saves, tests and dry runs are not outcomes of a live message.
    if (row?.channel !== channel || row.status === 'tested' || row.trigger === 'test') return null;
    if (channel === 'inspection') {
      if (row.action === 'mute') return 'muted';
      if (row.action === 'remove') return 'failed';
      return row.status === 'allowed' ? 'allowed' : 'failed';
    }
    if (row.status === 'published') return 'replied';
    if (row.status === 'cancelled' || row.status === 'suppressed') return 'not_replied';
    return 'error';
  }

  function outcomeReason(row, channel) {
    if (channel === 'reply') {
      const fallback = { cancelled: 'historyReplyCancelled', suppressed: 'historyReplySkipped', failed: 'historyReplyFailed' };
      return historyReason(row.code, Object.hasOwn(fallback, row.status) ? fallback[row.status] : 'historyReplyUnknown');
    }
    const fallback = { rejected: 'historyInspectionRejected', review: 'historyInspectionReview', cancelled: 'historyInspectionCancelled' };
    const code = ['removed', 'muted'].includes(row.code) ? undefined : row.code;
    const key = row.action === 'remove' ? 'historyActionRemoved' :
      Object.hasOwn(fallback, row.status) ? fallback[row.status] : 'historyInspectionFailed';
    return historyReason(code, key);
  }

  function inspectionActionText(row) {
    if (row.action === 'mute') {
      const minutes = row.muteMinutes;
      return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ?
        t('historyActionMuteMinutes', { minutes: minutes.toLocaleString(locale) }) : t('historyActionMuted');
    }
    return t(row.action === 'remove' ? 'historyActionRemoved' : 'historyActionUnconfirmed');
  }

  function originalMessageText(message) {
    const text = typeof message === 'string' ? message : message?.text;
    return typeof text === 'string' && text.trim() ? text : '';
  }

  function recheckControl(id, detail) {
    const button = newEl('button', t('historyRecheck'), 'button quiet');
    button.type = 'button';
    const out = newEl('p', undefined, 'feedback recheck-result');
    out.setAttribute('role', 'status');
    out.hidden = out.inert = true;
    button.addEventListener('click', async () => {
      button.disabled = true;
      configFeedback(out, t('historyRechecking'));
      try {
        const { data } = await api('recheck', { method: 'POST', body: { id } });
        if (locked) return;
        const results = { allowed: 'historySimAllowed', review: 'historySimReview', rejected: 'historySimRejected' };
        if (data?.ok && Object.hasOwn(results, data.status)) configFeedback(out, t(results[data.status]));
        else configFeedback(out, historyReason(data?.code, 'error_unavailable'), 'error');
      } catch (error) {
        if (!locked) configFeedback(out, error instanceof ApiError ? error.message : t('error_unavailable'), 'error');
      } finally { button.disabled = false; }
    });
    detail.append(button, out);
  }

  function rowCard(row, channel, state) {
    const item = newEl('li', undefined, 'panel record');
    const heading = newEl('div', undefined, 'card-heading');
    const [label, tone] = historyStates[channel][state];
    const badge = newEl('span', t(label), 'badge');
    badge.dataset.tone = tone;
    const time = newEl('time', '—');
    const at = new Date(Number.isFinite(row.at) && row.at >= 0 ? row.at : NaN);
    if (Number.isFinite(at.getTime())) {
      time.dateTime = at.toISOString();
      time.textContent = formatTime.format(at);
    }
    heading.append(newEl('strong', t(Object.hasOwn(historyTriggers, row.trigger) ? historyTriggers[row.trigger] : 'historyTask')), badge, time);
    item.append(heading);
    if (state === 'not_replied' || state === 'error' || state === 'failed') {
      item.append(newEl('p', t('historyReason', { reason: outcomeReason(row, channel) }), 'record-reason'));
    }
    item.append(newEl('p', t('historyTimings', { queue: historyDuration(row.queueMs), first: historyDuration(row.firstOutputMs),
      total: historyDuration(row.elapsedMs ?? row.totalMs) }), 'record-metrics'));
    if (channel === 'reply' && (typeof row.question === 'string' || typeof row.answer === 'string')) {
      const body = newEl('div', undefined, 'record-copy');
      const addText = (key, value) => {
        if (typeof value !== 'string') return;
        const text = newEl('p', value);
        text.dir = 'auto';
        body.append(newEl('span', t(key), 'hint'), text);
      };
      addText('historyQuestion', row.question);
      addText('historyAnswer', row.answer);
      item.append(body);
      if (Array.isArray(row.citations)) {
        const sources = row.citations.flatMap(v => typeof v?.page === 'string' ? [v.page] : typeof v?.url === 'string' ? [v.url] : []).slice(0, 5);
        if (sources.length) item.append(newEl('p', t('historyCitations', { sources: sources.join(' · ') }), 'hint'));
      }
    }
    const detail = newEl('details', undefined, 'record-details');
    const body = newEl('div', undefined, 'detail-body');
    detail.append(newEl('summary', t('historyDetails')), body);
    const metrics = [];
    const inspection = channel === 'inspection';
    const applied = inspection && (row.action === 'mute' || row.action === 'remove');
    const original = inspection ? originalMessageText(row.originalMessage) : '';
    const hasSource = Boolean(row.messageId || row.status === 'rejected' || applied);
    if (inspection && state !== 'allowed') metrics.push([t('historyAction'), inspectionActionText(row)]);
    if (inspection && (original || (state !== 'allowed' && hasSource))) {
      const snippet = newEl('div', undefined, 'record-copy record-original');
      const text = newEl('p', original || t('historyOriginalUnavailable'));
      if (original) text.dir = 'auto';
      snippet.append(newEl('span', t('historyOriginal'), 'hint'), text);
      body.append(snippet);
    }
    metrics.push([t('historyId'), row.id ?? '—']);
    if (row.requestId) metrics.push([t('historyRequestId'), row.requestId]);
    if (row.messageId) metrics.push([t('historyMessageId'), row.messageId]);
    if (Object.hasOwn(historyLanguages, row.locale)) metrics.push([t('historyLocale'), historyLanguages[row.locale]]);
    body.append(metricList(metrics));
    if (inspection && (!applied || original) && row.messageId && typeof row.id === 'string') recheckControl(row.id, body);
    item.append(detail);
    return item;
  }

  async function loadHistory(channel, append = false) {
    const h = cachedHistory.get(channel);
    if (!authenticated || !h || (append && !h.next)) return;
    if (h.loading) {
      if (!append) h.refilter = true;
      return;
    }
    h.loading = true;
    const focusMore = append && document.activeElement === h.more;
    h.form.setAttribute('aria-busy', 'true');
    h.more.disabled = true;
    if (!append) {
      const { state, locale: language, id } = h.form.elements;
      h.filter = { state: state.value, language: channel === 'reply' ? language.value : '', id: id.value.trim() };
      h.next = null;
      if (h.list.children.length && !motion.matches && typeof h.list.animate === 'function') {
        h.list.inert = true;
        await h.list.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-.2rem)' }],
          { duration: 140, easing: 'cubic-bezier(.22, 1, .36, 1)' }).finished.catch(() => {});
        h.list.inert = false;
      }
      h.list.replaceChildren();
      reveal(h.more, false);
    }
    if (locked || cachedHistory.get(channel) !== h) return;
    const { state, language, id } = h.filter;
    const query = new URLSearchParams({ channel, limit: '40' });
    if (language) query.set('locale', language);
    if (id) query.set('id', id);
    // Push down only filters that have a single compatible raw status.
    if (state === 'allowed') query.set('state', 'allowed');
    else if (state === 'replied') query.set('state', 'published');
    configFeedback(h.status, t('historyLoading'));
    let next = h.next;
    const matches = [];
    try {
      // The API only accepts raw ledger states. Apply the channel's display filter
      // before rendering, and pass through the unfiltered cursor without skipping records.
      for (let batch = 0; batch < 3; batch++) {
        if (next) query.set('before', next);
        const { data } = await api(`history?${query}`);
        if (locked || cachedHistory.get(channel) !== h) return;
        if (!Array.isArray(data?.entries)) throw new Error('Invalid history page');
        for (const row of data.entries) {
          const outcome = historyState(row, channel);
          // Direct ID lookup ignores API state and locale filters; honor both locally.
          if (outcome && (!state || state === outcome) && (!language || row.locale === language)) {
            matches.push(rowCard(row, channel, outcome));
          }
        }
        next = typeof data.nextCursor === 'string' && data.nextCursor !== next && !id ? data.nextCursor : null;
        if (matches.length || !next) break;
      }
      h.list.append(...matches);
      h.loaded = true;
      h.next = next;
      if (!matches.length) configFeedback(h.status, t(next ? 'historyMoreMatches' : append && h.list.children.length ? 'historyNoOlder' : 'historyEmpty'));
      else configFeedback(h.status);
      if (!next && focusMore && [document.body, h.more].includes(document.activeElement)) {
        (matches.length ? $('summary', matches[0]) : h.status).focus();
      }
      reveal(h.more, Boolean(next));
    } catch (error) {
      if (!locked) configFeedback(h.status, error instanceof ApiError ? error.message : t('error_unavailable'), 'error');
    } finally {
      h.loading = h.more.disabled = false;
      h.form.removeAttribute('aria-busy');
      if (!locked && h.refilter) { h.refilter = false; void loadHistory(channel); }
    }
  }
  const laneFields = ['profile', 'model', 'timeoutMs', 'concurrency', 'perMinute', 'enabled'];
  const profileFor = (lane, id) => lane.profiles.find(p => p.id === id);
  const profileName = (id, profile) => id === 'custom' ? t('profileCustom') : id === 'dsh' ? t('profileDsh') :
    id === 'deepseek' ? t('profileDeepseek') : profile?.label ?? t('missingProfile');
  const keyStatus = configured => t(configured ? 'configured' : 'notConfigured');
  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function reveal(node, visible) {
    if (node.inert === !visible) return;
    clearTimeout(node._hideTimer);
    node.inert = !visible;
    node.classList.toggle('is-leaving', !visible && !motion.matches);
    if (visible || motion.matches) node.hidden = !visible;
    else node._hideTimer = setTimeout(() => { if (node.inert) node.hidden = true; }, 150);
  }

  function configFeedback(node, message = '', tone = 'info') {
    // Keep the old text in place while an existing status animates out.
    if (message) {
      setText(node, message);
      node.dataset.tone = tone;
    }
    reveal(node, Boolean(message));
  }

  // Syntactic check and comparison only. The server decides which hosts can be reached.
  function normalizeEndpoint(value) {
    if (value.length > 512 || !/^https:\/\/[a-z0-9.-]+(?::443)?(?:\/[a-z0-9._~-]+)*\/?$/iu.test(value) ||
        /(?:^|\/)\.{1,2}(?:\/|$)/u.test(value)) return '';
    try {
      const url = new URL(value), path = url.pathname.replace(/\/$/u, '');
      if (!/\.[a-z][a-z0-9-]*$/u.test(url.hostname) || /\/(?:chat\/completions|models)$/u.test(path)) return '';
      return url.origin + path;
    } catch { return ''; }
  }

  function readLane(lane) {
    const { profile, model, timeoutMs, concurrency, perMinute, enabled } = lane.controls;
    const settings = { profile: profile.value, model: profile.value === 'dsh' ? '' : model.value.trim(),
      timeoutMs: Number(timeoutMs.value), concurrency: Number(concurrency.value), perMinute: Number(perMinute.value), enabled: enabled.checked };
    if (settings.profile !== 'custom') return { settings };
    const endpoint = lane.endpoint.value.trim();
    const base = normalizeEndpoint(endpoint);
    return { settings, custom: { endpoint, base, hasKey: Boolean(lane.key.value.trim()),
      canReuse: Boolean(base && lane.saved.keyConfigured && base === lane.saved.endpoint) } };
  }

  const laneSpec = ({ profile, model, timeoutMs, concurrency, perMinute }) => [profile, model, timeoutMs, concurrency, perMinute];
  const approvedSignature = (lane, { settings, custom }) => JSON.stringify([laneSpec(settings),
    ...(custom ? [custom.base, custom.hasKey, lane.keyVersion] : [])]);

  function clearKey(lane) {
    if (!lane.key.value) return false;
    lane.key.value = '';
    lane.keyVersion++;
    lane.editVersion++;
    lane.approved = null;
    if (!lane.testing && lane.etag) configFeedback(lane.result);
    return true;
  }
  function clearDraftKeys() {
    let cleared = false;
    for (const lane of laneRows.values()) if (clearKey(lane)) cleared = true;
    return cleared;
  }

  // Only the test/PUT bodies ever read the actual key. It is never in drafts or approvals.
  function customBody(lane, custom) {
    return { endpoint: custom.endpoint, ...(custom.hasKey && { apiKey: lane.key.value.trim() }) };
  }

  function laneStatus(channel, lane, draft) {
    const { settings, custom } = draft;
    const previous = lane.current;
    const profile = profileFor(lane, settings.profile);
    // Use the saved reply setting, never a sibling draft. The server rechecks the live guard dependency.
    const guarded = channel === 'inspection' && laneRows.get('reply').current.enabled;
    const changed = JSON.stringify(laneSpec(settings)) !== JSON.stringify(laneSpec(previous)) ||
      Boolean(custom && (custom.base !== lane.saved.endpoint || custom.hasKey));
    // Custom credentials and parameters are tested even while off. For presets retain the existing guard rule.
    const needsTest = custom ? changed || (settings.enabled && !previous.enabled) :
      (settings.enabled || guarded) && (changed || !previous.enabled);
    const validRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    const validFields = (settings.profile === 'dsh' || /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(settings.model)) &&
      validRange(settings.timeoutMs, 1500, channel === 'inspection' ? 35000 : 60000) &&
      validRange(settings.concurrency, 1, channel === 'inspection' ? 2 : 1) && validRange(settings.perMinute, 1, 120);
    const credentialReady = custom ? Boolean(custom.base && (custom.hasKey || custom.canReuse)) : Boolean(profile?.keyConfigured);
    const valid = Boolean(profile && validFields && (!(custom || settings.enabled || guarded) || credentialReady));
    return { profile, needsTest, changed: changed || settings.enabled !== previous.enabled, valid, canTest: valid && credentialReady };
  }

  function refreshButtons() {
    const retry = $('#config-refresh');
    retry.disabled = configLoading;
    reveal(retry, !laneRows.size);
    if (laneRows.size !== 2) return;
    const rows = new Map();
    const testing = [...laneRows.values()].some(lane => lane.testing);
    for (const [channel, lane] of laneRows) {
      const draft = readLane(lane);
      const { settings, custom } = draft;
      const state = laneStatus(channel, lane, draft);
      if (lane.approved && lane.approved.until <= Date.now()) {
        lane.approved = null;
        configFeedback(lane.result, t('testExpired'), 'warning');
      }
      const tested = lane.approved?.signature === approvedSignature(lane, draft);
      const canSave = !lane.task && Boolean(lane.etag && state.changed && state.valid && (!state.needsTest || tested));
      rows.set(channel, { draft, canSave, canTest: !lane.task && !testing && Boolean(lane.etag && state.canTest) });

      const isDsh = settings.profile === 'dsh';
      lane.field.disabled = lane.task === 'load' || lane.task === 'save';
      $('.model-field', lane.field).hidden = isDsh;
      $('.dsh-note', lane.field).hidden = !isDsh;
      lane.controls.model.disabled = isDsh;
      lane.endpoint.disabled = lane.key.disabled = !custom;
      lane.key.required = Boolean(custom && !custom.canReuse);
      const missingOrInvalid = Boolean(custom && !custom.base);
      lane.endpoint.setAttribute('aria-invalid', String(missingOrInvalid && Boolean(custom?.endpoint)));
      lane.endpointError.hidden = !missingOrInvalid;
      setText(lane.endpointError, missingOrInvalid ? configErrorText('invalid_endpoint') : '');
      setText(lane.keyNote, custom ? t(custom.hasKey ? 'newKey' : custom.canReuse ? 'reuseKey' :
        lane.saved.keyConfigured ? 'endpointChanged' : 'error_key_required') : '');
      reveal(lane.customFields, Boolean(custom));
      reveal(lane.removeNote, !custom && lane.saved.keyConfigured);
      const profile = state.profile;
      setText(lane.providerInfo, custom ? t('customScope') : profile ?
        [profileName(settings.profile, profile), keyStatus(profile.keyConfigured), profile.endpoint].filter(Boolean).join(' · ') : t('missingProfile'));
      lane.testButton.setAttribute('aria-disabled', String(lane.testing));
      lane.testButton.disabled = !lane.testing && !rows.get(channel).canTest;
      lane.saveButton.disabled = !canSave;
      lane.reloadButton.disabled = Boolean(lane.task);
      reveal(lane.reloadButton, !lane.etag);
      reveal(lane.testNeeded, Boolean(lane.etag && state.changed && state.needsTest && !tested && !lane.testing));
    }
    return rows;
  }

  function markConflict(lane) {
    lane.etag = undefined;
    lane.approved = null;
  }

  async function testLane(channel, lane) {
    if (!authenticated) return;
    const row = refreshButtons()?.get(channel);
    if (!row?.canTest) return;
    const { draft } = row;
    const signature = approvedSignature(lane, draft), editVersion = lane.editVersion;
    lane.approved = null;
    lane.testing = true;
    lane.task = 'test';
    configFeedback(lane.result, t('testing'));
    refreshButtons();
    try {
      const { data } = await api('test', { method: 'POST', etag: lane.etag, body: { channel, settings: draft.settings,
        ...(draft.custom && { custom: customBody(lane, draft.custom) }) } });
      if (locked) return;
      if (!data?.ok) throw new ApiError(200, data?.code);
      if (editVersion !== lane.editVersion || signature !== approvedSignature(lane, readLane(lane))) {
        configFeedback(lane.result, t('testChanged'), 'warning');
        return;
      }
      const until = Number.isFinite(data.testedUntil) ? data.testedUntil : Date.now() + 300000;
      lane.approved = { signature, until };
      const ms = data.elapsedMs;
      const elapsed = Number.isFinite(ms) && ms >= 1000 ? t('seconds', { value: (ms / 1000).toFixed(1) }) : duration(ms);
      configFeedback(lane.result, t('passed', { elapsed }), 'success');
    } catch (error) {
      if (!locked) {
        if (error.status === 412 || error.code === 'settings_changed') markConflict(lane);
        configFeedback(lane.result, configErrorText(error.code), 'error');
      }
    } finally {
      lane.testing = false;
      lane.task = '';
      refreshButtons();
    }
  }

  function buildLane(channel) {
    const form = $('#lane-template').content.firstElementChild.cloneNode(true);
    localizeConfig(form);
    const field = $('fieldset', form);
    form.dataset.channel = channel;
    const controls = Object.fromEntries(laneFields.map(key => [key, $(`[name="${key}"]`, field)]));
    const lane = { field, controls, editVersion: 0, keyVersion: 0, task: '', title: $('.lane-heading h2', field),
      endpoint: $('.custom-endpoint', field), key: $('.custom-key', field), customFields: $('.custom-fields', field),
      endpointError: $('.endpoint-error', field), keyNote: $('.custom-key-note', field), providerInfo: $('.provider-info', field),
      removeNote: $('.custom-remove-note', field), result: $('.lane-result', field), testButton: $('.lane-test', field),
      testNeeded: $('.lane-test-needed', field), saveButton: $('.lane-save', field), reloadButton: $('.lane-reload', field) };
    laneRows.set(channel, lane);
    const title = t(channel === 'inspection' ? 'inspectionLane' : 'replyLane');
    lane.title.textContent = $('legend', field).textContent = title;
    lane.title.id = `channel-${channel}-title`;
    form.setAttribute('aria-labelledby', lane.title.id);
    controls.timeoutMs.max = channel === 'inspection' ? 35000 : 60000;
    controls.concurrency.max = channel === 'inspection' ? 2 : 1;
    if (channel === 'reply') {
      controls.concurrency.readOnly = true;
      const note = $('.fifo-note', field);
      note.hidden = false;
      note.id = 'reply-fifo-note';
      controls.concurrency.setAttribute('aria-describedby', note.id);
    }
    lane.endpointError.id = `${channel}-endpoint-error`;
    lane.endpoint.setAttribute('aria-describedby', lane.endpointError.id);
    lane.keyNote.id = `${channel}-key-note`;
    lane.key.setAttribute('aria-describedby', lane.keyNote.id);
    field.addEventListener('input', event => {
      lane.editVersion++;
      if (event.target === lane.key) lane.keyVersion++;
      if (event.target === lane.endpoint || (event.target === controls.profile && controls.profile.value !== 'custom')) clearKey(lane);
      if (lane.etag && !lane.testing && lane.approved?.signature !== approvedSignature(lane, readLane(lane))) {
        lane.approved = null;
        configFeedback(lane.result);
      }
      refreshButtons();
    });
    lane.testButton.addEventListener('click', () => void testLane(channel, lane));
    lane.reloadButton.addEventListener('click', () => void loadLane(channel, lane));
    form.addEventListener('submit', event => {
      event.preventDefault();
      void saveLane(channel, lane);
    });
    $('#config-lanes').append(form);
    return lane;
  }

  function applyLane(channel, { settings, active, custom, etag, profiles }) {
    const lane = laneRows.get(channel) ?? buildLane(channel);
    clearKey(lane);
    Object.assign(lane, { current: settings, saved: custom, etag, profiles, approved: null });
    setText($('.lane-current', lane.field), t('current', { profile: active ? profileName(active, profileFor(lane, active)) : t('off') }));
    const choices = profiles.map(p => {
      const option = newEl('option', p.id === 'custom' || p.keyConfigured ? profileName(p.id, p) : `${profileName(p.id, p)} · ${keyStatus(false)}`);
      option.value = p.id;
      option.disabled = p.id !== 'custom' && !p.keyConfigured && p.id !== settings.profile;
      return option;
    });
    if (!profileFor(lane, settings.profile)) {
      const option = newEl('option', t('missingProfile'));
      option.value = settings.profile;
      choices.push(option);
    }
    lane.controls.profile.replaceChildren(...choices);
    for (const key of laneFields) {
      if (key === 'enabled') lane.controls[key].checked = settings[key];
      else lane.controls[key].value = settings[key];
    }
    lane.endpoint.value = custom.endpoint;
  }

  function receiveConfig(data, etag, scope) {
    const keys = scope ? [scope] : Object.keys(channels);
    if (!etag || !Array.isArray(data?.profiles) || !keys.every(key => data.settings?.[key] &&
        (scope || typeof data.laneEtags?.[key] === 'string' && data.laneEtags[key]))) throw new Error();
    // Keep only the public metadata, even if a response contains extra properties.
    const profiles = data.profiles.map(({ id, label, protocol, keyConfigured, endpoint }) => ({ id, label, protocol, keyConfigured, endpoint }));
    for (const channel of keys) {
      const item = data.custom?.[channel];
      applyLane(channel, { settings: Object.fromEntries(laneFields.map(key => [key, data.settings[channel][key]])),
        active: data.active?.[channel], custom: { endpoint: typeof item?.endpoint === 'string' ? normalizeEndpoint(item.endpoint.trim()) : '',
          keyConfigured: item?.keyConfigured === true }, etag: scope ? etag : data.laneEtags[channel], profiles });
    }
    if (scope) return;
    const presets = profiles.filter(p => p.id !== 'custom');
    $('#config-profiles').replaceChildren(...presets.map(p => {
      const item = newEl('li');
      item.append(newEl('strong', profileName(p.id, p)), newEl('span', `${p.protocol} · ${keyStatus(p.keyConfigured)}`, 'hint'));
      if (p.endpoint) item.append(newEl('span', p.endpoint, 'hint'));
      return item;
    }));
    $('#relay-empty').hidden = presets.some(p => !['dsh', 'deepseek'].includes(p.id));
    $('#custom-unavailable').hidden = profiles.some(p => p.id === 'custom');
    $('#config-body').hidden = false;
  }

  async function loadConfig() {
    if (!authenticated || configLoading || laneRows.size) return;
    configLoading = true;
    const status = $('#config-feedback');
    const restoreFocus = document.activeElement === $('#config-refresh');
    refreshButtons();
    configFeedback(status, t('loading'));
    try {
      const { data, etag } = await api('config');
      if (locked) return;
      receiveConfig(data, etag);
      configFeedback(status);
    } catch (error) {
      if (!locked) configFeedback(status, configErrorText(error.code), 'error');
    } finally {
      configLoading = false;
      refreshButtons();
      if (!locked && tab === 'config' && restoreFocus && document.activeElement === document.body) {
        (laneRows.get('inspection')?.title ?? $('#config-refresh')).focus();
      }
    }
  }

  async function loadLane(channel, lane) {
    if (!authenticated || lane.task || lane.etag) return;
    lane.task = 'load';
    refreshButtons();
    configFeedback(lane.result, t('loading'));
    try {
      const { data, etag } = await api(`config/${channel}`);
      if (locked) return;
      receiveConfig(data, etag, channel);
      configFeedback(lane.result, t('reloaded'), 'success');
    } catch (error) {
      if (!locked) configFeedback(lane.result, configErrorText(error.code), 'error');
    } finally {
      lane.task = '';
      refreshButtons();
      if (!locked && tab === 'config' && document.activeElement === document.body) lane.result.focus();
    }
  }

  async function saveLane(channel, lane) {
    if (!authenticated) return;
    const row = refreshButtons()?.get(channel);
    if (!row?.canSave) return;
    const { draft } = row;
    lane.task = 'save';
    refreshButtons();
    configFeedback(lane.result, t('saving'));
    try {
      const { data, etag } = await api(`config/${channel}`, { method: 'PUT', etag: lane.etag, body: {
        settings: draft.settings, ...(draft.custom && { custom: customBody(lane, draft.custom) }),
      } });
      if (locked) return;
      clearKey(lane);
      markConflict(lane); // Do not silently reuse the old version if the response is incomplete.
      receiveConfig(data, etag, channel);
      configFeedback(lane.result, t('saved'), 'success');
    } catch (error) {
      if (!locked) {
        if (error.status === 412 || error.code === 'settings_changed') markConflict(lane);
        if (error.code === 'test_required') lane.approved = null;
        configFeedback(lane.result, configErrorText(error.code), 'error');
      }
    } finally {
      lane.task = '';
      refreshButtons();
      if (!locked && tab === 'config' && document.activeElement === document.body) lane.result.focus();
    }
  }
  $('#access-retry').addEventListener('click',()=>void establish());$('#status-refresh').addEventListener('click',loadStatus);$('#config-refresh').addEventListener('click',loadConfig);
  $('#link-rules-refresh').addEventListener('click', () => void loadLinkRules());
  $('#link-rules-form').addEventListener('submit', addLinkRule);
  $$('.console-tabs [role="tab"]').forEach(button=>{
    button.addEventListener('click',()=>select(button.id.slice(4)));
    button.addEventListener('keydown',e=>{const buttons=$$('.console-tabs [role="tab"]');const i=buttons.indexOf(button);let next;if(e.key==='ArrowRight'||e.key==='ArrowDown')next=(i+1)%buttons.length;else if(e.key==='ArrowLeft'||e.key==='ArrowUp')next=(i+buttons.length-1)%buttons.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=buttons.length-1;else return;e.preventDefault();buttons[next].focus();select(buttons[next].id.slice(4));});
  });
  $('#logout').addEventListener('click', async () => {
    if (clearDraftKeys()) refreshButtons();
    $('#logout').disabled = true;
    try {
      await api('session', { method: 'DELETE', session: true });
      revoke(401);
      location.replace('/harness/login');
    } catch (error) {
      if ([401, 403].includes(error.status)) return revoke(error.status);
      $('#logout-feedback').textContent = configErrorText(error.code);
      $('#logout').disabled = false;
    }
  });
  window.addEventListener('pagehide', () => { if (clearDraftKeys()) refreshButtons(); });
  setInterval(() => { if (authenticated && tab==='config') refreshButtons(); }, 5000);
  void establish();
})();
