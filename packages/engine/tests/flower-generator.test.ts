import type {
  CatalogAsset,
  PaletteConfig,
  RibbonConfig,
  SealConfig,
  WrapConfig,
} from '@digital-flowers/domain';
import { DEFAULT_CATALOG_ASSETS, DEFAULT_FLOWERS } from '@digital-flowers/domain';
import { describe, expect, it } from 'vitest';
import {
  assignMorphOrigins,
  generateAmbientPetals,
  generateBouquetPoints,
  generateEnvelopePoints,
  generateFlowerPoints,
  type PointCloudBuffer,
} from '../src/index.js';

function assertValidCloud(cloud: PointCloudBuffer, label: string): void {
  expect(cloud.count, `${label} count`).toBeGreaterThan(0);
  expect(cloud.positions.length).toBe(cloud.count * 3);
  expect(cloud.morphOrigins.length).toBe(cloud.count * 3);
  expect(cloud.colors.length).toBe(cloud.count * 3);
  expect(cloud.glyphIndices.length).toBe(cloud.count);
  expect(cloud.sizes.length).toBe(cloud.count);
  expect(cloud.alphas.length).toBe(cloud.count);
  expect(cloud.phases.length).toBe(cloud.count);
  expect(cloud.bloomOrder.length).toBe(cloud.count);

  const numericArrays = [
    cloud.positions,
    cloud.morphOrigins,
    cloud.colors,
    cloud.glyphIndices,
    cloud.sizes,
    cloud.alphas,
    cloud.phases,
    cloud.bloomOrder,
  ];
  for (const arr of numericArrays) {
    let allFinite = true;
    for (let i = 0; i < arr.length; i += 1) {
      if (!Number.isFinite(arr[i])) {
        allFinite = false;
        break;
      }
    }
    expect(allFinite, `${label} contains non-finite value`).toBe(true);
  }

  let colorsInRange = true;
  for (let i = 0; i < cloud.colors.length; i += 1) {
    const channel = cloud.colors[i] ?? -1;
    if (channel < 0 || channel > 1) {
      colorsInRange = false;
      break;
    }
  }
  expect(colorsInRange, `${label} color channel out of [0, 1]`).toBe(true);
}

function getAssetsByKind<K extends CatalogAsset['kind']>(
  kind: K,
): Array<Extract<CatalogAsset, { kind: K }>> {
  return DEFAULT_CATALOG_ASSETS.filter(
    (asset): asset is Extract<CatalogAsset, { kind: K }> => asset.kind === kind,
  );
}

function requireItem<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`Missing test fixture: ${label}`);
  }
  return value;
}

describe('Procedural botanical & geometry generators', () => {
  const palettes = getAssetsByKind('palette');
  const wraps = getAssetsByKind('wrap');
  const ribbons = getAssetsByKind('ribbon');
  const seals = getAssetsByKind('seal');

  it('generates valid, deterministic point clouds for all 12 default flowers', () => {
    const defaultPalette: PaletteConfig = requireItem(palettes[0], 'palette[0]').config;
    for (const species of DEFAULT_FLOWERS) {
      const paletteSlug = species.defaultPaletteSlugs[0];
      const palette = palettes.find((p) => p.slug === paletteSlug)?.config ?? defaultPalette;

      const cloudA = generateFlowerPoints({
        spec: species.geometrySpec,
        palette,
        seed: 42,
        density: 0.7,
      });
      const cloudB = generateFlowerPoints({
        spec: species.geometrySpec,
        palette,
        seed: 42,
        density: 0.7,
      });

      assertValidCloud(cloudA, `flower:${species.slug}`);
      expect(cloudA.count).toBe(cloudB.count);
      expect(cloudA.positions).toEqual(cloudB.positions);
    }
  });

  it('generates valid bouquets for all arrangements, wraps, and ribbons', () => {
    const palette = requireItem(palettes[0], 'palette[0]').config;
    const rose = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'classic-rose'), 'classic-rose');
    const peony = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'blush-peony'), 'blush-peony');
    const arrangements = ['spiral-classic', 'cascade', 'dome', 'single-stem'] as const;

    for (const arrangement of arrangements) {
      const wrap: WrapConfig = requireItem(wraps[0], 'wrap[0]').config;
      const ribbon: RibbonConfig = requireItem(ribbons[0], 'ribbon[0]').config;
      const result = generateBouquetPoints({
        flowers: [
          { species: rose, palette, quantity: 3, scale: 1 },
          { species: peony, palette, quantity: 2, scale: 0.9 },
        ],
        arrangement,
        wrap,
        ribbon,
        seed: 99,
        density: 0.5,
      });
      assertValidCloud(result.cloud, `bouquet:${arrangement}`);
      for (const coord of result.tagAnchor) {
        expect(Number.isFinite(coord)).toBe(true);
      }
    }

    for (const wrapAsset of wraps) {
      for (const ribbonAsset of ribbons) {
        const result = generateBouquetPoints({
          flowers: [{ species: rose, palette, quantity: 2, scale: 1 }],
          arrangement: 'spiral-classic',
          wrap: wrapAsset.config,
          ribbon: ribbonAsset.config,
          seed: 7,
          density: 0.35,
        });
        assertValidCloud(result.cloud, `bouquet:${wrapAsset.slug}:${ribbonAsset.slug}`);
      }
    }
  });

  it('generates valid envelopes for all seal emblems and assigns morph origins', () => {
    const rose = requireItem(DEFAULT_FLOWERS[0], 'DEFAULT_FLOWERS[0]');
    const palette = requireItem(palettes[0], 'palette[0]').config;
    const targetFlower = generateFlowerPoints({
      spec: rose.geometrySpec,
      palette,
      seed: 123,
      density: 0.5,
    });

    for (const sealAsset of seals) {
      const sealConfig: SealConfig = sealAsset.config;
      const env = generateEnvelopePoints({
        envelopeColor: '#2a2226',
        seal: sealConfig,
        seed: 55,
        density: 0.5,
      });
      assertValidCloud(env.body, `envelope-body:${sealAsset.slug}`);
      assertValidCloud(env.flap, `envelope-flap:${sealAsset.slug}`);
      assertValidCloud(env.seal, `envelope-seal:${sealAsset.slug}`);

      const morphed = assignMorphOrigins(targetFlower, env.body, 55);
      assertValidCloud(morphed, `morphed:${sealAsset.slug}`);
    }

    const petals = generateAmbientPetals({ palette, intensity: 1, seed: 11 });
    assertValidCloud(petals, 'ambient-petals');
  });
});
