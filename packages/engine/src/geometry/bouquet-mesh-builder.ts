import type { GiftArrangement, RibbonConfig, WrapConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, scaleRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { ResolvedFlowerSpec } from '../core/types.js';
import {
  addLeafMesh,
  buildFlowerMesh,
  createBotanicalMaterial,
  resolveBotanicalForm,
} from './flower-mesh-builder.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

const GOLDEN_ANGLE = 2.399963229728653;
const WAIST_Y = -0.62;
const STEM_BASE_Y = -1.34;

export interface BuildBouquetMeshOptions {
  readonly flowers: readonly ResolvedFlowerSpec[];
  readonly arrangement: GiftArrangement;
  readonly wrap: WrapConfig;
  readonly ribbon: RibbonConfig;
  readonly wrapEnabled: boolean;
  readonly seed: number;
}

export interface BouquetFlowerUnit {
  readonly group: THREE.Group;
  readonly headGroup: THREE.Group;
  readonly stemGroup: THREE.Group;
  readonly bloomOrder: number;
  readonly swayPhase: number;
  readonly baseRotX: number;
  readonly baseRotZ: number;
  readonly stemBottomY: number;
  readonly headTargetPos: THREE.Vector3;
}

export interface WrapMaterialEntry {
  readonly material: THREE.MeshStandardMaterial;
  readonly baseOpacity: number;
}

export interface BuiltBouquetMesh {
  readonly group: THREE.Group;
  readonly flowerUnits: readonly BouquetFlowerUnit[];
  readonly stemsGroup: THREE.Group | null;
  readonly foliageGroup: THREE.Group | null;
  readonly foliageMaterials: readonly THREE.MeshStandardMaterial[];
  readonly wrapGroup: THREE.Group | null;
  readonly wrapMaterials: readonly WrapMaterialEntry[];
  readonly ribbonGroup: THREE.Group | null;
  readonly ribbonMaterials: readonly THREE.MeshStandardMaterial[];
  readonly tagAnchor: readonly [number, number, number];
}

function buildWrapMesh(wrap: WrapConfig): {
  readonly group: THREE.Group;
  readonly materials: readonly WrapMaterialEntry[];
} {
  const group = new THREE.Group();
  const materials: WrapMaterialEntry[] = [];
  const baseRgb = hexToRgb(wrap.baseColor);
  const edgeRgb = hexToRgb(wrap.edgeColor);
  const darkBase = scaleRgb(baseRgb, 0.5);

  const bottomY = -1.42;
  const topY = wrap.style === 'minimal-sleeve' ? 0.28 : 0.56;
  const layers = Math.max(2, Math.min(4, wrap.foldLayers));

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers === 1 ? 0 : layer / (layers - 1);
    const builder = new IndexedMeshBuilder();
    const uSteps = 24;
    const vSteps = 60;
    const spread = 1 + layerT * 0.11;
    const pleatAmp = wrap.style === 'kraft' ? 0.095 : 0.068;

    builder.addSurfaceGrid(uSteps, vSteps, (u, v) => {
      const angle = v * Math.PI * 2 + layer * 0.48;
      const y = bottomY + u * (topY - bottomY);
      const distFromWaist = y - WAIST_Y;
      const baseR =
        distFromWaist >= 0
          ? 0.21 + Math.pow(distFromWaist / (topY - WAIST_Y), 0.9) * 0.94 * spread
          : 0.21 + (Math.abs(distFromWaist) / (WAIST_Y - bottomY)) * 0.34;

      const pleatFreq = wrap.style === 'kraft' ? 8 : 6;
      const pleat = Math.sin(angle * pleatFreq + layerT * 1.9) * pleatAmp * Math.pow(u, 1.12);
      const backCollar =
        Math.max(0, -Math.sin(angle)) *
        (wrap.style === 'minimal-sleeve' ? 0.24 : 0.68) *
        Math.pow(u, 1.25);
      const sideFlaps =
        Math.abs(Math.cos(angle)) *
        0.22 *
        Math.pow(u, 1.35) *
        (layer === 0 ? 1 : 0.62);

      const r = baseR + pleat;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r * 0.88;
      const fy = y + backCollar + sideFlaps;

      const isTopRim = u > 0.93;
      const isFoldRidge = Math.abs(Math.cos(angle * pleatFreq + layerT * 1.9)) > 0.88;
      const shade = clamp01(0.18 + u * 0.56 + (isFoldRidge ? 0.22 : 0) + (isTopRim ? 0.28 : 0));
      const col = isTopRim
        ? lerpRgb(baseRgb, edgeRgb, 0.94)
        : lerpRgb(darkBase, edgeRgb, shade * 0.74);

      return { x, y: fy, z, r: col[0], g: col[1], b: col[2] };
    });

    const baseOpacity = Math.max(0.56, wrap.opacity - layerT * 0.07);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: wrap.style === 'translucent-veil' ? 0.38 : 0.74,
      metalness: wrap.style === 'translucent-veil' ? 0.08 : 0.02,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: baseOpacity,
    });

    materials.push({ material: mat, baseOpacity });
    group.add(new THREE.Mesh(builder.toBufferGeometry(), mat));
  }

  return { group, materials };
}

/**
 * Anchors the ribbon group at the exact bouquet waist (0, WAIST_Y, 0) so the bow
 * ties and unfurls gracefully AT the waist instead of flying down from the origin!
 */
function buildRibbonMesh(ribbon: RibbonConfig): {
  readonly group: THREE.Group;
  readonly materials: readonly THREE.MeshStandardMaterial[];
  readonly tagAnchor: readonly [number, number, number];
} {
  const group = new THREE.Group();
  group.position.set(0, WAIST_Y, 0);

  const baseRgb = hexToRgb(ribbon.color);
  const hiRgb = hexToRgb(ribbon.highlightColor);
  const darkRgb = scaleRgb(baseRgb, 0.52);
  const bandHalfH = 0.082 * ribbon.width;

  const ribbonMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: ribbon.style === 'velvet-band' ? 0.8 : ribbon.style === 'twine' ? 0.92 : 0.26,
    metalness: ribbon.style === 'satin-bow' ? 0.22 : 0.05,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  });

  const builder = new IndexedMeshBuilder();

  // Waist band collar (local y = 0 at WAIST_Y)
  builder.addSurfaceGrid(5, 36, (u, v) => {
    const angle = v * Math.PI * 2;
    const h = (u * 2 - 1) * bandHalfH;
    const r = 0.245 + Math.sin(u * Math.PI) * 0.015;
    const sheen = clamp01(0.38 + 0.5 * Math.cos(angle - 0.5) + 0.14 * Math.sin(u * Math.PI));
    const col = lerpRgb(darkRgb, hiRgb, sheen);
    return {
      x: Math.cos(angle) * r,
      y: h,
      z: Math.sin(angle) * r * 0.9,
      r: col[0],
      g: col[1],
      b: col[2],
    };
  });

  // Plump sculpted center satin knot
  builder.addSphere(
    0,
    0,
    0.255,
    0.105 * Math.min(1.45, ribbon.width),
    0.095 * Math.min(1.45, ribbon.width),
    0.074,
    8,
    14,
    (u) => lerpRgb(baseRgb, hiRgb, clamp01(0.28 + Math.sin(u * Math.PI) * 0.68)),
  );

  // Dual wide sculpted satin bow loops
  const loopScale =
    ribbon.style === 'satin-bow'
      ? 1.22
      : ribbon.style === 'velvet-band'
        ? 1.05
        : ribbon.style === 'silk-knot'
          ? 0.78
          : 0.5;

  for (const side of [-1, 1] as const) {
    builder.addSurfaceGrid(30, 7, (u, v) => {
      const t = u * Math.PI * 2;
      const strip = (v - 0.5) * bandHalfH * 2.25;
      const loopR = Math.sin(u * Math.PI);
      const lx = side * (0.04 + loopR * 0.5 * loopScale);
      const ly = Math.sin(t) * 0.21 * loopScale * (0.45 + 0.55 * loopR) + strip * 0.72;
      const lz = 0.24 + loopR * 0.15 + Math.cos(t) * 0.05;
      const sheen = clamp01(
        0.22 + 0.74 * Math.sin(u * Math.PI) * (0.58 + 0.42 * Math.sin(v * Math.PI)),
      );
      const col = lerpRgb(darkRgb, hiRgb, sheen);
      return { x: lx, y: ly, z: lz, r: col[0], g: col[1], b: col[2] };
    });
  }

  // Flowing ribbon tails with angled V-notched ends
  for (const side of [-1, 1] as const) {
    builder.addSurfaceGrid(18, 5, (u, v) => {
      const wOff = (v - 0.5) * bandHalfH * 1.65;
      const fork = u > 0.88 ? Math.abs(v - 0.5) * 0.14 * ((u - 0.88) / 0.12) : 0;
      const tx = side * (0.06 + u * 0.38 + Math.sin(u * Math.PI) * 0.05) + wOff;
      const ty = -u * 0.68 + fork;
      const tz = 0.25 + Math.sin(u * Math.PI * 0.85) * 0.1;
      const sheen = clamp01(0.28 + 0.64 * (1 - u * 0.5) * (0.5 + 0.5 * Math.sin(v * Math.PI)));
      const col = lerpRgb(darkRgb, hiRgb, sheen);
      return { x: tx, y: ty, z: tz, r: col[0], g: col[1], b: col[2] };
    });
  }

  const tagAnchorWorld: readonly [number, number, number] = [0.58, WAIST_Y - 0.28, 0.34];
  if (ribbon.hasTag) {
    builder.addTaperedTube(
      [
        new THREE.Vector3(0.06, -0.02, 0.26),
        new THREE.Vector3(0.3, -0.15, 0.31),
        new THREE.Vector3(tagAnchorWorld[0], tagAnchorWorld[1] - WAIST_Y, tagAnchorWorld[2]),
      ],
      [0.011, 0.009, 0.009],
      5,
      () => hiRgb,
    );
  }

  group.add(new THREE.Mesh(builder.toBufferGeometry(), ribbonMat));
  return { group, materials: [ribbonMat], tagAnchor: tagAnchorWorld };
}

export function buildBouquetMesh(options: BuildBouquetMeshOptions): BuiltBouquetMesh {
  const group = new THREE.Group();
  const flowerUnits: BouquetFlowerUnit[] = [];
  const expanded: ResolvedFlowerSpec[] = [];

  for (const item of options.flowers) {
    for (let q = 0; q < item.quantity; q += 1) {
      expanded.push(item);
    }
  }

  const totalStems = Math.max(1, expanded.length);
  const useWrap = options.wrapEnabled && options.arrangement !== 'single-stem';
  const rng = createPrng(options.seed + 307);

  if (useWrap) {
    const foliageGroup = new THREE.Group();
    const foliageMaterials: THREE.MeshStandardMaterial[] = [];
    const foliageBuilder = new IndexedMeshBuilder();

    const stemsGroup = new THREE.Group();
    stemsGroup.position.set(0, STEM_BASE_Y, 0);
    const stemBuilder = new IndexedMeshBuilder();

    const ordered = [...expanded].sort((a, b) => {
      const fa = resolveBotanicalForm(a.species.geometrySpec);
      const fb = resolveBotanicalForm(b.species.geometrySpec);
      const aFiller = fa === 'babys-breath' || fa === 'spike' ? 1 : 0;
      const bFiller = fb === 'babys-breath' || fb === 'spike' ? 1 : 0;
      return aFiller - bFiller;
    });

    interface BouquetPlacement {
      readonly spec: ResolvedFlowerSpec;
      readonly form: ReturnType<typeof resolveBotanicalForm>;
      readonly isSpider: boolean;
      readonly radial: number;
      offsetX: number;
      offsetY: number;
      offsetZ: number;
      rotX: number;
      rotZ: number;
      readonly headScale: number;
      readonly stemBow: number;
    }

    const spiderIndices: number[] = [];
    for (let i = 0; i < totalStems; i += 1) {
      const sp = ordered[i];
      if (!sp) continue;
      const fm = resolveBotanicalForm(sp.species.geometrySpec);
      if (fm === 'spider-lily' || fm === 'spider-lily-open') {
        spiderIndices.push(i);
      }
    }
    const spiderCount = spiderIndices.length;
    const placements: BouquetPlacement[] = [];

    for (let i = 0; i < totalStems; i += 1) {
      const spec = ordered[i];
      if (!spec) continue;
      const radial = totalStems === 1 ? 0 : Math.sqrt((i + 0.35) / totalStems);
      const angle = i * GOLDEN_ANGLE + 0.42;
      const norm = totalStems === 1 ? 0 : i / (totalStems - 1);
      const form = resolveBotanicalForm(spec.species.geometrySpec);
      const isSpider = form === 'spider-lily' || form === 'spider-lily-open';

      if (isSpider) {
        const sIdx = spiderIndices.indexOf(i);
        const sNorm = spiderCount <= 1 ? 0 : sIdx / (spiderCount - 1);

        // Airy Ikebana multi-tier fan distribution so wide open-crown Spider Lilies NEVER clump or overlap!
        let offsetX = 0;
        let offsetY = 1.38;
        let offsetZ = 0;

        if (spiderCount === 1) {
          offsetX = 0.04;
          offsetY = 1.48;
          offsetZ = 0.04;
        } else if (spiderCount === 2) {
          offsetX = sIdx === 0 ? -0.78 : 0.84;
          offsetY = sIdx === 0 ? 1.82 : 1.24;
          offsetZ = sIdx === 0 ? -0.18 : 0.18;
        } else if (spiderCount === 3) {
          // Graceful fountain Ikebana triangle: tall arched center-back hero + wide left-mid + sweeping right-front
          const triX = [0.06, -1.04, 1.08];
          const triY = [1.96, 1.32, 1.08];
          const triZ = [-0.26, 0.06, 0.26];
          offsetX = triX[sIdx] ?? 0;
          offsetY = triY[sIdx] ?? 1.3;
          offsetZ = triZ[sIdx] ?? 0;
        } else if (spiderCount === 4) {
          // Diamond fountain tiering: zero front-view stacking, 4 unmistakable curved emerald necks!
          const qX = [-0.14, 0.96, -1.16, 0.34];
          const qY = [2.06, 1.56, 1.28, 0.98];
          const qZ = [-0.32, -0.06, 0.14, 0.38];
          offsetX = qX[sIdx] ?? 0;
          offsetY = qY[sIdx] ?? 1.3;
          offsetZ = qZ[sIdx] ?? 0;
        } else {
          // 5+ spider lilies: airy multi-level arching fountain fan with strong horizontal + height separation!
          if (sIdx === 0) {
            offsetX = -0.08;
            offsetY = 2.12;
            offsetZ = -0.34;
          } else {
            const ringIdx = sIdx - 1;
            const ringTotal = spiderCount - 1;
            const ringFrac = ringTotal === 1 ? 0 : ringIdx / (ringTotal - 1) - 0.5; // -0.5 .. +0.5
            const sideSign = ringIdx % 2 === 0 ? -1 : 1;
            const tier = Math.floor(ringIdx / 2);
            const fanAngle = ringFrac * Math.PI * 1.25 + (rng() - 0.5) * 0.12;
            const horizSpan = Math.min(1.52, 1.05 + Math.min(4, ringTotal) * 0.11);

            if (options.arrangement === 'cascade') {
              offsetX = sideSign * (0.58 + (tier % 2) * 0.56 + rng() * 0.14);
              offsetY = 1.82 - (ringIdx / Math.max(1, ringTotal)) * 0.84;
              offsetZ = -0.18 + (ringIdx / Math.max(1, ringTotal)) * 0.54;
            } else {
              offsetX = Math.sin(fanAngle) * horizSpan * (0.9 + (tier % 2) * 0.16);
              offsetY =
                1.74 -
                Math.abs(ringFrac) * 0.72 +
                (ringIdx % 2 === 0 ? 0.18 : -0.18) -
                tier * 0.08;
              offsetZ =
                Math.cos(fanAngle) * 0.52 * (ringIdx % 2 === 0 ? -0.75 : 0.85) +
                (rng() - 0.5) * 0.14;
            }
          }
        }

        const spiderScaleBase =
          spiderCount === 1
            ? 0.92
            : spiderCount === 2
              ? 0.74
              : spiderCount === 3
                ? 0.64 - sNorm * 0.04
                : spiderCount <= 5
                  ? 0.54 - sNorm * 0.04
                  : 0.46 - sNorm * 0.03;

        const headScale = spec.scale * Math.max(0.4, spiderScaleBase);
        const rotZ = -offsetX * 0.28;
        const rotX = Math.max(-0.2, Math.min(0.24, offsetZ * 0.22 + 0.06));
        const stemBow = (offsetX >= 0 ? 1 : -1) * (0.28 + Math.abs(offsetX) * 0.22);

        placements.push({
          spec,
          form,
          isSpider: true,
          radial: clamp01(sNorm),
          offsetX,
          offsetY,
          offsetZ,
          rotX,
          rotZ,
          headScale,
          stemBow,
        });
        continue;
      }

      const domeRadius = Math.min(0.95, 0.68 + Math.min(12, totalStems) * 0.022);
      let offsetX = 0;
      let offsetY = 0.78;
      let offsetZ = 0;
      let rotX = 0.14;
      let rotZ = 0;

      if (options.arrangement === 'cascade') {
        offsetX = Math.cos(angle) * radial * domeRadius * 0.85;
        offsetY = 0.98 - norm * 0.58;
        offsetZ = Math.sin(angle) * radial * domeRadius * 0.62 + 0.16;
        rotX = 0.18 + norm * 0.24;
        rotZ = -offsetX * 0.36;
      } else if (options.arrangement === 'dome') {
        const polar = radial * 0.92;
        offsetX = Math.sin(polar) * Math.cos(angle) * domeRadius * 1.05;
        offsetY = 0.52 + Math.cos(polar) * 0.56;
        offsetZ = Math.sin(polar) * Math.sin(angle) * domeRadius * 0.92 + 0.08;
        rotX = Math.sin(angle) * polar * 0.46;
        rotZ = -Math.cos(angle) * polar * 0.46;
      } else {
        const polar = radial * 0.88;
        offsetX = Math.sin(polar) * Math.cos(angle) * domeRadius * 1.06;
        offsetY = 0.54 + Math.cos(polar) * 0.54;
        offsetZ = Math.sin(polar) * Math.sin(angle) * domeRadius * 0.9 + 0.1;
        rotX = Math.sin(angle) * polar * 0.42 + 0.08;
        rotZ = -Math.cos(angle) * polar * 0.44;
      }

      const baseScale =
        totalStems === 1
          ? 1.12
          : totalStems <= 4
            ? 0.84 - radial * 0.08
            : totalStems <= 9
              ? 0.72 - radial * 0.1
              : 0.62 - radial * 0.1;

      const fillerBoost = form === 'babys-breath' ? 1.18 : 1.0;
      const headScale = spec.scale * Math.max(0.46, baseScale * fillerBoost);

      placements.push({
        spec,
        form,
        isSpider: false,
        radial,
        offsetX,
        offsetY,
        offsetZ,
        rotX,
        rotZ,
        headScale,
        stemBow: 0,
      });
    }

    // Deterministic 3D clearance relaxation for Spider Lilies so wide crowns NEVER clip into each other!
    const spiderSlots = placements.filter((p) => p.isSpider);
    if (spiderSlots.length >= 2) {
      for (let iter = 0; iter < 12; iter += 1) {
        for (let a = 0; a < spiderSlots.length; a += 1) {
          const pa = spiderSlots[a];
          if (!pa) continue;
          for (let b = a + 1; b < spiderSlots.length; b += 1) {
            const pb = spiderSlots[b];
            if (!pb) continue;
            const dx = pb.offsetX - pa.offsetX;
            const dy = pb.offsetY - pa.offsetY;
            const dz = pb.offsetZ - pa.offsetZ;
            // Emphasize X/Y screen-plane separation so every open crown has crisp breathing room!
            const dist = Math.hypot(dx, dy * 1.1, dz * 0.72);
            const minClearance = (pa.headScale + pb.headScale) * 1.16;
            if (dist < minClearance) {
              const push = (minClearance - dist) * 0.54;
              const inv = dist > 0.001 ? 1 / dist : 1;
              const nx = dist > 0.001 ? dx * inv : a % 2 === 0 ? 1 : -1;
              const ny = dist > 0.001 ? dy * inv : 0.45;
              const nz = dist > 0.001 ? dz * inv : 0.25;
              pa.offsetX -= nx * push;
              pa.offsetY -= ny * push * 0.82;
              pa.offsetZ -= nz * push * 0.6;
              pb.offsetX += nx * push;
              pb.offsetY += ny * push * 0.82;
              pb.offsetZ += nz * push * 0.6;
            }
          }
        }
        for (const p of spiderSlots) {
          p.offsetX = Math.max(-1.62, Math.min(1.62, p.offsetX));
          p.offsetY = Math.max(0.96, Math.min(2.26, p.offsetY));
          p.offsetZ = Math.max(-0.62, Math.min(0.62, p.offsetZ));
          p.rotZ = -p.offsetX * 0.28;
          p.rotX = Math.max(-0.2, Math.min(0.24, p.offsetZ * 0.22 + 0.06));
        }
      }
    }

    for (let i = 0; i < placements.length; i += 1) {
      const p = placements[i];
      if (!p) continue;
      const { spec, isSpider, offsetX, offsetY, offsetZ, rotX, rotZ, headScale, stemBow } = p;

      const built = buildFlowerMesh({
        spec: spec.species.geometrySpec,
        palette: spec.palette,
        scale: headScale,
        seed: options.seed + i * 97 + 13,
        stemIncluded: false,
        bloomOrder: clamp01(p.radial * 0.75),
      });

      built.headGroup.position.set(0, 0, 0);
      built.group.position.set(offsetX, offsetY, offsetZ);
      built.group.rotation.set(rotX, 0, rotZ);
      group.add(built.group);

      flowerUnits.push({
        group: built.group,
        headGroup: built.headGroup,
        stemGroup: built.stemGroup,
        bloomOrder: built.bloomOrder,
        swayPhase: built.swayPhase,
        baseRotX: rotX,
        baseRotZ: rotZ,
        stemBottomY: built.stemBottomY,
        headTargetPos: new THREE.Vector3(0, 0, 0),
      });

      // Emerald stem shifted relative to STEM_BASE_Y so it grows cleanly upward!
      const stemRgb = hexToRgb(spec.palette.stem);
      const leafRgb = hexToRgb(spec.palette.leaf);
      const bottomX = -offsetX * (isSpider ? 0.14 : 0.25);
      const bottomZ = -offsetZ * (isSpider ? 0.12 : 0.22);

      if (isSpider) {
        // Graceful S-curved arching emerald scape emerging dynamically from the pleated wrap into the pale spathe collar!
        const neckOffset = 0.14 * headScale;
        const endX = offsetX + Math.sin(rotZ) * neckOffset;
        const endY = offsetY - Math.cos(rotZ) * Math.cos(rotX) * neckOffset - STEM_BASE_Y;
        const endZ = offsetZ - Math.sin(rotX) * neckOffset;
        const waistLocalY = WAIST_Y - STEM_BASE_Y;
        const waistX = offsetX * 0.06;
        const waistZ = offsetZ * 0.06;

        // Smooth 10-point fountain cubic Bezier arch above the waist so long emerald necks curve visibly out of the wrap!
        const pStart = new THREE.Vector3(waistX, waistLocalY, waistZ);
        const pCtrl1 = new THREE.Vector3(
          offsetX * 0.16 - stemBow * 0.24,
          waistLocalY + (endY - waistLocalY) * 0.46,
          offsetZ * 0.25,
        );
        const pCtrl2 = new THREE.Vector3(
          offsetX * 0.72 + stemBow * 0.48,
          waistLocalY + (endY - waistLocalY) * 0.84,
          offsetZ * 0.84,
        );
        const pEnd = new THREE.Vector3(endX, endY, endZ);

        const curvePts: THREE.Vector3[] = [new THREE.Vector3(bottomX, 0, bottomZ)];
        const curveRadii: number[] = [0.028];
        const segs = 10;
        for (let k = 0; k <= segs; k += 1) {
          const t = k / segs;
          const omt = 1 - t;
          const x =
            omt * omt * omt * pStart.x +
            3 * omt * omt * t * pCtrl1.x +
            3 * omt * t * t * pCtrl2.x +
            t * t * t * pEnd.x;
          const y =
            omt * omt * omt * pStart.y +
            3 * omt * omt * t * pCtrl1.y +
            3 * omt * t * t * pCtrl2.y +
            t * t * t * pEnd.y;
          const z =
            omt * omt * omt * pStart.z +
            3 * omt * omt * t * pCtrl1.z +
            3 * omt * t * t * pCtrl2.z +
            t * t * t * pEnd.z;
          curvePts.push(new THREE.Vector3(x, y, z));
          curveRadii.push(0.03 - t * 0.008);
        }

        stemBuilder.addTaperedTube(curvePts, curveRadii, 7, (t) =>
          lerpRgb(stemRgb, leafRgb, clamp01(0.18 + t * 0.52)),
        );
      } else {
        stemBuilder.addTaperedTube(
          [
            new THREE.Vector3(bottomX, 0, bottomZ),
            new THREE.Vector3(offsetX * 0.22, WAIST_Y - STEM_BASE_Y, offsetZ * 0.22),
            new THREE.Vector3(offsetX, offsetY - 0.14 - STEM_BASE_Y, offsetZ),
          ],
          [0.028, 0.03, 0.026],
          6,
          (t) => lerpRgb(stemRgb, leafRgb, t * 0.5),
        );
      }
    }

    // Lush emerald foliage collar framing the blooms 360° inside the wrap lip
    const leafCount = Math.max(14, Math.min(22, totalStems + 9));
    const fallbackPalette = options.flowers[0]?.palette;
    if (fallbackPalette) {
      for (let l = 0; l < leafCount; l += 1) {
        const a = (l / leafCount) * Math.PI * 2 + 0.14;
        const pal = options.flowers[l % options.flowers.length]?.palette ?? fallbackPalette;
        const r = 0.52 + (l % 2) * 0.18;
        addLeafMesh(foliageBuilder, 'serrated', pal, {
          originX: Math.cos(a) * r * 0.62,
          originY: 0.36 + (l % 2) * 0.12,
          originZ: Math.sin(a) * r * 0.54,
          side: 1,
          yaw: -a,
          pitch: 0.24,
          droop: 0.26,
          scale: 1.08 + (l % 3) * 0.1,
        });
      }
      const foliageMat = createBotanicalMaterial({ roughness: 0.66, opacity: 1 });
      foliageMat.transparent = true;
      foliageMaterials.push(foliageMat);
      foliageGroup.add(new THREE.Mesh(foliageBuilder.toBufferGeometry(), foliageMat));
      group.add(foliageGroup);
    }

    stemsGroup.add(
      new THREE.Mesh(stemBuilder.toBufferGeometry(), createBotanicalMaterial({ roughness: 0.72 })),
    );
    group.add(stemsGroup);

    const wrapBuilt = buildWrapMesh(options.wrap);
    group.add(wrapBuilt.group);

    const ribbonBuilt = buildRibbonMesh(options.ribbon);
    group.add(ribbonBuilt.group);

    return {
      group,
      flowerUnits,
      stemsGroup,
      foliageGroup,
      foliageMaterials,
      wrapGroup: wrapBuilt.group,
      wrapMaterials: wrapBuilt.materials,
      ribbonGroup: ribbonBuilt.group,
      ribbonMaterials: ribbonBuilt.materials,
      tagAnchor: ribbonBuilt.tagAnchor,
    };
  }

  // Open airy garden cluster / single-stem (Video 4 @walls.ascii — zero wrap, tall stems rising from ground!)
  for (let i = 0; i < totalStems; i += 1) {
    const spec = expanded[i];
    if (!spec) continue;
    const form = resolveBotanicalForm(spec.species.geometrySpec);
    const isSpider = form === 'spider-lily' || form === 'spider-lily-open';
    const frac = totalStems === 1 ? 0 : i / (totalStems - 1) - 0.5;
    const maxSpan = isSpider
      ? Math.min(4.6, 2.0 + totalStems * 0.62)
      : Math.min(3.5, 1.45 + totalStems * 0.44);
    const spreadX = totalStems === 1 ? 0 : frac * maxSpan;
    const archY =
      totalStems === 1
        ? 0
        : (Math.cos(frac * Math.PI * 1.15) - 0.22) * (isSpider ? 0.92 : 0.72) +
          (i % 2 === 0 ? 0.28 : -0.24);
    const baseZ = totalStems === 1 ? 0 : Math.sin(i * GOLDEN_ANGLE) * (isSpider ? 0.52 : 0.38);
    const heightScale =
      spec.scale *
      (totalStems === 1
        ? 1.15
        : (isSpider ? 0.56 : 0.66) + 0.16 * Math.cos(frac * Math.PI) + (rng() - 0.5) * 0.06);
    const rotZ = totalStems === 1 ? 0 : -spreadX * (isSpider ? 0.16 : 0.22);

    const gardenSpec =
      totalStems > 1
        ? {
            ...spec.species.geometrySpec,
            stemHeight: Math.min(2.85, spec.species.geometrySpec.stemHeight * 1.28),
            stemCurvature: isSpider
              ? (frac >= 0 ? 1 : -1) * (0.28 + Math.abs(frac) * 0.38)
              : spec.species.geometrySpec.stemCurvature,
          }
        : spec.species.geometrySpec;

    const built = buildFlowerMesh({
      spec: gardenSpec,
      palette: spec.palette,
      scale: heightScale,
      seed: options.seed + i * 71 + 19,
      stemIncluded: true,
      bloomOrder: totalStems === 1 ? 0 : clamp01(Math.abs(frac) * 1.4),
    });

    built.group.position.set(spreadX * 0.78, archY, baseZ);
    built.group.rotation.set(0.05 + Math.abs(frac) * 0.08, 0, rotZ);
    group.add(built.group);

    flowerUnits.push({
      group: built.group,
      headGroup: built.headGroup,
      stemGroup: built.stemGroup,
      bloomOrder: built.bloomOrder,
      swayPhase: built.swayPhase,
      baseRotX: 0.05 + Math.abs(frac) * 0.08,
      baseRotZ: rotZ,
      stemBottomY: built.stemBottomY,
      headTargetPos: built.headTargetPos,
    });
  }

  return {
    group,
    flowerUnits,
    stemsGroup: null,
    foliageGroup: null,
    foliageMaterials: [],
    wrapGroup: null,
    wrapMaterials: [],
    ribbonGroup: null,
    ribbonMaterials: [],
    tagAnchor: [0.34, -0.5, 0.2],
  };
}
