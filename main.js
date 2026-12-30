/**
 * Main module for the ANOMALI0x00 portfolio/CV.
 * - Content and rendering live in render.js (source: portfolio-data.json).
 * - The equivalent static HTML is the fallback if fetch fails (file://, no JS, network error).
 * - No external dependencies and no invented data: whatever is missing from the JSON is not rendered.
 */
import { initScrollReveal, loadPortfolioData } from './render.js';

/* ==========================================================================
   1. "SHATTERED GLASS" CINEMATIC INTRO (lazy-loaded and isolated)
   ========================================================================== */
function initIntro() {
  // The intro module is independent: if it fails (network, WebGL, missing vendor),
  // the portfolio remains usable and visible without any overlay.
  import('./intro/index.js')
    .then(({ initIntroExperience }) => {
      window.ANOMALI_INTRO = initIntroExperience();
    })
    .catch((error) => {
      // Defensive recovery: if the intro fails midway through startup, the
      // portfolio must stay visible and usable (never trapped under the overlay).
      console.warn('[ANOMALI0x00] Intro unavailable; showing the portfolio directly.', error);
      document.body.classList.remove('intro-pending');
      document.body.classList.add('intro-finished');
      const overlay = document.getElementById('intro');
      if (overlay) {
        overlay.style.display = 'none';
        overlay.setAttribute('aria-hidden', 'true');
      }
      document
        .querySelectorAll('.site-header, #main-content')
        .forEach((node) => {
          node.removeAttribute('inert');
          node.removeAttribute('aria-hidden');
        });
    });
}

/* ==========================================================================
   HERO AVATAR TILT (fine pointers only, disabled with reduced motion)
   ========================================================================== */
function initAvatarTilt() {
  const card = document.querySelector('.hero-avatar-card');
  const stage = card?.querySelector('.hero-avatar-stage');
  if (!card || !stage) return;

  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const MAX_TILT = 7;
  const EASE = 0.16;

  let targetX = 0;
  let targetY = 0;
  let currentX = 0;
  let currentY = 0;
  let targetGlowX = 0;
  let targetGlowY = 0;
  let currentGlowX = 0;
  let currentGlowY = 0;
  let rafId = 0;

  const canAnimate = () => finePointer.matches && !reducedMotion.matches;

  const render = () => {
    currentX += (targetX - currentX) * EASE;
    currentY += (targetY - currentY) * EASE;
    currentGlowX += (targetGlowX - currentGlowX) * EASE;
    currentGlowY += (targetGlowY - currentGlowY) * EASE;

    stage.style.setProperty('--tilt-x', `${currentX.toFixed(3)}deg`);
    stage.style.setProperty('--tilt-y', `${currentY.toFixed(3)}deg`);
    stage.style.setProperty('--glow-x', `${currentGlowX.toFixed(2)}px`);
    stage.style.setProperty('--glow-y', `${currentGlowY.toFixed(2)}px`);

    const settled =
      Math.abs(targetX - currentX) < 0.01 &&
      Math.abs(targetY - currentY) < 0.01 &&
      Math.abs(targetGlowX - currentGlowX) < 0.05 &&
      Math.abs(targetGlowY - currentGlowY) < 0.05;

    if (settled) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(render);
  };

  const schedule = () => {
    if (!rafId) rafId = requestAnimationFrame(render);
  };

  const reset = () => {
    targetX = 0;
    targetY = 0;
    targetGlowX = 0;
    targetGlowY = 0;
    card.style.setProperty('--sheen-shift', '0px');
    schedule();
  };

  card.addEventListener('pointermove', (event) => {
    if (!canAnimate() || event.pointerType === 'touch') return;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;

    targetY = nx * MAX_TILT * 2;
    targetX = -ny * MAX_TILT * 2;
    targetGlowX = nx * 18;
    targetGlowY = ny * 18;
    card.style.setProperty('--sheen-shift', `${(nx * -24).toFixed(2)}px`);
    schedule();
  });

  card.addEventListener('pointerleave', reset);
  card.addEventListener('pointercancel', reset);
  card.addEventListener('blur', reset);

  const onPreferenceChange = () => {
    if (!canAnimate()) reset();
  };
  finePointer.addEventListener?.('change', onPreferenceChange);
  reducedMotion.addEventListener?.('change', onPreferenceChange);
}

/* ==========================================================================
   INITIALIZATION
   ========================================================================== */
document.addEventListener('DOMContentLoaded', () => {
  // The intro always starts at the top (without restoring the browser scroll position).
  const html = document.documentElement;
  const prevBehavior = html.style.scrollBehavior;
  html.style.scrollBehavior = 'auto';
  try {
    window.scrollTo(0, 0);
  } catch {
    /* noop */
  }
  html.style.scrollBehavior = prevBehavior;

  initScrollReveal();
  initAvatarTilt();
  initIntro();
  loadPortfolioData();
});
