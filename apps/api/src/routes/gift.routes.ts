import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { GiftController } from '../controllers/gift.controller.js';

export function registerGiftRoutes(
  app: FastifyInstance,
  controller: GiftController,
  requireAuth: preHandlerAsyncHookHandler,
  requireCsrf: preHandlerAsyncHookHandler,
): void {
  app.get('/api/v1/gifts', { preHandler: [requireAuth] }, controller.list);
  app.get('/api/v1/gifts/:id', { preHandler: [requireAuth] }, controller.getById);
  app.post(
    '/api/v1/gifts',
    { preHandler: [requireAuth, requireCsrf] },
    controller.create,
  );
  app.put(
    '/api/v1/gifts/:id',
    { preHandler: [requireAuth, requireCsrf] },
    controller.update,
  );
  app.delete(
    '/api/v1/gifts/:id',
    { preHandler: [requireAuth, requireCsrf] },
    controller.remove,
  );
  app.post(
    '/api/v1/gifts/:id/publish',
    { preHandler: [requireAuth, requireCsrf] },
    controller.publish,
  );
}
