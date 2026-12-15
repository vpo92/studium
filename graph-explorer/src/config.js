import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const repoRoot = path.resolve(appRoot, '..');

/**
 * Origine des variables utiles au diagnostic (sans jamais journaliser les
 * valeurs sensibles). Permet de voir si une variable vient du shell ou d'un
 * fichier .env, et si une variable a été ignorée parce qu'une autre existait.
 */
const TRACKED_ENV_KEYS = [
  'PORT',
  'FICHE_SOURCE',
  'LOG_LEVEL',
  'MONGODB_CONNECTION_STRING',
  'MONGO_URL',
  'MONGODB_DB',
  'MONGODB_DATABASE',
  'MONGODB_COLLECTION',
  'MONGO_TIMEOUT_MS',
];
const envSources = new Map();
TRACKED_ENV_KEYS.forEach(key => {
  if (process.env[key] !== undefined) {
    envSources.set(key, 'shell');
  }
});
const loadedEnvFiles = [];

/**
 * Chargement minimal de fichiers .env, sans écraser les variables déjà
 * définies par le shell. Les fichiers sont lus dans cet ordre :
 *   1. graph-explorer/.env
 *   2. .env à la racine du dépôt
 *   3. api/.env (contient souvent la chaîne MongoDB locale)
 */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) {
    return false;
  }
  loadedEnvFiles.push(path.relative(repoRoot, file) || file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      if (!envSources.has(key)) {
        envSources.set(key, path.relative(repoRoot, file) || file);
      }
    }
  }
  return true;
}

[
  path.join(appRoot, '.env'),
  path.join(repoRoot, '.env'),
  path.join(repoRoot, 'api', '.env'),
].forEach(loadEnvFile);

function databaseNameFromUrl(url) {
  if (!url) {
    return 'studium';
  }
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    return name || 'studium';
  } catch {
    return 'studium';
  }
}

const mongoUrlVar = process.env.MONGODB_CONNECTION_STRING
  ? 'MONGODB_CONNECTION_STRING'
  : (process.env.MONGO_URL ? 'MONGO_URL' : null);
const mongoUrl = mongoUrlVar ? process.env[mongoUrlVar] : '';

const requestedSource = String(process.env.FICHE_SOURCE || 'auto').toLowerCase();
const source = ['auto', 'mongo', 'fixtures'].includes(requestedSource)
  ? requestedSource
  : 'auto';

const trackedUpper = new Set(TRACKED_ENV_KEYS);
const misnamedEnvVars = Object.keys(process.env).filter(key =>
  !trackedUpper.has(key) && trackedUpper.has(key.toUpperCase())
);

export const config = {
  appRoot,
  repoRoot,
  port: Number.parseInt(process.env.PORT || '3010', 10),
  mongoUrl,
  mongoUrlVar,
  mongoUrlSource: mongoUrlVar ? (envSources.get(mongoUrlVar) || 'shell') : null,
  mongoDatabase: process.env.MONGODB_DB
    || process.env.MONGODB_DATABASE
    || databaseNameFromUrl(mongoUrl),
  mongoCollection: process.env.MONGODB_COLLECTION || 'prosopography',
  mongoTimeoutMs: Number.parseInt(process.env.MONGO_TIMEOUT_MS || '2500', 10),
  source,
  requestedSource,
  logLevel: process.env.LOG_LEVEL || 'info',
  loadedEnvFiles,
  envSources: Object.fromEntries(envSources),
  misnamedEnvVars,
  fixturesDir: process.env.FIXTURES_DIR
    ? path.resolve(appRoot, process.env.FIXTURES_DIR)
    : path.join(appRoot, 'fixtures'),
  publicDir: path.join(appRoot, 'public'),
  cytoscapeFile: path.join(appRoot, 'node_modules', 'cytoscape', 'dist', 'cytoscape.min.js'),
};
