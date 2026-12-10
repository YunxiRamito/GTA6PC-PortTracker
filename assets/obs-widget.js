(() => {
  'use strict';

  const REFRESH_MS = 5000;
  const ONLINE_STALE_MS = 15000;
  const DANMAKU_RETRY_MS = 5000;
  const DANMAKU_RING_LIMIT = 24;
  const DANMAKU_PENDING_LIMIT = 6;
  const DANMAKU_WAIT_MS = 4500;
  const ENDPOINTS = Object.freeze({
    content: '/GTA6PC-PortTracker/api/content',
    dashboard: '/GTA6PC-PortTracker/api/dashboard',
    traffic: '/GTA6PC-PortTracker/api/traffic?scope=combined',
    danmakuStream: '/GTA6PC-PortTracker/api/danmaku/events?surface=obs',
    danmakuRecent: '/GTA6PC-PortTracker/api/danmaku/recent?surface=obs',
  });
  const WIDGET_TYPES = new Set(['progress', 'timeline', 'archive', 'danmaku', 'online']);
  const BACKGROUNDS = new Set(['glass', 'solid', 'transparent']);
  const titles = {
    progress: ['移植进度', '社区公开记录计算的当前进度'],
    timeline: ['新闻时间线', 'GTA VI PC 移植相关公开动态'],
    archive: ['工程档案', '按站内排序展示公开 GitHub 项目与私有记录'],
    danmaku: ['实时弹幕', '仅显示公开实时消息，不提供发言入口'],
    online: ['在线人数', '站点实时访问统计'],
  };

  const root = document.getElementById('obsWidget');
  if (!root) return;
  const body = document.getElementById('obsBody');
  const title = document.getElementById('obsTitle');
  const subtitle = document.getElementById('obsSubtitle');
  const kicker = document.getElementById('obsKicker');
  const status = document.getElementById('obsStatus');
  const footer = document.getElementById('obsFooter');
  const source = document.getElementById('obsSource');
  const presence = document.getElementById('obsPresence');
  const presenceLabel = document.getElementById('obsPresenceLabel');
  const query = new URLSearchParams(window.location.search);
  const type = WIDGET_TYPES.has(query.get('type') || query.get('widget'))
    ? (query.get('type') || query.get('widget')) : 'progress';
  const background = BACKGROUNDS.has(query.get('bg') || query.get('background'))
    ? (query.get('bg') || query.get('background')) : 'glass';
  const numeric = (value, min, max, fallback) => {
    if (value == null || String(value).trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  const enabled = value => !['0', 'false', 'off', 'no'].includes((value ?? '').toLowerCase());
  const config = Object.freeze({
    type,
    background,
    opacity: numeric(query.get('opacity'), 0, 1, .94),
    presence: enabled(query.get('presence') || query.get('showPresence')),
    watermark: enabled(query.get('watermark')),
    showLeader: enabled(query.get('showLeader')),
    showStage: enabled(query.get('showStage')),
    hideGuests: type === 'danmaku' && query.get('hideGuests') === '1',
    scale: Math.round(numeric(query.get('scale'), 50, 200, 100)),
    items: Math.round(numeric(query.get('items') || query.get('count'), 1, 8, 2)),
  });
  const state = {
    dashboard: null,
    traffic: null,
    trafficAt: 0,
    trafficUnavailable: false,
    onlineView: null,
    messages: [],
    dashboardPromise: null,
    recentPromise: null,
    requestCache: new Map(),
    source: null,
    streamRetry: null,
    fallbackTimer: null,
    destroyed: false,
    streamConnected: false,
    removedIds: new Set(),
    dashboardFingerprint: '',
    danmakuPlayback: null,
    danmakuActive: true,
  };
  const trackRenderer = config.type === 'danmaku' ? window.PortTrackerDanmakuRenderer : null;
  const danmaku = trackRenderer?.createRenderer();

  root.dataset.obsWidget = config.type;
  root.dataset.background = config.background;
  root.dataset.opacity = String(config.opacity);
  root.style.setProperty('--obs-background-opacity', String(config.opacity));
  root.style.setProperty('--obs-scale', String(config.scale / 100));
  kicker.textContent = `PORT TRACKER / ${config.type.toUpperCase()}`;
  title.textContent = titles[config.type][0];
  subtitle.textContent = titles[config.type][1];
  if (config.type === 'danmaku') title.closest('header').hidden = true;
  presence.hidden = !config.presence;
  source.hidden = !config.watermark;
  footer.hidden = !config.presence && !config.watermark;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }

  function safeString(value, fallback = '') {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  function furthestStageLabel(progress) {
    const label = safeString(progress.furthestMilestoneLabel) || safeString(progress.leaderReachedLabel);
    if (label) return label;
    const key = safeString(progress.furthestMilestone);
    const milestones = Array.isArray(progress.milestones) ? progress.milestones : [];
    const milestone = key ? milestones.find(entry => entry?.key === key) : null;
    return safeString(milestone?.label, '准备阶段');
  }

  function formatNumber(value) {
    return value != null && Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN').format(Number(value)) : '—';
  }

  function formatDate(value) {
    const time = Date.parse(value || '');
    if (!Number.isFinite(time)) return '日期待核实';
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
  }

  function validHttpUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function linkOrText(value, text, className = '') {
    if (!validHttpUrl(value)) return node('span', className, text);
    const link = node('a', `${className} obs-list-link`.trim(), text);
    link.href = value;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function setStatus(message) {
    status.textContent = message || '';
  }

  function setBody(children) {
    const scrollTop = body.scrollTop;
    body.replaceChildren(...children);
    body.scrollTop = scrollTop;
    root.setAttribute('aria-busy', 'false');
  }

  function emptyState(message = '暂无可展示的公开数据。') {
    setBody([node('p', 'obs-empty', message)]);
  }

  function parseJsonResponse(response) {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  function requestJson(url) {
    if (state.requestCache.has(url)) return state.requestCache.get(url);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    const request = fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    }).then(parseJsonResponse).finally(() => {
      window.clearTimeout(timeout);
      state.requestCache.delete(url);
    });
    state.requestCache.set(url, request);
    return request;
  }

  function refreshData() {
    if (state.destroyed) return Promise.resolve();
    // Recheck age before waiting on I/O, including the first poll after sleep.
    if (config.type === 'online') renderOnline();
    if (state.dashboardPromise) return state.dashboardPromise;
    const jobs = [];
    if (config.type !== 'danmaku' && config.type !== 'online') jobs.push(requestJson(ENDPOINTS.dashboard).then(value => {
      if (!value || !Array.isArray(value.projects) || !Array.isArray(value.timeline) || !value.progress) throw new Error('Invalid dashboard');
      const relevant = config.type === 'progress' ? [
        value.progress.score,
        config.showLeader ? value.progress.leaderName : null,
        config.showStage ? furthestStageLabel(value.progress) : null,
      ]
        : config.type === 'timeline' ? value.timeline.slice(0, config.items)
          : selectRepositories(value).map(project => repositoryFingerprint(project, value.progress?.ranked));
      const fingerprint = JSON.stringify(relevant);
      if (state.dashboardFingerprint !== fingerprint) {
        state.dashboardFingerprint = fingerprint;
        state.dashboard = value;
        render();
      }
    }));
    if (config.presence || config.type === 'online') jobs.push(requestJson(ENDPOINTS.traffic).then(value => {
      if (!Number.isSafeInteger(value?.online) || value.online < 0) throw new Error('Invalid presence');
      if (state.destroyed) return;
      state.traffic = value;
      state.trafficAt = Date.now();
      state.trafficUnavailable = false;
      if (config.type === 'online') renderOnline();
      else updatePresence();
    }).catch(error => {
      state.trafficUnavailable = true;
      if (config.type === 'online' && !state.destroyed) renderOnline();
      throw error;
    }));
    if (!jobs.length) return Promise.resolve();
    state.dashboardPromise = Promise.allSettled(jobs).then(results => {
      const failed = results.some(result => result.status === 'rejected');
      if (config.type !== 'danmaku' && config.type !== 'online') setStatus(failed ? '部分数据暂时无法更新，稍后自动重试。' : '');
    }).finally(() => { state.dashboardPromise = null; });
    return state.dashboardPromise;
  }

  function updatePresence(onlinePhase) {
    if (!config.presence) return;
    if (onlinePhase) {
      presence.dataset.state = onlinePhase;
      presenceLabel.textContent = onlinePhase === 'live' ? '实时统计' : '等待更新';
    } else {
      presenceLabel.textContent = `在线 ${formatNumber(state.traffic?.online)}`;
    }
  }

  function getOnlinePhase() {
    if (window.navigator?.onLine === false || state.trafficUnavailable) return 'unavailable';
    if (!state.traffic) return 'loading';
    return Date.now() - state.trafficAt < ONLINE_STALE_MS ? 'live' : 'unavailable';
  }

  function renderProgress() {
    const progress = state.dashboard?.progress;
    if (!progress) return emptyState();
    const value = progress.score == null ? null : numeric(progress.score, 0, 100, null);
    const score = node('p', 'obs-score');
    score.append(node('span', 'obs-score-number', value === null ? '—' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value)));
    score.append(node('span', 'obs-score-unit', '%'));
    const track = node('div', 'obs-progress-track');
    track.setAttribute('aria-hidden', 'true');
    if (value > 0) {
      const fill = node('span', 'obs-progress-fill');
      fill.style.setProperty('--obs-score', `${value}%`);
      track.append(fill);
    }
    const meter = node('div', 'obs-progress-meter');
    meter.append(score, track);
    const details = [];
    if (config.showLeader) details.push(['领先项目', progress.leaderName || '暂未形成领先项目']);
    if (config.showStage) details.push(['最远阶段', furthestStageLabel(progress)]);
    const content = node('div', 'obs-progress-content');
    content.append(meter);
    if (details.length) {
      const meta = node('div', 'obs-meta-grid');
      details.forEach(([label, value]) => {
        const card = node('div', 'obs-meta-card');
        card.append(node('p', 'obs-meta-label', label), node('p', 'obs-meta-value', value));
        meta.append(card);
      });
      content.append(meta);
    }
    setBody([content]);
  }

  function renderOnline() {
    const phase = getOnlinePhase();
    if (phase !== state.onlineView?.phase) {
      const panel = node('div', 'obs-online-panel');
      panel.dataset.state = phase;
      const count = node('strong', 'obs-online-count');
      const message = { live: '当前在线', loading: '正在读取在线人数…', unavailable: '在线人数暂不可用' }[phase];
      panel.append(count, node('p', 'obs-online-label', message));
      state.onlineView = { phase, count };
      setBody([panel]);
      updatePresence(phase);
    }
    const { count } = state.onlineView;
    const value = phase === 'live' ? formatNumber(state.traffic.online) : '—';
    if (count.textContent !== value) {
      count.textContent = value;
      count.style.setProperty('--obs-count-chars', String(Math.max(3, value.length)));
    }
  }

  function renderTimeline() {
    const timeline = Array.isArray(state.dashboard?.timeline) ? state.dashboard.timeline : [];
    if (!timeline.length) return emptyState('暂无新闻时间线数据。');
    const items = timeline.slice(0, config.items);
    const list = node('ol', 'obs-list');
    if (items.length <= 2) list.dataset.spread = '';
    items.forEach((item, index) => {
      const row = node('li', 'obs-list-item');
      row.append(node('span', 'obs-list-index', index + 1));
      const copy = node('div');
      copy.append(linkOrText(item.url, safeString(item.title, '未命名更新'), 'obs-list-title'));
      copy.append(node('p', 'obs-list-meta', `${formatDate(item.date)}${item.repo ? ` · ${item.repo}` : ''}`));
      row.append(copy);
      list.append(row);
    });
    setBody([list]);
  }

  function hasGithubMetadata(project) {
    const github = project?.github;
    return Boolean(github && typeof github === 'object' && !Array.isArray(github) &&
      ['pushedAt', 'stars', 'forks', 'openIssues'].some(key => github[key] !== null && github[key] !== undefined));
  }

  function isRealRepository(project) {
    return Boolean(project && hasGithubMetadata(project) && typeof project.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(project.repo) &&
      validHttpUrl(project.url) && new URL(project.url).hostname === 'github.com');
  }

  function isPrivateRecord(project) {
    return Boolean(project && !isRealRepository(project) && (project.private === true || project.sourceLabel || project.id?.startsWith('private-repo-')));
  }

  function rankedEntry(project, ranked = state.dashboard?.progress?.ranked) {
    const aliases = [project?.id, project?.slug, project?.repo];
    if (project?.private && project.slug === 'cgbj') aliases.push('community-build');
    return (Array.isArray(ranked) ? ranked : []).find(item => aliases.includes(item?.id)) || null;
  }

  function repositoryRank(project, ranked) {
    const entry = rankedEntry(project, ranked);
    const index = Array.isArray(ranked) ? ranked.indexOf(entry) : -1;
    return index < 0 ? Infinity : index;
  }

  function repositoryFingerprint(project, ranked) {
    const rank = rankedEntry(project, ranked);
    const score = projectProgress(project, ranked);
    return [
      project?.private ? 'private' : 'public',
      project?.id || '', project?.repo || '', project?.title || '',
      project?.url || '', project?.summary || '', project?.progress || '',
      project?.statusLabel || project?.status || '', project?.sourceLabel || '',
      project?.logo || '', repositoryRank(project, ranked), rank?.score ?? null,
      score, project?.github?.pushedAt ?? null,
    ];
  }

  function legacyRepositoryExists(privateProjects) {
    return privateProjects.some(project => project.id === 'private-repo-cgbj' || project.id === 'cgbj' || project.slug === 'cgbj');
  }

  function selectRepositories(dashboard) {
    const ranked = Array.isArray(dashboard?.progress?.ranked) ? dashboard.progress.ranked : [];
    const publicProjects = (dashboard?.projects || []).map(project => ({ ...project, private: false }));
    const configured = dashboard?.privateRepositories;
    const privateInput = Array.isArray(configured)
      ? configured
      : configured && typeof configured === 'object' && !Array.isArray(configured) ? [configured] : [];
    const privateProjects = privateInput.filter(isPrivateRecord).map(project => ({ ...project, private: true }));
    const legacy = dashboard?.communityBuild && !legacyRepositoryExists(privateProjects)
      ? [{ ...dashboard.communityBuild, id: 'private-repo-cgbj', slug: 'cgbj', private: true, sourceLabel: dashboard.communityBuild.sourceLabel || '社区构建' }] : [];
    const seen = new Set();
    return [...publicProjects, ...privateProjects, ...legacy]
      .filter(project => {
        const key = project.private
          ? `private:${project.id || project.slug || project.title || ''}`.toLowerCase()
          : `repo:${project.repo || project.id || project.title || ''}`.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => repositoryRank(a, ranked) - repositoryRank(b, ranked))
      .slice(0, config.items);
  }

  function projectProgress(project, ranked = state.dashboard?.progress?.ranked) {
    const rank = rankedEntry(project, ranked);
    return numeric(project?.score ?? rank?.score, 0, 100, null);
  }

  function safeLocalImageUrl(value) {
    return typeof value === 'string' && /^\/assets\/logos\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(value.trim()) ? value.trim() : '';
  }

  function archiveImageUrl(project) {
    const logo = safeLocalImageUrl(project?.logo);
    if (logo) return logo;
    if (project?.private) return '';
    const repo = project?.repo;
    const match = typeof repo === 'string' && /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/[A-Za-z0-9_.-]{1,100}$/.exec(repo);
    return match && !repo.endsWith('/.') && !repo.endsWith('/..')
      ? `/assets/repository-avatars/${match[1].toLowerCase()}` : '';
  }

  function renderArchive() {
    const projects = selectRepositories(state.dashboard);
    if (!projects.length) return emptyState('暂无工程档案。');
    const list = node('ol', 'obs-archive-list');
    if (projects.length <= 2) list.dataset.spread = '';
    projects.forEach(project => {
      const row = node('li', 'obs-archive-card');
      const heading = node('div', 'obs-archive-heading');
      const media = node('div', 'obs-archive-media');
      const imageUrl = archiveImageUrl(project);
      if (imageUrl) {
        const image = node('img', 'obs-archive-logo');
        image.src = imageUrl;
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => {
          image.remove();
          media.append(node('span', 'obs-archive-mark', project.private ? '私有' : 'PT'));
        }, { once: true });
        media.append(image);
      } else media.append(node('span', 'obs-archive-mark', project.private ? '私有' : 'PT'));
      const identity = node('div', 'obs-archive-identity');
      const title = linkOrText(isRealRepository(project) ? project.url : '', safeString(project.title, project.repo || project.id || '未命名项目'), 'obs-archive-title');
      const context = node('div', 'obs-archive-context');
      const repo = project.private ? safeString(project.sourceLabel, '私有仓库') : safeString(project.repo, 'GitHub 工程档案');
      context.append(node('p', 'obs-archive-repo', repo));
      if (!project.private && project.github?.pushedAt) {
        context.append(node('p', 'obs-archive-pushed', `最近推送 ${formatDate(project.github.pushedAt)}`));
      }
      identity.append(title, context);
      const badge = node('span', `obs-archive-badge${project.private ? ' is-private' : ''}`, project.private ? '私有仓库' : 'GitHub');
      heading.append(media, identity, badge);
      const score = projectProgress(project);
      const scoreRow = node('div', `obs-archive-score-row${score == null ? ' is-unknown' : ''}`);
      const stage = safeString(project.statusLabel, project.private ? project.sourceLabel : project.status || '公开记录');
      scoreRow.append(node('span', 'obs-archive-stage', stage), node('strong', 'obs-archive-score', score == null ? '评分待核实' : `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(score)}%`));
      const track = node('div', `obs-archive-track${score == null ? ' is-unknown' : ''}`);
      if (score > 0) {
        const fill = node('span', 'obs-archive-fill');
        fill.style.setProperty('--obs-score', `${score}%`);
        track.append(fill);
      }
      const latest = node('p', 'obs-archive-summary');
      latest.append(node('span', 'obs-archive-summary-label', '最新进展'), document.createTextNode(safeString(project.progress, project.summary || '暂无最新进展。')));
      row.append(heading, scoreRow, track, latest);
      list.append(row);
    });
    setBody([list]);
  }

  function mountDanmakuTrack() {
    if (!danmaku) return emptyState('弹幕暂时不可用。');
    const { CHIP_EDGE, STILL_VISIBLE_MS, measureChip, createFlight, pathsCollide, paintFlight } = trackRenderer;
    const layer = node('div', 'danmaku-layer obs-danmaku-layer');
    const placeholder = node('p', 'obs-empty obs-danmaku-placeholder', '等待实时弹幕…');
    setBody([layer, placeholder]);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const seen = new Set();
    const flying = new Map();
    let pending = [];
    let geometry;
    let frame;
    let stillTimer;
    let direction = -1;

    function drop(id) {
      flying.get(id)?.chip.remove();
      flying.delete(id);
    }

    function schedule() {
      if (!state.destroyed && frame === undefined && (pending.length || (!reduced.matches && flying.size))) {
        frame = window.requestAnimationFrame(step);
      }
    }

    function step(now) {
      frame = undefined;
      const { clientWidth: width, clientHeight: height } = layer;
      const baseline = height - CHIP_EDGE;
      const maxWidth = Math.min(280, width - 2 * CHIP_EDGE);
      if (maxWidth < 64 || baseline < 24) return;
      if (geometry?.width !== width || geometry?.baseline !== baseline) {
        // Re-measure pending chips in the available browser-source canvas.
        geometry = { width, baseline, right: CHIP_EDGE };
        for (const entry of pending) entry.measured = null;
        for (const id of flying.keys()) drop(id);
      }
      for (const [id, flight] of flying) {
        if (!reduced.matches && now - flight.start >= flight.duration) drop(id);
        else paintFlight(flight, now, reduced.matches);
      }
      pending = pending.filter(entry => now - entry.queuedAt <= DANMAKU_WAIT_MS);
      const burst = flying.size > 0 || pending.length > 1;
      while (pending.length && flying.size < DANMAKU_PENDING_LIMIT) {
        const entry = reduced.matches ? pending.at(-1) : pending[0];
        if (!entry.measured) {
          const { chip } = danmaku.createChip(entry.item);
          entry.measured = measureChip(layer, chip, entry.item, maxWidth, config.scale / 100);
        }
        const { width: chipWidth, height: chipHeight } = entry.measured;
        if (chipHeight > baseline || chipWidth > maxWidth + 1) {
          pending.splice(pending.indexOf(entry), 1);
          continue;
        }
        let flight;
        if (reduced.matches || !burst) {
          flight = createFlight(entry.measured, geometry, now);
        } else {
          for (const heading of [direction, -direction, 0]) {
            const candidate = createFlight(entry.measured, geometry, now, { direction: heading, burst });
            if (candidate && [...flying.values()].every(active => !pathsCollide(candidate, active, now))) {
              flight = candidate;
              if (heading) direction = -heading;
              break;
            }
          }
        }
        if (!flight) break;
        if (reduced.matches) {
          for (const id of flying.keys()) drop(id);
          pending = [];
          window.clearTimeout(stillTimer);
          stillTimer = window.setTimeout(() => drop(entry.item.id), STILL_VISIBLE_MS);
        } else pending.shift();
        paintFlight(flight, now, reduced.matches);
        flying.set(entry.item.id, flight);
        layer.append(flight.chip);
      }
      schedule();
    }

    function sync() {
      placeholder.hidden = state.danmakuActive && state.messages.length > 0;
      placeholder.textContent = state.danmakuActive ? '等待实时弹幕…' : '实时弹幕已暂停。';
      const ids = new Set(state.messages.map(item => item.id));
      pending = pending.filter(entry => ids.has(entry.item.id));
      for (const id of flying.keys()) if (!ids.has(id)) drop(id);
      const added = [];
      for (const item of state.messages) {
        if (!seen.has(item.id)) added.push({ item, queuedAt: window.performance.now(), measured: null });
        seen.add(item.id);
        if (seen.size > 500) seen.delete(seen.values().next().value);
      }
      pending = [...pending, ...added].slice(-DANMAKU_PENDING_LIMIT);
      schedule();
    }

    function syncMotion() {
      layer.dataset.reducedMotion = String(reduced.matches);
      // Reposition the currently displayed message when motion is disabled.
      if (reduced.matches) {
        const latest = [...flying.values()].at(-1);
        if (latest) pending.unshift({ item: latest.item, queuedAt: window.performance.now(), measured: null });
      }
      schedule();
    }
    reduced.addEventListener('change', syncMotion);
    syncMotion();
    const observer = window.ResizeObserver ? new window.ResizeObserver(schedule) : null;
    observer?.observe(layer);
    state.danmakuPlayback = {
      sync,
      stop() {
        observer?.disconnect();
        reduced.removeEventListener('change', syncMotion);
        window.cancelAnimationFrame(frame);
        window.clearTimeout(stillTimer);
      },
    };
  }

  function render() {
    if (config.type === 'online') return renderOnline();
    if (config.type === 'progress') renderProgress();
    else if (config.type === 'timeline') renderTimeline();
    else if (config.type === 'archive') renderArchive();
    else mountDanmakuTrack();
    updatePresence();
  }

  function addMessages(messages) {
    if (!danmaku || !state.danmakuActive || !Array.isArray(messages)) return;
    const byId = new Map(state.messages.map(message => [message.id, message]));
    messages.forEach(value => {
      const message = danmaku.parseItem(value);
      if (!message || state.removedIds.has(message.id)) return;
      if (config.hideGuests && message.member === false && !message.admin && !message.ai && !message.moderation) return;
      byId.set(message.id, message);
    });
    state.messages = [...byId.values()]
      .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0))
      .slice(-DANMAKU_RING_LIMIT);
    state.danmakuPlayback?.sync();
  }

  function recentPoll() {
    if (state.destroyed) return Promise.resolve();
    if (state.recentPromise) return state.recentPromise;
    const before = new Set(state.messages.map(message => message.id));
    state.recentPromise = requestJson(ENDPOINTS.danmakuRecent).then(payload => {
      if (!Array.isArray(payload?.messages)) throw new Error('Invalid recent messages');
      if (state.destroyed) return;
      if (!payload.partial) state.messages = state.messages.filter(message => !before.has(message.id));
      addMessages(payload?.messages);
      if (!state.streamConnected) setStatus('');
    }).catch(() => {
      if (!state.streamConnected) setStatus('弹幕暂时不可用，稍后自动重试。');
    }).finally(() => { state.recentPromise = null; });
    return state.recentPromise;
  }

  function startFallback() {
    if (state.fallbackTimer) return;
    void recentPoll();
    state.fallbackTimer = window.setInterval(() => { void recentPoll(); }, DANMAKU_RETRY_MS);
  }

  function stopFallback() {
    if (!state.fallbackTimer) return;
    window.clearInterval(state.fallbackTimer);
    state.fallbackTimer = null;
  }

  function retryStream() {
    if (state.destroyed || state.streamRetry) return;
    state.streamRetry = window.setTimeout(() => {
      state.streamRetry = null;
      openStream();
    }, DANMAKU_RETRY_MS);
  }

  function parseMessage(data) {
    try {
      addMessages([JSON.parse(data)]);
    } catch {
      // Ignore malformed public frames; never render untrusted transport text as HTML.
    }
  }

  function openStream() {
    if (state.destroyed || config.type !== 'danmaku') return;
    if (!('EventSource' in window)) {
      startFallback();
      return;
    }
    if (state.source) state.source.close();
    const source = new EventSource(ENDPOINTS.danmakuStream);
    state.source = source;
    source.onopen = () => {
      state.streamConnected = true;
      stopFallback();
      setStatus('');
      void recentPoll();
    };
    source.onmessage = event => parseMessage(event.data);
    source.addEventListener('availability', event => {
      try {
        const { active } = JSON.parse(event.data);
        if (typeof active !== 'boolean' || state.danmakuActive === active) return;
        state.danmakuActive = active;
        if (active) void recentPoll();
        else {
          state.messages = [];
          state.danmakuPlayback?.sync();
        }
      } catch { /* Ignore malformed notices. */ }
    });
    source.addEventListener('remove', event => {
      try {
        const { ids } = JSON.parse(event.data);
        if (!Array.isArray(ids)) return;
        for (const id of ids) if (typeof id === 'string') state.removedIds.add(id);
        while (state.removedIds.size > 192) state.removedIds.delete(state.removedIds.values().next().value);
        state.messages = state.messages.filter(message => !state.removedIds.has(message.id));
        state.danmakuPlayback?.sync();
      } catch { /* Ignore malformed notices. */ }
    });
    source.onerror = () => {
      state.streamConnected = false;
      source.close();
      startFallback();
      retryStream();
    };
  }

  function destroy() {
    state.destroyed = true;
    state.danmakuPlayback?.stop();
    stopFallback();
    if (state.streamRetry) window.clearTimeout(state.streamRetry);
    if (state.source) state.source.close();
  }

  render();
  void refreshData();
  const refreshTimer = window.setInterval(() => { if (!state.destroyed) void refreshData(); }, REFRESH_MS);
  if (config.type === 'danmaku') {
    startFallback();
    openStream();
  }
  if (config.type === 'online') {
    window.addEventListener('offline', () => {
      state.trafficUnavailable = true;
      if (!state.destroyed) renderOnline();
    });
    window.addEventListener('online', () => { void refreshData(); });
  }
  window.addEventListener('pagehide', () => {
    window.clearInterval(refreshTimer);
    destroy();
  }, { once: true });

  // Deliberately exposed only for the importer/tests; there is no writer UI.
  window.PortTrackerObs = Object.freeze({ config, endpoints: ENDPOINTS, refresh: refreshData, destroy });
})();
