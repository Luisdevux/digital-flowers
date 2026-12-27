import type { FastifyReply, FastifyRequest } from 'fastify';
import { UnlockGiftInputSchema } from '../schemas/auth.schema.js';
import { shareTokenParamsSchema } from '../schemas/common.schema.js';
import type { GiftService } from '../services/gift.service.js';

export class PublicGiftController {
  constructor(private readonly giftService: GiftService) {}

  get = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = shareTokenParamsSchema.parse(request.params);
    const payload = await this.giftService.getPublicGift(params.shareToken);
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
    await reply.code(200).send(payload);
  };
}
