import type { FastifyInstance } from 'fastify';
import type { NodeTypeInput, NodeTypePatch } from '../../shared/types.ts';
import type { MetamodelService } from '../domain/metamodel-service.ts';
import { NotFoundError } from '../domain/errors.ts';
import { parseIfMatch, setEtag } from './helpers.ts';

const SCHEMA_BASE = 'https://daphne.local/schemas/metamodel.schema.json';

export function registerNodeTypeRoutes(app: FastifyInstance, service: MetamodelService): void {
  app.get<{ Params: { metamodelId: string } }>(
    '/api/v1/metamodels/:metamodelId/node-types',
    async (request, reply) => {
      const doc = await service.getDocument(request.params.metamodelId);
      setEtag(reply, doc.revision);
      return { nodeTypes: doc.nodeTypes };
    }
  );

  app.get<{ Params: { metamodelId: string; id: string } }>(
    '/api/v1/metamodels/:metamodelId/node-types/:id',
    async (request) => {
      const doc = await service.getDocument(request.params.metamodelId);
      const node = doc.nodeTypes.find((item) => item.id === request.params.id);
      if (!node) throw new NotFoundError(`Type de nœud introuvable : ${request.params.id}`);
      return node;
    }
  );

  app.post<{ Params: { metamodelId: string }; Body: NodeTypeInput }>(
    '/api/v1/metamodels/:metamodelId/node-types',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/NodeTypeInput` },
      },
    },
    async (request, reply) => {
      const doc = await service.createNodeType(
        request.params.metamodelId,
        request.body,
        parseIfMatch(request.headers['if-match'])
      );
      setEtag(reply, doc.revision);
      reply.code(201);
      reply.header(
        'Location',
        `/api/v1/metamodels/${request.params.metamodelId}/node-types/${request.body.id}`
      );
      return doc;
    }
  );

  app.patch<{ Params: { metamodelId: string; id: string }; Body: NodeTypePatch }>(
    '/api/v1/metamodels/:metamodelId/node-types/:id',
    {
      schema: {
        body: { $ref: `${SCHEMA_BASE}#/definitions/NodeTypePatch` },
      },
    },
    async (request, reply) => {
      const doc = await service.updateNodeType(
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
    '/api/v1/metamodels/:metamodelId/node-types/:id',
    async (request, reply) => {
      const doc = await service.deleteNodeType(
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
