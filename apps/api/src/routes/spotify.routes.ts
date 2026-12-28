import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { SpotifyController } from '../controllers/spotify.controller.js';

export function registerSpotifyRoutes(
  app: FastifyInstance,
  env: AppEnv,
  controller: SpotifyController,
  requireAuth: preHandlerAsyncHookHandler,
): void {
  const searchRateLimit = {
    rateLimit: {
      max: 30,
      timeWindow: env.RATE_LIMIT_WINDOW_MS,
    },
  };

  app.get('/api/v1/spotify/status', { preHandler: [requireAuth] }, controller.status);
  app.get(
    '/api/v1/spotify/search',
    { preHandler: [requireAuth], config: searchRateLimit },
    controller.search,
  );
  app.get(
    '/api/v1/spotify/track/:trackId',
    { preHandler: [requireAuth], config: searchRateLimit },
    controller.getTrack,
  );
}
