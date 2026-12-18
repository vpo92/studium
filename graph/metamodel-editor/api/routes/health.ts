import type { FastifyInstance } from 'fastify';
import type { MetamodelService } from '../domain/metamodel-service.ts';

export function registerHealthRoutes(app: FastifyInstance, service: MetamodelService): void {
  app.get('/health', async (_request, reply) => {
    const healthy = await service.health();
    if (!healthy) {
      reply.code(503);
      return { status: 'unavailable' };
    }
    return { status: 'ok' };
  });
}
