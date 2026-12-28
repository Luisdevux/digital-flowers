import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import { spotifySearchQuerySchema, spotifyTrackParamsSchema } from '../schemas/spotify.schema.js';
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

  getTrack = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = spotifyTrackParamsSchema.parse(request.params);
    const track = await this.spotifyService.getTrackById(params.trackId);
    await reply.code(200).send({
      track,
    });
  };
}
