import { z } from 'zod';
import { safeShortTextSchema, spotifyTrackIdSchema } from '@digital-flowers/domain';

export const spotifySearchQuerySchema = z
  .object({
    q: safeShortTextSchema(120),
    limit: z.coerce.number().int().min(1).max(15).default(8),
  })
  .strict();

export const spotifyTrackParamsSchema = z
  .object({
    trackId: spotifyTrackIdSchema,
  })
  .strict();

export type SpotifySearchQuery = z.infer<typeof spotifySearchQuerySchema>;
export type SpotifyTrackParams = z.infer<typeof spotifyTrackParamsSchema>;
