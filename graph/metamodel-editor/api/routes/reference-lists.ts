import type { FastifyInstance } from 'fastify';
import type { ReferenceItemInput, ReferenceItemPatch } from '../../shared/types.ts';
import type { ReferenceService } from '../domain/reference-service.ts';
import { parseIfMatch, setEtag } from './helpers.ts';

const SCHEMA_BASE = 'https://daphne.local/schemas/reference.schema.json';

export function registerReferenceRoutes(
  app: FastifyInstance,
  service: ReferenceService
): void {
  app.get<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists',
    async (request) => {
      return { referenceLists: await service.listReferenceLists(request.params.metamodelId) };
    }
  );

  app.get<{ Params: { metamodelId: string; listId: string } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId',
    async (request, reply) => {
      const doc = await service.getReferenceList(request.params.metamodelId, request.params.listId);
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.get<{ Params: { metamodelId: string; listId: string } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId/items',
    async (request, reply) => {
      const doc = await service.getReferenceList(request.params.metamodelId, request.params.listId);
      setEtag(reply, doc.revision);
      return { listId: doc.id, revision: doc.revision, items: doc.items };
    }
  );

  app.get<{ Params: { metamodelId: string; listId: string; itemId: string } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId/items/:itemId',
    async (request) => {
      return service.getReferenceItem(
        request.params.metamodelId,
        request.params.listId,
        request.params.itemId
      );
    }
  );

  app.post<{ Params: { metamodelId: string; listId: string }; Body: ReferenceItemInput }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId/items',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/ReferenceItemInput` },
      },
    },
    async (request, reply) => {
      const doc = await service.createReferenceItem(
        request.params.metamodelId,
        request.params.listId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      reply.code(201);
      reply.header(
        'Location',
        `/api/v1/metamodels/${request.params.metamodelId}/reference-lists/${request.params.listId}/items/${request.body.id}`
      );
      return doc;
    }
  );

  app.patch<{ Params: { metamodelId: string; listId: string; itemId: string }; Body: ReferenceItemPatch }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId/items/:itemId',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/ReferenceItemPatch` },
      },
    },
    async (request, reply) => {
      const doc = await service.updateReferenceItem(
        request.params.metamodelId,
        request.params.listId,
        request.params.itemId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.delete<{ Params: { metamodelId: string; listId: string; itemId: string } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId/items/:itemId',
    async (request, reply) => {
      const doc = await service.deleteReferenceItem(
        request.params.metamodelId,
        request.params.listId,
        request.params.itemId,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      reply.code(204);
      return reply.send();
    }
  );
}
