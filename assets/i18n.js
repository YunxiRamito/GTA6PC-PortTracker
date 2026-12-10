(() => {
  'use strict';

  const defaultLocale = 'zh-CN';
  const traditionalLocale = 'zh-Hant';
  const automatic = 'auto';
  const languages = Object.freeze({ [defaultLocale]: '简体中文', [traditionalLocale]: '繁體中文', en: 'English', ja: '日本語' });
  const storageKey = 'port-tracker:language-preference:v2';
  const traditionalRegions = new Set(['TW', 'HK', 'MO']);
  const pagePath = /^(?:\/|\/index\.html|\/(?:about|thanks|feedback|can-i-run|download|playtest|launcher|community-rating)\/?)$/;
  const dataPath = /^(?:\/rss\.xml|\/api\/(?:content|dashboard))$/;
  const page = new URL(window.location.href);
  const requested = page.searchParams.get('lang');
  const validPreference = value => value === automatic || Object.hasOwn(languages, value);

  function detectBrowserLocale() {
    const browser = window.navigator;
    for (const tag of [...(browser?.languages ?? []), browser?.language]) {
      if (typeof tag !== 'string') continue;
      let candidate;
      try { candidate = new Intl.Locale(tag); } catch { continue; }
      const { language, script, region } = candidate;
      if (language === 'en' || language === 'ja') return language;
      if (language !== 'zh' && language !== 'yue') continue;
      if (script === 'Hans') return defaultLocale;
      if (script === 'Hant') return traditionalLocale;
      if (traditionalRegions.has(region) || (language === 'yue' && !region)) return traditionalLocale;
      return defaultLocale;
    }
    return defaultLocale;
  }

  function readPreference() {
    try {
      const storage = window.localStorage;
      const saved = storage.getItem(storageKey);
      if (validPreference(saved)) return saved;
      const previous = storage.getItem('port-tracker:language-preference') ?? storage.getItem('port-tracker:locale');
      // A saved zh-CN counts as a manual choice only in v2.
      if (previous !== defaultLocale && validPreference(previous)) return previous;
    } catch { /* Storage is optional. */ }
    return automatic;
  }

  const preference = validPreference(requested) ? requested : readPreference();
  const locale = preference === automatic ? detectBrowserLocale() : preference;
  if (validPreference(requested)) {
    try { window.localStorage.setItem(storageKey, preference); } catch { /* The URL still carries the choice. */ }
  }
  document.documentElement.lang = locale;
  if (document.documentElement?.dataset) document.documentElement.dataset.siteLocale = locale;

  const words = Object.create(null);
  const messageIndex = { en: 0, ja: 1, [traditionalLocale]: 2 }[locale];
  let convertTraditional;
  function register(messages) { Object.assign(words, messages); }
  function t(key, fallback = '', values) {
    const translation = words[key]?.[messageIndex];
    let message = translation || fallback;
    if (!translation && locale === traditionalLocale && /\p{Script=Han}/u.test(fallback)) {
      convertTraditional ??= window.OpenCC?.Converter?.({ from: 'cn', to: 'tw' });
      message = convertTraditional?.(fallback) ?? fallback;
    }
    return values ? message.replace(/\{([\w]+)\}/g, (part, name) =>
      Object.hasOwn(values, name) ? String(values[name]) : part) : message;
  }

  function localizeUrl(value, useResolvedLocale) {
    if (typeof value !== 'string' || !value || value.trimStart().startsWith('#')) return value;
    let address;
    try { address = new URL(value, page); } catch { return value; }
    if (address.origin !== page.origin || address.username || address.password) return value;
    const data = dataPath.test(address.pathname);
    if (!data && !pagePath.test(address.pathname)) return value;
    const current = address.searchParams.get('lang');
    const resolved = useResolvedLocale || data;
    if (Object.hasOwn(languages, current) || (current === automatic && !resolved)) return value;
    address.searchParams.set('lang', resolved ? locale : preference);
    return address.pathname + address.search + address.hash;
  }
  const url = value => localizeUrl(value, false);
  const withLocale = value => localizeUrl(value, true);
  const homePaths = new Set(['/', '/index.html']);

  function decodedFragment(value) {
    const fragment = value.startsWith('#') ? value.slice(1) : value;
    try { return decodeURIComponent(fragment); } catch { return fragment; }
  }

  function isHomeDownloadsUrl(value) {
    if (typeof value !== 'string' || !value) return false;
    let address;
    try { address = new URL(value, page); } catch { return false; }
    const pathname = address.pathname === '/' ? '/' : address.pathname.replace(/\/+$/, '');
    return address.origin === page.origin && !address.username && !address.password &&
      homePaths.has(pathname) && decodedFragment(address.hash) === 'downloads';
  }

  function isEnglishHomeDownloadsUrl(value) {
    return locale === 'en' && isHomeDownloadsUrl(value);
  }

  function hideDownloadElement(node) {
    if (!node) return;
    node.hidden = true;
    node.inert = true;
    node.setAttribute('aria-hidden', 'true');
  }

  function syncEnglishDownloads(root = document) {
    if (locale !== 'en') return;
    hideDownloadElement(root.matches?.('#downloads') ? root : root.querySelector?.('#downloads'));
    if (root.matches?.('a[href]') && isHomeDownloadsUrl(root.getAttribute('href'))) hideDownloadElement(root);
    for (const link of root.querySelectorAll?.('a[href]') ?? []) {
      if (isHomeDownloadsUrl(link.getAttribute?.('href'))) hideDownloadElement(link);
    }
  }

  syncEnglishDownloads();

  function apply(root = document) {
    const matching = selector => {
      const descendants = root.querySelectorAll(selector);
      return root.matches?.(selector) ? [root, ...descendants] : descendants;
    };
    syncEnglishDownloads(root);
    if (locale !== defaultLocale) {
      for (const node of matching('[data-i18n]')) {
        node.textContent = t(node.dataset.i18n, node.textContent);
      }
      for (const node of matching('[data-i18n-own]')) {
        const text = Array.from(node.childNodes).find(child => child.nodeType === 3 && child.data.trim());
        if (text) {
          const translated = t(node.dataset.i18nOwn, text.data.trim());
          if (translated) text.data = text.data.replace(/\S(?:[\s\S]*\S)?/, () => translated);
        }
      }
      for (const attr of ['aria-label', 'title', 'alt', 'placeholder', 'content']) {
        for (const node of matching(`[data-i18n-${attr}]`)) {
          node.setAttribute(attr, t(node.getAttribute(`data-i18n-${attr}`), node.getAttribute(attr) ?? ''));
        }
      }
    }
    for (const link of matching('a[href], link[type="application/rss+xml"][href]')) {
      const before = link.getAttribute('href');
      const next = url(before);
      if (next !== before) link.setAttribute('href', next);
    }
  }

  let closeMountedPicker;
  function closePicker() { closeMountedPicker?.(); }
  window.SiteI18n = Object.freeze({ locale, preference, languages, register, t, url, withLocale, apply, closePicker, isEnglishHomeDownloadsUrl });
  register({
    'language.control': ['Site language', '表示言語', '網站語言'],
    'language.auto': ['Auto detect', '自動判定', '自動偵測'],
  });

  if (document.currentScript?.hasAttribute('data-i18n-no-picker')) return;
  const drawerHost = document.querySelector('[data-site-language]');
  const host = drawerHost ?? document.querySelector('.site-topbar .nav-actions');
  if (!host) return;
  const picker = document.createElement('div');
  picker.className = 'site-language';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nav-action site-language-toggle';
  const label = t('language.control', '网站语言');
  button.setAttribute('aria-label', label);
  button.title = label;
  button.setAttribute('aria-controls', 'siteLanguageOptions');
  button.setAttribute('aria-expanded', 'false');
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('class', 'ui-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('focusable', 'false');
  // Fluent Translate (MIT; see ui/Fluent-LICENSE.txt). Inline so a stale sprite can't hide it.
  const glyph = document.createElementNS(ns, 'path');
  glyph.setAttribute('d', 'M9.34045 6.37226L9.38917 6.4766L14.9493 20.9766C15.0972 21.3624 14.9104 21.7974 14.532 21.9482C14.1852 22.0865 13.7978 21.9379 13.6217 21.6151L13.5791 21.5228L12.1461 17.7857L5.05932 17.7859L4.96527 17.7798L3.4185 21.5398C3.26139 21.9217 2.83032 22.1015 2.45568 21.9413C2.11227 21.7945 1.93548 21.4129 2.02941 21.0561L2.06182 20.9596L8.02575 6.45964C8.26631 5.87479 9.04862 5.84994 9.34045 6.37226ZM18.7457 2.00293C19.1254 2.00293 19.4392 2.28508 19.4888 2.65116L19.4957 2.75293L19.4954 7.49893L21.2457 7.4997C21.6254 7.4997 21.9392 7.78185 21.9888 8.14793L21.9957 8.2497C21.9957 8.62939 21.7135 8.94319 21.3475 8.99285L21.2457 8.9997L19.4954 8.99893L19.4957 16.2497C19.4957 16.6294 19.2135 16.9432 18.8475 16.9929L18.7457 16.9997C18.366 16.9997 18.0522 16.7175 18.0025 16.3515L17.9957 16.2497V2.75293C17.9957 2.33872 18.3315 2.00293 18.7457 2.00293ZM8.81111 8.74708L5.64895 16.2857H11.7589L8.81111 8.74708ZM10.7477 2.00293H16.2455C16.6252 2.00293 16.939 2.28508 16.9887 2.65116L16.9955 2.75293V5.75663C16.9955 8.10121 15.0949 10.0019 12.7503 10.0019C12.3361 10.0019 12.0003 9.66609 12.0003 9.25187C12.0003 8.83766 12.3361 8.50187 12.7503 8.50187C14.2103 8.50187 15.4041 7.36214 15.4905 5.92386L15.4955 5.75663V3.50293H10.7477C10.3335 3.50293 9.99775 3.16714 9.99775 2.75293C9.99775 2.37323 10.2799 2.05944 10.646 2.00978L10.7477 2.00293H16.2455H10.7477Z');
  icon.append(glyph);
  button.append(icon);

  const options = document.createElement('nav');
  options.id = 'siteLanguageOptions';
  options.className = 'site-language-options';
  options.setAttribute('aria-label', label);
  options.inert = true;
  for (const [code, name] of [[automatic, t('language.auto', '自动检测')], ...Object.entries(languages)]) {
    const link = document.createElement('a');
    // Read the live URL; a chapter link may have changed the hash since page load.
    const selectionUrl = () => {
      const current = new URL(window.location.href);
      current.searchParams.set('lang', code);
      return current.pathname + current.search + current.hash;
    };
    link.href = selectionUrl();
    if (code !== automatic) link.lang = link.hreflang = code;
    link.textContent = name;
    if (code === preference) link.setAttribute('aria-current', 'true');
    for (const event of ['focus', 'pointerdown', 'click']) link.addEventListener(event, () => { link.href = selectionUrl(); });
    options.append(link);
  }
  picker.append(button, options);
  host.insertBefore(picker, drawerHost ? null : host.querySelector('#menuToggle'));

  function setOpen(open) {
    picker.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
    options.inert = !open;
  }
  closeMountedPicker = () => setOpen(false);
  drawerHost?.closest('dialog')?.addEventListener('close', closePicker);
  button.addEventListener('click', () => setOpen(!picker.classList.contains('is-open')));
  picker.addEventListener('focusout', event => { if (!picker.contains(event.relatedTarget)) setOpen(false); });
  document.addEventListener('pointerdown', event => { if (!picker.contains(event.target)) setOpen(false); });
  picker.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !picker.classList.contains('is-open')) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    button.focus();
  });
})();
