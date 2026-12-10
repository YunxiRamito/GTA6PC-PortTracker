(() => {
  'use strict';

  const history = document.querySelector('#danmakuHistory');
  const list = document.querySelector('#danmakuHistoryList');
  if (!history || !list) return;

  const i18n = window.SiteI18n;
  const locale = i18n?.locale ?? 'zh-CN';
  const target = locale === 'zh-CN' ? 'zh' : locale;
  const onlineTarget = ({ 'zh-CN': 'zh-CN', 'zh-Hant': 'zh-TW', en: 'en', ja: 'ja' })[locale] ?? 'zh-CN';
  const sources = ['zh', 'zh-Hant', 'en', 'ja'].filter(language => language !== target);
  const fallback = {
    toggle: '自动翻译', cancel: '取消', turnOff: '关闭翻译', retry: '重试', modeLegend: '翻译方式',
    modeButton: '翻译方式 · {mode}', modeOnlineShort: '在线', modeBrowserShort: '设备端', privacySummary: '隐私与额度说明',
    modeBrowser: '设备端 · 浏览器语言模型', modeOnline: '在线 · MyMemory（无需下载）',
    privacy: '匿名额度为每日 5,000 字符，且可能变动；译文质量可能不稳定。',
    checking: '正在检查浏览器语言模型…',
    noModels: '设备暂不支持当前翻译语言；可选择在线模式。', idle: '按页面语言翻译。设备端首次使用可能下载语言包。',
    onlineConsent: '启动后，弹幕原文将逐条发送给 MyMemory。', onlineUnavailable: '此页面不支持在线翻译。',

    modelTasks: '准备浏览器语言包 · 已完成 {done}/{total} 项。',
    modelLoading: '准备语言模型 · {done}/{total} · {model}',
    modelDownloading: '下载单个语言模型 · {done}/{total} · {model} · {percent}%',
    modelInitializing: '传输完成，正在启动模型 · {done}/{total} · {model}',
    enabled: '设备端翻译已开启。', browserPreparing: '设备端翻译可用 · 模型已就绪 {ready}/{total}，仍在准备 {pending} 项。',
    browserPartial: '设备端翻译已开启 · {ready}/{total} 项就绪，{failed} 项不可用。',
    browserPartialStalled: '设备端翻译已开启 · {ready}/{total} 项就绪；无进度：{models}。',
    browserPartialTimeout: '设备端翻译已开启 · {ready}/{total} 项就绪；超时：{models}。',
    failed: '浏览器语言模型未能启动。请稍后重试。', stalled: '模型没有进度，已取消：{models}。请检查网络后重试。',
    timedOut: '语言模型准备达到硬性时限，已取消。请检查网络后重试。',
    onlineActive: 'MyMemory 在线翻译已开启；请求逐条发送。', onlineSending: '正在向 MyMemory 请求一条译文…',
    onlineNoResult: '服务未返回译文；原文保留。', onlineLongSkipped: '有弹幕超过在线服务单次文本限制，已跳过并保留原文。',
    onlineQuota: 'MyMemory 表示匿名额度已用尽；已停止发送。本页不会继续尝试。',
    onlineRateLimited: 'MyMemory 暂时限制请求（HTTP 429）；已停止本轮，请稍后重试。',
    onlineError: '在线翻译暂不可用；原文保留。请稍后重试。', onlineTimeout: '在线翻译请求超时并已取消；原文保留。',
    messageTimeout: '单条翻译超时；原文保留，继续处理其他弹幕。',
    label: '自动译文', detector: '语言检测', langZh: '简体中文', langHant: '繁體中文', langEn: '英语', langJa: '日语',
  };
  const text = (key, values) => {
    const message = i18n?.t?.(`widgets.danmaku.translate.${key}`, fallback[key] ?? key, values) ?? fallback[key] ?? key;
    return String(message).replace(/\{([\w]+)\}/g, (part, name) =>
      values && Object.hasOwn(values, name) ? String(values[name]) : part);
  };

  const MODEL_STALL_MS = 35_000;
  const MODEL_LIMIT_MS = 120_000;
  const AVAILABILITY_LIMIT_MS = 4_000;
  const MESSAGE_LIMIT_MS = 15_000;
  const REMOTE_LIMIT_MS = 15_000;
  const REMOTE_MIN_INTERVAL_MS = 1_100;
  const REMOTE_MAX_BYTES = 500;
  const CACHE_LIMIT = 180;
  const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get';
  const detectorAPI = window.LanguageDetector;
  const translatorAPI = window.Translator;
  const AbortControllerAPI = window.AbortController;
  const localSupported = Boolean(window.isSecureContext && typeof AbortControllerAPI === 'function' &&
    typeof detectorAPI?.create === 'function' && typeof translatorAPI?.create === 'function');
  // The thanks page retains its stricter connect-src (home CSP is the only policy changed for this feature).
  const remoteSupported = !/^\/thanks\/?$/.test(window.location?.pathname ?? '') &&
    typeof AbortControllerAPI === 'function' && typeof window.fetch === 'function';

  const controls = document.createElement('div');
  controls.className = 'danmaku-translate-control';
  const actions = document.createElement('div');
  actions.className = 'danmaku-translate-actions';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'danmaku-translate-start';
  toggle.textContent = text('toggle');
  toggle.setAttribute('aria-pressed', 'false');
  toggle.setAttribute('aria-describedby', 'danmakuTranslateStatus danmakuTranslateConsent');

  const modeButton = document.createElement('button');
  modeButton.type = 'button';
  modeButton.className = 'danmaku-translate-mode-button';
  modeButton.setAttribute('aria-expanded', 'false');
  modeButton.setAttribute('aria-controls', 'danmakuTranslateMenu');
  const modeButtonLabel = document.createElement('span');
  const svgNS = 'http://www.w3.org/2000/svg';
  const chevron = document.createElementNS(svgNS, 'svg');
  chevron.setAttribute('class', 'ui-icon');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.setAttribute('focusable', 'false');
  const chevronSymbol = document.createElementNS(svgNS, 'use');
  chevronSymbol.setAttribute('href', '/GTA6PC-PortTracker/assets/ui/fluent.svg#chevron-down');
  chevron.append(chevronSymbol);
  modeButton.append(modeButtonLabel, chevron);

  const modeMenu = document.createElement('div');
  modeMenu.className = 'danmaku-translate-menu';
  modeMenu.id = 'danmakuTranslateMenu';
  modeMenu.hidden = true;
  modeMenu.inert = true;
  const modes = document.createElement('fieldset');
  modes.className = 'danmaku-translate-modes';
  modes.setAttribute('aria-label', text('modeLegend'));
  const browserLabel = document.createElement('label');
  browserLabel.className = 'danmaku-translate-mode-option';
  const browserRadio = document.createElement('input');
  browserRadio.type = 'radio';
  browserRadio.name = 'danmaku-translate-mode';
  browserRadio.value = 'browser';
  browserRadio.checked = false;
  browserRadio.disabled = !localSupported;
  const browserText = document.createElement('span');
  browserText.textContent = text('modeBrowser');
  browserLabel.append(browserRadio, browserText);
  const onlineLabel = document.createElement('label');
  onlineLabel.className = 'danmaku-translate-mode-option';
  const onlineRadio = document.createElement('input');
  onlineRadio.type = 'radio';
  onlineRadio.name = 'danmaku-translate-mode';
  onlineRadio.value = 'online';
  onlineRadio.checked = true;
  onlineRadio.disabled = !remoteSupported;
  onlineRadio.setAttribute('aria-describedby', 'danmakuTranslateConsent');
  const onlineText = document.createElement('span');
  onlineText.textContent = text('modeOnline');
  onlineLabel.append(onlineRadio, onlineText);
  modes.append(onlineLabel, browserLabel);

  const privacy = document.createElement('details');
  privacy.className = 'danmaku-translate-privacy';
  privacy.id = 'danmakuTranslatePrivacy';
  const privacySummary = document.createElement('summary');
  privacySummary.textContent = text('privacySummary');
  const consent = document.createElement('p');
  consent.id = 'danmakuTranslateConsent';
  consent.className = 'danmaku-translate-consent';
  consent.textContent = text('onlineConsent');
  const privacyText = document.createElement('p');
  privacyText.textContent = text('privacy');
  privacy.append(privacySummary, privacyText);
  modeMenu.append(modes, consent, privacy);

  const status = document.createElement('p');
  status.id = 'danmakuTranslateStatus';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  if (!remoteSupported) status.textContent = text('onlineUnavailable');
  actions.append(toggle, modeButton);
  controls.append(actions, modeMenu, status);
  list.before(controls);

  const cache = new Map();
  let session = null;
  let selectedMode = 'online';
  let localAvailabilityChecked = !localSupported;
  let localAvailable = false;
  let availableSources = sources;
  let remoteQuotaFinished = false;
  let remoteLastStartedAt = 0;
  let retryLabel = false;

  function setStatus(key, values) {
    const next = key ? text(key, values) : '';
    if (status.textContent !== next) status.textContent = next;
  }

  function closeModeMenu(restoreFocus = false) {
    modeMenu.inert = true;
    modeMenu.hidden = true;
    modeButton.setAttribute('aria-expanded', 'false');
    privacy.open = false;
    if (restoreFocus) modeButton.focus();
  }

  function updateControls() {
    const active = Boolean(session);
    browserRadio.disabled = !localSupported || (localAvailabilityChecked && !localAvailable);
    onlineRadio.disabled = !remoteSupported || remoteQuotaFinished;
    toggle.disabled = active ? false : selectedMode === 'browser'
      ? !localSupported || !localAvailabilityChecked || !localAvailable
      : !remoteSupported || remoteQuotaFinished;
    toggle.setAttribute('aria-pressed', String(active));
    toggle.textContent = text(active ? (session.ready ? 'turnOff' : 'cancel') : retryLabel ? 'retry' : 'toggle');
    const online = selectedMode === 'online';
    toggle.title = active ? '' : text(online ? 'onlineConsent' : 'idle');
    toggle.setAttribute('aria-describedby', online && !active ? 'danmakuTranslateStatus danmakuTranslateConsent' : 'danmakuTranslateStatus');
    const modeName = text(online ? 'modeOnlineShort' : 'modeBrowserShort');
    modeButtonLabel.textContent = text('modeButton', { mode: modeName });
  }

  function availability(api, options) {
    try { return Promise.resolve(api.availability?.(options)).catch(() => undefined); }
    catch { return Promise.resolve(undefined); }
  }

  async function checkModels() {
    if (!localSupported) return;
    let timer;
    const unknown = {};
    const checks = Promise.all([availability(detectorAPI), ...sources.map(sourceLanguage =>
      availability(translatorAPI, { sourceLanguage, targetLanguage: target }))]);
    const result = await Promise.race([checks, new Promise(resolve => {
      timer = setTimeout(() => resolve(unknown), AVAILABILITY_LIMIT_MS);
    })]);
    clearTimeout(timer);
    localAvailabilityChecked = true;
    if (result === unknown) {
      availableSources = sources;
      localAvailable = true;
    } else {
      const [detector, ...pairs] = result;
      availableSources = sources.filter((_, index) => pairs[index] !== 'unavailable');
      localAvailable = detector !== 'unavailable' && availableSources.length > 0;
    }
    if (selectedMode === 'browser' && !session) setStatus(localAvailable ? null : 'noModels');
    updateControls();
  }
  function destroy(model) {
    try { model?.destroy?.(); } catch { /* A browser may dispose a model during page shutdown. */ }
  }

  function makeError(code, message = code) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  function stop(key, values) {
    const current = session;
    session = null;
    retryLabel = Boolean(key && key !== 'onlineQuota');
    if (current) {
      clearTimeout(current.hardTimer);
      current.stopReason = key;
      current.controller.abort();
      for (const job of current.jobs.values()) {
        if (job.pending) {
          job.reason ??= 'cancelled';
          job.controller.abort();
        }
      }
      destroy(current.detector);
      for (const model of current.translators.values()) destroy(model);
    }
    history.classList.remove('has-auto-translation');
    setStatus(key, values);
    updateControls();
  }

  function loadedCount(current) {
    return [...current.jobs.values()].filter(job => job.state === 'loaded').length;
  }
  function failedCount(current) {
    return [...current.jobs.values()].filter(job => job.state === 'failed').length;
  }
  function pendingCount(current) {
    return [...current.jobs.values()].filter(job => job.pending).length;
  }
  function taskValues(current) {
    return { done: loadedCount(current) + failedCount(current), total: current.jobs.size };
  }
  function modelName(key) {
    return text(({ detector: 'detector', zh: 'langZh', 'zh-Hant': 'langHant', en: 'langEn', ja: 'langJa' })[key] ?? 'detector');
  }

  function refreshLocalStatus(current) {
    if (session !== current) return;
    const ready = loadedCount(current);
    const failed = failedCount(current);
    const pending = pendingCount(current);
    const total = current.jobs.size;
    const modelNamesFor = reason => [...current.jobs.values()].filter(job => job.reason === reason).map(job => modelName(job.key)).join(' · ');
    if (!pending) clearTimeout(current.hardTimer);
    if (current.ready) {
      const timedOutModels = modelNamesFor('hard-timeout');
      const stalledModels = modelNamesFor('stalled');
      if (pending) setStatus('browserPreparing', { ready, total, pending });
      else if (timedOutModels) setStatus('browserPartialTimeout', { ready, total, models: timedOutModels });
      else if (stalledModels) setStatus('browserPartialStalled', { ready, total, models: stalledModels });
      else if (failed) setStatus('browserPartial', { ready, total, failed });
      else setStatus('enabled');
      return;
    }
    if (pending) setStatus('modelTasks', taskValues(current));
    else {
      const models = modelNamesFor('stalled');
      stop(models ? 'stalled' : 'failed', { models });
    }
  }

  function armJobStall(current, job) {
    clearTimeout(job.stallTimer);
    job.stallTimer = setTimeout(() => {
      if (session !== current || !job.pending || job.controller.signal.aborted) return;
      job.reason = 'stalled';
      job.controller.abort();
    }, MODEL_STALL_MS);
  }

  function reportDownload(current, job, event) {
    if (session !== current || !job.pending || job.controller.signal.aborted) return;
    const loaded = Number(event?.loaded);
    const total = Number(event?.total);
    if (!Number.isFinite(loaded) || loaded < job.lastLoaded) return;
    if (loaded > job.lastLoaded) {
      job.lastLoaded = loaded;
      armJobStall(current, job);
    }
    const { done, total: taskTotal } = taskValues(current);
    const model = modelName(job.key);
    const counts = { done, total: taskTotal, model };
    if (loaded > 0 && Number.isFinite(total) && total > 0) {
      if (loaded >= total) setStatus('modelInitializing', counts);
      else setStatus('modelDownloading', { ...counts, percent: Math.floor(loaded / total * 100) });
    } else setStatus('modelLoading', counts);
  }

  function waitForModel(current, job, promise) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const signal = job.controller.signal;
      const finish = (handler, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(job.stallTimer);
        signal.removeEventListener('abort', onAbort);
        handler(value);
      };
      const onAbort = () => finish(reject, makeError(job.reason ?? current.stopReason ?? 'cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) { onAbort(); return; }
      armJobStall(current, job);
      Promise.resolve(promise).then(model => {
        if (settled || session !== current || signal.aborted) {
          destroy(model);
          if (!settled) finish(reject, makeError(job.reason ?? current.stopReason ?? 'cancelled'));
          return;
        }
        finish(resolve, model);
      }, error => finish(reject, error));
    });
  }

  async function createModel(current, key, api, options) {
    const job = current.jobs.get(key);
    let pendingModel;
    try {
      // Each create call starts synchronously in the user's click activation; its own signal cancels it.
      pendingModel = api.create({ ...options, signal: job.controller.signal,
        monitor(monitor) {
          if (typeof monitor?.addEventListener === 'function') {
            monitor.addEventListener('downloadprogress', event => reportDownload(current, job, event));
          }
        },
      });
      const model = await waitForModel(current, job, pendingModel);
      if (session !== current || job.controller.signal.aborted) { destroy(model); return; }
      job.state = 'loaded';
      job.pending = false;
      if (key === 'detector') current.detector = model;
      else current.translators.set(key, model);
      if (current.detector && current.translators.size) {
        if (!current.ready) {
          current.ready = true;
          history.classList.add('has-auto-translation');
          updateControls();
        }
        current.handled = new WeakSet();
        void translateRows();
      }
    } catch (error) {
      if (session !== current) return;
      job.reason ??= error?.code ?? 'failed';
      job.state = 'failed';
      job.pending = false;
    } finally {
      // A stale create() completion must never touch the replacement session or its controls.
      if (session === current) {
        job.pending = false;
        clearTimeout(job.stallTimer);
        refreshLocalStatus(current);
      }
    }
  }

  function clearTranslations() {
    for (const node of list.querySelectorAll('.danmaku-machine-translation')) node.remove();
  }

  function startBrowser() {
    const keys = ['detector', ...availableSources];
    const jobs = new Map(keys.map(key => [key, {
      key, state: 'pending', pending: true, lastLoaded: 0,
      controller: new AbortControllerAPI(), reason: null, stallTimer: null,
    }]));
    const current = { mode: 'browser', controller: new AbortControllerAPI(), handled: new WeakSet(),
      detector: null, translators: new Map(), processing: false, ready: false, jobs, hardTimer: null,
    };
    session = current;
    retryLabel = false;
    history.classList.remove('has-auto-translation');
    clearTranslations();
    setStatus('modelTasks', { done: 0, total: jobs.size });
    updateControls();
    current.hardTimer = setTimeout(() => {
      if (session !== current) return;
      for (const job of jobs.values()) {
        if (!job.pending) continue;
        job.reason = 'hard-timeout';
        job.controller.abort();
      }
      if (!current.ready) stop('timedOut');
    }, MODEL_LIMIT_MS);

    // Deliberately invoke every create() before yielding so browser user activation is preserved.
    void createModel(current, 'detector', detectorAPI);
    for (const sourceLanguage of availableSources) {
      void createModel(current, sourceLanguage, translatorAPI, { sourceLanguage, targetLanguage: target });
    }
  }

  function startOnline() {
    if (remoteQuotaFinished) { setStatus('onlineQuota'); return; }
    const current = { mode: 'online', controller: new AbortControllerAPI(), handled: new WeakSet(),
      processing: false, ready: true, detector: null, translators: new Map(), jobs: new Map(), hadEmpty: false, hadTooLong: false };
    session = current;
    retryLabel = false;
    history.classList.remove('has-auto-translation');
    clearTranslations();
    history.classList.add('has-auto-translation');
    setStatus('onlineActive');
    updateControls();
    void translateRows();
  }

  function start() {
    if (selectedMode === 'browser') startBrowser();
    else startOnline();
  }

  function sourceLanguage(value) {
    const code = value?.toLowerCase() ?? '';
    if (/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(code)) return 'zh-Hant';
    return code.split('-')[0];
  }

  function withTimeout(parentSignal, timeout, timeoutCode, work) {
    return new Promise((resolve, reject) => {
      const controller = new AbortControllerAPI();
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        parentSignal?.removeEventListener('abort', onParentAbort);
      };
      const finish = (handler, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        handler(value);
      };
      const onParentAbort = () => {
        controller.abort();
        finish(reject, makeError('cancelled'));
      };
      const timer = setTimeout(() => {
        controller.abort();
        finish(reject, makeError(timeoutCode));
      }, timeout);
      if (parentSignal?.aborted) { onParentAbort(); return; }
      parentSignal?.addEventListener('abort', onParentAbort, { once: true });
      let result;
      try { result = work(controller.signal); }
      catch (error) { finish(reject, error); return; }
      Promise.resolve(result).then(value => finish(resolve, value), error => finish(reject, error));
    });
  }

  async function translateLocal(original, current, signal) {
    const results = await withTimeout(signal, MESSAGE_LIMIT_MS, 'message-timeout', operationSignal =>
      current.detector.detect(original, { signal: operationSignal }));
    const result = Array.isArray(results) ? results[0] : null;
    const source = sourceLanguage(result?.detectedLanguage);
    if (!(result?.confidence >= .55) || signal.aborted || !source || source === target) return '';
    const translator = current.translators.get(source);
    if (!translator) return null; // Do not cache a missing pair across retries.
    const translated = await withTimeout(signal, MESSAGE_LIMIT_MS, 'message-timeout', operationSignal =>
      translator.translate(original, { signal: operationSignal }));
    const value = String(translated ?? '').trim();
    return value && value !== original ? value.slice(0, 360) : '';
  }

  function utf8Length(value) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(value).length;
    return unescape(encodeURIComponent(value)).length;
  }

  function waitForRemoteSlot(signal) {
    const remaining = Math.max(0, remoteLastStartedAt + REMOTE_MIN_INTERVAL_MS - Date.now());
    if (!remaining) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, remaining);
      const onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(makeError('cancelled'));
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function translateOnline(original, current, node) {
    await waitForRemoteSlot(current.controller.signal);
    if (current.controller.signal.aborted) throw makeError('cancelled');
    if (history.dataset.open !== 'true' || !list.contains(node)) return null;
    const url = new URL(MYMEMORY_ENDPOINT);
    url.searchParams.set('q', original);
    url.searchParams.set('langpair', `autodetect|${onlineTarget}`);
    setStatus('onlineSending');
    remoteLastStartedAt = Date.now();
    const { response, payload } = await withTimeout(current.controller.signal, REMOTE_LIMIT_MS, 'remote-timeout', async signal => {
      const response = await window.fetch(url.toString(), { method: 'GET', signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
      let payload = null;
      try { payload = await response.json(); } catch { /* A malformed body becomes an explicit service error below. */ }
      return { response, payload };
    });
    if (current.controller.signal.aborted) throw makeError('cancelled');
    if (payload?.quotaFinished === true || payload?.quotaFinished === 'true') {
      remoteQuotaFinished = true;
      throw makeError('quota');
    }
    const serviceStatus = Number(payload?.responseStatus);
    if (response?.status === 429 || serviceStatus === 429) throw makeError('rate-limit');
    if (response?.status !== 200 || (Number.isFinite(serviceStatus) && serviceStatus !== 200) || !payload) {
      throw makeError('online-error');
    }
    const translated = payload?.responseData?.translatedText;
    const value = typeof translated === 'string' ? translated.trim() : '';
    return value && value !== original ? value.slice(0, 600) : '';
  }

  function cacheKey(mode, original) {
    return `${mode}:${mode === 'online' ? onlineTarget : target}:${original}`;
  }
  function remember(key, value) {
    if (cache.has(key)) cache.delete(key);
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  }

  function appendTranslation(node, translated) {
    const paragraph = document.createElement('p');
    paragraph.className = 'danmaku-machine-translation';
    const label = document.createElement('span');
    label.textContent = text('label');
    const words = document.createElement('span');
    words.lang = locale;
    words.textContent = translated;
    paragraph.append(label, words);
    node.after(paragraph);
  }

  function nextOriginal(current) {
    const ready = current.mode === 'online' || (current.detector && current.translators.size);
    if (!ready || history.dataset.open !== 'true') return null;
    return [...list.querySelectorAll('.danmaku-history-item:not([data-moderation]) .danmaku-history-text')]
      .find(node => !current.handled.has(node) && !node.nextElementSibling?.classList.contains('danmaku-machine-translation'));
  }

  function handleOnlineError(current, error) {
    if (session !== current) return;
    switch (error?.code) {
      case 'quota': stop('onlineQuota'); break;
      case 'rate-limit': stop('onlineRateLimited'); break;
      case 'remote-timeout': stop('onlineTimeout'); break;
      default: stop('onlineError'); break;
    }
  }

  async function translateRows() {
    const current = session;
    if (!current || current.processing) return;
    current.processing = true;
    const { signal } = current.controller;
    try {
      for (let node; !signal.aborted && (node = nextOriginal(current));) {
        current.handled.add(node);
        const original = node.textContent.trim();
        if (!original || !/\p{L}/u.test(original)) continue;
        if (current.mode === 'online' && utf8Length(original) > REMOTE_MAX_BYTES) {
          current.hadTooLong = true;
          continue;
        }
        const key = cacheKey(current.mode, original);
        if (!cache.has(key)) {
          try {
            const translated = current.mode === 'online'
              ? await translateOnline(original, current, node)
              : await translateLocal(original, current, signal);
            if (signal.aborted) break;
            if (translated === null) {
              if (current.mode === 'online') current.handled.delete(node);
              continue;
            }
            remember(key, translated);
          } catch (error) {
            if (signal.aborted || error?.code === 'cancelled') break;
            if (current.mode === 'online') { handleOnlineError(current, error); break; }
            if (error?.code === 'message-timeout') setStatus('messageTimeout');
            continue;
          }
        }
        if (signal.aborted) break;
        const translated = cache.get(key);
        if (translated && list.contains(node)) appendTranslation(node, translated);
        else if (current.mode === 'online' && !translated) current.hadEmpty = true;
      }
    } finally {
      current.processing = false;
      if (session === current && !signal.aborted) {
        if (current.mode === 'online' && !nextOriginal(current)) {
          setStatus(current.hadTooLong ? 'onlineLongSkipped' : current.hadEmpty ? 'onlineNoResult' : 'onlineActive');
        }
        if (nextOriginal(current)) setTimeout(() => void translateRows(), 0);
      }
    }
  }

  modeButton.addEventListener('click', () => {
    if (!modeMenu.hidden) { closeModeMenu(); return; }
    modeMenu.hidden = false;
    modeMenu.inert = false;
    modeButton.setAttribute('aria-expanded', 'true');
    const selected = selectedMode === 'online' ? onlineRadio : browserRadio;
    if (!selected.disabled) selected.focus();
  });
  controls.addEventListener('keydown', event => {
    if (modeMenu.hidden || event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    closeModeMenu(true);
  });
  for (const radio of [browserRadio, onlineRadio]) {
    radio.addEventListener('click', () => {
      if (radio.checked && radio.value === selectedMode) closeModeMenu(true);
    });
    radio.addEventListener('change', () => {
      if (!radio.checked || radio.disabled || selectedMode === radio.value) return;
      if (session) stop();
      selectedMode = radio.value;
      retryLabel = false;
      closeModeMenu(true);
      setStatus(selectedMode === 'browser' && !localAvailabilityChecked ? 'checking' : null);
      updateControls();
    });
  }
  toggle.addEventListener('click', () => {
    if (toggle.disabled) return;
    if (session) stop();
    else {
      closeModeMenu();
      start();
    }
  });

  const hearHistory = new MutationObserver(() => {
    if (history.dataset.open !== 'true' && !modeMenu.hidden) closeModeMenu();
    void translateRows();
  });
  hearHistory.observe(list, { childList: true });
  hearHistory.observe(history, { attributes: true, attributeFilter: ['data-open'] });
  updateControls();
  void checkModels();
})();
