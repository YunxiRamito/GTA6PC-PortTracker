(() => {
  'use strict';

  const t = (key, fallback, values) => window.SiteI18n?.t(key, fallback, values) ??
    (values ? fallback.replace(/\{(\w+)\}/g, (part, name) => values[name] ?? part) : fallback);
  window.SiteI18n?.register?.({
    'widgets.danmaku.quote.action': ['Quote reply', '引用して返信'],
    'widgets.danmaku.quote.followupAction': ['Ask a follow-up', '続けて質問'],
    'widgets.danmaku.quote.followupTarget': ['Ask Ohjingjing', '哦鯨鯨に質問'],
    'widgets.danmaku.quote.relation': ['Quoted reply', '引用返信'],
    'widgets.danmaku.quote.relationUnavailable': ['Quoted reply (original unavailable)', '引用返信（元の弾幕は利用不可）'],
    'widgets.danmaku.quote.anonymous': ['Anonymous', '匿名'],
    'widgets.danmaku.quote.replyingTo': ['Replying to {name}', '{name}への返信'],
    'widgets.danmaku.quote.cancel': ['Cancel quote', '引用を取り消す'],
    'widgets.danmaku.quote.unavailable': ['Original unavailable', '元の弾幕は利用不可'],
    'widgets.danmaku.quote.sendBlocked': ['The original message is unavailable. Cancel the quote to send without it.', '元の弾幕は利用できません。引用せずに送信するには、引用を取り消してください。'],
  });

  const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
  const RETENTION_MS = 30 * 86_400_000; // History retention ceiling, not proof of server availability.
  const MAX_TIMEOUT_MS = 2 ** 31 - 1;
  const MAX_UNAVAILABLE_IDS = 500;
  const EXIT_MS = 160;
  const NO_QUOTE = Object.freeze({ ok: true });
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const sourceCache = new Map();
  const relationNodes = new Map();
  const MAX_SOURCE_CACHE = 640;

  function normalizeReplyToId(value, messageId) {
    return typeof value === 'string' && value.length === 36 && UUID.test(value) && value !== messageId
      ? value : undefined;
  }

  function shortText(value, limit) {
    if (typeof value !== 'string') return '';
    const points = Array.from(value.slice(0, 256).replace(/[\p{Bidi_Control}\p{Cs}]/gu, '')
      .replace(/[\s\p{Cc}]+/gu, ' ').trim());
    return points.length > limit ? points.slice(0, limit).join('') + '…' : points.join('');
  }

  const isBotAnswer = item => item?.ai === true && Boolean(item.replyToId);
  const actionLabel = item => isBotAnswer(item)
    ? t('widgets.danmaku.quote.followupAction', '继续追问')
    : t('widgets.danmaku.quote.action', '引用回复');
  const sendBlocked = () => t('widgets.danmaku.quote.sendBlocked', '原弹幕已不可用。取消引用后可继续发送。');
  const unavailableLabel = () => t('widgets.danmaku.quote.relationUnavailable', '引用回复（原弹幕不可用）');

  function setPresent(node, attribute, present) {
    if (present) node.setAttribute(attribute, '');
    else node.removeAttribute(attribute);
  }

  function sourceSnapshot(item) {
    if (!item || item.localOnly || item.scheduled || item.moderation || item.kind === 'moderation' || typeof item.text !== 'string') return;
    const id = normalizeReplyToId(item.id);
    const createdAt = typeof item.createdAt === 'string' ? item.createdAt : '';
    if (!id || !createdAt || !Number.isFinite(Date.parse(createdAt))) return;
    const name = shortText(item.nickname, 32) || (item.anonymous
      ? t('widgets.danmaku.quote.anonymous', '匿名')
      : t('widgets.danmaku.guest', '游客'));
    const text = shortText(item.text, 256);
    if (!name || !text) return;
    return Object.freeze({ id, createdAt, name, text, label: `${name}：${text}` });
  }

  function getSource(id) {
    const source = sourceCache.get(id);
    if (!source) return;
    if (Date.parse(source.createdAt) + RETENTION_MS <= Date.now()) {
      sourceCache.delete(id);
      return;
    }
    return source;
  }

  function updateRelations(id) {
    const nodes = relationNodes.get(id);
    if (!nodes) return;
    for (const node of [...nodes]) {
      if (node.isConnected === false) {
        nodes.delete(node);
        continue;
      }
      paintRelation(node, id);
    }
    if (!nodes.size) relationNodes.delete(id);
  }

  function remember(item) {
    const source = sourceSnapshot(item);
    if (!source) return;
    sourceCache.delete(source.id);
    sourceCache.set(source.id, source);
    while (sourceCache.size > MAX_SOURCE_CACHE) sourceCache.delete(sourceCache.keys().next().value);
    updateRelations(source.id);
  }

  function forgetSources(ids) {
    if (!Array.isArray(ids)) return;
    for (const value of ids) {
      const id = normalizeReplyToId(value);
      if (!id) continue;
      sourceCache.delete(id);
      updateRelations(id);
    }
  }

  function createButton(className, label, iconName) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('ui-icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `/assets/ui/fluent.svg#${iconName}`);
    svg.append(use);
    button.append(svg);
    return button;
  }

  function create({ composer, form, input, isWithdrawn = () => false }) {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const unavailableIds = new Set();
    const preview = document.createElement('div');
    preview.className = 'danmaku-quote-preview';
    preview.dataset.open = 'false';
    preview.hidden = preview.inert = true;

    const summary = document.createElement('div');
    summary.className = 'danmaku-quote-summary';
    summary.id = `${form.id}-quote-summary`;
    const title = document.createElement('span');
    title.className = 'danmaku-quote-title';
    const snippet = document.createElement('bdi');
    snippet.className = 'danmaku-quote-snippet';
    summary.append(title, snippet);
    const dismiss = createButton('danmaku-quote-dismiss', t('widgets.danmaku.quote.cancel', '取消引用'), 'dismiss');
    dismiss.addEventListener('click', cancel);
    preview.append(summary, dismiss);
    composer.insertBefore(preview, form);

    const announcement = document.createElement('p');
    announcement.className = 'sr-only';
    announcement.setAttribute('role', 'status');
    announcement.setAttribute('aria-atomic', 'true');
    composer.append(announcement);

    let selection;
    let expiryTimer;
    let exitTimer;
    let exitingId;

    function describeQuote(enabled) {
      const ids = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== summary.id);
      if (enabled) ids.push(summary.id);
      if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
      else input.removeAttribute('aria-describedby');
    }

    function unavailable(id) {
      return unavailableIds.has(id) || isWithdrawn(id);
    }

    function quoteTarget(item) {
      const id = normalizeReplyToId(item?.id);
      if (!id || item.moderation || item.kind === 'moderation' || item.localOnly || unavailable(id)) return;
      if (typeof item.createdAt !== 'string') return;
      const expiresAt = Date.parse(item.createdAt) + RETENTION_MS;
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
      const excerpt = shortText(item.text, 42);
      if (excerpt) return { id, expiresAt, excerpt };
    }

    function markUnavailable() {
      if (!selection || selection.invalid) return;
      selection.invalid = true;
      clearTimeout(expiryTimer);
      title.textContent = t('widgets.danmaku.quote.unavailable', '原弹幕已不可用');
      snippet.textContent = '';
      snippet.hidden = true;
      preview.dataset.unavailable = '';
      announcement.textContent = sendBlocked();
    }

    function checkExpiry() {
      if (!selection || selection.invalid) return;
      const remaining = selection.expiresAt - Date.now();
      if (remaining <= 0 || unavailable(selection.snapshot.replyToId)) markUnavailable();
      else expiryTimer = setTimeout(checkExpiry, Math.min(remaining, MAX_TIMEOUT_MS));
    }

    function select(item) {
      const target = quoteTarget(item);
      if (!target) return false;
      clearTimeout(expiryTimer);
      clearTimeout(exitTimer);
      exitingId = undefined;
      selection = { expiresAt: target.expiresAt, snapshot: Object.freeze({ ok: true, replyToId: target.id }) };
      const name = item.anonymous ? '' : shortText(item.nickname, 12);
      title.textContent = isBotAnswer(item) ? t('widgets.danmaku.quote.followupTarget', '追问哦鲸鲸')
        : name ? t('widgets.danmaku.quote.replyingTo', '回复 {name}', { name: `\u2068${name}\u2069` }) : actionLabel();
      snippet.textContent = target.excerpt;
      snippet.hidden = false;
      announcement.textContent = title.textContent;
      delete preview.dataset.unavailable;
      if (preview.hidden) {
        preview.hidden = false;
        preview.getBoundingClientRect();
      }
      preview.inert = false;
      preview.dataset.open = 'true';
      describeQuote(true);
      checkExpiry();
      return true;
    }

    function cancel() {
      if (!selection) return;
      exitingId = selection.snapshot.replyToId;
      selection = undefined;
      clearTimeout(expiryTimer);
      describeQuote(false);
      announcement.textContent = '';
      if (!composer.inert && !composer.hidden && preview.contains(document.activeElement)) {
        const focus = input.disabled ? composer.parentElement?.querySelector('.danmaku-toggle') : input;
        focus?.focus({ preventScroll: true });
      }
      preview.inert = true;
      preview.dataset.open = 'false';
      const hide = () => {
        preview.hidden = true;
        title.textContent = snippet.textContent = '';
        delete preview.dataset.unavailable;
        exitingId = undefined;
      };
      if (reducedMotion.matches || composer.hidden || composer.inert) hide();
      else exitTimer = setTimeout(hide, EXIT_MS);
    }

    function invalidate(ids) {
      if (!Array.isArray(ids)) return;
      forgetSources(ids);
      for (const value of ids) {
        const id = normalizeReplyToId(value);
        if (!id) continue;
        unavailableIds.add(id);
        if (unavailableIds.size > MAX_UNAVAILABLE_IDS) unavailableIds.delete(unavailableIds.values().next().value);
        if (selection?.snapshot.replyToId === id) markUnavailable();
        if (exitingId === id) title.textContent = snippet.textContent = '';
      }
    }

    // Capture before async send setup and compare again before POST. Map only replyToId to the wire field.
    function prepareSend() {
      if (!selection) return NO_QUOTE;
      if (selection.expiresAt <= Date.now() || unavailable(selection.snapshot.replyToId)) markUnavailable();
      return selection.invalid ? { ok: false, message: sendBlocked() } : selection.snapshot;
    }

    function sent(snapshot) {
      if (selection && selection.snapshot === snapshot) cancel();
    }

    return Object.freeze({ canQuote: item => Boolean(quoteTarget(item)), select, cancel, prepareSend, sent, invalidate });
  }

  function relationResizeObserver(relation, measure) {
    const ResizeObserverCtor = window.ResizeObserver;
    if (!ResizeObserverCtor) {
      if (typeof window.setTimeout === 'function') window.setTimeout(measure, 0);
      else measure();
      return;
    }
    relation.__quoteResizeObserver?.disconnect();
    const observer = new ResizeObserverCtor(measure);
    observer.observe(relation);
    const text = relation.querySelector(':scope > .danmaku-quote-relation-text');
    if (text) observer.observe(text);
    relation.__quoteResizeObserver = observer;
    if (typeof window.setTimeout === 'function') window.setTimeout(measure, 0);
    else measure();
  }

  function paintRelation(relation, id) {
    const source = getSource(id);
    const text = relation.querySelector(':scope > .danmaku-quote-relation-text');
    const ellipsis = relation.querySelector(':scope > .danmaku-quote-relation-ellipsis');
    if (!text || !ellipsis) return;
    const label = source?.label || unavailableLabel();
    text.textContent = label;
    relation.setAttribute('aria-label', label);
    relation.title = label;
    relation.setAttribute('title', label);
    setPresent(relation, 'data-source-visible', Boolean(source));
    const measure = () => {
      const overflow = Boolean(source && text.scrollWidth > text.clientWidth + 1);
      setPresent(relation, 'data-overflow', overflow);
      ellipsis.hidden = !overflow;
    };
    relationResizeObserver(relation, measure);
  }

  function renderRelation(node, item, before = null) {
    const previous = node.querySelector(':scope > .danmaku-quote-relation');
    const id = normalizeReplyToId(item?.id) && !item.localOnly && !item.moderation && item.kind !== 'moderation' &&
      normalizeReplyToId(item.replyToId, item.id);
    if (!id) {
      previous?.remove();
      return null;
    }
    const oldId = previous?.dataset.replyToId;
    if (oldId && oldId !== id) relationNodes.get(oldId)?.delete(previous);
    const relation = previous || document.createElement('span');
    relation.className = 'danmaku-quote-relation';
    relation.dataset.replyToId = id;
    if (!previous) {
      const text = document.createElement('span');
      text.className = 'danmaku-quote-relation-text';
      const ellipsis = document.createElement('span');
      ellipsis.className = 'danmaku-quote-relation-ellipsis';
      ellipsis.textContent = '…';
      ellipsis.setAttribute('aria-hidden', 'true');
      ellipsis.hidden = true;
      relation.append(text, ellipsis);
      node.insertBefore(relation, before);
    }
    const nodes = relationNodes.get(id) ?? new Set();
    nodes.add(relation);
    relationNodes.set(id, nodes);
    paintRelation(relation, id);
    return relation;
  }

  window.PortTrackerDanmakuQuote = Object.freeze({ actionLabel, normalizeReplyToId, create, renderRelation, remember, forgetSources });
})();
