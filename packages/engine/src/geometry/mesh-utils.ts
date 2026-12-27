import * as THREE from 'three';
import type { RgbColor } from '../core/color.js';

export interface SurfaceVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export class IndexedMeshBuilder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs: number[] = [];
  private readonly indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  addVertex(x: number, y: number, z: number, color: RgbColor, u = 0, v = 0): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.colors.push(color[0], color[1], color[2]);
    this.uvs.push(u, v);
    return idx;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  addSurfaceGrid(
    uSteps: number,
    vSteps: number,
    sample: (u: number, v: number) => SurfaceVertex,
  ): void {
    const safeU = Math.max(1, uSteps);
    const safeV = Math.max(1, vSteps);
    const baseIndex = this.vertexCount;
    const stride = safeV + 1;

    for (let iu = 0; iu <= safeU; iu += 1) {
      const u = iu / safeU;
      for (let iv = 0; iv <= safeV; iv += 1) {
        const v = iv / safeV;
        const vert = sample(u, v);
        this.positions.push(vert.x, vert.y, vert.z);
        this.colors.push(vert.r, vert.g, vert.b);
        this.uvs.push(u, v);
      }
    }

    for (let iu = 0; iu < safeU; iu += 1) {
      for (let iv = 0; iv < safeV; iv += 1) {
        const a = baseIndex + iu * stride + iv;
        const b = a + stride;
        const c = b + 1;
        const d = a + 1;
        this.indices.push(a, b, c, a, c, d);
      }
    }
  }

  addTaperedTube(
    points: readonly THREE.Vector3[],
    radii: readonly number[],
    radialSegments: number,
    colorFn: (t: number, theta: number) => RgbColor,
    closeCaps = false,
  ): void {
    if (points.length < 2) return;
    const segs = Math.max(3, radialSegments);
    const stride = segs + 1;
    const baseIndex = this.vertexCount;

    const upRef = new THREE.Vector3(0, 1, 0);
    const altRef = new THREE.Vector3(1, 0, 0);
    const tangent = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const prevNormal = new THREE.Vector3();

    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      if (!p) continue;
      const t = i / (points.length - 1);
      const radius = radii[i] ?? radii[radii.length - 1] ?? 0.02;

      const prev = points[Math.max(0, i - 1)] ?? p;
      const next = points[Math.min(points.length - 1, i + 1)] ?? p;
      tangent.subVectors(next, prev);
      if (tangent.lengthSq() < 1e-8) {
        tangent.set(0, 1, 0);
      } else {
        tangent.normalize();
      }

      if (i === 0) {
        const ref = Math.abs(tangent.dot(upRef)) > 0.9 ? altRef : upRef;
        normal.crossVectors(tangent, ref).normalize();
      } else {
        normal.copy(prevNormal);
        normal.addScaledVector(tangent, -normal.dot(tangent));
        if (normal.lengthSq() < 1e-6) {
          const ref = Math.abs(tangent.dot(upRef)) > 0.9 ? altRef : upRef;
          normal.crossVectors(tangent, ref).normalize();
        } else {
          normal.normalize();
        }
      }
      prevNormal.copy(normal);
      binormal.crossVectors(tangent, normal).normalize();

      for (let j = 0; j <= segs; j += 1) {
        const theta = (j / segs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const vx = p.x + (normal.x * cosT + binormal.x * sinT) * radius;
        const vy = p.y + (normal.y * cosT + binormal.y * sinT) * radius;
        const vz = p.z + (normal.z * cosT + binormal.z * sinT) * radius;
        const col = colorFn(t, theta);
        this.positions.push(vx, vy, vz);
        this.colors.push(col[0], col[1], col[2]);
        this.uvs.push(t, j / segs);
      }
    }

    for (let i = 0; i < points.length - 1; i += 1) {
      for (let j = 0; j < segs; j += 1) {
        const a = baseIndex + i * stride + j;
        const b = a + stride;
        const c = b + 1;
        const d = a + 1;
        this.indices.push(a, b, c, a, c, d);
      }
    }

    if (closeCaps) {
      const startPt = points[0];
      const endPt = points[points.length - 1];
      if (startPt) {
        const centerStart = this.addVertex(
          startPt.x,
          startPt.y,
          startPt.z,
          colorFn(0, 0),
          0,
          0.5,
        );
        for (let j = 0; j < segs; j += 1) {
          this.indices.push(centerStart, baseIndex + j + 1, baseIndex + j);
        }
      }
      if (endPt) {
        const lastRow = baseIndex + (points.length - 1) * stride;
        const centerEnd = this.addVertex(
          endPt.x,
          endPt.y,
          endPt.z,
          colorFn(1, 0),
          1,
          0.5,
        );
        for (let j = 0; j < segs; j += 1) {
          this.indices.push(centerEnd, lastRow + j, lastRow + j + 1);
        }
      }
    }
  }

  addSphere(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    latSteps: number,
    lonSteps: number,
    colorFn: (u: number, v: number, nx: number, ny: number, nz: number) => RgbColor,
    bumpFn?: (theta: number, phi: number) => number,
  ): void {
    this.addSurfaceGrid(latSteps, lonSteps, (u, v) => {
      const phi = u * Math.PI;
      const theta = v * Math.PI * 2;
      const sinP = Math.sin(phi);
      const nx = sinP * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = sinP * Math.sin(theta);
      const bump = bumpFn ? bumpFn(theta, phi) : 1;
      const col = colorFn(u, v, nx, ny, nz);
      return {
        x: cx + nx * rx * bump,
        y: cy + ny * ry * bump,
        z: cz + nz * rz * bump,
        r: col[0],
        g: col[1],
        b: col[2],
      };
    });
  }

  toBufferGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

export function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      const geom: unknown = obj.geometry;
      if (geom instanceof THREE.BufferGeometry) {
        geometries.add(geom as THREE.BufferGeometry);
      }
      const mat: unknown = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (m instanceof THREE.Material) {
            materials.add(m);
          }
        }
      } else if (mat instanceof THREE.Material) {
        materials.add(mat);
      }
    }
  });

  for (const geom of geometries) {
    geom.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
}
