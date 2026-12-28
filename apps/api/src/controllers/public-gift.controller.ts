import type { FastifyReply, FastifyRequest } from 'fastify';
import { UnlockGiftInputSchema } from '../schemas/auth.schema.js';
import { shareTokenParamsSchema } from '../schemas/common.schema.js';
import type { GiftService } from '../services/gift.service.js';
import type { SpotifyService } from '../services/spotify.service.js';

export class PublicGiftController {
  constructor(
    private readonly giftService: GiftService,
    private readonly spotifyService?: SpotifyService,
  ) {}

  get = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = shareTokenParamsSchema.parse(request.params);
    const payload = await this.giftService.getPublicGift(params.shareToken);
    if (!payload.locked && payload.music !== null && this.spotifyService !== undefined) {
      payload.music = await this.spotifyService.enrichMusicPreview(payload.music);
    }
    await reply.code(200).send(payload);
  };

  unlock = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = shareTokenParamsSchema.parse(request.params);
    const body = UnlockGiftInputSchema.parse(request.body);
    const payload = await this.giftService.unlockPublicGift(
      params.shareToken,
      body.passcode,
      request.ip,
    );
    if (payload.music !== null && this.spotifyService !== undefined) {
      payload.music = await this.spotifyService.enrichMusicPreview(payload.music);
    }
    await reply.code(200).send(payload);
  };
}
