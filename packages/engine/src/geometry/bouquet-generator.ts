import type { GiftArrangement, RibbonConfig, WrapConfig } from '@digital-flowers/domain';
import { hexToRgb, lerpRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { PointCloudBuffer, ResolvedFlowerSpec } from '../core/types.js';
import { createMutablePointCloud, finalizePointCloud, pushPoint } from '../core/types.js';
import { generateFlowerPoints } from './flower-generator.js';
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

function generateWrapPoints(wrap: WrapConfig, seed: number, density: number): PointCloudBuffer {
  const rng = createPrng(seed + 101);
  const cloud = createMutablePointCloud();
  const baseRgb = hexToRgb(wrap.baseColor);
  const edgeRgb = hexToRgb(wrap.edgeColor);

  const layers = Math.max(1, wrap.foldLayers);
  const topY = wrap.style === 'minimal-sleeve' ? 0.22 : 0.44;
  const bottomY = -1.25;
  const waistY = -0.58;

  const samplesPerLayer = Math.max(160, Math.round(320 * density));

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers === 1 ? 0 : layer / (layers - 1);
    const layerSpread = 1 + layerT * 0.14;
    const foldWave = wrap.style === 'kraft' ? 0.12 : 0.08;

    for (let i = 0; i < samplesPerLayer; i += 1) {
      const u = rng(); // height 0 = bottom, 1 = top
      const angle = (i / samplesPerLayer) * Math.PI * 2 + layer * 0.35 + (rng() - 0.5) * 0.04;
      const y = bottomY + u * (topY - bottomY);

      // Hourglass / cone profile tightening around the ribbon waist
      const distFromWaist = y - waistY;
      const radius =
        distFromWaist >= 0
          ? 0.2 + (distFromWaist / (topY - waistY)) * 0.86 * layerSpread
          : 0.2 + (Math.abs(distFromWaist) / (waistY - bottomY)) * 0.32;

      const pleat = Math.sin(angle * (4 + layer) + layerT) * foldWave * Math.max(0, u - 0.3);
      const backLift = Math.sin(angle) < -0.1 ? 0.24 * u : 0;
      const r = radius + pleat;

      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r * 0.88;
      const finalY = y + backLift;

      const isRim = u > 0.92;
      const color = isRim
        ? edgeRgb
        : lerpRgb(baseRgb, edgeRgb, clamp01(0.2 + 0.5 * u + Math.abs(pleat) * 3));

      pushPoint(
        cloud,
        x,
        finalY,
        z,
        color[0],
        color[1],
        color[2],
        isRim ? 0.82 : 0.18 + u * 0.42,
        isRim ? 0.04 : 0.036,
        wrap.opacity * (isRim ? 1.0 : 0.72),
        rng() * Math.PI * 2,
        clamp01(0.05 + u * 0.2),
      );
    }
  }

  return finalizePointCloud(cloud);
}

function generateRibbonPoints(
  ribbon: RibbonConfig,
  seed: number,
  density: number,
): { cloud: PointCloudBuffer; tagAnchor: readonly [number, number, number] } {
  const rng = createPrng(seed + 211);
  const cloud = createMutablePointCloud();
  const baseRgb = hexToRgb(ribbon.color);
  const hiRgb = hexToRgb(ribbon.highlightColor);
  const waistY = -0.58;
  const bandHalfHeight = 0.065 * ribbon.width;

  // Waist band
  const bandCount = Math.max(90, Math.round(160 * density));
  for (let i = 0; i < bandCount; i += 1) {
    const angle = (i / bandCount) * Math.PI * 2;
    const h = (rng() - 0.5) * 2 * bandHalfHeight;
    const r = 0.225;
    const color = lerpRgb(baseRgb, hiRgb, clamp01(0.5 + 0.5 * Math.cos(angle - 0.7)));
    pushPoint(
      cloud,
      Math.cos(angle) * r,
      waistY + h,
      Math.sin(angle) * r * 0.92,
      color[0],
      color[1],
      color[2],
      0.72,
      0.038,
      0.95,
      rng() * Math.PI * 2,
      0.08,
    );
  }

  // Dual bow loops (wider for satin-bow, tighter for twine/silk-knot)
  const loopScale =
    ribbon.style === 'satin-bow'
      ? 1.0
      : ribbon.style === 'velvet-band'
        ? 0.9
        : ribbon.style === 'silk-knot'
          ? 0.65
          : 0.45;
  const loopSamples = Math.max(60, Math.round(120 * density));
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < loopSamples; i += 1) {
      const t = (i / loopSamples) * Math.PI * 2;
      const lx = side * (0.04 + Math.sin(t * 0.5) * 0.36 * loopScale);
      const ly = waistY + Math.sin(t) * 0.14 * loopScale * (0.6 + 0.4 * Math.sin(t * 0.5));
      const lz = 0.24 + Math.sin(t * 0.5) * 0.08 + (rng() - 0.5) * 0.03;
      const color = lerpRgb(baseRgb, hiRgb, clamp01(0.4 + 0.55 * Math.sin(t)));
      pushPoint(
        cloud,
        lx,
        ly + (rng() - 0.5) * bandHalfHeight * 0.8,
        lz,
        color[0],
        color[1],
        color[2],
        0.65 + 0.3 * Math.sin(t * 0.5),
        0.036,
        0.95,
        rng() * Math.PI * 2,
        0.12,
      );
    }
  }

  // Trailing tails
  const tailSamples = Math.max(36, Math.round(70 * density));
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < tailSamples; i += 1) {
      const u = i / (tailSamples - 1);
      const tx = side * (0.05 + u * 0.28 + Math.sin(u * Math.PI) * 0.04);
      const ty = waistY - u * 0.48;
      const tz = 0.23 + Math.sin(u * Math.PI * 0.7) * 0.06;
      const color = lerpRgb(baseRgb, hiRgb, 0.35 + 0.4 * (1 - u));
      pushPoint(
        cloud,
        tx + (rng() - 0.5) * 0.03,
        ty,
        tz,
        color[0],
        color[1],
        color[2],
        0.58 - u * 0.2,
        0.034,
        0.9,
        rng() * Math.PI * 2,
        0.14 + u * 0.08,
      );
    }
  }

  // Anchor for hanging tag ("for you" / tagText)
  const tagAnchor: readonly [number, number, number] = [0.46, waistY - 0.26, 0.3];

  if (ribbon.hasTag) {
    const stringSteps = 14;
    for (let i = 0; i <= stringSteps; i += 1) {
      const u = i / stringSteps;
      pushPoint(
        cloud,
        0.04 + (tagAnchor[0] - 0.04) * u,
        waistY + (tagAnchor[1] - waistY) * u,
        0.24 + (tagAnchor[2] - 0.24) * u,
        hiRgb[0],
        hiRgb[1],
        hiRgb[2],
        0.25,
        0.024,
        0.75,
        rng() * Math.PI * 2,
        0.18,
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
  const perStemDensity = Math.max(0.28, density * Math.min(1, 3.2 / Math.sqrt(totalStems)));
  const clouds: PointCloudBuffer[] = [];

  for (const entry of expanded) {
    const i = entry.index;
    const norm = totalStems === 1 ? 0 : i / (totalStems - 1);
    const radial = totalStems === 1 ? 0 : Math.sqrt((i + 0.35) / totalStems);
    const angle = i * GOLDEN_ANGLE;

    let offsetX = 0;
    let offsetY = 0;
    let offsetZ = 0;
    let tiltX = 0.28;
    let tiltZ = 0;

    if (options.arrangement === 'single-stem') {
      offsetX = (i - (totalStems - 1) * 0.5) * 0.16;
      offsetY = 0.1;
      tiltZ = -offsetX * 0.25;
    } else if (options.arrangement === 'cascade') {
      offsetX = Math.cos(angle) * radial * 0.72;
      offsetY = 0.62 - norm * 0.55;
      offsetZ = Math.sin(angle) * radial * 0.48 + norm * 0.2;
      tiltX = 0.42 + norm * 0.3;
      tiltZ = -offsetX * 0.48;
    } else if (options.arrangement === 'dome') {
      offsetX = Math.cos(angle) * radial * 0.85;
      offsetY = 0.62 - radial * radial * 0.42;
      offsetZ = Math.sin(angle) * radial * 0.72;
      tiltX = 0.24 + Math.sin(angle) * radial * 0.42;
      tiltZ = -Math.cos(angle) * radial * 0.55;
    } else {
      // spiral-classic
      offsetX = Math.cos(angle) * radial * 0.78;
      offsetY = 0.64 - radial * 0.28;
      offsetZ = Math.sin(angle) * radial * 0.58;
      tiltX = 0.26 + Math.sin(angle) * radial * 0.36;
      tiltZ = -Math.cos(angle) * radial * 0.5;
    }

    const stemCloud = generateFlowerPoints({
      spec: entry.spec.species.geometrySpec,
      palette: entry.spec.palette,
      scale: entry.spec.scale * (totalStems === 1 ? 1.05 : 0.74 + 0.16 * (1 - radial)),
      seed: options.seed + i * 97 + 13,
      density: perStemDensity,
      bloomOrderOffset: clamp01(radial * 0.68),
      stemIncluded: false,
    });

    // Translate and tilt flower head directly into bouquet coordinates
    const positions = new Float32Array(stemCloud.positions.length);
    const morphOrigins = new Float32Array(stemCloud.morphOrigins.length);
    const cosZ = Math.cos(tiltZ);
    const sinZ = Math.sin(tiltZ);
    const cosX = Math.cos(tiltX);
    const sinX = Math.sin(tiltX);

    for (let p = 0; p < stemCloud.count; p += 1) {
      const idx = p * 3;
      const lx = stemCloud.positions[idx] ?? 0;
      const ly = stemCloud.positions[idx + 1] ?? 0;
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

  // Shared converging stems beneath bouquet heads
  const stemRng = createPrng(options.seed + 503);
  const stemCloud = createMutablePointCloud();
  for (let i = 0; i < totalStems; i += 1) {
    const radial = totalStems === 1 ? 0 : Math.sqrt((i + 0.35) / totalStems);
    const angle = i * GOLDEN_ANGLE;
    const palette = expanded[i]?.spec.palette;
    if (palette === undefined) continue;
    const stemRgb = hexToRgb(palette.stem);
    const topX = Math.cos(angle) * radial * 0.65;
    const topZ = Math.sin(angle) * radial * 0.45;
    const topY = 0.56 - radial * 0.25;
    const bottomX = -topX * 0.25;
    const bottomZ = -topZ * 0.25;
    const bottomY = -1.2;
    const steps = 22;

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
        0.34,
        0.036,
        0.88,
        stemRng() * Math.PI * 2,
        clamp01(0.08 + t * 0.25),
      );
    }
  }
  clouds.push(finalizePointCloud(stemCloud));

  // Wrap + Ribbon
  if (options.arrangement !== 'single-stem') {
    clouds.push(generateWrapPoints(options.wrap, options.seed, density));
    const ribbon = generateRibbonPoints(options.ribbon, options.seed, density);
    clouds.push(ribbon.cloud);
    return { cloud: mergePointClouds(clouds), tagAnchor: ribbon.tagAnchor };
  }

  return {
    cloud: mergePointClouds(clouds),
    tagAnchor: [0.32, -0.5, 0.2],
  };
}
