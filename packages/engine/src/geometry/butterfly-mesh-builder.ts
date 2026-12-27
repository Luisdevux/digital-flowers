import type { PaletteConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, type RgbColor } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

export type ButterflyMode = 'morpho-solo' | 'golden-swarm' | 'palette-swarm';

export interface BuildButterflySwarmOptions {
  readonly mode: ButterflyMode;
  readonly palette: PaletteConfig;
  readonly seed: number;
}

interface ButterflyInstance {
  readonly root: THREE.Group;
  readonly wingL: THREE.Group;
  readonly wingR: THREE.Group;
  readonly orbitRadius: number;
  readonly orbitHeight: number;
  readonly orbitSpeed: number;
  readonly phase: number;
  readonly flapSpeed: number;
  readonly baseScale: number;
}

export interface BuiltButterflySwarm {
  readonly group: THREE.Group;
  readonly update: (elapsedSeconds: number, bloomProgress: number) => void;
}

function buildWingGeometry(side: -1 | 1, innerColor: RgbColor, edgeColor: RgbColor, accentColor: RgbColor): THREE.BufferGeometry {
  const builder = new IndexedMeshBuilder();

  // Upper forewing (broad swept teardrop)
  builder.addSurfaceGrid(10, 8, (u, v) => {
    const reach = u * 0.42;
    const sweep = Math.sin(u * Math.PI * 0.85) * 0.34;
    const y = (v - 0.12) * sweep + u * 0.16;
    const x = side * reach;
    const z = Math.sin(u * Math.PI) * 0.025 + Math.sin(v * Math.PI) * 0.01;
    const isOuterMargin = u > 0.82 || v > 0.9 || v < 0.08;
    const isDot = u > 0.86 && Math.abs(Math.sin(v * Math.PI * 5)) > 0.78;
    const vein = Math.abs(Math.sin(v * Math.PI * 6 + u * 1.4)) < 0.08 && u > 0.2;
    const col = isDot
      ? accentColor
      : isOuterMargin || vein
        ? edgeColor
        : lerpRgb(innerColor, accentColor, clamp01((1 - u) * 0.25 + (1 - Math.abs(v - 0.5)) * 0.35));
    return { x, y, z, r: col[0], g: col[1], b: col[2] };
  });

  // Lower scalloped hindwing
  builder.addSurfaceGrid(8, 7, (u, v) => {
    const scallop = 1 + 0.08 * Math.sin(v * Math.PI * 4) * u;
    const reach = u * 0.28 * scallop;
    const height = Math.sin(u * Math.PI * 0.92) * 0.24;
    const y = -0.04 - v * height - u * 0.08;
    const x = side * reach;
    const z = Math.sin(u * Math.PI) * 0.018;
    const isOuterMargin = u > 0.8 || v > 0.88;
    const col = isOuterMargin ? edgeColor : lerpRgb(innerColor, edgeColor, u * 0.38);
    return { x, y, z, r: col[0], g: col[1], b: col[2] };
  });

  return builder.toBufferGeometry();
}

function createSingleButterfly(
  innerColor: RgbColor,
  edgeColor: RgbColor,
  accentColor: RgbColor,
): { root: THREE.Group; wingL: THREE.Group; wingR: THREE.Group } {
  const root = new THREE.Group();
  const wingL = new THREE.Group();
  const wingR = new THREE.Group();

  const wingMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.32,
    metalness: 0.28,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(innerColor[0] * 0.25, innerColor[1] * 0.25, innerColor[2] * 0.25),
    emissiveIntensity: 0.75,
  });

  wingL.add(new THREE.Mesh(buildWingGeometry(-1, innerColor, edgeColor, accentColor), wingMat));
  wingR.add(new THREE.Mesh(buildWingGeometry(1, innerColor, edgeColor, accentColor), wingMat));
  root.add(wingL);
  root.add(wingR);

  // Slender thorax/abdomen body
  const bodyBuilder = new IndexedMeshBuilder();
  bodyBuilder.addTaperedTube(
    [new THREE.Vector3(0, -0.14, 0), new THREE.Vector3(0, 0.14, 0.01)],
    [0.018, 0.024],
    6,
    () => edgeColor,
    true,
  );
  root.add(
    new THREE.Mesh(
      bodyBuilder.toBufferGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 }),
    ),
  );

  return { root, wingL, wingR };
}

export function buildButterflySwarm(options: BuildButterflySwarmOptions): BuiltButterflySwarm {
  const rng = createPrng(options.seed + 773);
  const group = new THREE.Group();
  const instances: ButterflyInstance[] = [];

  let count = 1;
  let inner: RgbColor = [0.06, 0.62, 1.0]; // Iridescent Blue Morpho (Video 6)
  let edge: RgbColor = [0.05, 0.07, 0.14];
  let accent: RgbColor = [0.85, 0.96, 1.0];

  if (options.mode === 'golden-swarm') {
    count = 9;
    inner = [0.96, 0.86, 0.64]; // Champagne gold (Video 5)
    edge = [0.46, 0.34, 0.18];
    accent = [1.0, 0.98, 0.9];
  } else if (options.mode === 'palette-swarm') {
    count = 7;
    inner = hexToRgb(options.palette.outer);
    edge = hexToRgb(options.palette.shadow);
    accent = hexToRgb(options.palette.highlight);
  }

  // Sparkling trail buffer behind butterflies using soft circular glow texture (DOM-safe for Node tests)
  let trailTex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const trailCanvas = document.createElement('canvas');
    trailCanvas.width = 32;
    trailCanvas.height = 32;
    const tctx = trailCanvas.getContext('2d');
    if (tctx !== null) {
      const g = tctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      tctx.fillStyle = g;
      tctx.fillRect(0, 0, 32, 32);
    }
    trailTex = new THREE.CanvasTexture(trailCanvas);
  }

  const trailPerButterfly = options.mode === 'morpho-solo' ? 18 : 8;
  const totalTrailPts = count * trailPerButterfly;
  const trailPos = new Float32Array(totalTrailPts * 3);
  const trailCol = new Float32Array(totalTrailPts * 3);
  const trailGeom = new THREE.BufferGeometry();
  trailGeom.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeom.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const trailMat = new THREE.PointsMaterial({
    size: 0.085,
    ...(trailTex !== null ? { map: trailTex } : {}),
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.Points(trailGeom, trailMat));

  for (let i = 0; i < count; i += 1) {
    const b = createSingleButterfly(inner, edge, accent);
    const baseScale = options.mode === 'morpho-solo' ? 0.92 : 0.42 + rng() * 0.28;
    b.root.scale.setScalar(baseScale);
    group.add(b.root);

    instances.push({
      root: b.root,
      wingL: b.wingL,
      wingR: b.wingR,
      orbitRadius: options.mode === 'morpho-solo' ? 1.18 : 1.12 + rng() * 0.68,
      orbitHeight: options.mode === 'morpho-solo' ? 0.98 : 0.25 + rng() * 1.18,
      orbitSpeed: options.mode === 'morpho-solo' ? 0.52 : 0.32 + rng() * 0.26,
      phase: (i / count) * Math.PI * 2 + rng() * 0.7,
      flapSpeed: options.mode === 'morpho-solo' ? 7.2 : 9.0 + rng() * 4.2,
      baseScale: options.mode === 'morpho-solo' ? 1.05 : 0.56 + rng() * 0.28,
    });
  }

  const computePos = (inst: ButterflyInstance, t: number): [number, number, number] => {
    const a = inst.phase + t * inst.orbitSpeed;
    const radialWobble = inst.orbitRadius * (1 + 0.16 * Math.sin(t * 0.7 + inst.phase));
    const x = Math.cos(a) * radialWobble;
    const z = Math.sin(a) * radialWobble * 0.85;
    const y = inst.orbitHeight + Math.sin(t * 1.45 + inst.phase * 1.7) * 0.28;
    return [x, y, z];
  };

  const update = (elapsedSeconds: number, bloomProgress: number): void => {
    const visibleScale = clamp01((bloomProgress - 0.15) / 0.35);
    group.visible = visibleScale > 0.01;
    if (!group.visible) return;

    for (let i = 0; i < instances.length; i += 1) {
      const inst = instances[i];
      if (!inst) continue;
      const [x, y, z] = computePos(inst, elapsedSeconds);
      const [nx, ny, nz] = computePos(inst, elapsedSeconds + 0.08);
      inst.root.position.set(x, y, z);
      inst.root.lookAt(nx, ny, nz);
      inst.root.rotateX(Math.PI * 0.32);
      inst.root.scale.setScalar(inst.baseScale * visibleScale);

      const flap = Math.sin(elapsedSeconds * inst.flapSpeed + inst.phase) * 0.92 + 0.18;
      inst.wingL.rotation.y = flap;
      inst.wingR.rotation.y = -flap;

      for (let s = 0; s < trailPerButterfly; s += 1) {
        const dt = (s + 1) * 0.075;
        const fade = (1 - s / trailPerButterfly) * visibleScale;
        const [tx, ty, tz] = computePos(inst, elapsedSeconds - dt);
        const idx = (i * trailPerButterfly + s) * 3;
        trailPos[idx] = tx;
        trailPos[idx + 1] = ty;
        trailPos[idx + 2] = tz;
        trailCol[idx] = accent[0] * fade;
        trailCol[idx + 1] = accent[1] * fade;
        trailCol[idx + 2] = accent[2] * fade;
      }
    }

    trailGeom.getAttribute('position').needsUpdate = true;
    trailGeom.getAttribute('color').needsUpdate = true;
  };

  update(0, 1);
  return { group, update };
}
