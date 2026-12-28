import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { AuthController } from '../controllers/auth.controller.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  env: AppEnv,
  controller: AuthController,
  requireAuth: preHandlerAsyncHookHandler,
  requireCsrf: preHandlerAsyncHookHandler,
): void {
  const authRateLimit = {
    rateLimit: {
      max: env.RATE_LIMIT_MAX_AUTH,
      timeWindow: env.RATE_LIMIT_WINDOW_MS,
    },
  };

  app.get('/api/v1/auth/providers', controller.providers);
  app.post('/api/v1/auth/register', { config: authRateLimit }, controller.register);
  app.post('/api/v1/auth/login', { config: authRateLimit }, controller.login);
  app.post('/api/v1/auth/google', { config: authRateLimit }, controller.googleLogin);
  app.get('/api/v1/auth/google', { config: authRateLimit }, controller.googleRedirect);
  app.get('/api/v1/auth/google/callback', { config: authRateLimit }, controller.googleCallback);
  app.post(
    '/api/v1/auth/logout',
    { preHandler: [requireAuth, requireCsrf] },
    controller.logout,
  );
  app.get('/api/v1/auth/me', { preHandler: [requireAuth] }, controller.me);
}
