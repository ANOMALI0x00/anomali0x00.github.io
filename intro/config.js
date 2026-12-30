/**
 * ANOMALI0x00 — Shattered Glass Intro
 * Central configuration: palette, camera, timings, and quality presets.
 * Changing values here tunes the whole experience without touching scene or timeline.
 */

export const PALETTE = Object.freeze({
  bg: 0x050706,
  darkGreen: 0x0a1710,
  emerald: 0x008f49,
  neon: 0x00ff75,
  white: 0xe8f0eb,
  coldLight: 0xbcd4ff,
});

export const PALETTE_CSS = Object.freeze({
  bg: '#050706',
  darkGreen: '#0a1710',
  emerald: '#008f49',
  neon: '#00ff75',
  white: '#e8f0eb',
});

export const CAMERA = Object.freeze({
  fov: 36,
  near: 0.1,
  far: 60,
  homeZ: 8.6, // initial distance (screen covered by the fracture)
  idleZ: 7.35, // final dolly-in
  lookAtZ: -0.7,
  parallaxX: 0.46,
  parallaxY: -0.3,
});

export const SHEET = Object.freeze({
  overscan: 1.1, // the crystal covers 10% more than the viewport
  thickness: [0.07, 0.135],
  bevel: [0.016, 0.024],
  gap: 0.994, // minimum separation between cells to avoid z-fighting
  minArea: 0.03,
  seed: 0x00a10a1,
});

export const TIMING = Object.freeze({
  // Snappier sequence: the crack appears almost immediately on load.
  seamStart: 0.12,
  seamGrow: 0.5,
  crackStart: 0.24,
  crackDur: 0.42,
  impact: 0.6,
  fracture: 0.64,
  fractureSpread: 0.22,
  fractureDur: 0.95,
  dollyStart: 1.8,
  dollyDur: 1.0,
  sweepStart: 1.78,
  sweepSpread: 0.5,
  contentStart: 2.38,
  contentStagger: 0.065,
  contentDur: 0.82,
  holdAfterContent: 0.22,
  dissolve: 0.65,
});

export const MOTION = Object.freeze({
  restRadius: [0.92, 1.22], // rest radius as a fraction of the semi-axis (leaves the center clear)
  restDepth: [0.2, 3.2], // negative z: fragments end up behind the content
  restTilt: { x: 0.42, y: 0.42, z: 0.16 },
  glowBase: 0.2,
  glowRest: [0.24, 0.4],
  rimIdle: 0.32,
  rimSweep: 1.15,
  lightIdle: 10,
  lightSweep: 24,
  repulsionRadius: 0.2, // in viewport heights
  repulsionStrength: 0.17,
  driftAmp: [0.05, 0.12],
});

const PRESETS = {
  low: { fragments: 16, dprCap: 1.2, antialias: false, transmission: false, bevelSegments: 1 },
  medium: { fragments: 22, dprCap: 1.5, antialias: true, transmission: false, bevelSegments: 1 },
  high: { fragments: 30, dprCap: 2, antialias: true, transmission: true, bevelSegments: 2 },
};

/**
 * Capability heuristic: logical cores, memory, touch pointer, and actual renderer.
 * Software renderers (SwiftShader, llvmpipe) always downgrade to "low".
 */
export function detectQuality(forceTier = null) {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : false;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(ua);
  const shortSide = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 1080;
  const mobile = mobileUA || (coarse && shortSide < 820);
  const cores = nav.hardwareConcurrency || 4;
  const memory = nav.deviceMemory || 4;

  let gpu = '';
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch {
    /* detection is best-effort */
  }

  const software = /swiftshader|llvmpipe|software|basic render/i.test(gpu);

  let tier = 'high';
  if (software || cores <= 2 || memory <= 2) tier = 'low';
  else if (mobile || cores <= 4 || memory <= 4) tier = 'medium';

  // Manual override for QA only (`?introQuality=high|medium|low`).
  if (forceTier && Object.prototype.hasOwnProperty.call(PRESETS, forceTier)) tier = forceTier;

  return {
    ...PRESETS[tier],
    tier,
    mobile,
    coarse,
    cores,
    memory,
    gpu,
  };
}
