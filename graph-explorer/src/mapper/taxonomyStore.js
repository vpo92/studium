import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normKey } from './normalize.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const resourcesDir = process.env.TAXONOMY_DATA_DIR
  ? path.resolve(process.env.TAXONOMY_DATA_DIR)
  : path.join(here, 'resources');

export const taxonomyFile = path.join(resourcesDir, 'taxonomies.json');
export const geoFile = path.join(resourcesDir, 'geo-classification.json');

export const TAXONOMY_KEYS = ['roles', 'ranks'];
export const GEO_KEYS = ['zones', 'cities'];
const ALL_KEYS = new Set([...TAXONOMY_KEYS, ...GEO_KEYS]);
const MAX_TERMS = 5000;
const MAX_TERM_LENGTH = 160;
const MAX_ALIASES = 10000;

export class TaxonomyError extends Error {
  constructor(message, code = 'invalid_taxonomy', status = 400) {
    super(message);
    this.name = 'TaxonomyError';
    this.status = status;
    this.code = code;
  }
}

let cache = null;
let revision = 0;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new TaxonomyError(
      `Impossible de lire ${path.basename(file)} : ${error.message}`,
      'taxonomy_file_error',
      500
    );
  }
}

/** Écriture atomique : fichier temporaire puis renommage. */
function writeJsonAtomic(file, data) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      // Le fichier temporaire n'existe peut-être pas.
    }
    throw error;
  }
}

function cleanTerm(raw, context) {
  if (typeof raw !== 'string') {
    throw new TaxonomyError(
      `${context} : chaque entrée doit être une chaîne de caractères.`
    );
  }
  const term = raw.replace(/\s+/g, ' ').trim();
  if (!term) {
    throw new TaxonomyError(`${context} : une entrée vide n'est pas autorisée.`);
  }
  if (term.length > MAX_TERM_LENGTH) {
    throw new TaxonomyError(
      `${context} : « ${term.slice(0, 40)}… » dépasse ${MAX_TERM_LENGTH} caractères.`
    );
  }
  if (!normKey(term)) {
    throw new TaxonomyError(
      `${context} : « ${term} » ne contient aucun caractère exploitable.`
    );
  }
  return term;
}

export function sanitizeTerms(raw, context = 'Taxonomie') {
  if (!Array.isArray(raw)) {
    throw new TaxonomyError(`${context} : la liste des termes doit être un tableau.`);
  }
  if (raw.length > MAX_TERMS) {
    throw new TaxonomyError(`${context} : ${MAX_TERMS} termes maximum.`);
  }

  const terms = [];
  const seen = new Map();
  raw.forEach(item => {
    const term = cleanTerm(item, context);
    const key = normKey(term);
    if (seen.has(key)) {
      throw new TaxonomyError(
        `${context} : doublon entre « ${seen.get(key)} » et « ${term} » (même clé normalisée).`
      );
    }
    seen.set(key, term);
    terms.push(term);
  });
  return terms;
}

export function sanitizeAliases(raw, terms, context = 'Taxonomie') {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TaxonomyError(`${context} : les alias doivent être un objet alias → terme.`);
  }

  const entries = Object.entries(raw);
  if (entries.length > MAX_ALIASES) {
    throw new TaxonomyError(`${context} : ${MAX_ALIASES} alias maximum.`);
  }

  const termByKey = new Map(terms.map(term => [normKey(term), term]));
  const aliasByKey = new Map();
  const aliases = {};

  entries.forEach(([rawAlias, rawTarget]) => {
    const alias = cleanTerm(rawAlias, `${context} (alias)`);
    const target = cleanTerm(rawTarget, `${context} (cible d'alias)`);
    const aliasKey = normKey(alias);
    const targetKey = normKey(target);

    const canonical = termByKey.get(targetKey);
    if (!canonical) {
      throw new TaxonomyError(
        `${context} : l'alias « ${alias} » cible un terme inconnu « ${target} ».`
      );
    }
    if (aliasKey !== targetKey && termByKey.has(aliasKey)) {
      throw new TaxonomyError(
        `${context} : l'alias « ${alias} » entre en collision avec le terme « ${termByKey.get(aliasKey)} ».`
      );
    }
    if (aliasByKey.has(aliasKey)) {
      throw new TaxonomyError(
        `${context} : l'alias « ${aliasByKey.get(aliasKey)} » est défini deux fois (même clé normalisée).`
      );
    }

    aliasByKey.set(aliasKey, alias);
    aliases[alias] = canonical;
  });

  return aliases;
}

function normalizeTaxonomyEntry(entry, key, fallback) {
  const source = entry && typeof entry === 'object' ? entry : {};
  const context = source.label || fallback.label;
  const terms = sanitizeTerms(source.terms ?? [], context);
  const aliases = sanitizeAliases(source.aliases ?? {}, terms, context);
  return {
    label: typeof source.label === 'string' && source.label.trim()
      ? source.label.trim()
      : fallback.label,
    description: typeof source.description === 'string' ? source.description : fallback.description,
    terms,
    aliases,
  };
}

function normalizeTaxonomyData(raw) {
  return {
    description: typeof raw?.description === 'string' ? raw.description : '',
    updated_at: raw?.updated_at || null,
    roles: normalizeTaxonomyEntry(raw?.roles, 'roles', {
      label: 'Rôles (T3)',
      description: 'Rôles et fonctions reconnus dans identity.status et professionalCareer.',
    }),
    ranks: normalizeTaxonomyEntry(raw?.ranks, 'ranks', {
      label: 'Grades (T4)',
      description: 'Grades universitaires reconnus dans identity.status.',
    }),
  };
}

function normalizeGeoData(raw) {
  const zones = sanitizeTerms(raw?.zones ?? [], 'Zones géographiques');
  const cities = sanitizeTerms(raw?.cities ?? [], 'Villes et diocèses');
  assertNoGeoOverlap(zones, cities);
  return {
    description: typeof raw?.description === 'string' ? raw.description : '',
    sources: Array.isArray(raw?.sources) ? raw.sources.filter(item => typeof item === 'string') : [],
    updated_at: raw?.updated_at || null,
    zones,
    cities,
  };
}

function assertNoGeoOverlap(zones, cities) {
  const zoneKeys = new Map(zones.map(term => [normKey(term), term]));
  cities.forEach(city => {
    const key = normKey(city);
    if (zoneKeys.has(key)) {
      throw new TaxonomyError(
        `Géographie : « ${city} » est présent à la fois comme zone et comme ville.`,
        'taxonomy_overlap'
      );
    }
  });
}

function ensureCache() {
  if (cache) {
    return cache;
  }
  cache = {
    taxonomies: normalizeTaxonomyData(readJson(taxonomyFile)),
    geo: normalizeGeoData(readJson(geoFile)),
  };
  return cache;
}

/** Données courantes, servies depuis le cache mémoire. */
export function getTaxonomyData() {
  return ensureCache().taxonomies;
}

export function getGeoData() {
  return ensureCache().geo;
}

/**
 * Numéro de version incrémenté à chaque rechargement/écriture. Les modules
 * dérivés (maps de rôles, ensembles géographiques) s'en servent comme cache.
 */
export function getTaxonomyRevision() {
  ensureCache();
  return revision;
}

/** Force une relecture des fichiers (par exemple après édition manuelle). */
export function refreshTaxonomies() {
  cache = null;
  revision += 1;
  return ensureCache();
}

export function listTaxonomies() {
  const taxonomies = getTaxonomyData();
  const geo = getGeoData();
  const dates = [taxonomies.updated_at, geo.updated_at]
    .filter(Boolean)
    .sort();
  const entries = [
    {
      key: 'roles',
      group: 'T3',
      label: taxonomies.roles.label,
      description: taxonomies.roles.description,
      terms: taxonomies.roles.terms,
      aliases: taxonomies.roles.aliases,
      supportsAliases: true,
    },
    {
      key: 'ranks',
      group: 'T4',
      label: taxonomies.ranks.label,
      description: taxonomies.ranks.description,
      terms: taxonomies.ranks.terms,
      aliases: taxonomies.ranks.aliases,
      supportsAliases: true,
    },
    {
      key: 'zones',
      group: 'Géo',
      label: 'Zones géographiques',
      description: 'Pays et régions historiques reconnus comme Zone.',
      terms: geo.zones,
      aliases: {},
      supportsAliases: false,
    },
    {
      key: 'cities',
      group: 'Géo',
      label: 'Villes et diocèses',
      description: 'Villes et chefs-lieux reconnus comme Place.',
      terms: geo.cities,
      aliases: {},
      supportsAliases: false,
    },
  ];

  return {
    revision,
    updatedAt: dates.at(-1) || null,
    files: {
      taxonomies: path.basename(taxonomyFile),
      geo: path.basename(geoFile),
    },
    taxonomies: entries,
  };
}

export function saveTaxonomy(key, payload) {
  if (!ALL_KEYS.has(key)) {
    throw new TaxonomyError(`Taxonomie inconnue : ${key}.`, 'unknown_taxonomy');
  }

  ensureCache();
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TaxonomyError('Le corps de la requête doit être un objet JSON.');
  }

  const terms = sanitizeTerms(payload.terms, key);

  if (TAXONOMY_KEYS.includes(key)) {
    const aliases = sanitizeAliases(payload.aliases ?? {}, terms, key);
    const raw = readJson(taxonomyFile);
    const next = {
      ...raw,
      updated_at: new Date().toISOString(),
      [key]: {
        ...(raw?.[key] && typeof raw[key] === 'object' ? raw[key] : {}),
        terms,
        aliases,
      },
    };
    writeJsonAtomic(taxonomyFile, next);
    cache.taxonomies = normalizeTaxonomyData(next);
    revision += 1;
    return cache.taxonomies[key];
  }

  const raw = readJson(geoFile);
  const next = {
    ...raw,
    updated_at: new Date().toISOString(),
    [key]: terms,
  };
  const zones = key === 'zones' ? terms : sanitizeTerms(raw?.zones ?? [], 'Zones géographiques');
  const cities = key === 'cities' ? terms : sanitizeTerms(raw?.cities ?? [], 'Villes et diocèses');
  assertNoGeoOverlap(zones, cities);
  writeJsonAtomic(geoFile, next);
  cache.geo = normalizeGeoData(next);
  revision += 1;
  return { terms: cache.geo[key] };
}
