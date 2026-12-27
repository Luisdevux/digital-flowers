import type { FastifyReply, FastifyRequest } from 'fastify';
import type { MongoDatabase } from '../database/mongo.js';

export class HealthController {
  constructor(private readonly db: MongoDatabase) {}

  live = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await reply.code(200).send({ status: 'ok' });
  };

  ready = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const isDbReady = await this.db.ping();
    if (!isDbReady) {
      await reply.code(503).send({ status: 'unavailable', database: 'down' });
      return;
    }
    await reply.code(200).send({ status: 'ok', database: 'up' });
  };
}
