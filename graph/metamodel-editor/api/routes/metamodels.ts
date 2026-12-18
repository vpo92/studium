import type { FastifyInstance } from 'fastify';
import type { MetamodelCreate, MetamodelPatch } from '../../shared/types.ts';
import type { MetamodelService } from '../domain/metamodel-service.ts';
import { locationForMetamodel, parseIfMatch, setEtag } from './helpers.ts';

const SCHEMA_BASE = 'https://daphne.local/schemas/metamodel.schema.json';

export function registerMetamodelRoutes(app: FastifyInstance, service: MetamodelService): void {
  app.get('/api/v1/metamodels', async () => {
    return { metamodels: await service.listMetamodels() };
  });

  app.post<{ Body: MetamodelCreate }>(
    '/api/v1/metamodels',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/MetamodelCreate` },
      },
    },
    async (request, reply) => {
      const doc = await service.createMetamodel(request.body);
      setEtag(reply, doc.revision);
      reply.header('Location', locationForMetamodel(doc.id));
      reply.code(201);
      return doc;
    }
  );

  app.post(
    '/api/v1/metamodels/validate',
    {
      schema: {
        body: { $ref: SCHEMA_BASE },
      },
    },
    async (request) => {
      return service.validateDocument(request.body);
    }
  );

  app.post(
    '/api/v1/metamodels/import',
    {
      schema: {
        body: { $ref: SCHEMA_BASE },
      },
    },
    async (request, reply) => {
      const doc = await service.importMetamodel(request.body);
      setEtag(reply, doc.revision);
      reply.header('Location', locationForMetamodel(doc.id));
      reply.code(201);
      return doc;
    }
  );

  app.get<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId',
    async (request, reply) => {
      const doc = await service.getDocument(request.params.metamodelId);
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.put<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId',
    {
      schema: {
        body: { $ref: SCHEMA_BASE },
      },
    },
    async (request, reply) => {
      const doc = await service.putMetamodel(
        request.params.metamodelId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.patch<{ Params: { metamodelId: string }; Body: MetamodelPatch }>(
    '/api/v1/metamodels/:metamodelId',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/MetamodelPatch` },
      },
    },
    async (request, reply) => {
      const doc = await service.patchMetamodel(
        request.params.metamodelId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.delete<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId',
    async (request, reply) => {
      await service.deleteMetamodel(
        request.params.metamodelId,
        parseIfMatch(request.headers['if-match'])
      );
      reply.code(204);
      return reply.send();
    }
  );

  app.get<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId/export',
    async (request, reply) => {
      const doc = await service.getDocument(request.params.metamodelId);
      reply.header('Content-Disposition', `attachment; filename="${doc.id}.json"`);
      reply.type('application/json; charset=utf-8');
      return `${JSON.stringify(doc, null, 2)}\n`;
    }
  );
}
