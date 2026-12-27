import type { CatalogAsset, SealConfig } from '@digital-flowers/domain';
import { DEFAULT_CATALOG_ASSETS, DEFAULT_FLOWERS } from '@digital-flowers/domain';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildBouquetMesh,
  buildButterflySwarm,
  buildEnvelopeMesh,
  buildFlowerMesh,
  disposeObjectTree,
  evaluateTimeline,
} from '../src/index.js';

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

function assertValidObjectTree(root: THREE.Object3D, label: string): number {
  let totalVertices = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const geom: unknown = obj.geometry;
      expect(geom instanceof THREE.BufferGeometry, `${label} geometry`).toBe(true);
      if (!(geom instanceof THREE.BufferGeometry)) return;

      const pos = geom.getAttribute('position');
      const norm = geom.getAttribute('normal');
      const col = geom.getAttribute('color');

      expect(pos.count, `${label} vertex count`).toBeGreaterThan(0);
      totalVertices += pos.count;

      for (const attr of [pos, norm, col]) {
        if (!attr) continue;
        const arr = attr.array as Float32Array;
        let allFinite = true;
        for (let i = 0; i < arr.length; i += 1) {
          if (!Number.isFinite(arr[i])) {
            allFinite = false;
            break;
          }
        }
        expect(allFinite, `${label} contains non-finite vertex attribute`).toBe(true);
      }
    }
  });
  expect(totalVertices, `${label} total mesh vertices`).toBeGreaterThan(0);
  return totalVertices;
}

describe('3D lit botanical & scene mesh builders', () => {
  const palettes = getAssetsByKind('palette');
  const wraps = getAssetsByKind('wrap');
  const ribbons = getAssetsByKind('ribbon');
  const seals = getAssetsByKind('seal');
  const templates = getAssetsByKind('scene_template');

  it('builds valid 3D meshes for all 12 default flowers', () => {
    const defaultPalette = requireItem(palettes[0], 'palette[0]').config;
    for (const species of DEFAULT_FLOWERS) {
      const paletteSlug = species.defaultPaletteSlugs[0];
      const palette = palettes.find((p) => p.slug === paletteSlug)?.config ?? defaultPalette;
      const built = buildFlowerMesh({
        spec: species.geometrySpec,
        palette,
        seed: 42,
        stemIncluded: true,
      });
      assertValidObjectTree(built.group, `flower-mesh:${species.slug}`);
      disposeObjectTree(built.group);
    }
  });

  it('builds valid 3D bouquets across all arrangements with and without wrap', () => {
    const palette = requireItem(palettes[0], 'palette[0]').config;
    const rose = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'classic-rose'), 'classic-rose');
    const lily = requireItem(DEFAULT_FLOWERS.find((f) => f.slug === 'stargazer-lily'), 'stargazer-lily');
    const wrap = requireItem(wraps[0], 'wrap[0]').config;
    const ribbon = requireItem(ribbons[0], 'ribbon[0]').config;
    const arrangements = ['spiral-classic', 'cascade', 'dome', 'single-stem'] as const;

    for (const arrangement of arrangements) {
      for (const wrapEnabled of [true, false]) {
        const built = buildBouquetMesh({
          flowers: [
            { species: rose, palette, quantity: 3, scale: 1 },
            { species: lily, palette, quantity: 2, scale: 0.95 },
          ],
          arrangement,
          wrap,
          ribbon,
          wrapEnabled,
          seed: 101,
        });
        assertValidObjectTree(built.group, `bouquet-mesh:${arrangement}:wrap=${String(wrapEnabled)}`);
        expect(built.flowerUnits.length).toBe(5);
        disposeObjectTree(built.group);
      }
    }
  });

  it('builds valid 3D envelopes for all 4 seal emblems', () => {
    for (const sealAsset of seals) {
      const seal: SealConfig = sealAsset.config;
      const built = buildEnvelopeMesh({
        envelopeColor: '#3a2e28',
        seal,
        seed: 7,
      });
      assertValidObjectTree(built.group, `envelope-mesh:${sealAsset.slug}`);
      expect(built.materials.length).toBeGreaterThanOrEqual(4);
      disposeObjectTree(built.group);
    }
  });

  it('builds and animates butterfly swarms for all 3 modes', () => {
    const palette = requireItem(palettes[0], 'palette[0]').config;
    const modes = ['morpho-solo', 'golden-swarm', 'palette-swarm'] as const;
    for (const mode of modes) {
      const swarm = buildButterflySwarm({ mode, palette, seed: 33 });
      assertValidObjectTree(swarm.group, `butterfly:${mode}`);
      swarm.update(0, 0);
      expect(swarm.group.visible).toBe(false);
      swarm.update(2.5, 1);
      expect(swarm.group.visible).toBe(true);
      disposeObjectTree(swarm.group);
    }
  });

  it('evaluates timeline cleanly across all 6 default scene templates', () => {
    expect(templates.length).toBe(6);
    const letter = {
      envelopeColor: '#2a2226',
      sealSlug: 'wax-heart',
      openingLine: 'Flores reais murcham.',
      pages: ['Uma carta em código.'],
      closingLine: 'Para sempre.',
      signature: 'Luís',
      typewriterSpeedMs: 40,
    };

    for (const tpl of templates) {
      const start = evaluateTimeline({
        elapsedSeconds: 0,
        sceneTemplate: tpl.config,
        letter,
        glyphCount: 5000,
      });
      const end = evaluateTimeline({
        elapsedSeconds: 120,
        sceneTemplate: tpl.config,
        letter,
        glyphCount: 5000,
      });
      expect(start.stage).toBe(tpl.config.stages[0]);
      expect(end.stage).toBe(tpl.config.stages[tpl.config.stages.length - 1]);
      expect(end.bloomProgress).toBe(1);
    }
  });
});
