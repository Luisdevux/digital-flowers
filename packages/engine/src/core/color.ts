import type { PaletteConfig } from '@digital-flowers/domain';
import { clamp01 } from './random.js';

export type RgbColor = readonly [number, number, number];

export function hexToRgb(hex: string): RgbColor {
  const cleaned = hex.startsWith('#') ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
  return [r, g, b];
}

export function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const c = clamp01(t);
  return [
    a[0] + (b[0] - a[0]) * c,
    a[1] + (b[1] - a[1]) * c,
    a[2] + (b[2] - a[2]) * c,
  ];
}

export function scaleRgb(color: RgbColor, factor: number): RgbColor {
  return [
    clamp01(color[0] * factor),
    clamp01(color[1] * factor),
    clamp01(color[2] * factor),
  ];
}

export function samplePaletteGradient(palette: PaletteConfig, t: number): RgbColor {
  const c = clamp01(t);
  const stops: readonly RgbColor[] = [
    hexToRgb(palette.shadow),
    hexToRgb(palette.core),
    hexToRgb(palette.mid),
    hexToRgb(palette.outer),
    hexToRgb(palette.highlight),
  ];
  const segments = stops.length - 1;
  const scaled = c * segments;
  const index = Math.min(Math.floor(scaled), segments - 1);
  const localT = scaled - index;
  const start = stops[index] ?? [1, 1, 1];
  const end = stops[index + 1] ?? start;
  return lerpRgb(start, end, localT);
}
