(() => {
  'use strict';

  const ROUTES = Object.freeze({
    home: Object.freeze({ paths: new Set(['/','/index.html']), bodyClass: null }),
    about: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/about','/GTA6PC-PortTracker/about/']), bodyClass: 'about-page-body' }),
    playtest: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/playtest','/GTA6PC-PortTracker/playtest/']), bodyClass: 'playtest-page-body' }),
    launcher: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/launcher','/GTA6PC-PortTracker/launcher/']), bodyClass: 'launcher-page-body' }),
    feedback: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/feedback','/GTA6PC-PortTracker/feedback/']), bodyClass: 'feedback-page-body' }),
    thanks: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/thanks','/GTA6PC-PortTracker/thanks/']), bodyClass: 'thanks-page-body' }),
    hardware: Object.freeze({ paths: new Set(['/GTA6PC-PortTracker/can-i-run','/GTA6PC-PortTracker/can-i-run/']), bodyClass: 'hardware-check-page-body' }),
  });
  const ROUTE_NAMES = Object.freeze(Object.keys(ROUTES));
  const BODY_CLASSES = new Set(Object.values(ROUTES).map(item => item.bodyClass).filter(Boolean));
  const ALLOWED_STYLES = new Set([
    '/styles.css',
    '/GTA6PC-PortTracker/thanks.css',
    '/GTA6PC-PortTracker/assets/about.css',
    '/GTA6PC-PortTracker/assets/chapters.css',
    '/GTA6PC-PortTracker/assets/dashboard.css',
    '/GTA6PC-PortTracker/assets/danmaku-mentions.css',
    '/GTA6PC-PortTracker/assets/danmaku-quote.css',
    '/GTA6PC-PortTracker/assets/danmaku.css',
    '/GTA6PC-PortTracker/assets/danmaku-activity.css',
    '/GTA6PC-PortTracker/assets/feedback.css',
    '/GTA6PC-PortTracker/assets/failover-watch.css',
    '/GTA6PC-PortTracker/assets/hardware-check.css',
    '/GTA6PC-PortTracker/assets/hero-opening.css',
    '/GTA6PC-PortTracker/assets/i18n.css',
    '/GTA6PC-PortTracker/assets/obs-widget.css',
    '/GTA6PC-PortTracker/assets/player.css',
    '/GTA6PC-PortTracker/assets/playtest.css',
    '/GTA6PC-PortTracker/assets/launcher.css',
    '/GTA6PC-PortTracker/assets/progress-motion.css',
    '/GTA6PC-PortTracker/assets/public-navigation.css',
    '/GTA6PC-PortTracker/assets/site-topbar.css',
    '/GTA6PC-PortTracker/assets/site-widgets.css',
  ]);
  const COMMON_SCRIPTS = new Set([
    '/GTA6PC-PortTracker/assets/vendor/opencc-cn2t-1.4.2.js',
    '/GTA6PC-PortTracker/assets/i18n.js',
    '/GTA6PC-PortTracker/assets/i18n-pages.js',
    '/GTA6PC-PortTracker/assets/i18n-widgets.js',
    '/GTA6PC-PortTracker/assets/i18n-failover-watch.js',
    '/GTA6PC-PortTracker/assets/public-navigation.js',
    '/GTA6PC-PortTracker/assets/site-scrollbars.js',
    '/GTA6PC-PortTracker/assets/i18n-mirror-access.js',
    '/GTA6PC-PortTracker/assets/traffic.js',
    '/GTA6PC-PortTracker/assets/traffic-history.js',
    '/GTA6PC-PortTracker/assets/navigation.js',
    '/GTA6PC-PortTracker/assets/player-state.js',
    '/GTA6PC-PortTracker/assets/player.js',
    '/GTA6PC-PortTracker/assets/feedback.js',
    '/GTA6PC-PortTracker/assets/failover-watch.js',
    '/GTA6PC-PortTracker/assets/danmaku-mount.js',
    '/GTA6PC-PortTracker/assets/danmaku-quote.js',
    '/GTA6PC-PortTracker/assets/danmaku-mentions-input-guards.js',
    '/GTA6PC-PortTracker/assets/danmaku-mentions.js',
    '/GTA6PC-PortTracker/assets/danmaku-renderer.js',
    '/GTA6PC-PortTracker/assets/danmaku-activity.js',
    '/GTA6PC-PortTracker/assets/danmaku-activity-view.js',
    '/GTA6PC-PortTracker/assets/danmaku-answer-links.js',
    '/GTA6PC-PortTracker/assets/danmaku.js',
    '/GTA6PC-PortTracker/assets/danmaku-translate.js',
  ]);
  const PAGE_SCRIPTS = Object.freeze({
    home: Object.freeze([
      '/GTA6PC-PortTracker/assets/i18n-home.js',
      '/GTA6PC-PortTracker/assets/port-score.js',
      '/GTA6PC-PortTracker/assets/site-content.js',
      '/GTA6PC-PortTracker/assets/project-progress.js',
      '/app.js',
      '/GTA6PC-PortTracker/assets/motion.js',
      '/GTA6PC-PortTracker/assets/obs-import.js',
    ]),
    about: Object.freeze([]),
    feedback: Object.freeze([]),
    playtest: Object.freeze([]),
    launcher: Object.freeze(['/GTA6PC-PortTracker/assets/repository-catalog.js']),
    thanks: Object.freeze(['/GTA6PC-PortTracker/thanks.js']),
    hardware: Object.freeze(['/GTA6PC-PortTracker/assets/i18n-hardware-check.js', '/GTA6PC-PortTracker/assets/hardware-check.js']),
  });
  const ALL_ALLOWED_SCRIPTS = new Set([...COMMON_SCRIPTS, ...Object.values(PAGE_SCRIPTS).flat()]);
  const routeClass = route => ROUTES[route]?.bodyClass || null;
  const normalizeCsp = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  const isClassicScript = node => !node.getAttribute('type') || node.getAttribute('type').toLowerCase() === 'text/javascript';

  function routeFor(value = window.location.href) {
    let url;
    try { url = value instanceof URL ? value : new URL(value, window.location.href); } catch { return null; }
    if (url.origin !== window.location.origin || url.username || url.password) return null;
    return ROUTE_NAMES.find(route => ROUTES[route].paths.has(url.pathname)) || null;
  }

  function activateLauncherNavigation() {
    for (const placeholder of document.querySelectorAll('.site-launcher-link[aria-disabled="true"]')) {
      const label = placeholder.querySelector('[data-i18n="pages.shared.launcher"]');
      if (!label) continue;
      const link = document.createElement('a');
      link.className = 'site-launcher-link';
      link.href = '/GTA6PC-PortTracker/launcher/';
      label.remove();
      link.append(label);
      if (routeFor(link.href) === routeFor()) link.setAttribute('aria-current', 'page');
      placeholder.replaceWith(link);
    }
  }

  activateLauncherNavigation();

  function localAsset(node, attribute) {
    const raw = node?.getAttribute(attribute);
    if (!raw) return null;
    let url;
    try { url = new URL(raw, window.location.href); } catch { return null; }
    if (url.origin !== window.location.origin || url.username || url.password || url.protocol !== window.location.protocol) return null;
    return url;
  }

  function currentCspMarker(root = document) {
    return normalizeCsp(root.querySelector('meta[name="port-page-csp"]')?.getAttribute('content'));
  }

  function validateTargetDocument(target, response, route) {
    if (!response.ok || response.redirected || !response.url || routeFor(response.url) !== route) return null;
    const sourceCsp = currentCspMarker();
    const targetCsp = currentCspMarker(target);
    const responseCsp = normalizeCsp(response.headers.get('content-security-policy'));
    // A page may only be exchanged when the source marker, target marker and
    // enforced response policy describe the same permissions.
    if (!sourceCsp || !targetCsp || !responseCsp || sourceCsp !== targetCsp || sourceCsp !== responseCsp) return null;

    const views = target.querySelectorAll('[data-port-view]');
    const view = views.length === 1 ? views[0] : null;
    if (!view || view.querySelector('script, style, link, iframe, object, embed')) return null;
    for (const element of [view, ...view.querySelectorAll('*')]) {
      for (const attribute of element.attributes) if (/^on/i.test(attribute.name)) return null;
    }

    const styles = [];
    for (const link of target.querySelectorAll('link[rel~="stylesheet"][href]')) {
      const url = localAsset(link, 'href');
      if (!url || !ALLOWED_STYLES.has(url.pathname)) return null;
      styles.push({ path: url.pathname, href: url.href });
    }

    const scripts = [];
    for (const script of target.querySelectorAll('script[src]')) {
      const url = localAsset(script, 'src');
      if (!url || !isClassicScript(script) || !ALL_ALLOWED_SCRIPTS.has(url.pathname)) return null;
      scripts.push({ path: url.pathname, src: url.href });
    }

    const title = target.head?.querySelector('title');
    const description = target.head?.querySelector('meta[name="description"]');
    const skipLink = target.querySelector('a.skip-link');
    const chapters = target.querySelector('#siteMenu .menu-chapters');
    const bodyClass = target.body?.className || '';
    if (bodyClass && !bodyClass.split(/\s+/).every(token => /^[\w-]+$/.test(token))) return null;
    return { target, view, styles, scripts, title, description, skipLink, chapters, bodyClass };
  }

  function replaceRouteBodyClass(route) {
    const body = document.body;
    if (!body) return;
    for (const className of BODY_CLASSES) body.classList.remove(className);
    const next = routeClass(route);
    if (next) body.classList.add(next);
    body.dataset.portRoute = route;
  }

  function updateHead(page) {
    if (page.title) {
      const title = document.head.querySelector('title') || document.head.appendChild(document.createElement('title'));
      for (const attribute of [...title.attributes]) title.removeAttribute(attribute.name);
      for (const attribute of page.title.attributes) title.setAttribute(attribute.name, attribute.value);
      title.textContent = page.title.textContent;
    }
    const currentDescription = document.head.querySelector('meta[name="description"]');
    if (currentDescription && page.description) {
      currentDescription.setAttribute('content', page.description.getAttribute('content') || '');
      if (page.description.hasAttribute('data-i18n-content')) currentDescription.setAttribute('data-i18n-content', page.description.getAttribute('data-i18n-content'));
      else currentDescription.removeAttribute('data-i18n-content');
    }
  }

  function updateSkipLink(page) {
    const current = document.querySelector('a.skip-link');
    if (!current || !page.skipLink) return;
    current.setAttribute('href', page.skipLink.getAttribute('href') || '#content');
    for (const attribute of ['data-i18n', 'data-i18n-own', 'data-i18n-aria-label', 'aria-label']) {
      if (page.skipLink.hasAttribute(attribute)) current.setAttribute(attribute, page.skipLink.getAttribute(attribute));
      else current.removeAttribute(attribute);
    }
    if (!page.skipLink.hasAttribute('data-i18n') && !page.skipLink.hasAttribute('data-i18n-own')) current.textContent = page.skipLink.textContent;
  }

  function updateMenu(route, chapters) {
    const menu = document.getElementById('siteMenu');
    const primary = menu?.querySelector('.menu-primary');
    if (!menu || !primary) return;
    const body = menu.querySelector('.menu-body');
    const existing = body?.querySelector(':scope > .menu-chapters');
    if (existing) existing.remove();
    if (route === 'home' && chapters && body) {
      const next = chapters.cloneNode(true);
      next.dataset.portPageOwned = '';
      const after = body.querySelector('.menu-primary');
      if (after) after.after(next); else body.append(next);
    }

    const links = [...menu.querySelectorAll('.menu-primary a[href], .menu-shortcuts a[href]')];
    for (const link of links) {
      const linkRoute = routeFor(link.href);
      if (linkRoute && linkRoute === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    window.SiteI18n?.apply?.(menu);
  }

  function updateTopbar(route, page) {
    const topbar = document.querySelector('[data-site-topbar]');
    if (topbar) {
      const mode = page.target.querySelector('body > header[data-site-topbar]')?.dataset.siteTopbar;
      if (mode === 'inline' || mode === 'overlay') topbar.dataset.siteTopbar = mode;
      topbar.classList.toggle('site-topbar-home', route === 'home');
    }
    const primary = topbar?.querySelector('.site-primary-nav');
    for (const link of primary?.querySelectorAll('a[href]') || []) {
      const linkRoute = routeFor(link.href);
      if (linkRoute && linkRoute === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    updateMenu(route, page.chapters);
  }

  function loadedAssetPaths(selector, attribute) {
    return new Set([...document.querySelectorAll(selector)].map(node => localAsset(node, attribute)?.pathname).filter(Boolean));
  }

  function loadStyles(page, signal) {
    const present = loadedAssetPaths('link[rel~="stylesheet"][href]', 'href');
    const pending = new Map();
    const load = href => new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset.portPageLoaded = '';
      const abort = () => { link.remove(); reject(signal.reason || new DOMException('Navigation aborted', 'AbortError')); };
      link.addEventListener('load', () => { signal.removeEventListener('abort', abort); resolve(); }, { once: true });
      link.addEventListener('error', () => { signal.removeEventListener('abort', abort); link.remove(); reject(new Error(`Stylesheet failed: ${href}`)); }, { once: true });
      signal.addEventListener('abort', abort, { once: true });
      document.head.append(link);
    });
    return page.styles.reduce((promise, item) => promise.then(() => {
      if (signal.aborted) throw signal.reason;
      if (present.has(item.path)) return undefined;
      if (!pending.has(item.path)) pending.set(item.path, load(item.href));
      return pending.get(item.path).then(() => present.add(item.path));
    }), Promise.resolve());
  }

  const pageScriptLoads = new Map();

  async function loadScripts(page, route, signal) {
    const available = new Map(page.scripts.map(item => [item.path, item.src]));
    const present = loadedAssetPaths('script[src]', 'src');
    for (const path of PAGE_SCRIPTS[route]) {
      if (signal.aborted) throw signal.reason;
      const src = available.get(path);
      if (!src) continue;
      // Route scripts register with PortPage. Share an in-flight load even if
      // the navigation that started it is replaced, so each script runs once.
      if (!pageScriptLoads.has(path)) {
        if (present.has(path)) continue;
        const load = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = src;
          script.async = false;
          script.dataset.portPageLoaded = '';
          script.addEventListener('load', resolve, { once: true });
          script.addEventListener('error', () => {
            script.remove();
            reject(new Error(`Script failed: ${path}`));
          }, { once: true });
          document.body.append(script);
        }).catch(error => {
          pageScriptLoads.delete(path);
          throw error;
        });
        pageScriptLoads.set(path, load);
      }
      await pageScriptLoads.get(path);
    }
  }

  function routeState(route, scrollY = 0) {
    return { route, scrollY: Number.isFinite(scrollY) ? scrollY : 0 };
  }

  function rememberHistory() {
    const here = new URL(window.location.href);
    if (!sameDocumentEntry(here)) return;
    const entry = history.state && typeof history.state === 'object' ? history.state : {};
    history.replaceState({ ...entry, __portPage: routeState(state.route, window.scrollY) }, '', here.href);
  }

  function focusAndScroll(url, entry) {
    const fragment = url.hash ? url.hash.slice(1) : '';
    let target = null;
    if (fragment) {
      try { target = document.getElementById(decodeURIComponent(fragment)); } catch { target = document.getElementById(fragment); }
    }
    if (target && !target.closest('[hidden]')) {
      target.focus?.({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
      return;
    }
    const main = document.querySelector('[data-port-view] main');
    if (main) main.focus({ preventScroll: true });
    const restore = entry?.__portPage?.scrollY;
    window.scrollTo(0, Number.isFinite(restore) && !url.hash ? restore : 0);
  }

  function nativeNavigate(url, pop = false, committed = false) {
    if (pop) window.location.reload();
    else if (committed) window.location.replace(url.href);
    else window.location.assign(url.href);
  }

  function closePersistentMenu() {
    const menu = document.getElementById('siteMenu');
    if (!menu?.open) return;
    window.SiteI18n?.closePicker?.();
    try { menu.close(); } catch { menu.removeAttribute('open'); }
  }

  function parseTarget(html, response, route) {
    const target = new DOMParser().parseFromString(html, 'text/html');
    return validateTargetDocument(target, response, route);
  }

  function navigationPreference(url) {
    // Preserve failover and other non-language queries on full document loads.
    for (const key of url.searchParams.keys()) if (key !== 'lang') return null;
    const requested = url.searchParams.get('lang');
    if (requested === null) return window.SiteI18n?.preference || 'auto';
    return ['auto', 'zh-CN', 'zh-Hant', 'en', 'ja'].includes(requested) ? requested : null;
  }

  function sameLanguage(url) {
    // popstate updates the address bar before the view is mounted.
    const current = navigationPreference(state.mountedUrl);
    const target = navigationPreference(url);
    return Boolean(current && target && current === target);
  }

  function sameDocumentEntry(url) {
    return url.pathname === state.mountedUrl.pathname && url.search === state.mountedUrl.search;
  }

  function isNavigableAnchor(anchor, event) {
    if (!anchor || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    if (anchor.hasAttribute('download') || anchor.target && anchor.target.toLowerCase() !== '_self' || anchor.relList?.contains('external')) return null;
    const raw = anchor.getAttribute('href');
    if (!raw || raw.trimStart().startsWith('#')) return null;
    let url;
    try { url = new URL(raw, window.location.href); } catch { return null; }
    const route = routeFor(url);
    if (!route || route === state.route || url.pathname === window.location.pathname || !sameLanguage(url)) return null;
    return { url, route };
  }

  const state = {
    route: routeFor(window.location.href),
    mountedUrl: new URL(window.location.href),
    controller: null,
    cleanups: new Map(),
    registrations: [],
    pending: null,
  };
  if (!state.route) return;

  function cleanupRoute() {
    state.controller?.abort();
    state.controller = null;
    for (const cleanup of state.cleanups.values()) {
      try { cleanup(); } catch { /* A route cleanup must not block navigation. */ }
    }
    state.cleanups.clear();
  }

  function mountRegistration(registration) {
    const controller = state.controller;
    if (!controller || registration.routes.indexOf(state.route) < 0) return;
    let result;
    try { result = registration.init({ route: state.route, signal: controller.signal }); } catch (error) {
      console.error('PortPage route init failed:', error);
      return;
    }
    const save = cleanup => {
      if (typeof cleanup !== 'function') return;
      if (controller.signal.aborted || state.controller !== controller) {
        try { cleanup(); } catch { /* Ignore late cleanup. */ }
      } else state.cleanups.set(registration, cleanup);
    };
    if (typeof result?.then === 'function') result.then(save, error => console.error('PortPage route init failed:', error));
    else save(result);
  }

  function mountRegistrations() {
    for (const registration of state.registrations) mountRegistration(registration);
  }

  function register(routes, init) {
    const normalized = [...new Set((Array.isArray(routes) ? routes : []).filter(route => ROUTE_NAMES.includes(route)))];
    if (!normalized.length || typeof init !== 'function') return () => {};
    const registration = { routes: normalized, init };
    state.registrations.push(registration);
    mountRegistration(registration);
    return () => {
      const index = state.registrations.indexOf(registration);
      if (index >= 0) state.registrations.splice(index, 1);
      const cleanup = state.cleanups.get(registration);
      state.cleanups.delete(registration);
      try { cleanup?.(); } catch { /* Ignore caller cleanup errors. */ }
    };
  }

  async function fetchPage(url, signal) {
    const response = await fetch(url.href, { credentials: 'same-origin', headers: { Accept: 'text/html' }, cache: 'no-store', signal });
    const html = await response.text();
    return signal.aborted ? null : parseTarget(html, response, routeFor(url));
  }

  async function animateRoute(view, direction, signal) {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (signal.aborted || reducedMotion || typeof Element.prototype.animate !== 'function') return;
    const children = [...view.children].filter(element => !element.matches('dialog, svg') && !element.hidden && element.getClientRects().length);
    const animations = children.map((element, index) => element.animate(direction === 'out'
      ? [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-4px)' }]
      : [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }],
    { duration: 150, delay: Math.min(index, 4) * 18, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' }));
    const cancel = () => animations.forEach(animation => animation.cancel());
    signal.addEventListener('abort', cancel, { once: true });
    try { await Promise.all(animations.map(animation => animation.finished.catch(() => {}))); }
    finally { signal.removeEventListener('abort', cancel); cancel(); }
  }

  async function softNavigate(url, mode = 'push', popState = null) {
    const route = routeFor(url);
    if (!route || route === state.route || !sameLanguage(url)) return false;
    state.pending?.controller.abort();
    const transition = { controller: new AbortController(), committed: false };
    state.pending = transition;
    const { signal } = transition.controller;
    const oldView = document.querySelector('[data-port-view]');
    try {
      if (!oldView) { nativeNavigate(url, mode === 'pop'); return true; }
      const page = await fetchPage(url, signal);
      if (signal.aborted) return true;
      if (!page) { nativeNavigate(url, mode === 'pop'); return true; }
      await loadStyles(page, signal);
      await loadScripts(page, route, signal);
      if (signal.aborted) return true;

      const fromRoute = state.route;
      const fromPath = state.mountedUrl.pathname;
      const nextView = document.importNode(page.view, true);
      await animateRoute(oldView, 'out', signal);
      if (signal.aborted || state.pending !== transition) return true;
      if (mode === 'push') {
        rememberHistory();
        const nextState = history.state && typeof history.state === 'object' ? history.state : {};
        history.pushState({ ...nextState, __portPage: routeState(route, 0) }, '', url.href);
      } else {
        const nextState = popState && typeof popState === 'object' ? popState : history.state;
        history.replaceState({ ...(nextState && typeof nextState === 'object' ? nextState : {}), __portPage: routeState(route, nextState?.__portPage?.scrollY || 0) }, '', url.href);
      }
      transition.committed = true;
      closePersistentMenu();
      cleanupRoute();
      oldView.replaceWith(nextView);
      state.route = route;
      state.mountedUrl = url;
      state.controller = new AbortController();
      replaceRouteBodyClass(route);
      updateHead(page);
      updateSkipLink(page);
      updateTopbar(route, page);
      window.SiteI18n?.apply?.(document.head);
      window.SiteI18n?.apply?.(nextView);
      mountRegistrations();
      void animateRoute(nextView, 'in', state.controller.signal);
      window.dispatchEvent(new CustomEvent('port-page:change', { detail: { from: fromPath, path: url.pathname, fromRoute, route, url: url.href } }));
      if (window.location.href === url.href) focusAndScroll(url, mode === 'pop' ? history.state : null);
      return true;
    } catch (error) {
      if (!signal.aborted) {
        console.warn('PortPage soft navigation unavailable; using native navigation.', error);
        nativeNavigate(url, mode === 'pop', transition.committed);
      }
      return true;
    } finally {
      if (state.pending === transition) state.pending = null;
    }
  }

  window.PortPage = Object.freeze({
    register,
    get route() { return state.route; },
    routes: ROUTES,
  });

  state.controller = new AbortController();
  document.body.dataset.portRoute = state.route;
  history.replaceState({ ...(history.state && typeof history.state === 'object' ? history.state : {}), __portPage: routeState(state.route, window.scrollY) }, '', window.location.href);
  mountRegistrations();

  document.addEventListener('click', event => {
    const anchor = event.target.closest?.('a[href]');
    const destination = isNavigableAnchor(anchor, event);
    if (!destination) return;
    event.preventDefault();
    void softNavigate(destination.url, 'push');
  }, { capture: true });

  window.addEventListener('popstate', event => {
    const url = new URL(window.location.href);
    const pending = state.pending;
    if (sameDocumentEntry(url)) {
      // Cancel an uncommitted swap without interrupting a mounted view on a hash pop.
      if (pending && !pending.committed) pending.controller.abort();
      return;
    }
    const route = routeFor(url);
    if (!route || route === state.route || !sameLanguage(url)) {
      pending?.controller.abort();
      nativeNavigate(url, true);
      return;
    }
    void softNavigate(url, 'pop', event.state);
  });
})();
