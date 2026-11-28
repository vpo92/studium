/**
 * Scanner d'introspection : parcourt les documents d'une collection MongoDB
 * (via un itérable asynchrone — curseur en production, tableau dans les tests)
 * et infère la structure du modèle : chemins, types, occurrences,
 * valeurs distinctes, échantillons, longueurs de tableaux.
 *
 * Périmètre (modèle simplifié) : **seuls les champs `value` (les feuilles)
 * sont extraits et profilés.** Les scalaires portés par une autre clé
 * (`meta`, `comment`, `reference`, `_id`, `raw`…) ne sont ni enregistrés, ni
 * profilés ; un objet qui possède une clé `value` n'est descendu que par
 * cette clé, ses satellites ne sont donc jamais scannés. Les conteneurs
 * intermédiaires restent visibles pour la structure de l'arbre, et
 * `buildInventory` élague tout sous-arbre sans feuille `value`.
 *
 * Convention de notation des chemins :
 *   - objet imbriqué  : `identity.name`
 *   - éléments        : `identity.name[]` (noeud séparé, kind = "arrayItem")
 */

/** Clé unique des feuilles retenues par le modèle simplifié. */
export const LEAF_KEY = 'value';

/** Dernier segment « signifiant » d'un chemin (hors `[]`). */
export function pathKey(path) {
  const seg = path.split('.').pop();
  return seg.endsWith('[]') ? seg.slice(0, -2) : seg;
}

/** true si le chemin désigne une feuille `value`. */
export function isValuePath(path) {
  return pathKey(path) === LEAF_KEY;
}


const SCALAR_BSONTYPES = {
  ObjectId: 'objectId',
  Long: 'long',
  Double: 'double',
  Int32: 'int32',
  Decimal128: 'decimal128',
  Timestamp: 'timestamp',
  Binary: 'binary',
  UUID: 'uuid',
  MinKey: 'minKey',
  MaxKey: 'maxKey',
};

export function typeOfValue(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (value instanceof RegExp) return 'regexp';
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) return 'binary';
  const bsontype = value && typeof value === 'object' ? value._bsontype : undefined;
  if (bsontype) return SCALAR_BSONTYPES[bsontype] || bsontype.toLowerCase();
  if (typeof value === 'object') return 'object';
  return typeof value; // string | number | boolean | bigint
}

function isPlainObject(value) {
  return typeOfValue(value) === 'object';
}

function normalizeDisplay(value, type) {
  switch (type) {
    case 'string':
      return value.length > 200 ? `${value.slice(0, 200)}…` : value;
    case 'number':
    case 'long':
    case 'int32':
    case 'double':
    case 'decimal128':
      return String(typeof value.toString === 'function' ? value.toString() : value);
    case 'date':
    case 'timestamp':
      return value instanceof Date ? value.toISOString() : String(value);
    case 'objectId':
    case 'uuid':
    case 'minKey':
    case 'maxKey':
      return String(value);
    case 'boolean':
      return String(value);
    default:
      return undefined; // non profilable (objet, tableau, binaire…)
  }
}

export class Scanner {
  constructor(options = {}) {
    this.maxDepth = options.maxDepth ?? 15;
    // Plafond de valeurs distinctes mémorisées par chemin : assez haut pour
    // exporter la table complète (analyse de regroupement), borné pour la RAM.
    this.topValuesLimit = options.topValuesLimit ?? 200_000;
    this.samplesLimit = options.samplesLimit ?? 5;
    this.nodes = new Map();
    this.docsScanned = 0;
    this.errors = 0;
  }

  node(path, parent, kind) {
    let n = this.nodes.get(path);
    if (!n) {
      n = {
        path,
        parent,
        kind, // "field" (chemin direct d'un document ou d'un objet) | "arrayItem"
        count: 0,
        nulls: 0,
        types: new Map(),
        valueCounts: new Map(),
        valuesApproximate: false,
        samples: [],
        arrayLength: null, // { count, empty, min, max, sum }
        truncated: false,
      };
      this.nodes.set(path, n);
    }
    return n;
  }

  bumpType(node, type) {
    node.types.set(type, (node.types.get(type) || 0) + 1);
  }

  /**
   * Enregistre la valeur `value` observée au chemin `path`.
   * Les scalaires hors clé `value` sont ignorés (ni noeud, ni profil) ;
   * les objets porteurs d'une clé `value` ne sont descendus que par elle.
   */
  feed(value, path, parent, kind, depth) {
    const type = typeOfValue(value);
    if (type !== 'object' && type !== 'array' && !isValuePath(path)) return;

    const node = this.node(path, parent, kind);
    this.bumpType(node, type);

    if (type === 'array') {
      node.count += 1;
      if (!node.arrayLength) {
        node.arrayLength = { count: 0, empty: 0, min: Infinity, max: 0, sum: 0 };
      }
      const al = node.arrayLength;
      al.count += 1;
      al.sum += value.length;
      al.min = Math.min(al.min, value.length);
      al.max = Math.max(al.max, value.length);
      if (value.length === 0) al.empty += 1;
      const itemPath = `${path}[]`;
      for (const item of value) {
        this.feed(item, itemPath, path, 'arrayItem', depth + 1);
      }
      return;
    }

    if (type === 'null') {
      node.count += 1;
      node.nulls += 1;
      return;
    }

    if (isPlainObject(value)) {
      if (depth >= this.maxDepth) {
        node.truncated = true;
        return;
      }
      node.count += 1;
      const carriesValue = Object.prototype.hasOwnProperty.call(value, LEAF_KEY);
      const keys = carriesValue ? [LEAF_KEY] : Object.keys(value);
      for (const key of keys) {
        const childPath = path ? `${path}.${key}` : key;
        this.feed(value[key], childPath, path, 'field', depth + 1);
      }
      return;
    }

    // scalaire (string, number, boolean, date, objectId…)
    node.count += 1;
    const display = normalizeDisplay(value, type);
    if (display !== undefined) {
      if (node.valueCounts.size < this.topValuesLimit || node.valueCounts.has(display)) {
        node.valueCounts.set(display, (node.valueCounts.get(display) || 0) + 1);
      } else {
        node.valuesApproximate = true;
      }
      if (node.samples.length < this.samplesLimit && !node.samples.includes(display)) {
        node.samples.push(display);
      }
    }
  }

  /** Lance le balayage sur un itérable asynchrone de documents. */
  async run(iterable, onProgress) {
    for await (const doc of iterable) {
      this.docsScanned += 1;
      try {
        for (const key of Object.keys(doc)) {
          this.feed(doc[key], key, '', 'field', 1);
        }
      } catch (err) {
        this.errors += 1;
        if (this.errors === 1) this.firstError = err;
      }
      if (onProgress && this.docsScanned % 2000 === 0) {
        onProgress(this.docsScanned, this.nodes.size);
      }
    }
    return this.getStats();
  }

  /** Vue plate et sérialisable des statistiques par chemin. */
  getStats() {
    return [...this.nodes.values()].map((n) => ({
      path: n.path,
      parent: n.parent,
      kind: n.kind,
      count: n.count,
      nulls: n.nulls,
      types: [...n.types.entries()].sort((a, b) => b[1] - a[1]),
      valueCounts: n.valueCounts,
      valuesApproximate: n.valuesApproximate,
      samples: n.samples,
      arrayLength: n.arrayLength
        ? {
            count: n.arrayLength.count,
            empty: n.arrayLength.empty,
            min: n.arrayLength.min,
            max: n.arrayLength.max,
            avg: Math.round((n.arrayLength.sum / n.arrayLength.count) * 100) / 100,
          }
        : null,
      truncated: n.truncated,
    }));
  }
}
