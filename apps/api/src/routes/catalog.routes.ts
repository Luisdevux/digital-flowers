import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { CatalogController } from '../controllers/catalog.controller.js';

export function registerCatalogRoutes(
  app: FastifyInstance,
  controller: CatalogController,
  requireAuth: preHandlerAsyncHookHandler,
  requireCsrf: preHandlerAsyncHookHandler,
): void {
  app.get('/api/v1/catalog/flowers', controller.listFlowers);
  app.post(
    '/api/v1/catalog/flowers',
    { preHandler: [requireAuth, requireCsrf] },
    controller.createFlower,
  );
  app.put(
    '/api/v1/catalog/flowers/:slug',
    { preHandler: [requireAuth, requireCsrf] },
    controller.updateFlower,
  );

  app.get('/api/v1/catalog/assets', controller.listAssets);
  app.post(
    '/api/v1/catalog/assets',
    { preHandler: [requireAuth, requireCsrf] },
    controller.createAsset,
  );
}
