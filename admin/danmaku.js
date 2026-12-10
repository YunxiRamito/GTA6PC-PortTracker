(async () => {
  'use strict';

  if (window.AdminAccount) {
    await window.AdminAccount.ready;
    if (!window.AdminAccount.canModerate) return;
  }

  const reviewTranslations = {
    'admin.danmaku.review.tab': ['Word review', '禁止ワード審査'],
    'admin.danmaku.review.note': ['Messages matching an enabled blocked-word rule stay out of the public stream. Review pending and processed records here; banning removes a message and mutes the sender for the duration you choose.', '有効な禁止ワードに一致したメッセージは公開ストリームに表示されません。未処理と処理済みの記録を確認できます。ブロックするとメッセージを非表示にし、選択した期間だけ送信者をミュートします。', '命中啟用詞庫的彈幕不會進入公開流。可在此查看待審和已處理記錄；封禁會撤下彈幕，並按你選擇的時長禁言。'],
    'admin.danmaku.review.filter.label': ['Record status', '記録の状態'],
    'admin.danmaku.review.filter.all': ['All review records', 'すべての審査記録'],
    'admin.danmaku.review.filter.pending': ['Pending', '未処理'],
    'admin.danmaku.review.filter.released': ['Released', '許可済み'],
    'admin.danmaku.review.filter.banned': ['Banned', 'ブロック済み'],
    'admin.danmaku.review.liveUpdate': ['A review update arrived. Refreshing the records…', '審査の更新を受信しました。記録を更新しています…'],
    'admin.danmaku.review.livePending': ['A new message is waiting for review.', '新しいメッセージが審査を待っています。'],
    'admin.danmaku.review.status.pending': ['Pending review', '審査待ち'],
    'admin.danmaku.review.status.released': ['Released', '許可済み'],
    'admin.danmaku.review.status.banned': ['Banned', 'ブロック済み'],
    'admin.danmaku.review.original': ['Original message', 'メッセージ原文'],
    'admin.danmaku.review.reason.label': ['Unprocessed reason', '未処理の理由'],
    'admin.danmaku.review.reason.blockedWord': ['Matched an enabled blocked-word rule.', '有効な禁止ワード規則に一致しました。'],
    'admin.danmaku.review.reason.key': ['Matched rule key: {key}', '一致した規則キー：{key}'],
    'admin.danmaku.review.reason.unknown': ['The review reason was not provided by the server.', 'サーバーから審査理由が返されませんでした。'],
    'admin.danmaku.review.received': ['Received {time} (Beijing time)', '受信：{time}（北京時間）'],
    'admin.danmaku.review.decided': ['Processed {time} (Beijing time)', '処理：{time}（北京時間）'],
    'admin.danmaku.review.time.unknown': ['Time unavailable', '時刻不明'],
    'admin.danmaku.review.loading': ['Loading review records…', '審査記録を読み込み中…'],
    'admin.danmaku.review.more': ['Load older records', '過去の記録を読み込む'],
    'admin.danmaku.review.end': ['You have reached the end of these review records.', '審査記録の末尾です。'],
    'admin.danmaku.review.retry': ['Could not load records. Refresh to retry.', '記録を読み込めませんでした。更新して再試行してください。'],
    'admin.danmaku.review.stale': ['A decision was made. Refresh the review records before loading older entries.', '審査結果が更新されました。過去の記録を読み込む前に更新してください。'],
    'admin.danmaku.review.empty.all': ['No review records were found in the retention period.', '保存期間内に審査記録はありません。'],
    'admin.danmaku.review.empty.pending': ['There are no messages waiting for review.', '審査待ちのメッセージはありません。'],
    'admin.danmaku.review.empty.released': ['There are no released records.', '許可済みの記録はありません。'],
    'admin.danmaku.review.empty.banned': ['There are no banned records.', 'ブロック済みの記録はありません。'],
    'admin.danmaku.review.count': ['Loaded {count} review records.', '審査記録を {count} 件読み込みました。'],
    'admin.danmaku.review.more.loading': ['Loading older review records…', '過去の審査記録を読み込み中…'],
    'admin.danmaku.review.mute.active': ['Actual punishment: muted for {duration}; server expiry: {expiresAt}.', '実際の処分：{duration} のミュート。サーバー上の解除時刻：{expiresAt}。'],
    'admin.danmaku.review.mute.activePermanent': ['Actual punishment: permanently muted; the server set no expiry time.', '実際の処分：無期限ミュート。サーバー上の解除時刻はありません。', '實際處罰：已永久禁言；伺服器未設定到期時間。'],
    'admin.danmaku.review.mute.protected': ['The message was blocked. This staff account cannot be muted from the review queue.', 'メッセージをブロックしました。審査キューからスタッフアカウントをミュートすることはできません。'],
    'admin.danmaku.review.mute.existing': ['The message was blocked. The sender already had a mute; no new penalty was applied.', 'メッセージをブロックしました。送信者はすでにミュートされていたため、新たな処分は適用されませんでした。'],
    'admin.danmaku.review.mute.noSubject': ['The message was blocked. No sender could be associated with a mute.', 'メッセージをブロックしました。ミュート対象となる送信者を特定できませんでした。'],
    'admin.danmaku.review.mute.noExpiry': ['The server confirmed a mute but did not return its expiry time.', 'サーバーはミュートを確認しましたが、解除時刻を返しませんでした。'],
    'admin.danmaku.review.mute.none': ['No matching active mute is available for this message. The review API does not retain historical mute details, so the original punishment cannot be verified.', 'このメッセージに一致する有効なミュート記録はありません。審査 API は過去のミュート情報を保存しないため、当時の処分は確認できません。'],
    'admin.danmaku.review.mute.unavailable': ['The active mute record could not be checked.', '有効なミュート記録を確認できませんでした。'],
    'admin.danmaku.review.outcome.release': ['Server confirmed: the message was released to the public stream.', 'サーバー確認済み：メッセージは公開ストリームに許可されました。'],
    'admin.danmaku.review.outcome.ban': ['Server confirmed the message was removed; mute requested for {duration}; server expiry: {expiresAt}.', 'サーバー確認済み：メッセージを非表示にしました。ミュート要求：{duration}。サーバー上の解除時刻：{expiresAt}。'],
    'admin.danmaku.review.outcome.banNoExpiry': ['Server confirmed the message was removed and a mute was applied ({duration}), but did not return an expiry time.', 'サーバー確認済み：メッセージを非表示にし、{duration} のミュートを適用しましたが、解除時刻は返されませんでした。'],
    'admin.danmaku.review.outcome.banPermanent': ['Server confirmed the message was removed and the sender was muted permanently.', 'サーバー確認済み：メッセージを非表示にし、送信者を無期限ミュートにしました。', '伺服器已確認彈幕撤下，並對發送者永久禁言。'],
    'admin.danmaku.review.outcome.noMute': ['Server confirmed the message was removed. It did not apply a mute, so no mute duration or expiry is available.', 'サーバー確認済み：メッセージは非表示になりました。ミュートは適用されておらず、期間と解除時刻はありません。'],
    'admin.danmaku.review.outcome.unknown': ['The result could not be confirmed. This row is locked to prevent a duplicate action. Refresh the records to check its status.', '結果を確認できませんでした。重複操作を防ぐため、この行の操作をロックしました。更新して状態を確認してください。'],
    'admin.danmaku.review.action.release': ['Release', '許可'],
    'admin.danmaku.review.action.ban': ['Ban and mute', 'ブロックしてミュート', '封禁並禁言'],
    'admin.danmaku.review.action.manageWords': ['Blocked-word settings', '禁止ワード設定'],
    'admin.danmaku.review.action.confirmBan': ['Ban this message and mute the sender for {duration}?', 'このメッセージをブロックし、送信者を {duration} ミュートしますか？', '確定封禁這則彈幕並對發送者禁言 {duration}？'],
    'admin.danmaku.review.action.confirmBanPermanent': ['Ban this message and mute the sender permanently?', 'このメッセージをブロックし、送信者を無期限ミュートしますか？', '確定封禁這則彈幕並永久禁言發送者？'],
    'admin.danmaku.review.durationControl.legend': ['Mute duration', 'ミュート期間', '禁言時長'],
    'admin.danmaku.review.durationControl.preset': ['Preset', 'プリセット', '預設'],
    'admin.danmaku.review.durationControl.presetAria': ['Preset mute durations', 'プリセットのミュート期間', '預設禁言時長'],
    'admin.danmaku.review.durationControl.placeholder': ['Choose a preset', 'プリセットを選択', '選擇預設時長'],
    'admin.danmaku.review.durationControl.hours': ['hours', '時間', '小時'],
    'admin.danmaku.review.durationControl.days': ['days', '日', '天'],
    'admin.danmaku.review.durationControl.hoursAria': ['Custom mute hours, a whole number from 1 to 4320', 'カスタムミュート時間（1〜4320 の整数）', '自訂禁言小時數，1 到 4320 的整數'],
    'admin.danmaku.review.durationControl.daysAria': ['Custom mute days, a whole number from 1 to 180', 'カスタムミュート日数（1〜180 の整数）', '自訂禁言天數，1 到 180 的整數'],
    'admin.danmaku.review.durationControl.choose': ['Choose a preset duration, or enter hours or days.', 'プリセット期間を選ぶか、時間または日数を入力してください。', '請選擇預設時長，或填寫小時 / 天數。'],
    'admin.danmaku.review.durationControl.choosePreset': ['Choose a preset duration.', 'プリセット期間を選択してください。', '請選擇預設時長。'],
    'admin.danmaku.review.durationControl.hoursRange': ['Enter a whole number of hours from 1 to 4320.', '1〜4320 の整数の時間を入力してください。', '請輸入 1–4320 之間的整數小時。'],
    'admin.danmaku.review.durationControl.daysRange': ['Enter a whole number of days from 1 to 180.', '1〜180 の整数の日数を入力してください。', '請輸入 1–180 之間的整數天。'],
    'admin.danmaku.review.durationControl.confirm': ['Chosen duration: {duration}.', '選択した期間：{duration}。', '確認時長：{duration}。'],
    'admin.danmaku.review.error.format': ['The server returned an invalid review-record response.', 'サーバーから不正な審査記録が返されました。'],
    'admin.danmaku.review.error.nonce': ['The server did not provide review credentials.', 'サーバーから審査用資格情報が返されませんでした。'],
    'admin.danmaku.review.duration.minutes': ['{count} minutes', '{count} 分', '{count} 分鐘'],
    'admin.danmaku.review.duration.hours': ['{count} hours', '{count} 時間', '{count} 小時'],
    'admin.danmaku.review.duration.days': ['{count} days', '{count} 日', '{count} 天'],
    'admin.danmaku.review.duration.permanent': ['permanent', '無期限', '永久'],
    'admin.danmaku.review.duration.unknown': ['unknown duration', '期間不明', '期限未知'],
  };
  window.SiteI18n?.register(reviewTranslations);
  window.SiteI18n?.apply();
  const reviewText = (key, fallback, values) => {
    const message = window.SiteI18n?.t(key, fallback, values) ?? fallback;
    return values ? message.replace(/\{([\w]+)\}/gu, (part, name) => Object.hasOwn(values, name) ? String(values[name]) : part) : message;
  };
  const byId = (id) => document.getElementById(id);
  const danmakuView = byId('danmaku-view');
  const canConfigure = !window.AdminAccount || window.AdminAccount.canEdit;
  const refreshButton = byId('danmaku-refresh');
  const feedback = byId('danmaku-feedback');
  const status = byId('danmaku-status');
  const loginLink = byId('danmaku-login');
  const historyStatus = byId('danmaku-history-status');
  const historyMoreButton = byId('danmaku-history-more-button');
  const reviewStatus = byId('danmaku-review-status');
  const reviewMoreButton = byId('danmaku-review-more-button');
  const reviewList = byId('danmaku-review');
  const reviewFilter = byId('danmaku-review-filter');
  const settingsForm = byId('danmaku-settings-form');
  const settingsFeedback = byId('danmaku-settings-feedback');
  const settingsStatus = byId('danmaku-settings-status');
  const settingsState = byId('danmaku-settings-state');
  const settingsReload = byId('danmaku-settings-reload');
  const settingsSave = byId('danmaku-settings-save');
  const effectiveStatus = byId('danmaku-effective');
  const effectiveText = byId('danmaku-effective-text');
  const masterEnabled = byId('danmaku-master-enabled');
  const scheduleEnabled = byId('danmaku-schedule-enabled');
  const scheduleTimes = byId('danmaku-schedule-times');
  const closeAt = byId('danmaku-close-at');
  const openAt = byId('danmaku-open-at');
  const schedulePreview = byId('danmaku-schedule-preview');
  const scheduleError = byId('danmaku-schedule-error');
  const communityVoteThreshold = byId('danmaku-community-vote-threshold');
  const communityVoteThresholdError = byId('danmaku-community-vote-threshold-error');
  const ratePerMinute = byId('danmaku-rate-per-minute');
  const ratePerMinuteError = byId('danmaku-rate-per-minute-error');
  const rateMinInterval = byId('danmaku-rate-min-interval');
  const rateMinIntervalError = byId('danmaku-rate-min-interval-error');
  const scheduledForm = byId('danmaku-scheduled-form');
  const scheduledFeedback = byId('danmaku-scheduled-feedback');
  const scheduledStatus = byId('danmaku-scheduled-status');
  const scheduledState = byId('danmaku-scheduled-state');
  const scheduledSummary = byId('danmaku-scheduled-summary');
  const scheduledEnabled = byId('danmaku-scheduled-enabled');
  const scheduledInterval = byId('danmaku-scheduled-interval');
  const scheduledMessages = byId('danmaku-scheduled-messages');
  const scheduledCount = byId('danmaku-scheduled-count');
  const scheduledError = byId('danmaku-scheduled-error');
  const scheduledReload = byId('danmaku-scheduled-reload');
  const scheduledSave = byId('danmaku-scheduled-save');
  const tablist = byId('danmaku-tabs');
  const views = Object.fromEntries([
    ['mutes', '禁言记录'], ['messages', '近期弹幕'], ['history', '历史弹幕'], ['review', reviewText('admin.danmaku.review.tab', '屏蔽词复核')], ['words', '违禁词'],
  ].map(([key, label]) => [key, {
    key, label, button: byId(`danmaku-tab-${key}`),
    panel: byId(`danmaku-panel-${key}`), list: byId(`danmaku-${key}`),
  }]));
  const allViews = Object.values(views);
  const wordQuery = byId('danmaku-word-query');
  const wordScope = byId('danmaku-word-scope');
  const wordTerm = byId('danmaku-word-term');
  const searchButton = byId('danmaku-word-search-button');
  const addButton = byId('danmaku-word-add-button');
  const pager = byId('danmaku-word-pager');
  const pageLabel = byId('danmaku-word-page');
  const previousPage = byId('danmaku-word-prev');
  const nextPage = byId('danmaku-word-next');
  const durationLabels = new Map([
    ['10m', '10 分钟'], ['30m', '30 分钟'], ['24h', '24 小时'], ['3d', '3 天'], ['7d', '7 天'],
    ['30d', '30 天'], ['180d', '180 天'], ['permanent', '永久'],
  ]);
  const DEFAULT_RATE_LIMIT = Object.freeze({ perMinute: 2, minIntervalSeconds: 5 });
  const DEFAULT_COMMUNITY_VOTE_THRESHOLD = 6;
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  let active = views.mutes;
  let reading = null;
  let writing = false;
  let sessionExpired = false;
  let settingsSaved = null;
  let settingsDraft = null;
  let settingsActive = null;
  const rateErrorVersions = new WeakMap();
  let settingsLoading = false;
  let settingsSaving = false;
  let scheduleVisibilityVersion = 0;
  let scheduledSaved = null;
  let scheduledDraft = null;
  let scheduledLoading = false;
  let scheduledSaving = false;
  let inspectionPanel;
  let wordFilter = { query: '', scope: 'all', offset: 0 };
  let wordPage = null;
  let historyCursor = null;
  let historyHasMore = false;
  const reviewStatuses = ['pending', 'released', 'banned'];
  const liveWordReviews = new Map();
  const emptyReviewCursors = () => Object.fromEntries(reviewStatuses.map((status) => [status, null]));
  const emptyReviewMore = () => Object.fromEntries(reviewStatuses.map((status) => [status, false]));
  let reviewCursors = emptyReviewCursors();
  let reviewHasMoreByStatus = emptyReviewMore();
  let reviewPaginationStale = false;
  let reviewLoadingMore = false;
  let historyLoadingMore = false;
  let historyRetryFailed = false;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function actionButton(text, accessibleName, danger = false) {
    const button = element('button', danger ? 'button danger' : 'button', text);
    button.type = 'button';
    button.setAttribute('aria-label', accessibleName);
    button.setAttribute('data-moderation-action', '');
    return button;
  }

  function setStatus(tone, message) {
    feedback.dataset.tone = tone;
    status.textContent = message;
    loginLink.hidden = !sessionExpired;
    if (tone === 'error' && !danmakuView.hidden) feedback.scrollIntoView({ block: 'nearest' });
  }

  function showError(error, action, notice = '') {
    const lead = notice ? `${notice} ` : '';
    if (error.status === 401) {
      sessionExpired = true;
      allViews.forEach(({ list }) => list.replaceChildren());
      active.list.append(element('li', 'danmaku-empty', '重新登录后可刷新列表。'));
      wordPage = null;
      pager.hidden = true;
      setStatus('error', `${lead}登录已过期，请重新登录后刷新。`);
      return;
    }
    setStatus('error', `${lead}${action}失败。${error.message}`);
  }

  const clockTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  function isClockTime(value) {
    return typeof value === 'string' && clockTimePattern.test(value);
  }

  function copySettings(settings) {
    return {
      enabled: settings.enabled,
      schedule: {
        enabled: settings.schedule.enabled,
        closeAt: settings.schedule.closeAt,
        openAt: settings.schedule.openAt,
      },
      communityVoteThreshold: settings.communityVoteThreshold,
      rateLimit: {
        perMinute: settings.rateLimit.perMinute,
        minIntervalSeconds: settings.rateLimit.minIntervalSeconds,
      },
    };
  }

  function parseSettings(data) {
    const schedule = data?.schedule;
    const rateLimit = data?.rateLimit;
    const hasRateLimit = rateLimit !== undefined;
    const hasRatePerMinute = Boolean(rateLimit)
      && Object.prototype.hasOwnProperty.call(rateLimit, 'perMinute');
    const hasRateMinInterval = Boolean(rateLimit)
      && Object.prototype.hasOwnProperty.call(rateLimit, 'minIntervalSeconds');
    const hasCommunityVoteThreshold = Object.prototype.hasOwnProperty.call(data ?? {}, 'communityVoteThreshold');
    const perMinute = hasRatePerMinute ? rateLimit.perMinute : DEFAULT_RATE_LIMIT.perMinute;
    const minIntervalSeconds = hasRateMinInterval
      ? rateLimit.minIntervalSeconds : DEFAULT_RATE_LIMIT.minIntervalSeconds;
    const voteThreshold = hasCommunityVoteThreshold
      ? data.communityVoteThreshold : DEFAULT_COMMUNITY_VOTE_THRESHOLD;
    if (typeof data?.enabled !== 'boolean' || typeof data?.active !== 'boolean'
      || !schedule || typeof schedule !== 'object' || Array.isArray(schedule)
      || typeof schedule.enabled !== 'boolean'
      || !isClockTime(schedule.closeAt) || !isClockTime(schedule.openAt)
      || (schedule.enabled && schedule.closeAt === schedule.openAt)
      || (hasRateLimit && (!rateLimit || typeof rateLimit !== 'object' || Array.isArray(rateLimit)))
      || !Number.isInteger(perMinute) || perMinute < 1 || perMinute > 60
      || !Number.isInteger(minIntervalSeconds) || minIntervalSeconds < 0 || minIntervalSeconds > 60
      || !Number.isInteger(voteThreshold) || voteThreshold < 2 || voteThreshold > 20) {
      throw new Error('弹幕设置格式有误，请重新读取或联系管理员。');
    }
    return {
      settings: {
        enabled: data.enabled,
        schedule: {
          enabled: schedule.enabled,
          closeAt: schedule.closeAt,
          openAt: schedule.openAt,
        },
        communityVoteThreshold: voteThreshold,
        rateLimit: { perMinute, minIntervalSeconds },
      },
      active: data.active,
    };
  }

  function isSettingsDirty() {
    return Boolean(settingsDraft && settingsSaved
      && JSON.stringify(settingsDraft) !== JSON.stringify(settingsSaved));
  }

  function isScheduledDirty() {
    return Boolean(scheduledDraft && scheduledSaved
      && JSON.stringify(scheduledDraft) !== JSON.stringify(scheduledSaved));
  }

  function warnBeforeLeaving(event) {
    if (window.AdminShell?.leaveConfirmed) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function updateDraftWarning() {
    if (isSettingsDirty() || isScheduledDirty() || inspectionPanel?.dirty()) window.addEventListener('beforeunload', warnBeforeLeaving);
    else window.removeEventListener('beforeunload', warnBeforeLeaving);
  }

  function updateSettingsState() {
    const label = settingsLoading ? '正在读取设置…'
      : settingsSaving ? '正在保存设置…'
        : !settingsSaved ? '尚未读取'
          : isSettingsDirty() ? '有未保存的修改' : '已同步';
    settingsState.textContent = label;
    settingsState.dataset.state = isSettingsDirty() ? 'draft' : 'normal';
    updateDraftWarning();
  }

  function setSettingsMessage(tone, message) {
    settingsFeedback.dataset.tone = tone;
    settingsStatus.textContent = message;
  }

  function parseScheduledConfig(data) {
    if (typeof data?.enabled !== 'boolean'
      || !Number.isInteger(data.intervalMinutes) || data.intervalMinutes < 1 || data.intervalMinutes > 1440
      || !Array.isArray(data.messages) || data.messages.length > 20
      || !data.messages.every((message) => typeof message === 'string' && [...message].length <= 60)
      || (data.enabled && data.messages.length < 1)) {
      throw new Error('自动管理员消息配置格式有误，请重新读取或联系管理员。');
    }
    return {
      enabled: data.enabled,
      intervalMinutes: data.intervalMinutes,
      messages: [...data.messages],
    };
  }

  function scheduledLinesFromInput() {
    return scheduledMessages.value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  }

  function scheduledConfigSummary(config) {
    const enabled = config.enabled ? '已启用' : '已停用';
    return `当前已保存：自动管理员消息${enabled} · 每 ${config.intervalMinutes} 分钟 · ${config.messages.length} 条按顺序轮播。`;
  }

  function setScheduledMessage(tone, message) {
    scheduledFeedback.dataset.tone = tone;
    scheduledStatus.textContent = message;
  }

  function updateScheduledState() {
    const label = scheduledLoading ? '正在读取配置…'
      : scheduledSaving ? '正在保存配置…'
        : !scheduledSaved ? '尚未读取'
          : isScheduledDirty() ? '有未保存的修改' : '已同步';
    scheduledState.textContent = label;
    scheduledState.dataset.state = isScheduledDirty() ? 'draft' : 'normal';
    updateDraftWarning();
  }

  function updateScheduledCount() {
    const lines = scheduledLinesFromInput();
    const longest = lines.reduce((max, line) => Math.max(max, [...line].length), 0);
    scheduledCount.textContent = `${lines.length} / 20 条 · 最长 ${longest} / 60 字`;
    scheduledCount.dataset.invalid = String(lines.length > 20 || longest > 60);
  }

  function syncScheduledForm() {
    if (!scheduledDraft) return;
    scheduledEnabled.checked = scheduledDraft.enabled;
    scheduledInterval.value = String(scheduledDraft.intervalMinutes);
    scheduledMessages.value = scheduledDraft.messages.join('\n');
    updateScheduledCount();
  }

  function acceptScheduled(data) {
    const config = parseScheduledConfig(data);
    scheduledSaved = { ...config, messages: [...config.messages] };
    scheduledDraft = { ...config, messages: [...config.messages] };
    sessionExpired = false;
    scheduledError.hidden = true;
    scheduledError.textContent = '';
    syncScheduledForm();
    scheduledSummary.textContent = scheduledConfigSummary(config);
  }

  function updateEffectiveStatus() {
    if (!settingsSaved || typeof settingsActive !== 'boolean') {
      effectiveStatus.dataset.state = 'unknown';
      effectiveText.textContent = '当前生效状态尚未读取';
      return;
    }
    effectiveStatus.dataset.state = settingsActive ? 'on' : 'off';
    if (settingsActive) {
      effectiveText.textContent = '当前生效：弹幕已开启';
    } else if (!settingsSaved.enabled) {
      effectiveText.textContent = '当前生效：弹幕已关闭 · 手动总开关优先';
    } else if (settingsSaved.schedule.enabled) {
      effectiveText.textContent = '当前生效：弹幕已关闭 · 每日定时计划';
    } else {
      effectiveText.textContent = '当前生效：弹幕已关闭';
    }
  }

  function setScheduleFieldsVisible(visible) {
    const version = ++scheduleVisibilityVersion;
    if (visible) {
      scheduleTimes.hidden = false;
      scheduleTimes.classList.remove('is-leaving');
      return;
    }
    if (scheduleTimes.hidden) return;
    scheduleTimes.classList.add('is-leaving');
    const animations = scheduleTimes.getAnimations?.() || [];
    Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (version !== scheduleVisibilityVersion || settingsDraft?.schedule.enabled) return;
      scheduleTimes.hidden = true;
      scheduleTimes.classList.remove('is-leaving');
    });
  }

  function clearScheduleError() {
    scheduleError.hidden = true;
    scheduleError.textContent = '';
    closeAt.removeAttribute('aria-invalid');
    openAt.removeAttribute('aria-invalid');
  }

  function setScheduleError(message) {
    scheduleError.textContent = message;
    scheduleError.hidden = false;
    closeAt.setAttribute('aria-invalid', 'true');
    openAt.setAttribute('aria-invalid', 'true');
  }

  function setRateLimitError(input, error, message) {
    rateErrorVersions.set(error, (rateErrorVersions.get(error) || 0) + 1);
    error.classList.remove('is-leaving');
    error.textContent = message;
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
  }

  function clearRateLimitError(input, error) {
    input.removeAttribute('aria-invalid');
    const version = (rateErrorVersions.get(error) || 0) + 1;
    rateErrorVersions.set(error, version);
    if (error.hidden) {
      error.textContent = '';
      error.classList.remove('is-leaving');
      return;
    }
    error.classList.add('is-leaving');
    const animations = error.getAnimations?.() || [];
    Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (rateErrorVersions.get(error) !== version) return;
      error.hidden = true;
      error.textContent = '';
      error.classList.remove('is-leaving');
    });
  }

  function clearRateLimitErrors() {
    clearRateLimitError(communityVoteThreshold, communityVoteThresholdError);
    clearRateLimitError(ratePerMinute, ratePerMinuteError);
    clearRateLimitError(rateMinInterval, rateMinIntervalError);
  }

  function updateSchedulePreview() {
    if (!settingsDraft) {
      schedulePreview.textContent = '读取计划后显示每日执行时间。';
      return;
    }
    const { enabled, closeAt: closing, openAt: opening } = settingsDraft.schedule;
    if (!enabled) {
      schedulePreview.textContent = '每日计划已停用。重新启用后可编辑关闭和重开时刻。';
      return;
    }
    if (!isClockTime(closing) || !isClockTime(opening)) {
      schedulePreview.textContent = '请填写有效的 24 小时时间。';
      return;
    }
    if (closing === opening) {
      schedulePreview.textContent = '关闭与重新开启时间不能相同。';
      return;
    }
    const crossesMidnight = closing > opening;
    schedulePreview.textContent = crossesMidnight
      ? `每天 ${closing} 关闭，次日 ${opening} 重新开启（跨越午夜，北京时间）。`
      : `每天 ${closing} 关闭，并于 ${opening} 重新开启（北京时间）。`;
  }

  function syncSettingsForm() {
    if (!settingsDraft) return;
    masterEnabled.checked = settingsDraft.enabled;
    scheduleEnabled.checked = settingsDraft.schedule.enabled;
    closeAt.value = settingsDraft.schedule.closeAt;
    openAt.value = settingsDraft.schedule.openAt;
    communityVoteThreshold.value = String(settingsDraft.communityVoteThreshold);
    ratePerMinute.value = String(settingsDraft.rateLimit.perMinute);
    rateMinInterval.value = String(settingsDraft.rateLimit.minIntervalSeconds);
    setScheduleFieldsVisible(settingsDraft.schedule.enabled);
    updateSchedulePreview();
  }

  function acceptSettings(data) {
    const parsed = parseSettings(data);
    settingsSaved = copySettings(parsed.settings);
    settingsDraft = copySettings(parsed.settings);
    settingsActive = parsed.active;
    sessionExpired = false;
    clearScheduleError();
    clearRateLimitErrors();
    syncSettingsForm();
    updateEffectiveStatus();
  }

  function updateControls() {
    const busy = Boolean(reading || writing || settingsLoading || settingsSaving || scheduledLoading || scheduledSaving || historyLoadingMore || reviewLoadingMore);
    refreshButton.setAttribute('aria-disabled', String(busy));
    historyMoreButton.disabled = busy || sessionExpired;
    reviewMoreButton.disabled = busy || sessionExpired;
    reviewFilter.disabled = busy || sessionExpired;
    const mutationBusy = writing || settingsSaving || scheduledSaving;
    allViews.forEach(({ button }) => button.setAttribute('aria-disabled', String(mutationBusy)));
    searchButton.setAttribute('aria-disabled', String(mutationBusy));
    wordScope.disabled = mutationBusy;
    addButton.setAttribute('aria-disabled', String(busy || sessionExpired));
    previousPage.setAttribute('aria-disabled', String(busy || !wordPage?.offset));
    nextPage.setAttribute('aria-disabled', String(busy || !wordPage || wordPage.offset + wordPage.limit >= wordPage.total));
    for (const button of active.list.querySelectorAll('[data-moderation-action]')) {
      button.setAttribute('aria-disabled', String(busy || sessionExpired));
    }
    for (const list of [views.messages.list, views.history.list, views.review.list]) {
      for (const form of list.querySelectorAll('.danmaku-mute-form')) form.refreshMuteDuration?.();
    }
    masterEnabled.disabled = !settingsSaved || busy || sessionExpired;
    scheduleEnabled.disabled = !settingsSaved || busy || sessionExpired;
    closeAt.disabled = !settingsSaved || !settingsDraft?.schedule.enabled || busy || sessionExpired;
    openAt.disabled = !settingsSaved || !settingsDraft?.schedule.enabled || busy || sessionExpired;
    communityVoteThreshold.disabled = !settingsSaved || busy || sessionExpired;
    ratePerMinute.disabled = !settingsSaved || busy || sessionExpired;
    rateMinInterval.disabled = !settingsSaved || busy || sessionExpired;
    settingsReload.disabled = settingsLoading || settingsSaving;
    settingsSave.disabled = busy || !settingsSaved || !isSettingsDirty() || sessionExpired;
    scheduledEnabled.disabled = !scheduledSaved || busy || sessionExpired;
    scheduledInterval.disabled = !scheduledSaved || busy || sessionExpired;
    scheduledMessages.disabled = !scheduledSaved || busy || sessionExpired;
    scheduledReload.disabled = scheduledLoading || scheduledSaving;
    scheduledSave.disabled = busy || !scheduledSaved || !isScheduledDirty() || sessionExpired;
    updateSettingsState();
    updateScheduledState();
  }

  async function request(path, { method = 'GET', body, signal, ifMatch, withEtag = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (ifMatch) headers['If-Match'] = ifMatch;
    const options = { method, headers, signal, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetch(`/api/admin/danmaku/${path}`, options);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('无法连接后台，请稍后重试。');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(typeof data?.error === 'string' ? data.error : `请求失败（HTTP ${response.status}）。`);
      error.status = response.status;
      throw error;
    }
    return withEtag ? { data, etag: response.headers.get('ETag') } : data;
  }

  function dateElement(value, prefix = '') {
    if (value === null) return element('span', '', `${prefix}永久`);
    const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
    if (!Number.isFinite(parsed)) return element('span', '', `${prefix}时间未知`);
    const time = element('time', '', `${prefix}${dateFormat.format(parsed)}（北京时间）`);
    time.dateTime = value;
    return time;
  }

  function messageText(text) {
    const message = element('p', 'danmaku-message', text);
    message.dir = 'auto';
    return message;
  }

  function hasId(record) {
    return typeof record?.id === 'string' || typeof record?.id === 'number';
  }

  function isMuteRecord(record) {
    return hasId(record) && typeof record.duration === 'string'
      && (typeof record.expiresAt === 'string' || record.expiresAt === null)
      && typeof record.message?.text === 'string';
  }

  function durationLabel(duration) {
    if (durationLabels.has(duration)) return durationLabels.get(duration);
    const minutes = typeof duration === 'string' && /^([1-9]\d{0,3})m$/u.exec(duration);
    if (minutes && minutes[0] === duration && Number(minutes[1]) <= 1440) return `${minutes[1]} 分钟`;
    const hours = typeof duration === 'string' && /^(\d+)h$/u.exec(duration);
    if (hours && Number(hours[1]) >= 1 && Number(hours[1]) <= 4320) return `${hours[1]} 小时`;
    const days = typeof duration === 'string' && /^(\d+)d$/u.exec(duration);
    if (days && Number(days[1]) >= 1 && Number(days[1]) <= 180) return `${days[1]} 天`;
    return '期限未知';
  }

  function muteRow(record) {
    const item = element('li', 'danmaku-row');
    const meta = element('div', 'danmaku-meta');
    meta.append(
      element('span', 'danmaku-duration', durationLabel(record.duration)),
      dateElement(record.expiresAt, '解禁时间：'),
    );
    const unmute = actionButton('解除禁言', `解除禁言：${record.message.text.slice(0, 60)}`, true);
    unmute.classList.add('danmaku-unmute');
    unmute.addEventListener('click', () => save('解除禁言', unmute, item, async () => {
      const result = await request(`mutes/${encodeURIComponent(String(record.id))}`, { method: 'DELETE' });
      if (result?.removed !== true) throw new Error('服务器未确认解除禁言。');
      return '已解除禁言。';
    }, { removeRow: true }));
    item.append(element('p', 'danmaku-message-label', '被禁言的原消息'), messageText(record.message.text), meta, unmute);
    return item;
  }

  // One picker for every mute request: eight presets plus custom hours (1–4320) and days (1–180),
  // mirroring the durations parseMuteDuration accepts. The recent-message row and the blocked-word
  // review row share it, so both send exactly one of these values.
  // Pass an empty defaultPreset to keep the "pick a duration first" flow.
  function createMuteDurationControl(idPrefix, defaultPreset = '30m') {
    const busy = () => Boolean(writing || settingsSaving || scheduledSaving || sessionExpired);
    const unitName = `${idPrefix}-duration-unit`;
    const choices = element('fieldset', 'danmaku-mute-choices');
    choices.append(element('legend', '', reviewText('admin.danmaku.review.durationControl.legend', '禁言时长')));

    const presetChoice = element('input');
    presetChoice.type = 'radio';
    presetChoice.name = unitName;
    presetChoice.value = 'preset';
    presetChoice.id = `${idPrefix}-preset-unit`;
    const durations = element('select');
    durations.id = `${idPrefix}-preset`;
    durations.setAttribute('aria-label', reviewText('admin.danmaku.review.durationControl.presetAria', '预设禁言时长'));
    const placeholder = element('option', '', reviewText('admin.danmaku.review.durationControl.placeholder', '选择预设时长'));
    placeholder.value = '';
    durations.append(placeholder);
    // Preset labels come from the same localised source as the selected-duration text, so the
    // English / Japanese / Traditional Chinese consoles never mix in the Simplified strings.
    for (const value of durationLabels.keys()) {
      const option = element('option', '', reviewDurationLabel(value));
      option.value = value;
      durations.append(option);
    }
    if (durationLabels.has(defaultPreset)) {
      presetChoice.checked = true;
      durations.value = defaultPreset;
    }
    const presetLabel = element('label', 'danmaku-mute-choice');
    presetLabel.append(presetChoice, element('span', '', reviewText('admin.danmaku.review.durationControl.preset', '预设')), durations);

    const hoursChoice = element('input');
    hoursChoice.type = 'radio';
    hoursChoice.name = unitName;
    hoursChoice.value = 'hours';
    hoursChoice.id = `${idPrefix}-hours-unit`;
    const hours = element('input');
    hours.type = 'number';
    hours.id = `${idPrefix}-hours`;
    hours.min = '1';
    hours.max = '4320';
    hours.step = '1';
    hours.inputMode = 'numeric';
    hours.setAttribute('aria-label', reviewText('admin.danmaku.review.durationControl.hoursAria', '自定义禁言小时数，1 到 4320 的整数'));
    const hoursLabel = element('label', 'danmaku-mute-choice');
    hoursLabel.append(hoursChoice, element('span', '', reviewText('admin.danmaku.review.durationControl.hours', '小时')), hours);

    const daysChoice = element('input');
    daysChoice.type = 'radio';
    daysChoice.name = unitName;
    daysChoice.value = 'days';
    daysChoice.id = `${idPrefix}-days-unit`;
    const days = element('input');
    days.type = 'number';
    days.id = `${idPrefix}-days`;
    days.min = '1';
    days.max = '180';
    days.step = '1';
    days.inputMode = 'numeric';
    days.setAttribute('aria-label', reviewText('admin.danmaku.review.durationControl.daysAria', '自定义禁言天数，1 到 180 的整数'));
    const daysLabel = element('label', 'danmaku-mute-choice');
    daysLabel.append(daysChoice, element('span', '', reviewText('admin.danmaku.review.durationControl.days', '天')), days);

    const validation = element('p', 'danmaku-mute-validation', reviewText('admin.danmaku.review.durationControl.choose', '请选择预设时长，或填写小时 / 天数。'));
    validation.setAttribute('aria-live', 'polite');

    function customDuration(field, min, max, unit) {
      const value = field.value;
      return /^\d+$/u.test(value) && Number(value) >= min && Number(value) <= max ? `${Number(value)}${unit}` : null;
    }

    function getDuration() {
      if (presetChoice.checked) return durationLabels.has(durations.value) ? durations.value : null;
      if (hoursChoice.checked) return customDuration(hours, 1, 4320, 'h');
      if (daysChoice.checked) return customDuration(days, 1, 180, 'd');
      return null;
    }

    function describe(duration = getDuration()) {
      return duration ? reviewDurationLabel(duration) : '';
    }

    function refresh() {
      const duration = getDuration();
      validation.textContent = duration
        ? reviewText('admin.danmaku.review.durationControl.confirm', '确认时长：{duration}。', { duration: describe(duration) })
        : presetChoice.checked
          ? reviewText('admin.danmaku.review.durationControl.choosePreset', '请选择预设时长。')
          : hoursChoice.checked
            ? reviewText('admin.danmaku.review.durationControl.hoursRange', '请输入 1–4320 之间的整数小时。')
            : daysChoice.checked
              ? reviewText('admin.danmaku.review.durationControl.daysRange', '请输入 1–180 之间的整数天。')
              : reviewText('admin.danmaku.review.durationControl.choose', '请选择预设时长，或填写小时 / 天数。');
      const disabled = busy();
      for (const input of [durations, hours, days, presetChoice, hoursChoice, daysChoice]) input.disabled = disabled;
      control.onChange?.(duration);
      return duration;
    }

    for (const input of [presetChoice, hoursChoice, daysChoice]) input.addEventListener('change', refresh);
    durations.addEventListener('change', () => {
      presetChoice.checked = true;
      refresh();
    });
    hours.addEventListener('input', () => {
      hoursChoice.checked = true;
      refresh();
    });
    days.addEventListener('input', () => {
      daysChoice.checked = true;
      refresh();
    });

    choices.append(presetLabel, hoursLabel, daysLabel);
    // onChange lets the owning row re-sync its own submit buttons with the current selection.
    const control = { root: choices, validation, getDuration, describe, refresh, onChange: null };
    return control;
  }

  function messageRow(record) {
    const item = element('li', 'danmaku-row danmaku-recent-row');
    const content = element('div');
    const meta = element('div', 'danmaku-meta');
    meta.append(dateElement(record.createdAt));
    content.append(messageText(record.text), meta);
    item.append(content);
    if (record.kind === 'moderation') {
      item.classList.add('danmaku-moderation-row');
      meta.prepend(element('span', 'danmaku-moderation-badge', '管理事件'));
      return item;
    }
    if (record.kind === 'ai') {
      meta.prepend(element('span', 'danmaku-ai-badge', '哦鲸鲸'));
      return item;
    }
    if (Number.isInteger(record.groupTag) && record.groupTag >= 1 && record.groupTag <= 8) {
      const groupTag = element('span', 'danmaku-group-tag', `${record.groupTag}群`);
      groupTag.dataset.groupTag = String(record.groupTag);
      meta.prepend(groupTag);
    }
    if (record.admin === true) {
      item.dataset.admin = 'true';
      meta.prepend(element('span', 'danmaku-admin-badge', '管理员'));
      return item;
    }

    // An empty default keeps this panel's explicit "pick a duration first" flow.
    const duration = createMuteDurationControl(`mute-${record.id}`, '');
    const form = element('form', 'danmaku-mute-form');
    const mute = actionButton('确认', `确认禁言这条弹幕的发送者：${record.text.slice(0, 60)}`, true);
    mute.classList.add('danmaku-mute-confirm');
    const actions = element('div', 'danmaku-mute-actions');
    actions.append(mute);
    form.append(duration.root, duration.validation, actions);

    function refreshConfirm() {
      mute.disabled = !duration.getDuration() || Boolean(writing || settingsSaving || scheduledSaving || sessionExpired);
    }

    duration.onChange = refreshConfirm;
    form.refreshMuteDuration = () => duration.refresh();
    form.addEventListener('submit', (event) => event.preventDefault());
    mute.addEventListener('click', () => {
      const selected = duration.getDuration();
      if (!selected || writing || mute.disabled) return;
      save('禁言', mute, item, async () => {
        const nonceResponse = await request('nonce?action=mute');
        if (typeof nonceResponse?.nonce !== 'string' || nonceResponse.nonce.length === 0) {
          throw new Error('服务器未提供禁言操作凭据。');
        }
        const data = await request('mutes', {
          method: 'POST',
          body: { nonce: nonceResponse.nonce, messageId: record.id, duration: selected },
        });
        if (!isMuteRecord(data?.mute)) throw new Error('服务器未确认禁言。');
        return selected === 'permanent' ? '已永久禁言。' : `已禁言 ${durationLabel(selected)}。`;
      }, { removeRow: true });
    });
    item.append(form);
    duration.refresh();
    return item;
  }

  function historyRow(record) {
    const item = messageRow(record);
    const identity = element('span', 'danmaku-history-identity');
    if (record.kind === 'ai') {
      identity.textContent = '系统';
    } else if (record.member === true) {
      const nickname = typeof record.nickname === 'string' ? record.nickname.trim() : '';
      identity.textContent = nickname || '已注册用户';
    } else if (record.kind === 'moderation' || record.admin) {
      identity.textContent = record.nickname || '系统';
    } else {
      const ip = typeof record.ip === 'string' ? record.ip : '';
      identity.textContent = ip || '访客';
    }
    item.querySelector('.danmaku-meta')?.prepend(identity);
    return item;
  }

  function isHistoryPage(data) {
    return Array.isArray(data?.messages) && data.messages.length <= 100
      && data.messages.every((record) => hasId(record) && typeof record.text === 'string'
        && typeof record.createdAt === 'string')
      && (data.nextCursor === null || typeof data.nextCursor === 'string')
      && (!data.hasMore || typeof data.nextCursor === 'string')
      && typeof data.hasMore === 'boolean' && Number.isInteger(data.retentionDays);
  }

  async function getHistoryPage(cursor, signal) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const data = await request(`history${query}`, { signal });
    if (!isHistoryPage(data)) throw new Error('服务器返回的历史弹幕格式有误。');
    return data;
  }

  function isWord(entry) {
    return typeof entry?.term === 'string' && (entry.source === 'builtin' || entry.source === 'custom')
      && typeof entry.enabled === 'boolean';
  }

  async function addWord(term) {
    const entry = await request('words', { method: 'POST', body: { term } });
    if (!isWord(entry) || !entry.enabled) throw new Error('服务器未确认启用词条。');
    return `已${entry.source === 'builtin' ? '恢复' : '添加'}「${entry.term}」。`;
  }

  function wordRow(entry) {
    const item = element('li', 'danmaku-row danmaku-word-row');
    const builtin = entry.source === 'builtin';
    const name = builtin ? '内置' : '自定义';
    const content = element('div');
    content.append(element('bdi', 'danmaku-word-term', entry.term), element('p', 'danmaku-meta', `${name} · ${entry.enabled ? '启用中' : '已停用'}`));
    const verb = entry.enabled ? (builtin ? '停用' : '删除') : '恢复';
    const button = actionButton(verb, `${verb}词条：${entry.term}`, !builtin && entry.enabled);
    button.addEventListener('click', () => save(`${verb}词条`, button, item, async () => {
      if (!entry.enabled) return addWord(entry.term);
      const result = await request('words', { method: 'DELETE', body: { term: entry.term } });
      if (result?.removed !== true) throw new Error(`服务器未确认${verb}词条。`);
      return `已${verb}「${entry.term}」。`;
    }, { removeRow: !builtin || (!entry.enabled && wordFilter.scope === 'disabled') }));
    item.append(content, button);
    return item;
  }

  async function getWordPage(signal) {
    const params = new URLSearchParams({ ...wordFilter, offset: String(wordFilter.offset) });
    async function get() {
      const page = await request(`words?${params}`, { signal });
      if (!Array.isArray(page?.items) || !page.items.every(isWord)
        || !Number.isSafeInteger(page.total) || page.total < 0
        || !Number.isSafeInteger(page.offset) || page.offset < 0
        || !Number.isSafeInteger(page.limit) || page.limit < 1) {
        throw new Error('词库数据格式有误。');
      }
      return page;
    }
    const page = await get();
    if (page.offset === 0 || page.offset < page.total) return page;
    // Removing the last item on a page can make its offset fall outside the results.
    const lastOffset = Math.floor(Math.max(0, page.total - 1) / page.limit) * page.limit;
    params.set('offset', String(lastOffset));
    return get();
  }

  function reviewDateLabel(value) {
    const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
    if (!Number.isFinite(timestamp)) return reviewText('admin.danmaku.review.time.unknown', '时间未知');
    const locales = { 'zh-CN': 'zh-CN', 'zh-Hant': 'zh-TW', en: 'en-US', ja: 'ja-JP' };
    return new Intl.DateTimeFormat(locales[document.documentElement.lang] || 'zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(timestamp);
  }

  function reviewDurationLabel(duration) {
    if (duration === 'permanent') return reviewText('admin.danmaku.review.duration.permanent', '永久');
    const match = /^(\d+)(m|h|d)$/u.exec(typeof duration === 'string' ? duration : '');
    if (!match) return reviewText('admin.danmaku.review.duration.unknown', '期限未知');
    const units = { m: 'admin.danmaku.review.duration.minutes', h: 'admin.danmaku.review.duration.hours', d: 'admin.danmaku.review.duration.days' };
    const fallbacks = { m: '{count} 分钟', h: '{count} 小时', d: '{count} 天' };
    return reviewText(units[match[2]], fallbacks[match[2]], { count: Number(match[1]) });
  }

  function reviewStatusLabel(status) {
    const keys = {
      pending: ['admin.danmaku.review.status.pending', '待复核'],
      released: ['admin.danmaku.review.status.released', '已放行'],
      banned: ['admin.danmaku.review.status.banned', '已封禁'],
    };
    const entry = keys[status];
    return entry ? reviewText(entry[0], entry[1]) : reviewText('admin.danmaku.review.reason.unknown', '状态未知');
  }

  function reviewMuteDetail(mute, lookupUnavailable) {
    if (lookupUnavailable) return reviewText('admin.danmaku.review.mute.unavailable', '目前无法核对生效中的禁言记录。');
    if (!mute) return reviewText('admin.danmaku.review.mute.none', '目前没有与此弹幕关联的生效禁言。历史接口不保存已到期的禁言详情，因此无法核实当时的处罚。');
    const expiresAt = mute.expiresAt === null
      ? reviewText('admin.danmaku.review.duration.permanent', '永久')
      : reviewDateLabel(mute.expiresAt);
    return reviewText('admin.danmaku.review.mute.active', '实际处罚：已禁言 {duration}；服务器回传到期时间：{expiresAt}。', {
      duration: reviewDurationLabel(mute.duration), expiresAt,
    });
  }

  function wordReviewRow(record, { mute = null, muteLookupUnavailable = false, actionResult = null, requestedDuration = null } = {}) {
    const item = element('li', 'danmaku-row danmaku-review-row');
    item.setAttribute('data-review-id', record.id);
    const content = element('div', 'danmaku-review-copy');
    const heading = element('div', 'danmaku-meta danmaku-review-heading');
    const badge = element('span', 'danmaku-duration danmaku-review-status-badge', reviewStatusLabel(record.status));
    badge.dataset.status = record.status;
    heading.append(badge);
    if (typeof record.message.nickname === 'string' && record.message.nickname.trim()) {
      heading.append(element('span', 'danmaku-review-nickname', record.message.nickname.trim()));
    }
    const textLabel = element('p', 'danmaku-message-label', reviewText('admin.danmaku.review.original', '弹幕原文'));
    const text = element('p', 'danmaku-message', record.message.text);
    text.dir = 'auto';
    if (record.status === 'pending') item.dataset.reviewState = 'word-blocked';
    const receivedAt = reviewDateLabel(record.receivedAt || record.message.createdAt);
    const metaText = reviewText('admin.danmaku.review.received', '收到时间：{time}（北京时间）', { time: receivedAt });
    const meta = element('p', 'danmaku-meta', `${metaText}${record.matchedWordKey ? ` · ${reviewText('admin.danmaku.review.reason.key', '命中规则键：{key}', { key: record.matchedWordKey })}` : ''}`);
    content.append(heading, textLabel, text, meta);

    if (record.status === 'pending') {
      const reason = record.reason === 'blocked_word'
        ? reviewText('admin.danmaku.review.reason.blockedWord', '命中已启用的屏蔽词规则。')
        : reviewText('admin.danmaku.review.reason.unknown', '服务器未提供复核原因。');
      content.append(element('p', 'danmaku-meta danmaku-review-detail', `${reviewText('admin.danmaku.review.reason.label', '未处理原因')}：${reason}`));
    } else if (record.status === 'released') {
      if (record.decidedAt) content.append(element('p', 'danmaku-meta danmaku-review-detail', reviewText('admin.danmaku.review.decided', '处理时间：{time}（北京时间）', { time: reviewDateLabel(record.decidedAt) })));
      if (actionResult || record.publishedAt) content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.release', '服务器已确认：弹幕已放行并进入公开流。')));
    } else if (record.status === 'banned') {
      if (record.decidedAt) content.append(element('p', 'danmaku-meta danmaku-review-detail', reviewText('admin.danmaku.review.decided', '处理时间：{time}（北京时间）', { time: reviewDateLabel(record.decidedAt) })));
      const sanction = actionResult?.sanction ?? record.sanction;
      const noMute = {
        protected_sender: ['admin.danmaku.review.mute.protected', '已封禁这条弹幕；复核队列不能禁言管理账号。'],
        already_muted: ['admin.danmaku.review.mute.existing', '已封禁这条弹幕；发送者已有禁言，本次没有新增处罚。'],
        no_subject: ['admin.danmaku.review.mute.noSubject', '已封禁这条弹幕；未能关联发送者，没有执行禁言。'],
      };
      if (sanction?.muted === true && sanction.duration === 'permanent' && (sanction.expiresAt === null || sanction.expiresAt === undefined)) {
        content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.mute.activePermanent', '实际处罚：已永久禁言；服务端未设置到期时间。')));
      } else if (sanction?.muted === true && typeof sanction.duration === 'string' && Number.isFinite(Date.parse(sanction.expiresAt))) {
        content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.mute.active', '实际处罚：禁言 {duration}；服务端到期时间：{expiresAt}。', {
          duration: reviewDurationLabel(sanction.duration), expiresAt: reviewDateLabel(sanction.expiresAt),
        })));
      } else if (sanction?.muted === false && Object.hasOwn(noMute, sanction.reason)) {
        content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText(...noMute[sanction.reason])));
      } else if (actionResult?.muted === true) {
        if (requestedDuration === 'permanent' && (actionResult.expiresAt === null || actionResult.expiresAt === undefined)) {
          content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.banPermanent', '服务器已确认弹幕撤下，并对发送者永久禁言。')));
        } else if (typeof actionResult.expiresAt === 'string') {
          content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.ban', '服务器已确认弹幕撤下；本次请求禁言 {duration}；服务器到期时间：{expiresAt}。', {
            duration: reviewDurationLabel(requestedDuration), expiresAt: reviewDateLabel(actionResult.expiresAt),
          })));
        } else {
          content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.banNoExpiry', '服务器已确认弹幕撤下并执行禁言（本次请求 {duration}），但未回传到期时间。', {
            duration: reviewDurationLabel(requestedDuration),
          })));
        }
      } else if (actionResult?.muted === false) {
        content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.noMute', '服务器已确认弹幕撤下，但未执行禁言，因此没有禁言时长或到期时间。')));
      } else {
        content.append(element('p', 'danmaku-meta danmaku-review-detail', reviewMuteDetail(mute, muteLookupUnavailable)));
      }
    }
    item.append(content);

    if (record.status === 'pending') {
      const duration = createMuteDurationControl(`review-${record.id}`);
      const form = element('form', 'danmaku-mute-form danmaku-review-decide');
      // Pressing Enter in the custom hours/days fields must not perform a native form submit.
      form.addEventListener('submit', (event) => event.preventDefault());
      const actions = element('div', 'danmaku-review-actions');
      const allowLabel = reviewText('admin.danmaku.review.action.release', '放行');
      const banLabel = reviewText('admin.danmaku.review.action.ban', '封禁并禁言');
      const allow = actionButton(allowLabel, allowLabel);
      const ban = actionButton(banLabel, banLabel, true);
      const manageLabel = reviewText('admin.danmaku.review.action.manageWords', '屏蔽词设置');
      const manage = actionButton(manageLabel, manageLabel);
      let actionBusy = false;
      let actionLocked = false;
      const updateActionButtons = () => {
        const locked = actionBusy || actionLocked || sessionExpired;
        allow.disabled = manage.disabled = locked;
        ban.disabled = locked || !duration.getDuration();
      };
      const confirmBanMessage = (selected) => selected === 'permanent'
        ? reviewText('admin.danmaku.review.action.confirmBanPermanent', '确定封禁此弹幕并永久禁言发送者？')
        : reviewText('admin.danmaku.review.action.confirmBan', '确定封禁此弹幕并对发送者禁言 {duration}？', { duration: duration.describe(selected) });
      const decide = (action, trigger, requested) => {
        if (actionBusy || actionLocked || reading || writing || settingsLoading || settingsSaving || scheduledLoading || scheduledSaving || sessionExpired) return;
        actionBusy = true;
        updateActionButtons();
        const actionName = action === 'release'
          ? reviewText('admin.danmaku.review.action.release', '放行弹幕')
          : reviewText('admin.danmaku.review.action.ban', '封禁弹幕');
        void save(actionName, trigger, item, async () => {
          const nonce = await request('nonce?action=review');
          if (typeof nonce?.nonce !== 'string' || nonce.nonce.length === 0) {
            throw new Error(reviewText('admin.danmaku.review.error.nonce', '服务器未提供复核凭据。'));
          }
          let submitted = false;
          try {
            submitted = true;
            const result = await request('word-review', { method: 'POST', body: {
              nonce: nonce.nonce, messageId: record.id, action,
              ...(action === 'ban' ? { duration: requested } : {}),
            } });
            const expectedStatus = action === 'release' ? 'released' : 'banned';
            if (result?.id !== record.id || result.status !== expectedStatus || result.action !== action ||
                (action === 'ban' && typeof result.muted !== 'boolean') ||
                (result.expiresAt !== undefined && result.expiresAt !== null &&
                  (typeof result.expiresAt !== 'string' || !Number.isFinite(Date.parse(result.expiresAt))))) {
              throw new Error(reviewText('admin.danmaku.review.error.format', '服务器返回的复核记录格式有误。'));
            }
            actionLocked = true;
            const updatedRecord = { ...record, status: expectedStatus };
            item.classList.add('is-leaving');
            await Promise.allSettled((item.getAnimations?.() || []).map((animation) => animation.finished));
            item.replaceWith(wordReviewRow(updatedRecord, {
              actionResult: action === 'ban' ? result : null,
              requestedDuration: action === 'ban' ? requested : null,
            }));
            reviewPaginationStale = true;
            reviewMoreButton.hidden = false;
            reviewMoreButton.textContent = reviewText('admin.danmaku.review.stale', '记录已处理，载入较早记录前请先重新整理。');
            reviewStatus.textContent = reviewText('admin.danmaku.review.stale', '记录已处理，载入较早记录前请先重新整理。');
            if (action === 'release') return reviewText('admin.danmaku.review.outcome.release', '服务器已确认：弹幕已放行并进入公开流。');
            if (!result.muted) return reviewText('admin.danmaku.review.outcome.noMute', '服务器已确认弹幕撤下，但未执行禁言，因此没有禁言时长或到期时间。');
            if (requested === 'permanent' && (result.expiresAt === null || result.expiresAt === undefined)) {
              return reviewText('admin.danmaku.review.outcome.banPermanent', '服务器已确认弹幕撤下，并对发送者永久禁言。');
            }
            if (typeof result.expiresAt === 'string') {
              return reviewText('admin.danmaku.review.outcome.ban', '服务器已确认弹幕撤下；本次请求禁言 {duration}；服务器到期时间：{expiresAt}。', {
                duration: reviewDurationLabel(requested), expiresAt: reviewDateLabel(result.expiresAt),
              });
            }
            return reviewText('admin.danmaku.review.outcome.banNoExpiry', '服务器已确认弹幕撤下并执行禁言（本次请求 {duration}），但未回传到期时间。', {
              duration: reviewDurationLabel(requested),
            });
          } catch (error) {
            if (submitted) {
              actionLocked = true;
              content.append(element('p', 'danmaku-meta danmaku-review-result', reviewText('admin.danmaku.review.outcome.unknown', '无法确认操作结果。为避免重复处理，此列操作已锁定；请重新整理记录核对状态。')));
              updateActionButtons();
            }
            throw error;
          } finally {
            actionBusy = false;
            updateActionButtons();
          }
        }, { reload: false });
      };
      allow.addEventListener('click', () => decide('release', allow, null));
      ban.addEventListener('click', () => {
        const selected = duration.getDuration();
        duration.refresh();
        if (!selected || !window.confirm(confirmBanMessage(selected))) return;
        decide('ban', ban, selected);
      });
      manage.addEventListener('click', () => { activate(views.words); wordQuery.focus(); });
      duration.onChange = updateActionButtons;
      form.refreshMuteDuration = () => duration.refresh();
      actions.append(allow, ban, manage);
      form.append(duration.root, duration.validation, actions);
      item.append(form);
      duration.refresh();
    }
    return item;
  }

  function validReviewPage(data, status) {
    return Array.isArray(data?.records) && data.records.length <= 50 && data.records.every((record) =>
      typeof record.id === 'string' && record.status === status && typeof record.message?.text === 'string' &&
      typeof record.message.createdAt === 'string' && Number.isFinite(Date.parse(record.message.createdAt)) &&
      typeof record.receivedAt === 'string' && Number.isFinite(Date.parse(record.receivedAt)) &&
      record.reason === 'blocked_word' && (record.decidedAt === undefined ||
        (typeof record.decidedAt === 'string' && Number.isFinite(Date.parse(record.decidedAt)))) &&
      (record.matchedWordKey === undefined || typeof record.matchedWordKey === 'string')) &&
      (data.nextCursor === null || typeof data.nextCursor === 'string') && typeof data.hasMore === 'boolean' &&
      (!data.hasMore || typeof data.nextCursor === 'string');
  }

  async function fetchWordReviewPage(signal, { append = false } = {}) {
    const selected = reviewStatuses.includes(reviewFilter.value) ? reviewFilter.value : 'all';
    if (!append) {
      reviewCursors = emptyReviewCursors();
      reviewHasMoreByStatus = emptyReviewMore();
      reviewPaginationStale = false;
    }
    const statuses = selected === 'all' ? reviewStatuses : [selected];
    const requested = statuses.filter((status) => !append || reviewHasMoreByStatus[status]);
    const pages = await Promise.all(requested.map(async (status) => {
      const params = new URLSearchParams({ limit: '50', status });
      if (append && reviewCursors[status]) params.set('cursor', reviewCursors[status]);
      const data = await request(`word-review?${params}`, { signal });
      if (!validReviewPage(data, status)) throw new Error(reviewText('admin.danmaku.review.error.format', '服务器返回的复核记录格式有误。'));
      return { status, data };
    }));
    const nextCursors = { ...reviewCursors };
    const nextHasMore = { ...reviewHasMoreByStatus };
    for (const { status, data } of pages) {
      nextCursors[status] = data.nextCursor;
      nextHasMore[status] = data.hasMore;
    }
    let records = pages.flatMap(({ data }) => data.records);
    records.sort((left, right) => Date.parse(right.receivedAt) - Date.parse(left.receivedAt) || String(right.id).localeCompare(String(left.id)));
    const existing = append
      ? new Set(Array.from(reviewList.querySelectorAll('[data-review-id]'), (row) => row.getAttribute('data-review-id')))
      : new Set();
    records = records.filter((record) => !existing.has(String(record.id)));

    const bannedIds = new Set(records.filter((record) => record.status === 'banned' && !record.sanction).map((record) => record.id));
    const muteByMessage = new Map();
    let muteLookupUnavailable = false;
    if (bannedIds.size) {
      try {
        const data = await request('mutes', { signal });
        if (!Array.isArray(data?.mutes) || !data.mutes.every((mute) => isMuteRecord(mute) &&
            typeof mute.message.id === 'string' && (mute.expiresAt === null || Number.isFinite(Date.parse(mute.expiresAt))))) {
          throw new Error('invalid mute response');
        }
        for (const mute of data.mutes) if (bannedIds.has(mute.message.id)) muteByMessage.set(mute.message.id, mute);
      } catch (error) {
        if (signal?.aborted || error.status === 401) throw error;
        muteLookupUnavailable = true;
      }
    }
    return {
      records, cursors: nextCursors, hasMoreByStatus: nextHasMore,
      hasMore: statuses.some((status) => nextHasMore[status]), muteByMessage, muteLookupUnavailable,
      selected,
    };
  }

  function commitReviewPage(page) {
    reviewCursors = { ...page.cursors };
    reviewHasMoreByStatus = { ...page.hasMoreByStatus };
    reviewPaginationStale = false;
    reviewMoreButton.hidden = !page.hasMore;
    reviewMoreButton.textContent = reviewText('admin.danmaku.review.more', '载入较早记录');
    reviewMoreButton.disabled = false;
    reviewFilter.disabled = sessionExpired;
  }

  function emptyReviewLabel(selected) {
    const keys = {
      all: ['admin.danmaku.review.empty.all', '保留期内没有复核记录。'],
      pending: ['admin.danmaku.review.empty.pending', '目前没有待复核弹幕。'],
      released: ['admin.danmaku.review.empty.released', '目前没有已放行记录。'],
      banned: ['admin.danmaku.review.empty.banned', '目前没有已封禁记录。'],
    };
    const entry = keys[selected] || keys.all;
    return reviewText(entry[0], entry[1]);
  }

  async function getRows(view, signal) {
    if (view === views.words) {
      const page = await getWordPage(signal);
      const last = Math.min(page.offset + page.items.length, page.total);
      const count = page.items.length ? `共 ${page.total} 条 · 第 ${page.offset + 1}–${last} 条` : `共 ${page.total} 条`;
      return { rows: page.items.map(wordRow), page, count, empty: '没有符合条件的词条。' };
    }
    if (view === views.review) {
      const page = await fetchWordReviewPage(signal);
      return {
        rows: page.records.map((record) => wordReviewRow(record, {
          mute: page.muteByMessage.get(record.id), muteLookupUnavailable: page.muteLookupUnavailable,
        })),
        reviewPage: page,
        count: reviewText('admin.danmaku.review.count', '已读取 {count} 条复核记录。', { count: page.records.length }),
        empty: emptyReviewLabel(page.selected),
      };
    }
    if (view === views.history) {
      const page = await getHistoryPage(null, signal);
      return {
        rows: page.messages.map(historyRow), historyPage: page,
        count: `已读取 ${page.messages.length} 条历史弹幕；保留 ${page.retentionDays} 天。`,
        empty: '保留期内没有历史弹幕。',
      };
    }

    const data = await request(view.key, { signal });
    if (view === views.mutes && Array.isArray(data?.mutes) && data.mutes.every(isMuteRecord)) {
      return { rows: data.mutes.map(muteRow), count: `有 ${data.mutes.length} 条生效中的禁言。`, empty: '目前没有生效中的禁言。' };
    }
    if (view === views.messages && Array.isArray(data?.messages) && data.messages.every((record) => (
      hasId(record) && typeof record.text === 'string' && typeof record.createdAt === 'string'
    ))) {
      const pending = Array.isArray(data.wordReviews) ? data.wordReviews.filter(record => validReviewPage({
        records: [record], nextCursor: null, hasMore: false,
      }, 'pending')) : [];
      return { rows: [...pending.map(record => wordReviewRow(record)), ...data.messages.map(messageRow)],
        count: `有 ${data.messages.length + pending.length} 条近期弹幕。`, empty: '目前没有可管理的近期弹幕。' };
    }
    throw new Error('服务器返回的列表格式有误。');
  }

  // Reads only replace their own form and can overlap mutations in another panel.
  async function loadSettings() {
    if (settingsLoading || settingsSaving) return;
    settingsLoading = true;
    setSettingsMessage('neutral', '正在读取弹幕设置…');
    updateControls();
    try {
      acceptSettings(await request('settings'));
      setSettingsMessage('neutral', `设置已读取。${effectiveText.textContent}`);
    } catch (error) {
      setSettingsMessage('error', `读取设置失败。${error.message}`);
      showError(error, '读取弹幕设置');
    } finally {
      settingsLoading = false;
      updateControls();
    }
  }

  async function loadScheduledConfig() {
    if (scheduledLoading || scheduledSaving) return;
    scheduledLoading = true;
    setScheduledMessage('neutral', '正在读取自动管理员消息配置…');
    updateControls();
    try {
      acceptScheduled(await request('scheduled'));
      setScheduledMessage('neutral', `配置已读取。${scheduledConfigSummary(scheduledSaved)}`);
    } catch (error) {
      setScheduledMessage('error', `读取轮播配置失败。${error.message}`);
      showError(error, '读取自动管理员消息配置');
    } finally {
      scheduledLoading = false;
      updateControls();
    }
  }

  function clearScheduledError() {
    scheduledError.hidden = true;
    scheduledError.textContent = '';
  }

  function setScheduledError(message) {
    scheduledError.textContent = message;
    scheduledError.hidden = false;
  }

  function updateScheduledDraft() {
    if (!scheduledDraft || scheduledLoading || scheduledSaving) return;
    scheduledDraft.enabled = scheduledEnabled.checked;
    scheduledDraft.intervalMinutes = scheduledInterval.value === '' ? null : scheduledInterval.valueAsNumber;
    scheduledDraft.messages = scheduledLinesFromInput();
    clearScheduledError();
    updateScheduledCount();
    updateControls();
  }

  function scheduledPayloadFromForm() {
    const intervalMinutes = scheduledInterval.valueAsNumber;
    const messages = scheduledLinesFromInput();
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
      setScheduledError('发送间隔必须是 1 到 1440 之间的整数分钟。');
      scheduledInterval.focus();
      return null;
    }
    if (messages.length > 20) {
      setScheduledError('轮播消息最多 20 条，请调整后再保存。');
      scheduledMessages.focus();
      return null;
    }
    const tooLong = messages.findIndex((message) => [...message].length > 60);
    if (tooLong >= 0) {
      setScheduledError(`第 ${tooLong + 1} 条消息超过 60 个字符，请缩短后再保存。`);
      scheduledMessages.focus();
      return null;
    }
    if (scheduledEnabled.checked && messages.length === 0) {
      setScheduledError('启用自动轮播时至少需要一条消息。');
      scheduledMessages.focus();
      return null;
    }
    clearScheduledError();
    return { enabled: scheduledEnabled.checked, intervalMinutes, messages };
  }

  async function saveScheduledConfig(event) {
    event.preventDefault();
    if (reading || writing || settingsLoading || settingsSaving || scheduledLoading || scheduledSaving || sessionExpired || !scheduledDraft) return;

    scheduledDraft = {
      enabled: scheduledEnabled.checked,
      intervalMinutes: scheduledInterval.value === '' ? null : scheduledInterval.valueAsNumber,
      messages: scheduledLinesFromInput(),
    };
    const payload = scheduledPayloadFromForm();
    if (!payload) return;

    scheduledSaving = true;
    setScheduledMessage('neutral', '正在保存自动管理员消息配置…');
    updateControls();
    try {
      acceptScheduled(await request('scheduled', { method: 'PUT', body: payload }));
      const currentConfig = scheduledConfigSummary(scheduledSaved);
      setScheduledMessage('success', `轮播配置已保存并生效。${currentConfig}`);
      setStatus('success', '自动管理员消息轮播配置已保存。');
    } catch (error) {
      setScheduledMessage('error', `保存轮播配置失败。${error.message}`);
      showError(error, '保存自动管理员消息配置');
      if (error.status === 401 && scheduledForm.contains(document.activeElement) && !danmakuView.hidden) loginLink.focus();
    } finally {
      scheduledSaving = false;
      updateControls();
    }
  }

  function validateSettingsDraft() {
    clearScheduleError();
    clearRateLimitErrors();
    if (!settingsDraft || !isClockTime(settingsDraft.schedule.closeAt) || !isClockTime(settingsDraft.schedule.openAt)) {
      setScheduleError('请填写有效的 24 小时时间。');
      (isClockTime(settingsDraft?.schedule.closeAt) ? openAt : closeAt).focus();
      return false;
    }
    if (settingsDraft.schedule.enabled && settingsDraft.schedule.closeAt === settingsDraft.schedule.openAt) {
      setScheduleError('每日关闭时间和重新开启时间不能相同。');
      openAt.focus();
      return false;
    }
    let firstInvalid = null;
    if (!Number.isInteger(settingsDraft.rateLimit.perMinute)
      || settingsDraft.rateLimit.perMinute < 1 || settingsDraft.rateLimit.perMinute > 60) {
      setRateLimitError(ratePerMinute, ratePerMinuteError, '每 60 秒最多发送条数必须是 1–60 的整数。');
      firstInvalid = ratePerMinute;
    }
    if (!Number.isInteger(settingsDraft.rateLimit.minIntervalSeconds)
      || settingsDraft.rateLimit.minIntervalSeconds < 0 || settingsDraft.rateLimit.minIntervalSeconds > 60) {
      setRateLimitError(rateMinInterval, rateMinIntervalError, '两条访客消息的最少间隔必须是 0–60 的整数。');
      firstInvalid ||= rateMinInterval;
    }
    if (!Number.isInteger(settingsDraft.communityVoteThreshold)
      || settingsDraft.communityVoteThreshold < 2 || settingsDraft.communityVoteThreshold > 20) {
      setRateLimitError(communityVoteThreshold, communityVoteThresholdError, '社区禁言所需票数必须是 2–20 的整数。');
      firstInvalid ||= communityVoteThreshold;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return false;
    }
    return true;
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (reading || writing || settingsLoading || settingsSaving || scheduledLoading || scheduledSaving || sessionExpired || !settingsDraft) return;

    settingsDraft = {
      enabled: masterEnabled.checked,
      schedule: {
        enabled: scheduleEnabled.checked,
        closeAt: closeAt.value,
        openAt: openAt.value,
      },
      communityVoteThreshold: communityVoteThreshold.valueAsNumber,
      rateLimit: {
        perMinute: ratePerMinute.valueAsNumber,
        minIntervalSeconds: rateMinInterval.valueAsNumber,
      },
    };
    updateSchedulePreview();
    if (!validateSettingsDraft()) return;

    const payload = copySettings(settingsDraft);
    settingsSaving = true;
    setSettingsMessage('neutral', '正在保存弹幕设置…');
    updateControls();
    try {
      acceptSettings(await request('settings', { method: 'PUT', body: payload }));
      const currentStatus = effectiveText.textContent;
      setSettingsMessage('success', `设置已保存。${currentStatus}`);
      setStatus('success', '弹幕设置和访客发送限制已保存。');
    } catch (error) {
      setSettingsMessage('error', `保存设置失败。${error.message}`);
      showError(error, '保存弹幕设置');
      if (error.status === 401 && settingsForm.contains(document.activeElement) && !danmakuView.hidden) loginLink.focus();
    } finally {
      settingsSaving = false;
      updateControls();
    }
  }

  function updateSettingsDraft(event) {
    if (!settingsDraft || settingsLoading || settingsSaving) return;
    settingsDraft.enabled = masterEnabled.checked;
    settingsDraft.schedule.enabled = scheduleEnabled.checked;
    settingsDraft.schedule.closeAt = closeAt.value;
    settingsDraft.schedule.openAt = openAt.value;
    settingsDraft.communityVoteThreshold = communityVoteThreshold.valueAsNumber;
    settingsDraft.rateLimit.perMinute = ratePerMinute.valueAsNumber;
    settingsDraft.rateLimit.minIntervalSeconds = rateMinInterval.valueAsNumber;
    if (event?.target === masterEnabled || event?.target === scheduleEnabled
      || event?.target === closeAt || event?.target === openAt) clearScheduleError();
    if (event?.target === communityVoteThreshold) {
      clearRateLimitError(communityVoteThreshold, communityVoteThresholdError);
    }
    if (event?.target === ratePerMinute) clearRateLimitError(ratePerMinute, ratePerMinuteError);
    if (event?.target === rateMinInterval) clearRateLimitError(rateMinInterval, rateMinIntervalError);
    setScheduleFieldsVisible(settingsDraft.schedule.enabled);
    updateSchedulePreview();
    updateControls();
  }

  async function loadActive({ notice = '', row = null } = {}) {
    if (writing || settingsSaving || scheduledSaving || reviewLoadingMore || danmakuView.hidden) return;
    if (reading) {
      reading.controller.abort();
      reading.list.removeAttribute('aria-busy');
    }
    const view = active;
    const { label, list } = view;
    const current = { controller: new AbortController(), list };
    reading = current;
    list.setAttribute('aria-busy', 'true');
    if (!notice) {
      setStatus('neutral', `正在读取${label}…`);
      list.replaceChildren(element('li', 'danmaku-empty', view === views.review
        ? reviewText('admin.danmaku.review.loading', '正在读取覆核记录…') : '正在读取…'));
    }
    updateControls();

    try {
      const { rows, page, historyPage, reviewPage, empty, count } = await getRows(view, current.controller.signal);
      if (reading !== current) return;
      const moveFocus = row && row.contains(document.activeElement) && !danmakuView.hidden;
      const index = row ? [...list.children].indexOf(row) : -1;
      sessionExpired = false;
      if (page) {
        wordPage = page;
        wordFilter.offset = page.offset;
        pageLabel.textContent = count;
        pager.hidden = page.total === 0;
      }
      if (reviewPage) {
        commitReviewPage(reviewPage);
        reviewStatus.textContent = reviewPage.hasMore
          ? reviewText('admin.danmaku.review.more', '载入较早记录')
          : reviewText('admin.danmaku.review.end', '已到覆核记录末尾。');
      }
      if (historyPage) {
        historyCursor = historyPage.nextCursor;
        historyHasMore = historyPage.hasMore;
        historyStatus.textContent = historyHasMore ? '还可继续加载更早记录。' : '已到历史记录末尾。';
        historyMoreButton.hidden = !historyHasMore;
        historyMoreButton.disabled = false;
        historyMoreButton.textContent = '加载更早弹幕';
      }
      const renderedRows = view === views.messages
        ? [...[...liveWordReviews.values()].filter(record => Date.now() - Date.parse(record.receivedAt) < 300_000 &&
          !rows.some(existing => existing.dataset?.reviewId === record.id)).map(record => wordReviewRow(record)), ...rows]
        : rows;
      list.replaceChildren(...(renderedRows.length ? renderedRows : [element('li', 'danmaku-empty', empty)]));
      setStatus(notice ? 'success' : 'neutral', notice || (rows.length ? count : empty));
      if (moveFocus) {
        const nextRow = rows[Math.min(index, rows.length - 1)];
        (nextRow?.querySelector('[data-moderation-action]') || (view === views.words ? wordQuery : refreshButton)).focus();
      }
    } catch (error) {
      if (reading !== current) return;
      const moveFocus = row && row.contains(document.activeElement) && !danmakuView.hidden;
      list.replaceChildren(element('li', 'danmaku-empty', `暂时无法显示${label}。`));
      if (view === views.words) {
        wordPage = null;
        pager.hidden = true;
      }
      if (view === views.review) {
        reviewCursors = emptyReviewCursors();
        reviewHasMoreByStatus = emptyReviewMore();
        reviewPaginationStale = true;
        reviewMoreButton.hidden = false;
        reviewMoreButton.textContent = reviewText('admin.danmaku.review.retry', '读取失败，请重新整理重试。');
        reviewStatus.textContent = reviewText('admin.danmaku.review.retry', '读取失败，请重新整理重试。');
      }
      if (view === views.history) {
        historyCursor = null;
        historyHasMore = false;
        historyStatus.textContent = '读取失败，可重试。';
        historyMoreButton.hidden = false;
        historyMoreButton.textContent = '重试读取历史弹幕';
        historyMoreButton.disabled = false;
      }
      showError(error, `读取${label}`, notice);
      if (moveFocus) (sessionExpired ? loginLink : refreshButton).focus();
    } finally {
      if (reading === current) {
        list.removeAttribute('aria-busy');
        reading = null;
        updateControls();
      }
    }
  }

  async function loadOlderHistory() {
    if (historyLoadingMore || reading || writing || sessionExpired || !historyHasMore || !historyCursor) return;
    historyLoadingMore = true;
    historyRetryFailed = false;
    historyMoreButton.disabled = true;
    historyMoreButton.textContent = '正在加载…';
    historyStatus.textContent = '正在读取更早弹幕…';
    views.history.list.setAttribute('aria-busy', 'true');
    try {
      const page = await getHistoryPage(historyCursor);
      const rows = page.messages.map(historyRow);
      views.history.list.append(...rows);
      historyCursor = page.nextCursor;
      historyHasMore = page.hasMore;
      historyStatus.textContent = historyHasMore ? '还可继续加载更早记录。' : '已到历史记录末尾。';
      historyMoreButton.hidden = !historyHasMore;
      setStatus('success', `已追加 ${rows.length} 条历史弹幕。`);
    } catch (error) {
      historyRetryFailed = true;
      historyStatus.textContent = '加载失败，可重试。';
      historyMoreButton.hidden = false;
      historyMoreButton.textContent = '重试加载更早弹幕';
      showError(error, '加载更早弹幕');
    } finally {
      historyLoadingMore = false;
      views.history.list.removeAttribute('aria-busy');
      if (!historyMoreButton.hidden) {
        historyMoreButton.disabled = sessionExpired;
        historyMoreButton.textContent = historyCursor
          ? (historyRetryFailed ? '重试加载更早弹幕' : '加载更早弹幕')
          : '重试读取历史弹幕';
      }
      updateControls();
    }
  }

  async function save(action, trigger, row, perform, { removeRow = false, reload = true } = {}) {
    if (reading || writing || settingsLoading || settingsSaving || scheduledLoading || scheduledSaving || sessionExpired) return;
    writing = true;
    row?.setAttribute('aria-busy', 'true');
    setStatus('neutral', `正在${action}…`);
    updateControls();
    let notice;
    try {
      notice = await perform();
      if (removeRow && row) {
        row.classList.add('is-leaving');
        await Promise.allSettled((row.getAnimations?.() || []).map((animation) => animation.finished));
      }
    } catch (error) {
      const focused = document.activeElement === trigger || row?.contains(document.activeElement);
      showError(error, action);
      if (error.status === 401 && focused && !danmakuView.hidden) loginLink.focus();
    } finally {
      writing = false;
      row?.removeAttribute('aria-busy');
      updateControls();
    }
    if (notice) {
      setStatus('success', notice);
      if (reload) await loadActive({ notice, row });
    }
  }

  function activate(view) {
    if (writing || settingsSaving || scheduledSaving || reviewLoadingMore) return false;
    if (active === view) return true;
    active = view;
    for (const tab of allViews) {
      const selected = tab === active;
      tab.button.setAttribute('aria-selected', String(selected));
      tab.button.tabIndex = selected ? 0 : -1;
      tab.panel.hidden = !selected;
    }
    refreshButton.setAttribute('aria-controls', active.list.id);
    loadActive();
    return true;
  }

  function applyWordFilter() {
    if (writing || settingsSaving || scheduledSaving) return;
    const query = wordQuery.value.trim();
    if ([...query].length > 60) {
      setStatus('error', '搜索词最多 60 个字符。');
      wordQuery.focus();
      return;
    }
    wordFilter = { query, scope: wordScope.value, offset: 0 };
    loadActive();
  }

  function pageBy(direction) {
    if (reading || writing || settingsSaving || scheduledSaving || !wordPage) return;
    const offset = wordPage.offset + direction * wordPage.limit;
    if (offset < 0 || offset >= wordPage.total) return;
    wordFilter.offset = offset;
    loadActive();
  }

  function createInspectionPanel() {
    const form = byId('danmaku-inspection-form');
    if (!form || (window.AdminAccount && !window.AdminAccount.capabilities?.canConfigureInspection)) return null;
    const get = name => byId(`inspection-${name}`);
    const groups = [...form.querySelectorAll('[data-inspection-fields]')];
    const fields = {
      enabled: get('enabled'), verifyLinks: get('verify-links'), checkLongDigits: get('check-digits'),
      checkVariants: get('check-variants'), botReplies: get('bot-replies'),
    };
    const dshFields = { baseUrl: get('dsh-address'), inspectionSessionId: get('session'), maintenanceSessionId: get('maintenance-session') };
    const confidenceFields = { linkApprovalConfidence: get('link-confidence'), warnConfidence: get('warn-confidence'), muteConfidence: get('mute-confidence') };
    const cadence = get('cadence');
    const repeatWindow = get('repeat-window');
    const muteTiers = ['first', 'second', 'third'].map(tier => get(`mute-${tier}`));
    const reload = get('reload');
    const save = get('save');
    const login = get('login');
    const errorNode = get('error');
    const state = get('state');
    const feedback = get('feedback');
    const status = get('status');
    const connectionStatus = get('dsh-status');
    const tools = { health: get('health'), install: get('install'), uninstall: get('uninstall') };
    const audit = get('audit');
    const auditRefresh = get('audit-refresh');
    const auditStatus = get('audit-status');
    const auditList = get('audit-list');
    const path = 'ai-inspection';
    const revealVersions = new WeakMap();
    const sessionPattern = /^(?:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127})?$/u;
    let saved = null;
    let busy = '';
    let expired = false;
    let conflict = false;
    let activeError;
    let auditLoaded = false;
    let auditLoading = false;

    function check(candidate) {
      const bounded = (field, value) => Number.isInteger(value) && value >= Number(field.min) && value <= Number(field.max);
      const { dsh, policy } = candidate;
      if (!bounded(cadence, candidate.cadence)) return [cadence, '每批须为 1–100 条。'];
      if (typeof dsh.baseUrl !== 'string' || (dsh.baseUrl && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?\/?$/iu.test(dsh.baseUrl))) {
        return [dshFields.baseUrl, '请输入不含路径的本机 HTTP 或 HTTPS 地址。'];
      }
      if (dsh.baseUrl) {
        try { if (new URL(dsh.baseUrl).port === '0') throw new Error(); }
        catch { return [dshFields.baseUrl, 'DSH 地址的端口无效。']; }
      }
      for (const name of ['inspectionSessionId', 'maintenanceSessionId']) {
        if (typeof dsh[name] !== 'string' || /\s/u.test(dsh[name]) || !sessionPattern.test(dsh[name])) return [dshFields[name], '会话 ID 格式无效。'];
      }
      for (const [name, field] of Object.entries(confidenceFields)) {
        const value = Math.round(policy[name] * 100);
        if (typeof policy[name] !== 'number' || policy[name] !== value / 100 || !bounded(field, value)) {
          return [field, `请输入 ${field.min}–${field.max} 的整数百分比。`];
        }
      }
      if (policy.warnConfidence > policy.muteConfidence) return [confidenceFields.warnConfidence, '警告置信度不能高于禁言置信度。'];
      if (!bounded(repeatWindow, policy.repeatWindowDays)) return [repeatWindow, '重复违规统计须为 1–30 天。'];
      if (!Array.isArray(policy.muteMinutes) || policy.muteMinutes.length !== 3) return [muteTiers[0], '请提供三档禁言时长。'];
      for (const [index, field] of muteTiers.entries()) {
        if (!bounded(field, policy.muteMinutes[index]) || (index && policy.muteMinutes[index] <= policy.muteMinutes[index - 1])) {
          return [field, '禁言时长须为递增的整数，每档 1–1440 分钟。'];
        }
      }
      return null;
    }

    const pick = (source, choices) => Object.fromEntries(Object.keys(choices).map(name => [name, source[name]]));
    const values = (inputs, read) => Object.fromEntries(Object.entries(inputs).map(([name, field]) => [name, read(field)]));

    function draft() {
      return {
        ...values(fields, input => input.checked), cadence: cadence.valueAsNumber,
        dsh: saved?.provider === 'native' ? saved.settings.dsh : values(dshFields, input => input.value.trim()),
        policy: {
          ...values(confidenceFields, input => input.valueAsNumber / 100),
          repeatWindowDays: repeatWindow.valueAsNumber, muteMinutes: muteTiers.map(field => field.valueAsNumber),
        },
      };
    }

    function accept({ data, etag }) {
      const source = data?.settings;
      const provider = data?.provider === undefined ? 'dsh' : data.provider;
      if (!source?.dsh || !source?.policy || !['native', 'dsh'].includes(provider) || typeof etag !== 'string' || !/^"[a-f0-9]{64}"$/u.test(etag) || data.etag !== etag ||
          !Object.keys(fields).every(name => typeof source[name] === 'boolean') ||
          !['keyConfigured', 'skillInstalled', 'skillManageable', 'configured'].every(name => typeof data[name] === 'boolean') || check(source)) {
        throw new Error('Invalid inspection response');
      }
      const { policy } = source;
      const settings = {
        ...pick(source, fields), cadence: source.cadence, dsh: pick(source.dsh, dshFields),
        policy: { ...pick(policy, confidenceFields), repeatWindowDays: policy.repeatWindowDays, muteMinutes: [...policy.muteMinutes] },
      };
      const dshMode = provider === 'dsh';
      saved = { settings, etag, provider, configured: data.configured, installed: data.skillInstalled, manageable: data.skillManageable };
      expired = false;
      conflict = false;
      for (const [name, field] of Object.entries(fields)) field.checked = settings[name];
      cadence.value = settings.cadence;
      for (const [name, field] of Object.entries(dshFields)) {
        field.value = dshMode ? settings.dsh[name] : '';
        field.disabled = !dshMode;
      }
      for (const name of ['dsh-address-field', 'session-field', 'maintenance-session-field', 'install', 'uninstall']) {
        reveal(get(name), dshMode);
      }
      reveal(get('native-skills'), !dshMode);
      get('provider').textContent = dshMode ? 'DSH 网关' : 'DeepSeek（原生）';
      for (const [name, field] of Object.entries(confidenceFields)) field.value = Math.round(policy[name] * 100);
      repeatWindow.value = policy.repeatWindowDays;
      muteTiers.forEach((field, index) => { field.value = policy.muteMinutes[index]; });
      get('key-state').textContent = data.keyConfigured ? '已配置' : '未配置';
      get('policy-summary').textContent = `链接通过 ≥ ${Math.round(policy.linkApprovalConfidence * 100)}%，警告 ≥ ${Math.round(policy.warnConfidence * 100)}%，` +
        `计入违规 ≥ ${Math.round(policy.muteConfidence * 100)}%。${policy.repeatWindowDays} 天内累计，禁言 ${policy.muteMinutes.join(' / ')} 分钟。`;
      clearValidation();
      if (dshMode) {
        const skillStatus = saved.manageable ? (saved.installed ? '内置巡检技能已安装。' : '内置巡检技能未安装。') : '巡检技能由部署端管理。';
        sayConnection('neutral', `${saved.configured ? '尚未检查连接。' : '连接未配置或与部署设置不符。'} ${skillStatus}`);
      } else if (saved.configured) {
        sayConnection('neutral', '尚未检查连接。');
      } else {
        sayConnection('neutral', data.keyConfigured ? '请检查部署中的 DeepSeek 配置和技能文件。' : '请在部署环境中配置 DeepSeek API 密钥。');
      }
    }

    const dirty = () => Boolean(saved && JSON.stringify(saved.settings) !== JSON.stringify(draft()));

    function reveal(node, visible) {
      const version = (revealVersions.get(node) || 0) + 1;
      revealVersions.set(node, version);
      if (visible) {
        node.hidden = false;
        node.classList.remove('is-leaving');
      } else if (!node.hidden) {
        node.classList.add('is-leaving');
        Promise.allSettled((node.getAnimations?.() || []).map(animation => animation.finished)).then(() => {
          if (revealVersions.get(node) !== version) return;
          node.hidden = true;
          node.classList.remove('is-leaving');
        });
      }
    }

    function clearValidation() {
      activeError?.removeAttribute('aria-invalid');
      activeError?.removeAttribute('aria-errormessage');
      activeError = null;
      reveal(errorNode, false);
    }

    function showValidation([input, message]) {
      clearValidation();
      activeError = input;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-errormessage', errorNode.id);
      errorNode.textContent = message;
      reveal(errorNode, true);
      const details = input.closest('details');
      if (details) details.open = true;
      input.focus();
    }

    function say(tone, message) {
      feedback.dataset.tone = tone;
      status.textContent = message;
      reveal(login, expired);
    }

    function sayConnection(tone, message) {
      connectionStatus.dataset.tone = tone;
      connectionStatus.textContent = message;
    }

    function render() {
      for (const group of groups) group.disabled = !saved || Boolean(busy) || expired;
      reload.disabled = Boolean(busy);
      save.disabled = Boolean(busy) || expired || conflict || !dirty();
      tools.health.disabled = Boolean(busy) || expired || !saved?.configured;
      const canManageSkill = !busy && !expired && saved?.provider === 'dsh' && saved.manageable;
      tools.install.disabled = !canManageSkill || saved.installed;
      tools.uninstall.disabled = !canManageSkill || !saved.installed;
      auditRefresh.setAttribute('aria-disabled', String(auditLoading || expired));
      form.setAttribute('aria-busy', String(busy === 'loading' || busy === 'saving'));
      const stateLabel = busy === 'loading' ? ['loading', '正在读取…'] : busy === 'saving' ? ['saving', '正在保存…'] :
        expired ? ['error', '登录已过期'] : conflict ? ['error', '版本已变化'] : !saved ? ['normal', '尚未读取'] :
          dirty() ? ['draft', '有未保存的修改'] : ['normal', '已同步'];
      [state.dataset.state, state.textContent] = stateLabel;
      updateDraftWarning();
    }

    function requestError(error, action) {
      if (error.status === 401) {
        expired = true;
        return '登录已过期。重新登录后可回来重试。';
      }
      if (error.status === 403) return '当前账号无权管理 AI 巡检。';
      if (error.status === 404 || error.status === 405) return 'AI 巡检接口尚未启用。';
      return `${action}失败，请稍后重试。`;
    }

    async function load() {
      if (busy) return;
      busy = 'loading';
      render();
      say('neutral', '正在读取巡检设置…');
      try {
        accept(await request(path, { withEtag: true, signal: AbortSignal.timeout(15000) }));
        say('neutral', saved.settings.enabled ? '巡检已启用。' : '巡检已停用。');
      } catch (error) {
        say('error', requestError(error, '读取巡检设置'));
      } finally {
        busy = '';
        render();
      }
    }

    async function submit(event) {
      event.preventDefault();
      if (save.disabled) return;
      const payload = draft();
      const validation = check(payload);
      if (validation) return showValidation(validation);
      busy = 'saving';
      render();
      say('neutral', '正在保存巡检设置…');
      try {
        accept(await request(path, { method: 'PUT', body: payload, ifMatch: saved.etag, withEtag: true, signal: AbortSignal.timeout(15000) }));
        say('success', '巡检设置已保存。');
      } catch (error) {
        if (error.status === 412 || error.status === 428) {
          conflict = true;
          say('conflict', '设置版本已变化。你的草稿仍在，未覆盖服务器上的修改。');
        } else say('error', requestError(error, '保存巡检设置'));
      } finally {
        busy = '';
        render();
      }
    }

    async function operate(name) {
      if (tools[name].disabled) return;
      if (name === 'uninstall' && !window.confirm('卸载内置巡检技能？工作目录和历史记录会保留。')) return;
      const label = { health: '检查连接', install: '安装巡检技能', uninstall: '卸载巡检技能' }[name];
      const service = saved.provider === 'native' ? 'DeepSeek' : 'DSH';
      busy = name;
      render();
      sayConnection('neutral', `正在${label}…`);
      try {
        const data = await request(`${path}/dsh/${name}`, { method: name === 'health' ? 'GET' : 'POST', signal: AbortSignal.timeout(20000) });
        if (name === 'health') {
          if (typeof data?.ok !== 'boolean') throw new Error('Invalid health response');
          const reason = data.code === 'not_configured' ? '连接未配置或与部署设置不符。' :
            data.code === 'wait_before_retry' ? '请稍等再检查。' : `${service} 连接不可用，请检查部署配置。`;
          sayConnection(data.ok ? 'success' : 'error', data.ok ? `${service} 连接正常。` : reason);
        } else {
          if (typeof data?.installed !== 'boolean' || typeof data.manageable !== 'boolean' ||
              typeof data.message !== 'string' || data.message.length > 200) throw new Error('Invalid skill response');
          saved.installed = data.installed;
          saved.manageable = data.manageable;
          if (typeof data.configured === 'boolean') saved.configured = data.configured;
          sayConnection(data.manageable && data.installed === (name === 'install') ? 'success' : 'error', data.message);
        }
      } catch (error) {
        const message = requestError(error, label);
        if (expired) say('error', message);
        sayConnection('error', message);
      } finally {
        busy = '';
        render();
      }
    }

    function auditRow(row) {
      if (!Number.isSafeInteger(row?.at) || row.at < 0 || row.at > 8_640_000_000_000_000) throw new Error('Invalid audit timestamp');
      const statuses = { pending: '链接待检', approved: '链接通过', rejected: '链接拒绝' };
      const reasons = {
        unsafe_scheme: '不支持的协议', ambiguous_url: '链接格式有歧义', ambiguous_authority: '主机格式有歧义',
        invalid_url: '无效链接', non_public_host: '非公开地址', ambiguous_ip: 'IP 格式有歧义', too_many_links: '链接过多',
        inspection_disabled: '巡检已关闭', link_verification_disabled: '链接验证已关闭', review_unavailable: '审核不可用',
        queue_full: '队列已满', dsh_rejected: '未通过审核', low_confidence: '置信度不足', expired: '等待超时',
      };
      const categories = { harassment: '骚扰', targeted_insult: '针对性辱骂', incitement: '煽动伤害', threat: '威胁',
        explicit_sexual: '露骨色情', spam: '垃圾内容', doxxing: '曝光私人信息' };
      let title;
      let result;
      if (row.event === 'link' && Object.hasOwn(statuses, row.status)) {
        result = row.status;
        title = statuses[result];
        if (result === 'rejected' && Object.hasOwn(reasons, row.reason)) title += ` · ${reasons[row.reason]}`;
      } else if (row.event === 'moderation' && Object.hasOwn(categories, row.category) &&
          typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 1) {
        const { action, muteMinutes } = row.decision || {};
        const label = action === 'warn' ? '警告' : action === 'mute' && Number.isInteger(muteMinutes) && muteMinutes >= 1 && muteMinutes <= 1440
          ? `禁言 ${muteMinutes} 分钟` : '';
        if (label) title = `${label} · ${categories[row.category]} · ${Math.round(row.confidence * 100)}%`;
      } else if (row.event === 'queue_full' && ['batch', 'priority'].includes(row.kind) && Number.isInteger(row.count) && row.count >= 1 && row.count <= 100) {
        title = `队列已满 · ${row.kind === 'batch' ? '普通批审' : '优先检查'}跳过 ${row.count} 条`;
      }
      if (!title) throw new Error('Invalid audit event');
      const item = element('li', 'danmaku-inspection-audit-row');
      if (result) item.dataset.result = result;
      item.append(element('strong', '', title), dateElement(new Date(row.at).toISOString()));
      if (typeof row.messageId === 'string' && row.messageId.length === 36 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(row.messageId)) {
        const id = element('code', '', row.messageId);
        id.setAttribute('aria-label', `弹幕 ID ${row.messageId}`);
        item.append(id);
      }
      return item;
    }

    async function loadAudit() {
      if (!audit.open || auditLoading || expired) return;
      auditLoading = true;
      auditStatus.textContent = '正在读取审核记录…';
      auditStatus.dataset.tone = 'neutral';
      auditList.setAttribute('aria-busy', 'true');
      render();
      try {
        const data = await request(`${path}/audit`, { signal: AbortSignal.timeout(15000) });
        if (!Array.isArray(data?.entries) || data.entries.length > 100) throw new Error('Invalid audit response');
        const rows = data.entries.slice(0, 15).map(auditRow);
        auditList.replaceChildren(...rows);
        reveal(auditList, rows.length > 0);
        auditLoaded = true;
        const notice = rows.length ? `最近 ${rows.length} 条审核记录。` : '暂无审核记录。';
        const failure = data.lastError === 'review_timeout' ? '巡检曾等待判定超时。' : '巡检近期遇到异常。';
        auditStatus.textContent = data.lastError ? `${notice} ${failure}` : notice;
        auditStatus.dataset.tone = data.lastError ? 'error' : 'neutral';
      } catch (error) {
        const message = requestError(error, '读取审核记录');
        if (expired) say('error', message);
        auditStatus.dataset.tone = 'error';
        auditStatus.textContent = `${message}${auditLoaded && !auditList.hidden ? ' 仍显示上次读取的记录。' : ''}`;
      } finally {
        auditLoading = false;
        auditList.setAttribute('aria-busy', 'false');
        render();
      }
    }

    form.addEventListener('submit', submit);
    form.addEventListener('input', () => { clearValidation(); render(); });
    reload.addEventListener('click', () => {
      if (dirty() && !window.confirm('重新读取会丢弃尚未保存的巡检设置。要继续吗？')) return;
      load();
    });
    for (const [name, button] of Object.entries(tools)) button.addEventListener('click', () => operate(name));
    audit.addEventListener('toggle', () => { if (audit.open && !auditLoaded) loadAudit(); });
    auditRefresh.addEventListener('click', loadAudit);
    return { enter() { if (!dirty()) load(); }, dirty };
  }

  inspectionPanel = createInspectionPanel();
  let currentPart = '';
  function enterPart(route, { previous } = {}) {
    const part = route.records ? 'records' : route.part;
    const fromElsewhere = currentPart !== part || danmakuView.dataset.entered !== 'true' ||
      Boolean(previous && previous.module !== 'danmaku');
    danmakuView.dataset.part = part;
    danmakuView.dataset.entered = 'true';
    currentPart = part;
    if (part === 'ai-inspection') {
      if (fromElsewhere) inspectionPanel?.enter();
      return;
    }
    if (part === 'settings' && canConfigure) {
      if (fromElsewhere && !settingsLoading && !settingsSaving && !isSettingsDirty()) loadSettings();
      return;
    }
    if (part === 'scheduled' && canConfigure) {
      if (fromElsewhere && !scheduledLoading && !scheduledSaving && !isScheduledDirty()) loadScheduledConfig();
      return;
    }
    const view = views[route.part] || views.mutes;
    if (active !== view) activate(view);
    else if (fromElsewhere) loadActive();
  }

  function openTab(view) {
    if (window.AdminShell) window.AdminShell.navigate(`/danmaku/${view.key}`);
    else activate(view);
  }

  window.AdminShell?.register('danmaku', {
    canEnter(route) {
      if ((writing || settingsSaving || scheduledSaving) && route.records && views[route.part] !== active) {
        return '正在保存弹幕操作，请稍候再切换。';
      }
      return true;
    },
    enter: enterPart,
    focusTarget(route) {
      return route.records && document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement : null;
    },
    dirty(area) {
      if ((!area || area === 'danmaku-settings') && isSettingsDirty()) return '弹幕设置';
      if ((!area || area === 'danmaku-scheduled') && isScheduledDirty()) return '自动管理员消息';
      if ((!area || area === 'danmaku-ai-inspection') && inspectionPanel?.dirty()) return 'AI 巡检设置';
      return '';
    },
  });

  refreshButton.addEventListener('click', () => { if (!reading && !historyLoadingMore && !reviewLoadingMore) loadActive(); });
  settingsReload.addEventListener('click', () => {
    if (isSettingsDirty() && !window.confirm('重新读取会丢弃尚未保存的弹幕设置修改。要继续吗？')) return;
    loadSettings();
  });
  settingsForm.addEventListener('submit', saveSettings);
  scheduledReload.addEventListener('click', () => {
    if (isScheduledDirty() && !window.confirm('重新读取会丢弃尚未保存的轮播配置修改。要继续吗？')) return;
    loadScheduledConfig();
  });
  scheduledForm.addEventListener('submit', saveScheduledConfig);
  masterEnabled.addEventListener('change', updateSettingsDraft);
  scheduleEnabled.addEventListener('change', updateSettingsDraft);
  closeAt.addEventListener('input', updateSettingsDraft);
  openAt.addEventListener('input', updateSettingsDraft);
  ratePerMinute.addEventListener('input', updateSettingsDraft);
  rateMinInterval.addEventListener('input', updateSettingsDraft);
  communityVoteThreshold.addEventListener('input', updateSettingsDraft);
  scheduledEnabled.addEventListener('change', updateScheduledDraft);
  scheduledInterval.addEventListener('input', updateScheduledDraft);
  scheduledMessages.addEventListener('input', updateScheduledDraft);
  for (const view of allViews) view.button.addEventListener('click', () => openTab(view));
  tablist.addEventListener('keydown', (event) => {
    const index = allViews.findIndex(({ button }) => button === event.target);
    if (index < 0) return;
    const last = allViews.length - 1;
    let next;
    if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    allViews[next].button.focus();
  });
  byId('danmaku-word-search').addEventListener('submit', (event) => {
    event.preventDefault();
    applyWordFilter();
  });
  wordScope.addEventListener('change', applyWordFilter);
  byId('danmaku-word-add').addEventListener('submit', (event) => {
    event.preventDefault();
    const original = wordTerm.value;
    const term = original.trim();
    if (!term) {
      setStatus('error', '请输入要添加的违禁词。');
      wordTerm.focus();
      return;
    }
    save('保存词条', addButton, null, async () => {
      const notice = await addWord(term);
      if (wordTerm.value === original) wordTerm.value = '';
      return notice;
    });
  });
  previousPage.addEventListener('click', () => pageBy(-1));
  nextPage.addEventListener('click', () => pageBy(1));
  historyMoreButton.addEventListener('click', () => {
    if (historyHasMore) loadOlderHistory();
    else loadActive();
  });
  async function loadOlderReviews() {
    if (active !== views.review || reviewLoadingMore || reading || writing || sessionExpired) return;
    if (reviewPaginationStale) {
      loadActive();
      return;
    }
    if (!reviewStatuses.some((status) => reviewHasMoreByStatus[status])) return;
    reviewLoadingMore = true;
    reviewMoreButton.disabled = true;
    reviewStatus.textContent = reviewText('admin.danmaku.review.more.loading', '正在载入较早覆核记录…');
    updateControls();
    try {
      const page = await fetchWordReviewPage(undefined, { append: true });
      if (active !== views.review) return;
      commitReviewPage(page);
      reviewList.append(...page.records.map((record) => wordReviewRow(record, {
        mute: page.muteByMessage.get(record.id), muteLookupUnavailable: page.muteLookupUnavailable,
      })));
      reviewStatus.textContent = page.hasMore
        ? reviewText('admin.danmaku.review.more', '载入较早记录')
        : reviewText('admin.danmaku.review.end', '已到覆核记录末尾。');
      if (page.records.length) setStatus('neutral', reviewText('admin.danmaku.review.count', '已读取 {count} 条复核记录。', { count: page.records.length }));
    } catch (error) {
      showError(error, '读取复核记录');
      reviewStatus.textContent = reviewText('admin.danmaku.review.retry', '读取失败，请重新整理重试。');
      reviewPaginationStale = true;
      reviewMoreButton.hidden = false;
      reviewMoreButton.textContent = reviewText('admin.danmaku.review.retry', '读取失败，请重新整理重试。');
    } finally {
      reviewLoadingMore = false;
      reviewMoreButton.disabled = sessionExpired;
      updateControls();
    }
  }

  window.addEventListener('danmaku-word-review', event => {
    const record = event.detail;
    if (!record || typeof record.id !== 'string' || typeof record.message?.text !== 'string' ||
        !['pending', 'released', 'banned'].includes(record.status)) return;
    if (record.status === 'pending') {
      const row = wordReviewRow(record);
      row.dataset.reviewId = record.id;
      row.dataset.reviewPending = 'true';
      liveWordReviews.set(record.id, record);
      while (liveWordReviews.size > 30) liveWordReviews.delete(liveWordReviews.keys().next().value);
      const target = active === views.review && ['all', 'pending'].includes(reviewFilter.value) && !danmakuView.hidden
        ? reviewList : views.messages.list;
      const duplicate = Array.from(target.querySelectorAll('[data-review-id]')).some(item => item.dataset.reviewId === record.id);
      if (!duplicate) {
        if (target === views.messages.list) row.dataset.reviewOnly = 'true';
        if (target.children.length === 1 && target.firstElementChild?.classList.contains('danmaku-empty')) target.replaceChildren();
        target.prepend(row);
      }
      if (target === reviewList && (reviewFilter.value === 'pending' || reviewFilter.value === 'all')) {
        reviewStatus.textContent = reviewText('admin.danmaku.review.livePending', '收到一条待复核弹幕。');
      }
    } else {
      liveWordReviews.delete(record.id);
      for (const row of views.messages.list.querySelectorAll('[data-review-id]')) {
        if (row.dataset.reviewId === record.id) row.remove();
      }
    }
    if (active === views.review && !danmakuView.hidden) {
      reviewCursors = emptyReviewCursors();
      reviewHasMoreByStatus = emptyReviewMore();
      reviewPaginationStale = false;
      void loadActive({ notice: reviewText('admin.danmaku.review.liveUpdate', '收到复核更新，正在刷新记录…') });
    }
  });

  reviewMoreButton.addEventListener('click', loadOlderReviews);
  reviewFilter.addEventListener('change', () => {
    if (reading || writing || reviewLoadingMore || sessionExpired) return;
    reviewCursors = emptyReviewCursors();
    reviewHasMoreByStatus = emptyReviewMore();
    reviewPaginationStale = false;
    loadActive();
  });
})();
