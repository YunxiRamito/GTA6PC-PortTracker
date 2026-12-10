(() => {
  'use strict';

  const t = (key, fallback, params) => window.SiteI18n?.t(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback);
  const locale = window.SiteI18n?.locale || 'zh-CN';
  window.SiteI18n?.register?.({
    'widgets.danmaku.rankReset': ['That badge is no longer available. Automatic is restored; send again or choose a badge in Settings.', 'そのバッジは使えなくなったため、自動に戻しました。再送信するか、設定でバッジを選んでください。'],
    'widgets.danmaku.rankForbidden': ['That badge is no longer available. Check your selection in Settings, then send again.', 'そのバッジは使えなくなりました。設定で選択を確認してから再送信してください。'],
    'widgets.danmaku.sponsorColorReset': ['Contributor color matching is unavailable for this account. The default badge style has been restored; send again.', 'このアカウントでは共創バッジの色を合わせられないため、既定の表示に戻しました。もう一度送信してください。'],
    'widgets.danmaku.roleAiModerator': ['AI moderator', 'AIモデレーター'],
    'widgets.danmaku.openLink': ['Open link in a new window', 'リンクを新しいウィンドウで開く'],
    'widgets.danmaku.linkPending': ['Checking the link…', 'リンクを確認しています…'],
    'widgets.danmaku.linkRejected': ['This link did not pass review and was not posted.', 'リンクが審査を通過しなかったため、投稿されませんでした。'],
    'widgets.danmaku.linkUnavailable': ['Link review is unavailable. The link was not posted.', 'リンクを確認できないため、投稿されませんでした。'],
    'widgets.danmaku.linkUnconfirmed': ['The review result could not be confirmed. Check history before resending.', '審査結果を確認できませんでした。再送信する前に履歴を確認してください。'],
    'widgets.danmaku.linkBusy': ['There is a link already in review or the queue is busy. Try again later.', 'リンクを確認中か、審査が混み合っています。時間をおいて再試行してください。'],
    'widgets.danmaku.mentionUnavailable': ['A selected account went offline or changed its name. Select the mention again.', '選んだユーザーがオフラインになったか、名前を変更しました。メンションを選び直してください。'],
    'widgets.danmaku.botUnavailable': ['Ohjingjing cannot reply right now: {reason}.', '哦鲸鲸は現在返信できません：{reason}。', '哦鯨鯨目前無法回覆：{reason}。'],
    'widgets.danmaku.botUnavailableReason.chatClosed': ['the chat is closed', 'チャットが閉じています', '聊天室已關閉'],
    'widgets.danmaku.botUnavailableReason.notReady': ['Ohjingjing is not ready', '哦鲸鲸はまだ準備できていません', '哦鯨鯨尚未就緒'],
    'widgets.danmaku.botUnavailableReason.gatewayUnavailable': ['the AI service is temporarily unavailable', 'AIサービスを一時的に利用できません', 'AI 服務暫時無法使用'],
    'widgets.danmaku.botUnavailableReason.primaryUnavailable': ['the primary service is temporarily unavailable', 'メインサービスを一時的に利用できません', '主站服務暫時無法使用'],
  });

  const MAX_SEEN_IDS = 500;
  const MAX_PENDING_CHIPS = 12;
  const MAX_PENDING_THINKING = 32;
  const THINKING_EXIT_MS = 180;
  const BOT_UNAVAILABLE_REASONS = Object.freeze({
    chat_closed: Object.freeze({ key: 'widgets.danmaku.botUnavailableReason.chatClosed', fallback: '弹幕已关闭' }),
    not_ready: Object.freeze({ key: 'widgets.danmaku.botUnavailableReason.notReady', fallback: '哦鲸鲸当前未就绪' }),
    gateway_unavailable: Object.freeze({ key: 'widgets.danmaku.botUnavailableReason.gatewayUnavailable', fallback: 'AI 服务暂不可用' }),
    primary_unavailable: Object.freeze({ key: 'widgets.danmaku.botUnavailableReason.primaryUnavailable', fallback: '主站服务暂不可用' }),
  });
  const THINKING_TIMEOUT_MS = 125_000; // Just beyond the server question deadline.
  const LINK_REVIEW_TIMEOUT_MS = 100_000; // Longer than the server wait, shorter than the review ticket.
  const THINKING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const ACTIVITY_PHASES = new Set(['waiting', 'thinking', 'writing', 'retry', 'tool', 'skill']);
  const ACTIVITY_TOOLS = new Set(['site-facts', 'web-search']);
  const MAX_CHIP_WAIT_MS = 4500;
  const LIKE_GRACE_MS = 3000;
  const MIN_MOBILE_LAYER_HEIGHT = 240;
  const BURST_INTERVAL_MS = 1100;
  const BURST_HOLD_MS = 4000;
  const MODERATION_HOLD_MS = 470;
  const MODERATION_MOVE_PX = 10;
  const ADMIN_API = '/GTA6PC-PortTracker/api/admin/danmaku';
  const WORD_REVIEW_LIVE_MS = 16_000;
  const WORD_REVIEW_ROLE_CHECK_MS = 20_000;
  const WORD_REVIEW_LIMIT = 100;
  const WORD_REVIEW_PAGE_LIMIT = 50;
  // The site and the console are separate origins, so the site polls politely instead of streaming.
  const WORD_REVIEW_POLL_MS = 25_000;
  const WORD_REVIEW_DURATIONS = new Set(['10m', '30m', '24h', '3d', '7d', '30d', '180d', 'permanent']);
  const COMMUNITY_VOTE_API = '/GTA6PC-PortTracker/api/danmaku/community-votes';
  const COMMUNITY_COOLDOWN_MS = 5 * 60_000;
  const COMMUNITY_FAILURE_VISIBLE_MS = 1600;
  const COMMUNITY_SUCCESS_VISIBLE_MS = 1800;
  const HISTORY_QUIET_MS = 2500;
  const HISTORY_WINDOW_MS = 5 * 60_000;
  const MAX_HISTORY_QUEUE = 640;
  const DRAWER_LIMIT = 50;
  const DRAWER_REQUEST_TIMEOUT = 6500;
  const DRAWER_RECENT_TIMEOUT = 7500;
  const DRAWER_RETRY_DELAYS = [1200, 3000];
  // The mirror's live relay can be reconnecting even after the primary page is healthy.
  const MIRROR_DRAWER_RETRY_DELAYS = [...DRAWER_RETRY_DELAYS, 5500, 7500];
  const DRAWER_DATE = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const HISTORY_PACE_MS = 450;
  const DISPLAY_KEY = 'port-tracker-danmaku-display';
  const APPEARANCE_KEY = 'port-tracker-danmaku-appearance';
  const LIMITED_STYLE_ID = 'vice-city-pink';
  const STYLE_ID = /^[a-z][a-z0-9-]{1,31}$/;
  const ACCENT = /^#[0-9a-f]{6}$/i;
  const {
    MAX_CODE_POINTS, NICKNAME_LIMIT, FADE_OUT_MS, STILL_VISIBLE_MS, CHIP_EDGE, CHIP_GAP,
    MEMBER_COLORS, STAFF_COLORS, SPONSOR_COLORS, cleanNickname, nicknameUnits, validGroupTag, limitText,
    createRenderer, measureChip: measureLiveChip, createFlight, pathsCollide: livePathsCollide, paintFlight: paintLiveFlight,
  } = window.PortTrackerDanmakuRenderer;
  const {
    RANK_NAMES, validRankTag, parseItem, appendIdentity, appendGroupTag, paintGroupTag,
    createRankBadge, visibleRankTags, createChip, appendMessageText,
  } = createRenderer(t);
  const quoteUi = window.PortTrackerDanmakuQuote;
  const quoteActionLabel = item => quoteUi?.actionLabel?.(item) ?? t('widgets.danmaku.quote.action', '引用回复');
  const NICKNAME_LENGTH_MESSAGE = t('widgets.danmaku.nicknameLength', '最多 6 个汉字或 12 个英文字母。');
  const CLOSED_NOTICE = t('widgets.danmaku.closedNotice', '管理员暂时关闭了实时弹幕');
  const LIKES_KEY = 'port-tracker-danmaku-likes-client';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const widget = document.getElementById('danmakuWidget');
  const dock = widget?.parentElement;
  if (!dock || widget.hasAttribute('data-danmaku-ready')) return;
  const manualDisplay = dock.dataset.danmakuMount === 'manual' || document.body.classList.contains('login-body');
  const pageSession = dock.dataset.danmakuPageSession;
  const pageSessionLogin = /^\/[a-z][\w/-]*$/.test(pageSession || '') ? pageSession : '';
  const toggle = document.getElementById('danmakuToggle');
  const toggleText = document.getElementById('danmakuToggleText');
  const composer = document.getElementById('danmakuComposer');
  const options = document.getElementById('danmakuOptions');
  const optionsClose = document.getElementById('danmakuOptionsClose');
  const appearanceForm = document.getElementById('danmakuAppearance');
  const rankTagField = document.getElementById('danmakuRankTagField');
  const rankTagOptions = document.getElementById('danmakuRankTagOptions');
  const rankTagAuto = document.getElementById('danmakuRankAuto');
  const rankTagPreview = document.getElementById('danmakuRankPreview');
  const sponsorTagFollowField = document.getElementById('danmakuSponsorTagFollowField');
  const sponsorTagFollowCheckbox = document.getElementById('danmakuSponsorTagFollowColor');
  const groupTagSelect = document.getElementById('danmakuGroupTag');
  const groupTagPreview = document.getElementById('danmakuGroupPreview');
  const nicknameInput = document.getElementById('danmakuNickname');
  const guestNickname = document.getElementById('danmakuGuestNickname');
  const accountSummary = document.getElementById('danmakuAccountSummary');
  const accountNickname = document.getElementById('danmakuAccountNickname');
  const accountLink = document.getElementById('danmakuAccountLink');
  const siteAccount = manualDisplay ? null : document.getElementById('siteAccount');
  const fixedConsoleLink = siteAccount?.closest('[data-site-topbar="console"]');
  const siteAccountLabel = siteAccount?.querySelector('#siteAccountLabel');
  const siteAccountAvatar = siteAccount?.querySelector('#siteAccountAvatar');
  const memberColors = document.getElementById('danmakuMemberColors');
  const nicknameCount = document.getElementById('danmakuNicknameCount');
  const appearanceStatus = document.getElementById('danmakuAppearanceStatus');
  const specialColorOptions = memberColors?.querySelectorAll('[data-staff-color], [data-sponsor-color], [data-star-scout-color]');
  const limitedStyleOptions = memberColors?.querySelectorAll('[data-limited-style]');
  const historyButton = document.getElementById('danmakuHistoryToggle');
  const historyDrawer = document.getElementById('danmakuHistory');
  const historyClose = document.getElementById('danmakuHistoryClose');
  const historyStatus = document.getElementById('danmakuHistoryStatus');
  const historyList = document.getElementById('danmakuHistoryList');
  const form = document.getElementById('danmakuForm');
  const input = document.getElementById('danmakuInput');
  const inputShell = input?.closest('.danmaku-input-shell');
  const inputLogin = document.getElementById('danmakuInputLogin');
  const inputLoginFallback = document.getElementById('danmakuInputLoginFallback');
  const inputAdmin = document.getElementById('danmakuInputAdmin');
  const count = document.getElementById('danmakuCount');
  const sendButton = document.getElementById('danmakuSend');
  const sendLabel = document.getElementById('danmakuSendLabel');
  const status = document.getElementById('danmakuStatus');
  const display = document.getElementById('danmakuDisplay');
  const displayButton = document.getElementById('danmakuDisplayButton');
  const heartSymbol = sendButton?.querySelector('use')?.getAttribute('href')?.replace(/#.*$/, '#heart') || '/GTA6PC-PortTracker/assets/ui/fluent.svg#heart';
  const feedState = document.getElementById('danmakuFeedState');
  const layer = document.getElementById('danmakuLayer');
  const guestButton = document.getElementById('danmakuGuest');
  const moderation = document.getElementById('danmakuModeration');
  const moderationTitle = document.getElementById('danmakuModerationTitle');
  const moderationClose = document.getElementById('danmakuModerationClose');
  const moderationActions = document.getElementById('danmakuModerationActions');
  const moderationQuote = document.getElementById('danmakuModerationQuote');
  const moderationNote = document.getElementById('danmakuModerationNote');
  const moderationStatus = document.getElementById('danmakuModerationStatus');
  const moderationConfirm = document.getElementById('danmakuModerationConfirm');
  const durationButtons = moderationActions?.querySelectorAll('[data-duration]');
  const durationInputs = moderationActions?.querySelectorAll('[data-duration-unit]');
  const notice = document.getElementById('danmakuNotice');
  const availabilityNotice = document.getElementById('danmakuAvailabilityNotice');
  const trafficBoard = document.getElementById('trafficBoard');
  const qqMenu = document.getElementById('qqMenu');
  const siteMenu = document.getElementById('siteMenu');
  const persistentSiteMenu = Boolean(window.PortPage?.route);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  if (!dock || !toggle || !toggleText || !composer || !options || !form || !input || !inputShell || !inputLogin || !inputLoginFallback || !inputAdmin || !sendLabel || !layer || !moderationActions || !memberColors) return;
  widget.dataset.danmakuReady = '';

  function createActionMenu() {
    const menu = document.createElement('div');
    menu.className = 'danmaku-message-actions';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', t('widgets.danmaku.actions', '弹幕操作'));
    menu.hidden = true;
    menu.inert = true;
    const actions = document.createElement('div');
    actions.className = 'danmaku-message-actions-list';
    for (const [name, text, iconName] of [
      ['select', t('widgets.danmaku.select', '选择'), 'document'],
      ['copy', t('widgets.danmaku.copy', '复制'), 'copy'],
      ...(quoteUi ? [['quote', quoteActionLabel(), 'document']] : []),
      ['community-vote', t('widgets.danmaku.startVote', '发起禁言投票'), 'pause'],
      ['management-ban', t('widgets.danmaku.managementBan', '管理封禁'), 'dismiss'],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'danmaku-message-action';
      button.dataset.action = name;
      button.setAttribute('role', 'menuitem');
      const icon = document.createElementNS(SVG_NS, 'svg');
      icon.classList.add('ui-icon');
      icon.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', `/assets/ui/fluent.svg#${iconName}`);
      icon.append(use);
      const label = document.createElement('span');
      label.dataset.actionLabel = '';
      label.textContent = text;
      button.append(icon, label);
      actions.append(button);
    }
    actionMenuStatus = document.createElement('p');
    actionMenuStatus.className = 'danmaku-message-actions-status';
    actionMenuStatus.setAttribute('role', 'status');
    actionMenuStatus.setAttribute('aria-live', 'polite');
    menu.append(actions, actionMenuStatus);
    document.body.append(menu);
    menu.addEventListener('click', event => { void handleActionMenuClick(event); });
    return menu;
  }

  let stream;
  let retryTimer;
  let closeTimer;
  let optionsCloseTimer;
  let historyCloseTimer;
  let historyLoad;
  let historyPhase = 'loading';
  let historyNotice;
  let historyStatusMessage;
  let historyRevision = 0;
  let historyStreamInterrupted = false;
  const historyRows = new Map();
  let nextAvailability;
  let closurePending = false;
  let closureChip;
  let sendController;
  let cooldownTimer;
  let cooldownUntil = 0;
  let botReplyTimer;
  let botReplyCountdown;
  let localEchoId = 0;
  let reducedTimer;
  let composing = false;
  let suppressImeSubmit = false;
  let viewportFrame;
  let quietReplayTimer;
  let historyPumpTimer;
  let replayController;
  let historyQueue = [];
  let replayActive = false;
  let replayAllowed = false;
  let replayAttempted = false;
  let liveRevision = 0;
  let motionFrame;
  let previousFrame;
  let motionTime = 0;
  let geometry;
  let hoveredChip;
  let moderationHold;
  let blockHeldClick = false;
  let lastArrival = -Infinity;
  let burstUntil = 0;
  let nextDirection = -1;
  const pendingChips = [];
  const visibleChips = new Map();
  const withdrawnIds = new Set();
  const pendingThinking = new Map();
  const resolvedThinking = new Set();
  const thinkingBadges = new WeakMap();
  const previewSprites = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) &&
    new URLSearchParams(location.search).get('whalePreview') === '1';
  let thinkingClock;
  const thinkingFallback = document.createElement('span');
  thinkingFallback.className = 'danmaku-thinking-fallback';
  thinkingFallback.setAttribute('aria-hidden', 'true');
  const thinkingAnnouncement = document.createElement('span');
  thinkingAnnouncement.className = 'sr-only';
  thinkingAnnouncement.setAttribute('role', 'status');
  widget.append(thinkingFallback, thinkingAnnouncement);
  let hasSent = false;
  let adminOrigin;
  const adminEndpoint = path => `${adminOrigin === location.origin ? '' : adminOrigin ?? ''}${ADMIN_API}/${path}`;
  let accountOrigin;
  let member = null;
  let serverDanmakuStyle = null;
  let serverStyleSupported = false;
  let serverRankTagsPreference;
  let ownedLimitedStyles = new Set();
  let styleSaveRevision = 0;
  let moderator = false;
  let gold = false;
  const isMirror = document.documentElement.hasAttribute('data-site-mirror');
  const wordReviewSurface = !manualDisplay && !isMirror && !/^\/obs(?:\.html|\/|$)/.test(location.pathname) &&
    ['surface', 'screen'].every(key => !new URLSearchParams(location.search).getAll(key).includes('obs'));
  const wordReviewRecords = new Map();
  let wordReviewUi;
  let wordReviewIdentity;
  let wordReviewConnected = false;
  let wordReviewReady = false;
  let wordReviewEpoch = 0;
  let wordReviewRevision = 0;
  let wordReviewRoleTimer;
  let wordReviewPollTimer;
  let wordReviewLiveId;
  let wordReviewLiveTimer;
  let wordReviewGeneration = 0;
  let wordReviewFetch;
  let wordReviewStale = false;
  let wordReviewFilter = 'pending';
  let wordReviewPhase = 'idle';
  let wordReviewBusy = false;
  let historyTabUi;
  let historyTab = 'history';
  let moderationTarget;
  let mirrorPrimaryUnavailable = document.documentElement.hasAttribute('data-primary-unavailable');
  let loginRequired = false;
  let checkedAdminAt = 0;
  let checkingAdmin;
  let guestMode = false;
  let currentMute = { muted: false, expiresAt: null };
  let muteRevision = 0;
  let muteTimer;
  let checkingMute;
  let noticeTimer;
  let selectedItem;
  let selectedDuration = '';
  let savingMute = false;
  let moderationRevision = 0;
  let moderationReturnFocus;
  let moderationCloseTimer;
  let actionMenu;
  let actionMenuTarget;
  let actionMenuStatus;
  let actionMenuReturnFocus;
  let actionMenuCloseTimer;
  let communityCooldownTimer;
  let communityCooldownUntil = 0;
  const seenIds = new Set();
  const seenOrder = [];
  const ownIds = new Set();
  const reactionCounts = new Map();
  const reacted = new Set();
  const reacting = new Set();
  let reactionClient;
  const communityVotes = new Map();
  const communityVoteRequests = new Map();
  const communityVoteSending = new Set();
  const supportedCommunityVotes = new Set();
  const communityVoteTimers = new Map();
  const communityVoteNoticeTimers = new Map();
  const quote = quoteUi?.create({ composer, form, input, isWithdrawn: id => withdrawnIds.has(id) });
  const mentioning = window.DanmakuMentions?.mount({ input, container: composer, isEnabled: () => !mirrorPrimaryUnavailable });
  function submissionMentions() {
    if (typeof mentioning?.getSubmissionMentions === 'function') return mentioning.getSubmissionMentions();
    const selected = mentioning?.getMentions();
    return selected?.length ? selected : undefined;
  }
  let presenceTimer;
  let presenceRequest;
  let lastPresenceAt = -Infinity;

  actionMenu = createActionMenu();

  function storageRead(key = DISPLAY_KEY) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function storageWrite(value, key = DISPLAY_KEY) {
    try { localStorage.setItem(key, value); } catch { /* Private browsing may disable storage. */ }
  }

  function validDanmakuStyle(value) {
    const knownId = value && (MEMBER_COLORS.has(value.id) || SPONSOR_COLORS.has(value.id) ||
      [...STAFF_COLORS.values()].some(colors => colors.includes(value.id)) || value.id === LIMITED_STYLE_ID);
    return Boolean(value && typeof value === 'object' && knownId && ACCENT.test(value.accent) &&
      typeof value.limited === 'boolean' && (value.id === LIMITED_STYLE_ID ? value.limited : !value.limited));
  }

  function validStoredRankTags(value) {
    return Array.isArray(value) && value.length <= RANK_NAMES.size &&
      new Set(value).size === value.length && value.every(tag => RANK_NAMES.has(tag));
  }

  function readAppearance() {
    let stored;
    try { stored = JSON.parse(storageRead(APPEARANCE_KEY)); } catch { /* Discard invalid saved values. */ }
    const legacyRankTag = validRankTag(stored?.rankTag) ? stored.rankTag : undefined;
    return {
      nickname: cleanNickname(stored?.nickname) ?? '',
      groupTag: validGroupTag(stored?.groupTag) ? stored.groupTag : undefined,
      rankTags: validStoredRankTags(stored?.rankTags) ? [...stored.rankTags]
        : legacyRankTag === undefined ? undefined : legacyRankTag === 'none' ? [] : [legacyRankTag],
      sponsorTagFollowColor: stored?.sponsorTagFollowColor !== false,
      color: MEMBER_COLORS.has(stored?.color) ? stored.color : 'default',
      sponsorColor: MEMBER_COLORS.has(stored?.sponsorColor) || SPONSOR_COLORS.has(stored?.sponsorColor)
        ? stored.sponsorColor : 'gold',
      staffColors: Object.fromEntries([...STAFF_COLORS].map(([role, colors]) => {
        const value = stored?.staffColors?.[role];
        return [role, MEMBER_COLORS.has(value) || colors.includes(value) || SPONSOR_COLORS.has(value) ? value : colors[0]];
      })),
    };
  }

  let appearance = readAppearance();
  let rankTagsDraft;

  display.checked = !manualDisplay && storageRead() !== 'off';
  replayAllowed = performance.getEntriesByType('navigation')[0]?.type === 'reload' && display.checked && !document.hidden;
  replayAttempted = !replayAllowed;
  layer.dataset.reducedMotion = String(reducedMotion.matches);

  function setStatus(message, tone = '') {
    clearTimeout(botReplyTimer);
    botReplyCountdown = undefined;
    status.textContent = message;
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  }

  function syncBotReplyCountdown() {
    clearTimeout(botReplyTimer);
    if (!botReplyCountdown || document.hidden || composer.inert || !options.inert) return;

    const { until, visual, label, done } = botReplyCountdown;
    const remaining = until - performance.now();
    if (remaining <= 0) {
      setStatus(done, 'bot-reply');
      return;
    }

    const seconds = Math.ceil(remaining / 1000);
    const message = label(seconds);
    if (visual.textContent !== message) visual.textContent = message;
    botReplyTimer = setTimeout(syncBotReplyCountdown, Math.ceil(remaining - (seconds - 1) * 1000));
  }

  function validBotReplyRetryAfter(seconds) {
    return Number.isInteger(seconds) && seconds >= 1 && seconds <= 60;
  }

  function showBotReplyCountdown(retryAfter, { label, announcementText, done }) {
    if (retryAfter === 0) {
      setStatus(done, 'bot-reply');
      return;
    }

    // Announce the wait and its end without reading out every visual tick.
    const visual = document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    const announcement = document.createElement('span');
    announcement.className = 'sr-only';
    announcement.textContent = announcementText ?? label(retryAfter);
    setStatus('', 'bot-reply');
    status.append(visual, announcement);
    botReplyCountdown = { until: performance.now() + retryAfter * 1000, visual, label, done };
    syncBotReplyCountdown();
  }

  function showBotReplyStatus(value) {
    if (value?.status === 'busy') {
      setStatus(t('widgets.danmaku.botReplyBusy', '已发送。哦鲸鲸正忙，本次请求已跳过。'), 'bot-reply');
      return true;
    }
    if (value?.status === 'unavailable') {
      setStatus(t('widgets.danmaku.botReplyUnavailable', '已发送。哦鲸鲸暂时不可用，本次请求已跳过。'), 'bot-reply');
      return true;
    }
    if (value?.status !== 'cooldown' || !validBotReplyRetryAfter(value.retryAfter)) return false;

    showBotReplyCountdown(value.retryAfter, {
      label: seconds => t('widgets.danmaku.botReplyCooldown',
        '已发送。哦鲸鲸冷却中（还需 {seconds} 秒），本次请求已跳过。', { seconds }),
      announcementText: t('widgets.danmaku.botReplyCooldownAnnouncement',
        '已发送。哦鲸鲸冷却中，本次请求已跳过。'),
      done: t('widgets.danmaku.botReplyCooldownDone', '已发送。哦鲸鲸冷却已结束，之前的请求已跳过。'),
    });
    return true;
  }

  function showBotReplyCooldownRejection(retryAfter, { allowExpired = false } = {}) {
    if (!validBotReplyRetryAfter(retryAfter) && !(allowExpired && retryAfter === 0)) {
      setStatus(t('widgets.danmaku.botReplyCooldownUnsentWait', '未发送。哦鲸鲸冷却中，请稍后重发。'), 'bot-reply');
      return;
    }
    showBotReplyCountdown(retryAfter, {
      label: seconds => t('widgets.danmaku.botReplyCooldownUnsent', '未发送。哦鲸鲸冷却中（还需 {seconds} 秒）。', { seconds }),
      done: t('widgets.danmaku.botReplyCooldownUnsentReady', '未发送。现在可以重发。'),
    });
  }

  function setFeedState(message) {
    feedState.textContent = nextAvailability === false ? t('widgets.danmaku.closed', '实时弹幕已关闭') : message;
  }

  function thinkingLabel(count = 1) {
    return count > 1 ? t('widgets.danmaku.thinkingMultiple', '哦鲸鲸思考中…（{count} 条）', { count }) :
      t('widgets.danmaku.thinking', '哦鲸鲸思考中…');
  }

  function readPublicActivity(value) {
    if (!value || !ACTIVITY_PHASES.has(value.phase) || !Number.isSafeInteger(value.turnStartedAt) ||
        value.turnStartedAt < 0 || !Number.isSafeInteger(value.phaseStartedAt) || value.phaseStartedAt < value.turnStartedAt ||
        value.phaseStartedAt - value.turnStartedAt > THINKING_TIMEOUT_MS) return;
    const { phase, turnStartedAt, phaseStartedAt } = value;
    const activity = { phase, turnStartedAt, phaseStartedAt };
    if (phase === 'retry' && value.rateLimited === true) activity.rateLimited = true;
    if (Number.isFinite(value.cps) && value.cps >= 0 && value.cps <= 240) activity.cps = value.cps;
    if (phase === 'thinking' && value.firstThinking === true) activity.firstThinking = true;
    if (phase === 'tool' && ACTIVITY_TOOLS.has(value.toolName)) activity.toolName = value.toolName;
    return activity;
  }

  function describeThinking(record, count = 1, now = Date.now()) {
    // Compatibility pending frames have no phase metadata, but still get local copy and a clock.
    const activity = record.activity ?? { phase: 'thinking', turnStartedAt: record.startedAt, phaseStartedAt: record.startedAt };
    const state = window.DanmakuActivity?.describe(activity, { now, locale });
    return state ? { ...state, count } : { phase: 'thinking', label: thinkingLabel(), text: '', level: 1, slot: 0,
      active: true, elapsedMs: Math.max(0, now - record.startedAt) };
  }

  function paintThinkingBadge(host, state, { before = null, after = null, resized, count = 1 } = {}) {
    let existing = thinkingBadges.get(host);
    if (!state) {
      if (!existing || existing.exit !== undefined) return;
      existing.resized = resized ?? existing.resized;
      delete existing.node.dataset.entering;
      existing.view?.stop?.();
      existing.node.dataset.leaving = '';
      existing.exit = setTimeout(() => {
        if (thinkingBadges.get(host) !== existing) return;
        thinkingBadges.delete(host);
        existing.node.remove();
        existing.resized?.();
      }, reducedMotion.matches ? 0 : THINKING_EXIT_MS);
      return;
    }
    const fresh = !existing;
    if (!existing) {
      const summary = host === thinkingFallback;
      const view = window.DanmakuActivityView?.create({ document, locale, badgeOnly: !summary,
        spriteBaseURL: previewSprites ? '/__preview/whale/' : '' });
      const node = view?.element ?? document.createElement('span');
      node.setAttribute('aria-hidden', 'true');
      if (!view) node.className = 'danmaku-thinking';
      existing = { node, view, summary };
      thinkingBadges.set(host, existing);
    } else if (existing.exit !== undefined) {
      clearTimeout(existing.exit);
      existing.exit = undefined;
      delete existing.node.dataset.leaving;
    }
    const displayedState = existing.summary ? state : { ...state, text: '' };
    const changed = existing.label !== displayedState.label || existing.text !== displayedState.text;
    existing.label = displayedState.label;
    existing.text = displayedState.text;
    existing.resized = resized ?? existing.resized;
    if (existing.view) existing.view.update(displayedState, { count, reducedMotion: reducedMotion.matches });
    else if (changed) existing.node.textContent = displayedState.label;
    if (fresh) {
      host.insertBefore(existing.node, after?.nextSibling ?? before);
      existing.node.dataset.entering = '';
      setTimeout(() => {
        delete existing.node.dataset.entering;
      }, 190);
    }
    if (fresh || changed) resized?.();
  }

  function paintThinkingSummary(now = Date.now()) {
    let first;
    for (const [id, record] of pendingThinking) {
      if (!first || (first.activity?.phase === 'waiting' && record.activity && record.activity.phase !== 'waiting')) first = record;
    }
    const count = pendingThinking.size;
    const state = first && describeThinking(first, count, now);
    paintThinkingBadge(thinkingFallback, state, { count });
    const announcement = !state ? '' : ['tool', 'skill', 'writing'].includes(state.phase)
      ? t('widgets.danmaku.activityStatus', '哦鲸鲸 · {state}', { state: state.label }) + (count > 1 ? ` ×${count}` : '')
      : thinkingLabel(count);
    if (thinkingAnnouncement.textContent !== announcement) thinkingAnnouncement.textContent = announcement;
  }

  function paintThinkingSource(id, now = Date.now()) {
    const record = pendingThinking.get(id);
    const state = record && describeThinking(record, 1, now);
    for (const queued of pendingChips) if (queued.item.id === id) queued.measured = undefined;
    const flight = visibleChips.get(id);
    if (flight) paintThinkingBadge(flight.chip, state, {
      after: flight.chip.querySelector('.danmaku-chip-text'), resized: () => resizeFlight(flight, true),
    });
    const entry = historyRows.get(id);
    if (entry) paintThinkingBadge(entry.meta, state);
  }

  function syncThinkingClock() {
    if (thinkingClock !== undefined && !pendingThinking.size) {
      clearInterval(thinkingClock);
      thinkingClock = undefined;
    } else if (thinkingClock === undefined && pendingThinking.size) {
      thinkingClock = setInterval(() => {
        if (document.hidden) return;
        const now = Date.now();
        for (const id of pendingThinking.keys()) paintThinkingSource(id, now);
        paintThinkingSummary(now);
      }, 1000);
    }
  }

  function finishThinking(id) {
    if (typeof id !== 'string' || !THINKING_ID.test(id) || resolvedThinking.has(id)) return;
    // Ignore replayed pending frames for a question already resolved by any path.
    resolvedThinking.add(id);
    if (resolvedThinking.size > MAX_SEEN_IDS) resolvedThinking.delete(resolvedThinking.values().next().value);
    const record = pendingThinking.get(id);
    if (!record) return;
    clearTimeout(record.timer);
    pendingThinking.delete(id);
    syncThinkingClock();
    paintThinkingSource(id);
    paintThinkingSummary();
  }

  function applyThinking(value) {
    const { messageId: id, state } = value ?? {};
    if (state === 'done') { finishThinking(id); return; }
    if (state !== 'pending' || typeof id !== 'string' || !THINKING_ID.test(id) ||
        !display.checked || nextAvailability === false || mirrorPrimaryUnavailable ||
        resolvedThinking.has(id) || withdrawnIds.has(id)) return;
    const activity = readPublicActivity(value.activity);
    const record = pendingThinking.get(id);
    if (record) {
      if (!activity || (record.activity && (activity.turnStartedAt !== record.activity.turnStartedAt ||
          activity.phaseStartedAt < record.activity.phaseStartedAt))) return;
      record.activity = activity;
    } else {
      if (pendingThinking.size >= MAX_PENDING_THINKING) return;
      pendingThinking.set(id, { timer: setTimeout(() => finishThinking(id), THINKING_TIMEOUT_MS), startedAt: Date.now(), activity });
      syncThinkingClock();
    }
    paintThinkingSource(id);
    paintThinkingSummary();
  }

  function clearPendingThinking() {
    if (!pendingThinking.size) return;
    const ids = [...pendingThinking.keys()];
    for (const record of pendingThinking.values()) clearTimeout(record.timer);
    pendingThinking.clear();
    syncThinkingClock();
    for (const id of ids) paintThinkingSource(id);
    paintThinkingSummary();
  }

  function setAvailability(active) {
    if (typeof active !== 'boolean' || active === nextAvailability) return;
    const wasClosed = nextAvailability === false;
    nextAvailability = active;
    if (!active || wasClosed) restartDrawerHistory();
    input.readOnly = !active;
    updateInputGate();
    if (active) {
      closurePending = false;
      closureChip?.remove();
      closureChip = undefined;
      availabilityNotice.textContent = '';
      setFeedState(display.checked ? t('widgets.danmaku.connected', '弹幕已连接') : t('widgets.danmaku.displayDisabled', '已关闭显示'));
      if (wasClosed) {
        startWordReviewFeed();
        if (canFetchWordReviews() && wordReviewStale) void fetchWordReviews({ force: true });
      }
    } else {
      clearWordReviews();
      clearPendingThinking();
      cancelHistoricalReplay(true);
      clearChips();
      for (const spark of layer.querySelectorAll('.danmaku-like-spark')) spark.remove();
      closeModeration(false);
      setStatus('');
      setFeedState('');
      closurePending = true;
      showClosureNotice();
    }
    updateSend();
  }

  function showClosureNotice() {
    if (!closurePending || !geometry || document.hidden || siteMenu?.open || qqMenu?.open) return;
    closurePending = false;
    if (manualDisplay && !display.checked && composer.inert) return;
    availabilityNotice.textContent = CLOSED_NOTICE;
    if (manualDisplay && !display.checked) return;
    const chip = document.createElement('span');
    chip.className = 'danmaku-system';
    chip.textContent = CLOSED_NOTICE;
    chip.style.right = `${geometry.right}px`;
    chip.style.bottom = `${Math.max(CHIP_EDGE, layer.clientHeight - geometry.baseline)}px`;
    layer.append(chip);
    closureChip = chip;
    const rise = Math.max(0, Math.min(150, geometry.baseline - chip.offsetHeight - CHIP_EDGE));
    const motion = reducedMotion.matches ? 'none' : `translateY(-${rise}px)`;
    const animation = chip.animate([
      { opacity: 0, transform: 'translateY(0)' },
      { opacity: 1, offset: .16 },
      { opacity: 1, offset: .7 },
      { opacity: 0, transform: motion },
    ], { duration: 5800, easing: 'cubic-bezier(.2,.65,.25,1)', fill: 'both' });
    animation.onfinish = () => {
      chip.remove();
      if (closureChip === chip) closureChip = undefined;
    };
  }

  function codePointCount(value) {
    return Array.from(value).length;
  }

  function updateCount() {
    const points = codePointCount(input.value);
    count.textContent = `${points} / ${MAX_CODE_POINTS}`;
    count.classList.toggle('is-limit', points >= MAX_CODE_POINTS);
  }

  function updateInputGate() {
    const guestMuted = !mirrorPrimaryUnavailable && currentMute.muted && !signedIn();
    const sessionMissing = pageSessionLogin && !signedIn();
    const loginUrl = pageSessionLogin || (accountOrigin ? `${accountOrigin}/` : '');
    const promptVisible = guestMuted || (sessionMissing && loginRequired);
    input.disabled = Boolean(guestMuted || sessionMissing);
    inputShell.toggleAttribute('data-guest-muted', Boolean(promptVisible));
    inputLogin.hidden = mirrorPrimaryUnavailable || !promptVisible || !loginUrl;
    inputLoginFallback.hidden = mirrorPrimaryUnavailable || !promptVisible || Boolean(loginUrl);
    if (loginUrl) inputLogin.href = loginUrl;
    input.placeholder = guestMuted || sessionMissing ? '' : nextAvailability === false ? t('widgets.danmaku.pausedPlaceholder', '实时弹幕已暂停') : t('widgets.danmaku.placeholder', '说点什么…');
    syncPresence();
  }

  function stopMotion() {
    if (motionFrame !== undefined) cancelAnimationFrame(motionFrame);
    motionFrame = undefined;
    previousFrame = undefined;
    clearTimeout(reducedTimer);
    reducedTimer = undefined;
  }

  function clearChips() {
    stopMotion();
    closeActionMenu(false);
    visibleChips.clear();
    layer.replaceChildren();
    if (pendingThinking.size) paintThinkingSummary();
    hoveredChip = undefined;
    motionTime = 0;
    pendingChips.length = 0;
    lastArrival = -Infinity;
    burstUntil = 0;
    nextDirection = -1;
  }

  function closeStream() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    stream?.close();
    stream = undefined;
    suspendWordReviewFeed();
  }

  function cancelHistoricalReplay(clearVisible = false) {
    clearTimeout(quietReplayTimer);
    clearTimeout(historyPumpTimer);
    quietReplayTimer = undefined;
    historyPumpTimer = undefined;
    historyQueue = [];
    if (replayController) {
      replayController.abort();
      replayController = undefined;
    }
    if (clearVisible && replayActive) clearChips();
    replayActive = false;
  }

  function handleLiveItem(item, localOnly = false) {
    if (!item.scheduled) {
      quoteUi?.remember(item);
      if (!localOnly) addDrawerMessage(item);
    }
    if (seenIds.has(item.id) || withdrawnIds.has(item.id)) return;
    liveRevision += 1;
    replayAllowed = false;
    replayAttempted = true;
    cancelHistoricalReplay();
    for (let index = pendingChips.length - 1; index >= 0; index--) {
      if (pendingChips[index].historical) pendingChips.splice(index, 1);
    }
    showOnce(item, localOnly);
  }

  function scheduleHistoricalReplay() {
    if (!replayAllowed || replayAttempted || !canReceive()) return;
    clearTimeout(quietReplayTimer);
    quietReplayTimer = setTimeout(() => {
      quietReplayTimer = undefined;
      void replayRecent();
    }, HISTORY_QUIET_MS);
  }

  async function replayRecent() {
    if (!replayAllowed || replayAttempted || !canReceive()) return;
    replayAttempted = true;
    const revisionAtStart = liveRevision;
    const controller = new AbortController();
    replayController = controller;
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch('/GTA6PC-PortTracker/api/danmaku/recent', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) return;
      const payload = await response.json();
      if (replayController !== controller || controller.signal.aborted || liveRevision !== revisionAtStart ||
          !canReceive() || !Array.isArray(payload?.messages) ||
          payload.messages.length > MAX_HISTORY_QUEUE) return;

      const currentTime = Date.now();
      const cutoff = currentTime - HISTORY_WINDOW_MS;
      const unique = new Map();
      for (const candidate of payload.messages) {
        const item = candidate?.reviewState ? null : parseItem(candidate);
        if (!item || item.scheduled || seenIds.has(item.id) || withdrawnIds.has(item.id)) continue;
        const createdAt = Date.parse(item.createdAt);
        if (!Number.isFinite(createdAt) || createdAt < cutoff || createdAt > currentTime + 30_000) continue;
        quoteUi?.remember(item);
        if (item.ai) finishThinking(item.replyToId);
        if (!unique.has(item.id)) unique.set(item.id, item);
      }
      historyQueue = [...unique.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      if (historyQueue.length) {
        replayActive = true;
        pumpHistoricalQueue();
      }
    } catch {
      // Replay is best-effort; live delivery stays connected if history is unavailable.
    } finally {
      clearTimeout(timeout);
      if (replayController === controller) replayController = undefined;
    }
  }

  function pumpHistoricalQueue() {
    historyPumpTimer = undefined;
    if (!replayActive) return;
    if (!canReceive()) {
      cancelHistoricalReplay(true);
      return;
    }
    if (pendingChips.length) {
      historyPumpTimer = setTimeout(pumpHistoricalQueue, 180);
      return;
    }

    if (historyQueue.length) showOnce(historyQueue.shift());
    if (historyQueue.length) {
      historyPumpTimer = setTimeout(pumpHistoricalQueue, reducedMotion.matches ? 1000 : HISTORY_PACE_MS);
    }
    finishHistoricalReplay();
  }

  function finishHistoricalReplay() {
    if (!historyQueue.length && !pendingChips.length && !visibleChips.size) replayActive = false;
  }

  function canShowDanmaku() {
    return nextAvailability !== false && !document.hidden && navigator.onLine !== false && !siteMenu?.open && !qqMenu?.open;
  }

  function canReceive() {
    return display.checked && canShowDanmaku();
  }

  function canConnect() {
    // Availability and mute changes still reach visitors who hide other people's messages.
    if (manualDisplay && !display.checked && composer.inert && !hasSent && !currentMute.muted) return false;
    return !document.hidden && navigator.onLine !== false &&
      (((persistentSiteMenu || !siteMenu?.open) && !qqMenu?.open) || hasSent || currentMute.muted);
  }

  function syncDanmakuAnchor() {
    const anchor = widget.getBoundingClientRect();
    const region = layer.getBoundingClientRect();
    const width = Math.floor(region.width);
    const right = Math.max(CHIP_EDGE, Math.ceil(region.right - dock.getBoundingClientRect().right));
    const baseline = Math.max(0, Math.min(Math.floor(region.height), Math.floor(anchor.top - region.top - CHIP_EDGE)));
    const previous = geometry;
    if (previous?.width === width && previous.right === right && previous.baseline === baseline) return;

    geometry = {
      width, right, baseline,
      maxWidth: Math.min(280, width - right - CHIP_EDGE),
      maxVisible: window.innerWidth < 480 ? 3 : 5,
      maxBurstVisible: window.innerWidth < 480 ? 7 : 11,
    };
    // Keep in-flight bubbles and their progress when the viewport or dock moves.
    if (previous) {
      const shiftX = (width - right) - (previous.width - previous.right);
      const still = reducedMotion.matches;
      for (const flight of visibleChips.values()) {
        flight.x += shiftX;
        if (still) flight.y = Math.max(0, baseline - flight.height);
        paintFlight(flight, still);
      }
    }
    for (const entry of pendingChips) entry.measured = undefined;
    if (closureChip) closureChip.style.bottom = `${Math.max(CHIP_EDGE, layer.clientHeight - baseline)}px`;
    showClosureNotice();
    requestMotion();
    finishHistoricalReplay();
  }

  function connectStream() {
    showClosureNotice();
    if (!canConnect()) {
      closeStream();
      if (!display.checked) setFeedState(t('widgets.danmaku.displayDisabled', '已关闭显示'));
      else if (document.hidden) setFeedState(t('widgets.danmaku.backgroundTab', '切回页面后继续'));
      else if (navigator.onLine === false) setFeedState(t('widgets.danmaku.offline', '网络已断开'));
      else setFeedState(t('widgets.danmaku.paused', '暂时暂停'));
      return;
    }
    if (typeof EventSource !== 'function' || stream || retryTimer) return;

    setFeedState(t('widgets.danmaku.connecting', '正在连接…'));
    const connection = new EventSource('/GTA6PC-PortTracker/api/danmaku/events', { withCredentials: true });
    stream = connection;
    connection.onopen = () => {
      if (stream !== connection) return;
      setFeedState(display.checked ? t('widgets.danmaku.connected', '弹幕已连接') : t('widgets.danmaku.displayDisabled', '已关闭显示'));
      wordReviewConnected = true;
      wordReviewReady = !wordReviewIdentity;
      const interrupted = historyStreamInterrupted;
      historyStreamInterrupted = false;
      if (interrupted && !wordReviewIdentity) restartDrawerHistory();
      if (wordReviewIdentity) {
        void refreshAdmin(true).then(() => {
          if (stream !== connection || !wordReviewConnected) return;
          wordReviewReady = true;
          if (wordReviewIdentity) {
            if (interrupted && historyIsOpen()) cancelDrawerHistory();
            startWordReviewFeed();
            // Reconnecting supersedes whatever the last failed pull left on screen.
            if (wordReviewStale) void fetchWordReviews({ force: true });
          } else if (!wordReviewIdentity && interrupted) restartDrawerHistory();
        });
      }
      scheduleHistoricalReplay();
      void refreshMute();
    };
    connection.addEventListener('availability', event => {
      if (stream !== connection) return;
      try {
        const { active } = JSON.parse(event.data);
        if (typeof active === 'boolean') {
          setAvailability(active);
        }
      } catch { /* Ignore malformed notices. */ }
    });
    connection.addEventListener('mute', event => {
      if (stream !== connection) return;
      if (signedIn()) void refreshMute();
      else try { setMute(JSON.parse(event.data)); } catch { /* Ignore malformed notices. */ }
    });
    connection.addEventListener('word-review', event => {
      if (stream !== connection || !canReadWordReviews() || event.isTrusted !== true || event.origin !== location.origin) return;
      try {
        const record = parseWordReview(JSON.parse(event.data));
        if (!record) return;
        mergeWordReview(record, ++wordReviewRevision);
        if (record.status === 'pending') showLiveWordReview(record.id);
        paintWordReviewHistory();
        // The existing admin queue uses this signal; the widget never listens to it.
        window.dispatchEvent(new CustomEvent('danmaku-word-review', { detail: record }));
      } catch { /* Ignore malformed private review notices. */ }
    });
    connection.addEventListener('like', event => {
      if (stream !== connection) return;
      try { applyReaction(JSON.parse(event.data)); } catch { /* Ignore malformed counts. */ }
    });
    connection.addEventListener('community-vote', event => {
      if (stream !== connection) return;
      try { applyCommunityVote(JSON.parse(event.data)); } catch { /* Ignore malformed vote states. */ }
    });
    connection.addEventListener('remove', event => {
      if (stream !== connection) return;
      try { forgetRemoved(JSON.parse(event.data).ids); } catch { /* Ignore malformed notices. */ }
      if (signedIn()) void refreshMute();
    });
    connection.addEventListener('ai-thinking', event => {
      if (stream !== connection) return;
      try { applyThinking(JSON.parse(event.data)); } catch { /* Ignore malformed lifecycle events. */ }
    });
    connection.onmessage = event => {
      if (stream !== connection) return;
      try {
        const raw = JSON.parse(event.data);
        const item = raw?.reviewState ? null : parseItem(raw);
        if (item?.ai && raw.replyTo !== item.id) finishThinking(raw.replyTo);
        if (item?.moderation && signedIn()) void refreshMute();
        if (!item) return;
        if (!canShowDanmaku()) {
          // The persistent route drawer hides the live layer, not the incoming history.
          if (persistentSiteMenu && siteMenu?.open && !qqMenu?.open && !document.hidden &&
              navigator.onLine !== false) addDrawerMessage(item);
          return;
        }
        if (display.checked) handleLiveItem(item);
        else addDrawerMessage(item);
      } catch { /* Ignore malformed events; the next event remains usable. */ }
    };
    connection.onerror = () => {
      if (stream !== connection) return;
      suspendWordReviewFeed();
      if (!historyStreamInterrupted) {
        historyStreamInterrupted = true;
        restartDrawerHistory();
      }
      if (connection.readyState === EventSource.CLOSED) {
        closeStream();
        setFeedState(t('widgets.danmaku.disconnected', '连接中断，稍后重试'));
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          connectStream();
        }, 6000);
      } else {
        setFeedState(t('widgets.danmaku.reconnecting', '正在重新连接…'));
      }
    };
  }

  function parseCommunityVote(value) {
    if (!value || typeof value.messageId !== 'string' || !/^[\da-f-]{36}$/.test(value.messageId)) return null;
    const { messageId } = value;
    const votes = Number.isSafeInteger(value.votes) && value.votes >= 0 ? value.votes : null;
    const threshold = Number.isSafeInteger(value.threshold) && value.threshold >= 2 ? value.threshold : null;
    const expiresAt = typeof value.expiresAt === 'string' && Number.isFinite(Date.parse(value.expiresAt)) ? value.expiresAt : null;
    const status = ['pending', 'failed', 'passed'].includes(value.status) ? value.status : '';
    if (!messageId || votes === null || threshold === null || !expiresAt || !status) return null;
    const remainingCooldownSeconds = Number.isSafeInteger(value.remainingCooldownSeconds) && value.remainingCooldownSeconds > 0
      ? value.remainingCooldownSeconds : 0;
    return { messageId, votes, threshold, expiresAt, status, remainingCooldownSeconds };
  }

  function communityVoteRemaining(vote) {
    if (!vote?.expiresAt) return 0;
    return Math.max(0, Math.ceil((Date.parse(vote.expiresAt) - Date.now()) / 1000));
  }

  function createCommunityVoteNode(className = 'danmaku-community-vote') {
    const row = document.createElement('div');
    row.className = className;
    row.hidden = true;
    row.setAttribute('role', 'status');
    const label = document.createElement('span');
    label.dataset.communityVoteLabel = '';
    const count = document.createElement('button');
    count.type = 'button';
    if (className === 'danmaku-community-vote') count.tabIndex = -1;
    count.dataset.communityVoteCount = '';
    row.append(label, count);
    return row;
  }

  function paintCommunityVoteNode(node, item) {
    if (!node || !item) return;
    const vote = communityVotes.get(item.id);
    const label = node.querySelector('[data-community-vote-label]');
    const count = node.querySelector('[data-community-vote-count]');
    const visible = Boolean(vote && ['pending', 'failed', 'passed'].includes(vote.status));
    node.hidden = !visible;
    if (!visible) {
      delete node.dataset.status;
      return;
    }
    node.dataset.status = vote.status;
    count.hidden = vote.status !== 'pending';
    if (vote.status === 'pending') {
      label.textContent = t('widgets.danmaku.voteStarted', '⚠ 已被发起禁言投票');
      const supported = supportedCommunityVotes.has(item.id);
      const sending = communityVoteSending.has(item.id);
      count.textContent = t('widgets.danmaku.voteCount', '{action}（{votes}/{threshold}）', {
        action: supported ? t('widgets.danmaku.voteSupported', '已支持') : sending ? t('widgets.danmaku.voteSending', '提交中') : t('widgets.danmaku.voteHold', '长按支持'),
        votes: vote.votes, threshold: vote.threshold,
      });
      count.disabled = supported || sending || !votable(item) || ownIds.has(item.id) || nextAvailability === false;
    } else if (vote.status === 'failed') {
      label.textContent = t('widgets.danmaku.voteFailedNotice', '社区投票禁言未通过');
      count.textContent = '';
    } else {
      label.textContent = t('widgets.danmaku.votePassedNotice', '社区禁言已生效 · 3 小时');
      count.textContent = '';
    }
  }

  function updateFlightLayout(flight) {
    if (!flight?.chip?.isConnected) return;
    const { chip } = flight;
    const showingVote = Boolean(chip.querySelector('.danmaku-community-vote:not([hidden])'));
    if (Boolean(flight.voteLayout) === showingVote) return;
    flight.voteLayout = showingVote;
    resizeFlight(flight);
  }

  function resizeFlight(flight, anchorToEnd = false) {
    const { chip } = flight;
    if (!chip.isConnected) return;
    chip.style.width = '';
    chip.style.height = '';
    const { width, height } = chip.getBoundingClientRect();
    const shiftX = anchorToEnd ? flight.width - width : 0;
    const shiftY = anchorToEnd ? flight.height - height : 0;
    if (flight.communityFrozen) {
      flight.communityFrozenX = Math.max(0, Math.min(flight.communityFrozenX + shiftX, geometry.width - width));
      flight.communityFrozenY = Math.max(0, Math.min(flight.communityFrozenY + shiftY, geometry.baseline - height));
    } else if (anchorToEnd) {
      // Keep the source anchored as its status grows upward, without moving its right edge off-screen.
      const minX = Math.max(0, -flight.dx);
      const maxX = Math.max(minX, geometry.width - width - Math.max(0, flight.dx));
      flight.x = Math.max(minX, Math.min(flight.x + shiftX, maxX));
      flight.y += shiftY;
      if (reducedMotion.matches) flight.y = Math.max(0, flight.y);
    }
    flight.width = width;
    flight.height = height;
    chip.style.width = `${width}px`;
    chip.style.height = `${height}px`;
    if (anchorToEnd) paintFlight(flight, reducedMotion.matches);
  }

  function freezeCommunityFlight(flight) {
    if (!flight || flight.communityFrozen) return;
    const age = Math.max(0, motionTime - flight.start);
    const progress = Math.min(1, age / flight.duration);
    flight.communityFrozenAge = age;
    flight.communityFrozenX = flight.x + progress * flight.dx;
    flight.communityFrozenY = flight.y + progress * flight.dy;
    flight.communityFrozen = true;
    flight.chip.dataset.communityFrozen = 'true';
    paintFlight(flight);
  }

  function releaseCommunityFlight(flight) {
    if (!flight?.communityFrozen) return;
    flight.start = motionTime - flight.communityFrozenAge;
    delete flight.communityFrozen;
    delete flight.communityFrozenAge;
    delete flight.communityFrozenX;
    delete flight.communityFrozenY;
    delete flight.chip.dataset.communityFrozen;
    paintFlight(flight);
  }

  function syncCommunityFlight(flight) {
    const vote = communityVotes.get(flight?.item?.id);
    if (vote && (vote.status === 'failed' || (vote.status === 'pending' && communityVoteRemaining(vote) > 0))) freezeCommunityFlight(flight);
    else releaseCommunityFlight(flight);
    updateFlightLayout(flight);
    if (flight) paintFlight(flight, reducedMotion.matches);
  }

  function updateCommunityVoteDom(messageId) {
    const flight = visibleChips.get(messageId);
    if (flight) {
      paintCommunityVoteNode(flight.chip.querySelector('.danmaku-community-vote'), flight.item);
      syncCommunityFlight(flight);
    }
    const entry = historyRows.get(messageId);
    if (entry) paintCommunityVoteNode(entry.communityVote, entry.item);
    if (actionMenuTarget?.item.id === messageId) renderActionMenu(actionMenuTarget);
    requestMotion();
  }

  function applyCommunityVote(value) {
    const vote = parseCommunityVote(value);
    if (!vote) return;
    const previous = communityVotes.get(vote.messageId);
    if (previous?.expiresAt === vote.expiresAt && (previous.status !== 'pending' ||
        previous.votes > vote.votes || (previous.status === vote.status && previous.votes === vote.votes))) return;
    communityVotes.set(vote.messageId, vote);
    if (communityVotes.size > MAX_HISTORY_QUEUE) communityVotes.delete(communityVotes.keys().next().value);
    clearTimeout(communityVoteTimers.get(vote.messageId));
    communityVoteTimers.delete(vote.messageId);
    if (vote.status === 'pending') {
      const remaining = communityVoteRemaining(vote);
      if (remaining > 0) {
        communityVoteTimers.set(vote.messageId, setTimeout(async () => {
          communityVoteTimers.delete(vote.messageId);
          await refreshCommunityVote(vote.messageId);
          if (communityVotes.get(vote.messageId) === vote) {
            communityVotes.delete(vote.messageId);
            updateCommunityVoteDom(vote.messageId);
          }
        }, Math.max(0, Date.parse(vote.expiresAt) - Date.now()) + 250));
      }
    } else if (vote.status === 'failed') {
      clearTimeout(communityVoteNoticeTimers.get(vote.messageId));
      communityVoteNoticeTimers.set(vote.messageId, setTimeout(() => {
        communityVoteNoticeTimers.delete(vote.messageId);
        if (communityVotes.get(vote.messageId)?.status !== 'failed') return;
        communityVotes.delete(vote.messageId);
        updateCommunityVoteDom(vote.messageId);
      }, COMMUNITY_FAILURE_VISIBLE_MS));
    }
    if (vote.remainingCooldownSeconds > 0) setCommunityCooldown(vote.remainingCooldownSeconds);
    updateCommunityVoteDom(vote.messageId);
  }

  function communityVoteEndpoint() {
    return member && adminOrigin
      ? { url: adminEndpoint('community-votes'), credentials: 'include' }
      : { url: COMMUNITY_VOTE_API, credentials: 'same-origin' };
  }

  function refreshCommunityVote(messageId) {
    if (communityVoteRequests.has(messageId)) return communityVoteRequests.get(messageId);
    const request = (async () => {
      try {
        const { url, credentials } = communityVoteEndpoint();
        const response = await fetch(`${url}?messageId=${encodeURIComponent(messageId)}`, {
          credentials, cache: 'no-store', headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout?.(4500),
        });
        if (!response.ok) return;
        const payload = await response.json();
        setCommunityCooldown(payload?.remainingCooldownSeconds);
        if (payload?.vote) applyCommunityVote(payload.vote);
        else if (!communityVotes.has(messageId) || communityVotes.get(messageId) === null) {
          communityVotes.set(messageId, null);
          updateCommunityVoteDom(messageId);
        }
      } catch { /* Vote status is best-effort; POST and SSE remain authoritative. */ }
      finally { communityVoteRequests.delete(messageId); }
    })();
    communityVoteRequests.set(messageId, request);
    return request;
  }

  function remember(id) {
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    seenOrder.push(id);
    if (seenOrder.length > MAX_SEEN_IDS) seenIds.delete(seenOrder.shift());
    return true;
  }

  function showOnce(item, localOnly = false) {
    if ((!display.checked && (manualDisplay || !ownIds.has(item.id))) || !canShowDanmaku() || withdrawnIds.has(item.id) || !remember(item.id)) return;
    scheduleChip(item, localOnly);
  }

  function paintAnswerLinks(host, item, withSources = false) {
    const links = window.DanmakuAnswerLinks;
    if (!item.ai || !links) return;
    const group = document.createElement('span');
    group.className = 'danmaku-answer-links';
    const used = new Set();
    function add(target, source = false) {
      if (!target?.href || used.has(target.href)) return;
      used.add(target.href);
      const anchor = document.createElement('a');
      anchor.className = 'danmaku-answer-link';
      anchor.href = target.href;
      anchor.textContent = target.label;
      if (source) anchor.dataset.source = '';
      if (target.external) {
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.referrerPolicy = 'no-referrer';
      }
      group.append(anchor);
    }
    add(links.resolveDanmakuPage(item.page, locale));
    if (withSources) {
      const list = document.createElement('span');
      list.className = 'danmaku-answer-source-list';
      for (const citation of item.citations ?? []) {
        if (typeof citation?.page === 'string') {
          add(links.resolveDanmakuPage(citation.page, locale), true);
        } else if (typeof citation?.url === 'string') {
          const href = links.normalizeSearchSource?.(citation.url);
          if (href === citation.url) {
            add({ href, label: new URL(href).hostname.replace(/^www\./, ''), external: true }, true);
          }
        }
      }
      for (const link of group.querySelectorAll('[data-source]')) list.append(link);
      if (list.childElementCount) {
        list.setAttribute('role', 'group');
        list.setAttribute('aria-label', t('widgets.danmaku.answerSources', '来源'));
        const label = document.createElement('span');
        label.textContent = t('widgets.danmaku.answerSources', '来源');
        list.prepend(label);
        group.append(list);
      }
    }
    if (group.childElementCount) host.append(group);
  }

  function measureChip(item, localOnly) {
    if (geometry.maxWidth < 64 || geometry.baseline < 24) return null;
    const { chip, head } = createChip(item);
    if (localOnly) chip.dataset.localOnly = 'true';
    if (head) {
      chip.dataset.likeable = 'true';
      const like = document.createElement('span');
      like.className = 'danmaku-like';
      const count = document.createElement('span');
      count.className = 'danmaku-like-count';
      like.append(makeHeart(), count);
      head.append(like);
      paintReaction({ chip, item });
      if (!item.ai) {
        const communityVote = createCommunityVoteNode();
        chip.append(communityVote);
        paintCommunityVoteNode(communityVote, item);
      }
    }
    if (!localOnly && pendingThinking.has(item.id)) {
      paintThinkingBadge(chip, describeThinking(pendingThinking.get(item.id)), {
        after: chip.querySelector('.danmaku-chip-text'),
      });
    }
    paintAnswerLinks(chip, item);
    return measureLiveChip(layer, chip, item, geometry.maxWidth);
  }

  function makeFlight(measured, direction, options) {
    const likeCount = Math.max(measured.item.likes || 0, reactionCounts.get(measured.item.id) || 0);
    const flight = createFlight(measured, geometry, motionTime, { ...options, direction, speed: reactionSpeed(likeCount) });
    return flight && Object.assign(flight, { likeCount, slow: likeCount > 0 });
  }

  function pathsCollide(candidate, active) {
    return livePathsCollide(candidate, active, motionTime);
  }

  function paintFlight(flight, still = false) {
    paintLiveFlight(flight, motionTime, still);
  }

  function removeVisibleChip(id) {
    const flight = visibleChips.get(id);
    if (!flight) return;
    if (actionMenuTarget?.item.id === id) closeActionMenu(false);
    visibleChips.delete(id);
    if (hoveredChip === flight.chip) hoveredChip = undefined;
    flight.chip.remove();
    if (pendingThinking.has(id)) paintThinkingSummary();
  }

  function markOwnItem(item) {
    ownIds.add(item.id);
    if (ownIds.size > MAX_SEEN_IDS) ownIds.delete(ownIds.values().next().value);
    const flight = visibleChips.get(item.id);
    if (flight) flight.chip.dataset.own = 'true';
    if (communityVotes.has(item.id)) updateCommunityVoteDom(item.id);
  }

  function placeFlight(flight, still = false) {
    if (ownIds.has(flight.item.id)) flight.chip.dataset.own = 'true';
    paintFlight(flight, still);
    visibleChips.set(flight.item.id, flight);
    flight.chip.toggleAttribute('data-slow', flight.slow);
    layer.append(flight.chip);
    syncCommunityFlight(flight);
    if (still) {
      flight.stillUntil = performance.now() + STILL_VISIBLE_MS;
      flight.stillProtectedUntil = 0;
    }
    if (!flight.item.moderation) paintReaction(flight);
    if (pendingThinking.has(flight.item.id)) paintThinkingSummary();
  }

  function makeHeart() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('ui-icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', heartSymbol);
    svg.append(use);
    return svg;
  }

  function getReactionClient() {
    if (reactionClient) return reactionClient;
    try { reactionClient = localStorage.getItem(LIKES_KEY); } catch { /* Private mode may disable storage. */ }
    if (/^[a-f0-9]{32}$/.test(reactionClient || '')) return reactionClient;
    reactionClient = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(LIKES_KEY, reactionClient); } catch { /* Keep the identifier for this page. */ }
    return reactionClient;
  }

  function paintReaction({ chip, item }) {
    const count = Math.max(item.likes || 0, reactionCounts.get(item.id) || 0);
    chip.querySelector('.danmaku-like-count').textContent = count > 99 ? '99+' : String(count);
    chip.toggleAttribute('data-has-likes', count > 0);
    chip.toggleAttribute('data-liked', reacted.has(item.id));
  }

  function applyReaction({ id, count }) {
    if (typeof id !== 'string' || !Number.isSafeInteger(count) || count < 1 || count > 10_000) return;
    if (count <= (reactionCounts.get(id) || 0)) return;
    reactionCounts.set(id, count);
    if (reactionCounts.size > MAX_SEEN_IDS) reactionCounts.delete(reactionCounts.keys().next().value);
    const entry = historyRows.get(id);
    if (entry) paintDrawerLikes(entry);
    const flight = visibleChips.get(id);
    if (!flight || flight.item.moderation || count <= flight.likeCount) return;
    paintReaction(flight);
    if (reducedMotion.matches) {
      flight.stillProtectedUntil = performance.now() + LIKE_GRACE_MS;
      flight.stillUntil = Math.max(flight.stillUntil, flight.stillProtectedUntil);
    } else {
      slowFlight(flight, count);
    }
    flight.likeCount = count;
    requestMotion();
  }

  function reactionSpeed(count) {
    // Each confirmed like reduces the speed, with diminishing increments in a busy room.
    return .30 + .70 / (1 + .5 * count);
  }

  function retimeFlight(flight, scale) {
    const progress = Math.min(1, (motionTime - flight.start) / flight.duration);
    const remaining = 1 - progress;
    return {
      start: motionTime,
      x: flight.x + progress * flight.dx,
      y: flight.y + progress * flight.dy,
      dx: flight.dx * remaining,
      dy: flight.dy * remaining,
      duration: flight.duration * remaining * scale,
    };
  }

  function slowFlight(flight, count) {
    const remaining = flight.start + flight.duration - motionTime;
    if (remaining <= 0) return;
    const scale = Math.max(reactionSpeed(flight.likeCount) / reactionSpeed(count), (LIKE_GRACE_MS + FADE_OUT_MS) / remaining);
    Object.assign(flight, retimeFlight(flight, scale), { slow: true });
    flight.chip.setAttribute('data-slow', '');
  }
  function burstHearts(chip) {
    const rect = chip.getBoundingClientRect();
    const region = layer.getBoundingClientRect();
    const x = rect.left + rect.width / 2 - region.left;
    const y = rect.top - region.top;
    const reduced = reducedMotion.matches;
    for (const [index, drift] of (reduced ? [0] : [-18, 1, 20]).entries()) {
      const spark = document.createElement('span');
      spark.className = 'danmaku-like-spark';
      spark.style.left = `${x + drift / 3}px`;
      spark.style.top = `${y}px`;
      spark.append(makeHeart());
      layer.append(spark);
      const path = reduced ? 'none' : `translate(${drift}px, -42px) scale(.7)`;
      const animation = spark.animate([
        { opacity: 0, transform: 'scale(.55)' },
        { opacity: 1, offset: .24 },
        { opacity: 0, transform: path },
      ], { duration: 730, delay: reduced ? 0 : index * 45, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' });
      animation.onfinish = () => spark.remove();
    }
  }

  async function likeMessage(item, flight = visibleChips.get(item.id)) {
    const { id } = item;
    if (item.moderation || withdrawnIds.has(id) || reacted.has(id) || reacting.has(id) || nextAvailability === false) return;
    reacting.add(id);
    if (flight) {
      burstHearts(flight.chip);
      if (hoveredChip === flight.chip) hoveredChip = undefined;
      requestMotion();
    }
    try {
      const localOnly = flight?.chip.hasAttribute('data-local-only');
      let result = { id, count: 1 };
      if (!localOnly) {
        const response = await fetch('/GTA6PC-PortTracker/api/danmaku/like', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, clientId: getReactionClient() }),
          signal: AbortSignal.timeout?.(4000),
        });
        if (!response.ok) return;
        result = await response.json();
        if (result?.id !== id || !Number.isSafeInteger(result.count) || result.count < 1) return;
      }
      reacted.add(id);
      if (reacted.size > MAX_SEEN_IDS) reacted.delete(reacted.values().next().value);
      if (visibleChips.has(id)) paintReaction(visibleChips.get(id));
      if (historyRows.has(id)) paintDrawerLikes(historyRows.get(id));
      applyReaction(result);
    } catch { /* Leave the reaction available to retry if the network fails. */ }
    finally { reacting.delete(id); }
  }

  function findOpenFlight(measured, burst) {
    const active = [...visibleChips.values()];
    const slowed = active.filter(flight => flight.slow);
    const directions = burst ? [nextDirection, -nextDirection] : [0];
    const fit = (direction, position) => {
      const flight = makeFlight(measured, direction, { burst, ...position });
      if (!flight || active.some(other => pathsCollide(flight, other))) return;
      if (direction) nextDirection = -direction;
      return flight;
    };
    for (const level of (burst ? [0, 1, 2, 3] : [0])) {
      for (const direction of directions) {
        const flight = fit(direction, { level });
        if (flight) return flight;
      }
    }
    if (slowed.length === 0) return;

    // If the normal lane is blocked by a slow bubble, try alongside it before starting higher.
    const alternate = [nextDirection, -nextDirection];
    if (!burst) {
      for (const direction of alternate) {
        const flight = fit(direction, {});
        if (flight) return flight;
      }
    }
    const minStartY = Math.max(36, geometry.baseline * .22);
    const starts = slowed.map(flight => {
      const progress = (motionTime - flight.start) / flight.duration;
      return flight.y + progress * flight.dy - measured.height - CHIP_GAP;
    }).filter(y => y >= minStartY).sort((a, b) => b - a);
    for (const maxY of starts) {
      for (const direction of burst ? alternate : [0, ...alternate]) {
        const flight = fit(direction, { maxY });
        if (flight) return flight;
      }
    }
  }

  function stepMotion(timestamp) {
    motionFrame = undefined;
    if (!canShowDanmaku()) {
      if (persistentSiteMenu && siteMenu?.open && !qqMenu?.open) {
        stopMotion();
        return;
      }
      clearChips();
      finishHistoricalReplay();
      return;
    }
    motionTime += timestamp - (previousFrame ?? timestamp);
    previousFrame = timestamp;
    for (const [id, flight] of visibleChips) {
      if (!flight.communityFrozen && motionTime - flight.start >= flight.duration) {
        removeVisibleChip(id);
      } else {
        paintFlight(flight);
      }
    }

    for (let index = pendingChips.length - 1; index >= 0; index--) {
      const entry = pendingChips[index];
      if (withdrawnIds.has(entry.item.id) || (!entry.historical && timestamp - entry.queuedAt > MAX_CHIP_WAIT_MS)) {
        pendingChips.splice(index, 1);
      }
    }
    const burst = pendingChips.length > 1 || timestamp < burstUntil;
    const slowSlots = [...visibleChips.values()].filter(flight => flight.slow).length;
    const capacity = (burst ? geometry.maxBurstVisible : geometry.maxVisible) + Math.min(2, slowSlots);
    const liveFirst = burst && !pendingChips[0]?.historical;
    let measurements = 0;
    for (let index = liveFirst ? pendingChips.length - 1 : 0; index >= 0 && index < pendingChips.length && visibleChips.size < capacity;) {
      const entry = pendingChips[index];
      if (entry.measured === undefined) {
        if (measurements >= 4) break;
        measurements++;
        entry.measured = measureChip(entry.item, entry.localOnly);
      }
      const flight = entry.measured && findOpenFlight(entry.measured, burst);
      if (flight) placeFlight(flight);
      if (flight || !entry.measured) pendingChips.splice(index, 1);
      else if (!liveFirst) break;
      if (liveFirst) index--;
    }
    finishHistoricalReplay();
    requestMotion();
  }

  function requestMotion() {
    // Pausing only the hovered chip lets trailing bubbles fly into it.
    if ((persistentSiteMenu && siteMenu?.open) || hoveredChip || moderationHold?.live || layer.hasAttribute('data-paused')) {
      stopMotion();
      return;
    }
    if (!pendingChips.length && !visibleChips.size) {
      previousFrame = undefined;
      return;
    }
    if (!reducedMotion.matches) {
      if (motionFrame === undefined) motionFrame = requestAnimationFrame(stepMotion);
      return;
    }

    clearTimeout(reducedTimer);
    reducedTimer = undefined;
    let current = visibleChips.values().next().value;
    const now = performance.now();
    if (current?.communityFrozen) return;
    if (current && now >= current.stillUntil) {
      removeVisibleChip(current.item.id);
      current = undefined;
    }
    if (pendingChips.length && (current?.stillProtectedUntil ?? 0) <= now) {
      const entry = pendingChips.pop();
      pendingChips.length = 0;
      if (!withdrawnIds.has(entry.item.id) && canShowDanmaku()) {
        const measured = measureChip(entry.item, entry.localOnly);
        if (measured) {
          if (current) removeVisibleChip(current.item.id);
          current = makeFlight(measured, 0);
          placeFlight(current, true);
        }
      }
    }
    if (current) {
      const wakeAt = pendingChips.length ? Math.min(current.stillProtectedUntil, current.stillUntil) : current.stillUntil;
      reducedTimer = setTimeout(requestMotion, Math.max(8, wakeAt - performance.now()));
    }
    finishHistoricalReplay();
  }

  function scheduleChip(item, localOnly) {
    const queuedAt = performance.now();
    if (queuedAt - lastArrival < BURST_INTERVAL_MS || pendingChips.length) burstUntil = queuedAt + BURST_HOLD_MS;
    lastArrival = queuedAt;
    if (pendingChips.length >= MAX_PENDING_CHIPS) pendingChips.shift();
    pendingChips.push({ item, localOnly, queuedAt, historical: replayActive });
    requestMotion();
  }

  function syncComposerViewport() {
    cancelAnimationFrame(viewportFrame);
    viewportFrame = requestAnimationFrame(() => {
      const viewport = window.visualViewport;
      const unzoomedViewport = viewport && viewport.scale === 1;
      const offset = unzoomedViewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      const visibleHeight = unzoomedViewport ? viewport.height : window.innerHeight;
      const visibleTop = unzoomedViewport ? viewport.offsetTop : 0;
      dock.style.setProperty('--danmaku-visual-height', `${Math.round(visibleHeight)}px`);
      dock.style.setProperty('--danmaku-keyboard-offset', `${Math.round(offset)}px`);
      const half = visibleHeight / 2;
      const upperInset = Math.min(half, Math.max(0, visibleHeight - MIN_MOBILE_LAYER_HEIGHT));
      layer.style.top = offset > 0 || upperInset < half ? `${Math.round(visibleTop + upperInset)}px` : '';
      syncDanmakuAnchor();
    });
  }

  function historyIsOpen() { return historyDrawer && !historyDrawer.inert; }

  // Keep the private projection out of the public renderer, quote cache and flight IDs.
  function parseWordReview(value) {
    const message = value?.message;
    const validDate = date => typeof date === 'string' && Number.isFinite(Date.parse(date));
    if (typeof value?.id !== 'string' || !THINKING_ID.test(value.id) || message?.id !== value.id ||
        typeof message.text !== 'string' || !message.text.trim() || message.text.length > 2 * MAX_CODE_POINTS ||
        !validDate(message.createdAt) || !validDate(value.receivedAt) ||
        !['pending', 'released', 'banned'].includes(value.status)) return null;
    const sanction = parseWordReviewSanction(value, validDate);
    // A malformed sanction skips this record only; the caller never drops the whole queue.
    if (sanction === null) return null;
    return {
      id: value.id, status: value.status, receivedAt: value.receivedAt, reason: value.reason === 'blocked_word' ? 'blocked_word' : '',
      matchedWordKey: typeof value.matchedWordKey === 'string' ? value.matchedWordKey.slice(0, 360) : undefined,
      decidedAt: validDate(value.decidedAt) ? value.decidedAt : undefined,
      sanction,
      message: { id: message.id, text: message.text, createdAt: message.createdAt,
        nickname: cleanNickname(message.nickname), groupTag: validGroupTag(message.groupTag) ? message.groupTag : undefined },
    };
  }

  // A permanent mute stores { duration: 'permanent', expiresAt: null }; a timed mute carries an
  // expiry. `null` means "this record must be skipped", `undefined` means "no sanction payload".
  function parseWordReviewSanction(value, validDate) {
    if (value.status !== 'banned' || value.sanction === undefined) return undefined;
    const raw = value.sanction;
    if (typeof raw?.muted !== 'boolean') return null;
    if (!raw.muted) return { muted: false };
    if (raw.duration === 'permanent' && raw.expiresAt === null) return { muted: true, duration: 'permanent', expiresAt: null };
    if (!validDate(raw.expiresAt)) return null;
    return { muted: true, ...(typeof raw.duration === 'string' && raw.duration ? { duration: raw.duration } : {}), expiresAt: raw.expiresAt };
  }

  // Mirrors parseMuteDuration in api/_danmaku-mutes.js: 8 presets, 1-4320 hours, 1-180 days.
  function validMuteDuration(value) {
    if (typeof value !== 'string') return false;
    if (WORD_REVIEW_DURATIONS.has(value)) return true;
    const match = /^([1-9]\d{0,3})([hd])$/.exec(value);
    if (!match || match[0] !== value) return false;
    const amount = Number(match[1]);
    return match[2] === 'h' ? amount <= 4320 : amount <= 180;
  }

  function canReviewWords() { return Boolean(wordReviewSurface && wordReviewIdentity); }

  function canFetchWordReviews() {
    return Boolean(wordReviewSurface && wordReviewIdentity && nextAvailability !== false &&
      !document.hidden && navigator.onLine !== false);
  }

  // The SSE merge and the live card stay bound to a proven stream; a fetch must not wait for it.
  function canReadWordReviews() {
    return canFetchWordReviews() && wordReviewReady && wordReviewConnected;
  }

  function wordReviewEndpoint(status) {
    return `${adminEndpoint('word-review')}?status=${status === 'all' ? 'all' : 'pending'}&limit=${WORD_REVIEW_PAGE_LIMIT}`;
  }

  function paintWordReviewBadge() {
    let pending = 0;
    for (const entry of wordReviewRecords.values()) if (entry.record.status === 'pending') pending++;
    const text = pending > 9 ? '9+' : String(pending);
    for (const node of [
      document.getElementById?.('danmakuHistoryToggleBadge') ?? null,
      document.getElementById?.('danmakuWordReviewBadge') ?? null,
    ]) {
      if (!node) continue;
      node.hidden = pending === 0;
      node.textContent = pending === 0 ? '' : text;
    }
    const tab = document.getElementById?.('danmakuHistoryTabReview') ?? null;
    if (tab) {
      if (pending) tab.setAttribute('aria-label', t('widgets.danmaku.wordReviewTabWithCount', '人工复核（{count} 条待复核）', { count: pending }));
      else tab.removeAttribute('aria-label');
    }
    historyButton?.setAttribute('aria-label', pending
      ? t('widgets.danmaku.historyWithCount', '历史弹幕（{count} 条待复核）', { count: pending })
      : t('widgets.danmaku.history', '历史弹幕'));
  }

  // The rendered queue follows the active filter, newest first. The badge deliberately does not:
  // it stays a global pending count so「全部」never zeroes it.
  function visibleWordReviews() {
    const entries = [...wordReviewRecords.values()];
    return (wordReviewFilter === 'pending' ? entries.filter(entry => entry.record.status === 'pending') : entries)
      .sort((a, b) => Date.parse(b.record.receivedAt) - Date.parse(a.record.receivedAt));
  }

  function paintWordReviewStatus() {
    const ui = wordReviewUi;
    if (!ui) return;
    const shown = visibleWordReviews();
    // "Loading…" is only worth showing while there is nothing rendered yet.
    const text = wordReviewBusy && !shown.length ? t('widgets.danmaku.wordReviewLoading', '加载中…')
      : wordReviewPhase === 'error' ? t('widgets.danmaku.wordReviewLoadFailed', '加载失败，点击重试')
        : shown.length ? ''
          : wordReviewFilter === 'all' ? t('widgets.danmaku.wordReviewEmptyAll', '暂无复核记录') : t('widgets.danmaku.wordReviewEmpty', '暂无待复核弹幕');
    ui.status.textContent = text;
    ui.status.toggleAttribute('data-error', wordReviewPhase === 'error');
    if (ui.refresh) {
      ui.refresh.disabled = wordReviewBusy;
      ui.refresh.toggleAttribute('data-loading', wordReviewBusy);
      ui.refresh.setAttribute('aria-busy', String(wordReviewBusy));
    }
  }

  function applyWordReviewPage(items, { authoritative = false } = {}) {
    const revision = ++wordReviewRevision;
    // A cross-origin site learns about new rows only from this page, so announce real arrivals.
    const arrival = authoritative && !wordReviewLiveId
      ? items.filter(item => item.status === 'pending' && !wordReviewRecords.has(item.id) &&
        Date.parse(item.receivedAt) >= Date.now() - WORD_REVIEW_LIVE_MS)
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))[0]
      : null;
    if (authoritative) {
      const ids = new Set(items.map(item => item.id));
      // A pending row the server no longer lists was decided elsewhere; an in-flight write stays.
      for (const [id, entry] of wordReviewRecords) {
        if (entry.record.status === 'pending' && !ids.has(id) && !entry.write) removeWordReview(id);
      }
    }
    for (const record of items) mergeWordReview(record, revision, true);
    paintWordReviewHistory();
    if (arrival) showLiveWordReview(arrival.id);
  }

  async function fetchWordReviews({ status = wordReviewFilter, force = false } = {}) {
    if (!canFetchWordReviews()) return;
    if (wordReviewFetch) {
      if (!force) return;
      wordReviewFetch.abort();
    }
    const generation = ++wordReviewGeneration;
    const controller = new AbortController();
    wordReviewFetch = controller;
    wordReviewBusy = true;
    paintWordReviewStatus();
    const requested = status === 'all' ? 'all' : 'pending';
    const timeout = setTimeout(() => controller.abort(), DRAWER_REQUEST_TIMEOUT);
    const transient = () => {
      // A timeout, a 5xx or a dropped network must never erase what the moderator already sees.
      if (generation !== wordReviewGeneration) return;
      wordReviewStale = true;
      wordReviewPhase = 'error';
      paintWordReviewStatus();
    };
    try {
      const response = await fetch(wordReviewEndpoint(requested), {
        credentials: 'include', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      if (generation !== wordReviewGeneration) return;
      if (response.status === 401 || response.status === 403) { updateWordReviewIdentity(undefined); return; }
      if (!response.ok) { transient(); return; }
      const payload = await response.json();
      if (generation !== wordReviewGeneration) return;
      const records = payload?.records;
      if (!Array.isArray(records) || records.length > WORD_REVIEW_PAGE_LIMIT) { transient(); return; }
      if (wordReviewFilter !== requested) return;
      const items = [];
      for (const value of records) {
        const record = parseWordReview(value);
        if (record) items.push(record);
        else globalThis.console?.warn?.('danmaku: skipped a malformed word-review record');
      }
      wordReviewStale = false;
      wordReviewPhase = 'ready';
      applyWordReviewPage(items, { authoritative: requested === 'pending' });
    } catch {
      transient();
    } finally {
      clearTimeout(timeout);
      if (generation === wordReviewGeneration) {
        wordReviewBusy = false;
        paintWordReviewStatus();
      }
      if (wordReviewFetch === controller) wordReviewFetch = undefined;
    }
  }

  function setWordReviewFilter(filter) {
    wordReviewFilter = filter === 'all' ? 'all' : 'pending';
    for (const button of [wordReviewUi?.pending, wordReviewUi?.all]) {
      if (button) button.setAttribute('aria-pressed', String(button.dataset.filter === wordReviewFilter));
    }
    void fetchWordReviews({ status: wordReviewFilter, force: true });
  }

  function ensureHistoryTabs() {
    if (historyTabUi) return historyTabUi;
    const list = document.getElementById?.('danmakuHistoryTabs') ?? null;
    const history = document.getElementById?.('danmakuHistoryTabHistory') ?? null;
    const review = document.getElementById?.('danmakuHistoryTabReview') ?? null;
    if (!list || !history || !review) return null;
    for (const [tab, node] of [['history', history], ['review', review]]) {
      node.addEventListener('click', () => selectHistoryTab(tab));
      node.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const next = tab === 'history' ? 'review' : 'history';
        if (next === 'review' && !canReviewWords()) return;
        selectHistoryTab(next, true);
      });
    }
    return (historyTabUi = { list, history, review, title: document.getElementById?.('danmakuHistoryTitle') ?? null });
  }

  function paintHistoryTab() {
    const review = historyTab === 'review';
    historyDrawer?.setAttribute('data-tab', review ? 'review' : 'history');
    if (review && historyList) historyList.hidden = true;
    const tabs = ensureHistoryTabs();
    if (tabs) {
      // Visitors never see tab chrome: the heading alone stays exactly as before.
      const allowed = canReviewWords();
      tabs.list.hidden = !allowed;
      tabs.review.hidden = !allowed;
      tabs.history.setAttribute('aria-selected', String(!review));
      tabs.review.setAttribute('aria-selected', String(review));
      tabs.history.tabIndex = review ? -1 : 0;
      tabs.review.tabIndex = review ? 0 : -1;
      if (tabs.title) tabs.title.hidden = allowed;
    }
    if (wordReviewUi) wordReviewUi.history.hidden = !(review && historyIsOpen());
    if (historyIsOpen()) paintHistoryStatus();
  }

  function selectHistoryTab(tab, focus = false) {
    const next = tab === 'review' && canReviewWords() ? 'review' : 'history';
    if (next === 'review') ensureWordReviewUi();
    historyTab = next;
    paintHistoryTab();
    paintWordReviewHistory();
    if (next === 'review') {
      // Reopening the queue always reconciles with the console, reusing a pull already in flight.
      if (canFetchWordReviews() && (wordReviewStale || !wordReviewRecords.size)) void fetchWordReviews({ force: wordReviewStale });
    } else if (historyIsOpen()) loadDrawerHistory();
    if (focus) {
      const target = document.getElementById?.(next === 'review' ? 'danmakuHistoryTabReview' : 'danmakuHistoryTabHistory') ?? null;
      target?.focus?.({ preventScroll: true });
    }
  }

  function openWordReviewQueue() {
    if (composer.inert) openComposer();
    if (!historyIsOpen()) openHistoryDrawer();
    selectHistoryTab('review', true);
  }

  function updateWordReviewIdentity(next) {
    if (wordReviewIdentity === next) {
      if (next && wordReviewStale) void fetchWordReviews({ force: true });
      return;
    }
    const reRole = Boolean(wordReviewIdentity && next);
    wordReviewIdentity = next;
    if (!next) {
      clearInterval(wordReviewRoleTimer);
      wordReviewRoleTimer = undefined;
      // Losing the role must never leave the drawer stranded on a now-empty review tab.
      if (historyTab === 'review') historyTab = 'history';
      paintHistoryTab();
    }
    clearWordReviews();
    if (reRole) {
      // EventSource requests keep the cookie they originally connected with.
      closeStream();
      connectStream();
    } else if (next) {
      if (historyIsOpen()) cancelDrawerHistory(); // A pre-auth request cannot populate the private section.
      paintHistoryTab();
      startWordReviewFeed();
      void fetchWordReviews({ force: true });
    }
  }

  function suspendWordReviewFeed() {
    wordReviewConnected = false;
    wordReviewReady = false;
    clearInterval(wordReviewRoleTimer);
    wordReviewRoleTimer = undefined;
    clearInterval(wordReviewPollTimer);
    wordReviewPollTimer = undefined;
    // A dropped stream is transient: keep the rendered queue and pull a fresh page on reconnect.
    wordReviewStale = true;
    paintWordReviewStatus();
  }

  function clearWordReviews() {
    wordReviewEpoch++;
    wordReviewGeneration++;
    wordReviewFetch?.abort();
    wordReviewFetch = undefined;
    wordReviewStale = false;
    wordReviewPhase = 'idle';
    wordReviewBusy = false;
    const selection = window.getSelection?.();
    if ([selection?.anchorNode, selection?.focusNode].some(node => node &&
        (wordReviewUi?.live.contains(node) || wordReviewUi?.history.contains(node)))) selection.removeAllRanges();
    for (const { write } of wordReviewRecords.values()) write?.abort();
    wordReviewRecords.clear();
    hideLiveWordReview(true);
    if (wordReviewUi && historyIsOpen() && wordReviewUi.history.contains(document.activeElement)) historyClose.focus({ preventScroll: true });
    paintWordReviewHistory();
  }

  function startWordReviewFeed() {
    if (!wordReviewSurface || !wordReviewIdentity) return;
    wordReviewRoleTimer ??= setInterval(() => void refreshAdmin(true), WORD_REVIEW_ROLE_CHECK_MS);
    // A same-origin console preview also receives SSE word-review events; the public site polls.
    if (!adminOrigin || adminOrigin === location.origin || wordReviewPollTimer) return;
    wordReviewPollTimer = setInterval(() => {
      if (canFetchWordReviews()) void fetchWordReviews();
    }, WORD_REVIEW_POLL_MS);
  }


  function wordReviewElement(tag, className, text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function wordReviewLink(part, label) {
    // Harness uses separate credentials and does not serve the full admin console.
    const origin = pageSessionLogin === '/harness/login' ? 'https://console.vi.ramirinko.top'
      : adminOrigin && adminOrigin !== location.origin ? adminOrigin : location.origin;
    const url = new URL('/admin/', origin);
    url.searchParams.set('lang', locale);
    url.hash = '/danmaku/' + part;
    const link = wordReviewElement('a', 'danmaku-word-review-link', label);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function wordReviewIcon(name) {
    const icon = document.createElementNS(SVG_NS, 'svg');
    const use = document.createElementNS(SVG_NS, 'use');
    icon.classList.add('ui-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('focusable', 'false');
    use.setAttribute('href', `/assets/ui/fluent.svg#${name}`);
    icon.append(use);
    return icon;
  }

  function ensureWordReviewUi() {
    if (wordReviewUi) return wordReviewUi;
    const history = wordReviewElement('section', 'danmaku-word-review-history');
    history.id = 'danmakuWordReviewHistory';
    history.setAttribute('role', 'tabpanel');
    history.setAttribute('aria-labelledby', 'danmakuHistoryTabReview');
    // One 32px row: pending/all filters, a refresh affordance and the full console page.
    const toolbar = wordReviewElement('div', 'danmaku-word-review-toolbar');
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', t('widgets.danmaku.wordReviewTab', '人工复核'));
    const pending = wordReviewElement('button', 'danmaku-word-review-filter', t('widgets.danmaku.wordReviewFilterPending', '待复核'));
    const all = wordReviewElement('button', 'danmaku-word-review-filter', t('widgets.danmaku.wordReviewFilterAll', '全部'));
    for (const [button, filter] of [[pending, 'pending'], [all, 'all']]) {
      button.type = 'button';
      button.dataset.filter = filter;
      button.setAttribute('aria-pressed', String(filter === wordReviewFilter));
    }
    const refresh = wordReviewElement('button', 'danmaku-word-review-refresh');
    refresh.type = 'button';
    refresh.setAttribute('aria-label', t('widgets.danmaku.wordReviewRefresh', '刷新'));
    refresh.append(wordReviewIcon('arrow-clockwise'));
    refresh.append(wordReviewElement('span', '', t('widgets.danmaku.wordReviewRefresh', '刷新')));
    const consoleLink = wordReviewLink('review', t('widgets.danmaku.wordReviewConsoleAll', '控制台全部 ↗'));
    toolbar.append(pending, all, refresh, consoleLink);
    const status = wordReviewElement('p', 'danmaku-word-review-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const list = wordReviewElement('ul', 'danmaku-word-review-list');
    list.setAttribute('role', 'list');
    list.tabIndex = 0;
    history.append(toolbar, status, list);
    history.hidden = true;
    historyList.before(history);
    pending.addEventListener('click', () => setWordReviewFilter('pending'));
    all.addEventListener('click', () => setWordReviewFilter('all'));
    refresh.addEventListener('click', () => void fetchWordReviews({ force: true }));
    // The status line doubles as the retry affordance after a transient failure.
    status.addEventListener('click', () => {
      if (wordReviewPhase === 'error') void fetchWordReviews({ force: true });
    });
    const live = wordReviewElement('section', 'danmaku-word-review-live');
    live.setAttribute('aria-label', t('widgets.danmaku.wordReviewTab', '人工复核'));
    live.setAttribute('data-lenis-prevent', '');
    live.hidden = true;
    live.inert = true;
    widget.append(live);
    return (wordReviewUi = { history, list, live, toolbar, pending, all, refresh, status, consoleLink });
  }

  function createWordReviewCard(record, live = false) {
    const row = wordReviewElement(live ? 'article' : 'li', 'danmaku-word-review-card');
    row.tabIndex = -1;
    const meta = wordReviewElement('header', 'danmaku-word-review-meta');
    const badge = wordReviewElement('span', 'danmaku-word-review-badge');
    const author = wordReviewElement('bdi', '', record.message.nickname || t('widgets.danmaku.guest', '访客'));
    const time = wordReviewElement('time', '', DRAWER_DATE.format(new Date(record.message.createdAt)));
    time.dateTime = record.message.createdAt;
    meta.append(badge, author);
    appendGroupTag(meta, record.message);
    meta.append(time);
    if (live) {
      const dismiss = wordReviewElement('button', 'danmaku-close danmaku-word-review-dismiss');
      dismiss.type = 'button';
      dismiss.setAttribute('aria-label', t('widgets.danmaku.wordReviewDismiss', '收起复核卡片'));
      dismiss.append(wordReviewIcon('dismiss'));
      dismiss.addEventListener('click', () => hideLiveWordReview());
      meta.append(dismiss);
    }
    const body = wordReviewElement('p', 'danmaku-word-review-text', record.message.text);
    body.dir = 'auto';
    const detail = wordReviewElement('p', 'danmaku-word-review-detail');
    const feedback = wordReviewElement('p', 'danmaku-word-review-feedback');
    feedback.setAttribute('role', 'status');
    const actions = wordReviewElement('div', 'danmaku-word-review-actions');
    const release = wordReviewElement('button', '', t('widgets.danmaku.wordReviewRelease', '放行'));
    const ban = wordReviewElement('button', '', t('widgets.danmaku.wordReviewBanAndMute', '封禁并禁言…'));
    release.type = ban.type = 'button';
    release.addEventListener('click', () => void decideWordReview(record.id, 'release'));
    ban.addEventListener('click', () => openWordReviewBan(record.id));
    if (live) {
      const queue = wordReviewElement('button', 'danmaku-word-review-link', t('widgets.danmaku.wordReviewQueue', '查看队列'));
      queue.type = 'button';
      queue.addEventListener('click', () => { hideLiveWordReview(); openWordReviewQueue(); });
      actions.append(release, queue, ban);
    } else {
      actions.append(release, wordReviewLink('words', t('widgets.danmaku.wordReviewSettings', '屏蔽词设置')), ban);
    }
    row.append(meta, body, detail, actions, feedback);
    return { row, badge, actions, detail, feedback, release, ban };
  }

  function paintWordReviewCard(card, entry) {
    if (!card) return;
    const { record, write, locked, feedback } = entry;
    const pending = record.status === 'pending';
    const disabled = Boolean(write || locked);
    const focus = document.activeElement;
    if ((!pending && card.actions.contains(focus)) || (disabled && (focus === card.release || focus === card.ban))) {
      card.row.focus({ preventScroll: true });
    }
    card.row.dataset.reviewState = record.status;
    card.badge.textContent = pending ? t('widgets.danmaku.wordReviewPending', '屏蔽词待复核') : record.status === 'released'
      ? t('widgets.danmaku.wordReviewReleased', '已放行') : t('widgets.danmaku.wordReviewBanned', '已封禁');
    const expiresAt = record.sanction?.expiresAt;
    const details = [record.matchedWordKey
      ? t('widgets.danmaku.wordReviewMatched', '命中规则：{word}', { word: record.matchedWordKey })
      : record.reason === 'blocked_word' && !pending ? t('widgets.danmaku.wordReviewReason', '命中屏蔽词') : ''];
    // A permanent mute has no expiry at all, so it must not wait for a parsable date.
    const permanent = record.sanction?.muted === true && (expiresAt === null || record.sanction.duration === 'permanent');
    if (permanent) details.push(t('widgets.danmaku.wordReviewMutedPermanent', '已永久禁言'));
    else if (record.sanction?.muted === true && expiresAt) details.push(t('widgets.danmaku.wordReviewMutedUntil', '禁言至 {time}（北京时间）', { time: expiryFormat.format(new Date(expiresAt)) }));
    else if (record.sanction?.muted === false) details.push(t('widgets.danmaku.wordReviewNoMute', '未新增禁言。'));
    card.detail.textContent = details.filter(Boolean).join(' · ');
    card.actions.hidden = !pending;
    card.release.disabled = card.ban.disabled = disabled;
    card.feedback.textContent = pending ? feedback || '' : '';
  }

  function mergeWordReview(record, revision, snapshot = false) {
    let entry = wordReviewRecords.get(record.id);
    if (!entry) {
      entry = { record, revision };
      wordReviewRecords.set(record.id, entry);
    } else {
      // A stale pending snapshot must never re-enable an already-decided record.
      if (entry.record.status !== 'pending' && entry.record.status !== record.status) return;
      entry.record = { ...record, decidedAt: record.decidedAt ?? entry.record.decidedAt,
        sanction: record.sanction ?? entry.record.sanction };
      entry.revision = revision;
      if (snapshot && !entry.write) { entry.locked = false; entry.feedback = ''; }
      paintWordReviewCard(entry.card, entry);
      if (wordReviewLiveId === record.id) {
        paintWordReviewCard(wordReviewUi.liveCard, entry);
        if (record.status !== 'pending') armLiveWordReview(4500);
      }
    }
    paintWordReviewBadge();
    paintWordReviewStatus();
  }

  function removeWordReview(id) {
    const entry = wordReviewRecords.get(id);
    if (!entry) return;
    if (historyIsOpen() && entry.card?.row.contains(document.activeElement)) historyClose.focus({ preventScroll: true });
    entry.write?.abort();
    entry.card?.row.remove();
    wordReviewRecords.delete(id);
    if (wordReviewLiveId === id) hideLiveWordReview();
    paintWordReviewBadge();
    paintWordReviewStatus();
  }

  function paintWordReviewHistory() {
    // Bound the cache itself, not just the visible slice: decided rows stay for the「全部」view.
    const cache = [...wordReviewRecords.values()].sort((a, b) => Date.parse(b.record.receivedAt) - Date.parse(a.record.receivedAt));
    for (const entry of cache.slice(WORD_REVIEW_LIMIT)) removeWordReview(entry.record.id);
    const shown = visibleWordReviews().slice(0, WORD_REVIEW_LIMIT);
    // The queue only owns the panel height while its own tab is the active one.
    const visible = historyIsOpen() && historyTab === 'review';
    if (visible) {
      // An empty queue keeps its panel (and its toolbar) so the empty state stays readable.
      const { history, list } = ensureWordReviewUi();
      history.hidden = false;
      shown.forEach((entry, index) => {
        if (!entry.card) {
          entry.card = createWordReviewCard(entry.record);
          paintWordReviewCard(entry.card, entry);
        }
        const before = list.children[index] ?? null;
        if (entry.card.row !== before) list.insertBefore(entry.card.row, before);
      });
      const keep = new Set(shown.map(entry => entry.card.row));
      for (const row of [...list.children]) if (!keep.has(row)) row.remove();
    } else if (wordReviewUi) {
      // Cards are detached, not discarded: the cache re-inserts the same rows when the tab returns.
      wordReviewUi.history.hidden = true;
      wordReviewUi.list.replaceChildren();
    }
    paintWordReviewBadge();
    paintWordReviewStatus();
    if (historyIsOpen()) paintHistoryStatus();
  }

  function armLiveWordReview(ms) {
    clearTimeout(wordReviewLiveTimer);
    wordReviewLiveTimer = setTimeout(() => {
      if (wordReviewUi.live.matches(':hover, :focus-within') || wordReviewRecords.get(wordReviewLiveId)?.write) armLiveWordReview(2000);
      else hideLiveWordReview();
    }, ms);
  }

  function hideLiveWordReview(immediate = false) {
    clearTimeout(wordReviewLiveTimer);
    wordReviewLiveId = undefined;
    if (!wordReviewUi) return;
    const { live } = wordReviewUi;
    if (live.contains(document.activeElement) && !document.hidden) (historyIsOpen() ? historyClose : toggle).focus({ preventScroll: true });
    live.inert = true;
    delete live.dataset.visible;
    const remove = () => {
      live.hidden = true;
      live.replaceChildren();
      wordReviewUi.liveCard = undefined;
    };
    if (!immediate && !live.hidden && !reducedMotion.matches) wordReviewLiveTimer = setTimeout(remove, 180);
    else remove();
  }

  function showLiveWordReview(id) {
    const entry = wordReviewRecords.get(id);
    // The compact card only appears for a newly arrived pending row while the queue is not on screen.
    // A cross-origin site learns about arrivals from the poll, so the SSE stream must not gate this.
    if (!canFetchWordReviews() || !entry || entry.record.status !== 'pending' || id === wordReviewLiveId || !canReceive() ||
        (historyIsOpen() && historyTab === 'review') || !options.inert || !moderation.inert) return;
    const ui = ensureWordReviewUi();
    if (wordReviewLiveId && (ui.live.matches(':hover, :focus-within') || wordReviewRecords.get(wordReviewLiveId)?.write)) return;
    ui.liveCard = createWordReviewCard(entry.record, true);
    paintWordReviewCard(ui.liveCard, entry);
    ui.live.replaceChildren(ui.liveCard.row);
    wordReviewLiveId = id;
    ui.live.hidden = false;
    ui.live.inert = false;
    ui.live.dataset.visible = 'true';
    armLiveWordReview(WORD_REVIEW_LIVE_MS);
  }

  // The ban path reuses the shared duration dialog instead of a hard-coded confirmation.
  function openWordReviewBan(id) {
    const entry = wordReviewRecords.get(id);
    if (!entry || entry.record.status !== 'pending' || entry.locked) return;
    openModeration({ mode: 'word-review', record: entry.record }, historyIsOpen());
  }

  async function decideWordReview(id, action, duration) {
    const entry = wordReviewRecords.get(id);
    if (!canFetchWordReviews() || entry?.record.status !== 'pending' || entry.write || entry.locked) return;
    // The duration always comes from the shared dialog; nothing is hard-coded to 30 minutes.
    if (action === 'ban' && !validMuteDuration(duration)) return;
    const controller = new AbortController();
    const epoch = wordReviewEpoch;
    const timeout = setTimeout(() => controller.abort(), 9000);
    const stillCurrent = () => epoch === wordReviewEpoch && canFetchWordReviews() && wordReviewRecords.get(id) === entry;
    // Cross-origin decisions need the console cookie, exactly like the nonce request below.
    const request = { credentials: 'include', redirect: 'error', cache: 'no-store', signal: controller.signal,
      headers: { Accept: 'application/json' } };
    const paint = () => {
      paintWordReviewCard(entry.card, entry);
      if (wordReviewLiveId === id) paintWordReviewCard(wordReviewUi.liveCard, entry);
    };
    const saving = t('widgets.danmaku.wordReviewSaving', '正在提交复核结果…');
    let submitted = false;
    entry.write = controller;
    entry.feedback = saving;
    paint();
    try {
      const ticket = await fetch(adminEndpoint('nonce?action=review'), request);
      if (!stillCurrent()) return;
      if (ticket.status === 401 || ticket.status === 403) { updateWordReviewIdentity(undefined); return; }
      const { nonce } = (ticket.ok ? await ticket.json() : null) ?? {};
      if (!stillCurrent() || entry.record.status !== 'pending') return;
      if (controller.signal.aborted || typeof nonce !== 'string' || !/^[a-f0-9]{48}$/.test(nonce)) throw new Error('Invalid review nonce');
      submitted = true;
      const response = await fetch(adminEndpoint('word-review'), { ...request, method: 'POST',
        headers: { ...request.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nonce, messageId: id, action, ...(action === 'ban' && { duration }) }),
      });
      if (!stillCurrent()) return;
      if (response.status === 401 || response.status === 403) { updateWordReviewIdentity(undefined); return; }
      const result = await response.json();
      if (!stillCurrent()) return;
      const status = action === 'release' ? 'released' : 'banned';
      const permanent = action === 'ban' && result?.muted === true && (result.expiresAt === null || result.sanction?.duration === 'permanent');
      if (controller.signal.aborted || !response.ok || result?.id !== id || result.status !== status || result.action !== action ||
          (action === 'ban' && (typeof result.muted !== 'boolean' ||
            (result.muted && !permanent && !Number.isFinite(Date.parse(result.expiresAt)))))) {
        if (response.status === 409 && result?.code === 'stale_request') submitted = false;
        throw new Error('Unconfirmed review decision');
      }
      // Apply the confirmed decision optimistically, then reconcile with a background pull.
      mergeWordReview({ ...entry.record, status, ...(action === 'ban' && {
        sanction: { muted: result.muted, ...(result.muted && permanent ? { duration: 'permanent', expiresAt: null }
          : { expiresAt: result.muted ? result.expiresAt : undefined }) },
      }) }, ++wordReviewRevision);
      void fetchWordReviews({ force: true });
    } catch {
      if (stillCurrent() && entry.record.status === 'pending') {
        entry.locked = submitted;
        entry.revision = ++wordReviewRevision;
        entry.feedback = submitted
          ? t('widgets.danmaku.wordReviewUnconfirmed', '未能确认结果。请重新打开历史弹幕核对后再操作。')
          : t('widgets.danmaku.wordReviewFailed', '未能提交复核，请重试。');
      }
    } finally {
      clearTimeout(timeout);
      if (stillCurrent()) {
        entry.write = undefined;
        if (entry.feedback === saving) entry.feedback = '';
        paint();
      }
    }
  }

  function paintDrawerLikes({ item, likes }) {
    if (!likes) return;
    const count = Math.max(item.likes, reactionCounts.get(item.id) || 0);
    likes.querySelector('[data-history-like-count]').textContent = count > 99 ? '99+' : String(count);
    likes.setAttribute('aria-pressed', String(reacted.has(item.id)));
  }

  function createDrawerEntry(item) {
    quoteUi?.remember(item);
    const row = document.createElement('li');
    row.className = 'danmaku-history-item';
    row.toggleAttribute('data-admin', item.admin);
    row.toggleAttribute('data-moderation', item.moderation);
    if (item.color) row.dataset.color = item.color;
    if (quote?.canQuote(item)) {
      row.tabIndex = 0;
      row.setAttribute('aria-keyshortcuts', 'ContextMenu Shift+F10');
    }
    const meta = document.createElement('div');
    meta.className = 'danmaku-message-head danmaku-history-meta';
    if (item.moderation) {
      const author = document.createElement('span');
      author.className = 'danmaku-history-author';
      author.textContent = t('widgets.danmaku.moderationRecord', '管理记录');
      meta.append(author);
    } else {
      appendIdentity(meta, item);
      appendGroupTag(meta, item);
    }
    const date = new Date(item.createdAt);
    if (Number.isFinite(date.getTime())) {
      const time = document.createElement('time');
      time.dateTime = date.toISOString();
      time.textContent = DRAWER_DATE.format(date);
      meta.append(time);
    }
    const text = document.createElement('p');
    text.className = 'danmaku-history-text';
    appendMessageText(text, item);
    const communityVote = item.moderation || item.ai ? null : createCommunityVoteNode('danmaku-history-community-vote');
    if (communityVote) paintCommunityVoteNode(communityVote, item);
    let likes;
    if (!item.moderation) {
      likes = document.createElement('button');
      likes.type = 'button';
      likes.className = 'danmaku-history-likes';
      const label = document.createElement('span');
      label.className = 'sr-only';
      label.textContent = t('widgets.danmaku.likes', '赞 ');
      const count = document.createElement('span');
      count.dataset.historyLikeCount = '';
      likes.append(makeHeart(), label, count);
      meta.append(likes);
    }
    row.append(meta, text);
    if (item.replyToId) quoteUi?.renderRelation(row, item, text);
    if (communityVote) row.append(communityVote);
    const entry = { item, row, meta, likes, communityVote };
    if (pendingThinking.has(item.id)) paintThinkingBadge(meta, describeThinking(pendingThinking.get(item.id)));
    paintAnswerLinks(row, item, true);
    row.dataset.messageId = item.id;
    paintDrawerLikes(entry);
    return entry;
  }

  function mergeDrawerMessages(items, replaceThrough = -1) {
    if (!items.length && replaceThrough < 0) return;
    const received = new Map(items.filter(item => !withdrawnIds.has(item.id)).map(item => [item.id, item]));
    received.forEach(item => {
      quoteUi?.remember(item);
      if (item.ai) finishThinking(item.replyToId);
    });
    const merged = new Map();
    for (const [id, { item, revision }] of historyRows) {
      if (revision > replaceThrough) merged.set(id, item);
    }
    for (const [id, item] of received) merged.set(id, item);
    const revision = ++historyRevision;
    const ordered = [...merged.values()]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, DRAWER_LIMIT);
    const kept = new Set(ordered.map(item => item.id));
    const scrollTop = historyList.scrollTop;
    const listTop = scrollTop > 0 ? historyList.getBoundingClientRect().top : 0;
    const anchor = scrollTop > 0 && [...historyList.children].find(row => row.getBoundingClientRect().bottom > listTop);
    const anchorTop = anchor && anchor.offsetTop;
    for (const [id, { row }] of historyRows) {
      if (kept.has(id)) continue;
      historyRows.delete(id);
      row.remove();
    }
    ordered.forEach((item, index) => {
      let entry = historyRows.get(item.id);
      if (!entry) {
        entry = createDrawerEntry(item);
        historyRows.set(item.id, entry);
      } else if (item.likes > entry.item.likes) {
        entry.item.likes = item.likes;
        paintDrawerLikes(entry);
      }
      if (received.has(item.id)) entry.revision = revision;
      const before = historyList.children[index] ?? null;
      if (entry.row !== before) historyList.insertBefore(entry.row, before);
    });
    if (anchor?.isConnected) historyList.scrollTop = scrollTop + anchor.offsetTop - anchorTop;
  }

  function paintHistoryStatus(phase = historyPhase) {
    historyPhase = phase;
    // The review tab owns the whole panel; the public status line belongs to the history tab.
    const reviewTab = historyTab === 'review';
    historyList.hidden = reviewTab || phase === 'paused';
    historyStatus.hidden = reviewTab;
    // Only the public history list decides the empty state; private review rows must not mask it.
    const hasRows = historyRows.size > 0;
    const status = {
      loading: hasRows ? t('widgets.danmaku.historyUpdating', '正在更新历史弹幕…') : t('widgets.danmaku.historyLoading', '正在读取历史弹幕…'),
      retrying: t('widgets.danmaku.historyRetrying', '暂时无法读取完整历史，正在重试…'),
      unavailable: t('widgets.danmaku.historyUnavailable', '暂时无法读取完整历史。重新打开可重试。'),
      paused: t('widgets.danmaku.historyPaused', '弹幕已暂停。'),
      ready: hasRows ? '' : t('widgets.danmaku.historyEmpty', '还没有历史弹幕。'),
    }[phase];
    if (historyStatusMessage === status) return;
    historyStatusMessage = status;
    historyNotice?.cancel();
    historyNotice = undefined;
    if (reducedMotion.matches || !historyIsOpen()) {
      historyStatus.textContent = status;
      return;
    }
    if (status) historyStatus.textContent = status;
    const animation = historyStatus.animate([{ opacity: status ? 0 : 1 }, { opacity: status ? 1 : 0 }], {
      duration: status ? 160 : 120, easing: 'cubic-bezier(.2,.65,.25,1)',
    });
    historyNotice = animation;
    if (!status) animation.onfinish = () => {
      if (historyNotice !== animation) return;
      historyStatus.textContent = '';
      historyNotice = undefined;
    };
  }

  function addDrawerMessage(item) {
    if (item.scheduled || nextAvailability === false) return;
    quoteUi?.remember(item);
    if (item.moderation) {
      if (historyLoad) historyLoad.refreshAfter = true;
      else loadDrawerHistory();
      return;
    }
    mergeDrawerMessages([item]);
    if (historyIsOpen()) paintHistoryStatus();
  }

  function cancelDrawerHistory() {
    const load = historyLoad;
    historyLoad = undefined;
    if (!load) return;
    clearTimeout(load.timer);
    load.controller.abort();
  }

  function restartDrawerHistory() {
    cancelDrawerHistory();
    loadDrawerHistory();
  }

  function loadDrawerHistory() {
    if (!historyIsOpen() || document.hidden || historyLoad) return;
    if (!isMirror && nextAvailability === false) {
      paintHistoryStatus('paused');
      return;
    }
    if (navigator.onLine === false) {
      paintHistoryStatus('unavailable');
      return;
    }
    const load = { controller: new AbortController(), attempt: 0, sawEmpty: false };
    historyLoad = load;
    paintHistoryStatus('loading');
    void requestDrawerHistory(load);
  }

  async function readPublicHistory(endpoint, limit, signal, timeoutMs = DRAWER_REQUEST_TIMEOUT) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, timeoutMs);
    try {
      const response = await fetch(endpoint, {
        credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      if (controller.signal.aborted) return { retryable: true };
      if (response.status !== 200) {
        // The private queue is fetched from the console endpoint; this snapshot stays public-only.
        return { retryable: response.status >= 500 || response.status === 408 };
      }
      const payload = await response.json();
      if (controller.signal.aborted || !Array.isArray(payload?.messages) || payload.messages.length > limit ||
          (payload.partial !== undefined && typeof payload.partial !== 'boolean')) return { retryable: true };
      const parsed = payload.messages.filter(item => !item?.reviewState && !item?.reviewReason).map(parseItem)
        .filter(item => item && Number.isFinite(Date.parse(item.createdAt)));
      const items = parsed.filter(item => !item.scheduled);
      items.forEach(item => quoteUi?.remember(item));
      // Filtering a valid legacy scheduled row does not make the snapshot partial.
      const partial = payload.partial === true || parsed.length !== payload.messages.length;
      return { items, partial, explicitlyComplete: payload.partial === false && !partial, retryable: true };
    } catch {
      return { retryable: true };
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  }

  async function loadRecentForDrawer(load) {
    const result = await readPublicHistory('/GTA6PC-PortTracker/api/danmaku/recent', MAX_HISTORY_QUEUE, load.controller.signal, DRAWER_RECENT_TIMEOUT);
    if (historyLoad !== load || !result.items) return;
    const now = Date.now();
    mergeDrawerMessages(result.items.filter(item => {
      const time = Date.parse(item.createdAt);
      // Replay carries live moderation text. Only the archive supplies public moderation records.
      return !item.moderation && time >= now - HISTORY_WINDOW_MS && time <= now + 30_000;
    }));
    return result;
  }

  function canConfirmLegacyEmptyHistory() {
    return !historyStreamInterrupted && (!stream || stream.readyState === EventSource.OPEN) &&
      (!isMirror || (nextAvailability === true && !mirrorPrimaryUnavailable));
  }

  async function requestDrawerHistory(load) {
    if (historyLoad !== load) return;
    load.refreshAfter = false;
    const revision = historyRevision;
    const result = await readPublicHistory('/GTA6PC-PortTracker/api/danmaku/history', DRAWER_LIMIT, load.controller.signal);
    if (historyLoad !== load) return;

    const items = result.items?.filter(item => !withdrawnIds.has(item.id));
    const legacyMirrorOutage = isMirror && mirrorPrimaryUnavailable && !result.explicitlyComplete;
    const complete = !result.partial && !legacyMirrorOutage && nextAvailability !== false;
    if (items?.length) {
      // Keep messages delivered by live events or recent fallback during this request.
      mergeDrawerMessages(items, complete ? revision : -1);
      if (complete && !load.refreshAfter) {
        cancelDrawerHistory();
        paintHistoryStatus('ready');
        return;
      }
    }

    // Older servers also return unmarked empty arrays as placeholders during outages.
    const empty = complete && result.items?.length === 0;
    if (empty && result.explicitlyComplete && !load.refreshAfter) {
      mergeDrawerMessages([], revision);
      cancelDrawerHistory();
      paintHistoryStatus('ready');
      return;
    }
    const legacyEmpty = empty && canConfirmLegacyEmptyHistory() && !historyRows.size;
    if (legacyEmpty && load.sawEmpty) {
      const recent = await load.recent;
      if (historyLoad !== load) return;
      if (!historyRows.size && !load.refreshAfter && canConfirmLegacyEmptyHistory() && (!isMirror || recent?.explicitlyComplete)) {
        cancelDrawerHistory();
        paintHistoryStatus('ready');
        return;
      }
    }
    load.sawEmpty = legacyEmpty;
    const delays = isMirror ? MIRROR_DRAWER_RETRY_DELAYS : DRAWER_RETRY_DELAYS;
    const delay = delays[load.attempt++];
    if (!result.retryable || delay === undefined) {
      await load.recent;
      if (historyLoad !== load) return;
      cancelDrawerHistory();
      paintHistoryStatus('unavailable');
      return;
    }
    paintHistoryStatus('retrying');
    if (!load.recent && !historyRows.size) load.recent = loadRecentForDrawer(load);
    load.timer = setTimeout(() => void requestDrawerHistory(load), delay);
  }

  function openHistoryDrawer() {
    if (composer.inert || historyIsOpen()) return;
    clearTimeout(historyCloseTimer);
    closeOptions(false);
    hideLiveWordReview(true);
    historyDrawer.hidden = false;
    historyDrawer.getBoundingClientRect();
    historyDrawer.inert = false;
    historyDrawer.dataset.open = 'true';
    historyButton.setAttribute('aria-expanded', 'true');
    historyClose.focus({ preventScroll: true });
    paintHistoryTab();
    paintWordReviewHistory();
    loadDrawerHistory();
    // Expanding the drawer is an explicit refresh point for the queue.
    if (canFetchWordReviews()) void fetchWordReviews({ force: wordReviewStale });
  }

  function closeHistoryDrawer(restoreFocus = true) {
    if (!historyIsOpen()) return;
    if (restoreFocus && historyDrawer.contains(document.activeElement)) historyButton.focus({ preventScroll: true });
    historyDrawer.inert = true;
    historyDrawer.dataset.open = 'false';
    historyButton.setAttribute('aria-expanded', 'false');
    cancelDrawerHistory();
    // Every fresh open starts on「历史弹幕」, exactly like a visitor sees it.
    historyTab = 'history';
    if (wordReviewUi) wordReviewUi.history.hidden = true;
    clearTimeout(historyCloseTimer);
    historyCloseTimer = setTimeout(() => { historyDrawer.hidden = true; }, reducedMotion.matches ? 0 : 220);
  }

  function openComposer() {
    clearTimeout(closeTimer);
    if (trafficBoard?.open) trafficBoard.open = false;
    hoveredChip = undefined;
    requestMotion();
    updateSend();
    composer.hidden = false;
    composer.inert = false;
    if (displayButton) displayButton.inert = false;
    if (historyButton) historyButton.inert = false;
    // Establish the collapsed layout before revealing the contents of the pill.
    composer.getBoundingClientRect();
    composer.dataset.open = 'true';
    widget.dataset.open = 'true';
    toggleText.textContent = t('widgets.danmaku.style', '样式');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', t('widgets.danmaku.settingsOpen', '打开弹幕设置'));
    syncComposerViewport();
    syncPresence();
    syncBotReplyCountdown();
    void refreshAdmin();
    void refreshMute();
    if (manualDisplay) connectStream();
  }

  function signedIn() { return !mirrorPrimaryUnavailable && Boolean(member || moderator); }
  function staffRole() { return member?.staff || (gold ? 'admin' : ''); }
  function canSelectColor(color, role, sponsor, starScout = false) {
    if (color === LIMITED_STYLE_ID) return ownedLimitedStyles.has(LIMITED_STYLE_ID);
    if (color === 'star-scout') return role === 'owner' || starScout === true;
    return MEMBER_COLORS.has(color) || (role === 'owner' && STAFF_COLORS.get(role)?.includes(color))
      || color === STAFF_COLORS.get(role)?.[0] || (sponsor && SPONSOR_COLORS.has(color));
  }

  function clearUnauthorizedStarScoutPreference(role, sponsor, starScout) {
    if (role === 'owner' || starScout) return;
    let changed = false;
    if (role && appearance.staffColors[role] === 'star-scout') {
      appearance.staffColors[role] = STAFF_COLORS.get(role)?.[0] || 'default';
      changed = true;
    } else if (!role && sponsor && appearance.sponsorColor === 'star-scout') {
      appearance.sponsorColor = 'gold';
      changed = true;
    } else if (!role && !sponsor && appearance.color === 'star-scout') {
      appearance.color = 'default';
      changed = true;
    }
    if (changed) storageWrite(JSON.stringify(appearance), APPEARANCE_KEY);
  }

  function preferredColor() {
    if (serverDanmakuStyle) return serverDanmakuStyle.id;
    if (serverStyleSupported) return STAFF_COLORS.get(staffRole())?.[0] || 'default';
    const role = staffRole();
    const sponsor = member?.sponsor === true;
    const starScout = role === 'owner' || member?.rankTags?.includes('star-scout');
    clearUnauthorizedStarScoutPreference(role, sponsor, starScout);
    const chosen = role ? appearance.staffColors[role] : sponsor ? appearance.sponsorColor : appearance.color;
    if (canSelectColor(chosen, role, sponsor, starScout)) return chosen;
    return STAFF_COLORS.get(role)?.[0] || 'default';
  }

  function selectableRankTags() {
    if (!signedIn() || !member) return [];
    const { rankTags, staff, sponsor } = member;
    // An empty server list is authoritative. Only older sessions lack this field.
    return rankTags ?? [...RANK_NAMES.keys()].filter(rank =>
      staff === 'owner' || rank === staff || (rank === 'sponsor' && sponsor));
  }

  function automaticRankTags(ranks = selectableRankTags()) {
    return visibleRankTags({ staff: member?.staff, sponsor: member?.sponsor })
      .filter(tag => ranks.includes(tag));
  }

  function rankTagsPreference() {
    const preference = rankTagsDraft === undefined
      ? (serverRankTagsPreference === undefined ? appearance.rankTags : serverRankTagsPreference === null ? undefined : serverRankTagsPreference) : rankTagsDraft;
    return preference === null ? undefined : preference;
  }

  function normalizedRankTags(tags, ranks = selectableRankTags()) {
    const selected = new Set(Array.isArray(tags) ? tags.filter(tag => ranks.includes(tag)) : []);
    return [...RANK_NAMES.keys()].filter(tag => selected.has(tag));
  }

  function selectedRankTags(ranks = selectableRankTags()) {
    const preference = rankTagsPreference();
    return preference === undefined ? automaticRankTags(ranks) : normalizedRankTags(preference, ranks);
  }

  function automaticRankTagMode() {
    return rankTagsPreference() === undefined;
  }

  function canFollowSponsorTagColor(selectedTags, ranks, sponsor, automatic) {
    if (!ranks.includes('sponsor')) return false;
    return automatic ? sponsor === true : selectedTags.includes('sponsor');
  }

  function paintRankTagPreview(resetFollow = false) {
    if (!rankTagOptions || !rankTagPreview) return;
    const grants = rankTagField.hidden ? [] : selectableRankTags();
    const ranks = selectedRankTags(grants);
    const eligible = canFollowSponsorTagColor(ranks, grants, member?.sponsor, automaticRankTagMode());
    const followColor = eligible
      ? (sponsorTagFollowCheckbox?.disabled ? appearance.sponsorTagFollowColor : sponsorTagFollowCheckbox?.checked !== false)
      : false;
    const badges = rankTagPreview.children;
    const color = followColor ? (appearanceForm.elements.color?.value || preferredColor()) : undefined;
    if (!(ranks.length === badges.length && ranks.every((rank, index) =>
      badges[index].dataset.rank === rank && (rank !== 'sponsor' || badges[index].dataset.color === color)))) {
      rankTagPreview.replaceChildren(...ranks.map(rank => createRankBadge(rank, rank === 'sponsor' ? color : undefined)));
    }
    paintSponsorTagFollow(ranks, resetFollow);
  }

  function paintSponsorTagFollow(ranks = selectableRankTags(), reset = false) {
    if (!sponsorTagFollowField || !sponsorTagFollowCheckbox || !rankTagOptions) return;
    const selected = selectedRankTags(ranks);
    const eligible = !rankTagField.hidden &&
      canFollowSponsorTagColor(selected, ranks, member?.sponsor, automaticRankTagMode());
    if (reset || sponsorTagFollowCheckbox.disabled || !eligible) sponsorTagFollowCheckbox.checked = eligible && appearance.sponsorTagFollowColor !== false;
    sponsorTagFollowField.hidden = !eligible;
    sponsorTagFollowCheckbox.disabled = !eligible;
  }

  function renderRankTagOptions(reset = false) {
    if (!rankTagField || !rankTagOptions || !rankTagAuto) return;
    const ranks = selectableRankTags();
    rankTagField.hidden = ranks.length === 0;
    if (reset) rankTagsDraft = undefined;
    const preference = rankTagsPreference();
    const automatic = preference === undefined;
    const selected = automatic ? automaticRankTags(ranks) : normalizedRankTags(preference, ranks);
    rankTagAuto.disabled = ranks.length === 0;
    rankTagAuto.checked = automatic;
    for (const option of rankTagOptions.querySelectorAll('[data-rank-option]')) {
      const input = option.querySelector('input');
      const tag = input.value;
      const available = ranks.includes(tag);
      const required = member?.staff !== 'owner' &&
        (member?.staff === 'admin' || member?.staff === 'moderator') && tag === member.staff;
      option.hidden = !available;
      input.checked = available && selected.includes(tag);
      input.disabled = !available || automatic || required;
      option.toggleAttribute('data-selected', input.checked);
    }
    paintRankTagPreview(reset);
  }

  function updateNicknameCount() {
    const units = nicknameUnits(nicknameInput.value.normalize('NFC').trim());
    nicknameCount.textContent = `${units} / ${NICKNAME_LIMIT}`;
    nicknameCount.toggleAttribute('data-over-limit', units > NICKNAME_LIMIT);
  }

  function renderAppearanceOptions(reset = false) {
    guestNickname.hidden = signedIn() && Boolean(member);
    accountSummary.hidden = !signedIn() || !member;
    accountNickname.textContent = member?.nickname || t('widgets.danmaku.nicknameUnset', '尚未设置昵称');
    memberColors.hidden = !signedIn();
    const role = staffRole();
    const sponsor = member?.sponsor === true;
    const starScout = role === 'owner' || member?.rankTags?.includes('star-scout');
    for (const choice of limitedStyleOptions || []) {
      const input = choice.querySelector('input');
      const available = input?.value === LIMITED_STYLE_ID && ownedLimitedStyles.has(LIMITED_STYLE_ID);
      choice.hidden = !available;
      if (input) input.disabled = !available;
    }
    for (const choice of specialColorOptions) {
      const input = choice.querySelector('input');
      input.disabled = choice.hidden = !canSelectColor(input.value, role, sponsor, starScout);
    }
    const identity = `${role}:${sponsor}:${starScout}`;
    if (reset || memberColors.dataset.role !== identity) appearanceForm.elements.color.value = preferredColor();
    memberColors.dataset.role = identity;
    renderRankTagOptions(reset);
    updateNicknameCount();
  }

  function renderAccountOptions() {
    accountLink.hidden = mirrorPrimaryUnavailable || !adminOrigin || manualDisplay || Boolean(pageSessionLogin);
    // Keep the console's existing profile action steady even if session discovery fails.
    if (siteAccount && !fixedConsoleLink) siteAccount.hidden = accountLink.hidden;
    guestButton.hidden = mirrorPrimaryUnavailable || !loginRequired || Boolean(pageSessionLogin);
    if (!adminOrigin || manualDisplay || pageSessionLogin) return;

    const hasAccount = signedIn();
    const loginUrl = isMirror
      ? `${location.origin}/account/?return=mirror`
      : accountOrigin
        ? `${accountOrigin}/`
      : `${adminOrigin}/admin/login`;
    const destination = hasAccount ? `${adminOrigin}/admin/#/account/profile` : loginUrl;
    accountLink.href = destination;
    const accountLabel = hasAccount ? t('widgets.danmaku.myAccount', '我的账号') : t('widgets.danmaku.signIn', '登录');
    const accountCaption = hasAccount ? t('widgets.danmaku.myAccountCompact', '我的账号') : accountLabel;
    accountLink.textContent = accountCaption;
    if (accountCaption !== accountLabel) accountLink.setAttribute('aria-label', accountLabel);
    else accountLink.removeAttribute('aria-label');
    if (!siteAccount || !siteAccountLabel || !siteAccountAvatar || (fixedConsoleLink && !hasAccount)) return;
    siteAccount.hidden = accountLink.hidden;
    siteAccount.href = destination;
    siteAccount.setAttribute('aria-label', accountLabel);
    siteAccount.title = accountLabel;
    siteAccount.toggleAttribute('data-signed-in', hasAccount);
    siteAccountLabel.textContent = hasAccount ? Array.from(member?.nickname || t('widgets.danmaku.accountInitial', '账'))[0] : t('widgets.danmaku.signIn', '登录');

    const avatarUrl = member?.avatarTag ? adminEndpoint(`avatar?v=${member.avatarTag}`) : null;
    if (siteAccountAvatar.getAttribute('src') === avatarUrl) return;
    siteAccountAvatar.hidden = true;
    siteAccountLabel.hidden = false;
    if (avatarUrl) siteAccountAvatar.src = avatarUrl;
    else siteAccountAvatar.removeAttribute('src');
  }

  function openOptions(focusPanel = false) {
    if (!options.inert) return;
    closeHistoryDrawer(false);
    hideLiveWordReview();
    nicknameInput.value = appearance.nickname;
    if (groupTagSelect) {
      groupTagSelect.value = appearance.groupTag ?? '';
      paintGroupTag(groupTagPreview, appearance.groupTag);
    }
    appearanceStatus.textContent = '';
    nicknameInput.removeAttribute('aria-invalid');
    renderAccountOptions();
    renderAppearanceOptions(true);
    void refreshAdmin();
    clearTimeout(optionsCloseTimer);
    if (options.hidden) {
      options.hidden = false;
      options.getBoundingClientRect();
    }
    options.inert = false;
    options.dataset.open = 'true';
    syncBotReplyCountdown();
    if (focusPanel) optionsClose.focus({ preventScroll: true });
  }

  function closeOptions(returnFocus = true) {
    if (options.inert) return;
    if (returnFocus && options.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    options.inert = true;
    options.dataset.open = 'false';
    clearTimeout(optionsCloseTimer);
    optionsCloseTimer = setTimeout(() => { options.hidden = true; }, reducedMotion.matches ? 0 : 250);
    syncBotReplyCountdown();
  }

  function closeComposer(returnFocus = true) {
    if (composer.inert) return;
    if (returnFocus && widget.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    closeOptions(false);
    closeHistoryDrawer(false);
    composer.inert = true;
    syncBotReplyCountdown();
    mentioning?.close();
    syncPresence();
    if (displayButton) displayButton.inert = true;
    if (historyButton) historyButton.inert = true;
    composer.dataset.open = 'false';
    widget.dataset.open = 'false';
    toggleText.textContent = t('widgets.danmaku.chat', '弹');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', t('widgets.danmaku.composerOpen', '打开弹幕输入栏'));
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { composer.hidden = true; }, reducedMotion.matches ? 0 : 350);
    syncComposerViewport();
    if (manualDisplay) connectStream();
  }

  toggle.addEventListener('click', () => {
    if (composer.inert) {
      openComposer();
      return;
    }
    openOptions();
  });
  toggle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (composer.inert) openComposer();
    openOptions(true);
  });
  appearanceForm.addEventListener('input', () => {
    appearanceStatus.textContent = '';
    nicknameInput.removeAttribute('aria-invalid');
    updateNicknameCount();
  });
  appearanceForm.addEventListener('change', event => {
    if (event.target instanceof HTMLInputElement && event.target.name === 'color') paintRankTagPreview();
  });
  rankTagAuto?.addEventListener('change', () => {
    rankTagsDraft = rankTagAuto.checked ? null : automaticRankTags();
    renderRankTagOptions();
  });
  rankTagOptions?.addEventListener('change', event => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.matches('[data-rank-option] input')) return;
    const selected = new Set(selectedRankTags());
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    rankTagsDraft = normalizedRankTags([...selected]);
    rankTagAuto.checked = false;
    renderRankTagOptions();
  });
  sponsorTagFollowCheckbox?.addEventListener('change', () => paintRankTagPreview());
  groupTagSelect?.addEventListener('change', () => paintGroupTag(groupTagPreview, Number(groupTagSelect.value)));
  appearanceForm.addEventListener('submit', async event => {
    event.preventDefault();
    const nickname = member ? appearance.nickname : cleanNickname(nicknameInput.value);
    if (nickname === null) {
      nicknameInput.setAttribute('aria-invalid', 'true');
      appearanceStatus.textContent = nicknameUnits(nicknameInput.value.trim()) > NICKNAME_LIMIT
        ? NICKNAME_LENGTH_MESSAGE : t('widgets.danmaku.nicknameInvalid', '昵称含有无法显示的字符。');
      nicknameInput.focus({ preventScroll: true });
      return;
    }
    const color = appearanceForm.elements.color.value;
    appearance.nickname = nickname;
    if (groupTagSelect) {
      const tag = Number(groupTagSelect.value);
      appearance.groupTag = validGroupTag(tag) ? tag : undefined;
    }
    appearance.rankTags = rankTagsPreference() === undefined
      ? undefined : normalizedRankTags(rankTagsPreference());
    if (sponsorTagFollowCheckbox && !sponsorTagFollowCheckbox.disabled) {
      appearance.sponsorTagFollowColor = sponsorTagFollowCheckbox.checked;
    }
    let saveAccountStyle = false;
    let nextServerRankTagsPreference;
    if (signedIn()) {
      const role = staffRole();
      const sponsor = member?.sponsor === true;
      const starScout = role === 'owner' || member?.rankTags?.includes('star-scout');
      if (canSelectColor(color, role, sponsor, starScout)) {
        if (serverStyleSupported) {
          nextServerRankTagsPreference = rankTagsPreference() === undefined
            ? null : normalizedRankTags(rankTagsPreference());
          const currentRankTags = serverRankTagsPreference === undefined ? null : serverRankTagsPreference;
          saveAccountStyle = color !== serverDanmakuStyle?.id ||
            JSON.stringify(nextServerRankTagsPreference) !== JSON.stringify(currentRankTags);
        }
        else if (role) appearance.staffColors[role] = color;
        else if (sponsor) appearance.sponsorColor = color;
        else appearance.color = color;
      }
    }
    storageWrite(JSON.stringify(appearance), APPEARANCE_KEY);
    if (saveAccountStyle) {
      const revision = ++styleSaveRevision;
      appearanceStatus.textContent = t('widgets.danmaku.colorSaving', '正在保存弹幕颜色…');
      try {
        const response = await fetch(adminEndpoint('appearance'), {
          method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ color, rankTags: nextServerRankTagsPreference }), signal: AbortSignal.timeout?.(6000),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !validDanmakuStyle(result?.danmakuStyle) || result.danmakuStyle.id !== color ||
            !result.accountPreferences ||
            !(result.accountPreferences.rankTags === null || validStoredRankTags(result.accountPreferences.rankTags)) ||
            result.accountPreferences.color !== color || revision !== styleSaveRevision) {
          if (revision === styleSaveRevision) appearanceStatus.textContent = t('widgets.danmaku.colorSaveFailed', '未能保存，请重试。');
          return;
        }
        serverDanmakuStyle = result.danmakuStyle;
        serverRankTagsPreference = result.accountPreferences.rankTags;
      } catch {
        if (revision === styleSaveRevision) appearanceStatus.textContent = t('widgets.danmaku.colorSaveFailed', '未能保存，请重试。');
        return;
      }
    }
    closeOptions();
  });
  historyButton?.addEventListener('click', () => {
    if (historyIsOpen()) closeHistoryDrawer();
    else openHistoryDrawer();
  });
  historyClose?.addEventListener('click', () => closeHistoryDrawer());
  optionsClose.addEventListener('click', () => closeOptions());
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Escape' || composing || event.isComposing || event.keyCode === 229) return;
    if (actionMenu && !actionMenu.hidden) closeActionMenu();
    else if (!moderation.inert) closeModeration();
    else if (historyIsOpen()) closeHistoryDrawer();
    else if (wordReviewLiveId && wordReviewUi.live.contains(document.activeElement)) hideLiveWordReview();
    else if (!options.inert) closeOptions();
    else if (!composer.inert) closeComposer();
    else return;
    event.preventDefault();
  });
  document.addEventListener('pointerdown', event => {
    const target = event.target;
    const onDanmaku = layer.contains(target);
    const onActionMenu = actionMenu?.contains(target);
    const onModeration = !moderation.inert && moderation.contains(target);
    if (!onActionMenu && actionMenu && !actionMenu.hidden) closeActionMenu(false);
    if (onDanmaku && event.button === 0 && document.activeElement === input) event.preventDefault();
    if (!moderation.inert && !onModeration && !onActionMenu) closeModeration(false);
    if (!widget.contains(target) && !onDanmaku && !onActionMenu && !onModeration) closeComposer(false);
  });
  document.addEventListener('pointerdown', event => {
    if (trafficBoard?.open && !trafficBoard.contains(event.target)) trafficBoard.open = false;
  });
  trafficBoard?.addEventListener('toggle', () => {
    if (trafficBoard.open) closeComposer(false);
  });
  window.addEventListener('resize', syncDanmakuAnchor, { passive: true });
  window.addEventListener('resize', () => {
    if (actionMenuTarget) renderActionMenu(actionMenuTarget);
  }, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const anchorObserver = new ResizeObserver(syncDanmakuAnchor);
    anchorObserver.observe(widget.parentElement);
  }
  document.addEventListener('visibilitychange', () => {
    syncBotReplyCountdown();
    syncPresence();
    if (document.hidden) {
      cancelDrawerHistory();
      cancelModerationHold();
      closeModeration(false);
      replayAllowed = false;
      replayAttempted = true;
      cancelHistoricalReplay(true);
      clearChips();
    } else {
      void refreshAdmin(true);
      // Coming back to the tab is an explicit refresh point for the queue.
      if (canFetchWordReviews()) void fetchWordReviews();
    }
    connectStream();
    if (!document.hidden) loadDrawerHistory();
  });
  window.addEventListener('online', () => {
    syncPresence();
    connectStream();
    loadDrawerHistory();
    // Coming back online is the strongest signal that a failed pull should be retried now.
    if (canFetchWordReviews() && wordReviewStale) void fetchWordReviews({ force: true });
  });
  window.addEventListener('offline', () => {
    clearPendingThinking();
    syncPresence();
    connectStream();
    restartDrawerHistory();
  });
  window.addEventListener('pagehide', () => {
    clearPendingThinking();
    clearInterval(presenceTimer);
    presenceTimer = undefined;
    cancelDrawerHistory();
    replayAllowed = false;
    replayAttempted = true;
    cancelHistoricalReplay(true);
    closeStream();
    clearChips();
  });
  window.addEventListener('pageshow', event => {
    syncPresence();
    connectStream();
    if (event.persisted) {
      void refreshAdmin(true);
      loadDrawerHistory();
    }
  });
  window.addEventListener('focus', () => {
    updateSend();
    void refreshAdmin(true);
    if (canFetchWordReviews() && wordReviewStale) void fetchWordReviews({ force: true });
    if (hasSent || currentMute.muted) void refreshMute();
  });

  display.addEventListener('change', () => {
    if (!manualDisplay) storageWrite(display.checked ? 'on' : 'off');
    if (!display.checked) {
      hideLiveWordReview(true);
      clearPendingThinking();
      replayAllowed = false;
      replayAttempted = true;
      cancelHistoricalReplay(true);
    }
    clearChips();
    if (!display.checked) setFeedState(t('widgets.danmaku.displayDisabled', '已关闭显示'));
    else if (stream?.readyState === EventSource.OPEN) setFeedState(t('widgets.danmaku.connected', '弹幕已连接'));
    connectStream();
  });
  reducedMotion.addEventListener?.('change', event => {
    if (event.matches && historyNotice) {
      historyNotice.cancel();
      historyNotice = undefined;
      historyStatus.textContent = historyStatusMessage;
    }
    layer.dataset.reducedMotion = String(event.matches);
    clearChips();
    if (pendingThinking.size) {
      for (const id of pendingThinking.keys()) paintThinkingSource(id);
      paintThinkingSummary();
    }
  });

  const visibilityObserver = new MutationObserver(() => {
    if (persistentSiteMenu && siteMenu?.open && !qqMenu?.open) {
      stopMotion();
      return;
    }
    if (siteMenu?.open || qqMenu?.open) {
      replayAllowed = false;
      replayAttempted = true;
      cancelHistoricalReplay(true);
      closeComposer(false);
      closeModeration(false);
      if (!hasSent && !currentMute.muted) closeStream();
      clearChips();
      setFeedState(t('widgets.danmaku.paused', '暂时暂停'));
    } else {
      connectStream();
      requestMotion();
    }
  });
  if (siteMenu) visibilityObserver.observe(siteMenu, { attributes: true, attributeFilter: ['open', 'class'] });
  if (qqMenu) visibilityObserver.observe(qqMenu, { attributes: true, attributeFilter: ['open'] });
  visibilityObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  function enforceInputLimit() {
    const bounded = limitText(input.value);
    if (bounded !== input.value) {
      input.value = bounded;
      setStatus(t('widgets.danmaku.sendMax', '最多 {max} 个字，请删减后再发送。', { max: MAX_CODE_POINTS }), 'error');
    } else if (status.dataset.tone === 'error') {
      setStatus('');
    }
    updateCount();
  }

  sendButton.addEventListener('pointerdown', event => {
    // Keep a touch keyboard open while the send button is pressed.
    if (document.activeElement === input) event.preventDefault();
  });
  input.addEventListener('focus', syncComposerViewport);
  input.addEventListener('blur', syncComposerViewport);
  window.visualViewport?.addEventListener('resize', syncComposerViewport);
  window.visualViewport?.addEventListener('scroll', syncComposerViewport);
  window.addEventListener('resize', syncComposerViewport);

  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => {
    composing = false;
    setTimeout(enforceInputLimit, 0);
  });
  input.addEventListener('input', event => {
    if (composing || event.isComposing) {
      updateCount();
      return;
    }
    enforceInputLimit();
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    if (composing || event.isComposing || event.keyCode === 229) {
      suppressImeSubmit = true;
      setTimeout(() => { suppressImeSubmit = false; }, 0);
      return;
    }
    event.preventDefault();
    updateSend();
    if (!sendButton.disabled) form.requestSubmit();
  });

  function remainingSendCooldown() {
    return signedIn() ? 0 : Math.max(0, cooldownUntil - Date.now());
  }

  function remainingCommunityCooldownSeconds() {
    return Math.max(0, Math.ceil((communityCooldownUntil - Date.now()) / 1000));
  }

  function setCommunityCooldown(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    communityCooldownUntil = Math.max(communityCooldownUntil, Date.now() + Math.min(COMMUNITY_COOLDOWN_MS, Math.ceil(seconds) * 1000));
    tickCommunityCooldown();
  }

  function tickCommunityCooldown() {
    clearTimeout(communityCooldownTimer);
    const remaining = remainingCommunityCooldownSeconds();
    if (actionMenuTarget) renderActionMenu(actionMenuTarget);
    if (remaining && actionMenuTarget) communityCooldownTimer = setTimeout(tickCommunityCooldown, 1000);
  }

  function setActionMenuStatus(message, tone = '') {
    if (!actionMenuStatus) return;
    actionMenuStatus.textContent = message;
    if (tone) actionMenuStatus.dataset.tone = tone;
    else delete actionMenuStatus.dataset.tone;
  }

  function selectMessageText(node) {
    const text = node?.querySelector('.danmaku-chip-text, .danmaku-history-text');
    if (!text) return false;
    const selection = window.getSelection?.();
    if (!selection) return false;
    const range = document.createRange();
    text.dataset.selected = 'true';
    range.selectNodeContents(text);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  async function copyMessageText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch { /* Fall back when the browser denies clipboard access. */ }
    }
    const helper = document.createElement('textarea');
    try {
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.append(helper);
      helper.select();
      return document.execCommand('copy');
    } catch { return false; }
    finally { helper.remove(); }
  }

  function actionTarget(target, fromHistory) {
    const selector = fromHistory ? '.danmaku-history-item' : '.danmaku-chip';
    const node = target?.closest(selector);
    const records = fromHistory ? historyRows : visibleChips;
    const item = node && records.get(node.dataset.messageId)?.item;
    return item && !withdrawnIds.has(item.id) ? { node, item, fromHistory } : null;
  }

  function votable(item) {
    return !item.admin && !item.staff && !item.moderation && !item.ai && !item.id.startsWith('local-echo:');
  }

  function canStartCommunityVote() {
    return Boolean(member && !moderator && !loginRequired);
  }

  function pendingCommunityVote(id) {
    const vote = communityVotes.get(id);
    return vote?.status === 'pending' && communityVoteRemaining(vote) > 0;
  }

  function renderActionMenu(target) {
    if (!actionMenu || !target) return;
    const vote = communityVotes.get(target.item.id);
    const communityButton = actionMenu.querySelector('[data-action="community-vote"]');
    const managementButton = actionMenu.querySelector('[data-action="management-ban"]');
    const quoteButton = actionMenu.querySelector('[data-action="quote"]');
    if (quoteButton) {
      quoteButton.hidden = !quote?.canQuote(target.item);
      quoteButton.querySelector('[data-action-label]').textContent = quoteActionLabel(target.item);
    }
    const communityLabel = communityButton?.querySelector('[data-action-label]');
    const pending = pendingCommunityVote(target.item.id);
    communityButton.hidden = !votable(target.item) || (!pending && !canStartCommunityVote());
    managementButton.hidden = !moderator || target.item.admin || target.item.moderation || target.item.ai ||
      target.item.id.startsWith('local-echo:');
    if (!communityButton.hidden) {
      const cooldown = remainingCommunityCooldownSeconds();
      const finished = vote?.status === 'failed' || vote?.status === 'passed';
      const own = ownIds.has(target.item.id);
      const supported = supportedCommunityVotes.has(target.item.id);
      communityButton.disabled = communityVoteSending.has(target.item.id) || own || supported || finished || nextAvailability === false || (!pending && cooldown > 0);
      if (own) communityLabel.textContent = t('widgets.danmaku.voteOwn', '不能投自己的弹幕');
      else if (pending) communityLabel.textContent = t('widgets.danmaku.voteCount', '{action}（{votes}/{threshold}）', {
        action: supported ? t('widgets.danmaku.voteSupported', '已支持') : t('widgets.danmaku.voteSupport', '支持禁言'),
        votes: vote.votes, threshold: vote.threshold,
      });
      else if (vote?.status === 'failed') communityLabel.textContent = t('widgets.danmaku.voteFailed', '社区投票未通过');
      else if (vote?.status === 'passed') communityLabel.textContent = t('widgets.danmaku.votePassed', '社区禁言已生效');
      else if (cooldown > 0) communityLabel.textContent = t('widgets.danmaku.voteCooldownLabel', '发起禁言投票（还剩 {seconds} 秒）', { seconds: cooldown });
      else communityLabel.textContent = t('widgets.danmaku.startVote', '发起禁言投票');
    }
    if (actionMenu.hidden) return;
    const rect = target.node.getBoundingClientRect();
    const menuRect = actionMenu.getBoundingClientRect();
    const gap = 8;
    const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, rect.left + rect.width / 2 - menuRect.width / 2));
    const top = rect.top >= menuRect.height + gap ? rect.top - menuRect.height - gap : Math.min(window.innerHeight - menuRect.height - 8, rect.bottom + gap);
    actionMenu.style.left = `${Math.round(left)}px`;
    actionMenu.style.top = `${Math.round(Math.max(8, top))}px`;
  }

  function openActionMenu(item, node, fromHistory = false) {
    if (!item) return;
    closeModeration(false);
    cancelModerationHold();
    actionMenuReturnFocus = document.activeElement;
    actionMenuTarget = { item, node, fromHistory };
    actionMenu.setAttribute('aria-label', t('widgets.danmaku.actionsForMessage', '弹幕操作：{message}', { message: item.text }));
    if (!fromHistory) layer.dataset.paused = 'true';
    clearTimeout(actionMenuCloseTimer);
    actionMenu.hidden = false;
    actionMenu.inert = false;
    actionMenu.getBoundingClientRect();
    actionMenu.dataset.open = 'true';
    setActionMenuStatus('');
    tickCommunityCooldown();
    if (votable(item)) {
      void refreshAdmin().then(() => {
        if (actionMenuTarget?.item.id !== item.id) return;
        renderActionMenu(actionMenuTarget);
        return refreshCommunityVote(item.id);
      });
    }
    actionMenu.querySelector('.danmaku-message-action:not([hidden])')?.focus({ preventScroll: true });
  }

  function closeActionMenu(restoreFocus = true) {
    if (!actionMenu || actionMenu.inert) return;
    if (restoreFocus && actionMenuReturnFocus?.isConnected && !actionMenuReturnFocus.closest('[hidden], [inert]')) {
      actionMenuReturnFocus.focus({ preventScroll: true });
    }
    actionMenu.inert = true;
    actionMenu.dataset.open = 'false';
    const selectedText = actionMenuTarget?.node.querySelector('[data-selected]');
    if (selectedText) delete selectedText.dataset.selected;
    actionMenuTarget = undefined;
    if (moderation.inert) delete layer.dataset.paused;
    setActionMenuStatus('');
    clearTimeout(actionMenuCloseTimer);
    actionMenuCloseTimer = setTimeout(() => { actionMenu.hidden = true; }, reducedMotion.matches ? 0 : 170);
    requestMotion();
  }

  function communityVoteError(payload) {
    if (locale === 'zh-CN' && payload?.error) return payload.error;
    switch (payload?.code) {
      case 'community_vote_action_invalid': return t('widgets.danmaku.voteInvalid', '投票操作有误');
      case 'community_vote_start_forbidden': return t('widgets.danmaku.voteRestricted', '只有普通登录用户可以发起社区禁言投票');
      case 'community_vote_login_required': return t('widgets.danmaku.voteSignIn', '请先登录普通账号，再发起或支持社区禁言投票');
      case 'community_vote_not_found': return t('widgets.danmaku.voteMissing', '这条弹幕没有正在进行的社区禁言投票');
      case 'community_vote_processing': return t('widgets.danmaku.voteProcessing', '这条社区禁言投票正在处理');
      case 'community_vote_exists': return t('widgets.danmaku.voteExists', '这条弹幕已有进行中的投票，请选择支持');
      case 'community_vote_target_unavailable': return t('widgets.danmaku.voteTargetUnavailable', '这条弹幕无法发起社区禁言投票');
      case 'duplicate_vote': return t('widgets.danmaku.voteDuplicate', '这个账号或设备已投过票');
      case 'community_vote_closed': return t('widgets.danmaku.voteEnded', '这条投票已结束。');
      case 'community_vote_self_vote': return t('widgets.danmaku.voteOwn', '不能投自己的弹幕');
      default: return t('widgets.danmaku.voteUnavailable', '暂时无法提交投票。');
    }
  }

  async function submitCommunityVote(item, action) {
    if (!item || !votable(item) || ownIds.has(item.id) || supportedCommunityVotes.has(item.id) ||
        communityVoteSending.has(item.id) || nextAvailability === false) return;
    if (action === 'start' && !canStartCommunityVote()) return;
    const feedback = (message, error = false) => {
      if (actionMenuTarget?.item.id === item.id) setActionMenuStatus(message, error ? 'error' : '');
      else showNotice(message, error);
    };
    const cooldown = remainingCommunityCooldownSeconds();
    if (action === 'start' && cooldown > 0) {
      feedback(t('widgets.danmaku.voteCooldown', '发起社区禁言投票还需等待 {seconds} 秒。', { seconds: cooldown }), true);
      return;
    }
    communityVoteSending.add(item.id);
    updateCommunityVoteDom(item.id);
    try {
      const { url, credentials } = communityVoteEndpoint();
      const response = await fetch(url, {
        method: 'POST', credentials, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ messageId: item.id, action }),
        signal: AbortSignal.timeout?.(8000),
      });
      const payload = await response.json().catch(() => ({}));
      if (payload?.vote) applyCommunityVote(payload.vote);
      const serverSeconds = payload?.remainingCooldownSeconds ?? payload?.vote?.remainingCooldownSeconds;
      if (Number.isFinite(serverSeconds) && serverSeconds > 0) setCommunityCooldown(serverSeconds);
      if (response.status === 429 && payload?.code === 'community_vote_cooldown') {
        const retryAfter = Number(response.headers.get('Retry-After'));
        if (Number.isFinite(retryAfter) && retryAfter > 0) setCommunityCooldown(retryAfter);
        const remaining = remainingCommunityCooldownSeconds();
        feedback(t('widgets.danmaku.voteCooldown', '发起社区禁言投票还需等待 {seconds} 秒。', { seconds: remaining || Math.ceil(retryAfter || 0) }), true);
      } else if (!response.ok) {
        if (payload?.code === 'duplicate_vote') supportedCommunityVotes.add(item.id);
        feedback(communityVoteError(payload), payload?.code !== 'duplicate_vote');
      } else if (payload?.vote && payload.vote.status !== 'failed') {
        supportedCommunityVotes.add(item.id);
        if (actionMenuTarget?.item.id === item.id) closeActionMenu();
        if (action === 'support') showNotice(payload.vote.status === 'passed' ? t('widgets.danmaku.votePassedStatus', '社区禁言已生效。') : t('widgets.danmaku.voteSupportedStatus', '已支持社区禁言。'), false);
      } else {
        feedback(t('widgets.danmaku.voteEnded', '这条投票已结束。'), true);
      }
    } catch {
      feedback(t('widgets.danmaku.voteError', '社区投票暂时失败，请稍后重试。'), true);
    } finally {
      communityVoteSending.delete(item.id);
      if (supportedCommunityVotes.size > MAX_HISTORY_QUEUE) supportedCommunityVotes.delete(supportedCommunityVotes.values().next().value);
      updateCommunityVoteDom(item.id);
    }
  }

  async function handleActionMenuClick(event) {
    const button = event.target.closest('.danmaku-message-action');
    if (!button || button.disabled || !actionMenuTarget) return;
    const { item, node, fromHistory } = actionMenuTarget;
    if (button.dataset.action === 'quote') {
      closeActionMenu(false);
      if (composer.inert) openComposer();
      if (fromHistory) closeHistoryDrawer(false);
      if (quote?.select(item)) input.focus({ preventScroll: true });
    } else if (button.dataset.action === 'select') {
      setActionMenuStatus(selectMessageText(node) ? t('widgets.danmaku.selected', '已选择弹幕文字。') : t('widgets.danmaku.selectFailed', '无法选择这条弹幕。'));
    } else if (button.dataset.action === 'copy') {
      setActionMenuStatus(await copyMessageText(item.text) ? t('widgets.danmaku.copied', '已复制弹幕。') : t('widgets.danmaku.copyFailed', '复制失败，请长按文字选择。'), 'error');
    } else if (button.dataset.action === 'management-ban') {
      closeActionMenu(false);
      openModeration({ mode: 'message', item }, fromHistory);
    } else if (button.dataset.action === 'community-vote') {
      await submitCommunityVote(item, pendingCommunityVote(item.id) ? 'support' : 'start');
    }
  }

  function updateSend() {
    clearTimeout(cooldownTimer);
    const remaining = remainingSendCooldown();
    const seconds = Math.max(0, Math.ceil(remaining / 1000));
    const blocked = nextAvailability === false || (pageSessionLogin && !signedIn()) ||
      (loginRequired && !mirrorPrimaryUnavailable) || (!mirrorPrimaryUnavailable && currentMute.muted && !(signedIn() && gold));
    const showCooldown = seconds > 0 && !blocked;
    const label = showCooldown ? t('widgets.danmaku.sendCooldown', '{seconds} 秒', { seconds }) : t('widgets.danmaku.send', '发送');
    if (sendLabel.textContent !== label) sendLabel.textContent = label;
    sendLabel.classList.toggle('sr-only', !showCooldown);
    sendButton.toggleAttribute('data-cooldown', showCooldown);
    sendButton.disabled = Boolean(sendController) || blocked || seconds > 0;
    if (seconds > 0) cooldownTimer = setTimeout(updateSend, remaining - (seconds - 1) * 1000 + 12);
  }

  function readSendCooldown(response, header) {
    const value = response.headers.get(header)?.trim();
    if (!value || !/^\d+$/.test(value)) return;
    const seconds = Number(value);
    const until = Date.now() + seconds * 1000;
    if (seconds > 0 && Number.isSafeInteger(until)) {
      cooldownUntil = Math.max(cooldownUntil, until);
      updateSend();
    }
  }

  function setPostingIdentity(nextMember = null, canModerate = false, canPostGold = false, reviewIdentity) {
    const wasSignedIn = signedIn();
    const previousIdentity = member?.accountKey;
    const nextIdentity = nextMember?.accountKey;
    if (previousIdentity !== nextIdentity) {
      serverDanmakuStyle = null;
      serverStyleSupported = false;
      ownedLimitedStyles = new Set();
      styleSaveRevision++;
    }
    if (!canModerate && moderator) {
      cancelModerationHold();
      closeModeration();
    }
    member = nextMember;
    moderator = canModerate;
    gold = canPostGold;
    updateWordReviewIdentity(reviewIdentity);
    syncPresence();
    if (actionMenuTarget) renderActionMenu(actionMenuTarget);
    if (wasSignedIn !== signedIn()) {
      currentMute = { muted: false, expiresAt: null };
      muteRevision++;
      clearTimeout(muteTimer);
      void refreshMute();
    }
    inputAdmin.hidden = !(signedIn() && gold);
    widget.toggleAttribute('data-moderator', moderator);
    renderAccountOptions();
    if (!options.inert) renderAppearanceOptions();
    layer.toggleAttribute('data-moderator', moderator);
    if (actionMenuTarget) renderActionMenu(actionMenuTarget);
    if (!moderator && hoveredChip) {
      hoveredChip = undefined;
      requestMotion();
    }
    updateInputGate();
    updateSend();
  }

  function expireAdmin() {
    loginRequired = true;
    checkedAdminAt = 0;
    setPostingIdentity();
    setStatus(t('widgets.danmaku.sessionExpired', '登录已过期，请重新登录。'), 'error');
    if (!composer.inert && options.inert) openOptions(true);
  }

  async function discoverAdmin() {
    const response = await fetch('/GTA6PC-PortTracker/api/danmaku/config', { cache: 'no-store', signal: AbortSignal.timeout?.(4000) });
    if (!response.ok) throw new Error('无法读取弹幕配置');
    const { adminOrigin: advertised, accountOrigin: loginOrigin, active } = await response.json();
    if (nextAvailability === undefined) setAvailability(active);
    if (manualDisplay) return null;
    if (typeof loginOrigin === 'string') {
      const login = new URL(loginOrigin);
      if (login.protocol === 'https:' && login.origin === loginOrigin) accountOrigin = login.origin;
    }
    updateInputGate();
    if (typeof advertised !== 'string' || !advertised) return null;
    const url = new URL(advertised);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (url.origin !== advertised || (url.protocol !== 'https:' && !(local && url.protocol === 'http:' && url.hostname === location.hostname))) return null;
    return url.origin;
  }

  function refreshAdmin(force = false) {
    if (mirrorPrimaryUnavailable || guestMode || adminOrigin === null || (manualDisplay && composer.inert)) return Promise.resolve();
    if (checkingAdmin) return checkingAdmin;
    if (!force && Date.now() - checkedAdminAt < 4000) return Promise.resolve();
    checkingAdmin = (async () => {
      try {
        if (adminOrigin === undefined) adminOrigin = await discoverAdmin();
        if (mirrorPrimaryUnavailable || !adminOrigin) return;
        renderAccountOptions();
        if (!options.inert) renderAppearanceOptions();
        const response = await fetch(adminEndpoint('session'), {
          credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(4000),
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            // Only an explicit sign-out or role loss may drop the rendered queue.
            updateWordReviewIdentity(undefined);
            if (pageSessionLogin) expireAdmin();
          } else if (wordReviewIdentity) {
            // A 5xx is transient: keep the cards and force a pull once the console answers again.
            wordReviewStale = true;
            paintWordReviewStatus();
          }
          return;
        }
        const session = await response.json();
        if (guestMode || mirrorPrimaryUnavailable) return;
        checkedAdminAt = Date.now();
        if (session.authenticated === true) {
          if (loginRequired) setStatus('');
          loginRequired = false;
          const nextStyle = validDanmakuStyle(session.danmakuStyle) ? {
            id: session.danmakuStyle.id,
            accent: session.danmakuStyle.accent.toUpperCase(),
            limited: session.danmakuStyle.limited === true,
          } : null;
          const supportsAccountStyle = Object.hasOwn(session, 'danmakuStyle');
          const nextOwnedLimitedStyles = Array.isArray(session.ownedLimitedStyles)
            ? new Set(session.ownedLimitedStyles.filter(value => typeof value === 'string' && STYLE_ID.test(value))) : new Set();
          const nextMember = typeof session.nickname === 'string' ? {
            accountKey: typeof session.accountId === 'string' ? session.accountId :
              typeof session.uid === 'string' ? session.uid : session.avatarTag || null,
            nickname: session.nickname,
            staff: STAFF_COLORS.has(session.staff) ? session.staff : '',
            sponsor: session.sponsor === true,
            rankTags: Object.hasOwn(session, 'rankTags')
              ? [...RANK_NAMES.keys()].filter(rank => Array.isArray(session.rankTags) && session.rankTags.includes(rank))
              : undefined,
            avatarTag: /^[a-f0-9]{32}$/.test(session.avatarTag) ? session.avatarTag : null,
          } : null;
          // Same site or cross-origin console: a proven moderator role is the only gate now.
          const reviewIdentity = wordReviewSurface && session.canModerate === true && STAFF_COLORS.has(session.staff)
            ? JSON.stringify([session.staff, nextMember?.accountKey ?? nextMember?.nickname]) : undefined;
          setPostingIdentity(nextMember, session.canModerate ?? !nextMember, session.gold ?? !nextMember, reviewIdentity);
          serverDanmakuStyle = nextStyle;
          serverStyleSupported = supportsAccountStyle;
          ownedLimitedStyles = nextOwnedLimitedStyles;
          serverRankTagsPreference = session.accountPreferences &&
            (session.accountPreferences.rankTags === null || validStoredRankTags(session.accountPreferences.rankTags))
            ? session.accountPreferences.rankTags : undefined;
          if (!options.inert) renderAppearanceOptions(true);
        } else {
          serverDanmakuStyle = null;
          serverStyleSupported = false;
          ownedLimitedStyles = new Set();
          serverRankTagsPreference = undefined;
          if (pageSessionLogin || member || moderator) expireAdmin();
        }
      } catch {
        // A timeout or an unreachable console is transient: keep the queue and refetch later.
        if (wordReviewIdentity) {
          wordReviewStale = true;
          paintWordReviewStatus();
        }
      }
    })().finally(() => { checkingAdmin = undefined; });
    return checkingAdmin;
  }

  function pingPresence() {
    if (presenceRequest || Date.now() - lastPresenceAt < 10_000) return;
    lastPresenceAt = Date.now();
    presenceRequest = fetch(adminEndpoint('presence'), {
      method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(4000),
    }).catch(() => {}).finally(() => { presenceRequest = undefined; });
  }

  function syncPresence() {
    // Signed-in readers can be mentioned even while their composer is collapsed.
    const active = mentioning && member && adminOrigin && signedIn() && !loginRequired && !guestMode &&
      !currentMute.muted && !document.hidden && navigator.onLine !== false && nextAvailability !== false;
    if (active && !presenceTimer) {
      pingPresence();
      presenceTimer = setInterval(pingPresence, 20_000);
    } else if (!active && presenceTimer) {
      clearInterval(presenceTimer);
      presenceTimer = undefined;
      lastPresenceAt = -Infinity;
    }
  }

  const expiryFormat = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  function muteMessage() {
    if (currentMute.source === 'community') return t('widgets.danmaku.communityMuteUntil', '社区禁言至 {time}（北京时间），期间不能发弹幕。', { time: expiryFormat.format(new Date(currentMute.expiresAt)) });
    if (!currentMute.expiresAt) return t('widgets.danmaku.permanentBanNotice', '你已被管理员永久封禁。');
    return t('widgets.danmaku.adminBanUntil', '管理员封禁至 {time}（北京时间）。', { time: expiryFormat.format(new Date(currentMute.expiresAt)) });
  }

  function showNotice(message, muted) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.dataset.tone = muted ? 'muted' : 'restored';
    notice.dataset.visible = 'true';
    noticeTimer = setTimeout(() => { delete notice.dataset.visible; }, muted ? 12_000 : 5000);
  }

  function setMute(payload, forceNotice = false) {
    if (typeof payload?.muted !== 'boolean') return;
    const expiry = Date.parse(payload.expiresAt);
    if (payload.muted && payload.expiresAt !== null && !Number.isFinite(expiry)) return;
    const muted = payload.muted && (payload.expiresAt === null || expiry > Date.now());
    const expiresAt = muted ? payload.expiresAt : null;
    const source = muted && expiresAt && payload.source === 'community' ? 'community' : undefined;
    const wasMuted = currentMute.muted;
    const changed = wasMuted !== muted || currentMute.expiresAt !== expiresAt || currentMute.source !== source;
    currentMute = { muted, expiresAt, source };
    muteRevision++;
    clearTimeout(muteTimer);
    if (expiresAt) {
      const remaining = Math.max(0, expiry - Date.now());
      const checkAt = Math.min(remaining, 24 * 60 * 60_000);
      muteTimer = setTimeout(() => setMute(currentMute), checkAt + 100);
    }
    updateInputGate();
    updateSend();
    if (gold) return;
    if (muted && (changed || forceNotice)) {
      setStatus(muteMessage(), 'error');
      showNotice(muteMessage(), true);
    } else if (wasMuted && !muted) {
      setStatus(t('widgets.danmaku.muteLifted', '禁言已解除，可以发送弹幕了。'), '');
      showNotice(t('widgets.danmaku.muteLifted', '禁言已解除，可以发送弹幕了。'), false);
    }
  }

  function refreshMute() {
    const account = signedIn();
    if (checkingMute?.account === account) return checkingMute.request;
    const expected = muteRevision;
    const scope = { account };
    scope.request = (async () => {
      try {
        const endpoint = account ? adminEndpoint('status') : '/GTA6PC-PortTracker/api/danmaku/status';
        const response = await fetch(endpoint, {
          credentials: account ? 'include' : 'same-origin', cache: 'no-store', signal: AbortSignal.timeout?.(4500),
        });
        if (!response.ok) return;
        const payload = await response.json();
        if (expected === muteRevision && account === signedIn()) setMute(payload);
      } catch { /* Sending still checks the active ban on the server. */ }
    })().finally(() => { if (checkingMute === scope) checkingMute = undefined; });
    checkingMute = scope;
    return scope.request;
  }

  function forgetRemoved(ids) {
    if (!Array.isArray(ids)) return;
    quote?.invalidate(ids);
    const hadRows = historyRows.size > 0;
    for (const id of ids) {
      if (typeof id !== 'string') continue;
      withdrawnIds.add(id);
      finishThinking(id);
      if (withdrawnIds.size > MAX_HISTORY_QUEUE) withdrawnIds.delete(withdrawnIds.keys().next().value);
      historyRows.get(id)?.row.remove();
      historyRows.delete(id);
      const communityPass = communityVotes.get(id)?.status === 'passed';
      const flight = visibleChips.get(id);
      if (communityPass && flight) {
        closeActionMenu(false);
        freezeCommunityFlight(flight);
        clearTimeout(communityVoteNoticeTimers.get(id));
        communityVoteNoticeTimers.set(id, setTimeout(() => {
          removeVisibleChip(id);
          communityVoteNoticeTimers.delete(id);
          requestMotion();
        }, COMMUNITY_SUCCESS_VISIBLE_MS));
        continue;
      }
      removeVisibleChip(id);
    }
    if (hadRows && !historyRows.size) loadDrawerHistory();
    if (historyQueue.length) historyQueue = historyQueue.filter(item => !withdrawnIds.has(item.id));
    for (let index = pendingChips.length - 1; index >= 0; index--) {
      if (withdrawnIds.has(pendingChips[index].item.id)) pendingChips.splice(index, 1);
    }
    requestMotion();
    finishHistoricalReplay();
  }

  function setModerationDuration(duration = '', preset = null, custom = null) {
    selectedDuration = duration;
    for (const button of durationButtons) button.setAttribute('aria-pressed', String(button === preset));
    for (const input of durationInputs) {
      if (input === custom) continue;
      input.value = '';
      input.removeAttribute('aria-invalid');
    }
    moderationStatus.textContent = '';
    moderationConfirm.disabled = savingMute || !duration;
  }

  function openModeration(target, fromHistory = false) {
    const message = target?.mode === 'message' ? target.item : null;
    const record = target?.mode === 'word-review' ? target.record : null;
    if (!moderator || !target || savingMute) return;
    if (message && (message.admin || message.moderation || message.ai)) return;
    if (record && record.status !== 'pending') return;
    if (!message && !record) return;
    hideLiveWordReview();
    closeActionMenu(false);
    if (moderation.hidden) moderationReturnFocus = document.activeElement;
    clearTimeout(moderationCloseTimer);
    moderationRevision++;
    moderationTarget = target;
    selectedItem = message ?? undefined;
    closeOptions(false);
    if (!fromHistory) closeHistoryDrawer(false);
    layer.dataset.paused = 'true';
    hoveredChip = undefined;
    requestMotion();
    moderation.hidden = false;
    moderation.inert = false;
    // The queue reuses this dialog: same tiers, but the copy names the reviewed message.
    moderationTitle.textContent = record
      ? t('widgets.danmaku.wordReviewBanTitle', '封禁待复核弹幕并禁言')
      : t('widgets.danmaku.banTitle', '封禁账号和设备');
    moderationQuote.textContent = record ? record.message.text : message.text;
    moderationQuote.dir = 'auto';
    const matched = record?.matchedWordKey
      ? t('widgets.danmaku.wordReviewMatched', '命中规则：{word}', { word: record.matchedWordKey })
      : '';
    if (moderationNote) {
      moderationNote.textContent = matched;
      moderationNote.hidden = !matched;
    }
    moderationActions.hidden = false;
    // A reviewed message starts on the 30-minute suggestion; a live message starts unchosen.
    const preset = record ? [...durationButtons].find(button => button.dataset.duration === '30m') ?? null : null;
    setModerationDuration(record && preset ? '30m' : '', preset);
    if (record) moderationConfirm?.focus?.({ preventScroll: true });
    else durationButtons[0]?.focus?.({ preventScroll: true });
  }

  function closeModeration(restoreFocus = true) {
    if (moderation.hidden || moderation.inert) return;
    moderationRevision++;
    if (restoreFocus && moderation.contains(document.activeElement)) {
      const previous = moderationReturnFocus;
      const target = previous && !previous.closest('[hidden], [inert]') && previous !== document.body ? previous : toggle;
      target.focus({ preventScroll: true });
    }
    moderation.inert = true;
    delete layer.dataset.paused;
    requestMotion();
    selectedItem = undefined;
    moderationTarget = undefined;
    clearTimeout(moderationCloseTimer);
    moderationCloseTimer = setTimeout(() => { moderation.hidden = true; }, reducedMotion.matches ? 0 : 180);
  }

  class DanmakuRequestError extends Error {
    constructor(reason) {
      super(reason);
      this.name = 'DanmakuRequestError';
      this.reason = reason;
    }
  }

  function forbiddenMessage() {
    return signedIn() ? t('widgets.danmaku.sendAccountBlocked', '当前账号暂时不能发送，请到控制台查看账号状态。') : t('widgets.danmaku.sendPageBlocked', '无法从当前页面发送，请刷新后重试。');
  }

  function nonceFailureReason(status, code) {
    if (code === 'mirror_control_only') return t('widgets.danmaku.mirrorOnly', '应急管理请通过备用机执行。');
    if (status === 403) return forbiddenMessage();
    if (status === 429) return t('widgets.danmaku.nonceRate', '待用的发送凭证太多，请稍后再试。');
    if (status >= 500) return t('widgets.danmaku.sendUnavailable', '弹幕暂时不可用，请稍后再试。');
    return t('widgets.danmaku.nonceFailed', '发送凭证获取失败（{status}），请刷新页面后重试。', { status });
  }

  function sendFailureMessage(error, viaConsole) {
    if (error instanceof DanmakuRequestError) return error.reason;
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return t('widgets.danmaku.sendTimeout', '发送超时，请检查网络后重试。');
    // A failed cross-origin request hides its status; the console host refused it or was unreachable.
    if (error instanceof TypeError) return viaConsole ? t('widgets.danmaku.accountConnection', '无法连接账号服务，请刷新页面后重试。') : t('widgets.danmaku.network', '网络连接失败，请稍后重试。');
    return t('widgets.danmaku.sendError', '发送暂时失败，请稍后重试。');
  }

  async function requestDanmakuNonce(url, signal, admin = false) {
    const response = await fetch(url, {
      cache: 'no-store', redirect: 'error', signal, credentials: admin ? 'include' : 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (admin && response.status === 401) {
      expireAdmin();
      return null;
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw new DanmakuRequestError(nonceFailureReason(response.status, problem?.code));
    }
    const payload = await response.json().catch(() => null);
    const nonce = payload?.nonce;
    if (typeof nonce !== 'string' || !/^[a-f0-9]{48}$/.test(nonce)) {
      throw new DanmakuRequestError(t('widgets.danmaku.nonceInvalid', '发送凭证无效，请刷新页面后重试。'));
    }
    return nonce;
  }

  function moderationFailureMessage(response, result) {
    if (locale === 'zh-CN' && result?.error) return result.error;
    if (result?.code === 'stale_request') return t('widgets.danmaku.banStale', '禁言请求已失效，请重试');
    if (response.status === 404) return t('widgets.danmaku.banTargetGone', '这条弹幕已过期或已下架');
    return t('widgets.danmaku.banError', '暂时无法封禁，请重试。');
  }

  async function submitMute() {
    const target = moderationTarget;
    if (!moderator || !target || !selectedDuration || moderation.inert || savingMute) return;
    const duration = selectedDuration;
    // The reviewed-message path shares the dialog and then hands the decision to the queue code,
    // which owns the nonce, the optimistic card update and the background reconcile.
    if (target.mode === 'word-review') {
      if (!validMuteDuration(duration)) {
        moderationStatus.textContent = t('widgets.danmaku.invalidDuration', '请选择有效的禁言时长');
        return;
      }
      const { record } = target;
      savingMute = true;
      closeModeration();
      try {
        await decideWordReview(record.id, 'ban', duration);
        // The card feedback may be off screen (compact card path), so repeat a failure at the dock.
        const entry = wordReviewRecords.get(record.id);
        if (entry && entry.record.status === 'pending' && !entry.write) {
          showNotice(t('widgets.danmaku.wordReviewFailed', '未能提交复核，请重试。'), true);
        }
      } finally {
        savingMute = false;
      }
      return;
    }
    const item = target.item;
    if (!item || !validMuteDuration(duration)) return;
    const expected = moderationRevision;
    savingMute = true;
    for (const control of [...durationButtons, ...durationInputs, moderationConfirm]) control.disabled = true;
    moderationActions.setAttribute('data-saving', '');
    moderationStatus.textContent = t('widgets.danmaku.banSaving', '正在封禁…');
    try {
      const signal = AbortSignal.timeout?.(9000);
      const nonce = await requestDanmakuNonce(adminEndpoint('nonce?action=mute'), signal, true);
      if (!nonce || expected !== moderationRevision) return;
      const response = await fetch(adminEndpoint('mutes'), {
        method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ messageId: item.id, duration, nonce }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) {
        expireAdmin();
        showNotice(t('widgets.danmaku.adminExpired', '管理员登录已过期，请重新登录。'), true);
      } else if (response.ok && result.mute) {
        forgetRemoved([item.id]);
        closeModeration();
        showNotice(t('widgets.danmaku.banApplied', '已封禁。'), false);
      } else if (expected === moderationRevision) {
        moderationStatus.textContent = moderationFailureMessage(response, result);
      }
    } catch (error) {
      if (expected === moderationRevision) {
        moderationStatus.textContent = error instanceof DanmakuRequestError ? error.reason : t('widgets.danmaku.banError', '暂时无法封禁，请重试。');
      }
    } finally {
      savingMute = false;
      moderationActions.removeAttribute('data-saving');
      for (const control of [...durationButtons, ...durationInputs]) control.disabled = false;
      moderationConfirm.disabled = moderation.inert || !selectedDuration;
    }
  }

  for (const link of [accountLink, siteAccount, inputLogin].filter(Boolean)) {
    link.addEventListener('click', () => { guestMode = false; checkedAdminAt = 0; });
  }
  siteAccountAvatar?.addEventListener('load', () => {
    if (!member?.avatarTag || !siteAccountAvatar.naturalWidth) return;
    siteAccountAvatar.hidden = false;
    siteAccountLabel.hidden = true;
  });
  siteAccountAvatar?.addEventListener('error', () => {
    siteAccountAvatar.hidden = true;
    siteAccountLabel.hidden = false;
  });
  guestButton.addEventListener('click', () => {
    guestMode = true;
    loginRequired = false;
    setPostingIdentity();
    setStatus(currentMute.muted ? muteMessage() : '', currentMute.muted ? 'error' : '');
  });
  moderationClose.addEventListener('click', () => closeModeration());
  for (const button of durationButtons) {
    button.addEventListener('click', () => setModerationDuration(button.dataset.duration, button));
  }
  for (const input of durationInputs) {
    input.addEventListener('input', () => {
      const isHours = input.dataset.durationUnit === 'h';
      const valid = /^[1-9]\d*$/.test(input.value) && input.validity.valid;
      const invalid = !valid && (input.value !== '' || input.validity.badInput);
      setModerationDuration(valid ? `${input.value}${input.dataset.durationUnit}` : '', null, input);
      if (invalid) {
        input.setAttribute('aria-invalid', 'true');
        moderationStatus.textContent = isHours
          ? t('widgets.danmaku.invalidHours', '请输入 1–{max} 小时的整数。', { max: input.max })
          : t('widgets.danmaku.invalidDays', '请输入 1–{max} 天的整数。', { max: input.max });
      } else input.removeAttribute('aria-invalid');
    });
  }
  moderationConfirm.addEventListener('click', () => void submitMute());
  const moderatableChip = '.danmaku-chip:not([data-admin], [data-local-only], [data-moderation])';
  layer.addEventListener('pointerover', event => {
    if (!moderator || event.pointerType !== 'mouse') return;
    const chip = event.target.closest(moderatableChip);
    if (!chip || chip.contains(event.relatedTarget)) return;
    hoveredChip = chip;
    requestMotion();
  });
  layer.addEventListener('pointerout', event => {
    if (!hoveredChip || !hoveredChip.contains(event.target) || hoveredChip.contains(event.relatedTarget)) return;
    hoveredChip = undefined;
    requestMotion();
  });
  layer.addEventListener('click', event => {
    if (event.button !== 0 || event.target.closest('[data-community-vote-count], .danmaku-approved-link, .danmaku-answer-link') || layer.hasAttribute('data-paused')) return;
    const chip = event.target.closest('.danmaku-chip[data-likeable]');
    const flight = chip && visibleChips.get(chip.dataset.messageId);
    if (flight) void likeMessage(flight.item, flight);
  });
  function cancelModerationHold() {
    if (!moderationHold) return;
    clearTimeout(moderationHold.timer);
    moderationHold = undefined;
    requestMotion();
  }

  function installModerationGestures(region, fromHistory) {
    if (fromHistory) region.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
      const target = actionTarget(event.target, fromHistory);
      if (!target || target.node !== event.target || target.node.tabIndex < 0) return;
      event.preventDefault();
      openActionMenu(target.item, target.node, fromHistory);
    });
    region.addEventListener('contextmenu', event => {
      if (event.target.closest('.danmaku-approved-link, .danmaku-answer-link')) return;
      const target = actionTarget(event.target, fromHistory);
      if (!target) return;
      event.preventDefault();
      if (blockHeldClick) return;
      if (moderationHold?.support && event.target.closest('[data-community-vote-count]')) return;
      if (moderationHold) blockHeldClick = true;
      cancelModerationHold();
      openActionMenu(target.item, target.node, fromHistory);
    });
    region.addEventListener('pointerdown', event => {
      if (event.target.closest('.danmaku-approved-link, .danmaku-answer-link')) return;
      const count = event.target.closest('[data-community-vote-count]');
      if (event.button !== 0 || !event.isPrimary || (event.pointerType === 'mouse' && !count)) return;
      const target = actionTarget(event.target, fromHistory);
      if (!target) return;
      cancelModerationHold();
      const support = Boolean(count && !count.disabled && pendingCommunityVote(target.item.id));
      if (count && !support) return;
      const hold = { id: event.pointerId, x: event.clientX, y: event.clientY, live: !fromHistory && !support, support };
      hold.timer = setTimeout(() => {
        if (moderationHold !== hold || !target.node.isConnected || withdrawnIds.has(target.item.id) || (fromHistory && !historyIsOpen())) {
          cancelModerationHold();
          return;
        }
        blockHeldClick = true;
        cancelModerationHold();
        if (support) void submitCommunityVote(target.item, 'support');
        else openActionMenu(target.item, target.node, fromHistory);
      }, MODERATION_HOLD_MS);
      moderationHold = hold;
      if (hold.live) requestMotion();
    });
    region.addEventListener('click', event => {
      const count = event.target.closest('[data-community-vote-count]');
      if (!count || count.disabled) return;
      const target = actionTarget(count, fromHistory);
      if (target) void submitCommunityVote(target.item, 'support');
    });
  }

  document.addEventListener('pointerdown', () => { blockHeldClick = false; }, true);
  document.addEventListener('click', event => {
    if (!blockHeldClick || event.detail === 0) return;
    blockHeldClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointermove', event => {
    const hold = moderationHold;
    if (!hold || event.pointerId !== hold.id) return;
    if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > MODERATION_MOVE_PX) cancelModerationHold();
  }, { passive: true });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, event => {
      if (event.pointerId === moderationHold?.id) cancelModerationHold();
    });
  }
  historyList.addEventListener('scroll', () => {
    cancelModerationHold();
    if (actionMenuTarget?.fromHistory) closeActionMenu(false);
  }, { passive: true });
  installModerationGestures(layer, false);
  installModerationGestures(historyList, true);
  historyList.addEventListener('click', event => {
    if (event.target.closest('[data-community-vote-count], .danmaku-approved-link, .danmaku-answer-link')) return;
    const row = event.target.closest('.danmaku-history-item');
    const item = row && historyRows.get(row.dataset.messageId)?.item;
    if (item) void likeMessage(item);
  });

  function retryMessage(response, code, reason) {
    if (code === 'bot_unavailable') {
      const unavailable = BOT_UNAVAILABLE_REASONS[reason] || BOT_UNAVAILABLE_REASONS.not_ready;
      return t('widgets.danmaku.botUnavailable', '哦鲸鲸暂时无法回复：{reason}。', {
        reason: t(unavailable.key, unavailable.fallback),
      });
    }
    if (code === 'guest_bot_daily_limit') return t('widgets.danmaku.guestBotDailyLimit', '游客每天可向哦鲸鲸发起一次对话，@ 提及和引用它的回复共用额度。北京时间 00:00 重置，普通弹幕不受影响。');
    if (code === 'guest_bot_quota_unavailable') return t('widgets.danmaku.guestBotQuotaUnavailable', '暂时无法确认游客额度，这条弹幕未发送。普通弹幕仍可发送。');
    if (code === 'link_rejected') return t('widgets.danmaku.linkRejected', '链接未通过验证，没有发布。');
    if (code === 'link_unavailable') return t('widgets.danmaku.linkUnavailable', '链接验证暂不可用，没有发布。');
    if (code === 'link_busy') return t('widgets.danmaku.linkBusy', '已有链接正在验证，或队列已满。请稍后重试。');
    if (code === 'reply_unavailable') return t('widgets.danmaku.quote.sendBlocked', '原弹幕已不可用。取消引用后可继续发送。');
    if (code === 'mention_unavailable') return t('widgets.danmaku.mentionUnavailable', '提及对象已离线或改名，请重新选择。');
    if (code === 'mirror_control_only') return t('widgets.danmaku.mirrorOnly', '应急管理请通过备用机执行。');
    if (code === 'nickname') return member ? t('widgets.danmaku.nicknameAccountRejected', '这个昵称不能使用，请到控制台修改。') : t('widgets.danmaku.nicknameGuestRejected', '这个昵称不能使用，请在弹幕设置里修改。');
    if (response.status === 400) return t('widgets.danmaku.sendInvalid', '内容格式不正确，请修改后再试。');
    if (response.status === 403) return forbiddenMessage();
    if (response.status === 409 && code === 'stale_request') return t('widgets.danmaku.sendStale', '这次发送已失效，请再按一次发送。');
    if (response.status === 429) {
      if (signedIn()) return t('widgets.danmaku.sendBusy', '弹幕现在太忙，请稍后再试。');
      if (code === 'duplicate') return t('widgets.danmaku.sendDuplicate', '这条弹幕刚发过，请稍后再试。');
      return remainingSendCooldown() > 0 ? t('widgets.danmaku.sendWait', '发送太频繁，请等倒计时结束。') : t('widgets.danmaku.sendRate', '发送太频繁，请稍后再试。');
    }
    if (response.status >= 500) return t('widgets.danmaku.sendUnavailable', '弹幕暂时不可用，请稍后再试。');
    return t('widgets.danmaku.sendFailed', '发送失败（{status}），请稍后重试。', { status: response.status });
  }

  async function waitForLinkReview(token, endpoint, credentials, signal) {
    while (!signal.aborted) {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ token }), credentials, redirect: 'error', cache: 'no-store', signal,
      }).catch(error => { if (signal.aborted) throw error; });
      if (response?.status === 404) break;
      const result = response?.ok ? await response.json().catch(() => null) : null;
      if (response?.status === 200 && (result?.state === 'approved' || result?.state === 'rejected')) return result;
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    return null;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (composing || suppressImeSubmit || sendController || nextAvailability === false || remainingSendCooldown() > 0 ||
        (pageSessionLogin && !signedIn())) return;
    if (!mirrorPrimaryUnavailable && currentMute.muted && !signedIn()) return;

    const draft = input.value;
    const draftQuote = quote?.prepareSend();
    if (draftQuote && !draftQuote.ok) { setStatus(draftQuote.message, 'error'); return; }
    const draftMentions = submissionMentions();
    const text = draft.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/\s+/gu, ' ').trim();
    if (!text) {
      // A manual-review acknowledgement has already consumed its draft; keep it on repeated Submit.
      if (status.dataset.tone !== 'word-review') {
        setStatus(t('widgets.danmaku.sendEmpty', '先写点内容再发送。'), 'error');
      }
      input.focus({ preventScroll: true });
      return;
    }
    if (codePointCount(text) > MAX_CODE_POINTS) {
      setStatus(t('widgets.danmaku.sendMax', '最多 {max} 个字，请删减后再发送。', { max: MAX_CODE_POINTS }), 'error');
      input.focus({ preventScroll: true });
      return;
    }

    setStatus(t('widgets.danmaku.sending', '正在发送…'));
    sendController = new AbortController();
    form.dataset.mirrorSendInProgress = 'true';
    updateSend();
    let timeout = setTimeout(() => sendController?.abort(), 12000);
    let viaConsole = false;
    let reviewing = false;
    try {
      await refreshAdmin();
      if ((loginRequired && !mirrorPrimaryUnavailable) || (!mirrorPrimaryUnavailable && currentMute.muted && !(signedIn() && gold))) {
        setStatus(loginRequired && !mirrorPrimaryUnavailable ? t('widgets.danmaku.signInAgain', '请重新登录后再发送。') : muteMessage(), 'error');
        return;
      }
      if (nextAvailability === false || remainingSendCooldown() > 0) return;
      const consoleSend = signedIn();
      viaConsole = consoleSend;
      const senior = consoleSend && gold;
      const nonce = await requestDanmakuNonce(
        consoleSend ? adminEndpoint('nonce?action=send') : '/GTA6PC-PortTracker/api/danmaku/nonce', sendController.signal, consoleSend,
      );
      if (!nonce || nextAvailability === false) return;
      if (input.value !== draft || quote?.prepareSend() !== draftQuote ||
          JSON.stringify(submissionMentions()) !== JSON.stringify(draftMentions)) { setStatus(''); return; }
      const style = {};
      if (appearance.groupTag !== undefined) style.groupTag = appearance.groupTag;
      if (!consoleSend && appearance.nickname) style.nickname = appearance.nickname;
      const sender = consoleSend ? member : null;
      if (consoleSend) {
        style.color = preferredColor();
        const ranks = selectableRankTags();
        const automatic = automaticRankTagMode();
        const selectedTags = selectedRankTags(ranks);
        if (!automatic) style.rankTags = selectedTags;
        if (appearance.sponsorTagFollowColor !== false &&
            canFollowSponsorTagColor(selectedTags, ranks, sender?.sponsor, automatic)) {
          style.sponsorTagFollowColor = true;
        }
      }
      const response = await fetch(consoleSend ? adminEndpoint('messages') : '/GTA6PC-PortTracker/api/danmaku', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: consoleSend ? 'include' : 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({ text, nonce, ...style, ...(draftQuote?.replyToId && { replyTo: draftQuote.replyToId }),
          ...(draftMentions !== undefined && { mentions: draftMentions }) }),
        signal: sendController.signal,
      });
      const localOnly = response.status === 422;
      let posted = response.status === 201;
      let reply;
      let botReply;
      if (response.status === 202) {
        if (!consoleSend) readSendCooldown(response, 'X-Danmaku-Cooldown');
        const queued = await response.json().catch(() => null);
        if (queued?.state === 'word_blocked' || queued?.code === 'word_blocked') {
          // Accepted for manual review, not published and not a link-review ticket.
          if (!senior) {
            hasSent = true;
            connectStream();
          }
          if (input.value === draft) { input.value = ''; mentioning?.reset(); }
          quote?.sent(draftQuote);
          updateCount();
          setStatus(t('widgets.danmaku.wordReviewSubmitted', '已提交人工复核，审核通过后才会公开显示。请勿重复发送。'), 'word-review');
          return;
        }
        reviewing = true;
        if (queued?.state !== 'pending' || !/^[a-f0-9]{48}$/.test(queued.token)) throw new Error('Invalid link review');
        setStatus(t('widgets.danmaku.linkPending', '链接验证中…'));
        clearTimeout(timeout);
        timeout = setTimeout(() => sendController?.abort(), LINK_REVIEW_TIMEOUT_MS);
        const result = await waitForLinkReview(queued.token, consoleSend ? adminEndpoint('review') : '/GTA6PC-PortTracker/api/danmaku/review',
          consoleSend ? 'include' : 'same-origin', sendController.signal);
        if (result?.state !== 'approved') {
          if (result?.code === 'bot_reply_cooldown') {
            // The review ticket can outlive the cooldown that prevented publication.
            showBotReplyCooldownRejection(result.retryAfter, { allowExpired: true });
            return;
          }
          if (result?.code === 'reply_unavailable') quote?.invalidate([draftQuote?.replyToId]);
          setStatus(result ? retryMessage({ status: 503 }, result.code, result.reason) :
            t('widgets.danmaku.linkUnconfirmed', '暂时无法确认审核结果，重发前请先查看历史。'), 'error');
          return;
        }
        reply = result.message;
        botReply = result.botReply;
        posted = true;
      }
      if (!posted && !localOnly) {
        if (consoleSend && response.status === 401) {
          expireAdmin();
          return;
        }
        const problem = await response.json().catch(() => null);
        if (response.status === 429) {
          if (problem?.code === 'bot_reply_cooldown') {
            showBotReplyCooldownRejection(problem.retryAfter);
            return;
          }
          if (!consoleSend && problem?.code !== 'guest_bot_daily_limit') readSendCooldown(response, 'Retry-After');
        }
        if (problem?.code === 'reply_unavailable') quote?.invalidate([draftQuote?.replyToId]);
        if (problem?.code === 'closed') {
          setAvailability(false);
          return;
        }
        if (problem?.code === 'muted') {
          setMute({ muted: true, expiresAt: problem.expiresAt, source: problem.source }, true);
          return;
        }
        if (response.status === 403 && problem?.code === 'rank_tag_forbidden') {
          appearance.rankTags = undefined;
          rankTagsDraft = undefined;
          storageWrite(JSON.stringify(appearance), APPEARANCE_KEY);
          if (!options.inert) renderRankTagOptions(true);
          setStatus(t('widgets.danmaku.rankReset', '所选身份标签已不可用，已恢复自动。请重发，或在「样式」中重新选择。'), 'error');
          void refreshAdmin(true);
          return;
        }
        if (response.status === 403 && problem?.code === 'sponsor_color_follow_forbidden') {
          appearance.sponsorTagFollowColor = false;
          storageWrite(JSON.stringify(appearance), APPEARANCE_KEY);
          if (sponsorTagFollowCheckbox) sponsorTagFollowCheckbox.checked = false;
          if (!options.inert) paintRankTagPreview(true);
          setStatus(t('widgets.danmaku.sponsorColorReset', '当前账号无法使用共创配色跟随，已恢复默认显示。请重新发送。'), 'error');
          return;
        }
        setStatus(retryMessage(response, problem?.code, problem?.reason), 'error');
        return;
      }

      if (!consoleSend && !reviewing) readSendCooldown(response, 'X-Danmaku-Cooldown');
      if (!reviewing) {
        reply = await response.json().catch(() => null);
        if (posted) botReply = reply?.botReply;
      }
      const item = localOnly
        ? parseItem({ id: 'local-echo:' + ++localEchoId, text, createdAt: new Date().toISOString(), admin: senior, staff: sender?.staff, member: Boolean(sender), sponsor: sender?.sponsor === true, ...style, groupTag: reply?.anonymous === true ? reply.groupTag : style.groupTag, nickname: sender?.nickname ?? style.nickname, anonymous: reply?.anonymous === true })
        : parseItem(reply);
      if (posted && !senior) {
        hasSent = true;
        connectStream();
      }
      if (item) {
        markOwnItem(item);
        handleLiveItem(item, localOnly);
      }
      if (input.value === draft) { input.value = ''; mentioning?.reset(); }
      if (posted) quote?.sent(draftQuote);
      updateCount();
      if (nextAvailability !== false && !showBotReplyStatus(botReply)) {
        setStatus(item ? t('widgets.danmaku.sent', '已发送。') : t('widgets.danmaku.sentNotDisplayed', '已提交，但暂时无法显示这条弹幕。'), item ? 'success' : '');
      }
    } catch (error) {
      setStatus(reviewing ? t('widgets.danmaku.linkUnconfirmed', '暂时无法确认审核结果，重发前请先查看历史。') :
        sendFailureMessage(error, viaConsole), 'error');
    } finally {
      clearTimeout(timeout);
      sendController = undefined;
      delete form.dataset.mirrorSendInProgress;
      updateSend();
    }
  });

  window.addEventListener('mirror-primary-availability', event => {
    if (typeof event.detail?.available !== 'boolean') return;
    const unavailable = !event.detail.available;
    if (mirrorPrimaryUnavailable === unavailable) return;
    mirrorPrimaryUnavailable = unavailable;
    restartDrawerHistory();
    if (unavailable) {
      clearPendingThinking();
      setPostingIdentity(null, false, false);
    } else void refreshAdmin(true);
    renderAccountOptions();
    renderAppearanceOptions();
    updateInputGate();
    updateSend();
  });

  // Only these first-party public controls are allowed to open from a reply destination.
  const assistantDestinations = new Set(['#siteMenu', '#musicToggle', '#trafficBoard', '#danmakuToggle', '#danmakuHistoryToggle', '#danmakuOptions', '#portScoreDialog']);
  function openAssistantDestination(hash, fromReply = false) {
    if (window.location.pathname !== '/' || !assistantDestinations.has(hash)) return;
    const focus = element => { if (fromReply) element?.focus({ preventScroll: true }); };
    if (hash === '#danmakuToggle' || hash === '#danmakuHistoryToggle' || hash === '#danmakuOptions') {
      if (composer.inert) openComposer();
      if (hash === '#danmakuHistoryToggle') openHistoryDrawer();
      else if (hash === '#danmakuOptions') { closeHistoryDrawer(false); openOptions(fromReply); }
      else { closeHistoryDrawer(false); focus(input); }
    } else if (hash === '#siteMenu') {
      closeHistoryDrawer(false);
      const trigger = document.getElementById('menuToggle');
      if (trigger && !document.getElementById('siteMenu')?.open) trigger.click();
    } else if (hash === '#musicToggle') {
      closeHistoryDrawer(false);
      const trigger = document.getElementById('musicToggle');
      if (trigger && trigger.getAttribute('aria-expanded') !== 'true') trigger.click(); // The toggle opens the panel, not playback.
      focus(trigger);
    } else if (hash === '#portScoreDialog') {
      closeHistoryDrawer(false);
      const dialog = document.getElementById('portScoreDialog');
      const activate = () => {
        const trigger = document.querySelector('.port-progress-score-rules:not([hidden])');
        if (window.location.hash !== hash || !dialog || dialog.open) return true;
        if (!trigger) return false;
        trigger.click();
        return dialog.open;
      };
      if (!activate() && dialog) {
        // The score button is revealed after the public dashboard is ready.
        const trigger = document.querySelector('.port-progress-score-rules');
        if (!trigger) return;
        const observer = new MutationObserver(() => { if (activate()) observer.disconnect(); });
        observer.observe(trigger, { attributes: true, attributeFilter: ['hidden'] });
        setTimeout(() => observer.disconnect(), 4000);
      }
    } else if (hash === '#trafficBoard') {
      closeHistoryDrawer(false);
      const board = document.getElementById('trafficBoard');
      if (board?.tagName === 'DETAILS') { board.open = true; focus(board.querySelector('summary')); }
    }
  }
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest?.('a.danmaku-answer-link');
    if (!link || link.target || link.origin !== window.location.origin || link.pathname !== '/' ||
        window.location.pathname !== '/' || link.search !== window.location.search || !assistantDestinations.has(link.hash)) return;
    event.preventDefault();
    if (link.hash !== window.location.hash) history.pushState(history.state, '', link.hash);
    openAssistantDestination(link.hash, true);
  });
  const openCurrentAssistantDestination = () => {
    if (assistantDestinations.has(window.location.hash)) requestAnimationFrame(() => openAssistantDestination(window.location.hash));
  };
  window.addEventListener('hashchange', openCurrentAssistantDestination);
  window.addEventListener('port-page:change', openCurrentAssistantDestination);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openCurrentAssistantDestination, { once: true });
  else openCurrentAssistantDestination();

  updateCount();
  void refreshAdmin();
  syncComposerViewport();
  connectStream();
})();
