/**
 * ANOMALI0x00 — Cinematic intro orchestrator.
 *
 * Chooses the path based on capabilities and preferences:
 *   A) Full WebGL + GSAP intro (on every full page load)
 *   B) SVG/CSS fallback intro + GSAP (no WebGL)
 *   C) Idle WebGL ambient only (?intro=off or no GSAP)
 *   D) Static final state (prefers-reduced-motion)
 *
 * Note: the intro plays on every full load (including reloads).
 * QA: `?intro=off` skips it and goes straight to ambient mode.
 *
 * The canvas always lives in a pointer-events:none layer; the pointer is
 * tracked on window. `dispose()` releases the scene, timeline, listeners, and DOM.
 */
import { detectQuality, TIMING } from './config.js';
import { createIntroScene } from './scene.js';
import { buildSceneTimeline } from './timeline.js';
import { buildFallbackArt, buildFallbackTimeline, applyFallbackFinal } from './fallback.js';

export function initIntroExperience() {
  const byId = (id) => document.getElementById(id);

  const els = {
    intro: byId('intro'),
    slot: byId('intro-canvas-slot'),
    fallback: byId('intro-fallback'),
    fallbackMount: byId('intro-fallback-mount'),
    fallbackSeam: byId('intro-fallback-seam'),
    ambient: byId('ambient-layer'),
    meta: byId('intro-meta'),
    hint: byId('intro-scroll-hint'),
  };

  // Without intro markup the portfolio still works: exit silently.
  if (!els.intro || !els.ambient || !els.slot) return null;

  // The HTML safety net may have hidden the overlay if the modules took more
  // than 5 s: reactivate it once startup really succeeds.
  els.intro.style.display = '';

  const doc = document;
  const body = doc.body;
  const gsap = window.gsap;
  // QA: `?intro=off` skips the intro; `?introQuality=high|medium|low` forces the preset.
  const params = new URLSearchParams(window.location.search);
  const debugEnabled = params.has('debug');
  const quality = detectQuality(params.get('introQuality'));
  const forceAmbient = params.get('intro') === 'off';
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reducedAtLoad = reduceQuery.matches;
  const canAnimate = Boolean(gsap);

  const underlying = Array.from(doc.querySelectorAll('.site-header, #main-content'));
  const skipLink = doc.querySelector('.skip-link');

  const getReveals = () => Array.from(els.intro.querySelectorAll('[data-intro-reveal]'));

  /* ------------------------------------------------------------------ */
  /* Internal state                                                      */
  /* ------------------------------------------------------------------ */
  let scene = null;
  let timeline = null;
  let fallbackArt = null;
  let mode = 'idle'; // 'intro-webgl' | 'intro-fallback' | 'ambient' | 'static'
  let finished = false;
  let introActive = false;
  let canvasMoved = false;
  let disposed = false;

  const listeners = [];

  /* "Settled" state: after the animation the overlay remains as a crystal hero
     with the name; scrolling (wheel, touch, or keyboard) fades it to the portfolio. */
  let settled = false;
  let leaving = false;
  let settleTarget = 0;
  let settleCurrent = 0;
  let settleRaf = 0;
  let touchLastY = null;
  const settleListeners = [];

  /* Return to intro: scrolling down through the portfolio arms the detector and,
     when returning to the very top, the crystal hero covers the screen again. */
  const returnListeners = [];
  let returnArmed = false;
  let returnFxTimer = 0;
  const TOP_RETURN_ARM_PX = 96;
  const TOP_RETURN_TRIGGER_PX = 2;

  function on(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }

  function removeListeners() {
    while (listeners.length) {
      const off = listeners.pop();
      try {
        off();
      } catch {
        /* noop */
      }
    }
  }

  function setUnderlyingInert(value) {
    underlying.forEach((el) => {
      if (value) {
        el.setAttribute('inert', '');
        el.setAttribute('aria-hidden', 'true');
      } else {
        el.removeAttribute('inert');
        el.removeAttribute('aria-hidden');
      }
    });
  }

  function setMeta(label, count) {
    if (!debugEnabled || !els.meta) return;
    const gpuLabel =
      label || (quality.tier === 'high' ? 'WEBGL2' : quality.tier === 'medium' ? 'WEBGL' : 'LITE');
    els.meta.hidden = false;
    els.meta.textContent = `RENDER ${gpuLabel} · ${count ?? quality.fragments} FRAGMENTS`;
  }

  function focusMain() {
    const main = doc.getElementById('main-content');
    if (!main) return;
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    try {
      main.focus({ preventScroll: true });
    } catch {
      /* noop */
    }
  }

  /* ------------------------------------------------------------------ */
  /* WebGL context callbacks                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Mounts the fallback SVG art in the ambient layer. Idempotent: reuses
   * `fallbackArt` if it already exists and never appends the same SVG twice.
   */
  function mountFallbackArt() {
    if (!els.ambient) return;
    if (!fallbackArt) {
      if (!els.fallbackMount) return;
      fallbackArt = buildFallbackArt(els.fallbackMount, { count: 18 });
      applyFallbackFinal(fallbackArt);
    }
    els.ambient.classList.add('is-fallback', 'is-fallback-art');
    if (!els.ambient.contains(fallbackArt.svg)) els.ambient.appendChild(fallbackArt.svg);
  }

  function handleContextLost() {
    // No GPU: CSS background + fallback SVG art (never a blank screen).
    if (scene?.canvas) scene.canvas.style.display = 'none';
    mountFallbackArt();
    if ((introActive || settled) && !finished) finish({ skipped: true, instant: true });
  }

  function handleContextRestored() {
    if (scene?.canvas) scene.canvas.style.display = '';
    els.ambient.classList.remove('is-fallback');
  }

  /* ------------------------------------------------------------------ */
  /* Finalization: dissolve overlay and leave the canvas as ambient      */
  /* ------------------------------------------------------------------ */
  function finalizeDom() {
    body.classList.remove('intro-pending');
    body.classList.add('intro-finished');
    els.intro.setAttribute('aria-hidden', 'true');
    els.intro.setAttribute('inert', '');
    setUnderlyingInert(false);
    announceReady();
  }

  /** SR-only region (role=status) to announce that the portfolio is ready. */
  function announceReady() {
    let region = doc.getElementById('intro-status');
    if (!region) {
      region = doc.createElement('p');
      region.id = 'intro-status';
      region.className = 'sr-only';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      body.appendChild(region);
    }
    region.textContent = 'Intro complete. Portfolio available.';
  }

  /* ------------------------------------------------------------------ */
  /* "Settled" state: crystal hero + scroll that fades to the portfolio  */
  /* ------------------------------------------------------------------ */
  function onSettle(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    settleListeners.push(() => target.removeEventListener(type, handler, options));
  }

  function removeSettleListeners() {
    while (settleListeners.length) {
      try {
        settleListeners.pop()();
      } catch {
        /* noop */
      }
    }
    touchLastY = null;
  }

  function onReturn(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    returnListeners.push(() => target.removeEventListener(type, handler, options));
  }

  function removeReturnListeners() {
    while (returnListeners.length) {
      try {
        returnListeners.pop()();
      } catch {
        /* noop */
      }
    }
    returnArmed = false;
  }

  function stopSettleLoop() {
    if (settleRaf) {
      window.cancelAnimationFrame(settleRaf);
      settleRaf = 0;
    }
  }

  /**
   * Applies scroll progress (0..1) to the crystal hero in two phases:
   *   1) 0.00 → 0.42  text (title, CTAs, nav, hint) fades out and rises.
   *   2) 0.36 → 1.00  the crystal/overlay fades onto the already revealed portfolio.
   * This way two headlines never overlap while scrolling.
   */
  function applySettleProgress(progress) {
    const p = Math.max(0, Math.min(1, progress));
    const smooth = (t) => {
      const x = Math.max(0, Math.min(1, t));
      return x * x * (3 - 2 * x);
    };
    const textFade = smooth(p / 0.42);
    const veilFade = smooth((p - 0.36) / 0.64);
    els.intro.style.setProperty('--intro-progress', p.toFixed(4));
    els.intro.style.setProperty('--intro-text', (1 - textFade).toFixed(4));
    els.intro.style.setProperty('--intro-veil', (1 - veilFade).toFixed(4));
    if (els.hint) els.hint.style.opacity = String(Math.max(0, 1 - p * 3.2));
  }

  function setSettleTarget(value) {
    settleTarget = Math.max(0, Math.min(1, value));
  }

  function settleTick() {
    settleRaf = 0;
    if (!settled || leaving || finished) return;

    const diff = settleTarget - settleCurrent;
    if (Math.abs(diff) > 0.0005) {
      settleCurrent += diff * 0.13;
      if (Math.abs(settleTarget - settleCurrent) <= 0.0005) settleCurrent = settleTarget;
      applySettleProgress(settleCurrent);
    }

    if (settleTarget >= 1 && settleCurrent >= 0.985) {
      finishFromSettled();
      return;
    }
    settleRaf = window.requestAnimationFrame(settleTick);
  }

  function ensureSettleLoop() {
    if (!settleRaf && settled && !leaving && !finished) {
      settleRaf = window.requestAnimationFrame(settleTick);
    }
  }

  function settleBy(delta) {
    if (!settled || leaving) return;
    setSettleTarget(settleTarget + delta);
    ensureSettleLoop();
  }

  function onSettleWheel(event) {
    if (!settled || leaving) return;
    event.preventDefault();
    const h = window.innerHeight || 1;
    const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? h : 1;
    settleBy((event.deltaY * unit) / (h * 0.8));
  }

  function onSettleTouchStart(event) {
    if (event.touches && event.touches.length) touchLastY = event.touches[0].clientY;
  }

  function onSettleTouchMove(event) {
    if (!settled || leaving) return;
    if (!event.touches || !event.touches.length) return;
    event.preventDefault();
    const y = event.touches[0].clientY;
    if (touchLastY === null) {
      touchLastY = y;
      return;
    }
    const h = window.innerHeight || 1;
    const dy = touchLastY - y;
    touchLastY = y;
    settleBy(dy / (h * 0.62));
  }

  function onSettleTouchEnd() {
    touchLastY = null;
  }

  function onSettleKeydown(event) {
    if (!settled || leaving) return;
    const key = event.key;
    const interactive = event.target && event.target.closest
      ? event.target.closest('a, button, input, textarea, select, [contenteditable="true"]')
      : null;
    if (interactive && (key === ' ' || key === 'Enter')) return;

    const h = window.innerHeight || 1;
    let delta = 0;
    switch (key) {
      case 'ArrowDown':
        delta = 70 / (h * 0.8);
        break;
      case 'ArrowUp':
        delta = -70 / (h * 0.8);
        break;
      case 'PageDown':
        delta = 0.42;
        break;
      case 'PageUp':
        delta = -0.42;
        break;
      case ' ':
      case 'Spacebar':
        delta = event.shiftKey ? -0.42 : 0.42;
        break;
      case 'End':
        setSettleTarget(1);
        ensureSettleLoop();
        event.preventDefault();
        return;
      case 'Home':
        setSettleTarget(0);
        ensureSettleLoop();
        event.preventDefault();
        return;
      case 'Escape':
        event.preventDefault();
        finishFromSettled();
        return;
      default:
        return;
    }
    event.preventDefault();
    settleBy(delta);
  }

  /** Crystal hero controls: scroll, keyboard, anchors, and skip link. */
  function bindSettleControls() {
    onSettle(window, 'wheel', onSettleWheel, { passive: false });
    onSettle(window, 'touchstart', onSettleTouchStart, { passive: true });
    onSettle(window, 'touchmove', onSettleTouchMove, { passive: false });
    onSettle(window, 'touchend', onSettleTouchEnd, { passive: true });
    onSettle(window, 'touchcancel', onSettleTouchEnd, { passive: true });
    onSettle(doc, 'keydown', onSettleKeydown);

    // Overlay anchors (nav and CTAs): dissolve the hero and go to the section.
    els.intro.querySelectorAll('a[href^="#"]').forEach((link) => {
      onSettle(link, 'click', (event) => {
        const href = link.getAttribute('href');
        if (!href || href === '#') return;
        event.preventDefault();
        goToFromSettled(href);
      });
    });

    if (skipLink) {
      onSettle(skipLink, 'click', (event) => {
        event.preventDefault();
        finishFromSettled();
      });
    }

    // If "reduce motion" is enabled while on the hero, reveal the portfolio.
    if (typeof reduceQuery.addEventListener === 'function') {
      onSettle(reduceQuery, 'change', (event) => {
        if (event.matches) finishFromSettled();
      });
    }
  }

  /** Does it make sense to bring the crystal hero back when reaching the top? */
  function canReturnToIntro() {
    if (!canAnimate || forceAmbient || reducedAtLoad || reduceQuery.matches) return false;
    if (mode === 'intro-webgl') return Boolean(scene && !scene.contextLost);
    if (mode === 'intro-fallback') return Boolean(fallbackArt && els.fallback && els.fallbackMount);
    return false;
  }

  function onPortfolioScroll() {
    if (!finished || settled || leaving || introActive) return;
    const y = window.scrollY || window.pageYOffset || doc.documentElement.scrollTop || 0;
    if (y > TOP_RETURN_ARM_PX) {
      returnArmed = true;
      return;
    }
    if (returnArmed && y <= TOP_RETURN_TRIGGER_PX) {
      returnArmed = false;
      enterReturnToIntro();
    }
  }

  /** Starts watching portfolio scroll to detect a return to the top. */
  function armReturnToIntro() {
    removeReturnListeners();
    if (!canReturnToIntro()) return;
    onReturn(window, 'scroll', onPortfolioScroll, { passive: true });
  }

  /**
   * The user returns to the very top: the crystal hero is restored (without
   * replaying the load animation) and the portfolio is left underneath.
   */
  function enterReturnToIntro() {
    if (!canReturnToIntro() || settled || introActive || leaving) return;
    removeReturnListeners();

    if (mode === 'intro-webgl' && scene) {
      // The canvas lives in the ambient layer: move it back to the overlay and pin it at rest.
      if (scene.canvas.parentNode !== els.slot) els.slot.appendChild(scene.canvas);
      canvasMoved = false;
      scene.snapToFinal();
      scene.start();
    } else if (mode === 'intro-fallback' && fallbackArt) {
      if (fallbackArt.svg.parentNode !== els.fallbackMount) {
        els.fallbackMount.replaceChildren(fallbackArt.svg);
      }
      applyFallbackFinal(fallbackArt);
      if (els.fallbackSeam) {
        els.fallbackSeam.style.opacity = '0';
        els.fallbackSeam.style.transform = 'scaleX(0)';
      }
      els.fallback.hidden = false;
      els.intro.classList.add('is-fallback');
    } else {
      return;
    }

    // If focus was inside the portfolio, release it before making it inert.
    const active = doc.activeElement;
    if (active && active !== doc.body && underlying.some((node) => node.contains(active))) {
      if (typeof active.blur === 'function') active.blur();
    }

    finished = false;
    settled = true;
    introActive = false;
    leaving = false;
    settleCurrent = 0;
    settleTarget = 0;

    // Reveals stay at their final position; --intro-text controls the fade.
    getReveals().forEach((node) => {
      node.style.removeProperty('opacity');
      node.style.removeProperty('transform');
    });
    els.intro.style.removeProperty('opacity');
    els.intro.classList.add('is-ready');

    // Crystal hero fade-in (only when returning from the top).
    window.clearTimeout(returnFxTimer);
    els.intro.classList.remove('is-returning');
    void els.intro.offsetWidth;
    els.intro.classList.add('is-returning');
    returnFxTimer = window.setTimeout(() => els.intro.classList.remove('is-returning'), 500);

    body.classList.remove('intro-pending', 'intro-finished');
    body.classList.add('intro-settled');
    els.intro.removeAttribute('inert');
    els.intro.removeAttribute('aria-hidden');
    setUnderlyingInert(true);

    applySettleProgress(0);
    if (els.hint) els.hint.style.opacity = '1';
    bindSettleControls();
  }

  /**
   * The animation ended: the overlay stops being an "intro" and becomes the
   * crystal hero with the name. It does not dissolve until the user scrolls.
   */
  function settle() {
    if (finished || settled) return;
    settled = true;
    introActive = false;
    // Animation-phase listeners no longer apply.
    removeListeners();

    // Reveals hand over to CSS: without inline styles, --intro-text controls their
    // opacity during the scroll fade (content is already at its final position).
    getReveals().forEach((node) => {
      node.style.removeProperty('opacity');
      node.style.removeProperty('transform');
    });

    body.classList.remove('intro-pending');
    body.classList.add('intro-settled');

    // The overlay remains the accessible surface; the portfolio stays underneath.
    els.intro.removeAttribute('inert');
    els.intro.removeAttribute('aria-hidden');
    setUnderlyingInert(true);
    if (mode === 'intro-webgl' && scene && !scene.contextLost) scene.start();

    settleCurrent = 0;
    settleTarget = 0;
    applySettleProgress(0);
    if (els.hint) els.hint.style.opacity = '1';

    bindSettleControls();
  }

  /** Closes the settled state and leaves the portfolio visible and scrollable. */
  function finishFromSettled({ after, keepScroll = false } = {}) {
    if (finished) return;
    // keepScroll: if there is a target, do not return to 0 before scrollIntoView.
    finish({ skipped: false, instant: true, keepScroll });
    if (typeof after === 'function') after();
  }

  /** Crystal hero CTA/nav: short fade and smooth jump to the section. */
  function goToFromSettled(href) {
    if (finished || !settled || leaving) return;
    leaving = true;
    removeSettleListeners();
    stopSettleLoop();
    if (els.hint) els.hint.style.opacity = '0';
    const target = href && href.length > 1 ? doc.querySelector(href) : null;
    const go = () => {
      leaving = false;
      finishFromSettled({
        keepScroll: Boolean(target),
        after: target ? () => target.scrollIntoView({ behavior: 'smooth', block: 'start' }) : null,
      });
    };
    if (canAnimate) {
      gsap.killTweensOf(els.intro);
      gsap.to(els.intro, { opacity: 0, duration: 0.34, ease: 'power2.out', onComplete: go });
    } else {
      go();
    }
  }

  /**
   * @param {{skipped?: boolean, instant?: boolean, keepScroll?: boolean}} opts
   */
  function finish({ skipped = false, instant = false, keepScroll = false } = {}) {
    if (finished) return;
    finished = true;
    introActive = false;
    settled = false;
    leaving = false;
    removeListeners();
    removeSettleListeners();
    removeReturnListeners();
    window.clearTimeout(returnFxTimer);
    stopSettleLoop();
    els.intro.classList.remove('is-returning');
    body.classList.remove('intro-settled');
    els.intro.style.removeProperty('--intro-progress');
    els.intro.style.removeProperty('--intro-text');
    els.intro.style.removeProperty('--intro-veil');
    if (els.hint) els.hint.style.opacity = '';
    // The portfolio must start at the top when revealed (there is no native scroll meanwhile).
    // If we come from a CTA with a target, leave scroll alone: `after` handles it.
    // Instant jump: prevents `scroll-behavior: smooth` from animating a scroll back to the top.
    if (!keepScroll) {
      const html = document.documentElement;
      const prevBehavior = html.style.scrollBehavior;
      html.style.scrollBehavior = 'auto';
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      } catch {
        try {
          window.scrollTo(0, 0);
        } catch {
          /* noop */
        }
      }
      html.style.scrollBehavior = prevBehavior;
    }

    // 1) Skip pending animations and place the final state.
    if (mode === 'intro-webgl' && timeline && skipped) timeline.jumpToEnd();
    if (mode === 'intro-fallback' && timeline && skipped) {
      timeline.jumpToEnd();
      if (fallbackArt) fallbackArt.crackGroup.setAttribute('opacity', '0');
    }

    // 2) Move the canvas / SVG to the ambient background BEFORE dissolving.
    if (mode === 'intro-webgl' && scene && !canvasMoved) {
      canvasMoved = true;
      els.ambient.appendChild(scene.canvas);
      if (!scene.contextLost) {
        scene.state.idleOrbit = scene.state.idleOrbit || 1;
        scene.start();
      }
    } else if (mode === 'intro-fallback' && fallbackArt) {
      els.ambient.classList.add('is-fallback-art');
      els.ambient.appendChild(fallbackArt.svg);
    }
    if (mode === 'intro-webgl' && scene && scene.contextLost) {
      els.ambient.classList.add('is-fallback');
    }

    body.classList.add('intro-finished');

    const done = () => {
      finalizeDom();
      // The overlay releases focus: move it to the content on skip and on natural completion.
      focusMain();
      // From here on, if the user scrolls down and returns to the top, the crystal hero returns.
      armReturnToIntro();
    };

    // 3) Dissolve overlay.
    if (instant || !canAnimate) {
      els.intro.style.opacity = '0';
      done();
      return;
    }

    gsap.killTweensOf(els.intro);
    gsap.to(els.intro, {
      opacity: 0,
      duration: skipped ? TIMING.dissolve * 0.7 : TIMING.dissolve,
      ease: 'power2.inOut',
      onComplete: done,
    });
  }

  /* ------------------------------------------------------------------ */
  /* Path D · prefers-reduced-motion: immediate static state             */
  /* ------------------------------------------------------------------ */
  function startStaticAmbient() {
    mode = 'static';
    els.intro.setAttribute('aria-hidden', 'true');
    els.intro.setAttribute('inert', '');
    setUnderlyingInert(false);

    scene = createIntroScene({
      host: els.ambient,
      quality,
      reducedMotion: true,
      staticMode: true,
      startAtFinal: true,
      callbacks: { onContextLost: handleContextLost, onContextRestored: handleContextRestored },
    });

    if (scene) {
      scene.snapToFinal();
      scene.renderStill();
      scene.renderStill(); // second pass: transmission/environment already baked
    } else {
      // No WebGL: static SVG art as background.
      mountFallbackArt();
    }

    body.classList.remove('intro-pending');
    body.classList.add('intro-finished');
  }

  /* ------------------------------------------------------------------ */
  /* Path C · intro skipped: idle ambient only                           */
  /* ------------------------------------------------------------------ */
  function startAmbientOnly() {
    mode = 'ambient';
    els.intro.setAttribute('aria-hidden', 'true');
    els.intro.setAttribute('inert', '');
    setUnderlyingInert(false);
    body.classList.remove('intro-pending');

    scene = createIntroScene({
      host: els.ambient,
      quality,
      reducedMotion: false,
      startAtFinal: true,
      callbacks: { onContextLost: handleContextLost, onContextRestored: handleContextRestored },
    });

    if (scene) {
      scene.snapToFinal();
      scene.start();
    } else {
      mountFallbackArt();
    }

    body.classList.add('intro-finished');
  }

  /* ------------------------------------------------------------------ */
  /* Paths A / B · full intro                                            */
  /* ------------------------------------------------------------------ */
  function startIntro() {
    introActive = true;
    body.classList.add('intro-pending');
    els.intro.removeAttribute('inert');
    els.intro.removeAttribute('aria-hidden');
    setUnderlyingInert(true);
    setMeta();

    const reveals = getReveals();

    scene = createIntroScene({
      host: els.slot,
      quality,
      reducedMotion: false,
      callbacks: { onContextLost: handleContextLost, onContextRestored: handleContextRestored },
    });

    if (scene) {
      mode = 'intro-webgl';
      timeline = buildSceneTimeline({
        scene,
        reveals,
        onComplete: () => settle(),
      });
      // Ready: hide the loading mark and start the crystal sequence.
      els.intro.classList.add('is-ready');
      scene.start();
      timeline.tl.play(0);
    } else {
      mode = 'intro-fallback';
      els.intro.classList.add('is-fallback');
      els.fallback.hidden = false;
      fallbackArt = buildFallbackArt(els.fallbackMount, { count: 18 });
      setMeta('SVG', 18);
      timeline = buildFallbackTimeline({
        art: fallbackArt,
        seamEl: els.fallbackSeam,
        reveals,
        onComplete: () => settle(),
      });
      els.intro.classList.add('is-ready');
      timeline.tl.play(0);
    }

    // The startup animation cannot be skipped (no button, Esc, or click).
    // During the animation, scrolling is locked: prevents jumps if a CTA is pressed.
    els.intro.querySelectorAll('a[href^="#"]').forEach((link) => {
      on(link, 'click', (event) => {
        if (introActive && !finished) event.preventDefault();
      });
    });

    // If the user enables "reduce motion" while the intro is running, leave the intro.
    const onReduceChange = (event) => {
      if (event.matches && introActive) finish({ skipped: true });
    };
    if (typeof reduceQuery.addEventListener === 'function') {
      on(reduceQuery, 'change', onReduceChange);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Startup                                                             */
  /* ------------------------------------------------------------------ */
  if (reducedAtLoad) {
    // reduced-motion: static final state, no overlay.
    els.intro.style.opacity = '0';
    startStaticAmbient();
  } else if (!canAnimate || forceAmbient) {
    // No GSAP or ?intro=off: idle ambient only.
    els.intro.style.opacity = '0';
    startAmbientOnly();
  } else {
    startIntro();
  }

  /* ------------------------------------------------------------------ */
  /* Public API                                                          */
  /* ------------------------------------------------------------------ */
  return {
    get mode() {
      return mode;
    },
    get quality() {
      return quality;
    },
    get active() {
      return introActive;
    },
    /** Current GSAP timeline time (QA / capture synchronization). */
    get time() {
      return timeline?.tl ? timeline.tl.time() : null;
    },
    /** true after the animation completes and before scrolling reveals the portfolio. */
    get settled() {
      return settled;
    },
    /** Progress (0..1) of the scroll-driven fade in the settled state. */
    get progress() {
      return settleCurrent;
    },
    /** QA: freezes the timeline at a specific second (deterministic frames). */
    seek(seconds) {
      if (!timeline?.tl) return false;
      timeline.tl.pause(seconds);
      if (mode === 'intro-webgl' && scene) scene.renderStill();
      return true;
    },
    /** QA: resumes the timeline after a seek(). */
    play() {
      if (timeline?.tl) timeline.tl.play();
    },
    /** Forces the final state (useful for tests/QA or integrations). */
    skip() {
      if (settled) {
        finish({ skipped: true, instant: true });
        return;
      }
      if (introActive && !finished) finish({ skipped: true });
    },
    /** Resumes after a manual pause. */
    resume() {
      if (scene && !reducedAtLoad) scene.start();
    },
    /** Releases everything: scene, timeline, tweens, listeners, and associated DOM. */
    dispose() {
      if (disposed) return;
      disposed = true;
      settled = false;
      leaving = false;
      removeListeners();
      removeSettleListeners();
      removeReturnListeners();
      window.clearTimeout(returnFxTimer);
      stopSettleLoop();
      body.classList.remove('intro-settled');
      els.intro.style.removeProperty('--intro-progress');
      els.intro.style.removeProperty('--intro-text');
      els.intro.style.removeProperty('--intro-veil');
      if (els.hint) els.hint.style.opacity = '';
      if (timeline) {
        try {
          timeline.tl.kill();
        } catch {
          /* noop */
        }
      }
      if (gsap) {
        gsap.killTweensOf(els.intro);
        if (scene) {
          gsap.killTweensOf(scene.state);
          gsap.killTweensOf(scene.state.light);
          gsap.killTweensOf(scene.state.seam);
          gsap.killTweensOf(scene.state.seamUniforms.uIntensity);
          gsap.killTweensOf(scene.state.seamUniforms.uPulse);
          gsap.killTweensOf(scene.state.crackUniforms.uOpacity);
          gsap.killTweensOf(scene.state.crackUniforms.uCrack);
          gsap.killTweensOf(scene.state.crackUniforms.uFlash);
          gsap.killTweensOf(scene.state.crystalUniforms.uRimStrength);
          scene.fragments.forEach((frag) => {
            gsap.killTweensOf(frag);
            gsap.killTweensOf(frag.proxy);
          });
        }
        if (fallbackArt) {
          gsap.killTweensOf(getReveals());
          if (els.fallbackSeam) gsap.killTweensOf(els.fallbackSeam);
          gsap.killTweensOf(fallbackArt.cracks);
          gsap.killTweensOf(fallbackArt.shards.map((s) => s.el));
        }
      }
      if (scene) scene.dispose();
      scene = null;
      fallbackArt = null;
      timeline = null;
    },
  };
}

