/**
 * Procedural Voronoi (no dependencies): partitions a rectangle into convex
 * cells by half-plane clipping (Sutherland–Hodgman).
 * Seed points concentrate near the impact center.
 */

/** Deterministic PRNG so the fracture is identical on every load. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Clips a convex polygon against the half-plane nx*x + ny*y <= d. */
function clipPolygon(points, nx, ny, d) {
  const out = [];
  const len = points.length;
  for (let i = 0; i < len; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % len];
    const da = nx * a.x + ny * a.y - d;
    const db = nx * b.x + ny * b.y - d;
    const aIn = da <= 0;
    const bIn = db <= 0;

    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function polygonCentroid(points) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area) < 1e-9) return { x: 0, y: 0 };
  area *= 0.5;
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

/**
 * @param {object} opts
 * @param {number} opts.halfW  rectangle half-width (world units)
 * @param {number} opts.halfH  rectangle half-height
 * @param {number} opts.count  target number of cells
 * @param {number} opts.seed   PRNG seed
 * @param {number} [opts.minArea]
 * @param {number} [opts.gap]  shrink factor toward the centroid
 * @returns {{cells: Array<{points:{x:number,y:number}[], centroid:{x:number,y:number}, area:number, dist:number}>, segments: Array<{a:{x:number,y:number}, b:{x:number,y:number}, dist:number}>, maxDist:number, rand:() => number}}
 */
export function generateVoronoiCells({
  halfW,
  halfH,
  count,
  seed = 1,
  minArea = 0.03,
  gap = 0.995,
}) {
  const rand = mulberry32(seed);
  const sites = [];

  // Seeds with radially increasing density toward the center (|u|^1.25).
  for (let i = 0; i < count; i += 1) {
    const u = rand() * 2 - 1;
    const v = rand() * 2 - 1;
    const x = Math.sign(u) * Math.pow(Math.abs(u), 1.22) * halfW * 0.94;
    const y = Math.sign(v) * Math.pow(Math.abs(v), 1.22) * halfH * 0.94;
    sites.push({ x, y });
  }

  const maxDist = Math.hypot(halfW, halfH);
  const cells = [];

  for (let i = 0; i < sites.length; i += 1) {
    const si = sites[i];
    let poly = [
      { x: -halfW, y: -halfH },
      { x: halfW, y: -halfH },
      { x: halfW, y: halfH },
      { x: -halfW, y: halfH },
    ];

    for (let j = 0; j < sites.length && poly.length >= 3; j += 1) {
      if (j === i) continue;
      const sj = sites[j];
      const nx = sj.x - si.x;
      const ny = sj.y - si.y;
      const d = nx * ((si.x + sj.x) * 0.5) + ny * ((si.y + sj.y) * 0.5);
      poly = clipPolygon(poly, nx, ny, d);
    }

    if (poly.length < 3) continue;

    const rawArea = polygonArea(poly);
    if (rawArea < minArea) continue;

    const centroid = polygonCentroid(poly);

    // Minimal shrink toward the centroid: avoids coplanar faces z-fighting
    // and leaves a thin crack that the fracture line later lights up.
    const points = poly.map((p) => ({
      x: centroid.x + (p.x - centroid.x) * gap,
      y: centroid.y + (p.y - centroid.y) * gap,
    }));

    cells.push({
      points,
      rawPoints: poly,
      centroid,
      area: rawArea,
      dist: Math.min(1, Math.hypot(centroid.x, centroid.y) / maxDist),
    });
  }

  // Unique segments of the fracture network (for the crack layer).
  const segments = [];
  const seen = new Set();
  // Coarser quantization (0.01): corners clipped by two neighboring cells
  // may differ by ~1e-3 due to floating-point error; this prevents duplicate cracks.
  const quant = (n) => Math.round(n * 100);
  for (const cell of cells) {
    const pts = cell.rawPoints;
    for (let k = 0; k < pts.length; k += 1) {
      const a = pts[k];
      const b = pts[(k + 1) % pts.length];
      const ka = `${quant(a.x)},${quant(a.y)}`;
      const kb = `${quant(b.x)},${quant(b.y)}`;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      segments.push({ a, b, dist: Math.min(1, Math.hypot(mx, my) / maxDist) });
    }
  }

  return { cells, segments, maxDist, rand };
}
