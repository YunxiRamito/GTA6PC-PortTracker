(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.DanmakuMentions = factory(root);
})(typeof window === 'undefined' ? globalThis : window, root => {
  'use strict';

  const MAX_MENTIONS = 5;
  const MAX_CANDIDATES = 8;
  const MAX_QUERY_LENGTH = 48;
  const BOT_NAME = '哦鲸鲸';
  const BOT_UNAVAILABLE_REASON_WORDS = Object.freeze({
    chat_closed: 'botChatClosed',
    not_ready: 'botNotReady',
    gateway_unavailable: 'botGatewayUnavailable',
    primary_unavailable: 'botPrimaryUnavailable',
  });
  const SEARCH_DELAY = 140;
  const SEARCH_TIMEOUT = 3500;
  // Keep boundaries in sync with the server's canonical binding.
  const BEFORE_MENTION = /(?:^|[\s([{（【《「『，。！？、；：,;\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])$/u;
  const AFTER_MENTION = /^(?:$|[\s)\]}）】》」』，。！？、；：,;!?:]|\.(?![\p{L}\p{N}]))/u;
  const QUERY = /^[\p{L}\p{M}\p{N}\p{S}_.’'-]*$/u;
  const WORDS = {
    list: ['提及候选', 'Mention suggestions', 'メンション候補'],
    loading: ['正在加载…', 'Loading…', '読み込み中…'],
    noResults: ['没有匹配的在线用户', 'No matching online users', '一致するオンラインユーザーはいません'],
    unavailable: ['暂时无法查找', 'Search unavailable', '検索できません'],
    limit: ['最多提及 {max} 位', 'Up to {max} mentions', 'メンションは最大 {max} 件'],
    bot: ['弹幕纪委', 'Chat moderator', '弾幕モデレーター'],
    botUnavailable: ['暂不可用', 'Unavailable', '応答不可'],
    botChatClosed: ['弹幕已关闭', 'The chat is closed', 'チャットが閉じています'],
    botNotReady: ['哦鲸鲸当前未就绪', 'Ohjingjing is not ready', '哦鲸鲸はまだ準備できていません'],
    botGatewayUnavailable: ['AI 服务暂不可用', 'The AI service is temporarily unavailable', 'AIサービスを一時的に利用できません'],
    botPrimaryUnavailable: ['主站服务暂不可用', 'The primary service is temporarily unavailable', 'メインサービスを一時的に利用できません'],
    count: ['{count} 个提及候选', '{count} mention suggestions', 'メンション候補 {count} 件'],
    keys: ['用方向键浏览候选，按 Enter 选择，按 Esc 关闭。', 'Use the arrow keys to browse, Enter to select, and Escape to close.', '矢印キーで候補を移動し、Enter で選択、Esc で閉じます。'],
    online: ['在线', 'Online', 'オンライン'],
    offline: ['离线', 'Offline', 'オフライン'],
  };
  let sequence = 0;
  const mounts = new WeakMap();

  function activeQuery(value, caret, selections) {
    if (!Number.isInteger(caret) || caret < 1 || caret > value.length) return null;
    const before = value.slice(0, caret);
    const start = Math.max(before.lastIndexOf('@'), before.lastIndexOf('＠'));
    if (start < 0 || !BEFORE_MENTION.test(before.slice(0, start)) ||
        selections.some(selection => start >= selection.start && start < selection.end)) return null;
    const query = before.slice(start + 1);
    if (query.length > MAX_QUERY_LENGTH || !QUERY.test(query)) return null;
    let end = caret;
    while (end < value.length && !AFTER_MENTION.test(value.slice(end))) {
      const char = String.fromCodePoint(value.codePointAt(end));
      if (!QUERY.test(char)) break;
      end += char.length;
    }
    return { start, end, query };
  }

  function changedRange(previous, current, edit) {
    if (edit) {
      let { start, end, type } = edit;
      const delta = current.length - previous.length;
      if (start === end && delta < 0 && type.startsWith('delete')) {
        if (type.endsWith('Backward')) start = Math.max(0, start + delta);
        if (type.endsWith('Forward')) end = Math.min(previous.length, end - delta);
      }
      const newEnd = end + delta;
      // Selection positions disambiguate edits next to identical typed text.
      if (newEnd >= start && current.startsWith(previous.slice(0, start)) && current.slice(newEnd) === previous.slice(end)) {
        if (start !== end || start !== newEnd) return { start, oldEnd: end, newEnd };
      }
    }
    if (previous === current) return null;
    let start = 0, oldEnd = previous.length, newEnd = current.length;
    while (start < oldEnd && previous[start] === current[start]) start++;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === current[newEnd - 1]) { oldEnd--; newEnd--; }
    return { start, oldEnd, newEnd };
  }

  function reconcileSelections(previous, current, selections, edit) {
    const range = selections.length && changedRange(previous, current, edit);
    if (!range) return selections;
    const { start, oldEnd, newEnd } = range;
    const shift = newEnd - oldEnd;
    return selections.flatMap(selection => {
      if (selection.end <= start) return [selection];
      if (selection.start < oldEnd) return [];
      return [{ ...selection, start: selection.start + shift, end: selection.end + shift }];
    }).filter(selection => current.slice(selection.start, selection.end) === selection.token &&
      BEFORE_MENTION.test(current.slice(0, selection.start)) && AFTER_MENTION.test(current.slice(selection.end)));
  }

  function candidatesOf(payload) {
    const entries = Array.isArray(payload) ? payload : payload?.entries;
    if (!Array.isArray(entries)) return [];
    const byUid = new Map();
    for (const value of entries) {
      const { type, uid, nickname, unavailableReason } = value ?? {};
      if (!Number.isSafeInteger(uid) || uid < 0 || uid >= Number.MAX_SAFE_INTEGER ||
          (uid === 0 ? type !== 'bot' || nickname !== BOT_NAME : type !== 'account') ||
          typeof nickname !== 'string' || !nickname || nickname.length > 32 ||
          /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(nickname) || byUid.has(uid)) continue;
      const avatar = typeof value.avatar === 'string' && /^[a-f0-9]{32}$/i.test(value.avatar) ? value.avatar.toLowerCase() : '';
      const online = value.online !== false && value.status !== 'offline';
      const safeUnavailableReason = type === 'bot' && !online &&
        Object.hasOwn(BOT_UNAVAILABLE_REASON_WORDS, unavailableReason) ? unavailableReason : undefined;
      byUid.set(uid, { type, uid, nickname, avatar, online,
        ...(safeUnavailableReason && { unavailableReason: safeUnavailableReason }), order: byUid.size });
    }
    return [...byUid.values()]
      .sort((a, b) => Number(b.online) - Number(a.online) || a.order - b.order)
      .slice(0, MAX_CANDIDATES);
  }

  function mount({ input, container = input?.closest('.danmaku-widget') ?? input?.parentElement, isEnabled = () => true, search } = {}) {
    if (!input?.ownerDocument || typeof input.setRangeText !== 'function' || !container?.contains(input)) {
      throw new TypeError('DanmakuMentions requires a text input and its containing element');
    }
    if (mounts.has(input)) return mounts.get(input);
    const doc = input.ownerDocument;
    const view = doc.defaultView ?? root;
    const i18n = view.SiteI18n;
    const namespace = 'widgets.danmaku.mentions.';
    i18n?.register?.(Object.fromEntries(Object.entries(WORDS).map(([key, [, en, ja]]) => [`${namespace}${key}`, [en, ja]])));
    function t(key, params) {
      const [original, en, ja] = WORDS[key];
      if (i18n?.t) return i18n.t(namespace + key, original, params);
      const lang = doc.documentElement.lang;
      const text = lang === 'en' ? en : lang === 'ja' ? ja : original;
      return params ? text.replace(/\{(\w+)\}/g, (token, name) => params[name] ?? token) : text;
    }

    const request = search ?? (async (query, { signal }) => {
      const response = await view.fetch(`/api/danmaku/mentions?${new URLSearchParams({ q: query })}`, {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
      });
      if (!response.ok) throw new Error('Cannot load danmaku mentions');
      return response.json();
    });

    const id = `danmaku-mentions-${++sequence}`;
    const panel = doc.createElement('div');
    panel.className = 'danmaku-mentions';
    panel.dataset.open = 'false';
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('data-lenis-prevent', '');
    const list = doc.createElement('ul');
    list.id = id;
    list.className = 'danmaku-mentions-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('list'));
    const state = doc.createElement('p');
    state.className = 'danmaku-mentions-state';
    state.setAttribute('aria-hidden', 'true');
    const status = doc.createElement('span');
    status.className = 'danmaku-mentions-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    const hint = doc.createElement('span');
    hint.className = 'danmaku-mentions-status';
    hint.id = `${id}-keys`;
    hint.textContent = t('keys');
    panel.append(list, state);
    container.classList.add('danmaku-mentions-anchor');
    container.append(panel, status, hint);

    const attr = ['role', 'aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant', 'aria-describedby'];
    const originalAttributes = attr.map(name => [name, input.getAttribute(name)]);
    const description = input.getAttribute('aria-describedby');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', id);
    input.setAttribute('aria-expanded', 'false');

    const guardApi = view.DanmakuMentionInputGuards;
    // The helper observes the real composer so paste provenance also follows edits
    // made by the browser, including mobile beforeinput-only deletion.
    const inputGuards = guardApi?.create(input);
    const listeners = new AbortController();
    const on = (target, type, fn, options) => target.addEventListener(type, fn, { ...options, signal: listeners.signal });
    let previous = input.value;
    let selections = [];
    let edit;
    let options = [];
    let active = -1;
    let pendingEnter = null;
    let composing = false;
    let requestState = null;
    let loading = false;
    let current = null;
    let suppressed = null;
    let selectionFrame = 0;
    let destroyed = false;
    let writingSelection = false;

    function available() {
      return !destroyed && !input.disabled && !input.readOnly && !input.closest('[inert], [hidden]') &&
        !doc.hidden && view.navigator?.onLine !== false && Boolean(isEnabled());
    }

    function reconcile() {
      selections = reconcileSelections(previous, input.value, selections, edit);
      previous = input.value;
      edit = undefined;
    }

    function context() {
      if (!available() || composing || doc.activeElement !== input || input.selectionStart !== input.selectionEnd) return null;
      const next = activeQuery(input.value, input.selectionStart, selections);
      return next && !inputGuards?.isPastedAt(next.start) ? next : null;
    }

    function same(a, b) {
      return Boolean(a && b && a.start === b.start && a.end === b.end && a.query === b.query);
    }

    function cancelRequest() {
      pendingEnter = null;
      loading = false;
      if (!requestState) return;
      clearTimeout(requestState.timer);
      clearTimeout(requestState.timeout);
      requestState.controller.abort();
      requestState = null;
    }

    function dismiss() {
      cancelRequest();
      current = null;
      active = -1;
      options = [];
      panel.dataset.open = 'false';
      panel.setAttribute('aria-hidden', 'true');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      if (description === null) input.removeAttribute('aria-describedby');
      else input.setAttribute('aria-describedby', description);
      list.removeAttribute('aria-busy');
      status.textContent = '';
    }

    function close() {
      suppressed = current;
      dismiss();
    }

    function backspaceCancelsQuery() {
      return guardApi?.isBackspaceAfterEmptyQuery({ key: 'Backspace', input, activeQuery: current }) && same(current, context());
    }

    function setActive(index) {
      if (loading || index !== -1 && !options[index]?.online) index = -1;
      active = index;
      const optionNodes = [...list.querySelectorAll('[role="option"]')];
      for (let i = 0; i < optionNodes.length; i++) {
        optionNodes[i].setAttribute('aria-selected', String(i === active));
      }
      const option = optionNodes[active];
      if (option) {
        input.setAttribute('aria-activedescendant', option.id);
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
        }
      } else input.removeAttribute('aria-activedescendant');
    }

    function makeGroup(online, showLoading = false) {
      const heading = doc.createElement('li');
      heading.className = 'danmaku-mentions-group';
      heading.dataset.online = String(online);
      heading.setAttribute('role', 'presentation');
      const label = doc.createElement('span');
      label.className = 'danmaku-mentions-group-label';
      label.textContent = t(online ? 'online' : 'offline');
      heading.append(label);
      if (online) {
        const indicator = doc.createElement('span');
        indicator.className = 'danmaku-mentions-loading';
        indicator.dataset.visible = String(showLoading);
        indicator.setAttribute('aria-hidden', String(!showLoading));
        indicator.textContent = t('loading');
        heading.append(indicator);
      }
      return heading;
    }

    function setLoadingIndicator(show) {
      let heading = Array.from(list.children).find(node =>
        node.className === 'danmaku-mentions-group' && node.dataset.online === 'true');
      if (!heading) {
        heading = makeGroup(true, show);
        const firstOffline = Array.from(list.children).find(node =>
          node.className === 'danmaku-mentions-group' && node.dataset.online === 'false');
        if (firstOffline) list.insertBefore(heading, firstOffline);
        else list.append(heading);
      }
      const indicator = Array.from(heading.children).find(node => node.className === 'danmaku-mentions-loading');
      if (indicator) {
        indicator.dataset.visible = String(show);
        indicator.setAttribute('aria-hidden', String(!show));
      }
    }

    function exposePanel() {
      panel.dataset.open = 'true';
      panel.removeAttribute('aria-hidden');
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-describedby', [description, hint.id].filter(Boolean).join(' '));
    }

    function showLoading() {
      loading = true;
      list.setAttribute('aria-busy', 'true');
      const optionNodes = [...list.querySelectorAll('[role="option"]')];
      if (options.length && optionNodes.length) {
        for (const row of optionNodes) {
          row.dataset.stale = 'true';
          row.setAttribute('aria-disabled', 'true');
          row.setAttribute('aria-selected', 'false');
        }
        setLoadingIndicator(true);
      } else {
        options = [];
        list.replaceChildren(makeGroup(true, true));
      }
      setActive(-1);
      state.hidden = true;
      state.textContent = '';
      exposePanel();
      status.textContent = '';
    }

    function render(rows, message) {
      loading = false;
      options = rows;
      const nodes = [];
      let lastOnline;
      rows.forEach((candidate, index) => {
        if (candidate.online !== lastOnline) {
          nodes.push(makeGroup(candidate.online));
          lastOnline = candidate.online;
        }
        const row = doc.createElement('li');
        row.id = `${id}-uid-${candidate.uid}`;
        row.className = 'danmaku-mentions-option';
        row.dataset.index = String(index);
        row.dataset.uid = String(candidate.uid);
        row.dataset.type = candidate.type;
        row.dataset.online = String(candidate.online);
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        row.setAttribute('aria-disabled', String(!candidate.online));
        const avatar = doc.createElement('span');
        avatar.className = 'danmaku-mentions-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = Array.from(candidate.nickname)[0] || '?';
        const imagePath = candidate.type === 'bot' ? '/GTA6PC-PortTracker/assets/ohjingjing-avatar.webp' :
          candidate.avatar ? `/api/danmaku/avatar/${candidate.avatar}.png` : '';
        if (imagePath) {
          const image = doc.createElement('img');
          image.alt = '';
          image.decoding = 'async';
          image.hidden = true;
          image.addEventListener('load', () => { image.hidden = false; }, { once: true });
          image.addEventListener('error', () => { image.remove(); }, { once: true });
          image.src = imagePath;
          avatar.append(image);
        }
        const name = doc.createElement('bdi');
        name.className = 'danmaku-mentions-name';
        name.textContent = candidate.nickname;
        row.append(avatar, name);
        if (candidate.type === 'bot') {
          const tag = doc.createElement('span');
          tag.className = 'danmaku-mentions-bot';
          const reasonWord = BOT_UNAVAILABLE_REASON_WORDS[candidate.unavailableReason];
          tag.textContent = reasonWord
            ? `${t('bot')} · ${t('botUnavailable')}: ${t(reasonWord)}`
            : t('bot');
          row.append(tag);
        }
        nodes.push(row);
      });
      list.replaceChildren(...nodes);
      list.removeAttribute('aria-busy');
      list.scrollTop = 0;
      setActive(rows.findIndex(candidate => candidate.online));
      state.hidden = !message;
      state.textContent = message;
      exposePanel();
      status.textContent = rows.length ? t('count', { count: rows.length }) : message;
    }

    function refresh() {
      if (destroyed) return;
      reconcile();
      const next = context();
      if (!next || same(suppressed, next)) {
        if (current) dismiss();
        return;
      }
      if (same(current, next)) return;
      suppressed = null;
      cancelRequest();
      current = next;
      if (selections.length >= MAX_MENTIONS) {
        render([], t('limit', { max: MAX_MENTIONS }));
        return;
      }
      showLoading();
      const pending = { controller: new AbortController() };
      requestState = pending;
      const stillCurrent = () => !destroyed && requestState === pending && same(next, context()) && same(next, current);
      pending.timer = setTimeout(async () => {
        if (!stillCurrent()) {
          if (requestState === pending) dismiss();
          return;
        }
        pending.timeout = setTimeout(() => {
          if (stillCurrent()) render([], t('unavailable'));
          else if (requestState === pending) dismiss();
          cancelRequest();
        }, SEARCH_TIMEOUT);
        try {
          const result = await request(next.query, { signal: pending.controller.signal });
          if (stillCurrent()) {
            const rows = candidatesOf(result);
            render(rows, rows.length ? '' : t('noResults'));
            const selectFirst = pendingEnter?.request === pending && same(pendingEnter.context, next);
            if (pendingEnter?.request === pending) pendingEnter = null;
            const firstOnline = rows.findIndex(candidate => candidate.online);
            if (selectFirst && firstOnline !== -1) select(firstOnline);
          } else if (requestState === pending) dismiss();
        } catch {
          if (pendingEnter?.request === pending) pendingEnter = null;
          if (stillCurrent()) render([], t('unavailable'));
          else if (requestState === pending) dismiss();
        } finally {
          clearTimeout(pending.timeout);
          if (requestState === pending) requestState = null;
        }
      }, SEARCH_DELAY);
    }

    function select(index) {
      const candidate = options[index];
      reconcile();
      const next = context();
      if (loading || !candidate?.online || !same(current, next) || selections.length >= MAX_MENTIONS) return false;
      const { start, end } = next;
      const token = `@${candidate.nickname}`;
      // Keep display text player-readable; the companion UID is tracked separately from the draft.
      const rest = input.value.slice(end);
      const replacement = token + (!rest || !AFTER_MENTION.test(rest) ? ' ' : '');
      edit = { start, end, type: 'insertReplacementText' };
      const nextSelection = { uid: candidate.uid, start, end: start + token.length, token };
      writingSelection = true;
      input.dispatchEvent(Object.assign(new view.Event('beforeinput', { cancelable: true }), { inputType: edit.type }));
      input.setRangeText(replacement, start, end, 'end');
      if (/^\s/u.test(rest)) input.setSelectionRange(start + token.length + 1, start + token.length + 1);
      input.dispatchEvent(Object.assign(new view.Event('input', { bubbles: true }), { inputType: edit.type }));
      reconcile();
      selections.push(nextSelection);
      selections.sort((a, b) => a.start - b.start);
      // The owner may normalize or cap the resulting draft from its existing input listener.
      close();
      input.dispatchEvent(new view.Event('input', { bubbles: true }));
      writingSelection = false;
      reconcile();
      return true;
    }

    function scheduleRefresh() {
      view.cancelAnimationFrame(selectionFrame);
      selectionFrame = view.requestAnimationFrame(refresh);
    }

    on(input, 'beforeinput', event => {
      if (event.inputType === 'deleteContentBackward' && event.cancelable && !event.defaultPrevented &&
          !composing && !event.isComposing && backspaceCancelsQuery()) {
        // Touch keyboards may issue beforeinput without a Backspace keydown.
        close();
        event.preventDefault();
        return;
      }
      reconcile();
      edit = { start: input.selectionStart, end: input.selectionEnd, type: event.inputType || '' };
    });
    on(input, 'input', event => {
      if (writingSelection) return;
      reconcile();
      if (!composing && !event.isComposing) {
        suppressed = null;
        refresh();
      }
    });
    on(input, 'compositionstart', () => { composing = true; dismiss(); });
    on(input, 'compositionend', () => { composing = false; suppressed = null; scheduleRefresh(); });
    on(input, 'focus', refresh);
    on(input, 'blur', () => { suppressed = null; dismiss(); });
    on(doc, 'visibilitychange', refresh);
    on(doc, 'pointerdown', event => {
      if (current && event.target !== input && !panel.contains(event.target)) close();
    }, { capture: true });
    on(view, 'offline', dismiss);
    on(view, 'mirror-primary-availability', event => { if (event.detail?.available === false) dismiss(); });
    on(doc, 'selectionchange', () => { if (doc.activeElement === input) scheduleRefresh(); });
    on(input, 'click', refresh);
    on(input, 'keydown', event => {
      if (event.isComposing || composing || event.keyCode === 229 || event.defaultPrevented) return;
      if (event.key === 'Tab') { close(); return; }
      const isOpen = current && same(current, context());
      if (!isOpen) return;
      if (loading && (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        if (event.key === 'Enter' && requestState) pendingEnter = { request: requestState, context: current };
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const selectable = options.flatMap((candidate, index) => candidate.online ? [index] : []);
        if (!selectable.length || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const position = selectable.indexOf(active);
        const nextPosition = position === -1 ? (direction === 1 ? 0 : selectable.length - 1) :
          (position + direction + selectable.length) % selectable.length;
        setActive(selectable[nextPosition]);
      } else if (event.key === 'Enter') {
        if (active >= 0 && select(active)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (!options.length && requestState && same(current, context())) {
          pendingEnter = { request: requestState, context: current };
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      } else if (event.key === 'Escape' || (event.key === 'Backspace' &&
        !event.altKey && !event.ctrlKey && !event.metaKey && backspaceCancelsQuery())) close();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });

    function rowIndex(event) {
      const row = event.target.closest?.('[data-index]');
      return !loading && current && row?.parentElement === list ? Number(row.dataset.index) : -1;
    }
    on(list, 'mousedown', event => { if (event.button === 0 && rowIndex(event) >= 0) event.preventDefault(); });
    on(list, 'click', event => {
      const index = rowIndex(event);
      if (index !== -1) select(index);
    });
    on(list, 'wheel', event => {
      if (view.innerWidth <= 680 || !list.clientHeight || Math.abs(event.deltaY) < 1) return;
      event.preventDefault();
      list.scrollBy({ top: Math.sign(event.deltaY) * Math.max(48, list.clientHeight * .82), behavior: 'smooth' });
    }, { passive: false });

    function getMentions() {
      if (!available()) return [];
      reconcile();
      return [...new Set(selections.map(selection => selection.uid))];
    }

    function typedBotInDraft() {
      const value = input.value;
      const token = `@${BOT_NAME}`;
      for (let start = value.indexOf(token); start !== -1; start = value.indexOf(token, start + token.length)) {
        if (!inputGuards?.isPastedAt(start) && BEFORE_MENTION.test(value.slice(0, start)) &&
            AFTER_MENTION.test(value.slice(start + token.length))) return true;
      }
      return false;
    }

    const controller = Object.freeze({
      getMentions,
      getSubmissionMentions() {
        const uids = getMentions();
        if (!inputGuards) return uids.length ? uids : undefined;
        if (available() && uids.length < MAX_MENTIONS && !uids.includes(0) && typedBotInDraft()) uids.push(0);
        // An explicit empty list disables the server's legacy text-only @ bot fallback.
        return uids;
      },
      hasPastedTrigger() {
        if (destroyed || !inputGuards) return false;
        reconcile();
        for (const match of input.value.matchAll(/[@＠]/gu)) {
          if (inputGuards.isPastedAt(match.index)) return true;
        }
        return false;
      },
      hasTypedBotMention() {
        if (destroyed) return false;
        reconcile();
        return typedBotInDraft();
      },
      close,
      reset() {
        if (destroyed) return;
        inputGuards?.reset();
        selections = [];
        previous = input.value;
        edit = undefined;
        close();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        dismiss();
        view.cancelAnimationFrame(selectionFrame);
        inputGuards?.destroy();
        listeners.abort();
        panel.remove();
        status.remove();
        hint.remove();
        selections = [];
        previous = '';
        edit = undefined;
        for (const [name, value] of originalAttributes) {
          if (value === null) input.removeAttribute(name);
          else input.setAttribute(name, value);
        }
        container.classList.remove('danmaku-mentions-anchor');
        mounts.delete(input);
      },
    });
    mounts.set(input, controller);
    return controller;
  }

  return Object.freeze({ mount });
});
