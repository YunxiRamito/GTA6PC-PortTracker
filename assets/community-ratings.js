(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const t = (key, fallback, values) => window.SiteI18n?.t(key, fallback, values) ?? fallback.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? `{${name}}`));
  for (const root of [document.querySelector('.community-rating-board'), document.querySelector('.community-rating-page')]) {
    if (root) window.SiteI18n?.apply?.(root);
  }
  const leaderboard = $('communityRatingLeaderboard');
  const leaderboardStatus = $('communityRatingBoardStatus');
  const form = $('communityRatingForm');
  const projectSelect = $('communityRatingProject');
  const formStatus = $('communityRatingStatus');
  const participationList = $('communityRatingParticipation');
  const listStatus = $('communityRatingListStatus');
  const listRetry = $('communityRatingListRetry');
  const unratedSelect = $('communityRatingUnrated');
  const selectedRepo = $('communityRatingSelectedRepo');
  let counts = new Map();
  let directoryLoaded = false;
  let directoryVersion = 0;
  const loginGate = $('communityRatingGate');
  const loginLink = $('communityRatingLogin');
  const retryButton = $('communityRatingRetry');
  const saveStatus = $('communityRatingSaveStatus');
  const submitButton = $('communityRatingSubmit');
  const ratingInputs = ['communityRatingVisuals', 'communityRatingFramerate', 'communityRatingStability']
    .map($).filter(Boolean);
  let apiUrl;
  let projectById = new Map();
  let projects = [];
  let currentLoad = 0;
  let readyProject = '';
  let checkingOwnRating = false;
  let hasReadOwnRating = false;
  let accountNeedsCheck = Boolean(form && document.hidden);
  let saving = false;
  let leaderboardRenderVersion = 0;

  function setStatus(element, message, state = '') {
    if (!element) return;
    element.textContent = message || '';
    element.dataset.state = state;
    element.hidden = !message;
  }

  function animatePanel(element, visible) {
    if (!element) return;
    element.inert = !visible;
    if (visible) {
      if (element._communityRatingTimer) window.clearTimeout(element._communityRatingTimer);
      element.classList.remove('is-leaving');
      if (!element.hidden) return;
      element.hidden = false;
      element.classList.add('is-entering');
      element.addEventListener('animationend', () => element.classList.remove('is-entering'), { once: true });
      return;
    }
    if (element.hidden || element.classList.contains('is-leaving')) return;
    element.classList.remove('is-entering');
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      element.hidden = true;
      return;
    }
    element.classList.add('is-leaving');
    element._communityRatingTimer = window.setTimeout(() => {
      element.hidden = true;
      element.classList.remove('is-leaving');
    }, 190);
  }

  function validApiOrigin(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
      const url = new URL(value);
      const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      if (url.origin !== value || (url.protocol !== 'https:' && !(localHost && url.protocol === 'http:' && url.hostname === location.hostname))) return null;
      return url.origin;
    } catch {
      return null;
    }
  }

  async function discoverApi() {
    const response = await fetch('/GTA6PC-PortTracker/api/danmaku/config', {
      cache: 'no-store',
      signal: AbortSignal.timeout?.(6000),
    });
    if (!response.ok) throw new Error('configuration_unavailable');
    const config = await response.json();
    const origin = validApiOrigin(config.adminOrigin);
    if (!origin) throw new Error('rating_api_unavailable');
    if (loginLink) {
      const accountOrigin = validApiOrigin(config.accountOrigin);
      loginLink.href = document.documentElement.hasAttribute('data-site-mirror')
        ? '/account/?return=mirror'
        : accountOrigin ? `${accountOrigin}/` : `${origin}/admin/login`;
    }
    return new URL('/GTA6PC-PortTracker/api/admin/community-ratings', origin);
  }

  async function fetchDashboard() {
    const path = window.SiteI18n?.withLocale?.('/GTA6PC-PortTracker/api/dashboard') ?? '/GTA6PC-PortTracker/api/dashboard';
    const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout?.(10000) });
    if (!response.ok) throw new Error('dashboard_unavailable');
    const data = await response.json();
    if (!Array.isArray(data?.projects)) throw new Error('dashboard_invalid');
    const seen = new Set();
    projects = data.projects.flatMap(project => {
      const id = project?.repo;
      if (typeof id !== 'string' || !id || seen.has(id)) return [];
      seen.add(id);
      const item = { id, repo: typeof project.repo === 'string' ? project.repo : id,
        title: typeof project.title === 'string' && project.title.trim() ? project.title.trim() : id };
      return [item];
    });
    projectById = new Map(projects.map(project => [project.id, project]));
    return data;
  }

  function scoreText(value) {
    return Number.isFinite(Number(value)) ? (Math.round(Number(value) * 10) / 10).toFixed(1) : '—';
  }

  function renderLeaderboard(items) {
    if (!leaderboard) return;
    const renderVersion = ++leaderboardRenderVersion;
    const rows = [];
    for (const [index, item] of (Array.isArray(items) ? items : []).entries()) {
      const project = projectById.get(item?.projectId);
      if (!project || !Number.isFinite(Number(item?.overall)) || !Array.isArray(item?.dimensions)) continue;

      const row = document.createElement('li');
      const secondary = index > 0;
      row.className = `community-rating-leaderboard-item${secondary ? ' is-secondary' : ''}`;

      const header = document.createElement('div');
      header.className = 'community-rating-leaderboard-header';
      const rank = document.createElement('span');
      rank.className = 'community-rating-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      rank.setAttribute('aria-hidden', 'true');

      const link = document.createElement('a');
      link.className = 'community-rating-project-link';
      const destination = `/community-rating/?projectId=${encodeURIComponent(project.id)}`;
      link.href = window.SiteI18n?.url?.(destination) ?? destination;
      // Prefer wrapping owner/repository at the slash in a narrow half-card.
      const slash = project.repo.indexOf('/');
      if (secondary && slash >= 0) {
        link.append(project.repo.slice(0, slash + 1), document.createElement('wbr'), project.repo.slice(slash + 1));
      } else link.textContent = project.repo;
      link.title = project.repo;

      const score = Number(item.overall);
      const scoreValue = document.createElement('strong');
      scoreValue.className = 'community-rating-overall';
      scoreValue.textContent = scoreText(score);
      const scoreScale = document.createElement('span');
      scoreScale.className = 'community-rating-scale-label';
      scoreScale.textContent = '/10';
      const scoreWrap = document.createElement('span');
      scoreWrap.className = 'community-rating-overall-wrap';
      scoreWrap.append(scoreValue, scoreScale);
      const meter = document.createElement('span');
      meter.className = 'community-rating-meter';
      meter.setAttribute('role', 'progressbar');
      meter.setAttribute('aria-label', project.repo);
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', '10');
      meter.setAttribute('aria-valuenow', String(Math.round(score * 10) / 10));
      meter.setAttribute('aria-valuetext', t('home.communityRating.scoreOutOfTen', '社区评分 {score} / 10', { score: scoreText(score) }));
      const fill = document.createElement('span');
      fill.className = 'community-rating-meter-fill';
      fill.style.width = `${Math.max(0, Math.min(100, score * 10))}%`;
      meter.append(fill);
      const dimensions = item.dimensions;
      const voters = document.createElement('span');
      voters.className = 'community-rating-voter-count';
      voters.textContent = t('home.communityRating.voters', '{count}人', {
        count: Number(item.voterCount || 0).toLocaleString(window.SiteI18n?.locale || undefined),
      });

      header.append(rank, link);
      if (secondary) {
        const meta = document.createElement('div');
        meta.className = 'community-rating-secondary-meta';
        const scoreMeta = document.createElement('span');
        scoreMeta.className = 'community-rating-secondary-score';
        scoreMeta.append(scoreWrap, meter);
        meta.append(scoreMeta, voters);
        row.append(header, meta);
      } else {
        const badge = document.createElement('div');
        badge.className = 'community-rating-featured-score';
        badge.append(scoreWrap, meter);
        const details = document.createElement('div');
        details.className = 'community-rating-leaderboard-details';
        const dimensionText = document.createElement('span');
        dimensionText.className = 'community-rating-dimension-summary';
        dimensionText.textContent = t('home.communityRating.dimensions', '画面 {visuals} · 帧率 {framerate} · 稳定性 {stability}', {
          visuals: scoreText(dimensions[0]?.score),
          framerate: scoreText(dimensions[1]?.score),
          stability: scoreText(dimensions[2]?.score),
        });
        details.append(dimensionText, voters);
        row.append(header, details, badge);
      }
      rows.push(row);
    }
    const commit = () => {
      if (renderVersion !== leaderboardRenderVersion) return;
      leaderboard.replaceChildren(...rows);
      if (leaderboardStatus) {
        if (rows.length) setStatus(leaderboardStatus, '');
        else setStatus(leaderboardStatus, t('home.communityRating.boardEmpty', '还没有达到上榜人数的仓库。'), 'empty');
      }
    };
    const oldRows = [...leaderboard.children];
    if (oldRows.length) {
      oldRows.forEach(row => row.classList.add('is-leaving'));
      window.setTimeout(commit, 170);
    } else commit();
  }

  async function loadLeaderboard() {
    if (!apiUrl || !leaderboard) return;
    const response = await fetch(apiUrl, {
      credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(8000),
    });
    if (!response.ok) throw new Error('ratings_unavailable');
    const result = await response.json();
    renderLeaderboard(result.items);
  }

  function selectedScores() {
    return ratingInputs.map(input => Number(input.value));
  }

  function syncScoreOutputs() {
    for (const input of ratingInputs) {
      const output = form?.querySelector(`output[for="${input.id}"]`);
      if (output) output.value = output.textContent = input.value;
    }
  }

  function validScores(scores) {
    return Array.isArray(scores) && scores.length === 3 && scores.every(value => Number.isInteger(value) && value >= 1 && value <= 10);
  }

  function applyScores(scores) {
    ratingInputs.forEach((input, index) => { input.value = String(scores[index]); });
    syncScoreOutputs();
  }

  function updateFormControls() {
    const disabled = accountNeedsCheck || !readyProject || readyProject !== projectSelect.value || saving;
    for (const input of ratingInputs) input.disabled = disabled;
    submitButton.disabled = disabled;
    projectSelect.disabled = saving;
    if (unratedSelect) unratedSelect.disabled = saving || !directoryLoaded || unratedSelect.options.length < 2;
    if (participationList) for (const choice of participationList.querySelectorAll('button')) choice.disabled = saving;
    form.setAttribute('aria-busy', String(checkingOwnRating || saving));
  }

  function showAccountGate({ passwordChange = false, moveFocus = false } = {}) {
    const focusWasInForm = moveFocus || form.contains(document.activeElement);
    readyProject = '';
    updateFormControls();
    applyScores([5, 5, 5]);
    setStatus(saveStatus, '');
    setStatus(formStatus, passwordChange
      ? t('home.communityRating.passwordChange', '请先在本站账号页面更新密码，再回来评分。')
      : hasReadOwnRating
      ? t('home.communityRating.loginExpired', '登录已失效，请重新登录后继续。')
      : t('home.communityRating.loginRequired', '登录后才能保存或修改评分。首页评分榜仍可公开浏览。'), 'warning');
    animatePanel(form, false);
    animatePanel(retryButton, false);
    animatePanel(loginGate, true);
    if (focusWasInForm) loginLink.focus();
  }

  async function loadOwnRating(projectId) {
    if (!apiUrl || !projectId) return;
    if (!document.hidden && document.hasFocus()) accountNeedsCheck = false;
    const requestId = ++currentLoad;
    const stillSelected = () => requestId === currentLoad && projectSelect.value === projectId;
    const stillCurrent = () => stillSelected() && !accountNeedsCheck;
    readyProject = '';
    checkingOwnRating = true;
    updateFormControls();
    applyScores([5, 5, 5]);
    setStatus(saveStatus, '');
    setStatus(formStatus, t('home.communityRating.readingOwn', '正在读取你的评分…'), 'loading');
    const url = new URL(apiUrl.href);
    url.searchParams.set('projectId', projectId);
    try {
      const response = await fetch(url, {
        credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(8000),
      });
      if (!stillCurrent()) return;
      if (response.status === 401) {
        showAccountGate();
        return;
      }
      if (response.status === 403 && (await response.json().catch(() => null))?.error === 'password_change_required') {
        if (stillCurrent()) showAccountGate({ passwordChange: true });
        return;
      }
      if (!response.ok) throw new Error('rating_read_failed');
      const result = await response.json();
      if (!stillCurrent()) return;
      const rating = result?.ownRating;
      if (rating !== null && (rating?.projectId !== projectId || !validScores(rating?.scores))) {
        throw new Error('invalid_own_rating');
      }
      const scores = rating === null ? [5, 5, 5] : rating.scores;
      const focusWasOnAction = loginGate.contains(document.activeElement) || retryButton === document.activeElement;
      applyScores(scores);
      readyProject = projectId;
      hasReadOwnRating = true;
      setStatus(formStatus, '');
      animatePanel(retryButton, false);
      animatePanel(loginGate, false);
      animatePanel(form, true);
      if (focusWasOnAction) ratingInputs[0].focus();
    } catch {
      if (!stillCurrent()) return;
      setStatus(formStatus, t('home.communityRating.readFailed', '无法读取你的评分。请重试，读取成功后再保存。'), 'warning');
      animatePanel(retryButton, true);
    } finally {
      if (stillSelected()) {
        checkingOwnRating = false;
        updateFormControls();
      }
    }
  }

  function selectProject(projectId, focus = false) {
    if (saving || !projectById.has(projectId)) return;
    projectSelect.value = projectId;
    selectedRepo.textContent = projectId;
    selectedRepo.hidden = false;
    unratedSelect.value = counts.has(projectId) ? '' : projectId;
    for (const button of participationList.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.projectId === projectId));
    }
    if (focus) selectedRepo.focus();
    void loadOwnRating(projectId);
  }

  function renderDirectory() {
    const rated = [...counts].sort(([a, ac], [b, bc]) => bc - ac || (a < b ? -1 : a > b ? 1 : 0));
    const items = rated.map(([id, count]) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'community-rating-list-choice';
      button.dataset.projectId = id;
      button.setAttribute('aria-pressed', String(projectSelect.value === id));
      const name = document.createElement('span');
      name.className = 'community-rating-list-repo';
      name.textContent = id;
      const voters = document.createElement('span');
      voters.className = 'community-rating-list-count';
      voters.textContent = t(count === 1 ? 'home.communityRating.oneVoter' : 'home.communityRating.listVoters', '{count}人', { count });
      button.append(name, voters);
      button.disabled = saving;
      button.addEventListener('click', () => selectProject(id, true));
      row.append(button);
      return row;
    });
    participationList.replaceChildren(...items);
    setStatus(listStatus, rated.length ? '' : t('home.communityRating.listEmpty', '还没有仓库收到评分。'), 'empty');
    const unrated = projects.filter(({ id }) => !counts.has(id)).sort((a, b) => a.repo.localeCompare(b.repo, 'en'));
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = unrated.length ? t('home.communityRating.unratedPlaceholder', '选择尚未评分的仓库…')
      : t('home.communityRating.unratedEmpty', '没有尚未评分的仓库。');
    unratedSelect.replaceChildren(placeholder, ...unrated.map(project => {
      const option = document.createElement('option');
      option.value = project.id;
      option.textContent = project.repo;
      return option;
    }));
    unratedSelect.value = unrated.some(p => p.id === projectSelect.value) ? projectSelect.value : '';
    unratedSelect.disabled = saving || !unrated.length;
    listRetry.hidden = true;
  }

  async function loadDirectory() {
    const version = ++directoryVersion;
    listRetry.hidden = true;
    setStatus(listStatus, t('home.communityRating.listLoading', '正在读取参与人数…'), 'loading');
    try {
      const url = new URL(apiUrl.href);
      url.searchParams.set('view', 'participation');
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(8000) });
      if (!response.ok) throw new Error('directory_unavailable');
      const { items } = await response.json();
      if (version !== directoryVersion) return;
      if (!Array.isArray(items)) throw new Error('directory_invalid');
      const fresh = new Map();
      for (const item of items) {
        if (!Number.isSafeInteger(item?.voterCount) || item.voterCount < 1 || typeof item.projectId !== 'string') throw new Error('directory_invalid');
        if (projectById.has(item.projectId)) fresh.set(item.projectId, item.voterCount);
      }
      counts = fresh;
      directoryLoaded = true;
      renderDirectory();
    } catch {
      if (version !== directoryVersion) return;
      directoryLoaded = false;
      unratedSelect.disabled = true;
      setStatus(listStatus, t('home.communityRating.listFailed', '暂时无法读取参与人数，请重试。'), 'error');
      listRetry.hidden = false;
    }
    if (projectSelect.value) return;
    const requested = new URL(location.href).searchParams.get('projectId');
    const next = projectById.has(requested) ? requested : directoryLoaded ? participationList.querySelector('button')?.dataset.projectId : '';
    if (next) selectProject(next);
    else setStatus(formStatus, !projects.length ? t('home.communityRating.noProjects', '目前没有可评分的公开仓库。') :
      directoryLoaded ? t('home.communityRating.chooseFirst', '请在下方选择一个尚未评分的仓库。') : '', 'empty');
  }

  async function onSubmit(event) {
    event.preventDefault();
    const projectId = projectSelect.value;
    if (!apiUrl || saving || form.inert || accountNeedsCheck || !readyProject || readyProject !== projectId) return;
    const stillCurrent = () => !accountNeedsCheck && projectSelect.value === projectId;
    saving = true;
    const scores = selectedScores();
    updateFormControls();
    setStatus(saveStatus, t('home.communityRating.saving', '正在保存…'), 'loading');
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        credentials: 'include',
        mode: 'cors',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, scores }),
        signal: AbortSignal.timeout?.(10000),
      });
      if (!stillCurrent()) return;
      if (response.status === 401) {
        showAccountGate({ moveFocus: true });
        return;
      }
      if (response.status === 403 && (await response.json().catch(() => null))?.error === 'password_change_required') {
        if (stillCurrent()) showAccountGate({ passwordChange: true, moveFocus: true });
        return;
      }
      if (!response.ok) throw new Error('rating_not_saved');
      const result = await response.json();
      if (!stillCurrent()) return;
      if (result?.rating?.projectId !== projectId || !validScores(result?.rating?.scores)) {
        throw new Error('invalid_saved_rating');
      }
      if (directoryLoaded && result.aggregate?.projectId === projectId && Number.isSafeInteger(result.aggregate.voterCount) && result.aggregate.voterCount > 0) {
        counts.set(projectId, result.aggregate.voterCount);
        renderDirectory();
      }
      void loadDirectory();
      applyScores(result.rating.scores);
      setStatus(saveStatus, t('home.communityRating.saved', '评分已保存。'), 'success');
    } catch {
      if (stillCurrent()) setStatus(saveStatus, t('home.communityRating.saveFailed', '无法保存评分，请稍后重试。'), 'error');
    } finally {
      saving = false;
      updateFormControls();
      if (accountNeedsCheck) recheckOnReturn();
    }
  }

  async function initialize() {
    if (leaderboardStatus) setStatus(leaderboardStatus, t('home.communityRating.boardLoading', '正在读取社区评分…'), 'loading');
    if (formStatus) setStatus(formStatus, t('home.communityRating.loading', '正在读取评分入口…'), 'loading');
    try {
      apiUrl = await discoverApi();
      await fetchDashboard();
      if (form) await loadDirectory();
      else await loadLeaderboard();
    } catch {
      if (leaderboardStatus) setStatus(leaderboardStatus, t('home.communityRating.boardFailed', '暂时无法读取社区评分。'), 'error');
      if (formStatus) {
        setStatus(listStatus, t('home.communityRating.listFailed', '暂时无法读取参与人数，请重试。'), 'error');
        setStatus(formStatus, t('home.communityRating.serviceFailed', '评分服务暂时不可用，请稍后重试。'), 'error');
        animatePanel(retryButton, true);
      }
    }
  }

  function markAccountUnchecked() {
    // Login cookies can change in another tab. Don’t save the previous account’s draft.
    accountNeedsCheck = true;
    updateFormControls();
  }

  function recheckOnReturn() {
    const canRetryLogin = !loginGate.inert && !checkingOwnRating;
    if ((accountNeedsCheck || canRetryLogin) && !document.hidden && document.hasFocus() && !saving) {
      void loadOwnRating(projectSelect.value);
    }
  }

  for (const input of ratingInputs) input.addEventListener('input', syncScoreOutputs);
  if (form) {
    unratedSelect.addEventListener('change', () => selectProject(unratedSelect.value, true));
    listRetry.addEventListener('click', () => { void loadDirectory(); });
    form.addEventListener('submit', event => { void onSubmit(event); });
    retryButton.addEventListener('click', () => {
      if (checkingOwnRating || saving) return;
      if (projectSelect.value) void loadOwnRating(projectSelect.value);
      else if (!retryButton.inert) {
        animatePanel(retryButton, false);
        void initialize();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) markAccountUnchecked();
      else recheckOnReturn();
    });
    window.addEventListener('blur', markAccountUnchecked);
    window.addEventListener('focus', recheckOnReturn);
  }
  void initialize();
})();

