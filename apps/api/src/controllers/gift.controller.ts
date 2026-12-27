import type { FastifyReply, FastifyRequest } from 'fastify';
import { idParamSchema, paginationQuerySchema } from '../schemas/common.schema.js';
import { CreateGiftInputSchema, UpdateGiftInputSchema } from '../schemas/gift.schema.js';
import { UnauthorizedError } from '../services/errors.js';
import type { GiftService } from '../services/gift.service.js';

function getOwnerId(request: FastifyRequest): string {
  if (request.auth === undefined) {
    throw new UnauthorizedError('Authentication required');
  }
  return request.auth.user.id;
}

export class GiftController {
  constructor(private readonly giftService: GiftService) {}

  list = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const query = paginationQuerySchema.parse(request.query);
    const options: { limit?: number; offset?: number } = {};
    if (query.limit !== undefined) options.limit = query.limit;
    if (query.offset !== undefined) options.offset = query.offset;
    const items = await this.giftService.listByOwner(ownerId, options);
    await reply.code(200).send({ items });
  };

  getById = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const params = idParamSchema.parse(request.params);
    const gift = await this.giftService.getByIdForOwner(ownerId, params.id);
    await reply.code(200).send(gift);
  };

  create = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const input = CreateGiftInputSchema.parse(request.body);
    const gift = await this.giftService.create(ownerId, input);
    await reply.code(201).send(gift);
  };

  update = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const params = idParamSchema.parse(request.params);
    const input = UpdateGiftInputSchema.parse(request.body);
    const gift = await this.giftService.update(ownerId, params.id, input);
    await reply.code(200).send(gift);
  };

  remove = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const params = idParamSchema.parse(request.params);
    await this.giftService.delete(ownerId, params.id);
    await reply.code(204).send();
  };

  publish = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const ownerId = getOwnerId(request);
    const params = idParamSchema.parse(request.params);
    const gift = await this.giftService.publish(ownerId, params.id);
    await reply.code(200).send(gift);
  };
}
