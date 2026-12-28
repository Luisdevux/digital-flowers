import type { SealConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, scaleRgb } from '../core/color.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

export interface BuildEnvelopeMeshOptions {
  readonly envelopeColor: string;
  readonly seal: SealConfig;
  readonly seed: number;
}

export interface BuiltEnvelopeMesh {
  readonly group: THREE.Group;
  readonly bodyMesh: THREE.Mesh;
  readonly flapPivot: THREE.Group;
  readonly sealMesh: THREE.Group;
  readonly sealLeft: THREE.Group;
  readonly sealRight: THREE.Group;
  readonly paperMesh: THREE.Mesh;
  readonly materials: readonly THREE.MeshStandardMaterial[];
  readonly sealMaterials: readonly THREE.MeshStandardMaterial[];
  readonly envelopeLipLocalY: number;
}

/**
 * Builds one half (-1 = left, +1 = right) of the 3D scalloped wax medallion + raised emblem,
 * so the seal cracks cleanly down the middle and separates into two 3D halves on open (Video 1!).
 */
function buildSealHalf(seal: SealConfig, side: -1 | 1): {
  readonly group: THREE.Group;
  readonly material: THREE.MeshStandardMaterial;
} {
  const waxRgb = hexToRgb(seal.waxColor);
  const rimRgb = hexToRgb(seal.rimColor);
  const darkWax = scaleRgb(waxRgb, 0.7);
  const builder = new IndexedMeshBuilder();

  // Half scalloped medallion disc clipped cleanly along x = 0 crack seam (with slight organic zig-zag crack!)
  const startTheta = side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
  const endTheta = side === 1 ? Math.PI * 0.5 : Math.PI * 1.5;

  builder.addSurfaceGrid(10, 14, (u, v) => {
    const theta = startTheta + v * (endTheta - startTheta);
    const scallop = 1 + 0.055 * Math.sin(theta * 7) + 0.03 * Math.cos(theta * 5);
    const r = u * scallop;
    const crackJitter = u < 0.14 ? Math.sin(v * Math.PI * 5) * 0.009 * side : 0;
    const x = Math.cos(theta) * r * 0.27 + crackJitter;
    const y = Math.sin(theta) * r * 0.25;
    const z = Math.cos(u * Math.PI * 0.5) * 0.06 + (u > 0.78 && u < 0.94 ? 0.016 : 0);
    const isRim = u > 0.78;
    const col = isRim
      ? lerpRgb(waxRgb, rimRgb, 0.55)
      : lerpRgb(darkWax, waxRgb, 0.35 + (1 - u) * 0.55);
    return { x, y, z, r: col[0], g: col[1], b: col[2] };
  });

  // Raised emblem relief split cleanly across left/right halves
  if (seal.emblem === 'heart') {
    const heartPts: THREE.Vector3[] = [];
    const samples = 16;
    // Parametric heart curve: t in [0..PI] is right half (sin(t) >= 0), [PI..2PI] is left half (sin(t) <= 0)
    const t0 = side === 1 ? 0 : Math.PI;
    const t1 = side === 1 ? Math.PI : Math.PI * 2;
    for (let i = 0; i <= samples; i += 1) {
      const t = t0 + (i / samples) * (t1 - t0);
      const hx = 16 * Math.pow(Math.sin(t), 3) * 0.0115;
      const hy =
        (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.0115;
      heartPts.push(new THREE.Vector3(hx, hy + 0.01, 0.062));
    }
    builder.addTaperedTube(
      heartPts,
      heartPts.map(() => 0.022),
      6,
      () => rimRgb,
      true,
    );

    // Sculpted raised solid inner heart half
    builder.addSurfaceGrid(6, 12, (u, v) => {
      const t = t0 + v * (t1 - t0);
      const hx = 16 * Math.pow(Math.sin(t), 3) * 0.0102 * u;
      const hy =
        (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) *
          0.0102 *
          u +
        0.01;
      const hz = 0.056 + Math.cos(u * Math.PI * 0.5) * 0.028;
      const col = lerpRgb(waxRgb, rimRgb, 0.35 + (1 - u) * 0.45);
      return { x: hx, y: hy, z: hz, r: col[0], g: col[1], b: col[2] };
    });
  } else if (seal.emblem === 'star') {
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
      const tipX = Math.cos(a) * 0.16;
      if ((side === 1 && tipX >= -0.01) || (side === -1 && tipX <= 0.01)) {
        builder.addTaperedTube(
          [
            new THREE.Vector3(side * 0.008, 0, 0.064),
            new THREE.Vector3(tipX, Math.sin(a) * 0.16, 0.058),
          ],
          [0.034, 0.008],
          5,
          (t) => lerpRgb(rimRgb, [1, 0.94, 0.68], t * 0.5),
          true,
        );
      }
    }
  } else if (seal.emblem === 'blossom') {
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2;
      const cx = Math.cos(a) * 0.088;
      if ((side === 1 && cx >= -0.01) || (side === -1 && cx <= 0.01)) {
        builder.addSphere(cx, Math.sin(a) * 0.088, 0.062, 0.058, 0.058, 0.026, 6, 10, () => rimRgb);
      }
    }
  } else {
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const a = startTheta + (i / 14) * (endTheta - startTheta);
      ringPts.push(new THREE.Vector3(Math.cos(a) * 0.145, Math.sin(a) * 0.145, 0.062));
    }
    builder.addTaperedTube(
      ringPts,
      ringPts.map(() => 0.018),
      6,
      () => rimRgb,
      true,
    );
  }

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.1,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(seal.waxColor),
    emissiveIntensity: 0.28 * seal.glowStrength,
    transparent: true,
    opacity: 1,
  });

  const group = new THREE.Group();
  group.add(new THREE.Mesh(builder.toBufferGeometry(), material));
  return { group, material };
}

export function buildEnvelopeMesh(options: BuildEnvelopeMeshOptions): BuiltEnvelopeMesh {
  const group = new THREE.Group();
  const baseRgb = hexToRgb(options.envelopeColor);
  // Warm aged parchment/linen envelope tone with crisp crease contrast (Videos 1 & 2)
  const liftedBase = lerpRgb(baseRgb, [0.58, 0.47, 0.36], 0.38);
  const darker = scaleRgb(liftedBase, 0.46);
  const innerLining = lerpRgb(scaleRgb(liftedBase, 0.32), [0.34, 0.1, 0.16], 0.45);
  const brighter = lerpRgb(liftedBase, [0.96, 0.88, 0.74], 0.52);

  const halfW = 1.24;
  const halfH = 0.78;
  const builder = new IndexedMeshBuilder();

  // Back wall + rich velvet dark inner pocket lining (visible when top flap lifts upward — Video 2!)
  builder.addSurfaceGrid(10, 8, (u, v) => {
    const x = (u * 2 - 1) * halfW;
    const y = (v * 2 - 1) * halfH;
    const isTopBorder = v > 0.94 || u < 0.04 || u > 0.96;
    const col = isTopBorder ? brighter : lerpRgb(innerLining, darker, 0.35 + v * 0.25);
    return { x, y, z: -0.05, r: col[0], g: col[1], b: col[2] };
  });

  // Left & right folded front pocket triangles
  builder.addSurfaceGrid(8, 8, (u, v) => {
    const x = -halfW + u * halfW;
    const maxY = halfH * (1 - u);
    const y = -halfH + v * (halfH + maxY);
    const isEdge = v > 0.9 || u < 0.05;
    const col = isEdge ? brighter : lerpRgb(liftedBase, darker, 0.22 + u * 0.2);
    return { x, y, z: 0.025 + u * 0.008, r: col[0], g: col[1], b: col[2] };
  });

  builder.addSurfaceGrid(8, 8, (u, v) => {
    const x = halfW - u * halfW;
    const maxY = halfH * (1 - u);
    const y = -halfH + v * (halfH + maxY);
    const isEdge = v > 0.9 || u < 0.05;
    const col = isEdge ? brighter : lerpRgb(liftedBase, darker, 0.22 + u * 0.2);
    return { x, y, z: 0.025 + u * 0.008, r: col[0], g: col[1], b: col[2] };
  });

  // Bottom pocket triangle
  builder.addSurfaceGrid(10, 8, (u, v) => {
    const span = halfW * (1 - v);
    const x = (u * 2 - 1) * span;
    const y = -halfH + v * (halfH + 0.04);
    const isCrease = v > 0.92;
    const col = isCrease ? brighter : lerpRgb(darker, liftedBase, 0.52 + v * 0.22);
    return { x, y, z: 0.038, r: col[0], g: col[1], b: col[2] };
  });

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  });
  const bodyMesh = new THREE.Mesh(builder.toBufferGeometry(), bodyMat);
  group.add(bodyMesh);

  // Cream folded letter sheet tucked inside the pocket (rises smoothly out on open/read)
  const paperBuilder = new IndexedMeshBuilder();
  paperBuilder.addSurfaceGrid(6, 6, (u, v) => {
    const x = (u * 2 - 1) * (halfW * 0.84);
    const y = (v * 2 - 1) * (halfH * 0.74);
    const col = lerpRgb([0.88, 0.84, 0.76], [0.99, 0.97, 0.92], v * 0.75 + 0.25);
    return { x, y, z: -0.012, r: col[0], g: col[1], b: col[2] };
  });
  const paperMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  });
  const paperMesh = new THREE.Mesh(paperBuilder.toBufferGeometry(), paperMat);
  paperMesh.position.y = 0.02;
  group.add(paperMesh);

  // Hinged triangular top flap (opens upward cleanly AFTER wax seal cracks apart!)
  const flapPivot = new THREE.Group();
  flapPivot.position.set(0, halfH, 0.04);
  const flapBuilder = new IndexedMeshBuilder();
  flapBuilder.addSurfaceGrid(12, 10, (u, v) => {
    const span = halfW * (1 - v * 0.97);
    const x = (u * 2 - 1) * span;
    const y = -v * (halfH + 0.08);
    const isEdge = Math.abs(u - 0.5) > 0.44 || v > 0.9;
    const col = isEdge ? brighter : lerpRgb(liftedBase, brighter, 0.18 + (1 - v) * 0.24);
    return { x, y, z: 0.015, r: col[0], g: col[1], b: col[2] };
  });
  const flapMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.74,
    metalness: 0.05,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  });
  const flapMesh = new THREE.Mesh(flapBuilder.toBufferGeometry(), flapMat);
  flapPivot.add(flapMesh);
  group.add(flapPivot);

  // Split 3D Wax Seal (left half + right half cleanly mounted in front of the closed flap tip)
  const sealMesh = new THREE.Group();
  sealMesh.position.set(0, -0.04, 0.09);
  const left = buildSealHalf(options.seal, -1);
  const right = buildSealHalf(options.seal, 1);
  sealMesh.add(left.group);
  sealMesh.add(right.group);
  group.add(sealMesh);

  return {
    group,
    bodyMesh,
    flapPivot,
    sealMesh,
    sealLeft: left.group,
    sealRight: right.group,
    paperMesh,
    materials: [bodyMat, flapMat, paperMat],
    sealMaterials: [left.material, right.material],
    envelopeLipLocalY: halfH,
  };
}
