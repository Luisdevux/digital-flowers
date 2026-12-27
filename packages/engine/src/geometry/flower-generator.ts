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

/**
 * Generates a single sculptural 3D petal surface using structured (u, v) sampling
 * so every whorl, cup, curl, and rim edge reads unmistakably as a botanical petal.
 */
function appendSculptedPetal(
  cloud: MutablePointCloud,
  rng: () => number,
  options: {
    transform: (lx: number, ly: number, lz: number) => [number, number, number];
    petalAngle: number;
    petalLength: number;
    petalWidth: number;
    baseRadius: number;
    baseHeight: number;
    elevationAngle: number; // angle upward from horizontal plane (rad)
    cupDepth: number; // transverse cupping across v
    tipCurl: number; // outward reflex near u -> 1
    notchDepth: number; // subtle sakura-like heart notch at tip
    uSteps: number;
    vSteps: number;
    palette: PaletteConfig;
    layerT: number;
    bloomOrder: number;
    pointSize: number;
    edgeBrightBoost: number;
  },
): void {
  const {
    transform,
    petalAngle,
    petalLength,
    petalWidth,
    baseRadius,
    baseHeight,
    elevationAngle,
    cupDepth,
    tipCurl,
    notchDepth,
    uSteps,
    vSteps,
    palette,
    layerT,
    bloomOrder,
    pointSize,
    edgeBrightBoost,
  } = options;

  const cosA = Math.cos(petalAngle);
  const sinA = Math.sin(petalAngle);
  const cosE = Math.cos(elevationAngle);
  const sinE = Math.sin(elevationAngle);

  for (let iu = 0; iu <= uSteps; iu += 1) {
    const u = iu / uSteps; // 0 = throat/base, 1 = outer lip
    // Smooth botanical blade width profile: rounded broad belly, soft tip
    const widthProfile =
      u < 0.02
        ? 0.16
        : Math.sin(Math.pow(u, 0.72) * Math.PI * 0.94) ** 0.85;
    const halfWidth = petalWidth * 0.5 * Math.max(0.08, widthProfile);

    for (let iv = 0; iv <= vSteps; iv += 1) {
      const v = vSteps === 0 ? 0 : (iv / vSteps) * 2 - 1; // -1..1 across petal
      const absV = Math.abs(v);
      const isRim = iu === uSteps || Math.abs(v) > 0.88;

      // Optional soft tip notch (e.g. sakura / carnation)
      const tipNotch =
        notchDepth > 0 && u > 0.82
          ? -notchDepth * Math.exp(-(absV * absV) * 18) * ((u - 0.82) / 0.18)
          : 0;
      const effU = u + tipNotch;

      const along = effU * petalLength;
      const across = v * halfWidth;

      // Longitudinal curve: rises in a bowl, curls slightly outward at tip
      const radialLocal = baseRadius + along * cosE + tipCurl * (u * u * u) * petalLength;
      const heightLocal =
        baseHeight +
        along * sinE -
        tipCurl * 0.48 * (u * u * u) * petalLength +
        cupDepth * (1 - absV * absV * 0.92) * Math.sin(u * Math.PI) * 0.16 -
        absV * absV * cupDepth * 0.09 * u;

      // Rotate petal blade into whorl azimuth around Y
      const lx = radialLocal * cosA - across * sinA;
      const lz = radialLocal * sinA + across * cosA;
      const ly = heightLocal;

      const [wx, wy, wz] = transform(lx, ly, lz);

      // Rich botanical shading: deep velvet throat -> mid belly -> glowing rolled lip
      const rawShade =
        0.08 +
        layerT * 0.34 +
        u * 0.44 +
        (isRim ? 0.22 * edgeBrightBoost : 0) +
        (1 - absV) * 0.05;
      const shadeT = clamp01(rawShade);
      const color = samplePaletteGradient(palette, shadeT);

      // Crisp high-density ASCII glyphs on petal lips so outlines read like Video 3
      const glyphIndex = isRim
        ? clamp01(0.84 + rng() * 0.14)
        : clamp01(0.28 + shadeT * 0.56);

      const alpha = isRim ? 0.98 : 0.88 + 0.1 * u;
      const size = pointSize * (isRim ? 1.12 : 0.98);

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
    const rzX = sx * cosZ - sy * sinZ;
    const rzY = sx * sinZ + sy * cosZ;
    const rxY = rzY * cosX - sz * sinX;
    const rxZ = rzY * sinX + sz * cosX;
    return [centerX + rzX, centerY + rxY, centerZ + rxZ];
  };

  // Sculptural special case for single-petal wrapped trumpet (spathe) like calla lily
  const isSingleSpathe = spec.petalLayers === 1 && spec.petalsPerLayer === 1;
  const layers = spec.petalLayers;
  const petals = spec.petalsPerLayer;
  const spread = spec.bloomSpread;

  if (isSingleSpathe) {
    const uSteps = Math.max(12, Math.round(18 * density));
    const vSteps = Math.max(18, Math.round(28 * density));
    for (let iu = 0; iu <= uSteps; iu += 1) {
      const u = iu / uSteps; // bottom -> lip
      const flare = 0.08 + Math.pow(u, 1.35) * 0.42 * spread;
      const lipPull = Math.pow(u, 2.2) * 0.36;
      for (let iv = 0; iv <= vSteps; iv += 1) {
        const v = iv / vSteps;
        const theta = -Math.PI * 0.85 + v * Math.PI * 1.7;
        const backPeak = Math.max(0, Math.cos(theta)) ** 1.6 * u * 0.34;
        const lx = Math.sin(theta) * flare;
        const lz = Math.cos(theta) * flare * 0.78 - lipPull * Math.max(0, Math.cos(theta));
        const ly = u * 0.68 + backPeak - 0.14;
        const [wx, wy, wz] = transformPoint(lx, ly, lz);
        const isRim = iu === uSteps || Math.abs(v - 0.5) > 0.47;
        const shadeT = clamp01(0.2 + u * 0.62 + (isRim ? 0.18 : 0));
        const color = samplePaletteGradient(palette, shadeT);
        pushPoint(
          cloud,
          wx,
          wy,
          wz,
          color[0],
          color[1],
          color[2],
          isRim ? 0.94 : 0.35 + shadeT * 0.48,
          0.045 * headScale,
          0.95,
          rng() * Math.PI * 2,
          clamp01(bloomOrderBase + 0.12),
        );
      }
    }
  } else {
    // Adaptive mesh resolution so total points stay fast at 60 FPS even in large bouquets
    const totalPetals = Math.max(1, layers * petals);
    const meshBudget = Math.max(0.45, Math.min(1.25, density * Math.sqrt(36 / totalPetals)));
    const uSteps = Math.max(5, Math.round(9 * meshBudget));
    const vSteps = Math.max(3, Math.round(6 * meshBudget));

    const isRadialRayFlower = spec.centerStyle === 'button' && petals >= 12;
    const isCuppedTulip = spec.cupCurvature >= 1.4 && layers <= 3;

    for (let layer = 0; layer < layers; layer += 1) {
      const layerT = layers === 1 ? 0.7 : layer / (layers - 1);
      // Inner whorls sit higher & tighter; outer whorls flare open gracefully
      const whorlRadius =
        isRadialRayFlower
          ? 0.44 * spread * spec.centerRadiusRatio + layerT * 0.03
          : (0.045 + layerT * 0.16) * spread;

      const whorlLength = isRadialRayFlower
        ? (0.44 + (1 - layerT) * 0.08) * spread
        : (0.28 + layerT * 0.34) * spread;

      const basePetalWidth = isRadialRayFlower
        ? ((2 * Math.PI * (whorlRadius + whorlLength * 0.5)) / petals) * 0.84
        : isCuppedTulip
          ? whorlLength * 0.82
          : Math.min(
              whorlLength * 1.15,
              ((2 * Math.PI * (whorlRadius + whorlLength * 0.65)) / Math.max(3, petals)) * 1.36,
            );

      const elevationAngle = isRadialRayFlower
        ? 0.18 - layerT * 0.24
        : isCuppedTulip
          ? 1.28 - layerT * 0.26
          : Math.max(0.08, 1.24 - layerT * 0.88 * Math.min(1.2, 0.7 + spread * 0.3));

      const baseHeight = isRadialRayFlower
        ? 0.03 - layerT * 0.025
        : (1 - layerT) * 0.14 * Math.min(1.4, Math.max(0.4, spec.cupCurvature));

      const cupDepth = Math.max(0.2, spec.cupCurvature * (1.0 - layerT * 0.35));
      const tipCurl = isRadialRayFlower
        ? 0.08
        : isCuppedTulip
          ? -0.06
          : 0.18 + layerT * 0.32 * Math.max(0.2, 1 - spec.cupCurvature * 0.25);

      const notchDepth =
        spec.radialHarmonic >= 4 && spec.radialHarmonic <= 6 && layers <= 2 ? 0.14 : 0;

      const layerAzimuthOffset = layer * GOLDEN_ANGLE * 0.65 + layerT * spec.spiralTwist;
      const bloomOrder = clamp01(bloomOrderBase + (1 - layerT) * 0.2);

      for (let p = 0; p < petals; p += 1) {
        const petalAngle =
          layerAzimuthOffset +
          (p / petals) * Math.PI * 2 +
          (rng() - 0.5) * 0.04;

        appendSculptedPetal(cloud, rng, {
          transform: transformPoint,
          petalAngle,
          petalLength: whorlLength * (0.94 + rng() * 0.12),
          petalWidth: basePetalWidth * (0.95 + rng() * 0.1),
          baseRadius: whorlRadius,
          baseHeight,
          elevationAngle: elevationAngle + (rng() - 0.5) * 0.05,
          cupDepth,
          tipCurl,
          notchDepth,
          uSteps,
          vSteps,
          palette,
          layerT,
          bloomOrder,
          pointSize: 0.044 * headScale,
          edgeBrightBoost: 1.0,
        });
      }
    }
  }

  // Distinct parametric center geometries
  if (spec.centerStyle !== 'none' && spec.centerRadiusRatio > 0) {
    const centerRadius = Math.max(0.08, 0.56 * spread * spec.centerRadiusRatio);
    const coreRgb = hexToRgb(palette.core);
    const shadowRgb = hexToRgb(palette.shadow);
    const highlightRgb = hexToRgb(palette.highlight);

    if (spec.centerStyle === 'spiral') {
      const spirals = Math.max(48, Math.round(92 * density));
      for (let i = 0; i < spirals; i += 1) {
        const t = i / (spirals - 1);
        const angle = i * 0.42;
        const r = centerRadius * (0.08 + t * 0.92);
        const ly = 0.22 - t * 0.09 + Math.sin(angle * 2) * 0.015;
        const [wx, wy, wz] = transformPoint(Math.cos(angle) * r, ly, Math.sin(angle) * r);
        const color = samplePaletteGradient(palette, clamp01(0.12 + t * 0.68));
        pushPoint(
          cloud,
          wx,
          wy,
          wz,
          color[0],
          color[1],
          color[2],
          0.6 + t * 0.34,
          0.042 * headScale,
          0.95,
          rng() * Math.PI * 2,
          clamp01(bloomOrderBase + 0.04),
        );
      }
    } else if (spec.centerStyle === 'button') {
      // Domed golden-brown seed head (sunflower / daisy)
      const seeds = Math.max(60, Math.round(125 * density));
      const darkSeed = lerpRgb(shadowRgb, [0.22, 0.12, 0.05], 0.65);
      const amberSeed = lerpRgb(coreRgb, [0.85, 0.62, 0.14], 0.55);
      for (let i = 0; i < seeds; i += 1) {
        const t = (i + 0.5) / seeds;
        const angle = i * GOLDEN_ANGLE;
        const r = centerRadius * Math.sqrt(t);
        const dome = Math.sqrt(Math.max(0, 1 - t)) * centerRadius * 0.52;
        const [wx, wy, wz] = transformPoint(Math.cos(angle) * r, dome + 0.02, Math.sin(angle) * r);
        const color = lerpRgb(darkSeed, amberSeed, clamp01(0.25 + t * 0.75));
        pushPoint(
          cloud,
          wx,
          wy,
          wz,
          color[0],
          color[1],
          color[2],
          0.78 + (1 - t) * 0.18,
          0.044 * headScale,
          0.98,
          rng() * Math.PI * 2,
          clamp01(bloomOrderBase + 0.05),
        );
      }
    } else if (spec.centerStyle === 'stamens') {
      const filamentCount = Math.max(7, Math.min(12, Math.round(9 * density + 3)));
      const pollenColor = lerpRgb(highlightRgb, [1.0, 0.86, 0.35], 0.55);
      for (let f = 0; f < filamentCount; f += 1) {
        const angle = (f / filamentCount) * Math.PI * 2 + 0.3;
        const steps = 6;
        for (let s = 1; s <= steps; s += 1) {
          const u = s / steps;
          const r = centerRadius * (0.18 + u * 0.92);
          const ly = 0.06 + u * 0.32 - u * u * 0.06;
          const [wx, wy, wz] = transformPoint(Math.cos(angle) * r, ly, Math.sin(angle) * r);
          const isTip = s === steps;
          const color = isTip ? pollenColor : lerpRgb(coreRgb, highlightRgb, u * 0.7);
          pushPoint(
            cloud,
            wx,
            wy,
            wz,
            color[0],
            color[1],
            color[2],
            isTip ? 0.98 : 0.45,
            (isTip ? 0.058 : 0.032) * headScale,
            0.98,
            rng() * Math.PI * 2,
            clamp01(bloomOrderBase + 0.06),
          );
        }
      }
    } else {
      // Sculpted spadix / trumpet core (calla lily, moon orchid)
      const spadixColor = lerpRgb(highlightRgb, [0.98, 0.82, 0.25], 0.65);
      const count = 42;
      for (let i = 0; i < count; i += 1) {
        const t = i / (count - 1);
        const angle = i * GOLDEN_ANGLE;
        const r = (0.045 - t * 0.018) * spread;
        const ly = -0.02 + t * 0.48;
        const [wx, wy, wz] = transformPoint(Math.cos(angle) * r, ly, Math.sin(angle) * r);
        const color = lerpRgb(coreRgb, spadixColor, clamp01(0.35 + t * 0.65));
        pushPoint(
          cloud,
          wx,
          wy,
          wz,
          color[0],
          color[1],
          color[2],
          0.7 + t * 0.25,
          0.042 * headScale,
          0.98,
          rng() * Math.PI * 2,
          clamp01(bloomOrderBase + 0.06),
        );
      }
    }
  }
}

export function appendLeaf(
  cloud: MutablePointCloud,
  leafShape: FlowerGeometrySpec['leafShape'],
  palette: PaletteConfig,
  rng: () => number,
  options: {
    originX: number;
    originY: number;
    originZ: number;
    side: -1 | 1;
    yaw: number;
    pitch?: number;
    scale: number;
    density: number;
    bloomOrder: number;
  },
): void {
  const leafDark = scaleRgb(hexToRgb(palette.stem), 0.92);
  const leafBright = hexToRgb(palette.leaf);
  const length = (leafShape === 'needle' ? 0.34 : 0.54) * options.scale;
  const widthFactor =
    leafShape === 'needle'
      ? 0.18
      : leafShape === 'lanceolate'
        ? 0.34
        : leafShape === 'heart'
          ? 0.72
          : 0.54;

  const uSteps = Math.max(6, Math.round(10 * options.density));
  const vSteps = leafShape === 'needle' ? 2 : Math.max(4, Math.round(6 * options.density));
  const cosYaw = Math.cos(options.yaw);
  const sinYaw = Math.sin(options.yaw);
  const pitch = options.pitch ?? 0.22;

  for (let iu = 0; iu <= uSteps; iu += 1) {
    const u = Math.max(0.02, iu / uSteps);
    const serration = leafShape === 'serrated' ? 1 + 0.12 * Math.sin(u * Math.PI * 9) : 1;
    const envelope =
      leafShape === 'heart'
        ? (1 - u * 0.52) * Math.sqrt(u)
        : Math.sin(Math.pow(u, 0.78) * Math.PI);
    const halfWidth = length * widthFactor * 0.5 * envelope * serration;

    for (let iv = 0; iv <= vSteps; iv += 1) {
      const v = (iv / vSteps) * 2 - 1;
      const isEdge = iv === 0 || iv === vSteps || iu === uSteps;
      const isVein = Math.abs(v) < 0.08;

      const along = u * length * options.side;
      const across = v * halfWidth;
      const lift = Math.sin(u * Math.PI * 0.75) * pitch * options.scale - Math.abs(v) * 0.025 * options.scale;

      const wx = options.originX + along * cosYaw - across * sinYaw;
      const wz = options.originZ + along * sinYaw + across * cosYaw;
      const wy = options.originY + lift;

      const shade = isEdge ? 0.88 : isVein ? 0.7 : 0.25 + u * 0.5;
      const color = lerpRgb(leafDark, leafBright, clamp01(shade));
      pushPoint(
        cloud,
        wx,
        wy,
        wz,
        color[0],
        color[1],
        color[2],
        isEdge ? 0.82 : isVein ? 0.65 : 0.34 + u * 0.3,
        0.04 * options.scale,
        0.92,
        rng() * Math.PI * 2,
        options.bloomOrder,
      );
    }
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
  const stemTopY = stemHeight * 0.34;

  const stemPoint = (t: number): [number, number, number] => {
    const curveX = Math.sin(t * Math.PI) * spec.stemCurvature * 0.36 * scale;
    const curveZ = Math.sin(t * Math.PI * 0.65) * spec.stemCurvature * 0.14 * scale;
    const y = stemBottomY + t * (stemTopY - stemBottomY);
    return [curveX, y, curveZ];
  };

  if (stemIncluded) {
    const stemSamples = Math.max(32, Math.round(68 * density));
    const stemRgb = hexToRgb(palette.stem);
    const stemLitRgb = scaleRgb(hexToRgb(palette.leaf), 0.95);

    for (let i = 0; i < stemSamples; i += 1) {
      const t = i / (stemSamples - 1);
      const [sx, sy, sz] = stemPoint(t);
      // Thick cylindrical stem (3 rings) so it reads clearly against dark background
      for (let k = 0; k < 3; k += 1) {
        const ringAngle = (k / 3) * Math.PI * 2 + t * 4;
        const r = 0.022 * scale;
        const color = lerpRgb(stemRgb, stemLitRgb, clamp01(t * 0.55 + (k === 0 ? 0.25 : 0)));
        pushPoint(
          cloud,
          sx + Math.cos(ringAngle) * r,
          sy,
          sz + Math.sin(ringAngle) * r,
          color[0],
          color[1],
          color[2],
          0.48 + t * 0.22,
          0.038 * scale,
          0.96,
          rng() * Math.PI * 2,
          clamp01(bloomOrderOffset * 0.4 + (1 - t) * 0.1),
        );
      }

      if (spec.hasThorns && i > 6 && i < stemSamples - 8 && i % 13 === 0) {
        const side = i % 26 === 0 ? 1 : -1;
        for (let k = 1; k <= 3; k += 1) {
          pushPoint(
            cloud,
            sx + side * k * 0.028 * scale,
            sy - k * 0.012 * scale,
            sz,
            clamp01(stemRgb[0] * 1.2),
            clamp01(stemRgb[1] * 0.85),
            clamp01(stemRgb[2] * 0.85),
            0.35,
            0.03 * scale,
            0.9,
            rng() * Math.PI * 2,
            clamp01(bloomOrderOffset * 0.4),
          );
        }
      }
    }

    // Leaf pairs
    for (let pair = 0; pair < spec.leafPairs; pair += 1) {
      const t = 0.26 + (pair / Math.max(1, spec.leafPairs)) * 0.46;
      const [ox, oy, oz] = stemPoint(t);
      const yaw = pair * 0.8 + 0.2;
      appendLeaf(cloud, spec.leafShape, palette, rng, {
        originX: ox,
        originY: oy,
        originZ: oz,
        side: -1,
        yaw,
        scale: scale * (0.98 - pair * 0.08),
        density,
        bloomOrder: clamp01(bloomOrderOffset + 0.05 + pair * 0.03),
      });
      appendLeaf(cloud, spec.leafShape, palette, rng, {
        originX: ox,
        originY: oy,
        originZ: oz,
        side: 1,
        yaw: yaw + 0.18,
        scale: scale * (0.98 - pair * 0.08),
        density,
        bloomOrder: clamp01(bloomOrderOffset + 0.06 + pair * 0.03),
      });
    }
  }

  // Single focal bloom or multi-head cluster/spike
  if (spec.headCount <= 1) {
    const [hx, hy, hz] = stemPoint(1);
    appendFlowerHead(cloud, spec, palette, rng, {
      centerX: hx,
      centerY: hy,
      centerZ: hz,
      headScale: scale * 1.15,
      tiltX: 0.48,
      tiltZ: -spec.stemCurvature * 0.2,
      density,
      bloomOrderBase: clamp01(bloomOrderOffset + 0.12),
    });
  } else {
    for (let h = 0; h < spec.headCount; h += 1) {
      const frac = h / Math.max(1, spec.headCount - 1);
      const stemT = 0.52 + frac * 0.48;
      const [bx, by, bz] = stemPoint(stemT);
      const angle = h * GOLDEN_ANGLE;
      const spread = (0.12 + 0.14 * (1 - frac * 0.5)) * scale;
      appendFlowerHead(cloud, spec, palette, rng, {
        centerX: bx + Math.cos(angle) * spread,
        centerY: by + 0.02 * scale,
        centerZ: bz + Math.sin(angle) * spread,
        headScale: scale * (0.5 + 0.22 * (1 - frac * 0.3)),
        tiltX: 0.52 + (rng() - 0.5) * 0.16,
        tiltZ: Math.cos(angle) * 0.24,
        density: Math.max(0.45, density * 0.72),
        bloomOrderBase: clamp01(bloomOrderOffset + 0.1 + frac * 0.2),
      });
    }
  }

  return finalizePointCloud(cloud);
}
