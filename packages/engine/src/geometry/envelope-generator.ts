import type { SealConfig } from '@digital-flowers/domain';
import { hexToRgb, lerpRgb, scaleRgb } from '../core/color.js';
import { clamp01, createPrng } from '../core/random.js';
import type { PointCloudBuffer } from '../core/types.js';
import { createMutablePointCloud, finalizePointCloud, pushPoint } from '../core/types.js';

export interface GeneratedEnvelope {
  readonly body: PointCloudBuffer;
  readonly flap: PointCloudBuffer;
  readonly seal: PointCloudBuffer;
  readonly flapPivotY: number;
}

function insideSealEmblem(emblem: SealConfig['emblem'], nx: number, ny: number): boolean {
  const r = Math.hypot(nx, ny);
  if (r > 1) return false;

  switch (emblem) {
    case 'heart': {
      const x = nx * 1.18;
      const y = ny * 1.18 + 0.1;
      const a = x * x + y * y - 0.58;
      return a * a * a - x * x * y * y * y <= 0;
    }
    case 'star': {
      const angle = Math.atan2(ny, nx);
      const starRadius = 0.58 + 0.34 * Math.cos(angle * 5 - Math.PI / 2);
      return r <= starRadius;
    }
    case 'blossom': {
      const angle = Math.atan2(ny, nx);
      const petalRadius = 0.54 + 0.36 * Math.abs(Math.cos(angle * 3));
      return r <= petalRadius;
    }
    case 'initial': {
      return r <= 0.92;
    }
  }
}

export function generateEnvelopePoints(options: {
  readonly envelopeColor: string;
  readonly seal: SealConfig;
  readonly seed: number;
  readonly density?: number;
}): GeneratedEnvelope {
  const density = options.density ?? 1;
  const rng = createPrng(options.seed + 701);
  const envRgb = hexToRgb(options.envelopeColor);
  const lightEnvRgb = lerpRgb(envRgb, [0.96, 0.88, 0.74], 0.5);
  const rimRgb = lerpRgb(envRgb, [1, 0.95, 0.86], 0.82);

  const halfW = 1.2;
  const halfH = 0.76;
  const flapPivotY = halfH;

  // Envelope body grid with crisp ASCII weave and diagonal folds
  const body = createMutablePointCloud();
  const cols = Math.max(40, Math.round(62 * Math.sqrt(density)));
  const rows = Math.max(24, Math.round(38 * Math.sqrt(density)));

  for (let r = 0; r < rows; r += 1) {
    const v = r / (rows - 1);
    const y = -halfH + v * halfH * 2;
    for (let c = 0; c < cols; c += 1) {
      const u = c / (cols - 1);
      const x = -halfW + u * halfW * 2;

      const onBorder = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      const diagLeft = Math.abs(v - u * 0.96) < 0.036 && v < 0.56;
      const diagRight = Math.abs(v - (1 - u) * 0.96) < 0.036 && v < 0.56;
      const isFold = onBorder || diagLeft || diagRight;

      const shade = isFold ? 1.0 : 0.45 + 0.34 * (1 - Math.abs(u - 0.5) * 1.3) + (rng() - 0.5) * 0.06;
      const color = isFold ? rimRgb : lerpRgb(envRgb, lightEnvRgb, clamp01(shade));
      const glyph = isFold ? 0.94 : 0.32 + shade * 0.48;

      pushPoint(
        body,
        x,
        y,
        isFold ? 0.028 : 0,
        color[0],
        color[1],
        color[2],
        clamp01(glyph),
        isFold ? 0.048 : 0.044,
        isFold ? 1.0 : 0.92,
        rng() * Math.PI * 2,
        0,
      );
    }
  }

  // Triangular top flap
  const flap = createMutablePointCloud();
  const flapRows = Math.max(16, Math.round(26 * Math.sqrt(density)));
  for (let r = 0; r < flapRows; r += 1) {
    const v = r / (flapRows - 1);
    const rowWidth = halfW * (1 - v);
    const localY = -v * (halfH * 1.08);
    const rowCols = Math.max(3, Math.round(cols * (1 - v)));
    for (let c = 0; c < rowCols; c += 1) {
      const u = rowCols === 1 ? 0.5 : c / (rowCols - 1);
      const x = -rowWidth + u * rowWidth * 2;
      const isEdge = r === 0 || c === 0 || c === rowCols - 1;
      const color = isEdge ? rimRgb : lerpRgb(scaleRgb(envRgb, 0.95), lightEnvRgb, 0.58 - v * 0.16);

      pushPoint(
        flap,
        x,
        localY,
        0.045,
        color[0],
        color[1],
        color[2],
        isEdge ? 0.94 : 0.38 + (1 - v) * 0.36,
        isEdge ? 0.048 : 0.044,
        isEdge ? 1.0 : 0.96,
        rng() * Math.PI * 2,
        0,
      );
    }
  }

  // Wax seal centered at flap tip
  const seal = createMutablePointCloud();
  const waxRgb = hexToRgb(options.seal.waxColor);
  const sealRimRgb = hexToRgb(options.seal.rimColor);
  const sealRadius = 0.25;
  const sealCenterY = -0.04;
  const sealGrid = Math.max(12, Math.round(20 * Math.sqrt(density)));

  for (let ry = -sealGrid; ry <= sealGrid; ry += 1) {
    for (let rx = -sealGrid; rx <= sealGrid; rx += 1) {
      const nx = rx / sealGrid;
      const ny = ry / sealGrid;
      if (!insideSealEmblem(options.seal.emblem, nx, ny)) {
        continue;
      }
      const dist = Math.hypot(nx, ny);
      const isRim = dist > 0.72;
      const color = isRim ? sealRimRgb : lerpRgb(waxRgb, sealRimRgb, 0.28 + (1 - dist) * 0.36);

      pushPoint(
        seal,
        nx * sealRadius,
        sealCenterY + ny * sealRadius,
        0.09 + (1 - dist) * 0.03,
        color[0],
        color[1],
        color[2],
        isRim ? 0.96 : 0.76,
        0.044,
        1.0,
        rng() * Math.PI * 2,
        0,
      );
    }
  }

  return {
    body: finalizePointCloud(body),
    flap: finalizePointCloud(flap),
    seal: finalizePointCloud(seal),
    flapPivotY,
  };
}
