(() => {
  'use strict';

  const t = (key, fallback, params) => window.SiteI18n?.t(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback);

  let board = document.getElementById('trafficBoard');
  const mount = !board && document.querySelector('[data-traffic-mount]');
  if (mount) {
    // Public subpages opt in without copying the board into each HTML file.
    const template = document.createElement('template');
    template.innerHTML = `
  <details class="traffic-board" id="trafficBoard">
    <summary class="traffic-summary"><span class="traffic-dot" aria-hidden="true"></span><span class="sr-only" data-i18n="pages.home.trafficSummary">访问统计，在线人数：</span><span id="onlineCompactCount">—</span></summary>
    <div class="traffic-panel">
      <div class="traffic-head" data-i18n="pages.home.traffic">访问统计</div>
      <dl class="traffic-metrics">
        <div class="traffic-metric">
          <dt data-i18n="pages.home.trafficOnline">在线人数</dt><dd id="onlineCount">—</dd>
          <dd class="traffic-plot"><canvas data-traffic-series="online" width="240" height="32" role="img" data-i18n-aria-label="pages.home.trafficOnlineChart" aria-label="最近 6 小时在线人数"></canvas></dd>
        </div>
        <div class="traffic-metric">
          <dt data-i18n="pages.home.trafficVisits">总访问量</dt><dd id="totalVisitCount">—</dd>
          <dd class="traffic-plot"><canvas data-traffic-series="totalVisits" width="240" height="32" role="img" data-i18n-aria-label="pages.home.trafficVisitsChart" aria-label="最近 6 小时总访问量"></canvas></dd>
        </div>
      </dl>
      <div class="traffic-range" aria-hidden="true"><span data-i18n="pages.home.trafficSixHoursAgo">6 小时前</span><span data-i18n="pages.home.trafficNow">现在</span></div>
      <p class="traffic-history-note" role="status" hidden></p>
    </div>
  </details>`;
    board = template.content.firstElementChild;
    mount.append(board);
    window.SiteI18n?.apply(board);
  }
  const onlineCount = document.getElementById('onlineCount');
  const compactCount = document.getElementById('onlineCompactCount');
  const summary = board?.querySelector('summary');
  const totalVisitCount = document.getElementById('totalVisitCount');
  // Loading this script opts the page into traffic reporting. The board is optional.
  const hasBoard = Boolean(board && onlineCount && compactCount && totalVisitCount);

  const heartbeatMs = 30_000;
  const timeoutMs = 10_000;
  const formatNumber = hasBoard ? new Intl.NumberFormat(window.SiteI18n?.locale || document.documentElement.lang || undefined) : null;
  const status = hasBoard ? document.createElement('span') : null;
  if (status) {
    status.className = 'traffic-status';
    board.querySelector('.traffic-head')?.append(status);
  }
  const statusLabels = hasBoard ? {
    loading: t('widgets.traffic.loading', '连接中'),
    offline: t('widgets.traffic.offline', '离线'),
    stale: t('widgets.traffic.stale', '未能更新'),
    unavailable: t('widgets.traffic.unavailable', '暂不可用'),
  } : null;

  function setState(state, title, detail) {
    if (!hasBoard) return;
    board.dataset.state = state;
    board.title = title;
    const label = statusLabels[state] || detail || '';
    if (status.textContent !== label) status.textContent = label;
    status.hidden = !label;
  }

  function createPageId() {
    const crypto = window.crypto;
    if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto?.getRandomValues !== 'function') return null;

    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  let pageId;
  try {
    pageId = createPageId();
  } catch { /* No insecure ID fallback. */ }
  if (!pageId) {
    setState('unavailable', t('widgets.traffic.unsupported', '此浏览器无法获取访问统计。'));
    return;
  }

  const pendingVisits = [pageId];
  let inFlight = false;
  let refreshQueued = false;
  let heartbeat;
  let stream;
  let streamRetry;
  let streamRevision = 0;
  let receivedStats = false;

  function updateStats(data) {
    const { online, totalVisits, windowSeconds, scope, peerFresh } = data ?? {};
    if (!Number.isSafeInteger(online) || online < 0 ||
        !Number.isSafeInteger(totalVisits) || totalVisits < 0 ||
        !Number.isFinite(windowSeconds) || windowSeconds <= 0) throw new Error('Invalid traffic response');
    if (!hasBoard) return;

    receivedStats = true;
    const onlineText = formatNumber.format(online);
    const totalText = formatNumber.format(totalVisits);
    if (onlineCount.textContent !== onlineText) {
      onlineCount.textContent = onlineText;
      compactCount.textContent = onlineText;
    }
    if (totalVisitCount.textContent !== totalText) totalVisitCount.textContent = totalText;
    if (navigator.onLine === false) {
      markOffline();
    } else {
      const combined = scope === 'combined';
      board.dataset.scope = combined ? 'combined' : 'local';
      setState(combined && !peerFresh ? 'partial' : 'live',
        t('widgets.traffic.onlineEstimate', '按最近 {seconds} 秒的访问活动估算在线人数。', { seconds: formatNumber.format(windowSeconds) }),
        combined ? (peerFresh ? t('widgets.traffic.combined', '两站合计') : t('widgets.traffic.syncing', '两站同步中')) : '');
    }
  }

  function closeStream() {
    clearTimeout(streamRetry);
    streamRetry = undefined;
    stream?.close();
    stream = undefined;
  }

  function syncStream() {
    if (!hasBoard) return;
    if (document.hidden || navigator.onLine === false) {
      closeStream();
      return;
    }
    if (typeof EventSource !== 'function' || stream || streamRetry) return;
    const connection = new EventSource('/GTA6PC-PortTracker/api/traffic/events');
    stream = connection;
    connection.onmessage = event => {
      if (stream !== connection) return;
      try {
        updateStats(JSON.parse(event.data));
        streamRevision++;
      } catch { /* The existing heartbeat can still refresh the panel. */ }
    };
    connection.onerror = () => {
      if (stream !== connection || connection.readyState !== EventSource.CLOSED) return;
      closeStream();
      streamRetry = setTimeout(() => {
        streamRetry = undefined;
        syncStream();
      }, 20_000);
    };
  }

  function markOffline() {
    setState('offline', !receivedStats ? t('widgets.traffic.offlinePending', '网络已断开，联网后更新。') : t('widgets.traffic.offlineCached', '网络已断开，当前显示上次统计。'));
  }

  async function refresh() {
    clearTimeout(heartbeat);
    if (navigator.onLine === false) {
      markOffline();
      return;
    }
    if (document.hidden) return;
    if (inFlight) {
      refreshQueued = true;
      return;
    }

    inFlight = true;
    if (hasBoard && board.dataset.state === 'offline') setState('loading', t('widgets.traffic.refreshing', '正在更新访问统计。'));
    const startedAtRevision = streamRevision;
    const visit = pendingVisits[0];
    const postedPageId = visit ?? pageId;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const post = async () => {
        if (document.hidden || navigator.onLine === false) return;
        const response = await fetch('/GTA6PC-PortTracker/api/traffic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({ pageId: postedPageId, visit: Boolean(visit) }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Traffic request failed');
        return {
          ...await response.json(),
          scope: response.headers.get('X-Traffic-Scope'),
          peerFresh: response.headers.get('X-Traffic-Peer-State') === 'live',
        };
      };
      // Let the first tab receive the shared traffic_session cookie before another
      // tab makes its first POST. Each route still counts its own page visit.
      const locks = visit && navigator.locks;
      const payload = locks
        ? await locks.request('tracker-traffic-session', { signal: controller.signal }, post)
        : await post();
      if (!payload) return;
      if (startedAtRevision === streamRevision) updateStats(payload);
      if (visit) pendingVisits.shift();
    } catch {
      if (navigator.onLine === false) markOffline();
      else if (startedAtRevision !== streamRevision) { /* A newer push already updated the panel. */ }
      else if (!receivedStats) setState('unavailable', t('widgets.traffic.loadFailed', '暂时无法获取访问统计，稍后重试。'));
      else setState('stale', t('widgets.traffic.updateFailed', '暂时无法更新，当前显示上次统计。'));
    } finally {
      clearTimeout(timeout);
      inFlight = false;
      if (refreshQueued || (visit && pendingVisits[0] !== visit && pendingVisits.length)) {
        refreshQueued = false;
        refresh();
      } else if (!document.hidden && navigator.onLine !== false) {
        heartbeat = setTimeout(refresh, heartbeatMs);
      }
    }
  }

  if (hasBoard) {
    document.addEventListener('pointerdown', event => {
      if (board.open && !board.contains(event.target)) board.open = false;
    });
    board.addEventListener('keydown', event => {
      if (board.open && event.key === 'Escape') {
        board.open = false;
        summary?.focus({ preventScroll: true });
      }
    });
  }
  setState('loading', t('widgets.traffic.fetching', '正在获取访问统计。'));
  function onConnectionChange() {
    syncStream();
    refresh();
  }
  document.addEventListener('visibilitychange', onConnectionChange);
  window.addEventListener('online', onConnectionChange);
  window.addEventListener('offline', onConnectionChange);
  window.addEventListener('port-page:change', () => {
    try {
      const next = createPageId();
      if (!next) return;
      pageId = next;
      pendingVisits.push(next);
      refresh();
    } catch { /* Continue the current heartbeat if UUID generation fails. */ }
  });
  window.addEventListener('pagehide', closeStream);
  window.addEventListener('pageshow', syncStream);
  onConnectionChange();
})();
