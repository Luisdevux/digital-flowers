import type { FastifyInstance } from 'fastify';
import type { HealthController } from '../controllers/health.controller.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  controller: HealthController,
): void {
  app.get('/healthz', controller.live);
  app.get('/readyz', controller.ready);
}
