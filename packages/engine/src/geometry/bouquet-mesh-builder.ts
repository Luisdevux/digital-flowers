import type { GiftArrangement, RibbonConfig, WrapConfig } from '@digital-flowers/domain';
import * as THREE from 'three';
import { hexToRgb, lerpRgb, scaleRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { ResolvedFlowerSpec } from '../core/types.js';
import { addLeafMesh, buildFlowerMesh, createBotanicalMaterial } from './flower-mesh-builder.js';
import { IndexedMeshBuilder } from './mesh-utils.js';

const GOLDEN_ANGLE = 2.399963229728653;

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
}

export interface BuiltBouquetMesh {
  readonly group: THREE.Group;
  readonly flowerUnits: readonly BouquetFlowerUnit[];
  readonly wrapGroup: THREE.Group | null;
  readonly ribbonGroup: THREE.Group | null;
  readonly tagAnchor: readonly [number, number, number];
}

function buildWrapMesh(wrap: WrapConfig): THREE.Group {
  const group = new THREE.Group();
  const baseRgb = hexToRgb(wrap.baseColor);
  const edgeRgb = hexToRgb(wrap.edgeColor);
  const darkBase = scaleRgb(baseRgb, 0.56);

  const waistY = -0.58;
  const bottomY = -1.32;
  const topY = wrap.style === 'minimal-sleeve' ? 0.24 : 0.44;
  const layers = Math.max(1, Math.min(3, wrap.foldLayers));

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers === 1 ? 0 : layer / (layers - 1);
    const builder = new IndexedMeshBuilder();
    const uSteps = 22;
    const vSteps = 56;
    const spread = 1 + layerT * 0.1;
    const pleatAmp = wrap.style === 'kraft' ? 0.085 : 0.062;

    builder.addSurfaceGrid(uSteps, vSteps, (u, v) => {
      const angle = v * Math.PI * 2 + layer * 0.42;
      const y = bottomY + u * (topY - bottomY);
      const distFromWaist = y - waistY;
      const baseR =
        distFromWaist >= 0
          ? 0.22 + Math.pow(distFromWaist / (topY - waistY), 0.92) * 0.84 * spread
          : 0.22 + (Math.abs(distFromWaist) / (waistY - bottomY)) * 0.34;

      const pleatFreq = wrap.style === 'kraft' ? 7 : 6;
      const pleat = Math.sin(angle * pleatFreq + layerT * 1.8) * pleatAmp * Math.pow(u, 1.1);
      // Tall florist collar rising at the back (-sin(angle) > 0 => -Z)
      const backCollar = Math.max(0, -Math.sin(angle)) * (wrap.style === 'minimal-sleeve' ? 0.18 : 0.52) * Math.pow(u, 1.25);
      // Diagonal front fold wings for realistic layered paper wrap
      const sideFlaps = Math.abs(Math.cos(angle)) * 0.16 * Math.pow(u, 1.35) * (layer === 0 ? 1 : 0.65);

      const r = baseR + pleat;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r * 0.86;
      const fy = y + backCollar + sideFlaps;

      const isTopRim = u > 0.92;
      const isFoldRidge = Math.abs(Math.cos(angle * pleatFreq + layerT * 1.8)) > 0.9;
      const shade = clamp01(0.2 + u * 0.55 + (isFoldRidge ? 0.2 : 0) + (isTopRim ? 0.26 : 0));
      const col = isTopRim
        ? lerpRgb(baseRgb, edgeRgb, 0.92)
        : lerpRgb(darkBase, edgeRgb, shade * 0.72);

      return { x, y: fy, z, r: col[0], g: col[1], b: col[2] };
    });

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: wrap.style === 'translucent-veil' ? 0.42 : 0.78,
      metalness: wrap.style === 'translucent-veil' ? 0.08 : 0.02,
      side: THREE.DoubleSide,
      transparent: wrap.opacity < 0.98,
      opacity: Math.max(0.58, wrap.opacity - layerT * 0.08),
    });

    group.add(new THREE.Mesh(builder.toBufferGeometry(), mat));
  }

  return group;
}

function buildRibbonMesh(ribbon: RibbonConfig): {
  readonly group: THREE.Group;
  readonly tagAnchor: readonly [number, number, number];
} {
  const group = new THREE.Group();
  const baseRgb = hexToRgb(ribbon.color);
  const hiRgb = hexToRgb(ribbon.highlightColor);
  const darkRgb = scaleRgb(baseRgb, 0.55);
  const waistY = -0.58;
  const bandHalfH = 0.075 * ribbon.width;

  const ribbonMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: ribbon.style === 'velvet-band' ? 0.82 : ribbon.style === 'twine' ? 0.92 : 0.3,
    metalness: ribbon.style === 'satin-bow' ? 0.18 : 0.04,
    side: THREE.DoubleSide,
  });

  const builder = new IndexedMeshBuilder();

  // Waist band collar
  builder.addSurfaceGrid(4, 36, (u, v) => {
    const angle = v * Math.PI * 2;
    const h = (u * 2 - 1) * bandHalfH;
    const r = 0.25 + Math.sin(u * Math.PI) * 0.012;
    const sheen = clamp01(0.38 + 0.5 * Math.cos(angle - 0.5) + 0.12 * Math.sin(u * Math.PI));
    const col = lerpRgb(darkRgb, hiRgb, sheen);
    return {
      x: Math.cos(angle) * r,
      y: waistY + h,
      z: Math.sin(angle) * r * 0.9,
      r: col[0],
      g: col[1],
      b: col[2],
    };
  });

  // Plump sculpted center knot
  builder.addSphere(0, waistY, 0.255, 0.095 * Math.min(1.4, ribbon.width), 0.088 * Math.min(1.4, ribbon.width), 0.068, 8, 14, (u) =>
    lerpRgb(baseRgb, hiRgb, clamp01(0.28 + Math.sin(u * Math.PI) * 0.65)),
  );

  // Dual wide satin bow loops
  const loopScale =
    ribbon.style === 'satin-bow'
      ? 1.12
      : ribbon.style === 'velvet-band'
        ? 0.98
        : ribbon.style === 'silk-knot'
          ? 0.72
          : 0.48;

  for (const side of [-1, 1] as const) {
    builder.addSurfaceGrid(28, 6, (u, v) => {
      const t = u * Math.PI * 2;
      const strip = (v - 0.5) * bandHalfH * 2.1;
      const loopR = Math.sin(u * Math.PI);
      const lx = side * (0.04 + loopR * 0.46 * loopScale);
      const ly = waistY + Math.sin(t) * 0.19 * loopScale * (0.45 + 0.55 * loopR) + strip * 0.72;
      const lz = 0.24 + loopR * 0.14 + Math.cos(t) * 0.045;
      const sheen = clamp01(0.22 + 0.72 * Math.sin(u * Math.PI) * (0.6 + 0.4 * Math.sin(v * Math.PI)));
      const col = lerpRgb(darkRgb, hiRgb, sheen);
      return { x: lx, y: ly, z: lz, r: col[0], g: col[1], b: col[2] };
    });
  }

  // Flowing ribbon tails with angled notch ends
  for (const side of [-1, 1] as const) {
    builder.addSurfaceGrid(16, 4, (u, v) => {
      const wOff = (v - 0.5) * bandHalfH * 1.55;
      const fork = u > 0.88 ? Math.abs(v - 0.5) * 0.12 * ((u - 0.88) / 0.12) : 0;
      const tx = side * (0.06 + u * 0.34 + Math.sin(u * Math.PI) * 0.04) + wOff;
      const ty = waistY - u * 0.62 + fork;
      const tz = 0.25 + Math.sin(u * Math.PI * 0.85) * 0.09;
      const sheen = clamp01(0.28 + 0.62 * (1 - u * 0.55) * (0.5 + 0.5 * Math.sin(v * Math.PI)));
      const col = lerpRgb(darkRgb, hiRgb, sheen);
      return { x: tx, y: ty, z: tz, r: col[0], g: col[1], b: col[2] };
    });
  }

  const tagAnchor: readonly [number, number, number] = [0.54, waistY - 0.26, 0.32];
  if (ribbon.hasTag) {
    builder.addTaperedTube(
      [
        new THREE.Vector3(0.06, waistY - 0.02, 0.26),
        new THREE.Vector3(0.28, waistY - 0.14, 0.3),
        new THREE.Vector3(tagAnchor[0], tagAnchor[1], tagAnchor[2]),
      ],
      [0.011, 0.009, 0.009],
      5,
      () => hiRgb,
    );
  }

  group.add(new THREE.Mesh(builder.toBufferGeometry(), ribbonMat));
  return { group, tagAnchor };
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
    const foliageBuilder = new IndexedMeshBuilder();
    const stemBuilder = new IndexedMeshBuilder();

    for (let i = 0; i < totalStems; i += 1) {
      const spec = expanded[i];
      if (!spec) continue;
      const radial = totalStems === 1 ? 0 : Math.sqrt(i / totalStems);
      const angle = i * GOLDEN_ANGLE + 0.35;
      const norm = totalStems === 1 ? 0 : i / (totalStems - 1);

      let offsetX = 0;
      let offsetY = 0.68;
      let offsetZ = 0;
      let rotX = 0.25;
      let rotZ = 0;

      if (options.arrangement === 'cascade') {
        offsetX = Math.cos(angle) * radial * 0.68;
        offsetY = 0.88 - norm * 0.46;
        offsetZ = Math.sin(angle) * radial * 0.54 + 0.08;
        rotX = 0.18 + norm * 0.18;
        rotZ = -offsetX * 0.34;
      } else if (options.arrangement === 'dome') {
        offsetX = Math.cos(angle) * radial * 0.72;
        offsetY = 0.88 - radial * radial * 0.32;
        offsetZ = Math.sin(angle) * radial * 0.62;
        rotX = Math.sin(angle) * radial * 0.38;
        rotZ = -Math.cos(angle) * radial * 0.38;
      } else {
        // spiral-classic: tight, full 360-degree rounded crown with distinct spaced blooms (Videos 3 & 6)
        offsetX = Math.cos(angle) * radial * 0.74;
        offsetY = 0.86 - radial * 0.26;
        offsetZ = Math.sin(angle) * radial * 0.64;
        rotX = Math.sin(angle) * radial * 0.36;
        rotZ = -Math.cos(angle) * radial * 0.36;
      }

      const headScale =
        spec.scale * (totalStems === 1 ? 1.12 : Math.max(0.56, 0.72 - radial * 0.12));

      const built = buildFlowerMesh({
        spec: spec.species.geometrySpec,
        palette: spec.palette,
        scale: headScale,
        seed: options.seed + i * 97 + 13,
        stemIncluded: false,
        bloomOrder: clamp01(radial * 0.7),
      });

      // Center flower head cleanly on pivot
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
      });

      // Converging green stem down into wrap cone
      const stemRgb = hexToRgb(spec.palette.stem);
      const leafRgb = hexToRgb(spec.palette.leaf);
      const bottomX = -offsetX * 0.28;
      const bottomZ = -offsetZ * 0.24;
      stemBuilder.addTaperedTube(
        [
          new THREE.Vector3(bottomX, -1.26, bottomZ),
          new THREE.Vector3(offsetX * 0.25, -0.58, offsetZ * 0.25),
          new THREE.Vector3(offsetX, offsetY - 0.12, offsetZ),
        ],
        [0.028, 0.03, 0.026],
        6,
        (t) => lerpRgb(stemRgb, leafRgb, t * 0.5),
      );
    }

    // Lush emerald collar of leaves all 360° around the blooms
    const leafCount = Math.max(12, Math.min(20, totalStems + 8));
    const fallbackPalette = options.flowers[0]?.palette;
    if (fallbackPalette) {
      for (let l = 0; l < leafCount; l += 1) {
        const a = (l / leafCount) * Math.PI * 2 + 0.12;
        const pal = options.flowers[l % options.flowers.length]?.palette ?? fallbackPalette;
        const r = 0.42 + (l % 2) * 0.16;
        addLeafMesh(foliageBuilder, 'oval', pal, {
          originX: Math.cos(a) * r * 0.55,
          originY: 0.34 + (l % 2) * 0.1,
          originZ: Math.sin(a) * r * 0.48,
          side: 1,
          yaw: -a,
          pitch: 0.22,
          droop: 0.28,
          scale: 1.05 + (l % 3) * 0.1,
        });
      }
      group.add(
        new THREE.Mesh(
          foliageBuilder.toBufferGeometry(),
          createBotanicalMaterial({ roughness: 0.68 }),
        ),
      );
    }

    group.add(
      new THREE.Mesh(stemBuilder.toBufferGeometry(), createBotanicalMaterial({ roughness: 0.72 })),
    );

    const wrapGroup = buildWrapMesh(options.wrap);
    group.add(wrapGroup);

    const ribbon = buildRibbonMesh(options.ribbon);
    group.add(ribbon.group);

    return {
      group,
      flowerUnits,
      wrapGroup,
      ribbonGroup: ribbon.group,
      tagAnchor: ribbon.tagAnchor,
    };
  }

  // Open airy garden cluster / single-stem (Video 4 @walls.ascii — zero wrap, fanned staggered blooms!)
  for (let i = 0; i < totalStems; i += 1) {
    const spec = expanded[i];
    if (!spec) continue;
    const frac = totalStems === 1 ? 0 : i / (totalStems - 1) - 0.5; // -0.5..0.5
    const spreadX = totalStems === 1 ? 0 : frac * Math.min(2.3, 0.9 + totalStems * 0.28);
    const staggerY =
      totalStems === 1
        ? 0
        : (Math.cos(frac * Math.PI * 1.1) - 0.35) * 0.55 + (i % 2 === 0 ? 0.14 : -0.14);
    const baseZ = totalStems === 1 ? 0 : Math.sin(i * GOLDEN_ANGLE) * 0.28;
    const heightScale =
      spec.scale *
      (totalStems === 1 ? 1.15 : 0.78 + 0.27 * Math.cos(frac * Math.PI) + (rng() - 0.5) * 0.08);
    const rotZ = totalStems === 1 ? 0 : -spreadX * 0.34;

    const built = buildFlowerMesh({
      spec: spec.species.geometrySpec,
      palette: spec.palette,
      scale: heightScale,
      seed: options.seed + i * 71 + 19,
      stemIncluded: true,
      bloomOrder: totalStems === 1 ? 0 : clamp01(Math.abs(frac) * 1.4),
    });

    // Fan blooms outward from a compact lower stem cluster so all lilies shine individually
    built.group.position.set(spreadX * 0.55, staggerY, baseZ);
    built.group.rotation.set(0.08 + Math.abs(frac) * 0.12, 0, rotZ);
    group.add(built.group);

    flowerUnits.push({
      group: built.group,
      headGroup: built.headGroup,
      stemGroup: built.stemGroup,
      bloomOrder: built.bloomOrder,
      swayPhase: built.swayPhase,
      baseRotX: 0.08 + Math.abs(frac) * 0.12,
      baseRotZ: rotZ,
    });
  }

  return {
    group,
    flowerUnits,
    wrapGroup: null,
    ribbonGroup: null,
    tagAnchor: [0.34, -0.5, 0.2],
  };
}
