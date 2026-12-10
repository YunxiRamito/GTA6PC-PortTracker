(() => {
  'use strict';

  const t = (key, fallback, params) => window.SiteI18n?.t(key, fallback, params) ??
    (params ? fallback.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : fallback);

  const CLIENT_KEY = 'port-tracker:feedback-client';
  const SEEN_NOTICE_PREFIX = 'port-tracker:site-notice-seen:';
  const MAX_TEXT = 1000;
  const MAX_READ_IDS = 1000;
  const EXIT_MS = 260;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const replyDate = new Intl.DateTimeFormat(window.SiteI18n?.locale || 'zh-CN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
  });
  const byId = id => document.getElementById(id);
  const PRIMARY_ORIGIN = 'https://vi.ramirinko.top';
  const PUBLIC_PATHS = /^\/(?:index\.html|(?:about|thanks|feedback|can-i-run)\/?)?$/;
  const PRIMARY_STABLE_MS = 60_000;
  const MAX_RECOVERY_SAMPLE_GAP_MS = 15_000;
  const isMirror = document.documentElement.hasAttribute('data-site-mirror');
  let mirrorHealthRequest = false;
  let mirrorUnavailable;
  let primaryHealthySince;
  let primaryLastHealthyAt;
  let returningToPrimary = false;
  let mirrorNotice;

  function syncSiteNoticeHeight() {
    const height = ['mirrorPrimaryNoticeStrip', 'siteNoticeStrip']
      .map(id => byId(id))
      .filter(strip => strip && !strip.hidden)
      .reduce((sum, strip) => sum + strip.offsetHeight, 0);
    if (height) document.documentElement.style.setProperty('--feedback-site-notice-height', `${height}px`);
    else document.documentElement.style.removeProperty('--feedback-site-notice-height');
  }

  function resetPrimaryRecovery() {
    primaryHealthySince = undefined;
    primaryLastHealthyAt = undefined;
  }

  function maybeReturnToPrimary() {
    const sample = performance.now();
    if (primaryLastHealthyAt === undefined || sample - primaryLastHealthyAt > MAX_RECOVERY_SAMPLE_GAP_MS) {
      primaryHealthySince = sample;
    }
    primaryLastHealthyAt = sample;
    if (returningToPrimary || document.hidden || window.top !== window || !PUBLIC_PATHS.test(location.pathname) ||
        sample - primaryHealthySince < PRIMARY_STABLE_MS || new URLSearchParams(location.search).get('vi_failover') !== '1') return;
    if (byId('danmakuForm')?.dataset.mirrorSendInProgress === 'true' ||
        byId('danmakuInput')?.value.trim() || byId('feedbackText')?.value.trim()) return;

    const destination = new URL(PRIMARY_ORIGIN);
    destination.pathname = location.pathname;
    const query = location.search.slice(1).split('&').filter(part =>
      part && !new URLSearchParams(`&${part}`).has('vi_failover'));
    // Locale storage is per origin. Retain the active choice when the URL does not carry one.
    const locale = window.SiteI18n?.locale;
    if (locale && locale !== 'zh-CN' && !new URLSearchParams(location.search).has('lang')) {
      query.push(`lang=${encodeURIComponent(locale)}`);
    }
    destination.search = query.join('&');
    destination.hash = location.hash;
    returningToPrimary = true;
    location.replace(destination.href);
  }

  function setMirrorAvailability(available) {
    const unavailable = !available;
    if (mirrorUnavailable === unavailable) return;
    mirrorUnavailable = unavailable;
    document.documentElement.toggleAttribute('data-primary-unavailable', unavailable);
    window.dispatchEvent(new CustomEvent('mirror-primary-availability', { detail: { available } }));
    if (unavailable) showMirrorNotice();
    else hideMirrorNotice();
  }

  function showMirrorNotice() {
    if (!mirrorNotice) {
      const reference = byId('siteNoticeStrip');
      if (!reference) return;
      mirrorNotice = document.createElement('aside');
      mirrorNotice.id = 'mirrorPrimaryNoticeStrip';
      mirrorNotice.className = 'feedback-site-notice';
      mirrorNotice.setAttribute('aria-label', t('widgets.feedback.mirrorStatus', '主服务器状态'));
      mirrorNotice.setAttribute('aria-live', 'assertive');
      mirrorNotice.setAttribute('aria-atomic', 'true');
      const inner = document.createElement('div');
      inner.className = 'feedback-site-notice-inner';
      const text = document.createElement('p');
      text.textContent = t('widgets.feedback.mirrorUnavailable', '网站主服务器出现连线问题，账号功能暂不可用');
      inner.append(text);
      mirrorNotice.append(inner);
      reference.before(mirrorNotice);
      new ResizeObserver(syncSiteNoticeHeight).observe(mirrorNotice);
      new MutationObserver(syncSiteNoticeHeight).observe(reference, { attributes: true, attributeFilter: ['hidden'] });
      syncSiteNoticeHeight();
    }
    mirrorNotice.hidden = false;
    syncSiteNoticeHeight();
  }

  function hideMirrorNotice() {
    if (!mirrorNotice) return;
    mirrorNotice.hidden = true;
    syncSiteNoticeHeight();
  }

  async function checkMirrorHealth() {
    if (!isMirror || mirrorHealthRequest || returningToPrimary) return;
    mirrorHealthRequest = true;
    try {
      const response = await fetch('/GTA6PC-PortTracker/api/mirror-health', {
        method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout?.(6500),
      });
      if (response.status !== 200) throw new Error('mirror health unavailable');
      const payload = await response.json();
      if (typeof payload?.primaryAvailable !== 'boolean') throw new Error('invalid mirror health');
      setMirrorAvailability(payload.primaryAvailable);
      if (payload.primaryAvailable && payload.primaryOverloaded !== true) maybeReturnToPrimary();
      else resetPrimaryRecovery();
    } catch {
      resetPrimaryRecovery();
      setMirrorAvailability(false);
    } finally {
      mirrorHealthRequest = false;
    }
  }

  if (isMirror) {
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      returningToPrimary = false;
      resetPrimaryRecovery();
      void checkMirrorHealth();
    });
    void checkMirrorHealth();
    window.setInterval(checkMirrorHealth, 5000);
  }

  function getClientSecret() {
    try {
      const storage = window.localStorage;
      const existing = storage.getItem(CLIENT_KEY);
      if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;

      // getRandomValues is also available on the HTTP mirror.
      const random = window.crypto.getRandomValues(new Uint8Array(32));
      const secret = Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('');
      storage.setItem(CLIENT_KEY, secret);
      return secret;
    } catch {
      return null;
    }
  }

  function request(path, { client, body, keepalive = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (client) headers['X-Feedback-Client'] = client;
    if (body) headers['Content-Type'] = 'application/json';
    return fetch(path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers,
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout?.(6500),
      keepalive,
    });
  }

  async function readJson(path, client) {
    const response = await request(path, { client });
    if (!response.ok) return null;
    return response.json();
  }

  function createStripLink(link) {
    if (typeof link?.label !== 'string' || !link.label.trim() || typeof link.url !== 'string') return null;
    const url = link.url.trim();
    const relative = /^(?:\/(?!\/)|#)/.test(url);
    const https = /^https:\/\/[^/?#]/i.test(url);
    if ((!relative && !https) || /[\s\x00-\x1f\x7f\\]/.test(url)) return null;

    const publicHome = document.querySelector('.site-topbar .site-brand[data-site-path]')?.href;
    const base = publicHome || window.location.href;
    let destination;
    try { destination = new URL(url, base); } catch { return null; }
    if (relative ? destination.origin !== new URL(base).origin
      : destination.protocol !== 'https:' || destination.username || destination.password) return null;

    const anchor = document.createElement('a');
    anchor.className = 'feedback-site-notice-link';
    anchor.href = window.SiteI18n?.url(destination.href) ?? destination.href;
    if (!relative) {
      // Some video hosts reject navigations carrying a third-party referrer.
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.referrerPolicy = 'no-referrer';
    }
    const label = document.createElement('span');
    label.textContent = link.label;
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(svgNamespace, 'svg');
    icon.setAttribute('class', 'ui-icon');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svgNamespace, 'use');
    use.setAttribute('href', '/GTA6PC-PortTracker/assets/ui/fluent.svg#arrow-up-right');
    icon.append(use);
    anchor.append(label, icon);
    return anchor;
  }

  function showStrip(message, headerLink) {
    const strip = byId('siteNoticeStrip');
    const text = byId('siteNoticeText');
    const close = byId('siteNoticeClose');
    if (!strip || !text || !close || typeof message !== 'string' || !message.trim()) return;

    text.textContent = message;
    text.setAttribute('data-lenis-prevent', '');
    const link = createStripLink(headerLink);
    if (link) {
      close.before(link);
      strip.classList.add('has-link');
    }
    strip.classList.remove('is-leaving');
    strip.inert = false;
    strip.hidden = false;
    const observer = new ResizeObserver(syncSiteNoticeHeight);
    observer.observe(strip);
    syncSiteNoticeHeight();

    close.addEventListener('click', () => {
      strip.inert = true;
      strip.classList.add('is-leaving');
      document.querySelector('.site-brand')?.focus({ preventScroll: true });
      observer.disconnect();
      const hide = () => { strip.hidden = true; syncSiteNoticeHeight(); };
      if (reducedMotion.matches) hide();
      else window.setTimeout(hide, EXIT_MS);
    }, { once: true });
  }

  function showDialog(heading, content, dismissLabel) {
    const dialog = document.createElement('dialog');
    dialog.className = 'feedback-notice-dialog';
    dialog.setAttribute('aria-labelledby', 'feedbackNoticeTitle');
    dialog.setAttribute('data-lenis-prevent', '');

    const frame = document.createElement('div');
    frame.className = 'feedback-notice-frame';
    const title = document.createElement('h2');
    title.className = 'feedback-notice-title';
    title.id = 'feedbackNoticeTitle';
    title.tabIndex = -1;
    title.setAttribute('autofocus', '');
    title.textContent = heading;
    const body = document.createElement('div');
    body.className = 'feedback-notice-body';
    body.append(content);
    const close = document.createElement('button');
    close.className = 'feedback-notice-dismiss';
    close.type = 'button';
    close.textContent = dismissLabel;
    frame.append(title, body, close);
    dialog.append(frame);

    function dismiss() {
      if (dialog.classList.contains('is-leaving')) return;
      dialog.classList.add('is-leaving');
      if (reducedMotion.matches) dialog.close();
      else window.setTimeout(() => dialog.close(), EXIT_MS);
    }

    close.addEventListener('click', dismiss);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      dismiss();
    });
    const closed = new Promise(resolve => {
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve();
      }, { once: true });
    });
    document.body.append(dialog);
    dialog.showModal();
    if (body.scrollHeight > body.clientHeight) body.tabIndex = 0;
    return closed;
  }

  function replyList(replies) {
    const list = document.createElement('ol');
    list.className = 'feedback-notice-replies';
    for (const [index, reply] of replies.entries()) {
      const item = document.createElement('li');
      item.className = 'feedback-notice-reply';
      item.style.setProperty('--reply-delay', `${Math.min(index, 5) * 40}ms`);
      const content = document.createElement('p');
      content.textContent = reply.text;
      item.append(content);
      const timestamp = typeof reply.repliedAt === 'string' ? Date.parse(reply.repliedAt) : NaN;
      if (Number.isFinite(timestamp)) {
        const time = document.createElement('time');
        time.dateTime = reply.repliedAt;
        time.textContent = replyDate.format(timestamp);
        item.append(time);
      }
      list.append(item);
    }
    return list;
  }

  async function markRepliesRead(client, replies) {
    const ids = [...new Set(replies.map(reply => reply.id))];
    for (let start = 0; start < ids.length; start += MAX_READ_IDS) {
      const response = await request('/GTA6PC-PortTracker/api/feedback/replies/read', {
        client,
        body: { ids: ids.slice(start, start + MAX_READ_IDS) },
        keepalive: true,
      });
      if (!response.ok) break;
    }
  }

  function showPopup(popup) {
    if (!popup || !(typeof popup.id === 'string' || typeof popup.id === 'number') ||
        !String(popup.id).trim() || typeof popup.text !== 'string' || !popup.text.trim()) return;
    const key = SEEN_NOTICE_PREFIX + popup.id;
    try {
      if (window.localStorage.getItem(key) === '1') return;
    } catch { /* Still show a notice when storage is blocked. */ }
    const content = document.createElement('p');
    content.className = 'feedback-notice-copy';
    content.textContent = popup.text;
    const title = typeof popup.title === 'string' && popup.title.trim() ? popup.title : t('widgets.feedback.noticeTitle', '网站通知');
    showDialog(title, content, t('widgets.feedback.dismiss', '知道了'));
    try { window.localStorage.setItem(key, '1'); } catch { /* Dedupe is unavailable without storage. */ }
  }

  async function loadNotifications() {
    const notices = readJson('/GTA6PC-PortTracker/api/site-notices').then(payload => {
      showStrip(payload?.header, payload?.headerLink);
      return payload;
    }).catch(() => null);
    // Reply mailboxes belong to the public flow. Shared headers only need public notices.
    if (!document.querySelector('.site-topbar-home') && !byId('feedbackForm')) return;
    const client = getClientSecret();
    if (client) {
      const payload = await readJson('/GTA6PC-PortTracker/api/feedback/replies', client).catch(() => null);
      const replies = Array.isArray(payload?.replies) ? payload.replies.filter(reply => reply &&
        (typeof reply.id === 'string' && reply.id.trim() || typeof reply.id === 'number') &&
        typeof reply.text === 'string' && reply.text.trim()) : [];
      if (replies.length) {
        const heading = replies.length === 1 ? t('widgets.feedback.replyOne', '收到一条反馈回复') : t('widgets.feedback.replyMany', '收到 {count} 条反馈回复', { count: replies.length });
        await showDialog(heading, replyList(replies), t('widgets.feedback.dismiss', '知道了'));
        void markRepliesRead(client, replies).catch(() => {});
      }
    }
    showPopup((await notices)?.popup);
  }

  function initForm({ signal } = {}) {
    const form = byId('feedbackForm');
    if (!form) return;
    const field = byId('feedbackText');
    const count = byId('feedbackCount');
    const status = byId('feedbackStatus');
    const submit = byId('feedbackSubmit');
    const setStatus = (message, tone = '') => {
      status.textContent = message;
      status.dataset.tone = tone;
    };
    const syncCount = () => {
      const length = Array.from(field.value).length;
      count.textContent = `${length} / ${MAX_TEXT}`;
      count.toggleAttribute('data-over-limit', length > MAX_TEXT);
    };

    field.addEventListener('input', syncCount, { signal });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const draft = field.value;
      const text = draft.trim();
      if (!text || Array.from(text).length > MAX_TEXT) {
        setStatus(text ? t('widgets.feedback.limit', '反馈最多 {max} 个字符。', { max: MAX_TEXT }) : t('widgets.feedback.empty', '请先填写反馈。'), 'error');
        field.focus();
        return;
      }
      const client = getClientSecret();
      if (!client) {
        setStatus(t('widgets.feedback.storage', '无法保存反馈标识。请允许此站点使用本地存储后重试。'), 'error');
        return;
      }

      submit.disabled = true;
      setStatus(t('widgets.feedback.sending', '正在发送…'));
      try {
        const response = await request('/GTA6PC-PortTracker/api/feedback', { client, body: { text } });
        if (signal?.aborted) return;
        if (response.ok) {
          if (field.value === draft) field.value = '';
          syncCount();
          setStatus(t('widgets.feedback.sent', '已收到反馈，谢谢！'), 'success');
        } else if (response.status === 429) {
          setStatus(t('widgets.feedback.rateLimited', '提交太频繁了，请稍后再试。'), 'error');
        } else if (response.status === 400 || response.status === 413) {
          setStatus(t('widgets.feedback.invalid', '请检查反馈内容后再试。'), 'error');
        } else {
          setStatus(t('widgets.feedback.unavailable', '暂时无法发送，请稍后再试。'), 'error');
        }
      } catch {
        if (!signal?.aborted) setStatus(t('widgets.feedback.network', '暂时无法发送，请检查网络后重试。'), 'error');
      } finally {
        submit.disabled = false;
      }
    }, { signal });
    syncCount();
    submit.disabled = false;
  }

  if (window.PortPage) window.PortPage.register(['feedback'], initForm);
  else initForm();
  void loadNotifications().catch(() => {});
})();
