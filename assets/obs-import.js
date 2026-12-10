(function (initObsImport) {
  'use strict';
  if (window.PortPage?.register) window.PortPage.register(['home'], initObsImport);
  else {
    const start = () => initObsImport({ signal: new AbortController().signal });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})(function (context) {
  'use strict';
  const { signal } = context;
  if (signal.aborted) return;

  function listen(target, type, listener) {
    target.addEventListener(type, listener, { signal });
  }

  const t = (key, fallback, params) => window.SiteI18n?.t(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback);

  const SOURCE_PATH = '/obs.html';
  const TYPES = Object.freeze({
    progress: { label: t('widgets.obsImport.portProgress', '移植进度'), selector: '[data-obs-import-target="progress"], #gameplay-progress .port-progress-head' },
    timeline: { label: t('widgets.obsImport.newsTimeline', '新闻时间线'), selector: '[data-obs-import-target="timeline"], #timeline .section-head .timeline-toolbar', fallback: '#timeline .section-head', hasItems: true },
    archive: { label: t('widgets.obsImport.projectArchive', '工程档案'), selector: '[data-obs-import-target="archive"], #dashboard .section-head', hasItems: true },
    danmaku: { label: t('widgets.obsImport.liveDanmaku', '实时弹幕'), selector: '[data-obs-import-target="danmaku"], #danmakuOptions .danmaku-options-actions' },
    online: { label: t('widgets.obsImport.onlineUsers', '在线人数'), selector: '[data-obs-import-target="online"]' },
  });

  let dialog;
  let urlInput;
  let status;
  let settings;
  let itemField;
  let leaderField;
  let stageField;
  let hideGuestsField;
  let presenceText;
  let opacityValue;
  let preview;
  let activeType = 'progress';
  const defaults = Object.freeze({
    bg: 'glass', opacity: '94', presence: true, watermark: true, scale: 100, items: '2',
    showLeader: true, showStage: true, hideGuests: false,
  });
  const optionsByType = new Map();
  const hosts = new Map();

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function buildUrl(type, options) {
    const publicOrigin = document.querySelector('meta[name="port-tracker-public-origin"]')?.content;
    const url = new URL(SOURCE_PATH, publicOrigin || window.location.origin);
    url.searchParams.set('type', type);
    url.searchParams.set('bg', options.bg);
    url.searchParams.set('opacity', String(Number(options.opacity) / 100));
    url.searchParams.set('presence', options.presence ? '1' : '0');
    url.searchParams.set('watermark', options.watermark ? '1' : '0');
    if (type === 'danmaku') url.searchParams.set('hideGuests', options.hideGuests ? '1' : '0');
    url.searchParams.set('scale', String(options.scale));
    if (TYPES[type].hasItems) url.searchParams.set('items', options.items);
    if (type === 'progress') {
      url.searchParams.set('showLeader', options.showLeader ? '1' : '0');
      url.searchParams.set('showStage', options.showStage ? '1' : '0');
    }
    return url.toString();
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'obs-import-icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `/assets/ui/fluent.svg#${name}`);
    svg.append(use);
    return svg;
  }

  function action(element, symbol, label) {
    element.append(icon(symbol), document.createTextNode(label));
    return element;
  }

  function scalePercent(value) {
    const number = Number(value);
    return String(value).trim() && Number.isFinite(number)
      ? Math.round(Math.min(200, Math.max(50, number))) : defaults.scale;
  }

  function refreshUrl() {
    const controls = settings.elements;
    const options = {
      bg: controls.bg.value,
      opacity: controls.opacity.value,
      presence: controls.presence.checked,
      watermark: controls.watermark.checked,
      scale: scalePercent(controls.scale.value),
      items: controls.items.value,
      showLeader: controls.showLeader.checked,
      showStage: controls.showStage.checked,
      hideGuests: controls.hideGuests.checked,
    };
    optionsByType.set(activeType, options);
    opacityValue.value = `${options.opacity}%`;
    urlInput.value = buildUrl(activeType, options);
    preview.href = urlInput.value;
    status.textContent = '';
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = make('dialog', 'obs-import-dialog');
    dialog.id = 'obsImportDialog';
    dialog.setAttribute('aria-labelledby', 'obsImportDialogTitle');
    const closeDialog = () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    };
    // Keep the underlying danmaku settings open while their OBS dialog is active.
    listen(dialog, 'pointerdown', event => event.stopPropagation());
    listen(dialog, 'keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
    });
    const inner = make('div', 'obs-import-dialog-inner');
    const head = make('header', 'obs-import-dialog-head');
    const heading = Object.assign(make('h2', 'obs-import-dialog-title'), { id: 'obsImportDialogTitle' });
    const close = make('button', 'obs-import-dialog-close');
    close.append(icon('dismiss'));
    close.type = 'button';
    close.setAttribute('aria-label', t('widgets.obsImport.close', '关闭 OBS 浏览器源弹窗'));
    listen(close, 'click', closeDialog);
    head.append(heading, close);

    settings = make('form', 'obs-import-settings');
    listen(settings, 'submit', event => event.preventDefault());
    listen(settings, 'input', refreshUrl);
    const bg = make('fieldset', 'obs-import-background');
    const modes = make('div', 'obs-import-modes');
    for (const [value, text] of [
      ['glass', t('widgets.obsImport.glass', '玻璃')],
      ['solid', t('widgets.obsImport.solid', '纯色')],
      ['transparent', t('widgets.obsImport.transparent', '透明')],
    ]) {
      const mode = make('label');
      mode.append(Object.assign(make('input'), { name: 'bg', type: 'radio', value }), make('span', '', text));
      modes.append(mode);
    }
    bg.append(make('legend', '', t('widgets.obsImport.background', '背景')), modes);
    const options = make('div', 'obs-import-options');
    const opacityField = make('label', 'obs-import-field obs-import-opacity');
    const opacity = Object.assign(make('input'), { id: 'obsImportOpacity', name: 'opacity', type: 'range', min: '0', max: '100' });
    opacityValue = make('output');
    opacityValue.setAttribute('for', opacity.id);
    const opacityLabel = make('span', 'obs-import-opacity-label');
    opacityLabel.append(make('span', '', t('widgets.obsImport.opacity', '背景不透明度')), opacityValue);
    opacityField.append(opacityLabel, opacity);
    const scaleField = make('label', 'obs-import-field');
    const scale = Object.assign(make('input'), { name: 'scale', type: 'number', min: '50', max: '200', step: '1', inputMode: 'numeric' });
    const percent = make('span', '', '%');
    percent.setAttribute('aria-hidden', 'true');
    const scaleControl = make('span', 'obs-import-scale');
    scaleControl.append(scale, percent);
    scaleField.append(make('span', '', t('widgets.obsImport.scale', '缩放大小')), scaleControl);
    listen(scale, 'change', () => {
      scale.value = String(scalePercent(scale.value));
      refreshUrl();
    });
    itemField = make('label', 'obs-import-field');
    const items = Object.assign(make('select'), { name: 'items' });
    for (let i = 1; i <= 8; i++) items.add(new Option(String(i), String(i)));
    itemField.append(make('span', '', t('widgets.obsImport.itemCount', '显示条数')), items);
    const presence = make('label', 'obs-import-check');
    presenceText = make('span');
    presence.append(Object.assign(make('input'), { name: 'presence', type: 'checkbox' }), presenceText);
    const watermark = make('label', 'obs-import-check');
    watermark.append(Object.assign(make('input'), { name: 'watermark', type: 'checkbox' }), make('span', '', t('widgets.obsImport.watermark', '显示网站水印')));
    leaderField = make('label', 'obs-import-check');
    leaderField.append(Object.assign(make('input'), { name: 'showLeader', type: 'checkbox' }), make('span', '', t('widgets.obsImport.showLeader', '显示领先项目')));
    stageField = make('label', 'obs-import-check');
    stageField.append(Object.assign(make('input'), { name: 'showStage', type: 'checkbox' }), make('span', '', t('widgets.obsImport.showStage', '显示最远阶段')));
    hideGuestsField = make('label', 'obs-import-check');
    const language = String(document.documentElement?.lang || '').toLowerCase();
    const traditionalChinese = /^(zh-hant|zh-tw|zh-hk|zh-mo)(?:-|$)/.test(language);
    const hideGuestsLabel = language.startsWith('en') ? 'Hide guest danmaku'
      : language.startsWith('ja') ? 'ゲスト弾幕を非表示'
        : traditionalChinese ? '屏蔽遊客彈幕' : '屏蔽游客弹幕';
    hideGuestsField.append(Object.assign(make('input'), { name: 'hideGuests', type: 'checkbox', checked: false }), make('span', '', hideGuestsLabel));
    const toggles = make('div', 'obs-import-toggles');
    toggles.append(presence, watermark, leaderField, stageField, hideGuestsField);
    options.append(opacityField, scaleField, itemField);
    settings.append(bg, options, toggles);

    const label = make('label', '', t('widgets.obsImport.url', '浏览器源 URL'));
    label.htmlFor = 'obsImportUrl';
    urlInput = make('input', 'obs-import-url');
    urlInput.id = 'obsImportUrl';
    urlInput.type = 'text';
    urlInput.readOnly = true;
    urlInput.autocomplete = 'off';
    urlInput.spellcheck = false;

    const actions = make('div', 'obs-import-actions');
    preview = action(make('a', 'obs-import-action'), 'arrow-up-right', t('widgets.obsImport.preview', '预览'));
    preview.target = '_blank';
    preview.rel = 'noopener noreferrer';
    const copy = action(make('button', 'obs-import-action obs-import-action-primary'), 'copy', t('widgets.obsImport.copy', '复制链接'));
    copy.type = 'button';
    listen(copy, 'click', async () => {
      try {
        await navigator.clipboard.writeText(urlInput.value);
      } catch {
        if (signal.aborted) return;
        urlInput.focus();
        urlInput.select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch { /* Keep the URL selected. */ }
        status.textContent = copied ? t('widgets.obsImport.copied', '已复制链接。') : t('widgets.obsImport.copyFallback', '自动复制失败，链接已选中。');
        return;
      }
      if (!signal.aborted) status.textContent = t('widgets.obsImport.copied', '已复制链接。');
    });
    actions.append(copy, preview);
    status = make('p', 'obs-import-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    inner.append(head, settings, label, urlInput, actions, status);
    dialog.append(inner);
    document.body.append(dialog);
    return dialog;
  }

  function open(type) {
    if (signal.aborted || !Object.hasOwn(TYPES, type)) return;
    activeType = type;
    const modal = ensureDialog();
    const controls = settings.elements;
    const options = optionsByType.get(type) || defaults;
    controls.bg.value = options.bg;
    controls.opacity.value = options.opacity;
    controls.presence.checked = options.presence;
    controls.watermark.checked = options.watermark;
    controls.scale.value = String(options.scale);
    controls.items.value = options.items;
    controls.showLeader.checked = options.showLeader;
    controls.showStage.checked = options.showStage;
    controls.hideGuests.checked = options.hideGuests;
    itemField.hidden = !TYPES[type].hasItems;
    leaderField.hidden = stageField.hidden = type !== 'progress';
    hideGuestsField.hidden = type !== 'danmaku';
    presenceText.textContent = type === 'online'
      ? t('widgets.obsImport.connectionStatus', '显示连接状态')
      : t('widgets.obsImport.presence', '显示在线人数');
    modal.querySelector('h2').textContent = t('widgets.obsImport.title', '{section} · OBS 浏览器源', { section: TYPES[type].label });
    refreshUrl();
    if (typeof modal.showModal === 'function') {
      if (!modal.open) modal.showModal();
    } else modal.setAttribute('open', '');
  }

  function addButton(type, target) {
    const previous = hosts.get(type);
    if (previous && previous.parentElement !== target) {
      previous.remove();
      hosts.delete(type);
    }
    if (!target || target.querySelector(`[data-obs-import="${type}"]`)) return;
    const host = make('span', 'obs-import-host');
    host.dataset.obsImportHost = type;
    const importLabel = t('widgets.obsImport.import', '导入到 OBS');
    const explicitTarget = target.hasAttribute('data-obs-import-target');
    const compact = type === 'danmaku' && !explicitTarget;
    const caption = compact ? t('widgets.obsImport.importCompact', '导入到 OBS') : importLabel;
    const button = action(make('button', 'obs-import-button'), 'arrow-up-right', caption);
    if (explicitTarget) {
      button.setAttribute('aria-label', t('widgets.obsConfig.actionLabel', '导入到 OBS（{section}）', { section: TYPES[type].label }));
    } else if (caption !== importLabel) button.setAttribute('aria-label', importLabel);
    button.type = 'button';
    button.dataset.obsImport = type;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'obsImportDialog');
    button.title = t('widgets.obsImport.buttonTitle', '打开{section}的 OBS 浏览器源设置', { section: TYPES[type].label });
    listen(button, 'click', () => open(type));
    host.append(button);
    if (type === 'danmaku') target.insertBefore(host, target.querySelector('#danmakuOptionsClose'));
    else target.append(host);
    hosts.set(type, host);
  }

  function mount() {
    if (signal.aborted) return;
    Object.entries(TYPES).forEach(([type, details]) => {
      const target = document.querySelector(details.selector) || (details.fallback && document.querySelector(details.fallback));
      addButton(type, target);
    });
  }

  const observer = new MutationObserver(mount);
  const api = Object.freeze({ open, mount, selectors: TYPES });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    if (dialog?.open && typeof dialog.close === 'function') dialog.close();
    dialog?.remove();
    for (const host of hosts.values()) host.remove();
    hosts.clear();
    if (window.PortTrackerObsImport === api) delete window.PortTrackerObsImport;
  }, { once: true });
  mount();
  observer.observe(document.body, { childList: true, subtree: true });
  window.PortTrackerObsImport = api;
});
