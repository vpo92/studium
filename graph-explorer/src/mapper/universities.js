import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanText, normKey } from './normalize.js';
import { getTaxonomyRevision } from './taxonomyStore.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultResourcesDir = path.join(here, 'resources');
const resourcesDir = process.env.TAXONOMY_DATA_DIR
  ? path.resolve(process.env.TAXONOMY_DATA_DIR)
  : defaultResourcesDir;

const universityFile = path.join(resourcesDir, 'universities.json');
const fallbackFile = path.join(defaultResourcesDir, 'universities.json');

let cachedRevision = -1;
let cached = null;

function readData() {
  const candidates = universityFile === fallbackFile
    ? [universityFile]
    : [universityFile, fallbackFile];

  for (const file of candidates) {
    try {
      return { data: JSON.parse(fs.readFileSync(file, 'utf8')), file };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
  return { data: { universities: {} }, file: null };
}

function buildIndex(raw) {
  const index = new Map();
  Object.entries(raw?.universities || {}).forEach(([key, item]) => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const label = cleanText(item.label);
    if (!label) {
      return;
    }
    const city = cleanText(item.city) || label.replace(/^Université\s+(?:de\s+|d['’])?/i, '');
    const entry = {
      key,
      label,
      city,
      id: `moral_entity:${normKey(label)}`,
      placeId: `place:${normKey(city)}`,
    };
    const aliases = [
      key,
      label,
      city,
      ...(Array.isArray(item.aliases) ? item.aliases : []),
    ];
    aliases.forEach(alias => {
      const aliasKey = normKey(alias);
      if (aliasKey && !index.has(aliasKey)) {
        index.set(aliasKey, entry);
      }
    });
  });
  return index;
}

function load() {
  const revision = getTaxonomyRevision();
  if (cached && cachedRevision === revision) {
    return cached;
  }
  const { data, file } = readData();
  cached = {
    raw: data,
    index: buildIndex(data),
    file,
  };
  cachedRevision = revision;
  return cached;
}

/** Données T11 brutes, utiles pour l'inspection ou les tests. */
export function getUniversityData() {
  return load().raw;
}

/** Résout une ville, un libellé ou un alias vers une université T11. */
export function resolveUniversity(name) {
  const key = normKey(name);
  return key ? load().index.get(key) || null : null;
}

/** Chemin effectivement lu (le fichier de secours est utilisé si absent). */
export function universitySourceFile() {
  return load().file;
}
