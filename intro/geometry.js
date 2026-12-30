/**
 * Fragment geometry: Voronoi polygon → Shape → ExtrudeGeometry
 * with a subtle bevel, centered in Z. Also builds the crack mesh.
 */
import * as THREE from 'three';

/**
 * @param {{points:{x:number,y:number}[], centroid:{x:number,y:number}}} cell
 * @param {{thickness:number, bevel:number, bevelSegments:number}} opts
 */
export function buildFragmentGeometry(cell, { thickness, bevel, bevelSegments }) {
  const { points, centroid } = cell;

  const shape = new THREE.Shape();
  points.forEach((p, i) => {
    const x = p.x - centroid.x;
    const y = p.y - centroid.y;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    steps: 1,
    curveSegments: 1,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: 0,
    bevelSegments,
  });

  // Center in Z so the middle face sits at z = 0.
  geometry.translate(0, 0, -thickness * 0.5);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Hard edges of the fragment (includes bevel cuts). */
export function buildFragmentEdges(geometry, thresholdAngle = 24) {
  return new THREE.EdgesGeometry(geometry, thresholdAngle);
}

/**
 * Crack network ready for LineSegments: position on the z = frontZ plane
 * and aDist attribute (0 = impact, 1 = sheet edge).
 */
export function buildCrackGeometry(segments, frontZ) {
  const positions = new Float32Array(segments.length * 6);
  const dists = new Float32Array(segments.length * 2);

  segments.forEach((seg, i) => {
    const o = i * 6;
    positions[o] = seg.a.x;
    positions[o + 1] = seg.a.y;
    positions[o + 2] = frontZ;
    positions[o + 3] = seg.b.x;
    positions[o + 4] = seg.b.y;
    positions[o + 5] = frontZ;
    dists[i * 2] = seg.dist;
    dists[i * 2 + 1] = seg.dist;
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aDist', new THREE.BufferAttribute(dists, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
