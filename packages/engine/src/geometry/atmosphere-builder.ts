import type { PaletteConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, type RgbColor } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

export interface BuiltAtmosphereLayer {
  readonly group: THREE.Group;
  readonly update: (elapsedSeconds: number, visibility: number) => void;
}

interface FallingPetalInstance {
  readonly mesh: THREE.Mesh;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
  readonly fallSpeed: number;
  readonly driftAmp: number;
  readonly driftFreq: number;
  readonly spinX: number;
  readonly spinY: number;
  readonly spinZ: number;
  readonly phase: number;
}

function createSingleCurvedPetalGeometry(
  coreColor: RgbColor,
  outerColor: RgbColor,
  highlightColor: RgbColor,
): THREE.BufferGeometry {
  const builder = new IndexedMeshBuilder();
  builder.addSurfaceGrid(6, 5, (u, sv) => {
    const v = sv * 2 - 1;
    const bell = Math.sin(Math.pow(Math.max(0.02, u), 0.58) * Math.PI * 0.94);
    const halfW = 0.095 * Math.pow(Math.max(0.02, bell), 0.7);
    const x = v * halfW;
    const y = (u - 0.5) * 0.145;
    const z = (1 - v * v) * Math.sin(u * Math.PI) * 0.028 - Math.pow(u, 2) * 0.018;
    const col = lerpRgb(
      coreColor,
      lerpRgb(outerColor, highlightColor, u > 0.8 ? 0.55 : 0.15),
      clamp01(u * 0.85 + Math.abs(v) * 0.2),
    );
    return { x, y, z, r: col[0], g: col[1], b: col[2] };
  });
  return builder.toBufferGeometry();
}

/**
 * 3D tumbling curved rose petals drifting gently across the scene (Videos 1 & 3!).
 */
export function buildFallingPetalsMesh(options: {
  readonly palette: PaletteConfig;
  readonly count: number;
  readonly seed: number;
}): BuiltAtmosphereLayer {
  const rng = createPrng(options.seed + 1709);
  const group = new THREE.Group();
  const coreRgb = hexToRgb(options.palette.core);
  const outerRgb = hexToRgb(options.palette.outer);
  const hiRgb = hexToRgb(options.palette.highlight);

  const sharedGeom = createSingleCurvedPetalGeometry(coreRgb, outerRgb, hiRgb);
  const sharedMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.04,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    emissive: new THREE.Color(coreRgb[0] * 0.22, coreRgb[1] * 0.22, coreRgb[2] * 0.22),
    emissiveIntensity: 0.45,
  });

  const safeCount = Math.max(8, Math.min(64, Math.round(options.count)));
  const instances: FallingPetalInstance[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const mesh = new THREE.Mesh(sharedGeom, sharedMat);
    const scale = 0.62 + rng() * 0.78;
    mesh.scale.setScalar(scale);
    group.add(mesh);

    instances.push({
      mesh,
      baseX: (rng() - 0.5) * 4.4,
      baseY: (rng() - 0.5) * 5.2,
      baseZ: (rng() - 0.5) * 2.8,
      fallSpeed: 0.26 + rng() * 0.28,
      driftAmp: 0.24 + rng() * 0.32,
      driftFreq: 0.45 + rng() * 0.45,
      spinX: (rng() - 0.5) * 1.4,
      spinY: (rng() - 0.5) * 1.8,
      spinZ: (rng() - 0.5) * 1.1,
      phase: rng() * Math.PI * 2,
    });
  }

  const update = (elapsedSeconds: number, visibility: number): void => {
    const alpha = clamp01(visibility);
    group.visible = alpha > 0.01;
    if (!group.visible) return;
    sharedMat.opacity = 0.88 * alpha;

    for (const inst of instances) {
      const span = 5.4;
      const rawY = inst.baseY - elapsedSeconds * inst.fallSpeed;
      const y = (((rawY + span * 0.5) % span) + span) % span - span * 0.5;
      const x = inst.baseX + Math.sin(elapsedSeconds * inst.driftFreq + inst.phase) * inst.driftAmp;
      const z = inst.baseZ + Math.cos(elapsedSeconds * inst.driftFreq * 0.7 + inst.phase) * 0.18;
      inst.mesh.position.set(x, y, z);
      inst.mesh.rotation.set(
        inst.phase + elapsedSeconds * inst.spinX,
        inst.phase * 1.3 + elapsedSeconds * inst.spinY,
        elapsedSeconds * inst.spinZ,
      );
    }
  };

  update(0, 1);
  return { group, update };
}

/**
 * Warm golden pulsing fireflies drifting organically around the bouquet / garden.
 */
export function buildFirefliesMesh(options: {
  readonly palette: PaletteConfig;
  readonly count: number;
  readonly seed: number;
  readonly spriteTexture?: THREE.Texture | null;
}): BuiltAtmosphereLayer {
  const rng = createPrng(options.seed + 2311);
  const group = new THREE.Group();
  const safeCount = Math.max(12, Math.min(90, Math.round(options.count)));

  const positions = new Float32Array(safeCount * 3);
  const colors = new Float32Array(safeCount * 3);
  const basePos = new Float32Array(safeCount * 3);
  const phases = new Float32Array(safeCount);
  const speeds = new Float32Array(safeCount);

  const warmGold: RgbColor = [1.0, 0.86, 0.42];
  const palHi = hexToRgb(options.palette.highlight);

  for (let i = 0; i < safeCount; i += 1) {
    const angle = rng() * Math.PI * 2;
    const rad = 0.65 + rng() * 1.75;
    const bx = Math.cos(angle) * rad;
    const by = (rng() - 0.42) * 3.2;
    const bz = Math.sin(angle) * rad * 0.85;
    basePos[i * 3] = bx;
    basePos[i * 3 + 1] = by;
    basePos[i * 3 + 2] = bz;
    positions[i * 3] = bx;
    positions[i * 3 + 1] = by;
    positions[i * 3 + 2] = bz;
    phases[i] = rng() * Math.PI * 2;
    speeds[i] = 0.65 + rng() * 1.15;
    const col = lerpRgb(warmGold, palHi, rng() * 0.28);
    colors[i * 3] = col[0];
    colors[i * 3 + 1] = col[1];
    colors[i * 3 + 2] = col[2];
  }

  const baseColors = new Float32Array(colors);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.14,
    ...(options.spriteTexture ? { map: options.spriteTexture } : {}),
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Points(geom, mat));

  const update = (elapsedSeconds: number, visibility: number): void => {
    const alpha = clamp01(visibility);
    group.visible = alpha > 0.01;
    if (!group.visible) return;
    mat.opacity = 0.92 * alpha;

    for (let i = 0; i < safeCount; i += 1) {
      const ph = phases[i] ?? 0;
      const sp = speeds[i] ?? 1;
      const bx = basePos[i * 3] ?? 0;
      const by = basePos[i * 3 + 1] ?? 0;
      const bz = basePos[i * 3 + 2] ?? 0;

      positions[i * 3] = bx + Math.sin(elapsedSeconds * sp * 0.55 + ph) * 0.28;
      positions[i * 3 + 1] = by + Math.sin(elapsedSeconds * sp * 0.85 + ph * 1.4) * 0.24;
      positions[i * 3 + 2] = bz + Math.cos(elapsedSeconds * sp * 0.45 + ph) * 0.24;

      const pulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(elapsedSeconds * sp * 2.1 + ph), 2);
      colors[i * 3] = (baseColors[i * 3] ?? 1) * pulse;
      colors[i * 3 + 1] = (baseColors[i * 3 + 1] ?? 0.85) * pulse;
      colors[i * 3 + 2] = (baseColors[i * 3 + 2] ?? 0.4) * pulse;
    }

    geom.getAttribute('position').needsUpdate = true;
    geom.getAttribute('color').needsUpdate = true;
  };

  update(0, 1);
  return { group, update };
}

/**
 * Romantic twinkling night-sky starfield behind the flowers.
 */
export function buildStarfieldMesh(options: {
  readonly count: number;
  readonly seed: number;
  readonly spriteTexture?: THREE.Texture | null;
}): BuiltAtmosphereLayer {
  const rng = createPrng(options.seed + 3571);
  const group = new THREE.Group();
  const safeCount = Math.max(40, Math.min(220, Math.round(options.count)));

  const positions = new Float32Array(safeCount * 3);
  const colors = new Float32Array(safeCount * 3);
  const baseColors = new Float32Array(safeCount * 3);
  const phases = new Float32Array(safeCount);

  for (let i = 0; i < safeCount; i += 1) {
    positions[i * 3] = (rng() - 0.5) * 9.5;
    positions[i * 3 + 1] = (rng() - 0.5) * 9.5;
    positions[i * 3 + 2] = -2.2 - rng() * 3.8;
    phases[i] = rng() * Math.PI * 2;
    const tint = rng();
    const c: RgbColor =
      tint < 0.33 ? [1.0, 0.94, 0.84] : tint < 0.66 ? [0.86, 0.92, 1.0] : [1.0, 0.86, 0.94];
    baseColors[i * 3] = c[0];
    baseColors[i * 3 + 1] = c[1];
    baseColors[i * 3 + 2] = c[2];
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.085,
    ...(options.spriteTexture ? { map: options.spriteTexture } : {}),
    vertexColors: true,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Points(geom, mat));

  const update = (elapsedSeconds: number, visibility: number): void => {
    const alpha = clamp01(visibility);
    group.visible = alpha > 0.01;
    if (!group.visible) return;
    mat.opacity = 0.82 * alpha;

    for (let i = 0; i < safeCount; i += 1) {
      const ph = phases[i] ?? 0;
      const twinkle = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(elapsedSeconds * 1.9 + ph));
      colors[i * 3] = (baseColors[i * 3] ?? 1) * twinkle;
      colors[i * 3 + 1] = (baseColors[i * 3 + 1] ?? 1) * twinkle;
      colors[i * 3 + 2] = (baseColors[i * 3 + 2] ?? 1) * twinkle;
    }
    geom.getAttribute('color').needsUpdate = true;
  };

  update(0, 1);
  return { group, update };
}

/**
 * Luminous 3D heart constellation arching behind the bouquet with delicate starlight filaments.
 */
export function buildHeartConstellationMesh(options: {
  readonly palette: PaletteConfig;
  readonly seed: number;
  readonly spriteTexture?: THREE.Texture | null;
}): BuiltAtmosphereLayer {
  const rng = createPrng(options.seed + 4219);
  const group = new THREE.Group();
  const starCount = 36;

  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const linePositions = new Float32Array((starCount + 1) * 3);
  const hiRgb = hexToRgb(options.palette.highlight);
  const outerRgb = hexToRgb(options.palette.outer);

  for (let i = 0; i <= starCount; i += 1) {
    const t = (i / starCount) * Math.PI * 2;
    // Parametric romantic heart curve framed gracefully inside 9:16 portrait view
    const hx = 16 * Math.pow(Math.sin(t), 3) * 0.092;
    const hy =
      (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.092 +
      0.66;
    const hz = -1.35 + Math.sin(t * 2) * 0.14;

    linePositions[i * 3] = hx;
    linePositions[i * 3 + 1] = hy;
    linePositions[i * 3 + 2] = hz;

    if (i < starCount) {
      positions[i * 3] = hx + (rng() - 0.5) * 0.04;
      positions[i * 3 + 1] = hy + (rng() - 0.5) * 0.04;
      positions[i * 3 + 2] = hz;
      const col = lerpRgb(outerRgb, hiRgb, 0.55 + rng() * 0.45);
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
    }
  }

  const ptsGeom = new THREE.BufferGeometry();
  ptsGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  ptsGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const ptsMat = new THREE.PointsMaterial({
    size: 0.15,
    ...(options.spriteTexture ? { map: options.spriteTexture } : {}),
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Points(ptsGeom, ptsMat));

  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(hiRgb[0], hiRgb[1], hiRgb[2]),
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Line(lineGeom, lineMat));

  const update = (elapsedSeconds: number, visibility: number): void => {
    const alpha = clamp01(visibility);
    group.visible = alpha > 0.01;
    if (!group.visible) return;
    const pulse = 1 + Math.sin(elapsedSeconds * 1.4) * 0.035;
    group.scale.setScalar(pulse * (0.85 + 0.15 * alpha));
    group.rotation.y = Math.sin(elapsedSeconds * 0.35) * 0.16;
    ptsMat.opacity = 0.88 * alpha;
    lineMat.opacity = 0.26 * alpha;
  };

  update(0, 1);
  return { group, update };
}
