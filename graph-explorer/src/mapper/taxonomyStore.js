import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normKey, slug } from './normalize.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const resourcesDir = process.env.TAXONOMY_DATA_DIR
  ? path.resolve(process.env.TAXONOMY_DATA_DIR)
  : path.join(here, 'resources');

export const taxonomyFile = path.join(resourcesDir, 'taxonomies.json');
export const geoFile = path.join(resourcesDir, 'geo-classification.json');

export const TAXONOMY_KEYS = [
  'roles',
  'datingTypes',
  'precisions',
  'granularities',
];
export const GEO_KEYS = ['zones', 'cities'];
const ALL_KEYS = new Set([...TAXONOMY_KEYS, ...GEO_KEYS]);
const MAX_TERMS = 5000;
const MAX_TERM_LENGTH = 160;
const MAX_ALIASES = 10000;
const MAX_NODES = 5000;
export const HIERARCHY_KEYS = ['roles'];

/** Types source de `meta.dates` que T10 doit toujours savoir résoudre. */
export const TIME_SOURCE_TYPES = ['SIMPLE', 'NEAR', 'BEFORE', 'AFTER'];
const TIME_PRECISIONS = ['year'];
const TIME_GRANULARITIES = ['year'];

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

/**
 * Sous-liste de termes de T3 correspondant aux grades, utilisée par le
 * résolveur de `curriculum.grades`. Les grades restent des termes de T3 et
 * sont matérialisés comme `Role` dans le graphe : cette sous-liste ne recrée
 * pas de taxonomie séparée.
 */
export function sanitizeGradeTerms(raw, terms, context = 'Taxonomie') {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new TaxonomyError(`${context} : la liste des grades doit être un tableau.`);
  }

  const termByKey = new Map(terms.map(term => [normKey(term), term]));
  const grades = [];
  const seen = new Set();

  raw.forEach(item => {
    if (typeof item !== 'string') {
      throw new TaxonomyError(`${context} : chaque grade doit être une chaîne de caractères.`);
    }
    const key = normKey(item);
    const canonical = termByKey.get(key);
    if (!canonical || seen.has(key)) {
      return;
    }
    seen.add(key);
    grades.push(canonical);
  });

  return grades;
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

/**
 * Valide la liste de nœuds d'une hiérarchie (deux niveaux : groupe → terme).
 * Les identifiants sont stables et préfixés : `group:…` ou `term:…`.
 */
export function sanitizeNodes(raw, context = 'Taxonomie') {
  if (!Array.isArray(raw)) {
    throw new TaxonomyError(`${context} : la liste des nœuds doit être un tableau.`);
  }
  if (raw.length > MAX_NODES) {
    throw new TaxonomyError(`${context} : ${MAX_NODES} nœuds maximum.`);
  }

  const nodes = [];
  const ids = new Set();
  const labels = new Map();

  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TaxonomyError(`${context} : chaque nœud doit être un objet.`);
    }

    const id = cleanTerm(item.id, `${context} (identifiant de nœud)`);
    const label = cleanTerm(item.label, `${context} (libellé de nœud)`);
    const level = item.level;
    if (level !== 'group' && level !== 'term') {
      throw new TaxonomyError(
        `${context} : le nœud « ${label} » doit avoir un niveau group ou term.`
      );
    }
    if (!id.startsWith(`${level}:`)) {
      throw new TaxonomyError(
        `${context} : l'identifiant « ${id} » doit commencer par « ${level}: ».`
      );
    }
    if (ids.has(id)) {
      throw new TaxonomyError(`${context} : identifiant de nœud dupliqué « ${id} ».`);
    }

    const labelKey = `${level}:${normKey(label)}`;
    if (labels.has(labelKey)) {
      throw new TaxonomyError(
        `${context} : libellé de ${level === 'group' ? 'groupe' : 'terme'} dupliqué entre « ${labels.get(labelKey)} » et « ${label} ».`
      );
    }

    let parent = null;
    if (level === 'group') {
      if (item.parent !== null && item.parent !== undefined && item.parent !== '') {
        throw new TaxonomyError(
          `${context} : le groupe « ${label} » ne peut pas avoir de parent.`
        );
      }
    } else {
      parent = cleanTerm(item.parent, `${context} (parent de nœud)`);
      if (!parent.startsWith('group:')) {
        throw new TaxonomyError(
          `${context} : le terme « ${label} » doit être rattaché à un groupe.`
        );
      }
    }

    const order = Number.isFinite(Number(item.order)) ? Number(item.order) : index + 1;
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    nodes.push({ id, label, level, description, parent, order });
    ids.add(id);
    labels.set(labelKey, label);
  });

  const groupIds = new Set(nodes.filter(node => node.level === 'group').map(node => node.id));
  nodes.forEach(node => {
    if (node.level === 'term' && !groupIds.has(node.parent)) {
      throw new TaxonomyError(
        `${context} : le parent « ${node.parent} » du terme « ${node.label} » est inconnu.`
      );
    }
  });

  return nodes;
}

/** Lecture tolérante : une hiérarchie invalide ne bloque pas le mapping. */
function readNodes(raw) {
  if (!Array.isArray(raw)) {
    return null;
  }
  try {
    return sanitizeNodes(raw, 'Hiérarchie');
  } catch {
    return null;
  }
}

function uniqueTermNodeId(label, usedIds) {
  const base = `term:${slug(label)}`;
  let id = base;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  return id;
}

/**
 * Reconstruit une hiérarchie minimale quand un client historique enregistre
 * seulement `terms` : les nœuds existants sont conservés, les nouveaux termes
 * sont rattachés à un groupe « Non classé ».
 */
function reconcileNodes(existingNodes, terms, context) {
  const groups = (existingNodes || [])
    .filter(node => node.level === 'group')
    .map(node => ({ ...node }));
  if (!groups.length) {
    groups.push({
      id: 'group:non-classe',
      label: 'Non classé',
      level: 'group',
      description: 'Termes sans groupe défini.',
      parent: null,
      order: 1,
    });
  }

  const usedIds = new Set(groups.map(group => group.id));
  const existingTerms = new Map(
    (existingNodes || [])
      .filter(node => node.level === 'term')
      .map(node => [normKey(node.label), node])
  );
  const defaultParent = groups[0].id;

  const termNodes = terms.map((term, index) => {
    const existing = existingTerms.get(normKey(term));
    if (existing) {
      usedIds.add(existing.id);
      return {
        ...existing,
        label: term,
        parent: existing.parent || defaultParent,
        order: index + 1,
      };
    }
    const id = uniqueTermNodeId(term, usedIds);
    usedIds.add(id);
    return {
      id,
      label: term,
      level: 'term',
      description: '',
      parent: defaultParent,
      order: index + 1,
    };
  });

  return sanitizeNodes([...groups, ...termNodes], context);
}

function normalizeTaxonomyEntry(entry, key, fallback) {
  const source = entry && typeof entry === 'object' ? entry : {};
  const context = source.label || fallback.label;
  const defaultTerms = Array.isArray(fallback.terms) ? fallback.terms : [];
  const defaultAliases = fallback.aliases && typeof fallback.aliases === 'object'
    ? fallback.aliases
    : {};
  const terms = sanitizeTerms(source.terms ?? defaultTerms, context);
  const aliases = sanitizeAliases(source.aliases ?? defaultAliases, terms, context);
  return {
    label: typeof source.label === 'string' && source.label.trim()
      ? source.label.trim()
      : fallback.label,
    description: typeof source.description === 'string' ? source.description : fallback.description,
    terms,
    aliases,
    nodes: readNodes(source.nodes),
  };
}

function resolveTermInEntry(entry, raw) {
  const key = normKey(raw);
  if (!key) {
    return null;
  }
  const termByKey = new Map(entry.terms.map(term => [normKey(term), term]));
  if (termByKey.has(key)) {
    return termByKey.get(key);
  }
  const aliasByKey = new Map(
    Object.entries(entry.aliases).map(([alias, target]) => [normKey(alias), target])
  );
  return aliasByKey.get(key) || null;
}

/**
 * T10 doit couvrir les quatre types source de `meta.dates`. Les termes peuvent
 * être renommés, mais chaque type doit rester résoluble par un terme ou un alias.
 */
function assertTimeTaxonomy(data) {
  TIME_SOURCE_TYPES.forEach(type => {
    if (!resolveTermInEntry(data.datingTypes, type)) {
      throw new TaxonomyError(
        `T10 : le type source « ${type} » n'est résolu par aucun terme ni alias de « ${data.datingTypes.label} ».`,
        'invalid_dating_type'
      );
    }
  });

  TIME_PRECISIONS.forEach(precision => {
    if (!resolveTermInEntry(data.precisions, precision)) {
      throw new TaxonomyError(
        `T10 : la précision « ${precision} » doit figurer dans « ${data.precisions.label} ».`,
        'invalid_precision'
      );
    }
  });

  TIME_GRANULARITIES.forEach(granularity => {
    if (!resolveTermInEntry(data.granularities, granularity)) {
      throw new TaxonomyError(
        `T10 : la granularité « ${granularity} » doit figurer dans « ${data.granularities.label} ».`,
        'invalid_granularity'
      );
    }
  });
}

function normalizeTaxonomyData(raw) {
  const roles = normalizeTaxonomyEntry(raw?.roles, 'roles', {
    label: 'Rôles et grades (T3)',
    description: 'Rôles, fonctions et grades reconnus dans curriculum et professionalCareer.',
  });
  roles.grades = sanitizeGradeTerms(raw?.roles?.grades, roles.terms, roles.label);

  const data = {
    description: typeof raw?.description === 'string' ? raw.description : '',
    updated_at: raw?.updated_at || null,
    roles,
    datingTypes: normalizeTaxonomyEntry(raw?.datingTypes, 'datingTypes', {
      label: 'Types de datation (T10)',
      description: 'Qualificatifs temporels portés par la relation OccuredAt.',
      terms: ['exact', 'approximatif', 'ante', 'post'],
      aliases: {
        SIMPLE: 'exact',
        NEAR: 'approximatif',
        BEFORE: 'ante',
        AFTER: 'post',
        vers: 'approximatif',
        environ: 'approximatif',
        avant: 'ante',
        après: 'post',
      },
    }),
    precisions: normalizeTaxonomyEntry(raw?.precisions, 'precisions', {
      label: 'Précisions (T10)',
      description: 'Précision de la datation portée par OccuredAt.',
      terms: ['year'],
    }),
    granularities: normalizeTaxonomyEntry(raw?.granularities, 'granularities', {
      label: 'Granularités (T10)',
      description: 'Granularité du nœud Time.',
      terms: ['year'],
    }),
  };

  assertTimeTaxonomy(data);
  return data;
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
      grades: taxonomies.roles.grades,
      nodes: taxonomies.roles.nodes,
      supportsAliases: true,
      supportsHierarchy: true,
      addLabel: 'Ajouter un rôle ou un grade',
      addPlaceholder: 'Nouveau rôle ou grade',
    },
    {
      key: 'datingTypes',
      group: 'T10',
      label: taxonomies.datingTypes.label,
      description: taxonomies.datingTypes.description,
      terms: taxonomies.datingTypes.terms,
      aliases: taxonomies.datingTypes.aliases,
      supportsAliases: true,
      addLabel: 'Ajouter un type de datation',
      addPlaceholder: 'Nouveau type de datation',
    },
    {
      key: 'precisions',
      group: 'T10',
      label: taxonomies.precisions.label,
      description: taxonomies.precisions.description,
      terms: taxonomies.precisions.terms,
      aliases: taxonomies.precisions.aliases,
      supportsAliases: false,
      addLabel: 'Ajouter une précision',
      addPlaceholder: 'Nouvelle précision',
    },
    {
      key: 'granularities',
      group: 'T10',
      label: taxonomies.granularities.label,
      description: taxonomies.granularities.description,
      terms: taxonomies.granularities.terms,
      aliases: taxonomies.granularities.aliases,
      supportsAliases: false,
      addLabel: 'Ajouter une granularité',
      addPlaceholder: 'Nouvelle granularité',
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

  if (payload.nodes !== undefined && payload.nodes !== null && !HIERARCHY_KEYS.includes(key)) {
    throw new TaxonomyError(
      `La taxonomie « ${key} » ne supporte pas de hiérarchie.`,
      'hierarchy_not_supported'
    );
  }

  let terms;
  let nodes = null;
  if (payload.nodes !== undefined && payload.nodes !== null) {
    nodes = sanitizeNodes(payload.nodes, key);
    terms = nodes.filter(node => node.level === 'term').map(node => node.label);
    if (payload.terms !== undefined) {
      const provided = sanitizeTerms(payload.terms, key);
      const nodeKeys = new Set(terms.map(term => normKey(term)));
      const providedKeys = new Set(provided.map(term => normKey(term)));
      const missing = provided.filter(term => !nodeKeys.has(normKey(term)));
      const extra = terms.filter(term => !providedKeys.has(normKey(term)));
      if (missing.length || extra.length) {
        throw new TaxonomyError(
          `Les termes et les nœuds de la hiérarchie ne correspondent pas`
          + `${missing.length ? ` ; absents des nœuds : ${missing.join(', ')}` : ''}`
          + `${extra.length ? ` ; absents des termes : ${extra.join(', ')}` : ''}.`,
          'hierarchy_partition'
        );
      }
    }
  } else {
    terms = sanitizeTerms(payload.terms, key);
    if (HIERARCHY_KEYS.includes(key)) {
      const raw = readJson(taxonomyFile);
      const existing = readNodes(raw?.[key]?.nodes) || [];
      nodes = reconcileNodes(existing, terms, key);
    }
  }

  if (TAXONOMY_KEYS.includes(key)) {
    const aliases = sanitizeAliases(payload.aliases ?? {}, terms, key);
    const raw = readJson(taxonomyFile);
    const grades = key === 'roles'
      ? sanitizeGradeTerms(payload.grades ?? raw?.[key]?.grades, terms, key)
      : undefined;
    const next = {
      ...raw,
      updated_at: new Date().toISOString(),
      [key]: {
        ...(raw?.[key] && typeof raw[key] === 'object' ? raw[key] : {}),
        terms,
        aliases,
        ...(key === 'roles' ? { grades } : {}),
        ...(nodes ? { nodes } : {}),
      },
    };
    const normalized = normalizeTaxonomyData(next);
    writeJsonAtomic(taxonomyFile, next);
    cache.taxonomies = normalized;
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
