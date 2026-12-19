import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.ts';
import { loadConfig } from './config.ts';
import { AppError } from './domain/errors.ts';
import { MetamodelService } from './domain/metamodel-service.ts';
import { MigrationService } from './domain/migration/migration-service.ts';
import { ReferenceService } from './domain/reference-service.ts';
import {
  JsonDirectoryRepository,
  type RepositoryConfig,
} from './storage/json-directory-repository.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerMetamodelRoutes } from './routes/metamodels.ts';
import { registerMigrationRoutes } from './routes/migration.ts';
import { registerNodeTypeRoutes } from './routes/node-types.ts';
import { registerReferenceRoutes } from './routes/reference-lists.ts';
import { registerRelationTypeRoutes } from './routes/relation-types.ts';

export interface CreateAppOptions {
  config?: Partial<AppConfig>;
  repositoryConfig?: Partial<RepositoryConfig>;
  repository?: JsonDirectoryRepository;
  service?: MetamodelService;
  referenceService?: ReferenceService;
  migrationService?: MigrationService;
  logger?: boolean | { level: string };
}

const schemaPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'shared',
  'metamodel.schema.json'
);
const referenceSchemaPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'shared',
  'reference.schema.json'
);

function makeRewriteUrl(basePath: string): ((req: IncomingMessage) => string) | undefined {
  if (!basePath) return undefined;
  return (req: IncomingMessage): string => {
    const raw = req.url ?? '/';
    const [pathname, query] = raw.split('?');
    if (pathname.startsWith(`${basePath}/`)) {
      const rest = pathname.slice(basePath.length) || '/';
      return `${rest}${query !== undefined ? `?${query}` : ''}`;
    }
    return raw;
  };
}

function problemBody(
  status: number,
  code: string,
  title: string,
  detail: string,
  type: string,
  errors?: unknown[]
): Record<string, unknown> {
  return {
    type,
    title,
    status,
    detail,
    code,
    ...(errors ? { errors } : {}),
  };
}

export async function createApp(options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const baseConfig = loadConfig();
  const config: AppConfig = { ...baseConfig, ...options.config };
  if (
    options.config?.dataDir &&
    options.config.referencesDir === undefined &&
    options.repositoryConfig?.referencesDir === undefined
  ) {
    config.referencesDir = path.join(path.dirname(options.config.dataDir), 'references');
  }
  const logger =
    options.logger === undefined ? { level: config.logLevel } : options.logger;

  const rewriteUrl = makeRewriteUrl(config.basePath);
  const app = Fastify({
    logger,
    bodyLimit: 1024 * 1024,
    ...(rewriteUrl ? { rewriteUrl } : {}),
  });

  const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
  app.addSchema(schema);
  const referenceSchema = JSON.parse(readFileSync(referenceSchemaPath, 'utf8')) as Record<
    string,
    unknown
  >;
  app.addSchema(referenceSchema);

  const repository =
    options.repository ??
    new JsonDirectoryRepository({
      dataDir: config.dataDir,
      backupDir: config.backupDir,
      referencesDir: config.referencesDir,
      seedFile: config.seedFile,
      backupKeep: config.backupKeep,
      ...options.repositoryConfig,
    });
  const service = options.service ?? new MetamodelService(repository);
  await service.initialize();
  const referenceService =
    options.referenceService ?? new ReferenceService(repository, service);
  const migrationService =
    options.migrationService ??
    new MigrationService(service, referenceService, {
      studiumApiUrl: config.studiumApiUrl,
      studiumApiTimeoutMs: config.studiumApiTimeoutMs,
    });

  // Reverse proxy : le préfixe est retiré par rewriteUrl ; on redirige
  // l'URL nue « /proxy/3009 » vers « /proxy/3009/ » pour les assets relatifs.
  if (config.basePath) {
    app.addHook('onRequest', async (request, reply) => {
      const [pathname, query] = request.url.split('?');
      if (pathname === config.basePath) {
        return reply
          .code(308)
          .header('Location', `${config.basePath}/${query !== undefined ? `?${query}` : ''}`)
          .send();
      }
    });
  }

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      reply
        .code(error.statusCode)
        .type('application/problem+json')
        .send(
          problemBody(
            error.statusCode,
            error.code,
            error.title,
            error.message,
            error.type,
            error.errors
          )
        );
      return;
    }
    if (error.validation) {
      const issues = error.validation.map((item) => ({
        path: item.instancePath ? item.instancePath.slice(1).replace(/\//g, '.') : '',
        code: item.keyword.toUpperCase(),
        message: item.message ?? 'Valeur invalide',
      }));
      reply
        .code(422)
        .type('application/problem+json')
        .send(
          problemBody(
            422,
            'VALIDATION',
            'Requête invalide',
            `${issues.length} erreur(s) de validation`,
            'https://daphne.local/problems/validation',
            issues
          )
        );
      return;
    }
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error({ err: error }, 'Erreur non gérée');
    const isBadJson = error.code === 'FST_ERR_CTP_INVALID_JSON_BODY';
    const title =
      status === 400
        ? 'Requête malformée'
        : status === 413
          ? 'Requête trop volumineuse'
          : status >= 500
            ? 'Erreur interne'
            : 'Requête invalide';
    reply
      .code(status)
      .type('application/problem+json')
      .send(
        problemBody(
          status,
          isBadJson ? 'INVALID_JSON' : error.code ?? 'INTERNAL_ERROR',
          title,
          status >= 500 ? 'Une erreur interne est survenue.' : error.message,
          `https://daphne.local/problems/${(error.code ?? 'error').toLowerCase()}`
        )
      );
  });

  app.setNotFoundHandler((request, reply) => {
    if (!request.url.startsWith('/api/') && config.serveStatic && existsSync(config.webDistDir)) {
      return reply.sendFile('index.html');
    }
    return reply
      .code(404)
      .type('application/problem+json')
      .send(
        problemBody(
          404,
          'NOT_FOUND',
          'Ressource introuvable',
          `Route introuvable : ${request.method} ${request.url}`,
          'https://daphne.local/problems/not-found'
        )
      );
  });

  registerHealthRoutes(app, service);
  registerMetamodelRoutes(app, service);
  registerNodeTypeRoutes(app, service);
  registerRelationTypeRoutes(app, service);
  registerReferenceRoutes(app, referenceService);
  registerMigrationRoutes(app, migrationService);

  if (config.serveStatic && existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
    });
  }

  return app;
}
