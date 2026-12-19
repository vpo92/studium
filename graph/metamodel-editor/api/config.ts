import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  backupDir: string;
  seedFile: string;
  backupKeep: number;
  logLevel: string;
  webDistDir: string;
  serveStatic: boolean;
  basePath: string;
  referencesDir: string;
  studiumApiUrl: string;
  studiumApiTimeoutMs: number;
}

function normalizeBasePath(value: string | undefined): string {
  if (!value) return '';
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolveFromRoot(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  return path.isAbsolute(value) ? value : path.resolve(appRoot, value);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT ?? 3009),
    host: env.HOST ?? '127.0.0.1',
    dataDir: resolveFromRoot(env.METAMODEL_DATA_DIR, path.join(appRoot, 'data', 'metamodels')),
    backupDir: resolveFromRoot(env.METAMODEL_BACKUP_DIR, path.join(appRoot, 'data', 'backups')),
    seedFile: resolveFromRoot(env.METAMODEL_SEED_FILE, path.join(appRoot, 'data', 'seed', 'daphne.json')),
    backupKeep: Number(env.METAMODEL_BACKUP_KEEP ?? 20),
    logLevel: env.LOG_LEVEL ?? 'info',
    webDistDir: resolveFromRoot(env.WEB_DIST_DIR, path.join(appRoot, 'web', 'dist')),
    serveStatic: env.SERVE_STATIC !== 'false',
    basePath: normalizeBasePath(env.BASE_PATH),
    referencesDir: resolveFromRoot(
      env.METAMODEL_REFERENCES_DIR,
      path.join(appRoot, 'data', 'references')
    ),
    studiumApiUrl: (env.STUDIUM_API_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    studiumApiTimeoutMs: Number(env.STUDIUM_API_TIMEOUT_MS ?? 8000),
  };
}
