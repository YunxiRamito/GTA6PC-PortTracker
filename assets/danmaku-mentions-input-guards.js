(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DanmakuMentionInputGuards = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';

  const TRIGGERS = new Set(['@', '\uFF20']);
  const PASTE_INPUT = 'insertFromPaste';

  function valueOf(input) {
    return String(input && input.value != null ? input.value : '');
  }

  function selectionOf(input) {
    const value = valueOf(input);
    const length = value.length;
    const rawStart = Number.isInteger(input && input.selectionStart) ? input.selectionStart : length;
    const rawEnd = Number.isInteger(input && input.selectionEnd) ? input.selectionEnd : rawStart;
    const start = Math.max(0, Math.min(length, rawStart));
    const end = Math.max(start, Math.min(length, rawEnd));
    return { start, end };
  }

  function changedRange(previous, current, edit) {
    if (edit) {
      let { start, end, inputType = '' } = edit;
      const delta = current.length - previous.length;
      start = Math.max(0, Math.min(previous.length, start));
      end = Math.max(start, Math.min(previous.length, end));

      if (start === end && delta < 0 && inputType.endsWith('Backward')) {
        start = Math.max(0, start + delta);
      } else if (start === end && delta < 0 && inputType.endsWith('Forward')) {
        end = Math.min(previous.length, end - delta);
      }

      const newEnd = end + delta;
      // A paste or typed replacement may leave the draft unchanged but replace
      // the provenance of an @ inside the selected range.
      if (newEnd >= start && (end !== start || newEnd !== start) &&
          current.slice(0, start) === previous.slice(0, start) &&
          current.slice(newEnd) === previous.slice(end)) {
        return { start, oldEnd: end, newEnd };
      }
    }
    if (previous === current) return null;

    let start = 0;
    let oldEnd = previous.length;
    let newEnd = current.length;
    while (start < oldEnd && start < newEnd && previous[start] === current[start]) start++;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === current[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    return { start, oldEnd, newEnd };
  }

  function isBackspaceAfterEmptyQuery(state = {}) {
    const event = state.event || {};
    const input = state.input;
    const value = state.value != null ? String(state.value) : valueOf(input);
    const key = state.key || event.key || '';
    const activeQuery = state.activeQuery || state.query;
    const selectionStart = Number.isInteger(state.selectionStart)
      ? state.selectionStart
      : Number.isInteger(input && input.selectionStart) ? input.selectionStart : NaN;
    const selectionEnd = Number.isInteger(state.selectionEnd)
      ? state.selectionEnd
      : Number.isInteger(input && input.selectionEnd) ? input.selectionEnd : selectionStart;

    if (key !== 'Backspace' || !activeQuery || activeQuery.query !== '' ||
        !Number.isInteger(activeQuery.start) || !Number.isInteger(selectionStart) ||
        selectionEnd !== selectionStart || selectionStart !== activeQuery.start + 1) {
      return false;
    }
    return TRIGGERS.has(value.slice(activeQuery.start, activeQuery.start + 1));
  }

  function create(input) {
    if (!input || typeof input.addEventListener !== 'function' ||
        typeof input.removeEventListener !== 'function') {
      throw new TypeError('create(input) requires an EventTarget input');
    }

    let previous = valueOf(input);
    let pastedTriggers = new Set();
    let pendingEdit = null;
    let pendingPaste = null;
    let pasteTimer = null;
    let destroyed = false;
    const timerHost = input.ownerDocument && input.ownerDocument.defaultView || root;

    function clearPaste() {
      pendingPaste = null;
      if (pasteTimer !== null) {
        if (typeof timerHost.clearTimeout === 'function') timerHost.clearTimeout(pasteTimer);
        pasteTimer = null;
      }
    }

    function rememberPaste(start, end) {
      clearPaste();
      const marker = { start, end };
      pendingPaste = marker;
      if (typeof timerHost.setTimeout === 'function') {
        pasteTimer = timerHost.setTimeout(function () {
          if (pendingPaste === marker) pendingPaste = null;
          pasteTimer = null;
        }, 0);
      }
    }

    function onPaste() {
      const selection = selectionOf(input);
      rememberPaste(selection.start, selection.end);
    }

    function onBeforeInput(event) {
      const selection = selectionOf(input);
      const inputType = String(event && event.inputType || '');
      pendingEdit = { start: selection.start, end: selection.end, inputType };
      if (inputType === PASTE_INPUT) {
        rememberPaste(selection.start, selection.end);
      } else {
        clearPaste();
      }
    }

    function onInput(event) {
      const current = valueOf(input);
      const edit = pendingEdit;
      const inputType = String(event && event.inputType || edit && edit.inputType || '');
      const wasPaste = inputType === PASTE_INPUT || Boolean(pendingPaste);
      const pasteEdit = wasPaste && !edit && pendingPaste
        ? { start: pendingPaste.start, end: pendingPaste.end, inputType: PASTE_INPUT }
        : edit;
      const range = changedRange(previous, current, pasteEdit);

      if (range) {
        const shift = range.newEnd - range.oldEnd;
        pastedTriggers = new Set(Array.from(pastedTriggers).flatMap(function (index) {
          if (index < range.start) return [index];
          if (index >= range.oldEnd) return [index + shift];
          return [];
        }).filter(function (index) {
          return TRIGGERS.has(current.slice(index, index + 1));
        }));

        if (wasPaste) {
          for (let index = range.start; index < range.newEnd; index++) {
            if (TRIGGERS.has(current.slice(index, index + 1))) pastedTriggers.add(index);
          }
        }
      }

      previous = current;
      pendingEdit = null;
      clearPaste();
    }

    input.addEventListener('paste', onPaste);
    input.addEventListener('beforeinput', onBeforeInput);
    input.addEventListener('input', onInput);

    return Object.freeze({
      isPastedAt(index) {
        return !destroyed && Number.isInteger(index) && pastedTriggers.has(index) &&
          TRIGGERS.has(valueOf(input).slice(index, index + 1));
      },
      reset() {
        if (destroyed) return;
        previous = valueOf(input);
        pastedTriggers.clear();
        pendingEdit = null;
        clearPaste();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        input.removeEventListener('paste', onPaste);
        input.removeEventListener('beforeinput', onBeforeInput);
        input.removeEventListener('input', onInput);
        clearPaste();
        pastedTriggers.clear();
        pendingEdit = null;
        previous = '';
      },
    });
  }

  return Object.freeze({ create, isBackspaceAfterEmptyQuery });
});
