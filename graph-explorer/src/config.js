import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const repoRoot = path.resolve(appRoot, '..');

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

const mongoUrl = process.env.MONGODB_CONNECTION_STRING
  || process.env.MONGO_URL
  || '';

const requestedSource = String(process.env.FICHE_SOURCE || 'auto').toLowerCase();
const source = ['auto', 'mongo', 'fixtures'].includes(requestedSource)
  ? requestedSource
  : 'auto';

export const config = {
  appRoot,
  repoRoot,
  port: Number.parseInt(process.env.PORT || '3010', 10),
  mongoUrl,
  mongoDatabase: process.env.MONGODB_DB
    || process.env.MONGODB_DATABASE
    || databaseNameFromUrl(mongoUrl),
  mongoCollection: process.env.MONGODB_COLLECTION || 'prosopography',
  mongoTimeoutMs: Number.parseInt(process.env.MONGO_TIMEOUT_MS || '2500', 10),
  source,
  fixturesDir: process.env.FIXTURES_DIR
    ? path.resolve(appRoot, process.env.FIXTURES_DIR)
    : path.join(appRoot, 'fixtures'),
  publicDir: path.join(appRoot, 'public'),
  cytoscapeFile: path.join(appRoot, 'node_modules', 'cytoscape', 'dist', 'cytoscape.min.js'),
};
