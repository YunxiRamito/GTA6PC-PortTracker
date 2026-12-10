(() => {
  'use strict';

  const t = (key, fallback) => window.SiteI18n?.t(key, fallback) ?? fallback;

  const root = document.documentElement;
  const topbar = document.querySelector('[data-site-topbar]');
  const nav = topbar?.querySelector('.site-nav');
  let isHome = topbar?.classList.contains('site-topbar-home');
  const menu = document.getElementById('siteMenu');
  const trigger = document.getElementById('menuToggle');
  const closeButton = document.getElementById('menuClose');
  const panel = menu?.querySelector('.menu-panel');
  const menuScroll = panel?.querySelector('.menu-body') ?? panel;
  const backdrop = menu?.querySelector('.menu-backdrop-brand');
  const getMenuLinks = () => [...(menu?.querySelectorAll('.menu-chapters a') || [])];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const qqMenu = () => document.getElementById('qqMenu');
  let nextSection = null;
  let closeTimer;
  let closing = false;
  let backdropPress = false;

  const GITHUB_REPOSITORY_URL = 'https://github.com/YunxiRamito/GTA6PC-PortTracker';
  // Primer Octicons mark-github-16, e6626e159c4ba786d512e252182b62617014c752 (MIT; see assets/ui/Octicons-LICENSE.txt).
  const GITHUB_MARK_PATH = 'M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656';
  const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;

  function readOrigin(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
      const url = new URL(value);
      const localHttp = url.protocol === 'http:' && loopback.test(location.hostname) && loopback.test(url.hostname);
      return url.origin === value && (url.protocol === 'https:' || localHttp) ? url.origin : null;
    } catch {
      return null;
    }
  }

  function mountRepositoryLink() {
    if (!nav) return;
    const brand = nav.querySelector(':scope > .site-brand');
    if (!brand || nav.querySelector(':scope > .site-brand-cluster')) return;

    const cluster = document.createElement('div');
    cluster.className = 'site-brand-cluster';
    brand.before(cluster);
    cluster.append(brand);

    const link = document.createElement('a');
    link.className = 'nav-action site-github-link';
    link.href = GITHUB_REPOSITORY_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = t('widgets.nav.repository', 'GitHub 仓库');
    link.setAttribute('aria-label', t('widgets.nav.repositoryLabel', 'GitHub 仓库（在新标签页打开）'));

    // The admin and account hosts do not serve the public Octicons sprite.
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.classList.add('ui-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('viewBox', '0 0 16 16');
    const path = document.createElementNS(icon.namespaceURI, 'path');
    path.setAttribute('d', GITHUB_MARK_PATH);
    icon.append(path);
    link.append(icon);
    cluster.append(link);
  }

  function fluentIcon(name) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(icon.namespaceURI, 'use');
    icon.classList.add('ui-icon');
    icon.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `/assets/ui/fluent.svg#${name}`);
    icon.append(use);
    return icon;
  }

  function emergencyAccessCopy() {
    const locale = window.SiteI18n?.locale || root.lang;
    const copy = {
      en: ['Emergency Danmaku Management', 'Only use during a primary-site outage'],
      ja: ['緊急弾幕管理', 'メインサイト障害時のみ使用'],
      'zh-Hant': ['應急彈幕管理', '僅在主站故障時使用'],
      'zh-CN': ['应急弹幕管理', '仅在主站故障时使用'],
    };
    return copy[locale] || copy['zh-CN'];
  }

  async function canManageEmergencyAccess() {
    try {
      if (root.hasAttribute('data-site-mirror')) {
        const mirrorHealth = await fetch('/GTA6PC-PortTracker/api/mirror-health', {
          cache: 'no-store', signal: AbortSignal.timeout?.(3500),
        });
        if (mirrorHealth.ok && (await mirrorHealth.json())?.primaryAvailable === false) return true;
      }
      const configResponse = await fetch('/GTA6PC-PortTracker/api/danmaku/config', {
        cache: 'no-store', signal: AbortSignal.timeout?.(4000),
      });
      if (!configResponse.ok) return false;
      const config = await configResponse.json();
      const origin = readOrigin(config.adminOrigin);
      if (!origin) return false;
      const sessionResponse = await fetch(`${origin}/api/admin/danmaku/session`, {
        credentials: 'include', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout?.(4000),
      });
      if (!sessionResponse.ok) return false;
      const session = await sessionResponse.json();
      return session.authenticated === true && ['moderator', 'admin', 'owner'].includes(session.staff);
    } catch { return false; }
  }

  function readAccountUrl(href) {
    if (!href) return null;
    try {
      const url = new URL(href, location.href);
      return !url.username && !url.password && readOrigin(url.origin) ? url : null;
    } catch {
      return null;
    }
  }

  function mountAccountMenu(publicOrigin) {
    const source = nav?.querySelector('a#siteAccount');
    if (!source) return;
    const mode = topbar.dataset.siteTopbar;
    const fixedHref = mode === 'console' || mode === 'login' ? source.getAttribute('href') : null;
    const brandOrigin = fixedHref && readOrigin(nav.querySelector('.site-brand')?.origin);
    const obsUrl = new URL('/obs/', publicOrigin || brandOrigin || location.origin);
    const preference = window.SiteI18n?.preference;
    if (preference && preference !== 'auto') obsUrl.searchParams.set('lang', preference);

    const control = document.createElement('div');
    control.className = 'site-account-control';
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'siteAccountToggle';
    button.className = 'nav-action site-account site-account-toggle';
    button.setAttribute('aria-controls', 'siteAccountMenu');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', t('pages.shared.accountMenu', '账号菜单'));
    const person = fluentIcon('person');
    person.classList.add('site-account-icon');
    button.append(person);

    const flyout = document.createElement('div');
    flyout.id = 'siteAccountMenu';
    flyout.className = 'site-account-flyout';
    flyout.inert = true;
    const items = document.createElement('div');
    items.className = 'site-account-menu';
    const accountAction = document.createElement('a');
    const accountLabel = document.createElement('span');
    accountAction.append(fluentIcon('person'), accountLabel);
    const unavailable = document.createElement('p');
    unavailable.textContent = t('pages.shared.accountUnavailable', '账号暂不可用');
    const obs = document.createElement('a');
    obs.href = obsUrl.href;
    obs.append(fluentIcon('document'), t('pages.shared.accountObs', '配置到 OBS'));
    const logout = document.createElement('a');
    logout.id = 'siteAccountLogout';
    logout.append(fluentIcon('arrow-right'), t('pages.shared.accountLogout', '退出登录'));
    items.append(accountAction, unavailable, obs, logout);
    let emergencyAccess;
    if (mode !== 'login' && mode !== 'console') {
      emergencyAccess = document.createElement('a');
      emergencyAccess.href = root.dataset.mirrorAccessPath || 'https://vix.ramirinko.top/access/';
      emergencyAccess.hidden = true;
      const [label, title] = emergencyAccessCopy();
      emergencyAccess.setAttribute('aria-label', label);
      emergencyAccess.title = title;
      emergencyAccess.append(fluentIcon('person'), label);
      items.append(emergencyAccess);
    }
    flyout.append(items);

    // Danmaku still owns the anchor and its avatar. The button is the only interactive trigger.
    source.classList.add('site-account-source');
    source.inert = true;
    source.before(control);
    control.append(button, source, flyout);

    let isOpen = false;
    let hoverOpened = false;
    let leaveTimer;
    let restoringFocus = false;

    function focusButton() {
      restoringFocus = true;
      button.focus({ preventScroll: true });
      restoringFocus = false;
    }

    function syncAccount() {
      const publishedHref = !source.hidden && source.getAttribute('href');
      const url = readAccountUrl(mode === 'login' ? fixedHref : publishedHref || fixedHref);
      const signedIn = url && mode !== 'login' && (mode === 'console' || source.hasAttribute('data-signed-in'));
      const consolePath = url?.pathname === '/admin/' || url?.pathname === '/admin';
      const logoutUrl = signedIn && consolePath ? new URL('/admin/#/account/logout', url.origin) : null;
      if ((!url && document.activeElement === accountAction) || (!logoutUrl && document.activeElement === logout)) {
        (isOpen ? obs : button).focus({ preventScroll: true });
      }
      accountAction.hidden = !url;
      unavailable.hidden = Boolean(url);
      logout.hidden = !logoutUrl;
      button.toggleAttribute('data-signed-in', Boolean(signedIn && !source.hidden && source.hasAttribute('data-signed-in')));
      if (url) {
        accountAction.href = mode === 'login' ? fixedHref : url.href;
        accountAction.target = source.target;
        accountAction.rel = source.rel;
        accountLabel.textContent = signedIn
          ? t('pages.shared.accountDashboard', '账号后台')
          : t('pages.shared.accountLogin', '登录账号');
        if (mode === 'login' && source.getAttribute('aria-current') === 'page') accountAction.setAttribute('aria-current', 'page');
      } else accountAction.removeAttribute('href');
      if (logoutUrl) logout.href = logoutUrl.href;
      else logout.removeAttribute('href');
    }

    syncAccount();
    new MutationObserver(syncAccount).observe(source, { attributeFilter: ['href', 'hidden', 'data-signed-in'] });

    if (emergencyAccess) {
      let emergencyCheck;
      const syncEmergencyAccess = () => {
        if (emergencyCheck) return emergencyCheck;
        emergencyCheck = canManageEmergencyAccess().then(allowed => {
          if (!allowed && emergencyAccess.contains(document.activeElement)) button.focus({ preventScroll: true });
          emergencyAccess.hidden = !allowed;
        }).finally(() => { emergencyCheck = null; });
        return emergencyCheck;
      };
      void syncEmergencyAccess();
      window.addEventListener('focus', syncEmergencyAccess);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void syncEmergencyAccess();
      });
      window.setInterval(syncEmergencyAccess, 30_000);
    }

    function setOpen(open, restoreFocus = false) {
      clearTimeout(leaveTimer);
      if (isOpen === open) return;
      if (!open && restoreFocus && flyout.contains(document.activeElement)) focusButton();
      isOpen = open;
      if (!open) hoverOpened = false;
      button.setAttribute('aria-expanded', String(open));
      flyout.inert = !open;
    }

    control.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || menu?.open) return;
      clearTimeout(leaveTimer);
      if (!isOpen) {
        hoverOpened = true;
        setOpen(true);
      }
    });
    control.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse') return;
      clearTimeout(leaveTimer);
      // Leave time to move diagonally from the avatar into the items below and to its left.
      leaveTimer = setTimeout(() => {
        if (!control.contains(document.activeElement)) setOpen(false);
      }, 220);
    });
    button.addEventListener('focus', () => {
      if (!restoringFocus && button.matches(':focus-visible')) setOpen(true);
    });
    button.addEventListener('click', event => {
      if (event.detail === 0) {
        setOpen(true);
        (accountAction.hidden ? obs : accountAction).focus({ preventScroll: true });
      } else setOpen(!isOpen || hoverOpened);
      hoverOpened = false;
    });
    control.addEventListener('focusout', event => {
      if (!control.contains(event.relatedTarget)) setOpen(false);
    });
    document.addEventListener('pointerdown', event => {
      if (!control.contains(event.target)) setOpen(false, true);
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !isOpen || menu?.open) return;
      if (control.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
      }
      setOpen(false, true);
    }, { capture: true });
    window.addEventListener('pageshow', event => {
      if (event.persisted) setOpen(false, true);
    });

    flyout.addEventListener('click', event => {
      const action = event.target.closest('a[href]');
      if (!action || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      setOpen(false, true);
      if (action === accountAction && !source.hidden) {
        // Preserve the widget's guest/session reset when following the original account action.
        const accountClick = new MouseEvent('click', { cancelable: true });
        accountClick.preventDefault();
        source.dispatchEvent(accountClick);
      }
      const adminAccount = window.AdminAccount;
      if (action === logout && logout.origin === location.origin && adminAccount?.initialized && adminAccount.requestLogout) {
        event.preventDefault();
        adminAccount.requestLogout();
      }
    });
  }

  function mountBackToTop() {
    // Public entrypoints without soft navigation still use an inline or overlay masthead.
    if (!['inline', 'overlay'].includes(topbar?.dataset.siteTopbar) || document.getElementById('siteBackToTop')) return;

    const button = document.createElement('button');
    const key = 'pages.home.backToTop';
    const label = t(key, '返回顶部');
    button.type = 'button';
    button.id = 'siteBackToTop';
    button.className = 'site-back-to-top';
    button.setAttribute('aria-label', label);
    button.setAttribute('data-i18n-aria-label', key);
    button.setAttribute('data-i18n-title', key);
    button.title = label;
    button.setAttribute('inert', '');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.classList.add('ui-icon');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.setAttribute('focusable', 'false');
    const use = document.createElementNS(arrow.namespaceURI, 'use');
    use.setAttribute('href', '/GTA6PC-PortTracker/assets/ui/fluent.svg#arrow-down');
    arrow.append(use);
    button.append(arrow);

    // Query the current view on use: the masthead and this button survive route swaps.
    const pageStart = () => document.getElementById('top') ?? document.querySelector('[data-port-view] main, body > main');
    const moveFocus = target => target?.focus({ preventScroll: true });
    function syncVisibility() {
      const hide = !(window.scrollY >= window.innerHeight);
      if (button.hasAttribute('inert') === hide) return;
      if (hide && document.activeElement === button) moveFocus(nav?.querySelector('.site-brand') ?? pageStart());
      button.toggleAttribute('inert', hide);
    }

    button.addEventListener('click', () => {
      if (button.hasAttribute('inert')) return;
      moveFocus(pageStart());
      window.scrollTo({ top: 0, behavior: reduced.matches ? 'instant' : 'smooth' });
    });

    document.body.append(button);
    window.addEventListener('scroll', syncVisibility, { passive: true });
    window.addEventListener('resize', syncVisibility, { passive: true });
    window.addEventListener('pageshow', syncVisibility);
    window.addEventListener('port-page:change', syncVisibility);
    syncVisibility();
  }

  const publicOrigin = readOrigin(document.querySelector('meta[name="port-tracker-public-origin"]')?.content);
  mountRepositoryLink();
  mountBackToTop();

  if (publicOrigin) {
    for (const link of document.querySelectorAll('[data-site-topbar] [data-site-path], #siteMenu [data-site-path]')) {
      const destination = new URL(link.dataset.sitePath, publicOrigin).href;
      link.href = window.SiteI18n?.url(destination) ?? destination;
    }
  }

  mountAccountMenu(publicOrigin);

  if (topbar && nav) {
    const syncHeight = () => root.style.setProperty('--site-topbar-height', topbar.offsetHeight + 'px');
    new ResizeObserver(syncHeight).observe(topbar);
    syncHeight();
    const syncNavBackdrop = () => nav.classList.toggle('is-scrolled', window.scrollY > 8);
    window.addEventListener('scroll', syncNavBackdrop, { passive: true });
    window.addEventListener('pageshow', syncNavBackdrop);
    syncNavBackdrop();
  }

  function highlightChapter() {
    const boundary = (trigger?.getBoundingClientRect().bottom || 40) + 55;
    const menuLinks = getMenuLinks();
    let current;
    for (const link of menuLinks) {
      if (link.hidden) continue;
      const section = document.getElementById(link.hash.slice(1));
      if (section && !section.hidden && section.getBoundingClientRect().top <= boundary) current = link;
    }
    for (const link of menuLinks) {
      if (link.hidden) continue;
      if (link === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  function navigate(target) {
    const hash = '#' + target.id;
    if (window.location.hash !== hash) history.pushState(null, '', hash);
    target.focus({ preventScroll: true });
    if (window.PortMotion) window.PortMotion.scrollTo(target);
    else target.scrollIntoView({ block: 'start' });
  }

  function finishClose() {
    if (!menu.open || !closing) return;
    clearTimeout(closeTimer);
    menu.close();
  }

  function closeMenu(destination = null) {
    if (!menu.open) return;
    if (destination) nextSection = destination;
    if (closing) return;
    closing = true;
    window.SiteI18n?.closePicker?.();
    menu.classList.remove('is-open');
    menu.classList.add('is-closing');
    if (reduced.matches) finishClose();
    else closeTimer = setTimeout(finishClose, 510);
  }

  if (menu?.showModal && trigger && closeButton && panel) {
    topbar?.setAttribute('data-menu-ready', '');
    reduced.addEventListener('change', () => { if (reduced.matches) finishClose(); });
    trigger.addEventListener('click', () => {
      if (menu.open || closing) return;
      highlightChapter();
      const qq = qqMenu();
      if (qq?.open) qq.open = false;
      menu.showModal();
      root.classList.add('menu-open');
      trigger.setAttribute('aria-expanded', 'true');
      window.PortMotion?.pause();
      menuScroll.scrollTop = 0;
      closeButton.focus({ preventScroll: true });
      // Commit the off-screen drawer before asking CSS to transition it into view.
      void panel.offsetWidth;
      menu.classList.add('is-open');
    });
    menu.addEventListener('close', () => {
      clearTimeout(closeTimer);
      root.classList.remove('menu-open');
      menu.classList.remove('is-open', 'is-closing');
      trigger.setAttribute('aria-expanded', 'false');
      backdropPress = false;
      closing = false;
      window.PortMotion?.resume();
      const destination = nextSection;
      nextSection = null;
      if (destination) navigate(destination);
      else trigger.focus({ preventScroll: true });
    });
    panel.addEventListener('transitionend', event => {
      if (event.target === panel && event.propertyName === 'transform') finishClose();
    });
    closeButton.addEventListener('click', () => closeMenu());
    menu.addEventListener('cancel', event => {
      event.preventDefault();
      closeMenu();
    });
    menu.addEventListener('pointerdown', event => {
      backdropPress = event.button === 0 && Boolean(backdrop?.contains(event.target));
    });
    menu.addEventListener('pointercancel', () => { backdropPress = false; });
    menu.addEventListener('click', event => {
      if (backdropPress && backdrop?.contains(event.target)) closeMenu();
      backdropPress = false;
    });
  }

  window.addEventListener('port-page:change', event => {
    isHome = event.detail?.route === 'home';
    openQqDestination();
  });

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('a[href^="#"]');
    if (!anchor || anchor.hash.length < 2 || (!isHome && !topbar?.contains(anchor))) return;
    const section = document.getElementById(anchor.hash.slice(1));
    if (!section || anchor.hidden || section.hidden) return;
    event.preventDefault();
    if (menu?.open && menu.contains(anchor)) closeMenu(section);
    else navigate(section);
  });

  // A visitor who follows the QQ section link gets its disclosure, not an invite.
  function openQqDestination() {
    if (window.location.hash !== '#qqMenu') return;
    const qq = qqMenu();
    if (qq && !qq.hidden) qq.open = true;
  }
  window.addEventListener('pageshow', openQqDestination);
  window.addEventListener('hashchange', openQqDestination);
  openQqDestination();
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('.danmaku-answer-link');
    if (!link || link.origin !== window.location.origin || link.hash !== '#qqMenu') return;
    // The same hash can already be present while the visitor has closed the control.
    if (window.location.pathname === link.pathname && window.location.search === link.search) {
      event.preventDefault();
      const qq = qqMenu();
      if (!qq || qq.hidden) return;
      if (window.location.hash !== link.hash) history.pushState(history.state, '', link.hash);
      qq.querySelector('summary')?.focus({ preventScroll: true });
      qq.open = true;
      qq.scrollIntoView({ block: 'nearest' });
    }
  });
  function hitQQ(qq, event) {
    if (event.composedPath().includes(qq)) return true;
    if (event.detail === 0 && event.type === 'click') return false;
    // Native scrollbar input can be retargeted to an ancestor of the disclosure.
    const bounds = qq.querySelector('.qq-popover')?.getBoundingClientRect();
    return Boolean(bounds && event.clientX >= bounds.left && event.clientX < bounds.right &&
      event.clientY >= bounds.top && event.clientY < bounds.bottom);
  }

  // A scrollbar drag may end with a retargeted click or no DOM press.
  // Dismiss only on a confirmed outside pointer activation, or a keyboard click.
  let qqOutsidePress;
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    const qq = qqMenu();
    qqOutsidePress = qq?.open && !hitQQ(qq, event) ? { menu: qq, id: event.pointerId } : undefined;
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', event => {
    if (qqOutsidePress && event.pointerId === qqOutsidePress.id && hitQQ(qqOutsidePress.menu, event)) {
      qqOutsidePress = undefined;
    }
  }, { capture: true, passive: true });
  document.addEventListener('pointercancel', event => {
    if (event.pointerId === qqOutsidePress?.id) qqOutsidePress = undefined;
  }, { capture: true, passive: true });
  document.addEventListener('click', event => {
    const qq = qqMenu();
    const startedOutside = qqOutsidePress?.menu === qq && (event.pointerId == null || event.pointerId === qqOutsidePress?.id);
    qqOutsidePress = undefined;
    if (qq?.open && event.button === 0 && (event.detail === 0 || startedOutside) && !hitQQ(qq, event)) {
      qq.open = false;
    }
  }, true);
  document.addEventListener('keydown', event => {
    const qq = qqMenu();
    if (event.defaultPrevented || event.isComposing || event.key !== 'Escape' || !qq?.open || menu?.open) return;
    event.preventDefault();
    const focusInside = qq.contains(document.activeElement);
    qq.open = false;
    if (focusInside) qq.querySelector('summary')?.focus({ preventScroll: true });
  });
})();
