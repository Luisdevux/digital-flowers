import {
  type CatalogAsset,
  type CreateGiftInput,
  type PublicGiftUnlockedDto,
  spotifyTrackIdSchema,
} from '@digital-flowers/domain';
import type { GiftSceneInput, ResolvedFlowerSpec } from '@digital-flowers/engine';
import type { DynamicCatalog } from './api-client';

function findAsset<K extends CatalogAsset['kind']>(
  assets: readonly CatalogAsset[],
  kind: K,
  slug: string,
): Extract<CatalogAsset, { kind: K }> {
  const exact = assets.find(
    (asset): asset is Extract<CatalogAsset, { kind: K }> =>
      asset.kind === kind && asset.slug === slug,
  );
  if (exact !== undefined) {
    return exact;
  }
  const fallback = assets.find(
    (asset): asset is Extract<CatalogAsset, { kind: K }> => asset.kind === kind,
  );
  if (fallback === undefined) {
    throw new Error(`Catálogo não possui nenhum item do tipo '${kind}'.`);
  }
  return fallback;
}

export type ResolvableGiftData = Pick<
  CreateGiftInput | PublicGiftUnlockedDto,
  'title' | 'recipientName' | 'sceneTemplateSlug' | 'bouquet' | 'letter' | 'visual' | 'music'
>;

export function resolveGiftSceneInput(
  gift: ResolvableGiftData,
  catalog: DynamicCatalog,
): GiftSceneInput {
  const sceneTemplate = findAsset(catalog.assets, 'scene_template', gift.sceneTemplateSlug).config;
  const visualPalette = findAsset(catalog.assets, 'palette', gift.visual.paletteSlug).config;
  const wrap = findAsset(catalog.assets, 'wrap', gift.bouquet.wrapSlug).config;
  const ribbon = findAsset(catalog.assets, 'ribbon', gift.bouquet.ribbonSlug).config;
  const seal = findAsset(catalog.assets, 'seal', gift.letter.sealSlug).config;
  const glyphSet = findAsset(catalog.assets, 'glyph_set', gift.visual.glyphSetSlug).config;

  const fallbackFlower = catalog.flowers[0];
  if (fallbackFlower === undefined) {
    throw new Error('Catálogo de flores está vazio.');
  }

  const flowers: ResolvedFlowerSpec[] = gift.bouquet.items.map((item) => {
    const species =
      catalog.flowers.find((flower) => flower.slug === item.flowerSlug) ?? fallbackFlower;
    const palette = findAsset(catalog.assets, 'palette', item.paletteSlug).config;
    return {
      species,
      palette,
      quantity: item.quantity,
      scale: item.scale ?? 1,
    };
  });

  const scene: GiftSceneInput = {
    title: gift.title,
    sceneTemplate,
    flowers,
    arrangement: gift.bouquet.arrangement,
    wrap,
    ribbon,
    letter: gift.letter,
    seal,
    visual: gift.visual,
    visualPalette,
    glyphSet,
    music: gift.music ?? null,
    ...(gift.recipientName !== undefined ? { recipientName: gift.recipientName } : {}),
    ...(gift.bouquet.tagText !== undefined ? { tagText: gift.bouquet.tagText } : {}),
  };

  return scene;
}

export function extractSpotifyTrackId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (spotifyTrackIdSchema.safeParse(trimmed).success) {
    return trimmed;
  }
  const uriMatch = /^spotify:track:([A-Za-z0-9]{22})$/.exec(trimmed);
  if (uriMatch?.[1]) {
    return uriMatch[1];
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com') {
      return null;
    }
    const pathMatch = /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})/.exec(url.pathname);
    return pathMatch?.[1] ?? null;
  } catch {
    return null;
  }
}

export function createInitialGiftDraft(catalog: DynamicCatalog): CreateGiftInput {
  const firstFlower = catalog.flowers[0];
  const secondFlower = catalog.flowers[1] ?? firstFlower;
  const paletteSlug =
    findAsset(catalog.assets, 'palette', 'velvet-crimson').slug;
  const secondPaletteSlug =
    findAsset(catalog.assets, 'palette', 'blush-pink').slug;
  const sceneTemplateSlug =
    findAsset(catalog.assets, 'scene_template', 'bouquet-with-letter').slug;
  const wrapSlug = findAsset(catalog.assets, 'wrap', 'translucent-veil').slug;
  const ribbonSlug = findAsset(catalog.assets, 'ribbon', 'cream-satin').slug;
  const sealSlug = findAsset(catalog.assets, 'seal', 'wax-heart').slug;
  const glyphSetSlug = findAsset(catalog.assets, 'glyph_set', 'matrix-petal').slug;

  const items = firstFlower
    ? [
        { flowerSlug: firstFlower.slug, quantity: 5, paletteSlug, scale: 1 },
        ...(secondFlower && secondFlower.slug !== firstFlower.slug
          ? [{ flowerSlug: secondFlower.slug, quantity: 3, paletteSlug: secondPaletteSlug, scale: 0.92 }]
          : []),
      ]
    : [];

  return {
    title: 'Nosso Buquê em Código',
    recipientName: '',
    sceneTemplateSlug,
    bouquet: {
      items,
      arrangement: 'spiral-classic',
      wrapSlug,
      ribbonSlug,
      tagText: 'para você',
    },
    letter: {
      envelopeColor: '#2a2024',
      sealSlug,
      openingLine: 'Flores reais murcham. Estas não.',
      pages: ['Se eu pudesse te dar uma coisa, seria te ver pelos meus olhos.'],
      closingLine: 'Para sempre teu.',
      signature: '',
      typewriterSpeedMs: 42,
    },
    visual: {
      renderMode: 'ascii-3d',
      glyphSetSlug,
      paletteSlug,
      showLiveCode: true,
      aspectPreset: '9:16',
      particleIntensity: 1,
    },
    music: null,
    accessControl: { mode: 'link_only' },
  };
}
