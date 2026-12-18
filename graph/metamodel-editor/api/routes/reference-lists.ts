import type { FastifyInstance } from 'fastify';
import type {
  ReferenceItem,
  ReferenceItemInput,
  ReferenceItemPatch,
  ReferenceListDocument,
} from '../../shared/types.ts';
import type { ReferenceService } from '../domain/reference-service.ts';
import { parseIfMatch, setEtag } from './helpers.ts';

const SCHEMA_BASE = 'https://daphne.local/schemas/reference.schema.json';
/** Limite dédiée au remplacement en lot d'un référentiel (le bodyLimit global reste 1 Mo). */
export const REFERENCE_REPLACE_BODY_LIMIT = 16 * 1024 * 1024;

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

  app.put<{ Params: { metamodelId: string; listId: string }; Body: { items: ReferenceItem[] } }>(
    '/api/v1/metamodels/:metamodelId/reference-lists/:listId',
    {
      bodyLimit: REFERENCE_REPLACE_BODY_LIMIT,
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/ReferenceListReplace` },
      },
    },
    async (request, reply) => {
      const doc = await service.replaceReferenceItems(
        request.params.metamodelId,
        request.params.listId,
        request.body.items,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      return doc;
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
