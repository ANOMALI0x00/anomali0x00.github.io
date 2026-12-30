/**
 * Fallback without WebGL: the same Voronoi fracture drawn as SVG + CSS,
 * animated with GSAP (or static with prefers-reduced-motion).
 * Does not import Three.js: it works even if the WebGL context fails.
 */
import { PALETTE_CSS, TIMING, MOTION } from './config.js';
import { generateVoronoiCells, mulberry32 } from './voronoi.js';

const NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 1600;
const VIEW_H = 1000;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
  return el;
}

/**
 * Builds the fracture SVG (fragments + cracks) and inserts it into `mount`.
 * @returns {{svg: SVGSVGElement, shards: Array<{el: SVGElement, rest: object, dist: number, sweepOrder: number}>, cracks: SVGLineElement[], crackGroup: SVGGElement}}
 */
export function buildFallbackArt(mount, { count = 18, seed = 0x00a10a1 } = {}) {
  const halfW = CX;
  const halfH = CY;

  const { cells, segments } = generateVoronoiCells({
    halfW,
    halfH,
    count,
    seed,
    minArea: 1500,
    gap: 0.991,
  });
  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);

  const svg = svgEl('svg', {
    class: 'fb-svg',
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    preserveAspectRatio: 'xMidYMid slice',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const defs = svgEl('defs');
  const gradient = svgEl('linearGradient', { id: 'fbGlass', x1: '0', y1: '0', x2: '1', y2: '1' });
  gradient.append(
    svgEl('stop', { offset: '0', 'stop-color': '#10241a' }),
    svgEl('stop', { offset: '0.55', 'stop-color': PALETTE_CSS.darkGreen }),
    svgEl('stop', { offset: '1', 'stop-color': '#060c09' })
  );
  defs.appendChild(gradient);
  svg.appendChild(defs);

  const shardLayer = svgEl('g', { class: 'fb-shards' });
  const crackLayer = svgEl('g', { class: 'fb-cracks' });

  const shards = cells.map((cell) => {
    const { centroid } = cell;
    const points = cell.points
      .map((p) => `${(p.x - centroid.x).toFixed(2)},${(p.y - centroid.y).toFixed(2)}`)
      .join(' ');

    // `centroid` is in centered coordinates (0,0 = fracture center);
    // the SVG uses a viewBox 0..1600 × 0..1000, so shift it.
    const ax = CX + centroid.x;
    const ay = CY + centroid.y;

    const el = svgEl('polygon', {
      class: 'fb-shard',
      points,
      fill: 'url(#fbGlass)',
      stroke: PALETTE_CSS.emerald,
      'stroke-width': '1.25',
      'stroke-linejoin': 'round',
      'vector-effect': 'non-scaling-stroke',
      transform: `translate(${ax.toFixed(2)} ${ay.toFixed(2)})`,
    });
    shardLayer.appendChild(el);

    const nfx = centroid.x / halfW;
    const nfy = centroid.y / halfH;
    const centred = Math.hypot(nfx, nfy) < 0.16;
    const angle = centred ? rand() * Math.PI * 2 : Math.atan2(nfy, nfx) + (rand() - 0.5) * 0.55;
    // The SVG fallback has no perspective: push fragments a bit further out
    // so the central reading area stays just as clean.
    const radius = MOTION.restRadius[0] + 0.08 + rand() * 0.28;
    const restX = CX + Math.cos(angle) * radius * halfW;
    const restY = CY + Math.sin(angle) * radius * halfH;

    return {
      el,
      centroid,
      // Initial position in viewBox coordinates (intact cell).
      start: { x: ax, y: ay },
      dist: clamp(cell.dist, 0, 1),
      jitter: rand(),
      // Absolute rest position in the viewBox.
      rest: {
        x: restX,
        y: restY,
        rotation: (rand() - 0.5) * 0.8,
        scale: 0.72 + rand() * 0.26,
        opacity: 0.42 + rand() * 0.16,
      },
      sweepOrder: 0,
    };
  });

  [...shards]
    .sort((a, b) => Math.atan2(a.centroid.y, a.centroid.x) - Math.atan2(b.centroid.y, b.centroid.x))
    .forEach((shard, order, arr) => {
      shard.sweepOrder = arr.length > 1 ? order / (arr.length - 1) : 0;
    });

  const cracks = segments.slice(0, 120).map((seg) => {
    const length = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y);
    const line = svgEl('line', {
      class: 'fb-crack',
      x1: seg.a.x.toFixed(2),
      y1: seg.a.y.toFixed(2),
      x2: seg.b.x.toFixed(2),
      y2: seg.b.y.toFixed(2),
      stroke: seg.dist > 0.82 ? PALETTE_CSS.neon : PALETTE_CSS.emerald,
      'stroke-width': seg.dist > 0.82 ? '1.1' : '1',
      'vector-effect': 'non-scaling-stroke',
      'stroke-dasharray': length.toFixed(2),
      'stroke-dashoffset': length.toFixed(2),
    });
    line.dataset.dist = String(seg.dist);
    crackLayer.appendChild(line);
    return line;
  });

  svg.append(shardLayer, crackLayer);
  mount.replaceChildren(svg);

  return { svg, shards, cracks, crackGroup: crackLayer };
}

/** Static final state (reduced-motion or post-intro in fallback mode). */
export function applyFallbackFinal(art) {
  const gsap = window.gsap;
  art.cracks.forEach((line) => line.setAttribute('stroke-dashoffset', '0'));
  if (gsap) {
    gsap.set(art.crackGroup, { opacity: 0 });
    art.shards.forEach((shard) => {
      gsap.set(shard.el, {
        x: shard.rest.x,
        y: shard.rest.y,
        rotation: shard.rest.rotation,
        scale: shard.rest.scale,
        opacity: shard.rest.opacity,
      });
    });
  } else {
    art.crackGroup.setAttribute('opacity', '0');
    art.shards.forEach((shard) => {
      const { x, y, rotation, scale, opacity } = shard.rest;
      const deg = (rotation * 180) / Math.PI;
      shard.el.setAttribute('opacity', String(opacity));
      shard.el.setAttribute(
        'transform',
        `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${scale.toFixed(3)})`
      );
    });
  }
}

/**
 * DOM timeline for fallback mode.
 * @param {object} opts
 * @param {ReturnType<typeof buildFallbackArt>} opts.art
 * @param {HTMLElement} opts.seamEl
 * @param {Element[]} opts.reveals
 * @param {() => void} opts.onComplete
 */
export function buildFallbackTimeline({ art, seamEl, reveals, onComplete }) {
  const gsap = window.gsap;
  const T = TIMING;

  gsap.set(reveals, { opacity: 0, y: 22 });
  gsap.set(seamEl, { scaleX: 0, opacity: 0 });
  gsap.set(art.crackGroup, { opacity: 1 });
  art.cracks.forEach((line) => {
    const len = Number(line.getAttribute('stroke-dasharray')) || 0;
    gsap.set(line, { strokeDashoffset: len });
  });
  // Initial state: each fragment at its centroid (the transform attribute already
  // includes translate(cx cy); GSAP reads it as x/y and animates it to the rest position).
  art.shards.forEach((shard) => {
    gsap.set(shard.el, {
      x: shard.start.x,
      y: shard.start.y,
      rotation: 0,
      scale: 1,
      opacity: 1,
    });
  });

  const tl = gsap.timeline({ paused: true, onComplete });

  // seam
  tl.to(seamEl, { scaleX: 1, opacity: 1, duration: T.seamGrow, ease: 'expo.out' }, T.seamStart)
    // cracks
    .to(
      art.cracks,
      { strokeDashoffset: 0, duration: T.crackDur, ease: 'power2.out', stagger: { each: 0.006, from: 'center' } },
      T.crackStart
    )
    // impact
    .to(seamEl, { opacity: 0, scaleX: 1.2, duration: 0.3, ease: 'power2.out' }, T.impact)
    .to(art.cracks, { opacity: 0.35, duration: 0.2, ease: 'power2.out' }, T.impact)
    .to(art.crackGroup, { opacity: 0, duration: 0.45, ease: 'power1.in' }, T.fracture + 0.28);

  // fragments
  art.shards.forEach((shard) => {
    const start = T.fracture + 0.02 + shard.dist * T.fractureSpread;
    const duration = T.fractureDur + shard.jitter * 0.22;
    tl.to(
      shard.el,
      {
        x: shard.rest.x,
        y: shard.rest.y,
        rotation: shard.rest.rotation,
        scale: shard.rest.scale,
        opacity: shard.rest.opacity,
        duration,
        ease: 'power3.inOut',
      },
      start
    );
  });

  // light sweep across edges
  art.shards.forEach((shard) => {
    const start = T.sweepStart + shard.sweepOrder * T.sweepSpread;
    tl.to(
      shard.el,
      { stroke: PALETTE_CSS.neon, opacity: Math.min(1, shard.rest.opacity + 0.35), duration: 0.26, ease: 'sine.out' },
      start
    ).to(
      shard.el,
      { stroke: PALETTE_CSS.emerald, opacity: shard.rest.opacity, duration: 0.55, ease: 'sine.inOut' },
      start + 0.26
    );
  });

  // content
  const contentEnd =
    T.contentStart + T.contentStagger * Math.max(0, reveals.length - 1) + T.contentDur;
  tl.to(
    reveals,
    { opacity: 1, y: 0, duration: T.contentDur, ease: 'power3.out', stagger: T.contentStagger },
    T.contentStart
  ).to({}, { duration: T.holdAfterContent }, contentEnd);

  return {
    tl,
    jumpToEnd() {
      tl.kill();
      gsap.set(reveals, { opacity: 1, y: 0, clearProps: 'transform' });
      gsap.set(seamEl, { opacity: 0 });
      gsap.set(art.crackGroup, { opacity: 0 });
      art.shards.forEach((shard) => {
        gsap.set(shard.el, {
          x: shard.rest.x,
          y: shard.rest.y,
          rotation: shard.rest.rotation,
          scale: shard.rest.scale,
          opacity: shard.rest.opacity,
          stroke: PALETTE_CSS.emerald,
        });
      });
    },
  };
}
