/**
 * Construit l'inventaire : passe de la liste plate de statistiques du scanner
 * à une arborescence de champs regroupée par catégorie fonctionnelle.
 *
 * Modèle simplifié : l'arbre ne conserve que **les feuilles `value`** et les
 * conteneurs qui y mènent. Tout le reste (scalaires `meta`, `comment`,
 * `reference`, `_id`, `raw`… et sous-arbres sans feuille `value`) est élagué.
 */

import { categoryFor, detectStructure, UNCATEGORISED, CATEGORIES } from './classifiers.js';
import { isValuePath } from './scanner.js';

const SCALAR_TYPE = new Set([
  'string', 'number', 'boolean', 'date', 'objectId', 'long', 'int32', 'double',
  'decimal128', 'timestamp', 'uuid', 'binary', 'regexp', 'null', 'undefined',
]);

function isScalarStat(s) {
  return s.types.some(([t]) => SCALAR_TYPE.has(t));
}

/** Chemins ancêtres d'un chemin : `a.b[].value` → `a`, `a.b`, `a.b[]`. */
function ancestorsOf(path) {
  const out = [];
  let acc = '';
  for (const seg of path.split('.')) {
    acc = acc ? `${acc}.${seg}` : seg;
    out.push(acc);
    if (seg.endsWith('[]')) out.push(acc.slice(0, -2));
  }
  out.pop(); // le chemin lui-même
  return [...new Set(out)];
}

/** Élite les statistiques aux feuilles `value` + leurs ancêtres. */
export function keepValueLeaves(stats) {
  const keep = new Set();
  for (const s of stats) {
    if (!isValuePath(s.path) || !isScalarStat(s)) continue;
    keep.add(s.path);
    for (const a of ancestorsOf(s.path)) keep.add(a);
  }
  return stats.filter((s) => keep.has(s.path));
}

/** Nom affichable d'un chemin : dernier segment (`x[]` reste un seul segment). */
function displayName(path) {
  if (path.endsWith('[]')) {
    const base = path.slice(0, -2);
    const lastDot = base.lastIndexOf('.');
    return `${lastDot === -1 ? base : base.slice(lastDot + 1)}[]`;
  }
  const lastDot = path.lastIndexOf('.');
  return lastDot === -1 ? path : path.slice(lastDot + 1);
}

function lastSegmentKey(name) {
  return name.endsWith('[]') ? name.slice(0, -2) : name;
}

function toNodeJson(s, childrenByParent, denom) {
  const name = displayName(s.path);
  const children = (childrenByParent.get(s.path) || []).map((c) => toNodeJson(c, childrenByParent, s.count));

  // Détection de structure sur les nœuds porteurs d'objets.
  let structure = null;
  const carriesObjects =
    s.types.some(([t, n]) => (t === 'object' || t === 'array' || t === 'arrayItem') && n > 0) ||
    s.kind === 'arrayItem';
  if (carriesObjects && children.length > 0) {
    structure = detectStructure(lastSegmentKey(name), children.map((c) => c.name));
  }
  // Un champ tableau d'objets « information » porte la même structure que ses items.
  if (!structure && s.kind === 'field') {
    const item = children.find((c) => c.kind === 'arrayItem');
    if (item && item.structure) structure = item.structure;
  }

  const totalTypeCount = s.types.reduce((acc, [, n]) => acc + n, 0);
  const topValues = [...s.valueCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([value, count]) => ({ value, count }));

  return {
    name,
    path: s.path,
    kind: s.kind,
    structure,
    occurrences: s.count,
    // Taux de présence : vs documents pour les racines, vs conteneur parent
    // sinon (un item de tableau peut être présent plusieurs fois par doc).
    occurrenceRate:
      s.kind === 'field' && denom ? Math.min(100, Math.round((s.count / denom) * 10000) / 100) : null,
    nulls: s.nulls,
    types: s.types.map(([type, count]) => ({
      type,
      count,
      pct: totalTypeCount ? Math.round((count / totalTypeCount) * 10000) / 100 : 0,
    })),
    distinct: s.valueCounts.size,
    valuesApproximate: s.valuesApproximate,
    hasValues: s.valueCounts.size > 0,
    samples: s.samples,
    topValues,
    arrayLength: s.arrayLength,
    truncated: s.truncated,
    children,
  };
}

/**
 * @param {object[]} stats  sortie de Scanner.getStats()
 * @param {object} meta     { database, collection, scanMode, documentsTotal, durationMs, generatedAt, tool }
 */
export function buildInventory(rawStats, meta) {
  const stats = keepValueLeaves(rawStats);
  const childrenByParent = new Map();
  for (const s of stats) {
    if (!childrenByParent.has(s.parent)) childrenByParent.set(s.parent, []);
    childrenByParent.get(s.parent).push(s);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.path.localeCompare(b.path));
  }

  const roots = (childrenByParent.get('') || []).slice();
  const byCategory = new Map();
  for (const root of roots) {
    const cat = categoryFor(root.path);
    if (!byCategory.has(cat.key)) byCategory.set(cat.key, { cat, nodes: [] });
    byCategory.get(cat.key).nodes.push(root);
  }

  // Ordre : catégories définies (ordre CATEGORIES), puis Non catégorisé.
  const categories = [];
  const pushCat = (entry) => {
    const fields = entry.nodes.map((n) => toNodeJson(n, childrenByParent, meta.documentsScanned));
    categories.push({
      key: entry.cat.key,
      label: entry.cat.label,
      fields,
      documentsPresent: Math.max(...entry.nodes.map((n) => n.count), 0),
    });
  };
  for (const cat of CATEGORIES) {
    if (byCategory.has(cat.key)) pushCat(byCategory.get(cat.key));
  }
  if (byCategory.has(UNCATEGORISED.key)) pushCat(byCategory.get(UNCATEGORISED.key));

  return {
    meta: { ...meta, fieldCount: stats.length },
    categories,
  };
}
