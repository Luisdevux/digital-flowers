import type { FlowerGeometrySpec, PaletteConfig } from '@digital-flowers/domain';
import { hexToRgb, lerpRgb, samplePaletteGradient, scaleRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { MutablePointCloud, PointCloudBuffer } from '../core/types.js';
import { createMutablePointCloud, finalizePointCloud, pushPoint } from '../core/types.js';

const GOLDEN_ANGLE = 2.399963229728653;

export interface GenerateFlowerOptions {
  readonly spec: FlowerGeometrySpec;
  readonly palette: PaletteConfig;
  readonly scale?: number;
  readonly seed: number;
  readonly density?: number;
  readonly bloomOrderOffset?: number;
  readonly stemIncluded?: boolean;
}

function appendFlowerHead(
  cloud: MutablePointCloud,
  spec: FlowerGeometrySpec,
  palette: PaletteConfig,
  rng: () => number,
  options: {
    centerX: number;
    centerY: number;
    centerZ: number;
    headScale: number;
    tiltX: number;
    tiltZ: number;
    density: number;
    bloomOrderBase: number;
  },
): void {
  const { centerX, centerY, centerZ, headScale, tiltX, tiltZ, density, bloomOrderBase } = options;
  const cosX = Math.cos(tiltX);
  const sinX = Math.sin(tiltX);
  const cosZ = Math.cos(tiltZ);
  const sinZ = Math.sin(tiltZ);

  const transformPoint = (lx: number, ly: number, lz: number): [number, number, number] => {
    const sx = lx * headScale;
    const sy = ly * headScale;
    const sz = lz * headScale;
    // Rotate around Z then X
    const rzX = sx * cosZ - sy * sinZ;
    const rzY = sx * sinZ + sy * cosZ;
    const rzZ = sz;
    const rxY = rzY * cosX - rzZ * sinX;
    const rxZ = rzY * sinX + rzZ * cosX;
    return [centerX + rzX, centerY + rxY, centerZ + rxZ];
  };

  // Petals
  const layers = spec.petalLayers;
  const petals = spec.petalsPerLayer;
  const baseRadius = 0.52 * spec.bloomSpread;
  const harmonicAmp = Math.min(0.24, 0.04 + spec.radialHarmonic * 0.012);
  const samplesPerLayer = Math.max(
    28,
    Math.round((85 + petals * 8) * density / Math.sqrt(Math.max(1, spec.headCount))),
  );

  for (let layer = 0; layer < layers; layer += 1) {
    const layerT = layers === 1 ? 0.65 : layer / (layers - 1);
    const layerRadius = baseRadius * (0.28 + 0.72 * layerT);
    const layerAngleOffset = layer * GOLDEN_ANGLE * 0.5 + layerT * spec.spiralTwist;
    const cupHeight = spec.cupCurvature * (0.48 - 0.18 * layerT);
    const petalTilt = (1 - layerT) * spec.cupCurvature * 0.65;
    const bloomOrder = clamp01(bloomOrderBase + (1 - layerT) * 0.18);

    for (let s = 0; s < samplesPerLayer; s += 1) {
      const u = (s + rng() * 0.65) / samplesPerLayer;
      const radialT = Math.sqrt(u);
      const theta = s * GOLDEN_ANGLE + layerAngleOffset + (rng() - 0.5) * 0.08;

      const petalLobe = Math.abs(Math.cos((petals * (theta - layerAngleOffset)) * 0.5));
      const harmonic = 1 + harmonicAmp * Math.cos(spec.radialHarmonic * theta);
      const shapedLobe = spec.petalsPerLayer <= 2 ? 0.65 + 0.35 * petalLobe : 0.36 + 0.64 * petalLobe ** 0.72;
      const r = layerRadius * radialT * shapedLobe * harmonic;

      // Sculpted vertical cup profile
      const cupLift = cupHeight * (radialT ** 1.45) * (0.55 + 0.45 * shapedLobe);
      const curl = Math.sin(radialT * Math.PI * 0.9) * petalTilt * 0.18;
      const twist = theta + radialT * spec.spiralTwist * 0.32;
      const rimWave = Math.sin(theta * Math.max(1, Math.round(spec.radialHarmonic)) + layer) * 0.03 * radialT;

      const lx = Math.cos(twist) * r;
      const lz = Math.sin(twist) * r;
      const ly = cupLift + curl + rimWave + layerT * 0.04;
      const [wx, wy, wz] = transformPoint(lx, ly, lz);

      const shadeT = clamp01(0.15 + layerT * 0.45 + radialT * 0.4);
      const color = samplePaletteGradient(palette, shadeT);
      const glyphIndex = clamp01(0.28 + shadeT * 0.68);
      const size = (0.046 + (1 - layerT) * 0.012 + radialT * 0.014) * headScale;
      const alpha = 0.78 + 0.2 * radialT;

      pushPoint(
        cloud,
        wx,
        wy,
        wz,
        color[0],
        color[1],
        color[2],
        glyphIndex,
        size,
        alpha,
        rng() * Math.PI * 2,
        bloomOrder,
      );
    }
  }

  // Center geometry driven by centerStyle
  if (spec.centerStyle !== 'none' && spec.centerRadiusRatio > 0) {
    const centerRadius = baseRadius * spec.centerRadiusRatio;
    const centerSamples = Math.max(18, Math.round(70 * density / Math.sqrt(Math.max(1, spec.headCount))));
    const coreRgb = hexToRgb(palette.core);
    const highlightRgb = hexToRgb(palette.highlight);
    const shadowRgb = hexToRgb(palette.shadow);

    for (let i = 0; i < centerSamples; i += 1) {
      const t = (i + 0.5) / centerSamples;
      const angle = i * GOLDEN_ANGLE;
      let lx = 0;
      let ly = 0;
      let lz = 0;
      let color = lerpRgb(coreRgb, highlightRgb, t);
      let glyph = clamp01(0.55 + t * 0.4);

      if (spec.centerStyle === 'spiral') {
        const r = centerRadius * Math.sqrt(t);
        lx = Math.cos(angle) * r;
        lz = Math.sin(angle) * r;
        ly = 0.16 * (1 - t) + spec.cupCurvature * 0.08;
        color = lerpRgb(shadowRgb, highlightRgb, t * 0.75);
      } else if (spec.centerStyle === 'button') {
        const r = centerRadius * Math.sqrt(t);
        const dome = Math.sqrt(Math.max(0, 1 - t)) * centerRadius * 0.55;
        lx = Math.cos(angle) * r;
        lz = Math.sin(angle) * r;
        ly = dome + 0.03;
        color = lerpRgb(shadowRgb, coreRgb, 0.35 + 0.65 * Math.sin(t * Math.PI));
        glyph = 0.72 + 0.25 * (1 - t);
      } else if (spec.centerStyle === 'stamens') {
        const strand = (i % 10) / 10;
        const arcR = centerRadius * (0.35 + strand * 0.85);
        const arcH = 0.26 * Math.sin(strand * Math.PI * 0.75) + 0.05;
        lx = Math.cos(angle) * arcR;
        lz = Math.sin(angle) * arcR;
        ly = arcH;
        color = strand > 0.75 ? highlightRgb : lerpRgb(coreRgb, highlightRgb, 0.5);
        glyph = strand > 0.75 ? 0.96 : 0.42;
      } else {
        // trumpets / spadix
        const coneR = centerRadius * (0.18 + 0.55 * t);
        lx = Math.cos(angle * 1.5) * coneR;
        lz = Math.sin(angle * 1.5) * coneR;
        ly = 0.05 + t * 0.38;
        color = lerpRgb(coreRgb, highlightRgb, 0.3 + 0.7 * t);
        glyph = 0.5 + 0.45 * t;
      }

      const [wx, wy, wz] = transformPoint(lx, ly, lz);
      pushPoint(
        cloud,
        wx,
        wy,
        wz,
        color[0],
        color[1],
        color[2],
        glyph,
        0.044 * headScale,
        0.92,
        rng() * Math.PI * 2,
        clamp01(bloomOrderBase + 0.04),
      );
    }
  }
}

function appendLeaf(
  cloud: MutablePointCloud,
  spec: FlowerGeometrySpec,
  palette: PaletteConfig,
  rng: () => number,
  options: {
    originX: number;
    originY: number;
    originZ: number;
    side: -1 | 1;
    yaw: number;
    scale: number;
    density: number;
    bloomOrder: number;
  },
): void {
  const leafColorBase = hexToRgb(palette.stem);
  const leafColorTip = hexToRgb(palette.leaf);
  const length = (spec.leafShape === 'needle' ? 0.36 : 0.56) * options.scale;
  const widthFactor =
    spec.leafShape === 'needle'
      ? 0.16
      : spec.leafShape === 'lanceolate'
        ? 0.34
        : spec.leafShape === 'heart'
          ? 0.72
          : 0.52;

  const samples = Math.max(14, Math.round(38 * options.density));
  const cosYaw = Math.cos(options.yaw);
  const sinYaw = Math.sin(options.yaw);

  for (let i = 0; i < samples; i += 1) {
    const u = Math.max(0.04, (i + rng() * 0.5) / samples);
    const v = (rng() * 2 - 1);
    const serration =
      spec.leafShape === 'serrated' ? 1 + 0.14 * Math.sin(u * Math.PI * 10) : 1;
    const heartPinch = spec.leafShape === 'heart' ? (1 - u * 0.55) * Math.sqrt(u) : Math.sin(u * Math.PI);
    const halfWidth = length * widthFactor * 0.5 * heartPinch * serration;

    const along = u * length * options.side;
    const across = v * halfWidth;
    const lift = Math.sin(u * Math.PI * 0.78) * 0.16 * options.scale;

    const wx = options.originX + along * cosYaw - across * sinYaw;
    const wz = options.originZ + along * sinYaw + across * cosYaw;
    const wy = options.originY + lift - Math.abs(v) * 0.03 * options.scale;

    const color = lerpRgb(leafColorBase, leafColorTip, clamp01(u * 0.75 + Math.abs(v) * 0.25));
    pushPoint(
      cloud,
      wx,
      wy,
      wz,
      color[0],
      color[1],
      color[2],
      0.24 + u * 0.45,
      0.038 * options.scale,
      0.85,
      rng() * Math.PI * 2,
      options.bloomOrder,
    );
  }
}

export function generateFlowerPoints(options: GenerateFlowerOptions): PointCloudBuffer {
  const scale = options.scale ?? 1;
  const density = options.density ?? 1;
  const bloomOrderOffset = options.bloomOrderOffset ?? 0;
  const stemIncluded = options.stemIncluded ?? true;
  const rng = createPrng(options.seed);
  const cloud = createMutablePointCloud();
  const { spec, palette } = options;

  const stemHeight = spec.stemHeight * scale;
  const stemBottomY = -stemHeight * 0.62;
  const stemTopY = stemHeight * 0.38;

  const stemPoint = (t: number): [number, number, number] => {
    const curveX = Math.sin(t * Math.PI) * spec.stemCurvature * 0.42 * scale;
    const curveZ = Math.sin(t * Math.PI * 0.65) * spec.stemCurvature * 0.16 * scale;
    const y = stemBottomY + t * (stemTopY - stemBottomY);
    return [curveX, y, curveZ];
  };

  if (stemIncluded) {
    const stemSamples = Math.max(24, Math.round(72 * density));
    const stemRgb = hexToRgb(palette.stem);
    const stemLitRgb = scaleRgb(hexToRgb(palette.leaf), 0.9);

    for (let i = 0; i < stemSamples; i += 1) {
      const t = i / (stemSamples - 1);
      const [sx, sy, sz] = stemPoint(t);
      const jitter = 0.018 * scale;
      const color = lerpRgb(stemRgb, stemLitRgb, t * 0.6);

      pushPoint(
        cloud,
        sx + (rng() - 0.5) * jitter,
        sy,
        sz + (rng() - 0.5) * jitter,
        color[0],
        color[1],
        color[2],
        0.3 + t * 0.28,
        0.036 * scale,
        0.9,
        rng() * Math.PI * 2,
        clamp01(bloomOrderOffset * 0.5 + (1 - t) * 0.1),
      );

      if (spec.hasThorns && i > 6 && i < stemSamples - 8 && i % 11 === 0) {
        const side = i % 22 === 0 ? 1 : -1;
        for (let k = 1; k <= 3; k += 1) {
          pushPoint(
            cloud,
            sx + side * k * 0.025 * scale,
            sy - k * 0.01 * scale,
            sz,
            stemRgb[0] * 1.15,
            stemRgb[1] * 0.85,
            stemRgb[2] * 0.85,
            0.22,
            0.03 * scale,
            0.85,
            rng() * Math.PI * 2,
            clamp01(bloomOrderOffset * 0.5),
          );
        }
      }
    }

    // Leaf pairs
    for (let pair = 0; pair < spec.leafPairs; pair += 1) {
      const t = 0.24 + (pair / Math.max(1, spec.leafPairs)) * 0.46;
      const [ox, oy, oz] = stemPoint(t);
      const yaw = pair * 0.85 + 0.25;
      appendLeaf(cloud, spec, palette, rng, {
        originX: ox,
        originY: oy,
        originZ: oz,
        side: -1,
        yaw,
        scale: scale * (0.95 - pair * 0.08),
        density,
        bloomOrder: clamp01(bloomOrderOffset + 0.06 + pair * 0.03),
      });
      appendLeaf(cloud, spec, palette, rng, {
        originX: ox,
        originY: oy,
        originZ: oz,
        side: 1,
        yaw: yaw + 0.2,
        scale: scale * (0.95 - pair * 0.08),
        density,
        bloomOrder: clamp01(bloomOrderOffset + 0.07 + pair * 0.03),
      });
    }
  }

  // Single head or multi-head cluster/spike
  if (spec.headCount <= 1) {
    const [hx, hy, hz] = stemPoint(1);
    appendFlowerHead(cloud, spec, palette, rng, {
      centerX: hx,
      centerY: hy,
      centerZ: hz,
      headScale: scale,
      tiltX: 0.28,
      tiltZ: -spec.stemCurvature * 0.25,
      density,
      bloomOrderBase: clamp01(bloomOrderOffset + 0.12),
    });
  } else {
    for (let h = 0; h < spec.headCount; h += 1) {
      const frac = h / Math.max(1, spec.headCount - 1);
      const stemT = 0.56 + frac * 0.44;
      const [bx, by, bz] = stemPoint(stemT);
      const angle = h * GOLDEN_ANGLE;
      const spread = (0.14 + 0.18 * (1 - frac * 0.5)) * scale;
      appendFlowerHead(cloud, spec, palette, rng, {
        centerX: bx + Math.cos(angle) * spread,
        centerY: by + 0.04 * scale,
        centerZ: bz + Math.sin(angle) * spread,
        headScale: scale * (0.42 + 0.22 * (1 - frac * 0.3)),
        tiltX: 0.42 + (rng() - 0.5) * 0.2,
        tiltZ: Math.cos(angle) * 0.28,
        density: density * 0.8,
        bloomOrderBase: clamp01(bloomOrderOffset + 0.1 + frac * 0.2),
      });
    }
  }

  return finalizePointCloud(cloud);
}
