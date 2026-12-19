import type { FastifyInstance } from 'fastify';
import { AppError } from '../domain/errors.ts';
import type { MigrationService } from '../domain/migration/migration-service.ts';

const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const METAMODEL_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

export function registerMigrationRoutes(app: FastifyInstance, service: MigrationService): void {
  app.get<{ Params: { reference: string }; Querystring: { metamodelId?: string } }>(
    '/api/v1/migration/fiches/:reference',
    async (request) => {
      const reference = request.params.reference;
      if (!REFERENCE_PATTERN.test(reference) || reference.includes('..')) {
        throw new AppError(
          400,
          'INVALID_REFERENCE',
          'Référence invalide',
          'La référence doit contenir 1 à 64 caractères alphanumériques, ., _ ou -, sans « .. ».'
        );
      }
      const metamodelId = request.query.metamodelId ?? 'daphne';
      if (!METAMODEL_PATTERN.test(metamodelId)) {
        throw new AppError(400, 'INVALID_REFERENCE', 'Paramètre invalide', 'Identifiant de méta-modèle invalide.');
      }
      return service.getMigration(reference, metamodelId);
    }
  );
}
