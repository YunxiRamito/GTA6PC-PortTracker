(() => {
  'use strict';

  const primaryOrigin = 'https://vi.ramirinko.top';
  const mirrorOrigin = 'https://vix.ramirinko.top';
  const publicPaths = new Set(['/', '/index.html', '/GTA6PC-PortTracker/about', '/GTA6PC-PortTracker/about/', '/GTA6PC-PortTracker/thanks', '/GTA6PC-PortTracker/thanks/', '/GTA6PC-PortTracker/feedback', '/GTA6PC-PortTracker/feedback/', '/GTA6PC-PortTracker/can-i-run', '/GTA6PC-PortTracker/can-i-run/']);
  const healthyInterval = 10_000;
  const retryInterval = 1_000;
  const probeTimeout = 2_000;
  const countdown = 3_000;
  const messages = {
    heading: '主服务器网络下线，即将为你暂时切换到备用服务器',
    waiting: '主服务器网络下线，请耐心等待',
  };

  function start() {
    const { location } = window;
    const root = document.documentElement;
    const mode = document.querySelector('meta[name="port-page-failover-mode"]')?.content;
    if (location.hostname === 'vix.ramirinko.top' || root.hasAttribute('data-site-mirror') ||
        (location.origin !== primaryOrigin && mode !== 'wait') || document.querySelector('.failover-watch')) return;

    const mayFailOver = () => location.origin === primaryOrigin && mode !== 'wait' &&
      window.top === window && publicPaths.has(location.pathname);

    const notice = document.createElement('div');
    notice.className = 'failover-watch';
    notice.setAttribute('data-failover-state', 'healthy');
    const announcement = document.createElement('span');
    announcement.className = 'failover-watch__announce';
    announcement.setAttribute('role', 'status');
    announcement.setAttribute('aria-atomic', 'true');
    const frame = document.createElement('div');
    frame.className = 'failover-watch__frame';
    frame.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('div');
    inner.className = 'failover-watch__inner';
    const svgNS = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(svgNS, 'svg');
    icon.classList.add('failover-watch__icon');
    icon.setAttribute('focusable', 'false');
    const glyph = document.createElementNS(svgNS, 'use');
    glyph.setAttribute('href', '/GTA6PC-PortTracker/assets/ui/octicons.svg#issue-opened-16');
    icon.append(glyph);
    const label = document.createElement('span');
    inner.append(icon, label);
    frame.append(inner);
    notice.append(announcement, frame);
    const masthead = document.querySelector('body > [data-site-topbar]');
    (masthead || document.body).prepend(notice);
    if (masthead?.dataset.siteTopbar === 'overlay') {
      // Overlay mastheads are fixed; reserve only the added notice height in the page flow.
      new ResizeObserver(() => {
        root.style.setProperty('--failover-watch-height', `${notice.offsetHeight}px`);
      }).observe(notice);
    }

    let state = 'healthy';
    let primaryFailures = 0;
    let deadline = null;
    let timer;
    let running = false;
    let active = true;
    let probeController;
    let generation = 0;
    const healthPath = mode === 'wait' ? '/GTA6PC-PortTracker/api/admin/health' : '/GTA6PC-PortTracker/api/health';

    function render(next) {
      if (next === state) return;
      state = next;
      notice.setAttribute('data-failover-state', next);
      if (next === 'healthy') {
        announcement.removeAttribute('data-i18n');
        announcement.textContent = '';
        return;
      }
      const message = next === 'switching' ? 'heading' : 'waiting';
      const key = `failover.${message}`;
      const text = window.SiteI18n?.t(key, messages[message]) ?? messages[message];
      for (const node of [label, announcement]) {
        node.dataset.i18n = key;
        node.textContent = text;
      }
    }

    function setDeadline(value) {
      deadline = value;
      notice.toggleAttribute('data-failover-counting', value !== null);
    }

    async function probe(url, mode, validate) {
      const controller = new AbortController();
      probeController = controller;
      const timeout = window.setTimeout(() => controller.abort(), probeTimeout);
      try {
        const response = await fetch(url, {
          mode, cache: 'no-store', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        return await validate(response);
      } catch {
        return false;
      } finally {
        window.clearTimeout(timeout);
        probeController = undefined;
      }
    }

    function replaceWithMirror() {
      const destination = new URL(mirrorOrigin);
      destination.pathname = location.pathname;
      // Preserve unrelated query values (including their original escaping and order).
      const params = location.search ? location.search.slice(1).split('&') : [];
      const preserved = params.filter(part => !new URLSearchParams(`&${part}`).has('vi_failover'));
      destination.search = [...preserved, 'vi_failover=1'].join('&');
      window.location.replace(destination.href);
    }

    function schedule(delay) {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, delay);
    }

    async function check() {
      if (!active || running) return;
      running = true;
      const run = generation;
      const isCurrent = () => active && run === generation;
      // The final round must start at or after the deadline; an older sample cannot authorize navigation.
      const finalCheck = deadline !== null && performance.now() >= deadline;
      try {
        const healthy = await probe(healthPath, 'same-origin', response => response.status === 204);
        if (!isCurrent()) return;
        if (healthy) {
          primaryFailures = 0;
          setDeadline(null);
          render('healthy');
          return;
        }

        primaryFailures += 1;
        if (!mayFailOver()) {
          setDeadline(null);
          render('waiting');
          return;
        }
        if (state === 'healthy') render('switching');

        const mirrorReady = await probe(`${mirrorOrigin}/api/mirror-health`, 'cors', async response =>
          response.ok && (await response.json())?.primaryAvailable === false);
        if (!isCurrent()) return;
        if (!mirrorReady || !mayFailOver()) {
          setDeadline(null);
          render('waiting');
          return;
        }

        render('switching');
        if (deadline === null) setDeadline(performance.now() + countdown);
        if (finalCheck && primaryFailures >= 2 && performance.now() >= deadline) {
          replaceWithMirror();
          active = false;
        }
      } finally {
        running = false;
        if (isCurrent()) {
          const interval = primaryFailures ? retryInterval : healthyInterval;
          schedule(deadline === null ? interval : Math.min(interval, Math.max(0, Math.ceil(deadline - performance.now()))));
        } else if (active) {
          // A bfcache resume may have happened before the aborted probe finished unwinding.
          schedule(0);
        }
      }
    }

    function recheck() {
      if (active && !running) schedule(0);
    }

    function routeChanged() {
      if (primaryFailures && !mayFailOver()) {
        setDeadline(null);
        render('waiting');
      }
      recheck();
    }

    window.addEventListener('port-page:change', routeChanged);
    window.addEventListener('popstate', routeChanged);
    window.addEventListener('online', recheck);
    window.addEventListener('offline', recheck);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) recheck();
    });
    window.addEventListener('pagehide', () => {
      active = false;
      generation += 1;
      window.clearTimeout(timer);
      probeController?.abort();
    });
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      active = true;
      primaryFailures = 0;
      setDeadline(null);
      render('healthy');
      recheck();
    });
    void check();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
