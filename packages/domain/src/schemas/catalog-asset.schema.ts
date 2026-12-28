import { z } from 'zod';
import {
  hexColorSchema,
  safeShortTextSchema,
  slugSchema,
} from '../security/nosql-guard.js';

export const CatalogAssetKindSchema = z.enum([
  'palette',
  'wrap',
  'ribbon',
  'seal',
  'glyph_set',
  'scene_template',
]);

export const PaletteConfigSchema = z
  .object({
    shadow: hexColorSchema,
    core: hexColorSchema,
    mid: hexColorSchema,
    outer: hexColorSchema,
    highlight: hexColorSchema,
    stem: hexColorSchema,
    leaf: hexColorSchema,
    aura: hexColorSchema,
    text: hexColorSchema,
  })
  .strict();

export const WrapConfigSchema = z
  .object({
    style: z.enum(['kraft', 'translucent-veil', 'layered-paper', 'minimal-sleeve']),
    baseColor: hexColorSchema,
    edgeColor: hexColorSchema,
    opacity: z.number().min(0.1).max(1),
    foldLayers: z.number().int().min(1).max(6),
  })
  .strict();

export const RibbonConfigSchema = z
  .object({
    style: z.enum(['satin-bow', 'silk-knot', 'twine', 'velvet-band']),
    color: hexColorSchema,
    highlightColor: hexColorSchema,
    width: z.number().min(0.2).max(2.5),
    hasTag: z.boolean(),
  })
  .strict();

export const SealConfigSchema = z
  .object({
    emblem: z.enum(['heart', 'star', 'blossom', 'initial']),
    waxColor: hexColorSchema,
    rimColor: hexColorSchema,
    glowStrength: z.number().min(0).max(2),
  })
  .strict();

export const GlyphSetConfigSchema = z
  .object({
    characters: z.string().min(4).max(128),
    densityLevels: z.number().int().min(2).max(16),
    fontFamily: safeShortTextSchema(80),
  })
  .strict();

export const SceneStageSchema = z.enum([
  'sealed',
  'opening',
  'reading',
  'morphing',
  'blooming',
  'bloomed',
]);

export const SceneTemplateConfigSchema = z
  .object({
    stages: z.array(SceneStageSchema).min(1).max(8),
    defaultDurationSeconds: z.number().min(5).max(120),
    supportsBouquet: z.boolean(),
    supportsLetter: z.boolean(),
    defaultAspectPreset: z.enum(['9:16', '16:9', '1:1']),
    introStyle: z
      .enum(['none', 'envelope-letter', 'vortex-materialize', 'stem-growth'])
      .optional(),
    bloomStyle: z.enum(['sequential', 'spiral-wave', 'simultaneous']).optional(),
    butterflyMode: z
      .enum(['none', 'morpho-solo', 'golden-swarm', 'palette-swarm'])
      .optional(),
    cameraChoreography: z
      .enum(['static-orbit', 'macro-closeup', 'gentle-sway', 'turntable-360', 'dramatic-rise'])
      .optional(),
    stemGrowthReveal: z.boolean().optional(),
    wrapEnabled: z.boolean().optional(),
    fallingPetals: z.boolean().optional(),
    fireflies: z.boolean().optional(),
    starfield: z.boolean().optional(),
    heartConstellation: z.boolean().optional(),
    breezeSwirl: z.boolean().optional(),
    backgroundPreset: z
      .enum([
        'obsidian-night',
        'velvet-midnight',
        'rose-noir',
        'starlit-indigo',
        'warm-espresso',
        'custom',
      ])
      .optional(),
  })
  .strict();

const BaseCatalogAssetSchema = z.object({
  slug: slugSchema,
  displayName: safeShortTextSchema(80),
  description: safeShortTextSchema(240).optional(),
  active: z.boolean(),
  schemaVersion: z.literal(1),
});

export const CatalogAssetSchema = z.discriminatedUnion('kind', [
  BaseCatalogAssetSchema.extend({
    kind: z.literal('palette'),
    config: PaletteConfigSchema,
  }).strict(),
  BaseCatalogAssetSchema.extend({
    kind: z.literal('wrap'),
    config: WrapConfigSchema,
  }).strict(),
  BaseCatalogAssetSchema.extend({
    kind: z.literal('ribbon'),
    config: RibbonConfigSchema,
  }).strict(),
  BaseCatalogAssetSchema.extend({
    kind: z.literal('seal'),
    config: SealConfigSchema,
  }).strict(),
  BaseCatalogAssetSchema.extend({
    kind: z.literal('glyph_set'),
    config: GlyphSetConfigSchema,
  }).strict(),
  BaseCatalogAssetSchema.extend({
    kind: z.literal('scene_template'),
    config: SceneTemplateConfigSchema,
  }).strict(),
]);

export const CreateCatalogAssetInputSchema = z.discriminatedUnion('kind', [
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('palette'),
      config: PaletteConfigSchema,
    })
    .strict(),
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('wrap'),
      config: WrapConfigSchema,
    })
    .strict(),
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('ribbon'),
      config: RibbonConfigSchema,
    })
    .strict(),
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('seal'),
      config: SealConfigSchema,
    })
    .strict(),
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('glyph_set'),
      config: GlyphSetConfigSchema,
    })
    .strict(),
  BaseCatalogAssetSchema.omit({ schemaVersion: true })
    .extend({
      kind: z.literal('scene_template'),
      config: SceneTemplateConfigSchema,
    })
    .strict(),
]);

export type CatalogAssetKind = z.infer<typeof CatalogAssetKindSchema>;
export type PaletteConfig = z.infer<typeof PaletteConfigSchema>;
export type WrapConfig = z.infer<typeof WrapConfigSchema>;
export type RibbonConfig = z.infer<typeof RibbonConfigSchema>;
export type SealConfig = z.infer<typeof SealConfigSchema>;
export type GlyphSetConfig = z.infer<typeof GlyphSetConfigSchema>;
export type SceneTemplateConfig = z.infer<typeof SceneTemplateConfigSchema>;
export type CatalogAsset = z.infer<typeof CatalogAssetSchema>;
export type CreateCatalogAssetInput = z.infer<typeof CreateCatalogAssetInputSchema>;
