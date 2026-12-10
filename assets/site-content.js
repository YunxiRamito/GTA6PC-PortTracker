function homeTranslator(window) {
  return (key, fallback, params) => window.SiteI18n?.t?.(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(params, name) ? params[name] : token) : fallback);
}

// Shared by the V5 leader panel and project cards. The ranked row supplies the evidence type.
function formatV5Benchmark(row, number, t) {
  const { benchmarkFps: lower, benchmarkFpsUpper: upper, benchmarkFpsMethod: method } = row;
  if (!Number.isFinite(lower) || lower < 0) return '';
  const fps = number.format(lower);
  if (method === 'normalized') {
    if (!Number.isFinite(upper) || upper < lower) return '';
    return t('home.port.factor.benchmarkEstimate', '{low}–{high} FPS（参考机估算）', { low: fps, high: number.format(upper) });
  }
  // Older V5 rows carried only the reference PC measurement.
  if (method !== 'direct' && !(method == null && upper == null)) return '';
  return t('home.port.factor.benchmarkFps', '{fps} FPS（原生 1080p 实测）', { fps });
}

function qqPageRange(itemCount, requestedPage, pageSize = 3) {
  const count = Number.isSafeInteger(itemCount) && itemCount > 0 ? itemCount : 0;
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 3;
  const totalPages = Math.max(1, Math.ceil(count / size));
  const page = Number.isSafeInteger(requestedPage)
    ? Math.min(totalPages, Math.max(1, requestedPage)) : 1;
  return { page, totalPages, start: (page - 1) * size, end: Math.min(count, page * size) };
}

function createGameplayProgressRenderer(document, window, signal) {
  'use strict';

  const t = homeTranslator(window);
  const localizedUrl = url => window.SiteI18n?.url?.(url) ?? url;
  const statuses = new Set(['planned', 'unknown', 'reported', 'completed', 'blocked']);
  const recordStatuses = new Set(['reported', 'completed', 'blocked']);
  const statusLabels = {
    planned: '计划中',
    unknown: '待核实',
    reported: '自述/未独立验证',
    completed: '已核实',
    blocked: '受阻',
  };
  const statusLabel = status => t('home.status.' + status, statusLabels[status]);
  const section = document.getElementById('gameplay-stages');
  const title = document.getElementById('gameplayProgressTitle');
  const defaultTitle = title ? title.textContent : '';
  const note = document.getElementById('gameplayProgressNote');
  const answer = document.getElementById('gameplayProgressAnswer');
  const count = document.getElementById('gameplayProgressCount');
  const board = document.getElementById('gameplayProgressBoard');
  const list = document.getElementById('gameplayProgressList');
  const detail = document.getElementById('gameplayProgressDetail');
  const empty = document.getElementById('gameplayProgressEmpty');
  const detailId = 'gameplayProgressDetail';
  const rows = new Map();
  const buttons = new Map();
  const exiting = new Map();
  const labelPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  // Match the longer public translation fields in api/_content-locale.js.
  const hasEditorialTranslations = window.SiteI18n?.locale === 'en' || window.SiteI18n?.locale === 'ja';
  const validText = (value, maximum, localizedMaximum = maximum) => typeof value === 'string' &&
    value.trim().length > 0 && value.length <= (hasEditorialTranslations ? localizedMaximum : maximum) && !value.includes('\0');
  let records = [];
  // undefined follows the default stage, '' keeps the panel collapsed, and an ID keeps the visitor's choice.
  let choice;
  let selectedId = null;
  let detailSignature = null;
  let hasRendered = false;
  let publishedMilestones;

  function safeHttpsSource(value) {
    if (typeof value !== 'string' || value.length > 2048 ||
        !/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function sourceLabel(url) {
    const resource = `${url.hostname}${url.pathname}`.replace(/\/$/, '') || url.hostname;
    return resource.length > 76 ? `${resource.slice(0, 75)}…` : resource;
  }

  function setText(element, value) {
    if (!element) return;
    if (element.textContent !== value) element.textContent = value;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function syncVisibility() {
    const hasRecords = rows.size > 0;
    if (board) board.hidden = !hasRecords && list.childElementCount === 0;
    if (empty) empty.hidden = hasRecords;
  }

  function canAnimate() {
    if (document.hidden || typeof window.matchMedia !== 'function') return false;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function focusList() {
    if (board) board.hidden = false;
    if (list) { list.tabIndex = -1; list.focus({ preventScroll: true }); }
  }

  function focusSection() {
    if (section) section.focus({ preventScroll: true });
    else focusList();
  }

  function orderedButtons() {
    return records.map(record => buttons.get(record.id)).filter(Boolean);
  }

  function moveFocus(event) {
    const order = orderedButtons();
    const index = order.indexOf(event.currentTarget);
    if (index === -1) return;
    const targets = {
      ArrowLeft: order[Math.max(0, index - 1)],
      ArrowRight: order[Math.min(order.length - 1, index + 1)],
      Home: order[0],
      End: order[order.length - 1],
    };
    if (!Object.hasOwn(targets, event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    targets[event.key].focus();
  }

  function createRow(record, index) {
    const row = element('li', `gameplay-progress-item is-${record.status}`);
    row.dataset.milestoneId = record.id;
    row.dataset.signature = record.signature;

    const segment = element('span', 'gameplay-progress-segment');
    segment.setAttribute('aria-hidden', 'true');

    const button = element('button', 'gameplay-progress-node');
    button.type = 'button';
    button.id = `gameplay-stage-${record.id}`;
    button.setAttribute('aria-controls', detailId);
    button.setAttribute('aria-expanded', 'false');
    button.append(
      element('span', 'gameplay-progress-index', String(index + 1).padStart(2, '0')),
      element('span', 'gameplay-progress-label', record.label),
      element('span', 'gameplay-progress-status', statusLabel(record.status)),
    );
    button.addEventListener('click', () => {
      choice = selectedId === record.id ? '' : record.id;
      applySelection(true);
    }, { signal });
    button.addEventListener('keydown', moveFocus, { signal });

    row.append(segment, button);
    buttons.set(record.id, button);
    return row;
  }

  function defaultSelection() {
    for (let index = records.length - 1; index >= 0; index -= 1) {
      if (recordStatuses.has(records[index].status)) return records[index].id;
    }
    return '';
  }

  function detailBody(record) {
    const body = element('div', `gameplay-progress-detail-body is-${record ? record.status : 'hint'}`);
    if (!record) {
      body.append(element('p', 'gameplay-progress-detail-hint', t('home.gameplay.hint', '点选阶段查看依据')));
      return body;
    }
    const heading = element('p', 'gameplay-progress-detail-stage');
    heading.append(
      element('span', 'gameplay-progress-detail-label', record.label),
      element('span', 'gameplay-progress-detail-status', statusLabel(record.status)),
    );
    body.append(heading);
    body.append(element('p', 'gameplay-progress-evidence', record.evidence || t('home.gameplay.noEvidence', '暂无公开依据。')));
    if (record.testedOn) body.append(element('p', 'gameplay-progress-tested', t('home.gameplay.testedOn', '测试对象：{target}', { target: record.testedOn })));
    if (record.verificationWarning) body.append(element('p', 'gameplay-progress-caution', record.verificationWarning));
    if (record.source) {
      const source = element('a', 'gameplay-progress-source');
      const label = sourceLabel(record.source);
      source.href = localizedUrl(record.source.href);
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = t('home.gameplay.sourceLabel', '来源：{label}', { label });
      source.title = t('home.gameplay.sourceTitle', '在新窗口查看来源：{label}', { label });
      body.append(source);
    }
    return body;
  }

  function renderDetail(fromUser) {
    const record = records.find(candidate => candidate.id === selectedId);
    const signature = record ? record.id + record.signature : '';
    if (signature === detailSignature) return;
    detailSignature = signature;
    const active = document.activeElement;
    const hadFocus = Boolean(active && active !== detail && detail.contains(active));
    const focusedHref = hadFocus && typeof active.getAttribute === 'function' ? active.getAttribute('href') : null;
    if (hadFocus) focusList();
    if (detail) detail.textContent = '';
    else return;
    const body = detailBody(record);
    if (fromUser || hasRendered) body.classList.add('is-entering');
    detail.append(body);
    detail.classList[record ? 'add' : 'remove']('is-open');
    if (record) detail.setAttribute('aria-labelledby', `gameplay-stage-${record.id}`);
    else detail.removeAttribute('aria-labelledby');
    if (!hadFocus) return;
    const link = body.querySelector('a');
    if (focusedHref && link && link.getAttribute('href') === focusedHref) link.focus({ preventScroll: true });
    else (buttons.get(selectedId) || section || list).focus({ preventScroll: true });
  }

  function applySelection(fromUser) {
    const kept = choice === '' || records.some(record => record.id === choice);
    const wanted = choice !== undefined && kept ? choice : defaultSelection();
    selectedId = records.some(record => record.id === wanted) ? wanted : '';
    for (const [id, button] of buttons) button.setAttribute('aria-expanded', String(id === selectedId));
    renderDetail(fromUser);
  }

  function removeRow(id, row, animation) {
    if (signal?.aborted) return;
    if (animation && exiting.get(id)?.animation !== animation) return;
    if (animation) exiting.delete(id);
    if (rows.get(id) === row) return;
    row.remove();
    syncVisibility();
  }

  function leaveRow(id, row, sectionWillBeEmpty) {
    const hadFocus = row.contains(document.activeElement);
    if (hadFocus) {
      if (sectionWillBeEmpty) focusSection();
      else focusList();
    }

    if (typeof row.animate !== 'function' || !canAnimate()) {
      removeRow(id, row);
      return;
    }

    let animation;
    row.inert = true;
    row.setAttribute('aria-hidden', 'true');
    row.classList.add('is-leaving');
    try {
      animation = row.animate([
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-6px)' },
      ], { duration: 180, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    } catch {
      removeRow(id, row);
      return;
    }

    if (!animation?.finished || typeof animation.finished.then !== 'function') {
      removeRow(id, row);
      return;
    }
    exiting.set(id, { row, animation });
    animation.finished.then(
      () => removeRow(id, row, animation),
      () => removeRow(id, row, animation),
    );
  }

  function announceMilestones() {
    if (typeof document.dispatchEvent !== 'function' || typeof window.CustomEvent !== 'function') return;
    const detailValue = records.map(record => ({ id: record.id, label: record.label }));
    // Kept for listeners that attach after the first poll has already rendered.
    window.PortGameplayMilestones = publishedMilestones = detailValue;
    document.dispatchEvent(new window.CustomEvent('gameplay-milestones', { detail: detailValue }));
  }

  function parse(progress) {
    const milestones = progress && Array.isArray(progress.milestones) ? progress.milestones : [];
    const parsed = [];
    const seen = new Set();
    for (const item of milestones.slice(0, 12)) {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          typeof item.id !== 'string' || item.id.length > 48 || !labelPattern.test(item.id) ||
          !validText(item.label, 24, 64) || !statuses.has(item.status) || seen.has(item.id)) continue;
      seen.add(item.id);

      const evidence = validText(item.evidence, 160, 400) ? item.evidence.trim() : '';
      const source = safeHttpsSource(item.sourceUrl);
      const claimedVerification = item.status === 'completed' || item.status === 'reported';
      const verifiedEvidence = Boolean(evidence && source);
      const status = claimedVerification && !verifiedEvidence ? 'unknown' : item.status;
      let verificationWarning = '';
      if (claimedVerification && !verifiedEvidence) {
        verificationWarning = item.status === 'completed'
          ? t('home.gameplay.missingVerifiedEvidence', '原“已核实”标记缺少有效证据或安全来源，已降级为待核实，不计入核实记录。')
          : t('home.gameplay.missingReportedEvidence', '原社区自述缺少有效证据或安全来源，已降级为待核实。');
      }
      const record = {
        id: item.id,
        label: item.label.trim(),
        status,
        evidence,
        testedOn: validText(item.testedOn, 60) ? item.testedOn.trim() : '',
        source,
        verificationWarning,
      };
      record.signature = JSON.stringify([
        record.label, record.status, record.evidence, record.testedOn, source?.href || '', record.verificationWarning,
      ]);
      parsed.push(record);
    }
    return parsed;
  }

  function summarize() {
    const verified = records.filter(record => record.status === 'completed' && record.evidence && record.source);
    const reported = records.filter(record => record.status === 'reported');
    const farthestVerified = verified[verified.length - 1];
    const farthestReported = reported[reported.length - 1];
    setText(answer, farthestVerified ? farthestVerified.label : t('home.gameplay.noneVerified', '尚无核实记录'));
    if (!records.length) {
      setText(count, t('home.gameplay.noRecords', '暂无游戏内进度记录'));
      return;
    }
    const totals = { verified: verified.length, total: records.length };
    setText(count, farthestReported
      ? t('home.gameplay.countWithReported', '已核实 {verified} / {total} · 最远自述：{label}', { ...totals, label: farthestReported.label })
      : t('home.gameplay.count', '已核实 {verified} / {total}', totals));
  }

  function render(progress) {
    if (signal?.aborted) return;
    records = parse(progress);

    const gameplayTitle = validText(progress?.title, 24, 64) ? progress.title.trim() : '';
    const gameplayNote = validText(progress?.note, 240, 600) ? progress.note.trim() : '';
    setText(title, gameplayTitle || defaultTitle);
    setText(note, gameplayNote);
    if (note) note.hidden = !gameplayNote;
    summarize();

    const nextIds = new Set(records.map(record => record.id));
    for (const [id, row] of rows) {
      if (nextIds.has(id)) continue;
      rows.delete(id);
      buttons.delete(id);
      leaveRow(id, row, nextIds.size === 0);
    }

    const orderedRows = [];
    records.forEach((record, index) => {
      const pendingExit = exiting.get(record.id);
      if (pendingExit) {
        exiting.delete(record.id);
        pendingExit.animation.cancel();
        pendingExit.row.remove();
      }

      let row = rows.get(record.id);
      const signature = `${index}:${record.signature}`;
      if (!row || row.dataset.signature !== signature) {
        const hadFocus = Boolean(row && row.contains(document.activeElement));
        if (hadFocus) focusList();
        const updated = createRow({ ...record, signature }, index);
        if (row) row.replaceWith(updated);
        row = updated;
        rows.set(record.id, row);
        if (hadFocus) buttons.get(record.id).focus({ preventScroll: true });
      }
      orderedRows.push(row);
    });

    const activeElement = document.activeElement;
    const focusedRow = orderedRows.find(row => row.contains(activeElement));
    const changesOrder = orderedRows.some((row, index) => list.children[index] !== row);
    if (focusedRow && changesOrder) focusSection();
    for (let index = 0; index < orderedRows.length; index += 1) {
      const row = orderedRows[index];
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
    }
    if (focusedRow && changesOrder && focusedRow.contains(activeElement)) {
      activeElement.focus({ preventScroll: true });
    }

    applySelection(false);
    if (records.length) setText(empty, '');
    else setText(empty, t('home.gameplay.empty', '暂无可显示的游戏内里程碑数据。'));
    syncVisibility();
    hasRendered = true;
    announceMilestones();
  }

  render.setError = function setError() {
    if (signal?.aborted) return;
    setText(answer, t('home.gameplay.failed', '暂时无法读取'));
    setText(count, t('home.gameplay.unavailable', '暂不可用'));
    setText(note, '');
    if (note) note.hidden = true;
    setText(empty, t('home.gameplay.failedNote', '暂时无法读取游戏内进度；请稍后重试。'));
    if (empty) empty.hidden = false;
    syncVisibility();
  };

  signal?.addEventListener('abort', () => {
    for (const { row, animation } of exiting.values()) {
      animation.cancel();
      row.remove();
    }
    exiting.clear();
    if (publishedMilestones && window.PortGameplayMilestones === publishedMilestones) delete window.PortGameplayMilestones;
  }, { once: true });
  return render;
}

if (typeof module === 'object' && module.exports) {
  module.exports = createGameplayProgressRenderer;
  module.exports.qqPageRange = qqPageRange;
} else (function (initHomeContent) {
  if (window.PortPage?.register) window.PortPage.register(['home'], initHomeContent);
  else {
    const start = () => initHomeContent({ signal: new AbortController().signal });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})(function (context) {
  'use strict';
  const { signal } = context;
  if (signal.aborted || !document.getElementById('siteUpdatedAt')) return;

  function listen(target, type, listener, options) {
    target?.addEventListener(type, listener, { ...options, signal });
  }

  const t = homeTranslator(window);
  const localizedUrl = url => window.SiteI18n?.url?.(url) ?? url;
  const locale = window.SiteI18n?.locale || 'zh-CN';
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const timeZone = 'Asia/Shanghai';
  const localDate = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' };
  const formatChina = locale === 'zh-CN'
    ? new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })
    : new Intl.DateTimeFormat(locale, { ...localDate, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const formatChinaDay = locale === 'zh-CN' ? null : new Intl.DateTimeFormat(locale, localDate);
  const svgNS = 'http://www.w3.org/2000/svg';
  const countdownPanel = document.querySelector('section.countdown-wrap');
  const countdownMenuLabel = document.querySelector('.menu-chapters a[href="#community-event"] strong');
  const countdownMenuText = countdownMenuLabel?.textContent;
  let appliedCountdownMenuText;
  const rendered = new Map();
  const renderGameplayProgress = createGameplayProgressRenderer(document, window, signal);
  let gameplayProgressStamp;
  let target = NaN;
  let countdownLabel = '';
  let countdownTimer;
  let countdownExit;
  let downloadsExpanded = false;
  let downloadResizeObserver;
  let busy = false;
  let timer;
  let resolveInitialLayout;
  const initialLayout = new Promise(resolve => { resolveInitialLayout = resolve; });
  window.PortInitialLayout = initialLayout;
  function finishInitialLayout() {
    resolveInitialLayout?.();
    resolveInitialLayout = undefined;
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function icon(name, classes = '') {
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', `ui-icon${classes ? ' ' + classes : ''}`);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svgNS, 'use');
    use.setAttribute('href', `/assets/ui/fluent.svg#${name}`);
    svg.append(use);
    return svg;
  }

  function link(el, value, allowMagnet = false) {
    try {
      const url = new URL(value);
      if (!url.username && !url.password && (url.protocol === 'https:' || (allowMagnet && url.protocol === 'magnet:'))) {
        el.href = localizedUrl(value);
        if (url.protocol === 'https:') {
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
        return true;
      }
    } catch { /* An invalid link is not made clickable. */ }
    el.removeAttribute('href');
    return false;
  }

  function writeDigits(id, value, animate = false) {
    const el = $(id);
    if (el.textContent === value) return;
    el.textContent = value;
    if (animate) {
      el.classList.remove('tick');
      void el.offsetWidth;
      el.classList.add('tick');
    }
  }

  function tick() {
    if (!Number.isFinite(target)) return;
    const left = Math.max(0, Math.ceil((target - Date.now()) / 1000));
    const label = left ? countdownLabel : t('home.countdown.ended', '社区所述时间已到 · 不代表已发布');
    if ($('cdLabel').textContent !== label) $('cdLabel').textContent = label;
    $('countdown').classList.toggle('ended', left === 0);
    writeDigits('cdDays', pad(Math.floor(left / 86400)));
    writeDigits('cdHours', pad(Math.floor(left / 3600) % 24));
    writeDigits('cdMins', pad(Math.floor(left / 60) % 60));
    writeDigits('cdSecs', pad(left % 60), left > 0);
  }

  function hideCountdown() {
    if (countdownPanel.hidden || countdownExit) return;
    if (countdownPanel.contains(document.activeElement)) countdownPanel.parentElement.focus({ preventScroll: true });
    countdownPanel.inert = true;
    if (document.hidden || !rendered.has('countdown') || !countdownPanel.classList.contains('is-visible') ||
        !countdownPanel.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      countdownPanel.hidden = true;
      return;
    }
    const exit = countdownPanel.animate({ opacity: [1, 0], transform: ['translateY(0)', 'translateY(8px)'] }, {
      duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)',
    });
    countdownExit = exit;
    exit.finished.then(() => {
      if (signal.aborted || countdownExit !== exit) return;
      countdownPanel.hidden = true;
      countdownExit = undefined;
    }, () => { /* Re-enabling can cancel the exit. */ });
  }

  function renderCountdown(cfg) {
    const enabled = cfg.enabled !== false;
    if (countdownMenuLabel) {
      const label = enabled ? countdownMenuText : t('home.countdown.portOnly', '移植进度');
      if (countdownMenuLabel.textContent !== label) countdownMenuLabel.textContent = label;
      appliedCountdownMenuText = label;
    }
    if (!enabled) {
      target = NaN;
      clearInterval(countdownTimer);
      countdownTimer = undefined;
      hideCountdown();
      return;
    }
    const date = new Date(cfg.target);
    if (Number.isNaN(+date)) return;
    countdownExit?.cancel();
    countdownExit = undefined;
    countdownPanel.inert = countdownPanel.hidden = false;
    target = +date;
    countdownLabel = cfg.label;
    $('cdTarget').textContent = t('home.countdown.beijingTime', '{date}（北京时间 / UTC+8）', { date: formatChina.format(date) });
    $('cdUtc').textContent = `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    $('cdMeta').hidden = false;
    $('cdSource').textContent = cfg.source;
    $('cdSource').hidden = !cfg.source;
    renderCountdownActions(cfg);
    tick();
    countdownTimer ??= setInterval(tick, 1000);
  }

  function renderCountdownActions(cfg) {
    const actions = $('cdActions');
    const focused = actions.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
    const buttons = Array.isArray(cfg.buttons) ? cfg.buttons.slice(0, 3) : [{ label: t('home.countdown.cyberleek', 'Cyberleek 官网'), url: cfg.officialUrl }];
    const links = [];
    for (const item of buttons) {
      if (typeof item?.label !== 'string' || !item.label.trim()) continue;
      const anchor = node('a', 'cd-official');
      if (!link(anchor, item.url)) continue;
      anchor.append(node('span', '', item.label), icon('arrow-up-right'));
      links.push(anchor);
    }
    actions.replaceChildren(...links);
    actions.hidden = actions.inert = !links.length;
    if (focused) {
      const next = links.find(anchor => anchor.getAttribute('href') === focused);
      (next || countdownPanel.parentElement).focus({ preventScroll: true });
    }
  }

  const playabilityLabels = new Map([
    ['unplayable', t('home.playability.unplayable', '不能玩')],
    ['unstable', t('home.playability.unstable', '能进入游戏，运行不稳定')],
    ['playable', t('home.playability.playable', '可以畅玩')],
  ]);

  function showPlayability(playability, fallback = t('home.playability.unknown', '可玩情况待核对。')) {
    const label = playabilityLabels.get(playability?.status);
    const summary = typeof playability?.summary === 'string' ? playability.summary.trim() : '';
    // The saved summary is the verdict. The status sets the indicator and supplies a fallback.
    const answer = summary || label;

    const copy = $('routePlayabilitySummary');
    if (!copy) return;
    $('routePlayability')?.setAttribute('data-status', label ? playability.status : 'neutral');
    if (copy.textContent !== (answer || fallback)) copy.textContent = answer || fallback;
  }

  function alignInitialHeroAnchor() {
    const anchor = window.location?.hash;
    if (anchor !== '#port-progress' && anchor !== '#qqMenu') return;
    const section = $(anchor.slice(1));
    const heroContent = section?.closest('.hero-opening-content');
    const nav = document.querySelector('.site-nav');
    if (!heroContent || !nav) return;

    // The centered hero can move after the browser scrolls to the fragment.
    // Correct its position during initial loading until the visitor interacts.
    const listeners = new AbortController();
    let frame = 0;
    const queue = () => {
      if (frame || signal.aborted || listeners.signal.aborted) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (signal.aborted || listeners.signal.aborted || window.location.hash !== anchor) return;
        if (anchor === '#qqMenu' && !section.open) return;
        const offset = anchor === '#qqMenu'
          ? (nav.closest('[data-site-topbar]') || nav).getBoundingClientRect().bottom + 12 : nav.offsetHeight + 10;
        const top = section.getBoundingClientRect().top;
        if (top < offset - 1 || top >= window.innerHeight) {
          window.scrollTo({ top: window.scrollY + top - offset, behavior: 'instant' });
        }
      });
    };
    const observer = window.ResizeObserver ? new window.ResizeObserver(queue) : null;
    observer?.observe(heroContent);
    observer?.observe(section);
    const stop = () => {
      signal.removeEventListener('abort', stop);
      listeners.abort();
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(deadline);
    };
    const deadline = window.setTimeout(stop, 25_000);
    signal.addEventListener('abort', stop, { once: true });
    const options = { passive: true, signal: listeners.signal };
    for (const event of ['hashchange', 'pointerdown', 'wheel', 'touchstart', 'keydown']) {
      window.addEventListener(event, stop, options);
    }
    window.addEventListener('pageshow', queue, options);
    initialLayout.then(queue);
  }

  function renderRoadmap({ playability, gameplayProgress } = {}) {
    showPlayability(playability);
    const section = $('gameplay-stages');
    if (!section || !$('gameplayProgressList')) return;
    const stamp = JSON.stringify(gameplayProgress);
    if (stamp === gameplayProgressStamp) return;
    const configured = gameplayProgress !== undefined;
    if (!configured && section.contains(document.activeElement)) $('port-progress')?.focus({ preventScroll: true });
    section.hidden = !configured;
    renderGameplayProgress(gameplayProgress);
    gameplayProgressStamp = stamp;
  }

  function downloadRowLimit(forceMeasure = false) {
    // The resize callback belongs to one mounted grid.
    if (!downloadList || downloadList !== $('downloadList')) return;
    const entries = [...downloadList.children];

    let rowLimit = Number(downloadList.dataset.rowLimit) || 0;
    if (forceMeasure || !rowLimit) {
      // Measure only the compact layout. Expanding all rows needs no layout read.
      entries.forEach(entry => { if (entry.hidden) entry.hidden = false; });
      const firstRowTop = entries[0]?.getBoundingClientRect().top;
      const columns = firstRowTop === undefined ? 0
        : entries.filter(entry => entry.getBoundingClientRect().top === firstRowTop).length;
      rowLimit = columns * 3;
      downloadList.dataset.rowLimit = String(rowLimit);
    }
    const active = document.activeElement;
    const focusedOverflow = !downloadsExpanded && entries.some((entry, index) => index >= rowLimit && entry.contains(active));
    entries.forEach((entry, index) => {
      const hidden = !downloadsExpanded && index >= rowLimit;
      if (entry.hidden !== hidden) entry.hidden = hidden;
    });

    const toggle = $('downloadToggle');
    toggle.hidden = entries.length <= rowLimit;
    if (focusedOverflow && !toggle.hidden) toggle.focus({ preventScroll: true });
    toggle.setAttribute('aria-expanded', String(downloadsExpanded));
    const label = $('downloadToggleLabel');
    const text = downloadsExpanded
      ? t('home.downloads.collapse', '收起')
      : t('home.downloads.expand', '展开全部（{count}）', { count: entries.length });
    if (label.textContent !== text) label.textContent = text;
    return rowLimit;
  }

  const downloadList = $('downloadList');

  function renderDownloads(data) {
    if (window.SiteI18n?.locale === 'en' || !downloadList) return;
    const list = downloadList;
    const existing = new Map([...list.querySelectorAll('.download-entry')].map(el => [el.dataset.key, el.open]));
    const active = list.contains(document.activeElement) ? document.activeElement : null;
    const activeKey = active?.closest('.download-entry')?.dataset.key;
    const activeHref = active?.getAttribute('href');
    const items = data.items.map((item, index) => {
      const key = `${index}:${item.title}`;
      const channels = Array.isArray(item.channels) ? item.channels : [{
        label: item.url?.startsWith('magnet:') ? t('home.downloads.magnet', '磁力链接') : t('home.downloads.resource', '下载资源'), url: item.url,
      }];
      const channelList = node('ul', 'download-channel-list');
      channelList.setAttribute('aria-label', t('home.downloads.channels', '下载渠道'));
      for (const channel of channels) {
        if (typeof channel?.label !== 'string' || !channel.label.trim()) continue;
        const anchor = node('a', 'download-channel');
        if (!link(anchor, channel.url, true)) continue;
        anchor.append(node('span', '', channel.label), icon('arrow-down'));
        const row = node('li');
        row.append(anchor);
        channelList.append(row);
      }
      if (!channelList.childElementCount) return null;
      const entry = node('details', 'download-entry');
      entry.dataset.key = key;
      entry.open = existing.has(key) ? existing.get(key) : false;
      const trigger = node('summary', 'download-card');
      const mark = node('span', 'download-card-icon');
      mark.append(icon('arrow-down'));
      const description = typeof item.description === 'string' ? item.description.trim() : '';
      const copy = node('span', description ? 'download-card-copy has-description' : 'download-card-copy');
      copy.append(node('strong', '', item.title));
      if (description) copy.append(node('span', 'download-card-description', description));
      copy.append(node('span', 'download-card-action download-card-hint', t('home.downloads.chooseChannel', '选择下载渠道')));
      trigger.append(mark, copy, icon('chevron-down', 'download-card-arrow'));
      entry.append(trigger, channelList);
      return entry;
    }).filter(Boolean);
    list.replaceChildren(...items);
    delete list.dataset.rowLimit;
    if (!items.length) downloadsExpanded = false;
    list.dataset.expanded = String(downloadsExpanded);
    list.hidden = !items.length;
    downloadRowLimit();
    if (activeKey) {
      const entry = items.find(item => item.dataset.key === activeKey);
      const channel = activeHref && entry && [...entry.querySelectorAll('.download-channel')].find(anchor => anchor.getAttribute('href') === activeHref);
      (channel || entry?.querySelector('summary') || $('downloads')).focus({ preventScroll: true });
    }
    $('downloadNote').textContent = items.length ? (data.note || '') : t('home.downloads.empty', '暂无下载条目。');
    $('downloadNote').hidden = !$('downloadNote').textContent;
    downloadResizeObserver?.disconnect();
    downloadResizeObserver = undefined;
    if (window.ResizeObserver && items.length) {
      downloadResizeObserver = new ResizeObserver(() => downloadRowLimit(true));
      downloadResizeObserver.observe(list);
    }
  }

  function toggleDownloads() {
    const list = downloadList;
    downloadsExpanded = !downloadsExpanded;
    list.dataset.expanded = String(downloadsExpanded);

    downloadRowLimit();
  }
  $('downloadToggle')?.addEventListener('click', toggleDownloads);

  function groupAvatar(group) {
    const img = node('img', 'qq-group-avatar');
    const fallback = '/GTA6PC-PortTracker/assets/qq-logo.png';
    const auto = /^\d{5,15}$/.test(group.number) ? `https://p.qlogo.cn/gh/${group.number}/${group.number}/100` : fallback;
    const custom = typeof group.avatar === 'string' && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(group.avatar);
    img.alt = '';
    img.width = img.height = 26;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    listen(img, 'error', () => {
      const src = img.getAttribute('src');
      if (src === fallback) return;
      img.src = src === auto ? fallback : auto;
    });
    img.src = custom ? group.avatar : auto;
    return img;
  }

  const qqGroupTtlMs = 20 * 60_000;
  const qqNearFullPercent = 98;
  let qqGroupExpiryTimer;
  const qqMenu = $('qqMenu');
  const qqPopover = $('qqGroup');
  const qqTopbar = document.querySelector('[data-site-topbar]');
  function positionQQPopover() {
    if (!qqMenu.open) return;
    const trigger = qqMenu.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const topbarBottom = qqTopbar?.getBoundingClientRect().bottom ?? 0;
    const top = Math.max(viewportTop, topbarBottom) + 12;
    const bottom = viewportTop + (viewport?.height ?? window.innerHeight) - 12;
    // Keep the disclosure open when the page scrolls the anchor offscreen.
    if (trigger.bottom <= top || trigger.top >= bottom) return;
    const above = trigger.top - top - 9;
    const below = bottom - trigger.bottom - 9;
    qqPopover.dataset.placement = above >= below ? 'above' : 'below';
    qqPopover.style.setProperty('--qq-menu-height', `${Math.max(above, below, 0)}px`);
  }
  if (qqMenu && qqPopover) {
    listen(qqMenu, 'toggle', positionQQPopover);
    listen(window, 'resize', positionQQPopover);
    listen(window, 'scroll', positionQQPopover, { passive: true });
    listen(window.visualViewport, 'resize', positionQQPopover);
    listen(window.visualViewport, 'scroll', positionQQPopover, { passive: true });
    if (qqTopbar && window.ResizeObserver) {
      const observer = new window.ResizeObserver(positionQQPopover);
      observer.observe(qqTopbar);
      signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    }
    positionQQPopover();
  }

  function renderCommunity(data, responseTime, receivedAt) {
    const list = $('qqGroupList');
    if (!list || !qqMenu || !qqPopover || !Array.isArray(data?.groups)) return;
    receivedAt ??= performance.now();
    clearTimeout(qqGroupExpiryTimer);
    const now = responseTime + performance.now() - receivedAt;
    let nextExpiry = Infinity;
    const freshGroups = data.groups.map(group => {
      const { occupancy, ...base } = group;
      const expiresAt = Date.parse(occupancy?.observedAt) + qqGroupTtlMs;
      if (!Number.isFinite(expiresAt) || expiresAt <= now) return base;
      nextExpiry = Math.min(nextExpiry, expiresAt);
      return group;
    });
    // Expire a cached count even if the browser loses its connection to the site.
    if (Number.isFinite(nextExpiry)) {
      qqGroupExpiryTimer = setTimeout(() => renderCommunity(data, responseTime, receivedAt), Math.ceil(nextExpiry - now));
    }
    const stamp = JSON.stringify(freshGroups, (property, value) => property === 'observedAt' ? undefined : value);
    if (stamp === rendered.get('community')) return;
    rendered.set('community', stamp);

    const scrollTop = qqPopover.scrollTop;
    const focusedGroup = list.contains(document.activeElement)
      ? document.activeElement.closest('.qq-group-row')?.dataset.groupNumber : undefined;
    const groups = freshGroups.map(group => {
      const count = group.occupancy?.memberCount;
      const capacity = group.capacity;
      const hasCount = Number.isSafeInteger(count) && count >= 0;
      const hasCapacity = Number.isSafeInteger(capacity) && capacity > 0;
      const occupancy = hasCount && hasCapacity ? count * 100 / capacity : null;
      const full = occupancy !== null && occupancy >= 100;
      const status = occupancy === null ? null : occupancy >= qqNearFullPercent
        ? ['full', full ? t('home.qq.full', '满') : t('home.qq.nearFull', '满', { percent: qqNearFullPercent }),
          full ? t('home.qq.atCapacity', '已达群容量') : t('home.qq.nearCapacity', '即将满员')]
        : occupancy >= 75 ? ['busy', t('home.qq.busy', '爆'), t('home.qq.busyDescription', '群人数达到容量的 75%')]
        : occupancy < 20 ? ['available', t('home.qq.available', '空'), t('home.qq.availableDescription', '群人数低于容量的 20%')] : null;
      const li = node('li', 'qq-group-row');
      li.dataset.groupNumber = group.number;
      const info = node('span', 'qq-group-info');
      const number = node('span', 'qq-group-number');
      number.append(groupAvatar(group), node('span', '', group.number));
      info.append(node('strong', '', group.name), number);
      li.append(info);
      if (hasCount) {
        const details = node('span', 'qq-group-occupancy');
        const people = node('span', 'qq-group-count', hasCapacity
          ? t('home.qq.countWithCapacity', '{count} / {capacity} 人', { count, capacity })
          : t('home.qq.count', '当前 {count} 人', { count }));
        details.append(people);
        if (status) {
          const [level, label, description] = status;
          const badge = node('span', `qq-group-status is-${level}`, label);
          badge.title = description;
          badge.setAttribute('aria-label', description);
          details.append(badge);
        }
        li.append(details);
      }
      const join = node(full ? 'button' : 'a', 'qq-join', t('home.qq.join', '加入'));
      if (full) {
        join.type = 'button';
        join.disabled = true;
        join.title = t('home.qq.groupFull', '群已满');
      } else if (!link(join, group.url)) return null;
      const groupLabel = { name: group.name, number: group.number };
      join.setAttribute('aria-label', full ? t('home.qq.joinFullLabel', '加入 QQ {name} {number}（已满）', groupLabel) :
        t('home.qq.joinLabel', '加入 QQ {name} {number}', groupLabel));
      li.append(join);
      return li;
    }).filter(Boolean);
    list.replaceChildren(...groups);
    list.hidden = !groups.length;
    $('qqGroupNote').textContent = t('home.qq.empty', '暂无可显示的群聊。');
    $('qqGroupNote').hidden = groups.length > 0;
    if (focusedGroup) {
      const next = groups.find(row => row.dataset.groupNumber === focusedGroup)?.querySelector('a.qq-join');
      (next || qqMenu.querySelector('summary'))?.focus({ preventScroll: true });
    }
    positionQQPopover();
    qqPopover.scrollTop = scrollTop;
  }

  const renderers = { countdown: renderCountdown, roadmap: renderRoadmap, downloads: renderDownloads, community: renderCommunity };

  // ---- Port progress renderer (homepage total-progress block) ----
  const portScoreApi = window.PortScore;
  const scoreDialog = $('portScoreDialog');
  const scoreRuleTriggers = [...document.querySelectorAll('.port-score-trigger[aria-controls="portScoreDialog"]')];
  const chipBox = $('portProgressAvatars');
  const subscorePanel = $('portProgressSubscores');
  const subscoreNumber = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 1 });
  let scoreRulesProgress;
  let scoreRulesOpener;
  let chipsSignature;

  function setProgressValue(track, fill, score) {
    if (score === null) {
      track.removeAttribute('aria-valuenow');
      fill.style.removeProperty('--w');
    } else {
      const value = String(score);
      if (track.getAttribute('aria-valuenow') !== value) {
        track.setAttribute('aria-valuenow', value);
        fill.style.setProperty('--w', value + '%');
      }
    }
  }

  function progressMilestones(progress) {
    const labels = progress && progress.labels && typeof progress.labels === 'object' ? progress.labels : {};
    const source = Array.isArray(progress?.milestones) && progress.milestones.length
      ? progress.milestones
      : (Array.isArray(portScoreApi?.MILESTONES) ? portScoreApi.MILESTONES : []);
    const result = [];
    const seen = new Set();
    source.slice(0, 16).forEach((item, index) => {
      const key = typeof item?.key === 'string' ? item.key.trim() : (typeof item?.id === 'string' ? item.id.trim() : '');
      if (!key || seen.has(key)) return;
      const label = typeof item?.label === 'string' && item.label.trim()
        ? item.label.trim()
        : (typeof labels[key] === 'string' && labels[key].trim() ? labels[key].trim() : key);
      const at = Number.isFinite(Number(item?.at)) ? Math.min(100, Math.max(0, Number(item.at)))
        : source.length > 1 ? (index / (source.length - 1)) * 100 : 0;
      seen.add(key);
      result.push({ key, label, at });
    });

    const isRendered = item => /render|渲染/i.test(item.key) || /render|渲染/i.test(item.label);
    if (!result.some(isRendered)) {
      const before = result.find(item => item.key === 'ingame');
      const after = result.find(item => item.key === 'fps30' || /30/.test(item.key));
      if (before && after && after.at > before.at) {
        result.push({ key: 'rendered', label: '完全渲染', at: before.at + (after.at - before.at) / 2 });
      }
    }
    return result.sort((a, b) => a.at - b.at)
      .map(item => ({ ...item, label: builtinMilestoneLabel(item.key, item.label, progress?.modelVersion) }));
  }

  function builtinMilestoneLabel(key, label, version) {
    // Keep the end label correct even if API and static assets roll out at different times.
    if (key === 'menu' && label === '主菜单') return t('home.port.stage.mainMenu', label);
    if (key === 'stable') {
      if (label === '稳定游玩') return t('home.port.stage.stableGameplay', label);
      if (['stable', '画面与帧率达标', '完整可玩'].includes(label)) {
        const qualityTarget = (Number.isFinite(version) && version >= 5) || (version !== 4 && label === '画面与帧率达标');
        return qualityTarget ? t('home.port.stage.qualityTarget', '画面与帧率达标') : t('home.port.stage.stable', '完整可玩');
      }
    }
    const builtin = key === 'rendered' ? '完全渲染' : portScoreApi?.MILESTONES?.find(item => item.key === key)?.label;
    // The built-in names can arrive from the score library or in the API payload.
    return builtin && (label === builtin || label === key) ? t('home.port.stage.' + key, label) : label;
  }

  function milestoneByKey(milestones, key) {
    if (!key) return null;
    return milestones.find(item => item.key === key) ||
      milestones.find(item => /render|渲染/i.test(item.key) && /render|渲染/i.test(String(key))) || null;
  }

  function mobileMilestoneKeys(milestones) {
    const middle = milestoneByKey(milestones, 'prison') || milestoneByKey(milestones, 'ingame') ||
      milestones[Math.floor(milestones.length / 2)];
    return new Set([milestones[0]?.key, middle?.key, milestones.at(-1)?.key]);
  }

  function chartMilestoneLabel(milestone) {
    if (locale !== 'en' && locale !== 'ja') return milestone.label;
    if (milestone.key === 'stable' && milestone.label === t('home.port.stage.qualityTarget', '画面与帧率达标')) {
      return t('home.port.stage.qualityTargetShort', '画面与帧率达标');
    }
    const original = portScoreApi?.MILESTONES?.find(item => item.key === milestone.key)?.label;
    const builtins = [original];
    if (milestone.key === 'menu') builtins.push('主菜单');
    if (milestone.key === 'stable') builtins.push('稳定游玩', '完整可玩');
    if (milestone.key === 'rendered') builtins.push('完全渲染');
    if (!builtins.some(label => label &&
      (milestone.label === label || milestone.label === builtinMilestoneLabel(milestone.key, label)))) return milestone.label;

    const compact = {
      groundwork: ['Prep', '基盤'], loads: ['Load', '読込'], boots: ['1st frame', '初描画'],
      menu: ['Menu', 'メニュー'], ingame: ['In-game', 'ゲーム内'], prison: ['Prologue', '序章'],
      rendered: ['Rendered', '描画済'], stable: ['Playable', 'プレイ可'],
    }[milestone.key];
    return compact?.[locale === 'en' ? 0 : 1] || milestone.label;
  }

  function renderScoreRules(progress) {
    const milestones = progressMilestones(progress);
    const first = milestones[0];
    const end = milestoneByKey(milestones, 'stable') || milestones.at(-1);
    const prison = milestoneByKey(milestones, 'prison');
    const split = prison || milestoneByKey(milestones, 'ingame');
    const stages = split ? milestones.filter(m => m.at <= split.at) : milestones;
    const version = progress?.modelVersion ?? portScoreApi?.MODEL_VERSION;
    const isV5 = Number.isFinite(version) && version >= 5;
    const localRules = version === portScoreApi?.MODEL_VERSION ? portScoreApi : undefined;
    const weights = progress?.factorWeights ?? localRules?.FACTOR_WEIGHTS;
    const curve = progress?.fpsCurve ?? localRules?.FPS_CURVE;
    const fps = (Array.isArray(curve) ? curve : []).filter(pair =>
      Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]));
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
    const versionLabel = $('portScoreDialogVersion');
    versionLabel.hidden = !Number.isFinite(version);
    versionLabel.textContent = versionLabel.hidden ? '' : `v${version}`;

    function scoreRow(label, value) {
      const row = node('li');
      row.append(node('span', '', label), node('b', '', value));
      return row;
    }

    function weightRows(weights, labels) {
      return labels.filter(([key]) => Number.isFinite(weights?.[key]))
        .map(([key, label]) => scoreRow(label, percent.format(weights[key])));
    }

    const factorLabels = isV5 ? [
      ['quality', t('home.scoreRules.v5.quality', '质量分')],
      ['stability', t('home.port.factor.stability', '稳定性')],
    ] : Object.entries({ performance: '性能', rendering: '渲染', stability: '稳定性', completeness: '完整性' })
      .map(([key, label]) => [key, t(`home.port.factor.${key}`, label)]);
    const factors = weightRows(weights, factorLabels);
    const quality = isV5 ? weightRows(progress?.qualityWeights ?? localRules?.QUALITY_WEIGHTS, [
      ['bottleneck', t('home.scoreRules.v5.bottleneck', '画面与帧率中较低的分数')],
      ['rendering', t('home.port.factor.renderingScore', '画面分')],
      ['performance', t('home.port.factor.performanceScore', '帧率分')],
    ]) : [];
    const showFps = fps.length > 0 && (isV5 || Number.isFinite(weights?.performance));

    $('portScoreStageSection').hidden = !stages.length;
    $('portScoreStageRange').textContent = first && split ? `${first.at}–${split.at}%` : '';
    $('portScoreStages').replaceChildren(...stages.map(m => scoreRow(m.label, `${m.at}%`)));
    $('portScoreFactorSection').hidden = !factors.length && !quality.length && !showFps;
    $('portScoreFactorRange').textContent = split && end ? `${split.at}–${end.at}%` : '';
    const factorHeading = $('portScoreFactorsLabel');
    if (factorHeading) factorHeading.textContent = isV5 ? t('home.scoreRules.v5.factors', '后半段权重')
      : t('home.scoreRules.factors', '质量因素权重');
    $('portScoreFactors').replaceChildren(...factors);
    const qualitySection = $('portScoreQualitySection');
    if (qualitySection) {
      qualitySection.hidden = !quality.length;
      $('portScoreQualityWeights').replaceChildren(...quality);
    }

    const fpsTable = $('portScoreFps');
    fpsTable.hidden = !showFps;
    const fpsCaption = $('portScoreFpsCaption');
    if (fpsCaption) fpsCaption.textContent = isV5 ? t('home.scoreRules.v5.fps', 'FPS 换算（档间线性插值，90 FPS 起满分）')
      : t('home.scoreRules.fps', 'FPS 换算（仅计入性能分）');
    fpsTable.tBodies[0].replaceChildren(...fps.map(([frames, score]) => {
      const row = node('tr');
      const heading = node('th', '', `${frames} FPS`);
      heading.scope = 'row';
      row.append(heading, node('td', '', t('home.scoreRules.points', '{score} 分', { score })));
      return row;
    }));
    const v5Notes = $('portScoreV5Notes');
    if (v5Notes) v5Notes.hidden = !isV5;
    const note = $('portScoreDialogNote');
    note.hidden = isV5 || !prison;
    note.textContent = note.hidden ? '' : t('home.scoreRules.noteWithThreshold', '超过 {threshold} 后，项目阶段名称只标注证据，不增加分数。内存占用不单独计分。',
      { threshold: `${prison.at}%` });
    $('portScoreDialogEmpty').hidden = Boolean(stages.length || factors.length || quality.length || showFps);
  }

  function scoreRulesFallback(trigger) {
    return trigger?.closest('.hero-opening-progress') ? $('communityRatingBoardTitle') : $('gameplay-progress');
  }

  function initScoreRules() {
    if (typeof scoreDialog?.showModal !== 'function') return;
    const close = $('portScoreDialogClose');
    if (!close || !scoreRuleTriggers.length) return;
    window.SiteI18n?.apply?.(scoreDialog);
    for (const trigger of scoreRuleTriggers) {
      window.SiteI18n?.apply?.(trigger);
      listen(trigger, 'click', () => {
        if (trigger.hidden || scoreDialog.open) return;
        renderScoreRules(scoreRulesProgress);
        scoreRulesOpener = trigger;
        scoreDialog.showModal();
        close.focus({ preventScroll: true });
        scoreDialog.querySelector('.port-score-dialog-body').scrollTop = 0;
      });
    }
    listen(close, 'click', () => scoreDialog.close());
    listen(scoreDialog, 'close', () => {
      const opener = scoreRulesOpener;
      scoreRulesOpener = undefined;
      if (signal.aborted || !opener) return;
      const target = opener.hidden ? scoreRulesFallback(opener) : opener;
      target?.focus({ preventScroll: true });
    });
  }

  function leaderRepoName(dashboardData, progress) {
    const leaderId = progress?.leaderId;
    if (!leaderId) return '';
    const candidates = [
      ...(Array.isArray(dashboardData?.projects) ? dashboardData.projects : []),
      ...(Array.isArray(dashboardData?.privateRepositories) ? dashboardData.privateRepositories : []),
      ...(dashboardData?.communityBuild ? [dashboardData.communityBuild] : []),
    ];
    const project = candidates.find(item => item?.id === leaderId)
      || (leaderId === 'community-build' ? candidates.find(item => item?.id === 'private-repo-cgbj' || item?.slug === 'cgbj') : null);
    return typeof project?.repo === 'string' ? project.repo.trim() : '';
  }

  function renderHomeProgress(progress, score, dashboardData) {
    const number = $('homeProgressScore');
    const meter = $('homeProgressMeter');
    const fill = $('homeProgressFill');
    const empty = $('homeProgressEmpty');
    const leader = $('homeProgressLeader');
    const project = $('homeProgressProject');
    if (!number || !meter || !fill || !empty || !leader || !project) return;

    const scoreText = score === null ? '—' : score.toFixed(1) + '%';
    if (number.textContent !== scoreText) number.textContent = scoreText;
    setProgressValue(meter, fill, score);
    meter.hidden = score === null;
    empty.hidden = score !== null;

    const projectName = score !== null ? leaderRepoName(dashboardData, progress) : '';
    if (score !== null) {
      const basis = projectName ? t('home.port.basisNamed', '总进度取自领先项目 {project} 的移植评分', { project: projectName })
        : t('home.port.basis', '总进度取自领先项目的移植评分');
      meter.title = basis;
      meter.setAttribute('aria-valuetext', t('home.port.valueText', '{score}，{basis}', { score: scoreText, basis }));
    } else {
      meter.removeAttribute('title');
      meter.removeAttribute('aria-valuetext');
    }
    const hadFocus = document.activeElement === project;
    if (project.textContent !== projectName) project.textContent = projectName;
    leader.hidden = !projectName;
    if (hadFocus && leader.hidden) $('communityRatingBoardTitle')?.focus({ preventScroll: true });
  }

  function renderSubscore(part, score, detailText, isBottleneck) {
    const prefix = `portProgress${part}`;
    const track = $(prefix + 'Track');
    const value = $(prefix + 'Value');
    const detailId = prefix + 'Detail';
    const detail = $(detailId);
    const known = score !== null;
    const formatted = known ? subscoreNumber.format(score) : '';
    setProgressValue(track, $(prefix + 'Fill'), score);
    value.hidden = !known;
    value.textContent = known ? `${formatted}/100` : '';
    detail.hidden = !detailText;
    detail.textContent = detailText;
    $(prefix + 'Subscore').classList.toggle('is-bottleneck', isBottleneck);
    if (known) {
      track.removeAttribute('aria-hidden');
      track.setAttribute('aria-valuetext', t('home.port.subscore.value', '{score} 分，满分 100 分', { score: formatted }));
    } else {
      track.setAttribute('aria-hidden', 'true');
      track.removeAttribute('aria-valuetext');
    }
    if (known && detailText) track.setAttribute('aria-describedby', detailId);
    else track.removeAttribute('aria-describedby');
  }

  function renderPortSubscores(progress, ranked) {
    if (!subscorePanel) return;
    const leader = Number.isFinite(progress?.modelVersion) && progress.modelVersion >= 5 && progress.leaderId
      ? ranked.find(row => row?.id === progress.leaderId) : null;
    const reached = leader?.reached;
    const advertisedStage = progress?.leaderReached;
    const isPostGate = stage => stage === 'prison' || stage === 'stable';
    if (!leader || progress.score < 50 || !isPostGate(reached ?? advertisedStage) ||
        (advertisedStage != null && !isPostGate(advertisedStage))) {
      subscorePanel.hidden = true;
      subscorePanel.setAttribute('aria-hidden', 'true');
      return;
    }

    const validScore = value => Number.isFinite(value) && value >= 0 && value <= 100;
    const rendering = validScore(leader.factors?.rendering) ? leader.factors.rendering : null;
    const benchmark = formatV5Benchmark(leader, subscoreNumber, t);
    const performance = benchmark && validScore(leader.factors?.performance) ? leader.factors.performance : null;
    const comparable = rendering !== null && performance !== null;
    const lowerRendering = comparable && rendering < performance;
    const lowerPerformance = comparable && performance < rendering;
    renderSubscore('Rendering', rendering, rendering === null ? t('home.port.factor.renderingPending', '画面待核实') : '', lowerRendering);
    renderSubscore('Performance', performance, performance === null ? t('home.port.factor.benchmarkPending', '参考机待测') : benchmark, lowerPerformance);

    const note = $('portProgressSubscoreNote');
    note.hidden = !lowerRendering && !lowerPerformance;
    if (!note.hidden) {
      const factor = lowerRendering ? t('home.port.factor.renderingScore', '画面分') : t('home.port.factor.performanceScore', '帧率分');
      const tiedDisplay = subscoreNumber.format(rendering) === subscoreNumber.format(performance);
      note.textContent = t(tiedDisplay ? 'home.port.subscore.slightBottleneck' : 'home.port.subscore.bottleneck',
        tiedDisplay ? '{factor}略低' : '短板：{factor}', { factor });
    }
    subscorePanel.removeAttribute('aria-hidden');
    subscorePanel.hidden = false;
  }

  function renderPortProgress(dashboardData) {
    if (signal.aborted) return;
    const progress = dashboardData?.progress;
    const ranked = Array.isArray(progress?.ranked) ? progress.ranked : [];
    const score = ranked.length && Number.isFinite(progress.score) && progress.score >= 0 && progress.score <= 100
      ? progress.score : null;
    const hasData = score !== null;
    scoreRulesProgress = progress;
    if (hasData && scoreDialog?.open) renderScoreRules(progress);
    renderHomeProgress(progress, score, dashboardData);
    renderPortSubscores(progress, hasData ? ranked : []);

    const ppSection = $('gameplay-progress');
    const ppEmpty = $('portProgressEmpty');
    const ppBarWrap = $('portProgressBarWrap');
    const ppStats = $('portProgressStats');
    const ppLeader = $('portProgressLeader');
    const ppLeaderLink = $('portProgressLeaderLink');
    const ppScore = $('portProgressScore');
    const ppNum = $('portProgressNum');
    const track = $('portProgressTrack');
    const fill = $('portProgressFill');

    if (ppScore) ppScore.hidden = !hasData;
    if (typeof scoreDialog?.showModal === 'function') {
      const activeTrigger = scoreRuleTriggers.find(trigger => trigger === document.activeElement);
      for (const trigger of scoreRuleTriggers) trigger.hidden = !hasData;
      if (!hasData && scoreDialog.open) scoreDialog.close();
      else if (!hasData && activeTrigger) scoreRulesFallback(activeTrigger)?.focus({ preventScroll: true });
    }
    const headings = [
      [$('portProgressTitle'), 'home.port.title', '项目进度'],
      [ppLeader?.querySelector('.port-progress-leader-label'), 'home.port.leader', '领先项目：'],
      [$('ppStatBoots')?.previousElementSibling, 'home.port.bootCount', '已运行程序'],
    ];
    for (const [element, key, fallback] of headings) {
      if (!element) continue;
      const copy = t(element.dataset?.i18n || key, t(key, fallback));
      if (element.textContent !== copy) element.textContent = copy;
    }
    if (ppNum && hasData) {
      const scoreText = score.toFixed(1);
      if (ppNum.textContent !== scoreText) ppNum.textContent = scoreText;
    }
    if (track && fill) {
      fill.classList.add('progress-motion-fill');
      setProgressValue(track, fill, score);
    }

    if (ppLeader) {
      const hadFocus = document.activeElement === ppLeaderLink;
      ppLeader.hidden = !hasData || !progress.leaderName;
      if (hadFocus && ppLeader.hidden) ppSection?.focus({ preventScroll: true });
    }

    if (!hasData) {
      if (chipBox?.contains(document.activeElement)) ppSection?.focus({ preventScroll: true });
      if (ppEmpty) ppEmpty.hidden = false;
      if (ppBarWrap) ppBarWrap.hidden = true;
      if (ppStats) ppStats.hidden = true;
      return;
    }
    if (ppEmpty) ppEmpty.hidden = true;

    const milestones = progressMilestones(progress);

    // Leader line
    if (ppLeader && progress.leaderName) {
      if (ppLeaderLink && ppLeaderLink.textContent !== progress.leaderName) ppLeaderLink.textContent = progress.leaderName;
      if (ppLeaderLink) ppLeaderLink.href = progressArchiveHref(dashboardData, progress.leaderId);
      const ms = $('portProgressLeaderMilestone');
      if (ms) ms.textContent = progress.leaderReachedLabel
        ? builtinMilestoneLabel(progress.leaderReached, progress.leaderReachedLabel, progress.modelVersion)
        : milestoneByKey(milestones, progress.leaderReached)?.label || '';
    }

    // Stats
    if (ppStats) {
      const setDd = (id, val) => { const el = $(id); if (el) el.textContent = val; };
      const furthestMs = milestoneByKey(milestones, progress.furthestMilestone);
      setDd('ppStatFurthest', progress.furthestMilestoneLabel
        ? builtinMilestoneLabel(progress.furthestMilestone, progress.furthestMilestoneLabel, progress.modelVersion)
        : furthestMs?.label || '—');
      setDd('ppStatTop3', progress.top3avg != null ? progress.top3avg.toFixed(1) + '%' : '—');
      setDd('ppStatBoots', (progress.bootsCount || 0) + ' / ' + (progress.rankedCount || 0));
      setDd('ppStatTotal', dashboardData?.stats?.total || '—');
      ppStats.hidden = false;
    }

    // Progress bar: fill + ticks + labels
    if (ppBarWrap) {
      ppBarWrap.hidden = false;
      const ticks = $('portProgressTicks');
      const labels = $('portProgressLabels');
      if (ticks) {
        ticks.replaceChildren(...milestones.map(m => {
          const tick = node('i');
          tick.style.left = m.at + '%';
          return tick;
        }));
      }
      if (labels) {
        labels.setAttribute('aria-label', t('home.scoreRules.legend', '移植进度刻度'));
        const furthest = milestoneByKey(milestones, progress.furthestMilestone || 'groundwork');
        const furthestIdx = furthest ? milestones.indexOf(furthest) : 0;
        const primary = mobileMilestoneKeys(milestones);
        labels.replaceChildren(...milestones.map((m, i) => {
          const mark = node('li', i <= furthestIdx ? 'ppl-item is-reached' : 'ppl-item');
          if (primary.has(m.key)) mark.classList.add('is-mobile-key');
          mark.dataset.milestoneKey = m.key;
          mark.dataset.milestoneAt = String(m.at);
          const shortLabel = chartMilestoneLabel(m);
          const label = node('span', 'ppl-label', shortLabel);
          if (shortLabel !== m.label) label.title = m.label;
          mark.append(node('b', 'ppl-percent', m.at + '%'), label);
          return mark;
        }));
      }

      if (chipBox) {
        const publicProjects = Array.isArray(dashboardData?.projects) ? dashboardData.projects : [];
        const privateProjects = Array.isArray(dashboardData?.privateRepositories) ? dashboardData.privateRepositories : [];
        renderPortProgressAvatars(chipBox, ranked, progress.leaderId, publicProjects,
          dashboardData?.communityBuild ? [dashboardData.communityBuild, ...privateProjects] : privateProjects);
      }
    }
  }

  function renderPortProgressAvatars(box, ranked, leaderId, publicProjects, privateProjects) {
    const publiclyListed = new Set(publicProjects);
    const allProjects = [...publicProjects, ...privateProjects];
    const projectMap = new Map(allProjects.map(project => [project.id, project]));
    const items = [];
    for (const entry of ranked.slice(0, 6)) {
      if (!Number.isFinite(entry.score) || entry.score < 0 || entry.score > 100) continue;
      const project = projectMap.get(entry.id) || (entry.id === 'community-build'
        ? projectMap.get('private-repo-cgbj') || allProjects.find(item => item?.slug === 'cgbj')
        : undefined);
      if (!project) continue;

      const legacy = project.id === 'community-build';
      const isPrivate = /^private-repo-[a-z0-9-]+$/i.test(String(project.id || ''));
      if (!legacy && !isPrivate && !(typeof project.repo === 'string' && project.repo.trim())) continue;
      const target = legacy || isPrivate ? project.id : project.repo;
      const name = project.title || (project.repo ? project.repo.split('/').pop() : entry.id || '?');
      const logo = safeProjectLogoUrl(project.logo);
      const avatarUrl = !logo && publiclyListed.has(project) ? repositoryAvatarUrl(project.repo) : '';
      items.push({ target, name, score: entry.score.toFixed(1), logo, avatarUrl, legacy, isPrivate, isLeader: entry.id === leaderId });
    }

    const signature = JSON.stringify(items);
    if (chipsSignature === signature) return;
    chipsSignature = signature;
    const focusedTarget = box.contains(document.activeElement) ? document.activeElement.dataset.pinTarget : undefined;
    const divider = node('span', 'pp-pin-rail');
    divider.setAttribute('aria-hidden', 'true');
    const chips = [];
    let nextFocus;
    for (const { target, name, score, logo, avatarUrl, legacy, isPrivate, isLeader } of items) {
      const chip = node('button', 'pp-project-chip' + (isLeader ? ' is-leader' : ''));
      chip.type = 'button';
      chip.dataset.pinTarget = target;
      if (target === focusedTarget) nextFocus = chip;
      chip.setAttribute('aria-label', t('home.port.pinLabel', '{name}，移植进度 {score}%，跳转到工程档案', { name, score }));
      listen(chip, 'click', () => {
        const handled = legacy ? window.focusCommunityBuild?.()
          : isPrivate ? window.focusPrivateRepository?.(target) : window.focusProjectArchive?.(target);
        if (!handled) {
          const anchor = $(legacy || isPrivate ? target : projectAnchorId(target));
          const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          anchor?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
        }
      });

      const art = node('span', 'pp-chip-art');
      art.setAttribute('aria-hidden', 'true');
      const fallback = avatarUrl || (!logo && (legacy || isPrivate)) ? icon('document', 'pp-chip-fallback-icon')
        : node('span', 'pp-avatar-fb', name.slice(0, 2));
      if (logo || avatarUrl) {
        const img = node('img');
        img.alt = '';
        img.width = img.height = 24;
        img.loading = 'lazy';
        listen(img, 'error', () => img.replaceWith(fallback), { once: true });
        img.src = logo || avatarUrl;
        art.append(img);
      } else {
        art.append(fallback);
      }
      const copy = node('span', 'pp-chip-copy');
      copy.append(node('span', 'pp-chip-name', name), node('span', 'pp-chip-score', score + '%'));
      chip.append(art, copy);
      chips.push(chip);
    }
    box.replaceChildren(...(chips.length ? [divider, ...chips] : []));
    box.hidden = !chips.length;
    if (focusedTarget) (nextFocus || $('gameplay-progress'))?.focus({ preventScroll: true });
  }

  function projectAnchorId(repo) {
    const value = typeof repo === 'string' ? repo.trim().toLowerCase() : '';
    const slug = value.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug ? `project-${slug}` : '';
  }

  function progressArchiveHref(dashboardData, leaderId) {
    if (leaderId === 'community-build') {
      const cgbj = Array.isArray(dashboardData?.privateRepositories)
        ? dashboardData.privateRepositories.find(item => item?.id === 'private-repo-cgbj' || item?.slug === 'cgbj')
        : null;
      return cgbj ? '#' + (cgbj.id || 'private-repo-cgbj') : '#community-build';
    }
    if (typeof leaderId === 'string' && /^private-repo-[a-z0-9-]+$/i.test(leaderId)) return '#' + leaderId;
    const project = Array.isArray(dashboardData?.projects) ? dashboardData.projects.find(item => item?.id === leaderId) : null;
    return project?.repo ? '#' + projectAnchorId(project.repo) : '#dashboard';
  }

  function safeProjectLogoUrl(value) {
    return typeof value === 'string' && /^\/assets\/logos\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(value) ? value : '';
  }

  function repositoryAvatarUrl(repo) {
    const match = typeof repo === 'string' && /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/[A-Za-z0-9_.-]{1,100}$/.exec(repo);
    return match && !repo.endsWith('/.') && !repo.endsWith('/..')
      ? `/assets/repository-avatars/${match[1].toLowerCase()}` : '';
  }
  // ---- end port progress renderer ----

  // expose renderPortProgress for app.js to call after dashboard fetch
  window.renderPortProgress = renderPortProgress;
  if (subscorePanel) window.SiteI18n?.apply?.(subscorePanel);
  initScoreRules();

  async function refresh() {
    if (signal.aborted || busy || document.hidden) return;
    clearTimeout(timer);
    busy = true;
    const request = new AbortController();
    const cancelRequest = () => {
      clearTimeout(timeout);
      request.abort();
    };
    const timeout = setTimeout(cancelRequest, 9000);
    signal.addEventListener('abort', cancelRequest, { once: true });
    try {
      const response = await fetch(window.SiteI18n?.withLocale?.('/GTA6PC-PortTracker/api/content') ?? '/GTA6PC-PortTracker/api/content', { cache: 'no-cache', signal: request.signal });
      if (signal.aborted) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { content, updatedAt } = await response.json();
      if (signal.aborted) return;
      if (request.signal.aborted) throw request.signal.reason;
      const updateDate = new Date(updatedAt);
      const stamp = $('siteUpdatedAt');
      if (!Number.isNaN(+updateDate) && stamp.dateTime !== updatedAt) {
        stamp.dateTime = updatedAt;
        stamp.textContent = t('home.time.siteUpdated', '{date}（北京时间）', { date: formatChina.format(updateDate) });
      }
      for (const [key, render] of Object.entries(renderers)) {
        const section = key === 'roadmap' ? {
          playability: content.roadmap?.playability, gameplayProgress: content.roadmap?.gameplayProgress,
        } : content[key];
        if (key === 'community') {
          const responseTime = Date.parse(response.headers?.get('date'));
          render(section, Number.isFinite(responseTime) ? responseTime : Date.now());
          continue;
        }
        const stamp = JSON.stringify(section);
        if (stamp === rendered.get(key)) continue;
        render(section);
        rendered.set(key, stamp);
      }
    } catch {
      if (signal.aborted) return;
      const errors = {
        countdown: ['cdLabel', t('home.countdown.failed', '暂时无法读取倒计时。')],
        downloads: ['downloadNote', t('home.downloads.failed', '暂时无法读取下载分区。')],
        community: ['qqGroupNote', t('home.qq.failed', '暂时无法读取群聊。')],
      };
      for (const [key, [id, message]] of Object.entries(errors)) {
        const node = $(id);
        if (node && !rendered.has(key)) node.textContent = message;
      }
      if (!rendered.has('roadmap')) showPlayability(undefined, t('home.playability.failed', '暂时无法读取可玩情况。'));
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancelRequest);
      busy = false;
      finishInitialLayout();
      if (!signal.aborted) timer = setTimeout(refresh, rendered.size ? 60_000 : 10_000);
    }
  }
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    clearTimeout(qqGroupExpiryTimer);
    clearInterval(countdownTimer);
    $('downloadToggle')?.removeEventListener('click', toggleDownloads);
    downloadResizeObserver?.disconnect();
    downloadResizeObserver = undefined;
    countdownExit?.cancel();
    countdownExit = undefined;
    if (scoreDialog?.open) scoreDialog.close();
    if (appliedCountdownMenuText !== undefined && countdownMenuLabel.textContent === appliedCountdownMenuText) {
      countdownMenuLabel.textContent = countdownMenuText;
    }
    finishInitialLayout();
    if (window.PortInitialLayout === initialLayout) delete window.PortInitialLayout;
    if (window.renderPortProgress === renderPortProgress) delete window.renderPortProgress;
  }, { once: true });
  listen(document, 'visibilitychange', () => { if (!document.hidden) { tick(); void refresh(); } });
  listen(window, 'online', refresh);
  alignInitialHeroAnchor();
  void refresh();
});


