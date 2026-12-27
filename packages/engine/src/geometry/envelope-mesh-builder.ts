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
  readonly sealMesh: THREE.Mesh;
  readonly paperMesh: THREE.Mesh;
  readonly materials: readonly THREE.MeshStandardMaterial[];
}

function buildSealMesh(seal: SealConfig): THREE.Mesh {
  const waxRgb = hexToRgb(seal.waxColor);
  const rimRgb = hexToRgb(seal.rimColor);
  const builder = new IndexedMeshBuilder();

  // Slightly scalloped circular wax medallion backing
  builder.addSphere(
    0,
    0,
    0,
    0.26,
    0.24,
    0.055,
    10,
    24,
    (u) => lerpRgb(scaleRgb(waxRgb, 0.78), waxRgb, 0.5 + 0.5 * Math.sin(u * Math.PI)),
    (theta) => 1 + 0.05 * Math.sin(theta * 7) + 0.03 * Math.cos(theta * 5),
  );

  // Raised emblem relief on front face
  if (seal.emblem === 'heart') {
    const heartPts: THREE.Vector3[] = [];
    const samples = 28;
    for (let i = 0; i <= samples; i += 1) {
      const t = (i / samples) * Math.PI * 2;
      const hx = 16 * Math.sin(t) ** 3 * 0.011;
      const hy =
        (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.011;
      heartPts.push(new THREE.Vector3(hx, hy + 0.01, 0.052));
    }
    const radii = heartPts.map(() => 0.022);
    builder.addTaperedTube(heartPts, radii, 6, () => rimRgb, false);
    // Solid raised inner heart pad
    builder.addSphere(0, 0.01, 0.048, 0.125, 0.11, 0.035, 8, 16, () =>
      lerpRgb(waxRgb, rimRgb, 0.42),
    );
  } else if (seal.emblem === 'star') {
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
      builder.addTaperedTube(
        [new THREE.Vector3(0, 0, 0.055), new THREE.Vector3(Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0.05)],
        [0.036, 0.008],
        5,
        (t) => lerpRgb(rimRgb, [1, 0.92, 0.65], t * 0.5),
        true,
      );
    }
  } else if (seal.emblem === 'blossom') {
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2;
      builder.addSphere(
        Math.cos(a) * 0.085,
        Math.sin(a) * 0.085,
        0.052,
        0.06,
        0.06,
        0.028,
        6,
        10,
        () => rimRgb,
      );
    }
    builder.addSphere(0, 0, 0.058, 0.045, 0.045, 0.028, 6, 10, () => [1, 0.88, 0.45]);
  } else {
    // Monogram ring crest
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * 0.145, Math.sin(a) * 0.145, 0.052));
    }
    builder.addTaperedTube(ringPts, ringPts.map(() => 0.018), 6, () => rimRgb, false);
    builder.addTaperedTube(
      [new THREE.Vector3(0, -0.09, 0.054), new THREE.Vector3(0, 0.09, 0.054)],
      [0.02, 0.02],
      5,
      () => rimRgb,
      true,
    );
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.08,
    emissive: new THREE.Color(seal.waxColor),
    emissiveIntensity: 0.22 * seal.glowStrength,
    transparent: true,
    opacity: 1,
  });

  const mesh = new THREE.Mesh(builder.toBufferGeometry(), mat);
  mesh.position.set(0, -0.04, 0.08);
  return mesh;
}

export function buildEnvelopeMesh(options: BuildEnvelopeMeshOptions): BuiltEnvelopeMesh {
  const group = new THREE.Group();
  const baseRgb = hexToRgb(options.envelopeColor);
  // Warm aged parchment tone with crisp dark crevices so ASCII creases pop!
  const liftedBase = lerpRgb(baseRgb, [0.58, 0.46, 0.34], 0.36);
  const darker = scaleRgb(liftedBase, 0.5);
  const brighter = lerpRgb(liftedBase, [0.95, 0.86, 0.72], 0.48);

  const halfW = 1.24;
  const halfH = 0.78;
  const builder = new IndexedMeshBuilder();

  // Back wall
  builder.addSurfaceGrid(10, 8, (u, v) => {
    const x = (u * 2 - 1) * halfW;
    const y = (v * 2 - 1) * halfH;
    const col = lerpRgb(darker, liftedBase, 0.4 + v * 0.3);
    return { x, y, z: -0.045, r: col[0], g: col[1], b: col[2] };
  });

  // Left & right folded front pocket triangles
  builder.addSurfaceGrid(8, 8, (u, v) => {
    const x = -halfW + u * halfW;
    const maxY = halfH * (1 - u);
    const y = -halfH + v * (halfH + maxY);
    const isEdge = v > 0.9 || u < 0.06;
    const col = isEdge ? brighter : lerpRgb(liftedBase, darker, 0.22 + u * 0.2);
    return { x, y, z: 0.02 + u * 0.008, r: col[0], g: col[1], b: col[2] };
  });

  builder.addSurfaceGrid(8, 8, (u, v) => {
    const x = halfW - u * halfW;
    const maxY = halfH * (1 - u);
    const y = -halfH + v * (halfH + maxY);
    const isEdge = v > 0.9 || u < 0.06;
    const col = isEdge ? brighter : lerpRgb(liftedBase, darker, 0.22 + u * 0.2);
    return { x, y, z: 0.02 + u * 0.008, r: col[0], g: col[1], b: col[2] };
  });

  // Bottom pocket triangle
  builder.addSurfaceGrid(10, 8, (u, v) => {
    const span = halfW * (1 - v);
    const x = (u * 2 - 1) * span;
    const y = -halfH + v * (halfH + 0.04);
    const isCrease = v > 0.92;
    const col = isCrease ? brighter : lerpRgb(darker, liftedBase, 0.52 + v * 0.22);
    return { x, y, z: 0.035, r: col[0], g: col[1], b: col[2] };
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

  // Cream folded letter card resting inside pocket (rises when opening/reading)
  const paperBuilder = new IndexedMeshBuilder();
  paperBuilder.addSurfaceGrid(6, 6, (u, v) => {
    const x = (u * 2 - 1) * (halfW * 0.84);
    const y = (v * 2 - 1) * (halfH * 0.76);
    const col = lerpRgb([0.88, 0.84, 0.76], [0.98, 0.96, 0.92], v * 0.75 + 0.25);
    return { x, y, z: -0.01, r: col[0], g: col[1], b: col[2] };
  });
  const paperMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  });
  const paperMesh = new THREE.Mesh(paperBuilder.toBufferGeometry(), paperMat);
  paperMesh.position.y = 0.04;
  group.add(paperMesh);

  // Hinged triangular top flap
  const flapPivot = new THREE.Group();
  flapPivot.position.set(0, halfH, 0.035);
  const flapBuilder = new IndexedMeshBuilder();
  flapBuilder.addSurfaceGrid(12, 10, (u, v) => {
    const span = halfW * (1 - v * 0.97);
    const x = (u * 2 - 1) * span;
    const y = -v * (halfH + 0.08);
    const isEdge = Math.abs(u - 0.5) > 0.44 || v > 0.9;
    const col = isEdge ? brighter : lerpRgb(liftedBase, brighter, 0.18 + (1 - v) * 0.24);
    return { x, y, z: 0.016, r: col[0], g: col[1], b: col[2] };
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

  // Raised wax seal
  const sealMesh = buildSealMesh(options.seal);
  group.add(sealMesh);

  const sealMat = sealMesh.material as THREE.MeshStandardMaterial;

  return {
    group,
    bodyMesh,
    flapPivot,
    sealMesh,
    paperMesh,
    materials: [bodyMat, flapMat, paperMat, sealMat],
  };
}
