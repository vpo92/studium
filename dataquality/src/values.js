/**
 * Persistance des tables de fréquences de valeurs par chemin : l'extraction
 * écrit `output/values/<slug>.json`, que le serveur relit pour l'analyse
 * (l'inventaire lui-même reste léger : top 10 uniquement).
 */

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

/** Nom de fichier sûr et sans collision pour un chemin de champ. */
export function valueSlug(fieldPath) {
  const base = fieldPath.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'root';
  const hash = crypto.createHash('sha1').update(fieldPath).digest('hex').slice(0, 8);
  return `${base}__${hash}`;
}

/**
 * Écrit une table de fréquences par chemin porteur de valeurs scalaires.
 *
 * @param {object[]} stats  sortie de Scanner.getStats() (valueCounts vivants)
 * @returns {number} nombre de fichiers écrits
 */
export function dumpValues(stats, dir, { generatedAt, maxFiles = 20_000 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  let written = 0;
  for (const s of stats) {
    if (!s.valueCounts || s.valueCounts.size === 0) continue;
    if (written >= maxFiles) break;
    const values = [...s.valueCounts.entries()].sort((a, b) => b[1] - a[1]);
    const payload = {
      path: s.path,
      generatedAt,
      approximate: s.valuesApproximate,
      distinct: values.length,
      occurrences: values.reduce((acc, [, count]) => acc + count, 0),
      values,
    };
    fs.writeFileSync(path.join(dir, `${valueSlug(s.path)}.json`), JSON.stringify(payload));
    written += 1;
  }
  return written;
}

/** Chemin du fichier de valeurs d'un champ. */
export function valueFilePath(dir, fieldPath) {
  return path.join(dir, `${valueSlug(fieldPath)}.json`);
}

/**
 * Lit la table de fréquences d'un champ.
 *
 * @returns {{mtimeMs: number, data: object}|null} null si le champ n'a pas été exporté
 */
export function readValues(dir, fieldPath) {
  const file = valueFilePath(dir, fieldPath);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  return { mtimeMs: stat.mtimeMs, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

/** Purge les fichiers orphelins (chemins disparus d'un scan à l'autre). */
export function pruneValueFiles(dir, keepSlugs) {
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    if (keepSlugs.has(name.slice(0, -5))) continue;
    fs.rmSync(path.join(dir, name));
    removed += 1;
  }
  return removed;
}
