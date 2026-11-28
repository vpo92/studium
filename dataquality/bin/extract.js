#!/usr/bin/env node
/**
 * CLI d'extraction : balaie la collection cible et génère l'inventaire JSON
 * du modèle (livrables 1 et 2 du ticket #21).
 *
 * Périmètre : seules les feuilles `value` sont extraites et profilées ;
 * `meta`, `comment`, `reference`, `_id`, `raw`… ne sont ni scannés, ni
 * restitués dans l'inventaire ni dans les tables de fréquences.
 *
 * Usage :
 *   node bin/extract.js [options]
 *     --uri <mongodb://...>        déaut. : env MONGODB_URI / MONGODB_CONNECTION_STRING / mongodb://localhost:27017
 *     --db <name>                  défaut : env MONGODB_DB ou « studium »
 *     --collection <name>          défaut : « prosopography »
 *     --sample <N>                 N documents tirés au hasard (0 = scan complet, défaut)
 *     --exclude a,b                exclut des champs de premier niveau (ex. : raw)
 *     --input <fichier>            scanne un fichier .ndjson ou un dump BSON au lieu de MongoDB
 *     --output <chemin>            défaut : output/inventory.json
 *     --max-depth <n>              garde-fou de récursion (défaut 15)
 *     --values-dir <chemin>        répertoire des tables de valeurs (défaut : <output>/../values)
 *     --values-limit <n>           valeurs distinctes mémorisées par chemin (défaut 200000)
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Scanner } from '../src/scanner.js';
import { buildInventory } from '../src/inventory.js';
import { openMongoConnection, mongoIterable, fileIterable } from '../src/db.js';
import { dumpValues, pruneValueFiles, valueSlug } from '../src/values.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    uri: process.env.MONGODB_URI || process.env.MONGODB_CONNECTION_STRING || 'mongodb://localhost:27017',
    db: process.env.MONGODB_DB || 'studium',
    collection: 'prosopography',
    sample: 0,
    exclude: [],
    input: null,
    output: path.join(ROOT, 'output', 'inventory.json'),
    maxDepth: 15,
    valuesDir: null,
    valuesLimit: 200_000,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key.startsWith('--') || value === undefined) {
      console.error(`option inconnue ou valeur manquante : ${key}`);
      process.exit(2);
    }
    switch (key) {
      case '--uri':
        opts.uri = value;
        break;
      case '--db':
        opts.db = value;
        break;
      case '--collection':
        opts.collection = value;
        break;
      case '--sample':
        opts.sample = Number(value);
        break;
      case '--exclude':
        opts.exclude = value.split(',').filter(Boolean);
        break;
      case '--input':
        opts.input = value;
        break;
      case '--output':
        opts.output = path.resolve(value);
        break;
      case '--max-depth':
        opts.maxDepth = Number(value);
        break;
      case '--values-dir':
        opts.valuesDir = path.resolve(value);
        break;
      case '--values-limit':
        opts.valuesLimit = Number(value);
        break;
      default:
        console.error(`option inconnue : ${key}`);
        process.exit(2);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const started = Date.now();
  let client = null;
  let iterable;
  let documentsTotal = null;
  let scanMode = 'full';

  if (opts.input) {
    console.log(`Source : fichier ${opts.input}`);
    iterable = await fileIterable(opts.input);
  } else {
    console.log(`Source : ${opts.uri} — base « ${opts.db} », collection « ${opts.collection} »`);
    client = await openMongoConnection(opts.uri);
    const collection = client.db(opts.db).collection(opts.collection);
    documentsTotal = await collection.estimatedDocumentCount();
    scanMode = opts.sample > 0 ? `sample:${opts.sample}` : 'full';
    console.log(`Documents estimés : ${documentsTotal}`);
    iterable = mongoIterable(collection, opts);
  }

  const scanner = new Scanner({ maxDepth: opts.maxDepth, topValuesLimit: opts.valuesLimit });
  const stats = await scanner.run(iterable, (scanned, paths) => {
    console.log(`  … ${scanned.toLocaleString('fr-FR')} documents, ${paths} chemins découverts`);
  });
  const durationMs = Date.now() - started;

  const inventory = buildInventory(stats, {
    generatedAt: new Date().toISOString(),
    database: opts.input ? 'file' : opts.db,
    collection: opts.collection,
    scanMode,
    documentsScanned: scanner.docsScanned,
    documentsTotal,
    errors: scanner.errors,
    durationMs,
    tool: 'studium-dataquality@0.1.0',
  });

  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  fs.writeFileSync(opts.output, JSON.stringify(inventory, null, 2));

  // Tables de fréquences complètes, par chemin — consommées par la page Analyse.
  const generatedAt = new Date().toISOString();
  const valuesDir = opts.valuesDir || path.join(path.dirname(opts.output), 'values');
  const valuesWritten = dumpValues(stats, valuesDir, { generatedAt });
  const keep = new Set(
    stats.filter((s) => s.valueCounts.size > 0).map((s) => valueSlug(s.path))
  );
  const pruned = pruneValueFiles(valuesDir, keep);

  if (client) await client.close();

  const fieldCount = inventory.meta.fieldCount;
  console.log(
    `\nInventaire généré : ${opts.output}\n` +
      `  documents scannés : ${scanner.docsScanned.toLocaleString('fr-FR')}` +
      `  chemins : ${fieldCount}  catégories : ${inventory.categories.length}` +
      `  valeurs : ${valuesWritten} table(s) dans ${valuesDir}` +
      (pruned ? ` (${pruned} obsolète(s) supprimée(s))` : '') +
      `\n  durée : ${(durationMs / 1000).toFixed(1)} s`
  );
  if (scanner.errors > 0) {
    console.error(`  ⚠ ${scanner.errors} documents ignorés, première erreur : ${scanner.firstError}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('ERREUR :', err.message);
  process.exit(1);
});
