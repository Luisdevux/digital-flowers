import { z } from 'zod';
import {
  hexColorSchema,
  safeHttpsUrlSchema,
  safeLongTextSchema,
  safeOptionalShortTextSchema,
  safeShortTextSchema,
  slugSchema,
  spotifyTrackIdSchema,
} from '../security/nosql-guard.js';

export const GiftStatusSchema = z.enum(['draft', 'published', 'archived']);
export const GiftRenderModeSchema = z.enum(['ascii-3d', 'particles', 'hybrid']);
export const GiftAspectPresetSchema = z.enum(['9:16', '16:9', '1:1']);
export const GiftArrangementSchema = z.enum([
  'spiral-classic',
  'cascade',
  'dome',
  'single-stem',
]);

export const GiftIntroStyleSchema = z.enum([
  'none',
  'envelope-letter',
  'vortex-materialize',
  'stem-growth',
]);

export const GiftBloomStyleSchema = z.enum([
  'sequential',
  'spiral-wave',
  'simultaneous',
]);

export const GiftButterflyModeSchema = z.enum([
  'none',
  'morpho-solo',
  'golden-swarm',
  'palette-swarm',
]);

export const GiftCameraChoreographySchema = z.enum([
  'gentle-sway',
  'macro-closeup',
  'turntable-360',
  'dramatic-rise',
  'static-orbit',
]);

export const GiftBackgroundPresetSchema = z.enum([
  'obsidian-night',
  'velvet-midnight',
  'rose-noir',
  'starlit-indigo',
  'warm-espresso',
  'custom',
]);

export const GiftAsciiDensitySchema = z.enum(['fine', 'balanced', 'bold']);

export const GiftAnimationConfigSchema = z
  .object({
    introStyle: GiftIntroStyleSchema.optional(),
    bloomStyle: GiftBloomStyleSchema.optional(),
    butterflyMode: GiftButterflyModeSchema.optional(),
    cameraChoreography: GiftCameraChoreographySchema.optional(),
    fallingPetals: z.boolean().optional(),
    fireflies: z.boolean().optional(),
    starfield: z.boolean().optional(),
    heartConstellation: z.boolean().optional(),
    breezeSwirl: z.boolean().optional(),
    wrapEnabled: z.boolean().optional(),
    animationSpeed: z.number().min(0.4).max(2.2).optional(),
  })
  .strict();

export const GiftBouquetItemSchema = z
  .object({
    flowerSlug: slugSchema,
    quantity: z.number().int().min(1).max(36),
    paletteSlug: slugSchema,
    scale: z.number().min(0.4).max(2).optional(),
  })
  .strict();

export const GiftBouquetSchema = z
  .object({
    items: z.array(GiftBouquetItemSchema).min(1).max(12),
    arrangement: GiftArrangementSchema,
    wrapSlug: slugSchema,
    ribbonSlug: slugSchema,
    tagText: safeOptionalShortTextSchema(40).optional(),
  })
  .strict();

export const GiftLetterSchema = z
  .object({
    envelopeColor: hexColorSchema,
    sealSlug: slugSchema,
    openingLine: safeOptionalShortTextSchema(120).optional(),
    pages: z.array(safeLongTextSchema(1200)).min(1).max(12),
    closingLine: safeOptionalShortTextSchema(120).optional(),
    signature: safeOptionalShortTextSchema(80).optional(),
    typewriterSpeedMs: z.number().int().min(15).max(180),
  })
  .strict();

export const GiftVisualSchema = z
  .object({
    renderMode: GiftRenderModeSchema,
    glyphSetSlug: slugSchema,
    customGlyphText: safeOptionalShortTextSchema(120).optional(),
    paletteSlug: slugSchema,
    showLiveCode: z.boolean(),
    aspectPreset: GiftAspectPresetSchema,
    particleIntensity: z.number().min(0.1).max(2),
    animations: GiftAnimationConfigSchema.optional(),
    backgroundPreset: GiftBackgroundPresetSchema.optional(),
    customBackgroundColor: hexColorSchema.optional(),
    asciiDensity: GiftAsciiDensitySchema.optional(),
    bloomStrength: z.number().min(0).max(2).optional(),
    ambientExposure: z.number().min(0.5).max(1.8).optional(),
  })
  .strict();

export const GiftMusicSchema = z
  .object({
    provider: z.literal('spotify'),
    trackId: spotifyTrackIdSchema,
    title: safeShortTextSchema(160),
    artist: safeShortTextSchema(160),
    albumArtUrl: safeHttpsUrlSchema.optional(),
    previewUrl: safeHttpsUrlSchema.optional(),
    useOfficialEmbedOnly: z.boolean().optional(),
    durationSeconds: z.number().int().min(1).max(3600).optional(),
    startAtSeconds: z.number().int().min(0).max(3600).optional(),
    clipEndSeconds: z.number().int().min(1).max(3600).optional(),
  })
  .strict();

export const GiftAccessControlInputSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('link_only'),
    })
    .strict(),
  z
    .object({
      mode: z.literal('passcode'),
      promptQuestion: safeShortTextSchema(180),
      passcode: z.string().trim().min(2).max(64),
      maxAttempts: z.number().int().min(3).max(20).optional(),
    })
    .strict(),
]);

export const CreateGiftInputSchema = z
  .object({
    title: safeShortTextSchema(120),
    recipientName: safeOptionalShortTextSchema(80).optional(),
    sceneTemplateSlug: slugSchema,
    bouquet: GiftBouquetSchema,
    letter: GiftLetterSchema,
    visual: GiftVisualSchema,
    music: GiftMusicSchema.nullable().optional(),
    accessControl: GiftAccessControlInputSchema,
  })
  .strict();

export const UpdateGiftInputSchema = z
  .object({
    title: safeShortTextSchema(120).optional(),
    recipientName: safeOptionalShortTextSchema(80).optional(),
    sceneTemplateSlug: slugSchema.optional(),
    bouquet: GiftBouquetSchema.optional(),
    letter: GiftLetterSchema.optional(),
    visual: GiftVisualSchema.optional(),
    music: GiftMusicSchema.nullable().optional(),
    accessControl: GiftAccessControlInputSchema.optional(),
    status: z.enum(['draft', 'archived']).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    error: 'At least one field must be provided for update',
  });

export const GiftResponseDtoSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    recipientName: z.string().optional(),
    status: GiftStatusSchema,
    sceneTemplateSlug: slugSchema,
    bouquet: GiftBouquetSchema,
    letter: GiftLetterSchema,
    visual: GiftVisualSchema,
    music: GiftMusicSchema.nullable(),
    accessControl: z
      .object({
        mode: z.enum(['link_only', 'passcode']),
        promptQuestion: z.string().optional(),
        maxAttempts: z.number().int().optional(),
      })
      .strict(),
    shareToken: z.string().optional(),
    publishedAt: z.string().optional(),
    metrics: z
      .object({
        openedCount: z.number().int().min(0),
        firstOpenedAt: z.string().optional(),
      })
      .strict(),
    schemaVersion: z.literal(1),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export const PublicGiftLockedDtoSchema = z
  .object({
    locked: z.literal(true),
    title: z.string(),
    promptQuestion: z.string(),
  })
  .strict();

export const PublicGiftUnlockedDtoSchema = z
  .object({
    locked: z.literal(false),
    title: z.string(),
    recipientName: z.string().optional(),
    sceneTemplateSlug: slugSchema,
    bouquet: GiftBouquetSchema,
    letter: GiftLetterSchema,
    visual: GiftVisualSchema,
    music: GiftMusicSchema.nullable(),
    publishedAt: z.string().optional(),
  })
  .strict();

export type GiftStatus = z.infer<typeof GiftStatusSchema>;
export type GiftRenderMode = z.infer<typeof GiftRenderModeSchema>;
export type GiftAspectPreset = z.infer<typeof GiftAspectPresetSchema>;
export type GiftArrangement = z.infer<typeof GiftArrangementSchema>;
export type GiftIntroStyle = z.infer<typeof GiftIntroStyleSchema>;
export type GiftBloomStyle = z.infer<typeof GiftBloomStyleSchema>;
export type GiftButterflyMode = z.infer<typeof GiftButterflyModeSchema>;
export type GiftCameraChoreography = z.infer<typeof GiftCameraChoreographySchema>;
export type GiftBackgroundPreset = z.infer<typeof GiftBackgroundPresetSchema>;
export type GiftAsciiDensity = z.infer<typeof GiftAsciiDensitySchema>;
export type GiftAnimationConfig = z.infer<typeof GiftAnimationConfigSchema>;
export type GiftBouquetItem = z.infer<typeof GiftBouquetItemSchema>;
export type GiftBouquet = z.infer<typeof GiftBouquetSchema>;
export type GiftLetter = z.infer<typeof GiftLetterSchema>;
export type GiftVisual = z.infer<typeof GiftVisualSchema>;
export type GiftMusic = z.infer<typeof GiftMusicSchema>;
export type GiftAccessControlInput = z.infer<typeof GiftAccessControlInputSchema>;
export type CreateGiftInput = z.infer<typeof CreateGiftInputSchema>;
export type UpdateGiftInput = z.infer<typeof UpdateGiftInputSchema>;
export type GiftResponseDto = z.infer<typeof GiftResponseDtoSchema>;
export type PublicGiftLockedDto = z.infer<typeof PublicGiftLockedDtoSchema>;
export type PublicGiftUnlockedDto = z.infer<typeof PublicGiftUnlockedDtoSchema>;
