/**
 * Three.js scene for the "Shattered Glass" intro.
 * Built once and controlled from timeline.js (GSAP) + its own loop.
 *
 * Public API:
 *   scene.canvas, scene.state, scene.fragments
 *   scene.start(), scene.stop(), scene.renderStill()
 *   scene.snapToFinal()
 *   scene.reset()
 *   scene.dispose()
 */
import * as THREE from 'three';
import { PALETTE, CAMERA, SHEET, MOTION } from './config.js';
import { generateVoronoiCells, mulberry32 } from './voronoi.js';
import { buildFragmentGeometry, buildFragmentEdges, buildCrackGeometry } from './geometry.js';
import {
  createProceduralEnvironment,
  createCrystalUniforms,
  createCrystalMaterial,
  createEdgeMaterial,
  createCrackMaterial,
  createSeamMaterial,
} from './materials.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * @param {object} opts
 * @param {HTMLElement} opts.host            container that holds the canvas
 * @param {object} opts.quality              preset from detectQuality()
 * @param {boolean} opts.reducedMotion
 * @param {boolean} opts.staticMode          true → no rAF loop (render on demand only)
 * @param {{onContextLost?:Function,onContextRestored?:Function}} [opts.callbacks]
 */
export function createIntroScene({
  host,
  quality,
  reducedMotion = false,
  staticMode = false,
  startAtFinal = false,
  callbacks = {},
}) {
  /* ------------------------------------------------------------------ */
  /* Renderer                                                            */
  /* ------------------------------------------------------------------ */
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: quality.antialias,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    return null;
  }

  let disposed = false; // declared early: resize()/renderStill() may run during construction
  const canvas = renderer.domElement;
  canvas.className = 'intro-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  let pixelRatio = Math.min(window.devicePixelRatio || 1, quality.dprCap);
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(PALETTE.bg, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  /* ------------------------------------------------------------------ */
  /* Scene, camera, lights                                               */
  /* ------------------------------------------------------------------ */
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA.far);
  camera.position.set(0, 0, CAMERA.homeZ);

  // Three.js r188 (vendor): `scene.environmentIntensity` has existed since r163.
  const { texture: envTexture, target: envTarget } = createProceduralEnvironment(renderer);
  scene.environment = envTexture;

  const coldKey = new THREE.DirectionalLight(PALETTE.coldLight, 1.15);
  coldKey.position.set(-4.5, 5.5, 7);
  scene.add(coldKey);

  const sweepLight = new THREE.PointLight(PALETTE.neon, 0, 26, 2);
  sweepLight.position.set(0, 0, 2.2);
  scene.add(sweepLight);

  /* ------------------------------------------------------------------ */
  /* Crystal sheet (Voronoi geometry)                                    */
  /* ------------------------------------------------------------------ */
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(CAMERA.fov * 0.5));
  const baseHalfH = CAMERA.homeZ * tanHalfFov * SHEET.overscan;
  const initialAspect = Math.max(0.35, window.innerWidth / Math.max(1, window.innerHeight));
  const baseHalfW = baseHalfH * initialAspect;

  const sheet = new THREE.Group();
  scene.add(sheet);

  const crystalUniforms = createCrystalUniforms();
  const bodyMaterial = createCrystalMaterial({ quality, uniforms: crystalUniforms });

  const { cells, segments } = generateVoronoiCells({
    halfW: baseHalfW,
    halfH: baseHalfH,
    count: quality.fragments,
    seed: SHEET.seed,
    minArea: SHEET.minArea,
    gap: SHEET.gap,
  });

  const rand = mulberry32((SHEET.seed ^ 0x9e3779b9) >>> 0);
  const cEmerald = new THREE.Color(PALETTE.emerald);
  // The sweep peak exceeds 1.0 in linear space: the edge "burns" to neon without filling faces.
  const cNeon = new THREE.Color(PALETTE.neon).multiplyScalar(1.45);

  const frontZ = 0.11;
  const fragments = [];

  cells.forEach((cell, index) => {
    const thickness = SHEET.thickness[0] + rand() * (SHEET.thickness[1] - SHEET.thickness[0]);
    const bevel = SHEET.bevel[0] + rand() * (SHEET.bevel[1] - SHEET.bevel[0]);

    const bodyGeometry = buildFragmentGeometry(cell, {
      thickness,
      bevel,
      bevelSegments: quality.bevelSegments,
    });
    const edgeGeometry = buildFragmentEdges(bodyGeometry, 24);
    const edgeMaterial = createEdgeMaterial();

    const mesh = new THREE.Mesh(bodyGeometry, bodyMaterial);
    mesh.position.set(cell.centroid.x, cell.centroid.y, 0);

    const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    edges.renderOrder = 2;
    mesh.add(edges);

    sheet.add(mesh);

    /* -------- rest position: ring around the reading area -------- */
    const nfx = cell.centroid.x / baseHalfW;
    const nfy = cell.centroid.y / baseHalfH;
    const centred = Math.hypot(nfx, nfy) < 0.16;
    const angle = centred
      ? rand() * TAU
      : Math.atan2(nfy, nfx) + (rand() - 0.5) * 0.55;
    const radius = MOTION.restRadius[0] + rand() * (MOTION.restRadius[1] - MOTION.restRadius[0]);
    const restZ = -(MOTION.restDepth[0] + rand() * (MOTION.restDepth[1] - MOTION.restDepth[0]));

    const rest = {
      x: Math.cos(angle) * radius * baseHalfW,
      y: Math.sin(angle) * radius * baseHalfH,
      z: restZ,
      rx: (rand() - 0.5) * 2 * MOTION.restTilt.x,
      ry: (rand() - 0.5) * 2 * MOTION.restTilt.y,
      rz: (rand() - 0.5) * 2 * MOTION.restTilt.z,
    };

    const amp = MOTION.driftAmp[0] + rand() * (MOTION.driftAmp[1] - MOTION.driftAmp[0]);

    fragments.push({
      index,
      mesh,
      edges,
      edgeGeometry,
      edgeMaterial,
      bodyGeometry,
      origin: { x: cell.centroid.x, y: cell.centroid.y },
      // Values animated by GSAP (choreographed position/rotation).
      proxy: { x: cell.centroid.x, y: cell.centroid.y, z: 0, rx: 0, ry: 0, rz: 0 },
      rest,
      glow: MOTION.glowBase,
      glowRest: MOTION.glowRest[0] + rand() * (MOTION.glowRest[1] - MOTION.glowRest[0]),
      idle: 0,
      dist: cell.dist,
      durJitter: rand() * 0.22,
      sweepOrder: 0,
      drift: {
        ax: amp * (0.6 + rand() * 0.6),
        ay: amp * (0.45 + rand() * 0.5),
        az: amp * (0.8 + rand() * 0.9),
        wx: 0.1 + rand() * 0.15,
        wy: 0.09 + rand() * 0.15,
        wz: 0.07 + rand() * 0.1,
        px: rand() * TAU,
        py: rand() * TAU,
        pz: rand() * TAU,
        rotX: (rand() - 0.5) * 0.12,
        rotY: (rand() - 0.5) * 0.12,
        rotZ: 0.03 + rand() * 0.035,
        rwx: 0.06 + rand() * 0.07,
        rwy: 0.05 + rand() * 0.07,
        rwz: 0.07 + rand() * 0.06,
        rpx: rand() * TAU,
        rpy: rand() * TAU,
        rpz: rand() * TAU,
      },
      rep: { x: 0, y: 0, z: 0 },
    });
  });

  // Light sweep order: by angle relative to the center (continuous travel).
  [...fragments]
    .sort((a, b) => Math.atan2(a.rest.y, a.rest.x) - Math.atan2(b.rest.y, b.rest.x))
    .forEach((frag, order) => {
      frag.sweepOrder = fragments.length > 1 ? order / (fragments.length - 1) : 0;
    });

  /* ------------------------------------------------------------------ */
  /* Crack network + center line                                         */
  /* ------------------------------------------------------------------ */
  const crackGeometry = buildCrackGeometry(segments, frontZ);
  const crackMaterial = createCrackMaterial();
  const crackUniforms = crackMaterial.uniforms;
  const cracks = new THREE.LineSegments(crackGeometry, crackMaterial);
  cracks.frustumCulled = false;
  cracks.renderOrder = 3;
  sheet.add(cracks);

  const seamGeometry = new THREE.PlaneGeometry(1, 1);
  const seamMaterial = createSeamMaterial();
  const seamUniforms = seamMaterial.uniforms;
  const seamMesh = new THREE.Mesh(seamGeometry, seamMaterial);
  seamMesh.position.set(0, 0, 0.24);
  seamMesh.frustumCulled = false;
  seamMesh.renderOrder = 4;
  scene.add(seamMesh);

  /* ------------------------------------------------------------------ */
  /* Animatable state                                                    */
  /* ------------------------------------------------------------------ */
  let seamWidthBase = Math.min(baseHalfW * 2 * 0.6, 9.2);
  const SEAM_HEIGHT = 0.15;

  const state = {
    camZ: CAMERA.homeZ,
    interact: 0,
    idleOrbit: 0,
    edgeReveal: 0, // 0 = hidden edges (only cracks are visible while revealing)
    rig: 0, // 0..1 light/environment intensity (allows a pure #050706 start)
    seam: { width: 0 }, // 0..1.35
    light: { x: 0, y: 0, z: 2.2, intensity: 0 },
    seamUniforms,
    crackUniforms,
    crystalUniforms,
  };

  /* ------------------------------------------------------------------ */
  /* Pointer                                                             */
  /* ------------------------------------------------------------------ */
  const pointer = { tx: 0, ty: 0, x: 0, y: 0, active: false };
  const coarse = Boolean(quality.coarse);
  const pointerEnabled = !coarse && !reducedMotion;

  function onPointerMove(event) {
    if (event.pointerType === 'touch') return;
    pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = -((event.clientY / window.innerHeight) * 2 - 1);
    pointer.active = true;
  }
  function onPointerReset() {
    pointer.tx = 0;
    pointer.ty = 0;
    pointer.active = false;
  }

  /* ------------------------------------------------------------------ */
  /* Resize                                                              */
  /* ------------------------------------------------------------------ */
  let width = Math.max(1, window.innerWidth);
  let height = Math.max(1, window.innerHeight);

  function resize() {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    const aspect = width / height;

    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    // Scale the sheet to keep covering the viewport (without regenerating cells).
    const halfH = CAMERA.homeZ * tanHalfFov * SHEET.overscan;
    const halfW = halfH * aspect;
    sheet.scale.set(halfW / baseHalfW, halfH / baseHalfH, 1);

    seamWidthBase = Math.min(halfW * 2 * 0.6, 9.2);
    seamMesh.scale.y = SEAM_HEIGHT * (halfH / baseHalfH);

    pixelRatio = Math.min(window.devicePixelRatio || 1, quality.dprCap) * dprScale;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);

    if (!running) renderStill();
  }

  /* ------------------------------------------------------------------ */
  /* Render loop                                                         */
  /* ------------------------------------------------------------------ */
  let running = false;
  let wantRunning = false;
  let rafId = 0;
  let lastTime = 0;
  let dprScale = 1;
  let slowWindows = 0;
  let frameCount = 0;
  let frameAccum = 0;

  const lookTarget = new THREE.Vector3(0, 0, CAMERA.lookAtZ);

  function updateScene(dt, now) {
    const t = now / 1000;

    // --- smoothed pointer (inertia) ---
    if (pointerEnabled && dt > 0) {
      const k = 1 - Math.exp(-dt * 5.5);
      pointer.x += (pointer.tx - pointer.x) * k;
      pointer.y += (pointer.ty - pointer.y) * k;
    }

    // --- camera: dolly + parallax ---
    const interact = state.interact;
    camera.position.x = pointer.x * CAMERA.parallaxX * interact;
    camera.position.y = pointer.y * CAMERA.parallaxY * interact;
    camera.position.z = state.camZ;
    camera.lookAt(lookTarget);

    // --- light rig: 0 at start (#050706 screen) → 1 when the seam emerges ---
    const rig = state.rig;
    coldKey.intensity = 1.15 * rig;
    scene.environmentIntensity = rig;

    // --- sweep light: timeline + idle orbit ---
    if (state.idleOrbit > 0.001) {
      const ox = Math.cos(t * 0.2) * 3.5;
      const oy = Math.sin(t * 0.27) * 1.1;
      const oz = 2.2 + Math.sin(t * 0.13) * 0.5;
      const oi = MOTION.lightIdle + Math.sin(t * 0.55) * 2.2;
      const k = Math.min(1, state.idleOrbit);
      state.light.x += (ox - state.light.x) * k;
      state.light.y += (oy - state.light.y) * k;
      state.light.z += (oz - state.light.z) * k;
      state.light.intensity += (oi - state.light.intensity) * k;
    }
    sweepLight.position.set(state.light.x, state.light.y, state.light.z);
    sweepLight.intensity = Math.max(0, state.light.intensity);

    // --- seam ---
    seamMesh.scale.x = Math.max(0.0001, state.seam.width * seamWidthBase);
    seamMesh.visible = seamUniforms.uIntensity.value > 0.002;

    // --- fragments ---
    const aspect = camera.aspect;
    const repRadius = MOTION.repulsionRadius;
    const repEnabled = pointerEnabled && pointer.active && interact > 0.05;
    const repK = dt > 0 ? 1 - Math.exp(-dt * 7) : 1;
    const edgeReveal = state.edgeReveal;
    const edgesVisible = edgeReveal > 0.002;

    for (let i = 0; i < fragments.length; i += 1) {
      const frag = fragments[i];
      const p = frag.proxy;
      const d = frag.drift;
      const idle = frag.idle;

      const driftX = Math.sin(t * d.wx + d.px) * d.ax * idle;
      const driftY = Math.cos(t * d.wy + d.py) * d.ay * idle;
      const driftZ = Math.sin(t * d.wz + d.pz) * d.az * idle;

      // Subtle repulsion around the cursor (NDC coordinates → world).
      let trx = 0;
      let tryy = 0;
      let trz = 0;
      if (repEnabled) {
        const wx = p.x + driftX;
        const wy = p.y + driftY;
        const wz = p.z + driftZ;
        const camDist = Math.max(0.5, camera.position.z - wz);
        const halfHAt = camDist * tanHalfFov;
        const halfWAt = halfHAt * aspect;
        const ndcX = wx / halfWAt;
        const ndcY = wy / halfHAt;
        const dx = (ndcX - pointer.x) * aspect;
        const dy = ndcY - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < repRadius && dist > 1e-4) {
          const influence = 1 - smoothstep(repRadius * 0.3, repRadius, dist);
          const push = influence * Math.min(1, interact) * MOTION.repulsionStrength;
          trx = (dx / dist) * push * halfHAt;
          tryy = (dy / dist) * push * halfHAt;
          trz = influence * 0.5;
        }
      }
      frag.rep.x += (trx - frag.rep.x) * repK;
      frag.rep.y += (tryy - frag.rep.y) * repK;
      frag.rep.z += (trz - frag.rep.z) * repK;

      frag.mesh.position.set(p.x + driftX + frag.rep.x, p.y + driftY + frag.rep.y, p.z + driftZ + frag.rep.z);
      frag.mesh.rotation.set(
        p.rx + d.rotX * Math.sin(t * d.rwx + d.rpx) * idle,
        p.ry + d.rotY * Math.sin(t * d.rwy + d.rpy) * idle,
        p.rz + Math.sin(t * d.rwz + d.rpz) * d.rotZ * idle
      );

      // Edge glow: emerald → neon only at the sweep peak.
      // Before the fracture, edges are hidden: the crack draws them.
      frag.edges.visible = edgesVisible;
      if (edgesVisible) {
        const glow = clamp(frag.glow, 0, 1);
        frag.edgeMaterial.color.copy(cEmerald).lerp(cNeon, glow * glow);
        frag.edgeMaterial.opacity = (0.2 + 0.8 * glow) * edgeReveal;
      }
    }
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);

    const rawDt = (now - lastTime) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    lastTime = now;

    // FPS monitor: lowers internal resolution if the device cannot hold 60.
    if (dt > 0 && dt < 0.25) {
      frameCount += 1;
      frameAccum += rawDt;
      if (frameCount >= 75) {
        const avg = frameAccum / frameCount;
        frameCount = 0;
        frameAccum = 0;
        if (avg > 0.024) slowWindows += 1;
        else slowWindows = 0;
        if (slowWindows >= 2 && dprScale > 0.55) {
          dprScale = Math.max(0.55, dprScale - 0.2);
          slowWindows = 0;
          resize();
        }
      }
    }

    updateScene(dt, now);
    renderer.render(scene, camera);
  }

  function start() {
    if (reducedMotion || staticMode) {
      renderStill();
      return;
    }
    if (contextLost) {
      wantRunning = true;
      return;
    }
    wantRunning = true;
    if (running || document.hidden) return;
    running = true;
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    wantRunning = false;
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  /** Stops the loop but remembers it must resume when returning to the tab. */
  function pauseForVisibility(paused) {
    if (paused) {
      if (running) {
        running = false;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      }
    } else if (wantRunning && !running) {
      running = true;
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  function renderStill() {
    if (contextLost || disposed) return;
    updateScene(0, performance.now());
    renderer.render(scene, camera);
  }

  /* ------------------------------------------------------------------ */
  /* Choreographed states                                                */
  /* ------------------------------------------------------------------ */

  /** Initial sequence state (dark screen, no cracks). */
  function reset() {
    state.camZ = CAMERA.homeZ;
    state.interact = 0;
    state.idleOrbit = 0;
    state.edgeReveal = 0;
    state.rig = 0;
    state.seam.width = 0;
    state.light.x = 0;
    state.light.y = 0;
    state.light.z = 2.2;
    state.light.intensity = 0;
    seamUniforms.uIntensity.value = 0;
    seamUniforms.uPulse.value = 0;
    crackUniforms.uCrack.value = 0;
    crackUniforms.uFlash.value = 0;
    crackUniforms.uOpacity.value = 0;
    crystalUniforms.uRimStrength.value = 0;
    fragments.forEach((frag) => {
      frag.proxy.x = frag.origin.x;
      frag.proxy.y = frag.origin.y;
      frag.proxy.z = 0;
      frag.proxy.rx = 0;
      frag.proxy.ry = 0;
      frag.proxy.rz = 0;
      frag.glow = MOTION.glowBase;
      frag.idle = 0;
      frag.rep.x = 0;
      frag.rep.y = 0;
      frag.rep.z = 0;
    });
    pointer.x = 0;
    pointer.y = 0;
    pointer.tx = 0;
    pointer.ty = 0;
  }

  /** Final (idle) state: fragments at the edges, camera in, orbital light. */
  function snapToFinal() {
    state.camZ = CAMERA.idleZ;
    state.interact = reducedMotion ? 0 : 1;
    state.idleOrbit = reducedMotion ? 0 : 1;
    state.edgeReveal = 1;
    state.rig = 1;
    state.seam.width = 0;
    state.light.x = 3.1;
    state.light.y = 0;
    state.light.z = 2.2;
    state.light.intensity = MOTION.lightIdle;
    seamUniforms.uIntensity.value = 0;
    seamUniforms.uPulse.value = 0;
    crackUniforms.uCrack.value = 1.45;
    crackUniforms.uFlash.value = 0;
    crackUniforms.uOpacity.value = 0;
    crystalUniforms.uRimStrength.value = MOTION.rimIdle;
    fragments.forEach((frag) => {
      const r = frag.rest;
      frag.proxy.x = r.x;
      frag.proxy.y = r.y;
      frag.proxy.z = r.z;
      frag.proxy.rx = r.rx;
      frag.proxy.ry = r.ry;
      frag.proxy.rz = r.rz;
      frag.glow = frag.glowRest;
      frag.idle = reducedMotion ? 0 : 1;
      frag.rep.x = 0;
      frag.rep.y = 0;
      frag.rep.z = 0;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Listeners                                                           */
  /* ------------------------------------------------------------------ */
  let contextLost = false;

  function onContextLost(event) {
    event.preventDefault();
    contextLost = true;
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    callbacks.onContextLost?.();
  }
  function onContextRestored() {
    contextLost = false;
    callbacks.onContextRestored?.();
    if (wantRunning && !reducedMotion && !staticMode) {
      running = true;
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    } else {
      renderStill();
    }
  }
  function onVisibility() {
    pauseForVisibility(document.hidden);
  }

  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('orientationchange', resize, { passive: true });
  window.addEventListener('blur', onPointerReset, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  if (pointerEnabled) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
  }

  // Initial sizing + starting state (the timeline starts here).
  // startAtFinal: ambient mode (`?intro=off`) or reduced-motion → no initial flash.
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  if (startAtFinal) snapToFinal();
  resize();

  /* ------------------------------------------------------------------ */
  /* Dispose                                                             */
  /* ------------------------------------------------------------------ */
  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();

    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    window.removeEventListener('resize', resize);
    window.removeEventListener('orientationchange', resize);
    window.removeEventListener('blur', onPointerReset);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pointermove', onPointerMove);

    fragments.forEach((frag) => {
      frag.bodyGeometry.dispose();
      frag.edgeGeometry.dispose();
      frag.edgeMaterial.dispose();
      frag.mesh.remove(frag.edges);
      sheet.remove(frag.mesh);
    });
    bodyMaterial.dispose();
    crackGeometry.dispose();
    crackMaterial.dispose();
    seamGeometry.dispose();
    seamMaterial.dispose();
    envTexture.dispose();
    envTarget.dispose();
    scene.environment = null;
    scene.clear();

    renderer.dispose();
    try {
      renderer.forceContextLoss();
    } catch {
      /* some browsers do not expose the extension */
    }
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  return {
    canvas,
    renderer,
    scene,
    camera,
    state,
    fragments,
    get contextLost() {
      return contextLost;
    },
    start,
    stop,
    renderStill,
    reset,
    snapToFinal,
    resize,
    dispose,
  };
}
