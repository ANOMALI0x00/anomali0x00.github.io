/**
 * Crystal materials and procedural environment.
 * - Body: dark MeshPhysicalMaterial + injected Fresnel rim (emerald).
 * - Edges: per-fragment additive LineBasicMaterial (emerald → neon based on "glow").
 * - Crack: radial ShaderMaterial revealed outward from the impact center.
 * - Seam: thin center line with an additive shader.
 * - Environment: PMREM generated from emissive panels (no external HDR).
 */
import * as THREE from 'three';
import { PALETTE } from './config.js';

/* -------------------------------------------------------------------------- */
/* Procedural environment                                                     */
/* -------------------------------------------------------------------------- */

export function createProceduralEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(PALETTE.bg);

  const disposables = [];

  const addPanel = (hex, intensity, position, scale, rotation) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.rotation.set(...rotation);
    envScene.add(mesh);
    disposables.push(geometry, material);
  };

  // Inverted box: very faint dark-green ambient fill.
  const shellGeo = new THREE.BoxGeometry(36, 36, 36);
  const shellMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(PALETTE.darkGreen).multiplyScalar(1.7),
    side: THREE.BackSide,
    toneMapped: false,
  });
  envScene.add(new THREE.Mesh(shellGeo, shellMat));
  disposables.push(shellGeo, shellMat);

  // Upper-left emerald strip (main bevel reflections).
  addPanel(PALETTE.emerald, 5.2, [-8, 7, -2], [14, 1.9, 1], [0.35, 0.5, 0.42]);
  // Vertical neon hairline on the right: thin, localized glint.
  addPanel(PALETTE.neon, 5.5, [9, 5.5, -4], [0.45, 9, 1], [0.2, -0.62, -0.32]);
  // Cool/neutral ceiling: gives volume to the upper faces.
  addPanel(0xa9c4bd, 1.5, [0, 13, 1], [14, 3.2, 1], [Math.PI / 2, 0, 0]);
  // Dim emerald floor.
  addPanel(PALETTE.emerald, 1.7, [0, -11, -3], [16, 3, 1], [-Math.PI / 2.2, 0, 0]);
  // Very low cool front fill.
  addPanel(PALETTE.coldLight, 0.9, [-11, 1.5, 7], [5, 8, 1], [0, Math.PI / 2.3, 0]);

  const target = pmrem.fromScene(envScene, 0.035);
  const texture = target.texture;

  // PMREM: the render target is already baked; release the temporary scene.
  disposables.forEach((item) => item.dispose());
  pmrem.dispose();

  // The caller must release both: `texture.dispose()` does not free the framebuffer.
  return { texture, target };
}

/* -------------------------------------------------------------------------- */
/* Crystal body                                                               */
/* -------------------------------------------------------------------------- */

export function createCrystalUniforms() {
  return {
    uRimColor: { value: new THREE.Color(PALETTE.emerald) },
    uRimStrength: { value: 0.0 },
  };
}

export function createCrystalMaterial({ quality, uniforms }) {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(PALETTE.darkGreen),
    roughness: 0.2,
    metalness: 0.15,
    clearcoat: 0.85,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.15,
    ior: 1.5,
    emissive: new THREE.Color(0x000000),
    transparent: !quality.transmission,
    opacity: quality.transmission ? 1 : 0.9,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  if (quality.transmission) {
    // High tier only: real transmission (one extra scene pass in Three).
    material.transmission = 0.5;
    material.thickness = 0.45;
    material.attenuationColor = new THREE.Color(PALETTE.emerald);
    material.attenuationDistance = 1.4;
  }

  // Fresnel rim: outlines the silhouette in emerald without lightening the fill.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = uniforms.uRimColor;
    shader.uniforms.uRimStrength = uniforms.uRimStrength;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRimColor;
        uniform float uRimStrength;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float introRim = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 2.7);
        totalEmissiveRadiance += uRimColor * introRim * uRimStrength;`
      );
  };
  material.customProgramCacheKey = () => 'anomali0x00-crystal-v1';

  return material;
}

/* -------------------------------------------------------------------------- */
/* Lit edges                                                                  */
/* -------------------------------------------------------------------------- */

export function createEdgeMaterial() {
  return new THREE.LineBasicMaterial({
    color: new THREE.Color(PALETTE.emerald),
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
}

/* -------------------------------------------------------------------------- */
/* Crack network (radial reveal from impact)                                  */
/* -------------------------------------------------------------------------- */

export function createCrackMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCrack: { value: 0.0 },
      uFlash: { value: 0.0 },
      uOpacity: { value: 0.0 },
      uColorBase: { value: new THREE.Color(PALETTE.emerald) },
      uColorHot: { value: new THREE.Color(PALETTE.neon) },
    },
    vertexShader: /* glsl */ `
      attribute float aDist;
      varying float vDist;
      void main() {
        vDist = aDist;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCrack;
      uniform float uFlash;
      uniform float uOpacity;
      uniform vec3 uColorBase;
      uniform vec3 uColorHot;
      varying float vDist;
      void main() {
        float reveal = 1.0 - smoothstep(uCrack - 0.1, uCrack, vDist);
        if (reveal <= 0.001) discard;
        float front = smoothstep(uCrack - 0.22, uCrack, vDist) * reveal;
        vec3 color = mix(uColorBase, uColorHot, clamp(front * 0.9 + uFlash * 0.35, 0.0, 1.0));
        float gain = 0.55 + front * 1.5 + uFlash * 0.9;
        gl_FragColor = vec4(color * gain, reveal * uOpacity * (0.5 + front * 0.5 + uFlash * 0.25));
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });
}

/* -------------------------------------------------------------------------- */
/* Center line (seam)                                                         */
/* -------------------------------------------------------------------------- */

export function createSeamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0.0 },
      uPulse: { value: 0.0 },
      uColor: { value: new THREE.Color(PALETTE.neon) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform float uPulse;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float x = abs(vUv.x - 0.5) * 2.0;
        float y = abs(vUv.y - 0.5) * 2.0;
        float taper = pow(max(1.0 - x, 0.0), 2.2);
        float core = exp(-y * y * 42.0);
        float halo = exp(-y * y * 4.5) * 0.3;
        float a = (core + halo) * taper * (0.72 + 0.55 * uPulse) * uIntensity;
        gl_FragColor = vec4(uColor * a, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
}
