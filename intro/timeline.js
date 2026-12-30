/**
 * GSAP choreography for the "Shattered Glass" sequence.
 *
 *   0.08 – 0.58  #050706 screen → light rig rises to 1
 *   0.12 – 0.62  #00FF75 seam emerges + pulse; radial cracks
 *   0.60         impact (contained flash)
 *   0.64 – 2.00  fracture: fragments separate in Z with contained rotation
 *   1.78 – 2.80  emerald light sweep across bevels + dolly-in
 *   2.38 – 3.59  content fade-in (brand and lede)
 *   ≈ 3.81       end (contentEnd + holdAfterContent) → index.js switches to settled
 */
import { TIMING, CAMERA, MOTION } from './config.js';

/**
 * @param {object} opts
 * @param {object} opts.scene    createIntroScene() instance
 * @param {Element[]} opts.reveals DOM elements with [data-intro-reveal]
 * @param {() => void} opts.onComplete
 */
export function buildSceneTimeline({ scene, reveals, onComplete }) {
  const gsap = window.gsap;
  const { state, fragments } = scene;
  const T = TIMING;
  const M = MOTION;

  scene.reset();
  gsap.set(reveals, { opacity: 0, y: 22 });

  const tl = gsap.timeline({ paused: true, onComplete });

  /* ---------------- 0.0s → 0.4s · #050706 screen (rig off) ---------------- */
  tl.to(state, { rig: 1, duration: 0.5, ease: 'power2.out' }, T.seamStart - 0.04);

  /* ---------------- 0.4s → 1.0s · seam + cracks ---------------- */
  tl.to(state.seam, { width: 1, duration: T.seamGrow, ease: 'expo.out' }, T.seamStart)
    .fromTo(
      state.seamUniforms.uIntensity,
      { value: 0 },
      { value: 1, duration: 0.3, ease: 'power2.out' },
      T.seamStart
    )
    .to(
      state.seamUniforms.uPulse,
      { value: 1, duration: 0.15, ease: 'sine.inOut', yoyo: true, repeat: 1 },
      T.seamStart + 0.26
    )
    // Fragment edges are born with the crack (not earlier).
    .fromTo(
      state,
      { edgeReveal: 0 },
      { edgeReveal: 1, duration: T.crackDur + 0.06, ease: 'power2.out' },
      T.crackStart
    )
    .fromTo(
      state.crackUniforms.uOpacity,
      { value: 0 },
      { value: 1, duration: 0.1, ease: 'none' },
      T.crackStart
    )
    .to(
      state.crackUniforms.uCrack,
      { value: 1.45, duration: T.crackDur, ease: 'power2.inOut' },
      T.crackStart
    );

  /* ---------------- 0.96s · impact (measured flash) ---------------- */
  tl.to(state.seamUniforms.uIntensity, { value: 3.0, duration: 0.07, ease: 'power2.in' }, T.impact)
    .to(state.seam, { width: 1.4, duration: 0.24, ease: 'expo.out' }, T.impact)
    .to(state.seamUniforms.uIntensity, { value: 0, duration: 0.32, ease: 'power2.out' }, T.impact + 0.08)
    .to(state.crackUniforms.uFlash, { value: 1, duration: 0.08, ease: 'power2.out' }, T.impact)
    .to(state.crackUniforms.uFlash, { value: 0.2, duration: 0.55, ease: 'power2.out' }, T.impact + 0.09)
    .to(
      state.crackUniforms.uOpacity,
      { value: 0, duration: 0.45, ease: 'power1.in' },
      T.fracture + 0.28
    );

  /* ---------------- 1.0s → 2.4s · fracture ---------------- */
  fragments.forEach((frag) => {
    const start = T.fracture + 0.02 + frag.dist * T.fractureSpread;
    const duration = T.fractureDur + frag.durJitter;

    // XY plane + rotation: weight, soft start, and soft stop.
    tl.to(
      frag.proxy,
      {
        x: frag.rest.x,
        y: frag.rest.y,
        rx: frag.rest.rx,
        ry: frag.rest.ry,
        rz: frag.rest.rz,
        duration,
        ease: 'power3.inOut',
      },
      start
    )
      // Z with an exponential exit: the fragment "falls" backward and floats.
      .to(
        frag.proxy,
        { z: frag.rest.z, duration: duration * 0.95, ease: 'power3.out' },
        start + 0.04
      )
      // Organic drift: fades in progressively once the fragment is far away.
      .to(frag, { idle: 1, duration: 1.5, ease: 'power2.out' }, T.dollyStart + 0.35 + frag.dist * 0.15);
  });

  /* ---------------- 2.4s → 3.5s · dolly-in + light sweep ---------------- */
  tl.to(state, { camZ: CAMERA.idleZ, duration: T.dollyDur, ease: 'power3.inOut' }, T.dollyStart)
    .to(state, { interact: 1, duration: 1.0, ease: 'power2.out' }, T.dollyStart + 0.95)
    .to(state, { idleOrbit: 1, duration: 0.8, ease: 'power1.out' }, T.dollyStart + T.dollyDur - 0.1)
    .to(
      state.crystalUniforms.uRimStrength,
      { value: M.rimSweep, duration: 0.42, ease: 'sine.out' },
      T.sweepStart
    )
    .to(
      state.crystalUniforms.uRimStrength,
      { value: M.rimIdle, duration: 0.65, ease: 'sine.inOut' },
      T.sweepStart + 0.5
    )
    // Emerald point light sweeping the bevels from right to left.
    .to(
      state.light,
      { x: 4.6, y: 2.0, z: 1.5, intensity: M.lightSweep, duration: 0.5, ease: 'power2.out' },
      T.sweepStart
    )
    .to(
      state.light,
      { x: -3.8, y: 0.4, z: 1.9, duration: 0.58, ease: 'power2.inOut' },
      T.sweepStart + 0.5
    )
    .to(
      state.light,
      { x: 3.1, y: 0, z: 2.2, intensity: M.lightIdle, duration: 0.5, ease: 'power2.inOut' },
      T.sweepStart + 1.08
    );

  // Per-fragment glow ordered by angle: the light "travels" around the crown.
  fragments.forEach((frag) => {
    const start = T.sweepStart + frag.sweepOrder * T.sweepSpread;
    tl.to(frag, { glow: 1, duration: 0.26, ease: 'sine.out' }, start).to(
      frag,
      { glow: frag.glowRest, duration: 0.5, ease: 'sine.inOut' },
      start + 0.26
    );
  });

  /* ---------------- 3.0s → 4.2s · content ---------------- */
  const contentEnd =
    T.contentStart + T.contentStagger * Math.max(0, reveals.length - 1) + T.contentDur;

  tl.to(
    reveals,
    { opacity: 1, y: 0, duration: T.contentDur, ease: 'power3.out', stagger: T.contentStagger },
    T.contentStart
  ).to({}, { duration: T.holdAfterContent }, contentEnd);

  return {
    tl,
    /** Jumps to the final state. Must be called before dissolving the overlay. */
    jumpToEnd() {
      tl.kill();
      scene.snapToFinal();
      gsap.set(reveals, { opacity: 1, y: 0, clearProps: 'transform' });
      scene.renderStill();
    },
  };
}
