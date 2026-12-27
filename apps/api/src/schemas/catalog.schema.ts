import { z } from 'zod';
import {
  CatalogAssetKindSchema,
  CreateCatalogAssetInputSchema,
  CreateFlowerSpeciesInputSchema,
  slugSchema,
  UpdateFlowerSpeciesInputSchema,
} from '@digital-flowers/domain';

export const flowerSlugParamSchema = z
  .object({
    slug: slugSchema,
  })
  .strict();

export const listCatalogQuerySchema = z
  .object({
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const listAssetsQuerySchema = z
  .object({
    kind: CatalogAssetKindSchema.optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export {
  CreateCatalogAssetInputSchema,
  CreateFlowerSpeciesInputSchema,
  UpdateFlowerSpeciesInputSchema,
};
