import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { PublicGiftController } from '../controllers/public-gift.controller.js';

export function registerPublicGiftRoutes(
  app: FastifyInstance,
  env: AppEnv,
  controller: PublicGiftController,
): void {
  const unlockRateLimit = {
    rateLimit: {
      max: env.RATE_LIMIT_MAX_UNLOCK,
      timeWindow: env.RATE_LIMIT_WINDOW_MS,
    },
  };

  app.get('/api/v1/public/gifts/:shareToken', controller.get);
  app.post(
    '/api/v1/public/gifts/:shareToken/unlock',
    { config: unlockRateLimit },
    controller.unlock,
  );
}
