import type { GiftArrangement, RibbonConfig, WrapConfig } from '@digital-flowers/domain';
import { hexToRgb, lerpRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { PointCloudBuffer, ResolvedFlowerSpec } from '../core/types.js';
import { createMutablePointCloud, finalizePointCloud, pushPoint } from '../core/types.js';
import { appendLeaf, generateFlowerPoints } from './flower-generator.js';
import { mergePointClouds } from './particles-generator.js';

const GOLDEN_ANGLE = 2.399963229728653;

export interface GenerateBouquetOptions {
  readonly flowers: readonly ResolvedFlowerSpec[];
  readonly arrangement: GiftArrangement;
  readonly wrap: WrapConfig;
  readonly ribbon: RibbonConfig;
  readonly seed: number;
  readonly density?: number;
}

export interface GeneratedBouquet {
  readonly cloud: PointCloudBuffer;
  readonly tagAnchor: readonly [number, number, number];
}

/**
 * Generates a crisp folded pleated paper wrap cone around the bouquet stems.
 */
function generateWrapPoints(wrap: WrapConfig, seed: number, density: number): PointCloudBuffer {
  const rng = createPrng(seed + 101);
  const cloud = createMutablePointCloud();
  const baseRgb = hexToRgb(wrap.baseColor);
  const edgeRgb = hexToRgb(wrap.edgeColor);

  const layers = Math.max(1, wrap.foldLayers);
  const topY = wrap.style === 'minimal-sleeve' ? 0.18 : 0.34;
  const bottomY = -1.2;
  const waistY = -0.52;

  const uSteps = Math.max(18, Math.round(28 * density));
  const angleSteps = Math.max(36, Math.round(64 * density));

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers === 1 ? 0 : layer / (layers - 1);
    const layerSpread = 1 + layerT * 0.12;
    const pleatAmp = wrap.style === 'kraft' ? 0.085 : 0.06;

    for (let iu = 0; iu <= uSteps; iu += 1) {
      const u = iu / uSteps;
      const y = bottomY + u * (topY - bottomY);
      const distFromWaist = y - waistY;
      const baseR =
        distFromWaist >= 0
          ? 0.2 + (distFromWaist / (topY - waistY)) * 0.72 * layerSpread
          : 0.2 + (Math.abs(distFromWaist) / (waistY - bottomY)) * 0.28;

      const isRim = iu >= uSteps - 1;

      for (let ia = 0; ia < angleSteps; ia += 1) {
        const angle = (ia / angleSteps) * Math.PI * 2 + layer * 0.28;
        const pleat = Math.sin(angle * (5 + layer) + layerT * 2) * pleatAmp * Math.max(0, u - 0.25);
        // Back collar rises slightly higher to frame the blooms just like a florist bouquet
        const backCollar = Math.max(0, -Math.sin(angle)) * 0.38 * Math.pow(u, 1.3);
        const r = baseR + pleat;

        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r * 0.84;
        const fy = y + backCollar;

        // Emphasize front-facing edges & vertical pleats
        const isPleatRidge = Math.abs(Math.cos(angle * (5 + layer) + layerT * 2)) > 0.92;
        const isHighlight = isRim || isPleatRidge;
        const color = isHighlight
          ? lerpRgb(baseRgb, edgeRgb, isRim ? 0.95 : 0.65)
          : lerpRgb(baseRgb, edgeRgb, clamp01(0.18 + 0.42 * u));

        pushPoint(
          cloud,
          x,
          fy,
          z,
          color[0],
          color[1],
          color[2],
          isRim ? 0.92 : isPleatRidge ? 0.68 : 0.24 + u * 0.32,
          isRim ? 0.044 : 0.038,
          Math.max(0.55, wrap.opacity) * (isRim ? 1.0 : 0.78),
          rng() * Math.PI * 2,
          clamp01(0.06 + u * 0.18),
        );
      }
    }
  }

  return finalizePointCloud(cloud);
}

/**
 * Generates a dense, luminous satin/velvet bow around the bouquet waist with flowing tails.
 */
function generateRibbonPoints(
  ribbon: RibbonConfig,
  seed: number,
  density: number,
): { cloud: PointCloudBuffer; tagAnchor: readonly [number, number, number] } {
  const rng = createPrng(seed + 211);
  const cloud = createMutablePointCloud();
  const baseRgb = hexToRgb(ribbon.color);
  const hiRgb = hexToRgb(ribbon.highlightColor);
  const waistY = -0.52;
  const bandHalfH = 0.06 * ribbon.width;

  // Dense waist wrap
  const bandAngles = Math.max(40, Math.round(68 * density));
  for (let row = -2; row <= 2; row += 1) {
    const h = (row / 2) * bandHalfH;
    for (let ia = 0; ia < bandAngles; ia += 1) {
      const angle = (ia / bandAngles) * Math.PI * 2;
      const r = 0.22;
      const shade = clamp01(0.45 + 0.5 * Math.cos(angle - 0.6) + (row === 0 ? 0.15 : 0));
      const color = lerpRgb(baseRgb, hiRgb, shade);
      pushPoint(
        cloud,
        Math.cos(angle) * r,
        waistY + h,
        Math.sin(angle) * r * 0.88,
        color[0],
        color[1],
        color[2],
        0.78 + shade * 0.18,
        0.042,
        0.98,
        rng() * Math.PI * 2,
        0.08,
      );
    }
  }

  // Center knot
  for (let r = 0; r < 18; r += 1) {
    const a = r * GOLDEN_ANGLE;
    const rad = Math.sqrt(r / 18) * 0.08;
    pushPoint(
      cloud,
      Math.cos(a) * rad,
      waistY + Math.sin(a) * rad * 0.85,
      0.26,
      hiRgb[0],
      hiRgb[1],
      hiRgb[2],
      0.92,
      0.046,
      1.0,
      rng() * Math.PI * 2,
      0.1,
    );
  }

  // Dual sculpted 3D bow loops
  const loopScale =
    ribbon.style === 'satin-bow'
      ? 1.05
      : ribbon.style === 'velvet-band'
        ? 0.92
        : ribbon.style === 'silk-knot'
          ? 0.68
          : 0.45;
  const uSteps = Math.max(22, Math.round(34 * density));
  for (const side of [-1, 1] as const) {
    for (let row = -2; row <= 2; row += 1) {
      const stripOff = (row / 2) * bandHalfH * 1.15;
      for (let i = 0; i <= uSteps; i += 1) {
        const t = (i / uSteps) * Math.PI * 2;
        const lx = side * (0.04 + Math.sin(t * 0.5) * 0.42 * loopScale);
        const ly = waistY + Math.sin(t) * 0.16 * loopScale * (0.62 + 0.38 * Math.sin(t * 0.5)) + stripOff;
        const lz = 0.25 + Math.sin(t * 0.5) * 0.09;
        const shade = clamp01(0.35 + 0.6 * Math.sin(t * 0.5));
        const color = lerpRgb(baseRgb, hiRgb, shade);
        pushPoint(
          cloud,
          lx,
          ly,
          lz,
          color[0],
          color[1],
          color[2],
          0.74 + shade * 0.22,
          0.042,
          0.98,
          rng() * Math.PI * 2,
          0.12,
        );
      }
    }
  }

  // Flowing ribbon tails
  const tailSteps = Math.max(18, Math.round(28 * density));
  for (const side of [-1, 1] as const) {
    for (let row = -1; row <= 1; row += 1) {
      const wOff = row * 0.025 * ribbon.width;
      for (let i = 0; i <= tailSteps; i += 1) {
        const u = i / tailSteps;
        const tx = side * (0.06 + u * 0.3 + Math.sin(u * Math.PI) * 0.04) + wOff;
        const ty = waistY - u * 0.54;
        const tz = 0.24 + Math.sin(u * Math.PI * 0.8) * 0.06;
        const shade = clamp01(0.35 + 0.55 * (1 - u));
        const color = lerpRgb(baseRgb, hiRgb, shade);
        pushPoint(
          cloud,
          tx,
          ty,
          tz,
          color[0],
          color[1],
          color[2],
          0.62 + shade * 0.25,
          0.04,
          0.95,
          rng() * Math.PI * 2,
          0.14 + u * 0.06,
        );
      }
    }
  }

  const tagAnchor: readonly [number, number, number] = [0.46, waistY - 0.26, 0.3];

  if (ribbon.hasTag) {
    const stringSteps = 16;
    for (let i = 0; i <= stringSteps; i += 1) {
      const u = i / stringSteps;
      pushPoint(
        cloud,
        0.06 + (tagAnchor[0] - 0.06) * u,
        waistY + (tagAnchor[1] - waistY) * u,
        0.25 + (tagAnchor[2] - 0.25) * u,
        hiRgb[0],
        hiRgb[1],
        hiRgb[2],
        0.4,
        0.026,
        0.88,
        rng() * Math.PI * 2,
        0.16,
      );
    }
  }

  return { cloud: finalizePointCloud(cloud), tagAnchor };
}

export function generateBouquetPoints(options: GenerateBouquetOptions): GeneratedBouquet {
  const density = options.density ?? 1;
  const expanded: Array<{ spec: ResolvedFlowerSpec; index: number }> = [];

  for (const item of options.flowers) {
    for (let q = 0; q < item.quantity; q += 1) {
      expanded.push({ spec: item, index: expanded.length });
    }
  }

  const totalStems = Math.max(1, expanded.length);
  const perStemDensity = Math.max(0.42, density * Math.min(1.05, 2.5 / Math.sqrt(totalStems)));
  const clouds: PointCloudBuffer[] = [];

  // Tight, lush florist arrangement centered squarely above the wrap collar (zero hollow gap!)
  for (const entry of expanded) {
    const i = entry.index;
    const norm = totalStems === 1 ? 0 : i / (totalStems - 1);
    const radial = totalStems === 1 ? 0 : Math.sqrt(i / totalStems);
    const angle = i * GOLDEN_ANGLE + 0.4;

    let offsetX = 0;
    let offsetY = 0.28;
    let offsetZ = 0.06;
    let tiltX = 0.56;
    let tiltZ = 0;

    if (options.arrangement === 'single-stem') {
      offsetX = (i - (totalStems - 1) * 0.5) * 0.22;
      offsetY = 0.08;
      offsetZ = 0;
      tiltX = 0.48;
      tiltZ = -offsetX * 0.22;
    } else if (options.arrangement === 'cascade') {
      offsetX = Math.cos(angle) * radial * 0.58;
      offsetY = 0.62 - norm * 0.54;
      offsetZ = Math.sin(angle) * radial * 0.36 + 0.14;
      tiltX = 0.62 + norm * 0.26;
      tiltZ = -offsetX * 0.5;
    } else if (options.arrangement === 'dome') {
      offsetX = Math.cos(angle) * radial * 0.64;
      offsetY = 0.62 - radial * radial * 0.34;
      offsetZ = Math.sin(angle) * radial * 0.46 + 0.1;
      tiltX = 0.52 + Math.sin(angle) * radial * 0.32;
      tiltZ = -Math.cos(angle) * radial * 0.45;
    } else {
      // spiral-classic — tight rounded crown like Video 3
      offsetX = Math.cos(angle) * radial * 0.6;
      offsetY = 0.58 - radial * 0.26;
      offsetZ = Math.sin(angle) * radial * 0.42 + 0.1;
      tiltX = 0.5 + Math.sin(angle) * radial * 0.3;
      tiltZ = -Math.cos(angle) * radial * 0.44;
    }

    const headScale =
      entry.spec.scale *
      (totalStems === 1 ? 1.1 : Math.max(0.68, 0.92 - radial * 0.18));

    const stemCloud = generateFlowerPoints({
      spec: entry.spec.species.geometrySpec,
      palette: entry.spec.palette,
      scale: headScale,
      seed: options.seed + i * 97 + 13,
      density: perStemDensity,
      bloomOrderOffset: clamp01(radial * 0.62),
      stemIncluded: options.arrangement === 'single-stem',
    });

    // Offset cleanly into bouquet crown (subtract flower's default stemTopY when stemIncluded is false)
    const crownBaseY =
      options.arrangement === 'single-stem'
        ? 0
        : entry.spec.species.geometrySpec.stemHeight * headScale * 0.34;

    const positions = new Float32Array(stemCloud.positions.length);
    const morphOrigins = new Float32Array(stemCloud.morphOrigins.length);
    const cosZ = Math.cos(tiltZ);
    const sinZ = Math.sin(tiltZ);
    const cosX = Math.cos(tiltX);
    const sinX = Math.sin(tiltX);

    for (let p = 0; p < stemCloud.count; p += 1) {
      const idx = p * 3;
      const lx = stemCloud.positions[idx] ?? 0;
      const ly = (stemCloud.positions[idx + 1] ?? 0) - crownBaseY;
      const lz = stemCloud.positions[idx + 2] ?? 0;

      const rx = lx * cosZ - ly * sinZ;
      const ry = lx * sinZ + ly * cosZ;
      const fy = ry * cosX - lz * sinX;
      const fz = ry * sinX + lz * cosX;

      const wx = rx + offsetX;
      const wy = fy + offsetY;
      const wz = fz + offsetZ;

      positions[idx] = wx;
      positions[idx + 1] = wy;
      positions[idx + 2] = wz;
      morphOrigins[idx] = wx;
      morphOrigins[idx + 1] = wy;
      morphOrigins[idx + 2] = wz;
    }

    clouds.push({
      ...stemCloud,
      positions,
      morphOrigins,
    });
  }

  // Lush foliage collar right around the rim connecting blooms smoothly to the wrap
  if (options.arrangement !== 'single-stem') {
    const foliageRng = createPrng(options.seed + 419);
    const foliageCloud = createMutablePointCloud();
    const firstPalette = options.flowers[0]?.palette;
    if (firstPalette !== undefined) {
      const leafCount = Math.max(8, Math.min(16, totalStems + 6));
      for (let l = 0; l < leafCount; l += 1) {
        const a = (l / leafCount) * Math.PI * 2 + 0.15;
        const r = 0.42 + (l % 2) * 0.14;
        const leafPalette = options.flowers[l % options.flowers.length]?.palette ?? firstPalette;
        appendLeaf(foliageCloud, 'oval', leafPalette, foliageRng, {
          originX: Math.cos(a) * r * 0.48,
          originY: 0.18 + (l % 2) * 0.08,
          originZ: Math.sin(a) * r * 0.36,
          side: 1,
          yaw: -a,
          pitch: 0.3,
          scale: 0.92 + (l % 3) * 0.1,
          density: Math.max(0.55, density * 0.8),
          bloomOrder: clamp01(0.18 + (l / leafCount) * 0.25),
        });
      }
      clouds.push(finalizePointCloud(foliageCloud));
    }

    // Converging green stems visible through translucent wrap cone
    const stemCloud = createMutablePointCloud();
    for (let i = 0; i < totalStems; i += 1) {
      const radial = totalStems === 1 ? 0 : Math.sqrt(i / totalStems);
      const angle = i * GOLDEN_ANGLE + 0.4;
      const palette = expanded[i]?.spec.palette;
      if (palette === undefined) continue;
      const stemRgb = hexToRgb(palette.stem);
      const topX = Math.cos(angle) * radial * 0.48;
      const topZ = Math.sin(angle) * radial * 0.32;
      const topY = 0.48 - radial * 0.22;
      const bottomX = -topX * 0.3;
      const bottomZ = -topZ * 0.25;
      const bottomY = -1.16;
      const steps = 26;

      for (let s = 0; s < steps; s += 1) {
        const t = s / (steps - 1);
        pushPoint(
          stemCloud,
          bottomX + (topX - bottomX) * t,
          bottomY + (topY - bottomY) * t,
          bottomZ + (topZ - bottomZ) * t,
          stemRgb[0],
          stemRgb[1],
          stemRgb[2],
          0.48,
          0.04,
          0.92,
          foliageRng() * Math.PI * 2,
          clamp01(0.06 + t * 0.2),
        );
      }
    }
    clouds.push(finalizePointCloud(stemCloud));

    clouds.push(generateWrapPoints(options.wrap, options.seed, density));
    const ribbon = generateRibbonPoints(options.ribbon, options.seed, density);
    clouds.push(ribbon.cloud);
    return { cloud: mergePointClouds(clouds), tagAnchor: ribbon.tagAnchor };
  }

  return {
    cloud: mergePointClouds(clouds),
    tagAnchor: [0.34, -0.5, 0.2],
  };
}
