/* The look is original code: an eased camera pull-back, depth-staggered panels,
   and a final crossfade into the complete promotional poster. */
(function (mountMotion) {
  'use strict';

  const root = document.documentElement;
  let paused = false;

  const navHeight = () => (document.querySelector('.site-nav')?.offsetHeight || 43) + 10;
  window.PortMotion = {
    scrollTo(target) {
      if (!target || target.isConnected === false || paused || root.classList.contains('menu-open')) return;
      const offset = target.id === 'top' ? 0 : -navHeight();
      window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY + offset, behavior: 'instant' });
    },
    pause() {
      paused = true;
    },
    resume() {
      if (root.classList.contains('menu-open')) return;
      paused = false;
    },
  };

  function initMotion({ signal }) {
    if (signal.aborted) return;
    mountMotion({ signal, root });
  }

  if (window.PortPage?.register) window.PortPage.register(['home', 'about', 'feedback', 'thanks'], initMotion);
  else {
    const start = () => initMotion({ signal: new AbortController().signal });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})(function (context) {
  'use strict';
  const { signal, root } = context;
  const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
  const wheel = window.matchMedia('(hover: hover) and (pointer: fine)');
  const desktopPoster = window.matchMedia('(min-width: 761px)');
  const poster = document.getElementById('posterShot');
  const layers = document.getElementById('posterLayers');
  const portraitScenes = ['characters', 'car', 'underwater', 'marina', 'sunset', 'plane'];
  // Shared cache key for the matching tile set: prefix of the settled WebP SHA-256.
  const portraitRevision = '2e5909c28fba';
  const groups = [...document.querySelectorAll('[data-reveal]')];
  let observer;
  let frame = 0;
  let posterHeight = 0;
  let lastProgress = -1;
  let stageState = 'idle';
  let stageTimer;
  let finishDecodeWait;

  const hasDesktopMotion = () => motion.matches && wheel.matches && desktopPoster.matches;

  function settlePoster() {
    if (stageState === 'settled') return;
    stageState = 'settled';
    window.clearTimeout(stageTimer);
    poster.classList.remove('is-layered');
    poster.classList.add('is-settled');
    layers.replaceChildren();
  }

  function stagePoster() {
    const artwork = poster?.querySelector('.poster-final img');
    if (!artwork || !layers || !poster.closest('.hero-opening') || !hasDesktopMotion() || window.scrollY > 80) return;

    const pieces = portraitScenes.map(scene => {
      const image = new Image(828, 916);
      image.alt = '';
      image.dataset.scene = scene;
      image.src = `/assets/art/cover/portrait-${scene}.webp?v=${portraitRevision}`;
      return image;
    });
    stageState = 'pending';
    // Keep the responsive picture visible while the desktop artwork is decoded.
    const ready = Promise.all([artwork, ...pieces].map(image => image.decode())).then(
      () => pieces.every(image => image.naturalWidth === 828 && image.naturalHeight === 916),
      () => false,
    );
    const deadline = new Promise(resolve => {
      finishDecodeWait = resolve;
      stageTimer = window.setTimeout(resolve, 630, false);
    });
    Promise.race([ready, deadline]).then(decoded => {
      finishDecodeWait = undefined;
      if (signal.aborted || stageState !== 'pending') return;
      if (!decoded || !hasDesktopMotion() || window.scrollY > 80) {
        settlePoster();
        return;
      }
      window.clearTimeout(stageTimer);
      layers.replaceChildren(...pieces);
      stageState = 'playing';
      poster.classList.add('is-layered');
      stageTimer = window.setTimeout(settlePoster, 3220);
    });
  }

  function syncPoster() {
    if (stageState !== 'idle' && !hasDesktopMotion()) settlePoster();
    if (!hasDesktopMotion()) clearPosterPaint();
    else if (posterHeight) queuePaint();
  }

  const reveal = group => {
    group.classList.add('is-visible');
    observer?.unobserve(group);
  };

  function paint() {
    frame = 0;
    if (signal.aborted || !posterHeight || !hasDesktopMotion()) return;
    const progress = Math.min(Math.max(0, window.scrollY - 12) / posterHeight, 1);
    if (progress === lastProgress) return;
    lastProgress = progress;
    poster.style.setProperty('--poster-opacity', Math.max(.23, 1 - progress * .77).toFixed(3));
    poster.style.setProperty('--poster-offset', `${Math.round(progress * 42)}px`);
    poster.style.setProperty('--poster-scale', (1 - progress * .09).toFixed(4));
  }

  function queuePaint() {
    if (!signal.aborted && !frame && hasDesktopMotion()) frame = window.requestAnimationFrame(paint);
  }

  function measure() {
    posterHeight = poster.offsetHeight;
    queuePaint();
  }


  function start() {
    if (window.IntersectionObserver && !observer) {
      const mountedObserver = new window.IntersectionObserver(entries => {
        if (signal.aborted || observer !== mountedObserver) return;
        for (const { isIntersecting, target } of entries) if (isIntersecting) reveal(target);
      }, { rootMargin: '0px 0px -20px 0px', threshold: 0 });
      observer = mountedObserver;
      for (const group of groups) if (!group.classList.contains('is-visible')) observer.observe(group);
      root.classList.add('has-reveals');
    }
    if (poster) measure();
  }

  function clearPosterPaint() {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    lastProgress = -1;
    for (const variable of ['--poster-opacity', '--poster-offset', '--poster-scale']) poster?.style.removeProperty(variable);
  }

  function stop() {
    root.classList.remove('has-reveals');
    observer?.disconnect();
    observer = undefined;
    syncPoster();
  }

  signal.addEventListener('abort', () => {
    root.classList.remove('has-reveals');
    observer?.disconnect();
    clearPosterPaint();
    window.clearTimeout(stageTimer);
    finishDecodeWait?.(false);
    if (stageState === 'playing') settlePoster();
    stageState = 'disposed';

  }, { once: true });
  if (poster) {
    window.addEventListener('scroll', queuePaint, { passive: true, signal });
    window.addEventListener('resize', measure, { passive: true, signal });
  }
  document.addEventListener('focusin', event => {
    const group = event.target.closest?.('[data-reveal]');
    if (group) reveal(group);
  }, { signal });
  motion.addEventListener('change', ({ matches }) => matches ? start() : stop(), { signal });
  wheel.addEventListener('change', syncPoster, { signal });
  desktopPoster.addEventListener('change', syncPoster, { signal });
  if (motion.matches) {
    stagePoster();
    start();
  }

});
