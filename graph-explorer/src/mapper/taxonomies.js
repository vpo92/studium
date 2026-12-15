import { cleanText, normKey } from './normalize.js';
import { getTaxonomyData, getTaxonomyRevision } from './taxonomyStore.js';

/**
 * Vues dérivées des taxonomies éditables (T3 rôles et grades, T10). Les
 * données de référence sont dans `resources/taxonomies.json` et peuvent être
 * modifiées depuis la page Taxonomies ; le cache est reconstruit quand la
 * révision change.
 */
function buildMap({ terms, aliases }) {
  const map = new Map();
  terms.forEach(term => {
    map.set(normKey(term), term);
  });
  Object.entries(aliases || {}).forEach(([alias, term]) => {
    map.set(normKey(alias), term);
  });
  return map;
}

/**
 * Sous-ensemble de T3 réservé aux grades. Les grades restent des termes de la
 * taxonomie des rôles et sont matérialisés comme `Role` dans le graphe.
 */
function buildGradeMap({ terms, aliases, grades }) {
  const gradeKeys = new Set((grades || []).map(normKey));
  const map = new Map();
  terms.forEach(term => {
    if (gradeKeys.has(normKey(term))) {
      map.set(normKey(term), term);
    }
  });
  Object.entries(aliases || {}).forEach(([alias, term]) => {
    if (gradeKeys.has(normKey(term))) {
      map.set(normKey(alias), term);
    }
  });
  return map;
}

let cachedRevision = -1;
let cached = null;

function maps() {
  const revision = getTaxonomyRevision();
  if (!cached || cachedRevision !== revision) {
    const data = getTaxonomyData();
    const roles = buildMap(data.roles);
    const grades = buildGradeMap(data.roles);
    cached = {
      roles,
      grades,
      datingTypes: buildMap(data.datingTypes),
      precisions: buildMap(data.precisions),
      granularities: buildMap(data.granularities),
      roleEntriesByLength: Array.from(roles.entries())
        .sort(([a], [b]) => b.length - a.length),
      gradeEntriesByLength: Array.from(grades.entries())
        .sort(([a], [b]) => b.length - a.length),
    };
    cachedRevision = revision;
  }
  return cached;
}

function candidates(value) {
  const cleaned = cleanText(value, { stripLeadingQuestion: true });
  if (!cleaned) {
    return [];
  }
  const parts = cleaned.split(/[,;:]/).map(part => part.trim()).filter(Boolean);
  return [cleaned, ...parts];
}

/**
 * Résout une valeur libre vers un rôle ou un grade de la taxonomie T3.
 * Retourne null si la valeur n'appartient pas à la taxonomie.
 */
export function resolveStatus(value) {
  const { roles } = maps();
  for (const candidate of candidates(value)) {
    const key = normKey(candidate);
    if (roles.has(key)) {
      const term = roles.get(key);
      return {
        kind: 'role',
        term,
        id: `role:${normKey(term)}`,
        label: term,
      };
    }
  }
  return null;
}

/**
 * Tente d'extraire un rôle ou un grade T3 en tête (ou dans) une valeur libre.
 * Ex. « Maître d'école à Avranches » → maître d'école ;
 *      « Lecteur au couvent … » → lecteur ;
 *      « Maître ès arts (Paris) » → maître ès arts.
 * Les termes les plus longs sont testés d'abord pour éviter que « maître »
 * ne capture « maître d'école » ou « maître ès arts ».
 */
export function resolveRoleFromText(value) {
  const exact = resolveStatus(value);
  if (exact?.kind === 'role') {
    return exact;
  }

  const cleaned = cleanText(value);
  if (!cleaned) {
    return null;
  }

  // On cherche un rôle en tête de valeur ou en tête d'un segment
  // (« Paris (Faculté : maître-régent …) », « Cologne : lecteur … »).
  // On ne cherche pas au milieu d'une phrase pour éviter « pour le Pape ».
  // La valeur complète normalisée est testée en premier pour reconnaître un
  // terme composé coupé par des parenthèses (« Bachelier (biblique) en
  // théologie » → « bachelier biblique en theologie … »).
  const segments = [cleaned, ...cleaned.split(/[:;(),]+/)]
    .map(segment => normKey(segment))
    .filter(Boolean);

  for (const [key, term] of maps().roleEntriesByLength) {
    if (key.length < 3) {
      continue;
    }
    if (segments.some(segment => segment === key || segment.startsWith(`${key} `))) {
      return {
        kind: 'role',
        term,
        id: `role:${normKey(term)}`,
        label: term,
      };
    }
  }

  return null;
}

function resolveGradeStatus(value) {
  const { grades } = maps();
  for (const candidate of candidates(value)) {
    const key = normKey(candidate);
    if (grades.has(key)) {
      const term = grades.get(key);
      return {
        kind: 'role',
        term,
        id: `role:${normKey(term)}`,
        label: term,
      };
    }
  }
  return null;
}

/**
 * Résout une valeur de `curriculum.grades` vers le sous-ensemble « grades » de
 * T3. Le nœud produit est un `Role` T3 (terme du sous-ensemble `grades`).
 */
export function resolveGradeFromText(value) {
  const exact = resolveGradeStatus(value);
  if (exact) {
    return exact;
  }

  const cleaned = cleanText(value);
  if (!cleaned) {
    return null;
  }

  const segments = [cleaned, ...cleaned.split(/[:;(),]+/)]
    .map(segment => normKey(segment))
    .filter(Boolean);

  for (const [key, term] of maps().gradeEntriesByLength) {
    if (key.length < 3) {
      continue;
    }
    if (segments.some(segment => segment === key || segment.startsWith(`${key} `))) {
      return {
        kind: 'role',
        term,
        id: `role:${normKey(term)}`,
        label: term,
      };
    }
  }

  return null;
}

/**
 * Résout un type source (`SIMPLE`, `NEAR`, `BEFORE`, `AFTER`) ou un mot
 * (« vers », « avant »…) vers le terme canonique de T10.
 */
export function resolveDatingType(value) {
  const key = normKey(value);
  return key ? maps().datingTypes.get(key) || null : null;
}

export function resolvePrecision(value) {
  const key = normKey(value);
  return key ? maps().precisions.get(key) || null : null;
}

export function resolveGranularity(value) {
  const key = normKey(value);
  return key ? maps().granularities.get(key) || null : null;
}

/** Maps courantes, utiles pour l'inspection ou les tests. */
export function taxonomyMaps() {
  return maps();
}
