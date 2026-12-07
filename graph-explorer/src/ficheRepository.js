import fs from 'node:fs/promises';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { config } from './config.js';

export class RepositoryError extends Error {
  constructor(message, status = 500, code = 'repository_error') {
    super(message);
    this.name = 'RepositoryError';
    this.status = status;
    this.code = code;
  }
}

let mongoClient = null;
let mongoConnecting = null;

function cleanReference(reference) {
  const value = String(reference ?? '').trim();
  if (!value) {
    throw new RepositoryError('La référence est obligatoire.', 400, 'missing_reference');
  }
  if (value.length > 64 || !/^[A-Za-z0-9._-]+$/.test(value) || value.includes('..')) {
    throw new RepositoryError('Référence invalide.', 400, 'invalid_reference');
  }
  return value;
}

async function getMongoClient() {
  if (mongoClient) {
    return mongoClient;
  }
  if (!mongoConnecting) {
    mongoConnecting = MongoClient.connect(config.mongoUrl, {
      serverSelectionTimeoutMS: config.mongoTimeoutMs,
    })
      .then(client => {
        mongoClient = client;
        return client;
      })
      .catch(error => {
        mongoConnecting = null;
        throw error;
      });
  }
  return mongoConnecting;
}

function referenceCandidates(reference) {
  const values = [reference];
  if (/^\d+$/.test(reference)) {
    const numeric = Number(reference);
    if (Number.isSafeInteger(numeric)) {
      values.push(numeric);
    }
  }
  return values;
}

async function loadFromMongo(reference) {
  const client = await getMongoClient();
  const db = client.db(config.mongoDatabase);
  const collection = db.collection(config.mongoCollection);
  const query = { reference: { $in: referenceCandidates(reference) } };

  const documents = await collection
    .find(query)
    .sort({ _id: 1 })
    .limit(2)
    .toArray();

  if (!documents.length) {
    return null;
  }

  const count = await collection.countDocuments(query);
  const warnings = [];
  if (count > 1) {
    warnings.push({
      code: 'duplicate_reference',
      message: `${count} fiches MongoDB partagent la référence ${reference} ; la première est affichée.`,
      count,
    });
  }

  return { fiche: documents[0], warnings };
}

async function loadFixture(reference) {
  const file = path.resolve(config.fixturesDir, `${reference}.json`);
  const root = path.resolve(config.fixturesDir);
  if (!file.startsWith(`${root}${path.sep}`)) {
    throw new RepositoryError('Référence invalide.', 400, 'invalid_reference');
  }

  try {
    const content = await fs.readFile(file, 'utf8');
    const fiche = JSON.parse(content);
    if (!fiche || typeof fiche !== 'object' || Array.isArray(fiche)) {
      throw new RepositoryError(`Le fichier fixture ${reference}.json n'est pas un objet JSON.`);
    }
    return fiche;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    if (error instanceof RepositoryError) {
      throw error;
    }
    throw new RepositoryError(
      `Impossible de lire la fixture ${reference}.json : ${error.message}`,
      500,
      'fixture_error'
    );
  }
}

/**
 * Charge une fiche par référence.
 *
 * options.source : 'auto' | 'mongo' | 'fixtures' (prioritaire sur la config).
 * En mode auto, MongoDB est tenté s'il est configuré, puis les fixtures
 * locales prennent le relais. Cela permet de faire tourner la page sans base.
 */
export async function loadFiche(reference, options = {}) {
  const normalized = cleanReference(reference);
  const source = options.source || config.source;
  const warnings = [];

  if (source === 'mongo' || source === 'auto') {
    if (!config.mongoUrl) {
      if (source === 'mongo') {
        throw new RepositoryError(
          'MONGODB_CONNECTION_STRING (ou MONGO_URL) n\'est pas configuré.',
          503,
          'mongo_not_configured'
        );
      }
    } else {
      try {
        const result = await loadFromMongo(normalized);
        if (result) {
          return {
            fiche: result.fiche,
            source: 'mongodb',
            sourceLabel: `MongoDB · ${config.mongoDatabase}.${config.mongoCollection}`,
            warnings: [...warnings, ...result.warnings],
          };
        }
        warnings.push({
          code: 'not_in_mongo',
          message: `Aucune fiche ${normalized} dans MongoDB.`,
        });
        if (source === 'mongo') {
          throw new RepositoryError(
            `Aucune fiche trouvée pour la référence ${normalized} dans MongoDB.`,
            404,
            'not_found'
          );
        }
      } catch (error) {
        if (source === 'mongo') {
          if (error instanceof RepositoryError) {
            throw error;
          }
          throw new RepositoryError(
            `MongoDB est indisponible : ${error.message}`,
            503,
            'mongo_unavailable'
          );
        }
        warnings.push({
          code: 'mongo_unavailable',
          message: `MongoDB indisponible : ${error.message}`,
        });
      }
    }
  }

  if (source === 'fixtures' || source === 'auto') {
    const fiche = await loadFixture(normalized);
    if (fiche) {
      const file = path.join(config.fixturesDir, `${normalized}.json`);
      const relative = path.relative(config.repoRoot, file);
      return {
        fiche,
        source: 'fixture',
        sourceLabel: `Fixture · ${relative || file}`,
        warnings,
      };
    }
    if (source === 'fixtures') {
      throw new RepositoryError(
        `Aucune fixture trouvée pour la référence ${normalized}.`,
        404,
        'not_found'
      );
    }
  }

  throw new RepositoryError(
    `Aucune fiche trouvée pour la référence ${normalized}.`,
    404,
    'not_found'
  );
}

export async function listFixtures() {
  try {
    const files = await fs.readdir(config.fixturesDir);
    return files
      .filter(file => file.endsWith('.json'))
      .map(file => file.replace(/\.json$/, ''))
      .sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
  } catch {
    return [];
  }
}

export async function closeMongo() {
  const client = mongoClient;
  mongoClient = null;
  mongoConnecting = null;
  if (client) {
    await client.close();
  }
}
