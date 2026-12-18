import type { FastifyInstance } from 'fastify';
import type { RelationTypeInput, RelationTypePatch } from '../../shared/types.ts';
import type { MetamodelService } from '../domain/metamodel-service.ts';
import { NotFoundError } from '../domain/errors.ts';
import { parseIfMatch, setEtag } from './helpers.ts';

const SCHEMA_BASE = 'https://daphne.local/schemas/metamodel.schema.json';

export function registerRelationTypeRoutes(app: FastifyInstance, service: MetamodelService): void {
  app.get<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId/relation-types',
    async (request, reply) => {
      const doc = await service.getDocument(request.params.metamodelId);
      setEtag(reply, doc.revision);
      return { relationTypes: doc.relationTypes };
    }
  );

  app.get<{ Params: { metamodelId: string; id: string } }>(
    '/api/v1/metamodels/:metamodelId/relation-types/:id',
    async (request) => {
      const doc = await service.getDocument(request.params.metamodelId);
      const relation = doc.relationTypes.find((item) => item.id === request.params.id);
      if (!relation) throw new NotFoundError(`Type de relation introuvable : ${request.params.id}`);
      return relation;
    }
  );

  app.post<{ Params: { metamodelId: string }; Body: RelationTypeInput }>(
    '/api/v1/metamodels/:metamodelId/relation-types',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/RelationTypeInput` },
      },
    },
    async (request, reply) => {
      const doc = await service.createRelationType(
        request.params.metamodelId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      reply.code(201);
      reply.header(
        'Location',
        `/api/v1/metamodels/${request.params.metamodelId}/relation-types/${request.body.id}`
      );
      return doc;
    }
  );

  app.patch<{ Params: { metamodelId: string; id: string }; Body: RelationTypePatch }>(
    '/api/v1/metamodels/:metamodelId/relation-types/:id',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/RelationTypePatch` },
      },
    },
    async (request, reply) => {
      const doc = await service.updateRelationType(
        request.params.metamodelId,
        request.params.id,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      return doc;
    }
  );

  app.delete<{ Params: { metamodelId: string; id: string } }>(
    '/api/v1/metamodels/:metamodelId/relation-types/:id',
    async (request, reply) => {
      const doc = await service.deleteRelationType(
        request.params.metamodelId,
        request.params.id,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      reply.code(204);
      return reply.send();
    }
  );
}
