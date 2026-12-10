(() => {
  'use strict';

  const t = (key, fallback, params) => window.SiteI18n?.t(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback);

  const PLAYLIST_API = '/GTA6PC-PortTracker/api/music/playlist';
  const PLAYLIST_REFRESH_MS = 6 * 60_000;
  // Several shared topbars load only player.js, including the restricted console.
  const playlistState = window.MusicPlayerState ?? {
    acceptPlaylist: payload => payload.tracks.length > 0,
    findTrackIndex: (tracks, id) => tracks.findIndex(track => track.id === id),
    restorePosition: (seconds, duration) => {
      if (!Number.isFinite(seconds) || seconds < 0) return 0;
      return Number.isFinite(duration) && duration > 0 ? Math.min(seconds, Math.max(0, duration - 0.25)) : seconds;
    },
  };
  const SOURCE_EXPIRY_MARGIN_MS = 60_000;
  const SOURCE_RETRY_DELAY_MS = 750;
  const cookieName = 'port_tracker_music';
  const trackKey = 'port_tracker_music_track';
  const modeKey = 'port_tracker_music_mode';
  const volumeKey = 'port_tracker_music_volume';
  const modeLabels = {
    shuffle: t('widgets.player.shuffle', '随机播放'),
    'repeat-list': t('widgets.player.repeatList', '列表循环'),
    'repeat-one': t('widgets.player.repeatOne', '单曲循环'),
  };
  const MAX_FAILURES = 3;
  const SEEK_STEP = 5;
  const LOCAL = Object.freeze({ id: 'local', name: 'LOADING', artists: [], durationMs: 0, cover: '', src: '/GTA6PC-PortTracker/assets/audio/loading.mp3' });
  const messages = {
    off: t('widgets.player.paused', '音乐已暂停。'),
    idle: t('widgets.player.stopped', '音乐已停止，可按播放键继续。'),
    waiting: t('widgets.player.autoplayBlocked', '浏览器限制了自动播放，可按播放键开始。'),
    loading: t('widgets.player.loading', '正在加载音乐。'),
    buffering: t('widgets.player.buffering', '音乐正在缓冲。'),
    error: t('widgets.player.error', '音乐播放失败，可稍后重试。'),
  };

  const $ = id => document.getElementById(id);
  const button = $('musicToggle');
  const panel = $('musicPanel');
  const audio = $('siteMusic');
  const status = $('musicStatus');
  if (!button || !panel || !audio || !status) return;
  const cover = $('musicCover');
  const title = $('musicTitle');
  const artist = $('musicArtist');
  const slider = $('musicProgress');
  const fill = $('musicProgressFill');
  const elapsed = $('musicElapsed');
  const total = $('musicDuration');
  const playButton = $('musicPlay');
  const prevButton = $('musicPrev');
  const nextButton = $('musicNext');
  const list = $('musicList');
  const notice = $('musicNotice');
  // Once the player is mounted, its state owns this label.
  playButton.removeAttribute('data-i18n-aria-label');

  const toggleCover = document.createElement('img');
  toggleCover.className = 'music-toggle-cover';
  toggleCover.alt = '';
  toggleCover.width = toggleCover.height = 32;
  toggleCover.decoding = 'async';
  toggleCover.referrerPolicy = 'no-referrer';
  toggleCover.hidden = true;
  // Without matching CSS, leave the template's single note in place.
  if (getComputedStyle(button).getPropertyValue('--music-toggle-cover').trim() === '1') button.prepend(toggleCover);
  for (const image of [cover, toggleCover]) {
    image.addEventListener('load', () => {
      if (image.naturalWidth && image.currentSrc === image.src) image.hidden = false;
    });
    image.addEventListener('error', () => { image.hidden = true; });
  }

  let wantsPlayback = readPreference() ?? true;
  let gestureRetryUsed = false;
  let mode = 'shuffle';
  try {
    const saved = localStorage.getItem(modeKey);
    if (Object.hasOwn(modeLabels, saved)) mode = saved;
  } catch { /* Keep the default when storage is disabled. */ }

  let tracks = [];
  const shuffleHistory = [];
  let index = -1;
  let state = 'off';
  let failures = 0;
  let requestId = 0;
  let loading;
  let playlistTimer;
  let playlistDeadline = Date.now() + PLAYLIST_REFRESH_MS;
  let loaded = false;
  let sourceRefresh;
  let lastSourceRefresh = -Infinity;
  let dragging = false;
  let announcedId;
  let progressTrackId;
  let firstProgressDisplayed = false;

  const current = () => tracks[index] || LOCAL;
  const artistsOf = track => track.artists.join(' / ');
  const canPlay = track => track?.availability === 'public';
  const canPause = () => state === 'playing' || state === 'loading' || state === 'buffering';
  const availabilityLabel = { vip: 'VIP', unavailable: t('widgets.player.unavailable', '暂不可播放') };

  function playableIndex(position, offset = 1) {
    for (let step = 0; step < tracks.length; step += 1) {
      const candidate = ((position + offset * step) % tracks.length + tracks.length) % tracks.length;
      if (canPlay(tracks[candidate])) return candidate;
    }
    return -1;
  }
  function randomPlayableIndex(exclude = -1) {
    const choices = tracks.flatMap((track, i) => canPlay(track) && i !== exclude ? [i] : []);
    if (!choices.length) return playableIndex(0);
    const sample = new Uint32Array(1);
    const limit = 2 ** 32 - (2 ** 32 % choices.length);
    try {
      do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
      return choices[sample[0] % choices.length];
    } catch {
      return choices[Math.floor(Math.random() * choices.length)];
    }
  }

  function rememberShuffleTrack(target) {
    if (mode !== 'shuffle' || index < 0 || index === target) return;
    shuffleHistory.push(index);
    if (shuffleHistory.length > tracks.length) shuffleHistory.shift();
  }

  function nextTrack(offset) {
    if (mode === 'shuffle') {
      if (offset < 0 && shuffleHistory.length) return shuffleHistory.pop();
      const target = randomPlayableIndex(index);
      if (offset > 0) rememberShuffleTrack(target);
      return target;
    }
    const startAt = index < 0 ? (offset > 0 ? 0 : tracks.length - 1) : index + offset;
    return playableIndex(startAt, offset);
  }

  function updateLoop() {
    audio.loop = current() === LOCAL || mode === 'repeat-one' || tracks.filter(canPlay).length === 1;
  }

  const sourceOf = track => track.src || `https://music.163.com/song/media/outer/url?id=${track.id}.mp3`;

  function clock(seconds) {
    const value = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  }

  function say(text) {
    if (text && status.textContent !== text) status.textContent = text;
  }

  function showNotice(text) {
    notice.textContent = text || '';
    notice.hidden = !text;
  }

  function readSavedTrack() {
    try { return localStorage.getItem(trackKey); } catch { return null; }
  }

  function saveTrack(track) {
    if (track.id === LOCAL.id) return;
    try { localStorage.setItem(trackKey, track.id); } catch { /* Private mode can block storage. */ }
  }

  function readPreference() {
    let preference;
    try {
      // Keep the legacy cookie compatible with previous versions and rollbacks.
      for (const entry of document.cookie.split(';')) {
        const cookie = entry.trim();
        if (!cookie.startsWith(`${cookieName}=`)) continue;
        const value = cookie.slice(cookieName.length + 1);
        if (value === 'off' || value === 'paused') return false;
        if (value === 'on' || value === 'playing') preference = true;
      }
    } catch { /* The current page can still play or pause without cookies. */ }
    return preference;
  }

  function writePreference() {
    try {
      document.cookie = `${cookieName}=${wantsPlayback ? 'on' : 'off'}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch { /* The switch still works until the page reloads. */ }
  }

  function readSource(item) {
    if (typeof item.src !== 'string' || item.src.length > 2048 || !Number.isSafeInteger(item.srcExpiresAt)) return {};
    let url;
    try { url = new URL(item.src); } catch { return {}; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !/^m\d{1,4}\.music\.126\.net$/.test(url.hostname) || !/^\/\d{14}\/[A-Za-z0-9_/-]+\.mp3$/i.test(url.pathname)) return {};
    return { src: url.href, srcExpiresAt: item.srcExpiresAt };
  }

  function hasFreshSource(track) {
    return Boolean(track?.src && track.srcExpiresAt > Date.now() + SOURCE_EXPIRY_MARGIN_MS);
  }

  // Accept only the fields the server promises, so a bad response cannot inject markup or URLs.
  function readTracks(payload) {
    if (!payload || !Array.isArray(payload.tracks)) return [];
    return payload.tracks.flatMap(item => {
      if (!item || typeof item.id !== 'string' || !/^[1-9]\d{0,19}$/.test(item.id) || typeof item.name !== 'string' || !item.name) return [];
      const artists = Array.isArray(item.artists) ? item.artists.filter(name => typeof name === 'string' && name).slice(0, 8) : [];
      const coverUrl = typeof item.cover === 'string' && /^https:\/\/p[1-4]\.music\.126\.net\//.test(item.cover) ? item.cover : '';
      const durationMs = Number.isSafeInteger(item.durationMs) && item.durationMs > 0 ? item.durationMs : 0;
      const availability = item.availability === undefined ? 'public' :
        ['public', 'vip', 'unavailable'].includes(item.availability) ? item.availability : 'unavailable';
      return [{ id: item.id, name: item.name, artists, durationMs, cover: coverUrl, availability,
        ...(availability === 'public' ? readSource(item) : {}) }];
    });
  }

  function fetchPlaylist() {
    return fetch(PLAYLIST_API, { cache: 'no-store', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout?.(10000) })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null);
  }

  async function updateSources(trackId) {
    if (!sourceRefresh && Date.now() - lastSourceRefresh >= 5000) {
      sourceRefresh = (async () => {
        let received = readTracks(await fetchPlaylist());
        if (!received.some(track => track.id === trackId && hasFreshSource(track))) {
          // The mirror can serve its previous snapshot while refreshing in the background.
          await new Promise(resolve => setTimeout(resolve, SOURCE_RETRY_DELAY_MS));
          received = readTracks(await fetchPlaylist());
        }
        const sources = new Map(received.filter(hasFreshSource).map(({ id, src, srcExpiresAt }) => [id, { src, srcExpiresAt }]));
        for (const track of tracks) {
          const source = sources.get(track.id);
          // Leave the active URL intact while audio is already playing it.
          if (source && (!track.src || track.src !== audio.getAttribute('src') || audio.paused)) Object.assign(track, source);
        }
      })().finally(() => {
        lastSourceRefresh = Date.now();
        sourceRefresh = undefined;
      });
    }
    await sourceRefresh;
  }

  function loadPlaylist({ refresh = false } = {}) {
    if (!loading) {
      loading = fetchPlaylist().then(payload => {
        const next = readTracks(payload);
        if (!playlistState.acceptPlaylist({ tracks: next })) {
          showNotice(refresh && tracks.length ? t('widgets.player.refreshFailed', '歌单刷新失败，继续使用上一份歌单。') : t('widgets.player.playlistUnavailable', '歌单暂时无法读取，先播放本站曲目 LOADING。'));
          if (!tracks.length) {
            renderList();
            renderTrack();
          }
          return false;
        }
        // Selection and playback can change while a refresh is in flight.
        const previousTrack = current();
        const hasSource = audio.getAttribute('src') === sourceOf(previousTrack);
        const previousTime = hasSource ? audio.currentTime : 0;
        const resume = hasSource && wantsPlayback && canPause();
        const replaceStartupFallback = !loaded && hasSource && previousTrack === LOCAL;
        loaded = true;
        const foundCurrent = playlistState.findTrackIndex(next, previousTrack.id);
        tracks = next;
        const saved = playlistState.findTrackIndex(tracks, readSavedTrack());
        shuffleHistory.length = 0;
        if (canPlay(tracks[foundCurrent])) index = foundCurrent;
        else if (hasSource && previousTrack === LOCAL && !replaceStartupFallback) index = -1;
        else if (canPlay(tracks[saved])) index = saved;
        else index = mode === 'shuffle' ? randomPlayableIndex() : playableIndex(0);
        showNotice('');
        renderList();
        renderTrack();
        if (hasSource && (refresh && previousTrack !== LOCAL || replaceStartupFallback)) {
          const updatedTrack = current();
          const nextSource = sourceOf(updatedTrack);
          if (updatedTrack.id === previousTrack.id) {
            if (audio.getAttribute('src') !== nextSource) {
              replaceSource(nextSource, previousTime, resume, updatedTrack.durationMs / 1000);
            }
          } else if (resume) {
            void start(index);
          } else {
            requestId += 1;
            audio.removeAttribute('src');
            audio.load();
          }
        }
        return true;
      }).finally(() => { loading = undefined; });
    }
    return loading;
  }

  function replaceSource(source, position, resume, duration) {
    const request = ++requestId;
    if (resume) setState('loading');
    audio.pause();
    audio.src = source;
    const restore = () => {
      audio.removeEventListener('loadedmetadata', restore);
      if (audio.getAttribute('src') !== source) return;
      audio.currentTime = playlistState.restorePosition(position, Number.isFinite(audio.duration) ? audio.duration : duration);
      renderProgress(audio.currentTime, { immediate: true });
    };
    audio.addEventListener('loadedmetadata', restore, { once: true });
    audio.load();
    if (audio.readyState >= 1) restore();
    if (resume) void attemptPlayback(request);
  }

  function schedulePlaylistRefresh() {
    window.clearTimeout(playlistTimer);
    const delay = Math.max(0, playlistDeadline - Date.now());
    playlistTimer = window.setTimeout(async () => {
      try {
        await loadPlaylist({ refresh: true });
      } finally {
        playlistDeadline += PLAYLIST_REFRESH_MS;
        if (playlistDeadline <= Date.now()) playlistDeadline = Date.now() + PLAYLIST_REFRESH_MS;
        schedulePlaylistRefresh();
      }
    }, delay);
  }

  function duration() {
    if (Number.isFinite(audio.duration) && audio.duration > 0 && audio.getAttribute('src') === sourceOf(current())) return audio.duration;
    return current().durationMs / 1000;
  }

  function renderProgress(seconds = audio.currentTime, { immediate = false } = {}) {
    const length = duration();
    const position = Math.min(Math.max(Number.isFinite(seconds) ? seconds : 0, 0), length || 0);
    const ratio = length > 0 ? position / length : 0;
    const trackId = current().id;
    if (trackId !== progressTrackId) {
      progressTrackId = trackId;
      firstProgressDisplayed = false;
      fill.classList.remove('is-first-progress');
    }
    if (immediate || firstProgressDisplayed || state !== 'playing') {
      fill.classList.remove('is-first-progress');
      fill.style.transition = 'none';
      fill.style.transform = `scaleX(${ratio})`;
      requestAnimationFrame(() => { fill.style.transition = ''; });
      if (state === 'playing' && ratio > 0) firstProgressDisplayed = true;
    } else {
      fill.classList.add('is-first-progress');
      fill.style.transform = `scaleX(${ratio})`;
      firstProgressDisplayed = true;
    }
    fill.style.transform = `scaleX(${ratio})`;
    elapsed.textContent = clock(position);
    total.textContent = clock(length);
    slider.setAttribute('aria-valuemax', String(Math.round(length)));
    slider.setAttribute('aria-valuenow', String(Math.round(position)));
    slider.setAttribute('aria-valuetext', `${clock(position)} / ${clock(length)}`);
  }

  function setCover(image, url) {
    if (image.getAttribute('src') === (url || null)) return;
    image.hidden = true;
    if (url) image.src = url;
    else image.removeAttribute('src');
  }

  function syncToggleCover() {
    if (toggleCover.parentElement === button) setCover(toggleCover, wantsPlayback ? current().cover : '');
  }

  function renderTrack() {
    const track = current();
    title.textContent = track.name;
    title.title = track.name;
    artist.textContent = track.id === LOCAL.id ? t('widgets.player.localAudio', '本站音频') : artistsOf(track) || t('widgets.player.unknownArtist', '未知歌手');
    setCover(cover, track.cover);
    syncToggleCover();
    for (const item of list.querySelectorAll('button[data-index]')) {
      const selected = Number(item.dataset.index) === index;
      if (selected) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
    updateLoop();
    const playableCount = tracks.filter(canPlay).length;
    prevButton.disabled = nextButton.disabled = playableCount < (track === LOCAL ? 1 : 2);
    renderProgress(audio.getAttribute('src') === sourceOf(track) ? audio.currentTime : 0, { immediate: true });
  }

  function renderList() {
    const items = tracks.map((track, position) => {
      const item = document.createElement('li');
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.className = 'music-item';
      choose.dataset.index = String(position);
      choose.disabled = !canPlay(track);
      const number = document.createElement('span');
      number.className = 'music-item-index';
      number.textContent = String(position + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.className = 'music-item-name';
      name.textContent = track.name;
      name.title = track.name;
      const by = document.createElement('span');
      by.className = 'music-item-artist';
      const availability = availabilityLabel[track.availability];
      by.textContent = artistsOf(track);
      if (availability) {
        const badge = document.createElement('span');
        badge.className = 'music-item-availability';
        badge.textContent = availability;
        name.append(' ', badge);
      }
      choose.append(number, name, by);
      choose.setAttribute('aria-label', [number.textContent, track.name, by.textContent, availability].filter(Boolean).join(t('widgets.player.listSeparator', '，')));
      item.append(choose);
      return item;
    });
    list.hidden = items.length === 0;
    list.replaceChildren(...items);
  }

  function setState(next, { quiet = false } = {}) {
    state = next;
    button.dataset.state = panel.dataset.state = next;
    button.dataset.intent = wantsPlayback ? 'playing' : 'paused';
    playButton.setAttribute('aria-label', canPause() ? t('widgets.player.pause', '暂停') : t('widgets.player.play', '播放'));
    const track = current();
    syncToggleCover();
    button.title = next === 'playing' ? t('widgets.player.currentTitle', '音乐播放器：{title}', { title: track.name })
      : next === 'waiting' ? messages.waiting
      : t('widgets.player.playerTitle', '音乐播放器');
    if (next === 'playing') {
      if (announcedId !== track.id) {
        announcedId = track.id;
        const by = track.id === LOCAL.id ? '' : artistsOf(track);
        say(by ? t('widgets.player.nowPlayingBy', '正在播放：{title}，{artist}。', { title: track.name, artist: by })
          : t('widgets.player.nowPlaying', '正在播放：{title}。', { title: track.name }));
      }
    } else {
      if (!quiet) say(messages[next]);
      if (next !== 'loading' && next !== 'buffering') announcedId = undefined;
    }
  }

  async function start(position, { fromGesture = false } = {}) {
    if (!wantsPlayback) return;
    if (fromGesture && state === 'waiting') gestureRetryUsed = true;
    const target = position < 0 ? -1 : playableIndex(position);
    if (target === index && (state === 'playing' || state === 'buffering') && !audio.paused && !audio.ended &&
        audio.getAttribute('src') === sourceOf(current())) return;
    const request = ++requestId;
    index = target;
    let track = current();
    saveTrack(track);
    renderTrack();
    setState('loading');
    if (track !== LOCAL && track.src && !hasFreshSource(track)) {
      // A direct user play must call audio.play() before leaving the gesture.
      if (!fromGesture && location.protocol === 'http:') {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        await updateSources(track.id);
        if (request !== requestId || !wantsPlayback) return;
        track = current();
      }
      if (!hasFreshSource(track)) delete track.src;
    }
    const source = sourceOf(track);
    if (audio.getAttribute('src') !== source) audio.src = source;
    else if (audio.error) audio.load();
    return attemptPlayback(request);
  }

  async function attemptPlayback(request) {
    try {
      await audio.play();
    } catch (error) {
      if (request !== requestId || !wantsPlayback) return;
      if (error?.name === 'NotAllowedError') setState('waiting');
      else if (error?.name !== 'AbortError') fail(request);
      else if (state === 'loading' && audio.paused) setState('idle');
    }
  }

  // One failure per request: play() rejection and the media error event report the same problem.
  let failedRequest = 0;
  function fail(request) {
    if (request !== requestId || failedRequest === request) return;
    failedRequest = request;
    failures += 1;
    if (current().id === LOCAL.id) {
      failures = 0;
      audio.pause();
      setState('error');
      showNotice(t('widgets.player.unableToPlay', '暂时无法播放。'));
      return;
    }
    const next = playableIndex(index + 1);
    if (failures < MAX_FAILURES && next >= 0 && next !== index) return void start(next);
    // Select the local recording after repeated failures and keep the playlist available.
    failures = 0;
    requestId += 1;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    index = -1;
    renderTrack();
    setState('error');
    showNotice(t('widgets.player.fallbackNotice', '暂时无法播放网易云歌单，已换成本站曲目 LOADING。'));
    say(t('widgets.player.fallbackStatus', '暂时无法播放。已换成本站曲目 LOADING，可按播放键收听。'));
  }

  function play(position = index) {
    wantsPlayback = true;
    writePreference();
    const attempt = start(position, { fromGesture: true });
    if (!loaded) void loadPlaylist();
    return attempt;
  }

  function pause({ persist = true } = {}) {
    wantsPlayback = false;
    if (persist) writePreference();
    requestId += 1;
    audio.pause();
    setState('off');
  }

  function step(offset) {
    if (playableIndex(0) < 0) return;
    failures = 0;
    if (offset < 0 && audio.currentTime > 3 && audio.getAttribute('src') === sourceOf(current())) {
      audio.currentTime = 0;
      return renderProgress(0);
    }
    const target = nextTrack(offset);
    if (wantsPlayback && state !== 'error') return void start(target, { fromGesture: true });
    index = target;
    saveTrack(current());
    renderTrack();
  }

  function seekTo(seconds) {
    const length = duration();
    if (!(length > 0)) return;
    const value = Math.min(Math.max(seconds, 0), length);
    if (audio.getAttribute('src') === sourceOf(current()) && audio.readyState > 0) audio.currentTime = value;
    renderProgress(value, { immediate: true });
  }

  function pointerSeconds(event) {
    const box = slider.getBoundingClientRect();
    return box.width > 0 ? ((event.clientX - box.left) / box.width) * duration() : 0;
  }

  function setOpen(open, { restoreFocus = false } = {}) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open && (!loaded || tracks.length === 0)) loadPlaylist();
    if (!open && restoreFocus) button.focus();
  }

  button.addEventListener('click', () => setOpen(panel.hidden));
  playButton.addEventListener('click', () => {
    if (canPause()) pause();
    else void play();
  });
  prevButton.addEventListener('click', () => step(-1));
  nextButton.addEventListener('click', () => step(1));
  list.addEventListener('click', event => {
    const choose = event.target.closest('button[data-index]');
    if (!choose || choose.disabled) return;
    failures = 0;
    const target = Number(choose.dataset.index);
    rememberShuffleTrack(target);
    void play(target);
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    const inside = panel.contains(document.activeElement) || document.activeElement === button;
    setOpen(false, { restoreFocus: inside });
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false);
  });

  void loadPlaylist({ refresh: true }).finally(() => {
    playlistDeadline = Date.now() + PLAYLIST_REFRESH_MS;
    schedulePlaylistRefresh();
  });

  slider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !(duration() > 0)) return;
    dragging = true;
    slider.setPointerCapture?.(event.pointerId);
    renderProgress(pointerSeconds(event), { immediate: true });
    event.preventDefault();
  });
  slider.addEventListener('pointermove', event => {
    if (dragging) renderProgress(pointerSeconds(event), { immediate: true });
  });
  const endDrag = event => {
    if (!dragging) return;
    dragging = false;
    if (event.type === 'pointerup') seekTo(pointerSeconds(event));
    else renderProgress();
  };
  slider.addEventListener('pointerup', endDrag);
  slider.addEventListener('pointercancel', endDrag);
  slider.addEventListener('keydown', event => {
    const length = duration();
    const now = Number(slider.getAttribute('aria-valuenow')) || 0;
    const target = {
      ArrowLeft: now - SEEK_STEP, ArrowDown: now - SEEK_STEP,
      ArrowRight: now + SEEK_STEP, ArrowUp: now + SEEK_STEP,
      PageDown: now - length / 10, PageUp: now + length / 10,
      Home: 0, End: length,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    seekTo(target);
  });

  audio.addEventListener('timeupdate', () => { if (!dragging) renderProgress(); });
  audio.addEventListener('loadedmetadata', () => renderProgress());
  audio.addEventListener('playing', () => {
    if (!wantsPlayback || audio.paused || audio.currentSrc !== new URL(sourceOf(current()), document.baseURI).href) return;
    failures = 0;
    if (current() !== LOCAL) showNotice('');
    setState('playing');
  });
  audio.addEventListener('waiting', () => { if (state === 'playing') setState('buffering'); });
  audio.addEventListener('pause', () => {
    // Browser interruptions and source swaps do not make a playback choice for the visitor.
    if (audio.paused && (state === 'playing' || state === 'buffering')) setState('idle');
  });
  audio.addEventListener('ended', () => {
    if (wantsPlayback && index >= 0) void start(mode === 'repeat-one' ? index : nextTrack(1));
  });
  audio.addEventListener('error', () => {
    if (wantsPlayback && audio.error && audio.getAttribute('src')) fail(requestId);
  });

  function tryAfterGesture(event) {
    if (!event.isTrusted || event.defaultPrevented || !wantsPlayback || gestureRetryUsed || state !== 'waiting') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || event.button > 0) return;
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key.length !== 1) return;
    // Interactive controls and dialogs own their gestures, including keyboard-generated clicks.
    if (panel.contains(event.target) || event.target.closest?.(
      'a, button, input, select, textarea, label, summary, [contenteditable], [role="button"], [role="link"], [aria-haspopup], dialog, [role="dialog"]',
    )) return;
    if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([hidden])')) return;
    void start(index, { fromGesture: true });
  }
  document.addEventListener('click', tryAfterGesture);
  document.addEventListener('keydown', tryAfterGesture);

  // Media keys are explicit controls. A generic pause event is not.
  try {
    navigator.mediaSession?.setActionHandler('play', () => { void play(); });
    navigator.mediaSession?.setActionHandler('pause', () => pause());
  } catch { /* The popup remains usable without Media Session actions. */ }

  function mountVolume(controls) {
    const row = document.createElement('div');
    row.className = 'music-volume';
    const label = document.createElement('label');
    label.textContent = t('widgets.player.volume', '音量');

    // Some devices only allow media volume to be changed with system controls.
    const originalVolume = audio.volume;
    const probe = originalVolume === 0.5 ? 0.75 : 0.5;
    audio.volume = probe;
    if (audio.volume !== probe) {
      const hint = document.createElement('span');
      hint.textContent = t('widgets.player.deviceVolume', '请用设备音量键调节');
      row.append(label, hint);
      controls.after(row);
      return row;
    }
    audio.volume = originalVolume;
    try {
      const saved = localStorage.getItem(volumeKey);
      if (saved !== null && /^(?:100|[1-9]?\d)$/.test(saved)) audio.volume = Number(saved) / 100;
    } catch { /* Keep the current volume when storage is disabled. */ }

    const slider = document.createElement('input');
    slider.id = 'musicVolume';
    label.htmlFor = slider.id;
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(Math.round(audio.volume * 100));
    const value = document.createElement('span');
    value.className = 'music-volume-value';
    value.setAttribute('aria-hidden', 'true');
    function showVolume() {
      value.textContent = `${slider.value}%`;
      slider.setAttribute('aria-valuetext', value.textContent);
      slider.style.setProperty('--player-volume', value.textContent);
    }
    showVolume();
    slider.addEventListener('input', () => {
      audio.volume = slider.valueAsNumber / 100;
      showVolume();
    });
    slider.addEventListener('change', () => {
      try { localStorage.setItem(volumeKey, slider.value); } catch { /* Keep the setting for this page. */ }
    });
    row.append(label, slider, value);
    controls.after(row);
    return row;
  }

  const modes = document.createElement('div');
  modes.className = 'music-modes';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', t('widgets.player.playbackMode', '播放模式'));
  for (const [value, text] of Object.entries(modeLabels)) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'port-tracker-music-mode';
    input.value = value;
    input.checked = value === mode;
    const caption = document.createElement('span');
    caption.textContent = text;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      mode = value;
      shuffleHistory.length = 0;
      updateLoop();
      try { localStorage.setItem(modeKey, mode); } catch { /* Keep the selection for this page. */ }
    });
    label.append(input, caption);
    modes.append(label);
  }
  mountVolume(playButton.parentElement).after(modes);

  renderList();
  renderTrack();
  setOpen(false);
  function autoplay() {
    const request = ++requestId;
    setState('loading');
    void loadPlaylist().then(() => {
      if (request === requestId && wantsPlayback) void start(index);
    });
  }

  if (wantsPlayback) autoplay();
  else setState('off', { quiet: true });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const preference = readPreference();
    if (preference === false && wantsPlayback) pause({ persist: false });
    else if (preference === true && !wantsPlayback) {
      wantsPlayback = true;
      gestureRetryUsed = false;
      autoplay();
    }
  });
})();
