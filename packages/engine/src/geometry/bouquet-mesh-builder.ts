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

    for (let i = 0; i < totalStems; i += 1) {
      const spec = ordered[i];
      if (!spec) continue;
      const radial = totalStems === 1 ? 0 : Math.sqrt((i + 0.35) / totalStems);
      const angle = i * GOLDEN_ANGLE + 0.42;
      const norm = totalStems === 1 ? 0 : i / (totalStems - 1);
      const form = resolveBotanicalForm(spec.species.geometrySpec);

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

      const isSpider = form === 'spider-lily' || form === 'spider-lily-open';
      if (isSpider) {
        // Lift dramatic Spider Lily umbels cleanly above the pleated wrap collar & keep upright so filaments never poke through the wrap!
        offsetY += 0.24;
        rotX *= 0.35;
        rotZ *= 0.55;
      }

      const baseScale =
        totalStems === 1
          ? 1.12
          : totalStems <= 4
            ? 0.84 - radial * 0.08
            : totalStems <= 9
              ? 0.72 - radial * 0.1
              : 0.62 - radial * 0.1;

      const fillerBoost = form === 'babys-breath' ? 1.18 : isSpider ? 1.04 : 1.0;
      const headScale = spec.scale * Math.max(0.46, baseScale * fillerBoost);

      const built = buildFlowerMesh({
        spec: spec.species.geometrySpec,
        palette: spec.palette,
        scale: headScale,
        seed: options.seed + i * 97 + 13,
        stemIncluded: false,
        bloomOrder: clamp01(radial * 0.75),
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

      // Converging emerald stem shifted relative to STEM_BASE_Y so it grows cleanly upward!
      const stemRgb = hexToRgb(spec.palette.stem);
      const leafRgb = hexToRgb(spec.palette.leaf);
      const bottomX = -offsetX * 0.25;
      const bottomZ = -offsetZ * 0.22;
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
    const frac = totalStems === 1 ? 0 : i / (totalStems - 1) - 0.5;
    const maxSpan = Math.min(3.5, 1.45 + totalStems * 0.44);
    const spreadX = totalStems === 1 ? 0 : frac * maxSpan;
    const archY =
      totalStems === 1
        ? 0
        : (Math.cos(frac * Math.PI * 1.15) - 0.22) * 0.72 + (i % 2 === 0 ? 0.26 : -0.24);
    const baseZ = totalStems === 1 ? 0 : Math.sin(i * GOLDEN_ANGLE) * 0.38;
    const heightScale =
      spec.scale *
      (totalStems === 1 ? 1.15 : 0.66 + 0.18 * Math.cos(frac * Math.PI) + (rng() - 0.5) * 0.06);
    const rotZ = totalStems === 1 ? 0 : -spreadX * 0.22;

    const gardenSpec =
      totalStems > 1
        ? {
            ...spec.species.geometrySpec,
            stemHeight: Math.min(2.8, spec.species.geometrySpec.stemHeight * 1.28),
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
