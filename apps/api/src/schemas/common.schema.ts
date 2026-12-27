import { z } from 'zod';

export const objectIdHexSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier format');

export const shareTokenParamSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{32,128}$/, 'Invalid share token format');

export const idParamSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const shareTokenParamsSchema = z
  .object({
    shareToken: shareTokenParamSchema,
  })
  .strict();

export const paginationQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();
