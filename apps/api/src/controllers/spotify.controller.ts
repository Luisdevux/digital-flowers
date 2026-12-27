import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import { spotifySearchQuerySchema } from '../schemas/spotify.schema.js';
import type { SpotifyService } from '../services/spotify.service.js';

export class SpotifyController {
  constructor(
    private readonly env: AppEnv,
    private readonly spotifyService: SpotifyService,
  ) {}

  status = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await reply.code(200).send({
      configured: this.spotifyService.isConfigured(),
      embedOrigin: this.env.SPOTIFY_EMBED_ORIGIN,
    });
  };

  search = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = spotifySearchQuerySchema.parse(request.query);
    const items = await this.spotifyService.searchTracks(query.q, query.limit);
    await reply.code(200).send({
      items,
      configured: true,
    });
  };
}
