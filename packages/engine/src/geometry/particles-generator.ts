import type { PaletteConfig } from '@digital-flowers/domain';
import { hexToRgb, lerpRgb } from '../core/color.js';
import { createPrng } from '../core/random.js';
import type { PointCloudBuffer } from '../core/types.js';
import { createMutablePointCloud, finalizePointCloud, pushPoint } from '../core/types.js';

export function mergePointClouds(clouds: readonly PointCloudBuffer[]): PointCloudBuffer {
  let total = 0;
  for (const cloud of clouds) {
    total += cloud.count;
  }

  const positions = new Float32Array(total * 3);
  const morphOrigins = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const glyphIndices = new Float32Array(total);
  const sizes = new Float32Array(total);
  const alphas = new Float32Array(total);
  const phases = new Float32Array(total);
  const bloomOrder = new Float32Array(total);

  let scalarOffset = 0;
  for (const cloud of clouds) {
    const vecOffset = scalarOffset * 3;
    positions.set(cloud.positions, vecOffset);
    morphOrigins.set(cloud.morphOrigins, vecOffset);
    colors.set(cloud.colors, vecOffset);
    glyphIndices.set(cloud.glyphIndices, scalarOffset);
    sizes.set(cloud.sizes, scalarOffset);
    alphas.set(cloud.alphas, scalarOffset);
    phases.set(cloud.phases, scalarOffset);
    bloomOrder.set(cloud.bloomOrder, scalarOffset);
    scalarOffset += cloud.count;
  }

  return {
    positions,
    morphOrigins,
    colors,
    glyphIndices,
    sizes,
    alphas,
    phases,
    bloomOrder,
    count: total,
  };
}

export function assignMorphOrigins(
  target: PointCloudBuffer,
  source: PointCloudBuffer,
  seed: number,
): PointCloudBuffer {
  const rng = createPrng(seed + 911);
  const morphOrigins = new Float32Array(target.count * 3);

  for (let i = 0; i < target.count; i += 1) {
    const dst = i * 3;
    if (source.count > 0) {
      const srcIndex = Math.floor(rng() * source.count);
      const src = srcIndex * 3;
      morphOrigins[dst] = (source.positions[src] ?? 0) + (rng() - 0.5) * 0.14;
      morphOrigins[dst + 1] = (source.positions[src + 1] ?? 0) + (rng() - 0.5) * 0.14;
      morphOrigins[dst + 2] = (source.positions[src + 2] ?? 0) + (rng() - 0.5) * 0.2;
    } else {
      const angle = rng() * Math.PI * 2;
      const radius = 0.8 + rng() * 1.4;
      morphOrigins[dst] = Math.cos(angle) * radius;
      morphOrigins[dst + 1] = (rng() - 0.5) * 2.2;
      morphOrigins[dst + 2] = Math.sin(angle) * radius;
    }
  }

  return {
    ...target,
    morphOrigins,
  };
}

export function generateAmbientPetals(options: {
  readonly palette: PaletteConfig;
  readonly intensity: number;
  readonly seed: number;
}): PointCloudBuffer {
  const rng = createPrng(options.seed + 1301);
  const cloud = createMutablePointCloud();
  const count = Math.max(24, Math.round(95 * options.intensity));
  const mid = hexToRgb(options.palette.mid);
  const outer = hexToRgb(options.palette.outer);
  const aura = hexToRgb(options.palette.aura);

  for (let i = 0; i < count; i += 1) {
    const x = (rng() - 0.5) * 4.4;
    const y = (rng() - 0.5) * 4.6;
    const z = -1.2 + rng() * 2.2;
    const color = rng() > 0.65 ? lerpRgb(outer, aura, rng() * 0.5) : lerpRgb(mid, outer, rng());
    const size = 0.032 + rng() * 0.055;
    const alpha = 0.25 + rng() * 0.45;
    pushPoint(
      cloud,
      x,
      y,
      z,
      color[0],
      color[1],
      color[2],
      0.2 + rng() * 0.72,
      size,
      alpha,
      rng() * Math.PI * 2,
      0,
    );
  }

  return finalizePointCloud(cloud);
}
