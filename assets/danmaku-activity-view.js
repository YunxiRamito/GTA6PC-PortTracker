(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // DeepSeek Harness RunningWhaleTail, MIT; see danmaku-running-whale.LICENSE.txt.
  const WHALE_PATH = 'M8.844 13.742C8.967 12.328 8.45 10.4 8.45 9.65C8.45 8.94 8.88 8.43 9.6 8.43C11.285 8.43 12.106 8.281 12.685 8.104C13.71 7.791 14.585 6.768 15.055 5.945C15.137 5.803 14.99 5.641 14.829 5.671C13.829 5.86 12.828 5.376 11.827 4.978C10.659 4.514 9.491 4.707 8.935 4.876C8.805 4.915 8.658 4.819 8.636 4.686C8.468 3.643 7.405 2.615 5.498 2.238C4.54 2.048 3.748 1.574 3.347 1.202C3.252 1.113 3.088 1.125 3.03 1.242C2.628 2.059 2.168 3.82 5.248 6.115C5.82 6.494 6.31 6.785 6.574 7.637C6.72 8.104 6.157 9.168 6.061 9.368C5.157 11.27 5.089 12.19 4.926 13.742';
  const TAIL_FRAME = Object.freeze({ width: 120, height: 96, columns: 6 });
  const TAIL_SPRITES = Object.freeze({
    2: Object.freeze({ frames: 24, frameMs: 30, file: 'danmaku-whale-level-2.png' }),
    3: Object.freeze({ frames: 24, frameMs: 20, file: 'danmaku-whale-level-3.png' }),
    4: Object.freeze({ frames: 36, frameMs: 20, file: 'danmaku-whale-level-4.png' }),
  });
  const TAIL_FRAME_MS = Object.freeze([100, 60, 30, 20, 20]);
  const HOLD_MS = 550;
  const HOLD_SLOP_PX = 10;
  const SPRITE_IMAGES = new Map();
  const TAIL_RENDERERS = new Set();
  let tailFrameScheduled = false;

  function scheduleTailFrame() {
    if (tailFrameScheduled || !TAIL_RENDERERS.size) return;
    tailFrameScheduled = true;
    const run = globalThis.requestAnimationFrame ?? (callback => setTimeout(() => callback(Date.now()), 16));
    run.call(globalThis, renderTailFrames);
  }

  function renderTailFrames(now) {
    tailFrameScheduled = false;
    now = globalThis.performance?.now?.() ?? now ?? Date.now();
    for (const renderer of TAIL_RENDERERS) {
      if (!renderer.tick(now)) TAIL_RENDERERS.delete(renderer);
    }
    scheduleTailFrame();
  }

  function spriteImage(document, url) {
    let image = SPRITE_IMAGES.get(url);
    if (image) return image;
    image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.hidden = true;
    image.addEventListener('load', scheduleTailFrame);
    image.addEventListener('error', scheduleTailFrame);
    (document.body ?? document.documentElement).append(image);
    image.src = url;
    SPRITE_IMAGES.set(url, image);
    return image;
  }

  function createTailRenderer({ document, element, whale, canvases, assetPath }) {
    const entries = new Map(Object.entries(TAIL_SPRITES).map(([form, sprite]) => {
      const canvas = canvases.find(node => node.dataset.form === form);
      canvas.width = TAIL_FRAME.width;
      canvas.height = TAIL_FRAME.height;
      let context;
      try { context = canvas.getContext('2d', { alpha: true }); } catch { context = null; }
      return [form, { ...sprite, canvas, context, image: spriteImage(document, `${assetPath}${sprite.file}`) }];
    }));
    let form = '2';
    let frame = 0;
    let lastFrameAt = 0;
    let rateStartedAt = 0;
    let fromFrameMs = TAIL_FRAME_MS[1];
    let targetFrameMs = TAIL_FRAME_MS[1];
    let running = false;

    function draw(selectedForm, index) {
      const entry = entries.get(selectedForm);
      const { canvas, context, image, frames } = entry;
      if (!context || !image.complete || !image.naturalWidth) return false;
      const current = index % frames;
      context.clearRect(0, 0, TAIL_FRAME.width, TAIL_FRAME.height);
      context.drawImage(image,
        (current % TAIL_FRAME.columns) * TAIL_FRAME.width,
        Math.floor(current / TAIL_FRAME.columns) * TAIL_FRAME.height,
        TAIL_FRAME.width, TAIL_FRAME.height, 0, 0, TAIL_FRAME.width, TAIL_FRAME.height);
      canvas.dataset.frame = String(current);
      whale.dataset.spriteReady = selectedForm;
      return true;
    }

    function intervalAt(now) {
      const progress = Math.max(0, Math.min(1, (now - rateStartedAt) / 320));
      const eased = 1 - Math.pow(1 - progress, 3);
      return fromFrameMs + (targetFrameMs - fromFrameMs) * eased;
    }

    const renderer = {
      update(level, reducedMotion, active) {
        const safeLevel = Math.max(0, Math.min(4, Number.isInteger(level) ? level : 1));
        const nextForm = safeLevel >= 4 ? '4' : safeLevel === 3 ? '3' : '2';
        const now = globalThis.performance?.now?.() ?? Date.now();
        const nextInterval = TAIL_FRAME_MS[safeLevel];
        if (nextForm !== form) {
          form = nextForm;
          frame = 0;
          lastFrameAt = now;
          element.dataset.tailForm = form;
          if (!draw(form, frame)) delete whale.dataset.spriteReady;
        }
        if (nextInterval !== targetFrameMs) {
          fromFrameMs = intervalAt(now);
          targetFrameMs = nextInterval;
          rateStartedAt = now;
        }
        const wasRunning = running;
        running = active && !reducedMotion;
        if (!running || !wasRunning) {
          frame = 0;
          lastFrameAt = now;
          draw(form, frame);
        }
        const entry = entries.get(form);
        if (entry.context && (running || !entry.image.complete)) {
          TAIL_RENDERERS.add(renderer);
          scheduleTailFrame();
        } else {
          TAIL_RENDERERS.delete(renderer);
        }
      },
      tick(now) {
        if (!element.isConnected) return false;
        const entry = entries.get(form);
        if (!entry.context || (entry.image.complete && !entry.image.naturalWidth)) return false;
        if (!entry.image.complete) return true;
        if (!running) {
          draw(form, 0);
          return false;
        }
        if (whale.dataset.spriteReady !== form) {
          frame = 0;
          lastFrameAt = now;
          draw(form, frame);
        }
        const interval = intervalAt(now);
        if (now - lastFrameAt >= interval) {
          const elapsedFrames = Math.max(1, Math.floor((now - lastFrameAt) / interval));
          frame = (frame + elapsedFrames) % entry.frames;
          lastFrameAt = now;
          draw(form, frame);
        }
        return true;
      },
      stop() {
        running = false;
        TAIL_RENDERERS.delete(renderer);
      },
    };
    return renderer;
  }

  // View copy only. Phase labels and rotating lines are localized by DanmakuActivity.
  const COPY = {
    'zh-CN': {
      open: '查看哦鲸鲸的处理详情', clockHint: '长按后松开，或按 Shift+Enter 切换计时。',
      turn: '本轮', phase: '本步', count: '同时处理 {count} 条', progress: '处理进度', speed: '{cps} 字/秒',
    },
    'zh-Hant': {
      open: '檢視哦鯨鯨的處理詳情', clockHint: '長按後鬆開，或按 Shift+Enter 切換計時。',
      turn: '本輪', phase: '本步', count: '同時處理 {count} 條', progress: '處理進度', speed: '{cps} 字/秒',
    },
    en: {
      open: 'View Ohjingjing activity details', clockHint: 'Hold and release, or press Shift+Enter to switch clocks.',
      turn: 'Turn', phase: 'Step', count: '{count} pending', progress: 'Activity progress', speed: '{cps} ch/s',
    },
    ja: {
      open: '哦鲸鲸の処理の詳細を表示', clockHint: '長押しして離すか、Shift+Enter で計時を切り替えます。',
      turn: '全体', phase: 'ステップ', count: '{count} 件を処理中', progress: '処理の進捗', speed: '{cps} 字/秒',
    },
  };

  function putText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function formatElapsed(ms) {
    if (!Number.isFinite(ms)) return '–:––';
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const tail = String(seconds % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
  }

  function create({ document = globalThis.document, locale = 'zh-CN', compact = false, badgeOnly = false,
    baseURL = '/GTA6PC-PortTracker/assets/', spriteBaseURL = '', onOpen, onToggleClock } = {}) {
    const language = Object.hasOwn(COPY, locale) ? locale : 'zh-CN';
    const copy = COPY[language];
    const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
    const speedNumber = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
    const assetPath = `${String(baseURL).replace(/\/+$/, '')}/`;
    const spritePath = spriteBaseURL ? `${String(spriteBaseURL).replace(/\/+$/, '')}/` : '';
    const interactive = !compact && typeof onOpen === 'function';
    const canToggleClock = interactive && typeof onToggleClock === 'function';
    const settings = { clockMode: 'turn' };

    const part = (name, tag = 'span') => {
      const node = document.createElement(tag);
      node.className = `danmaku-activity__${name}`;
      return node;
    };
    const svgPart = name => {
      const node = document.createElementNS(SVG_NS, 'svg');
      node.setAttribute('class', `danmaku-activity__${name}`);
      node.setAttribute('aria-hidden', 'true');
      node.setAttribute('focusable', 'false');
      return node;
    };

    const element = document.createElement(interactive ? 'button' : 'span');
    element.className = 'danmaku-activity';
    if (badgeOnly) element.classList.add('is-badge');
    element.lang = language;
    if (compact) {
      element.classList.add('is-compact');
      element.setAttribute('aria-hidden', 'true');
      element.inert = true;
    }
    if (interactive) {
      element.type = 'button';
      element.classList.add('is-interactive');
      element.setAttribute('aria-label', copy.open);
      element.title = canToggleClock ? `${copy.open}\n${copy.clockHint}` : copy.open;
      if (canToggleClock) {
        element.setAttribute('aria-description', copy.clockHint);
        element.setAttribute('aria-keyshortcuts', 'Shift+Enter');
      }
    }

    const whale = part('whale');
    whale.setAttribute('aria-hidden', 'true');
    // The source artwork for these three forms is not redistributable under the
    // dsh-go source license. Only an explicit local preview supplies a sprite path.
    const tails = spritePath ? ['2', '3', '4'].map(form => {
      const tail = part('tail-frame', 'canvas');
      tail.dataset.form = form;
      tail.setAttribute('aria-hidden', 'true');
      return tail;
    }) : [];
    const animatedTail = part('tail-apng');
    animatedTail.setAttribute('aria-hidden', 'true');
    const fallbackTail = svgPart('tail-fallback');
    fallbackTail.setAttribute('viewBox', '0 0 16 16');
    fallbackTail.setAttribute('fill', 'none');
    const fallbackPath = document.createElementNS(SVG_NS, 'path');
    fallbackPath.setAttribute('d', WHALE_PATH);
    fallbackPath.setAttribute('stroke', 'currentColor');
    fallbackTail.append(fallbackPath);
    whale.append(...tails, animatedTail, fallbackTail);
    const tailRenderer = spritePath ? createTailRenderer({ document, element, whale, canvases: tails, assetPath: spritePath }) : null;

    const content = part('copy');
    const labelRow = part('label-row');
    function makeStatusLabel(value = '', reveal = false) {
      const node = part('label');
      node.textContent = value;
      // `data-reveal` is reserved for the page's scroll-entrance controller.
      if (reveal) node.setAttribute('data-status-reveal', '');
      const clearReveal = event => {
        if (event.animationName === 'danmaku-activity-label-reveal') node.removeAttribute('data-status-reveal');
      };
      node.addEventListener('animationend', clearReveal);
      node.addEventListener('animationcancel', clearReveal);
      return node;
    }
    let label = makeStatusLabel();
    const count = part('count');
    count.hidden = true;
    labelRow.append(label, count);
    const lines = part('lines');
    const lineA = part('line');
    const lineB = part('line');
    let currentLine = lineA;
    let previousLine = lineB;
    let previousPhase;
    let previousLabel;
    let previousSlot;
    let previousSource;
    currentLine.setAttribute('data-current', '');
    previousLine.setAttribute('aria-hidden', 'true');
    lines.append(lineA, lineB);
    content.append(labelRow, lines);

    const stats = part('stats');
    const clock = part('clock');
    const clockLabel = part('clock-label');
    const elapsed = part('elapsed');
    if (compact || badgeOnly) clock.append(elapsed);
    else clock.append(clockLabel, elapsed);
    const readings = part('readings');
    readings.hidden = true;
    const speed = part('speed');
    const progress = part('progress');
    const meter = part('meter', 'progress');
    meter.setAttribute('aria-label', copy.progress);
    const fraction = part('fraction');
    fraction.setAttribute('aria-hidden', 'true');
    progress.append(meter, fraction);
    readings.append(speed, progress);
    stats.append(clock, readings);
    if (badgeOnly) {
      element.append(whale, content);
    } else if (compact) {
      element.append(whale, content, clock);
    } else {
      const end = part('end');
      end.append(stats);
      if (interactive) {
        const arrow = svgPart('arrow');
        const use = document.createElementNS(SVG_NS, 'use');
        use.setAttribute('href', `${assetPath}ui/fluent.svg#arrow-right`);
        arrow.append(use);
        end.append(arrow);
      }
      element.append(whale, content, end);
    }

    // A hold commits on release. All listeners belong to the button and there are no timers.
    if (interactive) {
      let press = null;
      let consumedHold = false;
      if (canToggleClock) {
        const toggleClock = () => onToggleClock(settings.clockMode === 'phase' ? 'turn' : 'phase');
        element.addEventListener('pointerdown', event => {
          if (!event.isPrimary || event.button !== 0 || element.hasAttribute('data-leaving')) return;
          consumedHold = false;
          press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
        });
        const cancelPress = event => {
          if (press?.id === event.pointerId) press = null;
        };
        const moved = event => Math.hypot(event.clientX - press.x, event.clientY - press.y) > HOLD_SLOP_PX;
        element.addEventListener('pointermove', event => {
          if (press?.id === event.pointerId && moved(event)) press = null;
        });
        element.addEventListener('pointerleave', cancelPress);
        element.addEventListener('pointercancel', cancelPress);
        element.addEventListener('lostpointercapture', cancelPress);
        element.addEventListener('pointerup', event => {
          if (press?.id !== event.pointerId) return;
          const held = event.timeStamp - press.time >= HOLD_MS && !moved(event);
          press = null;
          if (!held || element.hasAttribute('data-leaving')) return;
          consumedHold = true;
          toggleClock();
        });
        element.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || !event.shiftKey || element.hasAttribute('data-leaving')) return;
          event.preventDefault();
          if (!event.repeat) toggleClock();
        });
      }
      element.addEventListener('click', event => {
        if (element.hasAttribute('data-leaving') || (consumedHold && event.detail > 0)) {
          consumedHold = false;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onOpen(event);
      });
    }

    function update(state, options = {}) {
      Object.assign(settings, options);
      const phase = String(state.phase ?? '');
      const phaseChanged = phase !== previousPhase;
      const active = state.active === true;
      const level = Number.isInteger(state.level) ? Math.max(0, Math.min(4, state.level)) : 1;
      const tailForm = level >= 4 ? '4' : level === 3 ? '3' : '2';
      const reducedMotion = settings.reducedMotion === true ||
        globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      if (element.dataset.phase !== phase) element.dataset.phase = phase;
      if (element.dataset.level !== String(level)) element.dataset.level = String(level);
      if (element.dataset.tailForm !== tailForm) element.dataset.tailForm = tailForm;
      element.toggleAttribute('data-active', active);
      element.toggleAttribute('data-reduced-motion', reducedMotion);
      tailRenderer?.update(level, reducedMotion, active);

      const labelText = String(state.label ?? '');
      const lineText = badgeOnly ? '' : String(state.text ?? '');
      const labelChanged = labelText !== previousLabel;
      if (labelChanged) {
        // Key the animation to the displayed state, not streaming/timer updates.
        // A fresh node also isolates delayed animationcancel events from the next label.
        const next = makeStatusLabel(labelText, Boolean(labelText && active && !reducedMotion));
        label.replaceWith(next);
        label = next;
      } else if (reducedMotion || !active) {
        label.removeAttribute('data-status-reveal');
      }
      previousLabel = labelText;
      if (interactive) {
        const actionName = labelText ? `${copy.open} · ${labelText}` : copy.open;
        if (element.getAttribute('aria-label') !== actionName) element.setAttribute('aria-label', actionName);
      }
      // Streamed edits within one slot update in place. A new slot crossfades the two fixed rows.
      const newLine = phaseChanged || state.slot !== previousSlot || state.source !== previousSource;
      if (newLine && previousPhase !== undefined && currentLine.textContent !== lineText) {
        currentLine.removeAttribute('data-current');
        currentLine.setAttribute('aria-hidden', 'true');
        [currentLine, previousLine] = [previousLine, currentLine];
        currentLine.setAttribute('data-current', '');
        currentLine.removeAttribute('aria-hidden');
      }
      putText(currentLine, lineText);
      lines.toggleAttribute('data-has-text', Boolean(lineText));
      if (lines.title !== lineText) lines.title = lineText;
      previousPhase = phase;
      previousSlot = state.slot;
      previousSource = state.source;

      const multiple = Number.isSafeInteger(settings.count) && settings.count > 1;
      count.hidden = !multiple;
      if (multiple) {
        const value = number.format(settings.count);
        putText(count, `×${value}`);
        const countLabel = copy.count.replace('{count}', value);
        if (count.title !== countLabel) count.title = countLabel;
      }

      const phaseClock = settings.clockMode === 'phase';
      const clockMode = phaseClock ? 'phase' : 'turn';
      if (element.dataset.clockMode !== clockMode) element.dataset.clockMode = clockMode;
      putText(clockLabel, copy[clockMode]);
      putText(elapsed, formatElapsed(phaseClock ? settings.phaseElapsedMs ?? state.phaseElapsedMs : state.elapsedMs));

      if (compact || badgeOnly) return;

      const showSpeed = phaseClock && Number.isFinite(settings.cps) && settings.cps >= 0;
      speed.hidden = !showSpeed;
      if (showSpeed) putText(speed, copy.speed.replace('{cps}', speedNumber.format(settings.cps)));
      const { total, completed } = settings.progress ?? {};
      const showProgress = Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(completed);
      progress.hidden = !showProgress;
      if (showProgress) {
        const done = Math.min(total, Math.max(0, completed));
        if (meter.max !== total) meter.max = total;
        if (meter.value !== done || !meter.hasAttribute('value')) meter.value = done;
        putText(fraction, `${number.format(done)}/${number.format(total)}`);
      }
      readings.hidden = !showSpeed && !showProgress;
    }

    function stop() {
      tailRenderer?.stop();
      element.removeAttribute('data-active');
      label.removeAttribute('data-status-reveal');
    }

    return { element, update, stop };
  }

  globalThis.DanmakuActivityView = Object.freeze({ create });
})();
