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
      // Wax medallion with inner stamped ring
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
  const lightEnvRgb = lerpRgb(envRgb, [0.92, 0.85, 0.72], 0.45);
  const rimRgb = lerpRgb(envRgb, [1, 0.94, 0.84], 0.72);

  const halfW = 1.18;
  const halfH = 0.74;
  const flapPivotY = halfH;

  // Envelope body grid
  const body = createMutablePointCloud();
  const cols = Math.max(36, Math.round(58 * Math.sqrt(density)));
  const rows = Math.max(22, Math.round(36 * Math.sqrt(density)));

  for (let r = 0; r < rows; r += 1) {
    const v = r / (rows - 1);
    const y = -halfH + v * halfH * 2;
    for (let c = 0; c < cols; c += 1) {
      const u = c / (cols - 1);
      const x = -halfW + u * halfW * 2;

      const onBorder = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      const diagLeft = Math.abs(v - u * 0.95) < 0.032 && v < 0.56;
      const diagRight = Math.abs(v - (1 - u) * 0.95) < 0.032 && v < 0.56;
      const isFold = onBorder || diagLeft || diagRight;

      const shade = isFold ? 1.0 : 0.42 + 0.3 * (1 - Math.abs(u - 0.5) * 1.4) + (rng() - 0.5) * 0.08;
      const color = isFold ? rimRgb : lerpRgb(envRgb, lightEnvRgb, clamp01(shade));
      const glyph = isFold ? 0.92 : 0.28 + shade * 0.48;

      pushPoint(
        body,
        x,
        y,
        isFold ? 0.025 : 0,
        color[0],
        color[1],
        color[2],
        clamp01(glyph),
        isFold ? 0.044 : 0.038,
        isFold ? 0.98 : 0.86,
        rng() * Math.PI * 2,
        0,
      );
    }
  }

  // Triangular top flap
  const flap = createMutablePointCloud();
  const flapRows = Math.max(14, Math.round(24 * Math.sqrt(density)));
  for (let r = 0; r < flapRows; r += 1) {
    const v = r / (flapRows - 1); // 0 = hinge, 1 = bottom tip
    const rowWidth = halfW * (1 - v);
    const localY = -v * (halfH * 1.08);
    const rowCols = Math.max(3, Math.round(cols * (1 - v)));
    for (let c = 0; c < rowCols; c += 1) {
      const u = rowCols === 1 ? 0.5 : c / (rowCols - 1);
      const x = -rowWidth + u * rowWidth * 2;
      const isEdge = r === 0 || c === 0 || c === rowCols - 1;
      const color = isEdge ? rimRgb : lerpRgb(scaleRgb(envRgb, 0.9), lightEnvRgb, 0.52 - v * 0.14);

      pushPoint(
        flap,
        x,
        localY,
        0.04,
        color[0],
        color[1],
        color[2],
        isEdge ? 0.9 : 0.35 + (1 - v) * 0.35,
        isEdge ? 0.044 : 0.038,
        isEdge ? 0.98 : 0.92,
        rng() * Math.PI * 2,
        0,
      );
    }
  }

  // Wax seal centered at flap tip
  const seal = createMutablePointCloud();
  const waxRgb = hexToRgb(options.seal.waxColor);
  const sealRimRgb = hexToRgb(options.seal.rimColor);
  const sealRadius = 0.24;
  const sealCenterY = -0.04;
  const sealGrid = Math.max(12, Math.round(18 * Math.sqrt(density)));

  for (let ry = -sealGrid; ry <= sealGrid; ry += 1) {
    for (let rx = -sealGrid; rx <= sealGrid; rx += 1) {
      const nx = rx / sealGrid;
      const ny = ry / sealGrid;
      if (!insideSealEmblem(options.seal.emblem, nx, ny)) {
        continue;
      }
      const dist = Math.hypot(nx, ny);
      const isRim = dist > 0.72;
      const color = isRim ? sealRimRgb : lerpRgb(waxRgb, sealRimRgb, 0.25 + (1 - dist) * 0.35);

      pushPoint(
        seal,
        nx * sealRadius,
        sealCenterY + ny * sealRadius,
        0.08 + (1 - dist) * 0.03,
        color[0],
        color[1],
        color[2],
        isRim ? 0.92 : 0.72,
        0.038,
        0.98,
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
