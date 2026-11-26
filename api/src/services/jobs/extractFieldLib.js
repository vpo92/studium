// @flow
/**
 * Primitives du job `extract-field` (ticket #18).
 *
 * Extraction de toutes les valeurs d'un champ pointé (ex.
 * `curriculum.grades`) de la collection `prosopography` vers un fichier
 * texte, une valeur par ligne.
 *
 * Le contrat de données est déduit de la base réelle (et non du modèle
 * théorique du ticket) : les entrées sont des objets
 * `{ value: string, meta?, comment?, reference?, opus? }` portés par des
 * conteneurs à clés numériques `{"0": …, "1": …}` (jamais des tableaux en
 * pratique). `resolvePath`/`entriesOf` tolèrent néanmoins tableaux et objet
 * simple pour ne pas casser si l'écriture évolue. Toute forme inconnue est
 * comptée en `skipped` (jamais dévinée, jamais fatale).
 *
 * Fonctions sans état : progression et écriture de fichier vivent dans le
 * job (`extractFieldJob.js`).
 */
import fs from 'fs';
import path from 'path';

import { ensureDir, getBackupDir } from './backupLib';

/** Sous-répertoire des exports sous BACKUP_DIR (volume partagé api/worker). */
export const EXPORT_SUBDIR = 'exports';

/** Collection d'extraction. */
export const EXTRACT_COLLECTION = 'prosopography';

/** Chemin pointé : `identity.name`, `curriculum.grades`, … (2 à 6 segments). */
export const FIELD_PATH_RE = /^[a-zA-Z][A-Za-z0-9]*(\.[a-zA-Z][A-Za-z0-9]*){1,5}$/;

/** Nom d'export accepté (et produit) : plat, ASCII, `.txt`. */
export const EXPORT_NAME_RE = /^[A-Za-z0-9._-]{1,120}\.txt$/;

/** Fichier intermédiaire d'écriture (renommé à la fin du scan). */
export function partNameOf(name: string): string {
  return `${name}.part`;
}

/* --------------------------------------------------------------------- *
 *  Validation des paramètres (erreurs `status = 400`, motif backupLib)
 * --------------------------------------------------------------------- */

export function badRequest(message: string): any {
  const error: any = new Error(message);
  error.status = 400;
  return error;
}

/** Valide et normalise le chemin pointé du champ à extraire. */
export function validateField(field: any): string {
  const value = typeof field === 'string' ? field.trim() : '';
  if (!value) {
    throw badRequest('Le paramètre « field » est obligatoire '
      + '(chemin pointé du champ, ex. « curriculum.grades »).');
  }
  if (!FIELD_PATH_RE.test(value)) {
    throw badRequest(`Chemin de champ invalide : ${JSON.stringify(field)} `
      + '(attendu : segments alphanumériques séparés par des points, '
      + 'ex. « curriculum.grades »).');
  }
  return value;
}

/** Nom de fichier explicite (`params.fileName`), optionnel. */
export function validateExportName(name: any): string {
  if (typeof name !== 'string' || name !== path.basename(name)
    || !EXPORT_NAME_RE.test(name)) {
    throw badRequest(`Nom d'export invalide : ${JSON.stringify(name)} `
      + '(fichier simple se terminant par .txt, sans chemin).');
  }
  return name;
}

/** Booléen tolérant (le JSON de l'IHM envoie de vrais booléens). */
export function toBool(value: any): boolean {
  return value === true || value === 'true' || value === 1;
}

/** Valide l'ensemble des paramètres ; renvoie une forme normalisée. */
export function validateParams(params: any): any {
  const source = params && typeof params === 'object' ? params : {};
  return {
    field: validateField(source.field),
    fileName: source.fileName ? validateExportName(source.fileName) : null,
    unique: toBool(source.unique),
    withCount: toBool(source.withCount),
  };
}

/* --------------------------------------------------------------------- *
 *  Résolution de données (formes observées en base)
 * --------------------------------------------------------------------- *
 * Conteneurs : objet à clés numériques (forme réelle), tableau, objet
 * simple unique, ou scalaire. Entrées : `{ value }` (value string, ou
 * objet typé value.value pour anticiper l'évolution du schéma), ou
 * scalaire direct (ex. extras.activityMediane : int).
 */

function isPlainObject(value: any): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Vrai si `o` est un conteneur indexé `{"0": …, "1": …}`. */
export function isNumericKeyObject(value: any): boolean {
  if (!isPlainObject(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.length > 1000) {
    return false;
  }
  return keys.every((key) => /^[0-9]+$/.test(key));
}

/** Normalise un conteneur en liste d'entrées (tableaux aplaties). */
export function entriesOf(node: any): Array<any> {
  if (node === null || node === undefined) {
    return [];
  }
  if (Array.isArray(node)) {
    return node.reduce((acc, item) => acc.concat(entriesOf(item)), []);
  }
  if (isNumericKeyObject(node)) {
    return Object.keys(node)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => node[key]);
  }
  return [node];
}

/** Descente d'un chemin pointé (`a.b.c`) ; null si un segment manque. */
export function resolvePath(doc: any, field: string): any {
  let current = doc;
  const segments = String(field).split('.');
  for (let i = 0; i < segments.length; i++) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return null;
    }
    current = current[segments[i]];
  }
  return current === undefined ? null : current;
}

/**
 * Nettoie une valeur brute : `\r`/`\n` internes remplacés par un espace,
 * trim ; les valeurs devenues vides sont écartées (null).
 * Le balisage éditorial interne (`%…%` dates, `&…&` titres…) est conservé :
 * il fait partie de la valeur telle que documentée.
 */
export function cleanValue(raw: any): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw);
  }
  const text = String(raw).replace(/[\r\n]+/g, ' ').trim();
  return text === '' ? null : text;
}

/**
 * Collecte toutes les valeurs string-ifiables d'un conteneur `node` :
 * - scalaire direct → valeur brute ;
 * - objet avec `value` → `value` (string/scalaire) ou récursion si
 *   l'objet typé `value.value` apparaît un jour ;
 * - forme inconnue → incrémente `stats.skipped` (jamais dévinée).
 */
export function extractValues(node: any, stats: any): Array<string> {
  const values = [];
  const entries = entriesOf(node);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry === null || entry === undefined) {
      if (stats) {
        stats.skipped += 1;
      }
      continue;
    }
    if (!isPlainObject(entry) && !Array.isArray(entry)) {
      // Entrée scalaire directe.
      const value = cleanValue(entry);
      if (value !== null) {
        values.push(value);
        if (stats) {
          stats.values += 1;
        }
      } else if (stats) {
        stats.skipped += 1;
      }
      continue;
    }
    if (Array.isArray(entry)) {
      values.push(...extractValues(entry, stats));
      continue;
    }
    const rawValue = entry.value;
    if (rawValue === undefined || rawValue === null) {
      if (stats) {
        stats.skipped += 1;
      }
      continue;
    }
    if (isPlainObject(rawValue) || Array.isArray(rawValue)) {
      // Objet typé : on descend dans `value` (gère `value.value`).
      values.push(...extractValues(rawValue, stats));
      continue;
    }
    const value = cleanValue(rawValue);
    if (value !== null) {
      values.push(value);
      if (stats) {
        stats.values += 1;
      }
    } else if (stats) {
      stats.skipped += 1;
    }
  }
  return values;
}

/* --------------------------------------------------------------------- *
 *  Nommage et répertoire des exports
 * --------------------------------------------------------------------- */

export function getExportDir(): string {
  return path.resolve(process.env.EXPORT_DIR
    || path.join(getBackupDir(), EXPORT_SUBDIR));
}

/** `extract-<champ>-<horodatage>.txt` — stable entre deux exécutions. */
export function buildExportName(field: string, stamp: string): string {
  const slug = String(field).replace(/[^A-Za-z0-9._-]+/g, '_');
  return `extract-${slug}-${stamp}.txt`;
}

/** Chemin absolu d'un export (création/écriture). Préfixe EXPORT_DIR. */
export function getExportPath(name: any): string {
  return path.join(getExportDir(), validateExportName(name));
}

/**
 * Chemin absolu d'un export existant, prêt au téléchargement ; null si
 * absent. Lève `status = 400` si le nom est invalide.
 */
export function getExistingExportPath(name: any): string | null {
  const file = getExportPath(name);
  let stat = null;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return null;
  }
  return stat.isFile() ? file : null;
}

/**
 * Rendu des lignes finales : une valeur par ligne ; `unique` dédoublonne
 * (fréquences), `withCount` préfixe `<count>\t<valeur>`. Tri par fréquence
 * décroissante quand les comptes sont connus (unique ou withCount), puis
 * alphabétique pour un ordre déterministe ; sinon ordre de parcours.
 */
export function formatLines(counts: Map<string, number> | null,
                            values: Array<string> | null,
                            options: any): Array<string> {
  const withCount = options && options.withCount;
  if (counts) {
    const entries = Array.from(counts.entries());
    entries.sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries.map(([value, count]) => (withCount ? `${count}\t${value}` : value));
  }
  const list = values || [];
  return list.map((value) => (withCount ? `1\t${value}` : value));
}

export { ensureDir };
