import { z } from 'zod';
import {
  safeLongTextSchema,
  safeShortTextSchema,
  slugSchema,
} from '../security/nosql-guard.js';

export const FlowerCenterStyleSchema = z.enum([
  'spiral',
  'button',
  'stamens',
  'trumpets',
  'none',
]);

export const FlowerLeafShapeSchema = z.enum([
  'oval',
  'lanceolate',
  'serrated',
  'heart',
  'needle',
]);

export const FlowerBotanicalFormSchema = z.enum([
  'rosette',
  'lily',
  'goblet',
  'daisy',
  'orchid',
  'spike',
  'blossom-branch',
  'calla',
  'spider-lily',
  'spider-lily-open',
  'babys-breath',
  'hydrangea',
  'lotus',
]);

export const FlowerGeometrySpecSchema = z
  .object({
    botanicalForm: FlowerBotanicalFormSchema.optional(),
    petalLayers: z.number().int().min(1).max(16),
    petalsPerLayer: z.number().int().min(1).max(40),
    radialHarmonic: z.number().min(0).max(20),
    cupCurvature: z.number().min(-1).max(2),
    spiralTwist: z.number().min(-6.2832).max(6.2832),
    bloomSpread: z.number().min(0.1).max(2),
    centerStyle: FlowerCenterStyleSchema,
    centerRadiusRatio: z.number().min(0).max(0.75),
    stemCurvature: z.number().min(-1).max(1),
    stemHeight: z.number().min(0.4).max(3),
    leafPairs: z.number().int().min(0).max(8),
    leafShape: FlowerLeafShapeSchema,
    hasThorns: z.boolean(),
    headCount: z.number().int().min(1).max(24),
  })
  .strict();

export const FlowerSpeciesSchema = z
  .object({
    slug: slugSchema,
    displayName: safeShortTextSchema(80),
    botanicalName: safeShortTextSchema(120),
    meaning: safeLongTextSchema(400),
    geometrySpec: FlowerGeometrySpecSchema,
    defaultPaletteSlugs: z.array(slugSchema).min(1).max(12),
    tags: z.array(slugSchema).max(12),
    active: z.boolean(),
    schemaVersion: z.literal(1),
  })
  .strict();

export const CreateFlowerSpeciesInputSchema = FlowerSpeciesSchema.omit({
  schemaVersion: true,
}).strict();

export const UpdateFlowerSpeciesInputSchema = z
  .object({
    displayName: safeShortTextSchema(80).optional(),
    botanicalName: safeShortTextSchema(120).optional(),
    meaning: safeLongTextSchema(400).optional(),
    geometrySpec: FlowerGeometrySpecSchema.optional(),
    defaultPaletteSlugs: z.array(slugSchema).min(1).max(12).optional(),
    tags: z.array(slugSchema).max(12).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    error: 'At least one field must be provided for update',
  });

export type FlowerCenterStyle = z.infer<typeof FlowerCenterStyleSchema>;
export type FlowerLeafShape = z.infer<typeof FlowerLeafShapeSchema>;
export type FlowerBotanicalForm = z.infer<typeof FlowerBotanicalFormSchema>;
export type FlowerGeometrySpec = z.infer<typeof FlowerGeometrySpecSchema>;
export type FlowerSpecies = z.infer<typeof FlowerSpeciesSchema>;
export type CreateFlowerSpeciesInput = z.infer<typeof CreateFlowerSpeciesInputSchema>;
export type UpdateFlowerSpeciesInput = z.infer<typeof UpdateFlowerSpeciesInputSchema>;
