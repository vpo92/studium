/**
 * Génère le modèle cible (`output/target-model.json`) à partir de
 * l'inventaire produit par « npm run extract ».
 *
 * Les règles de typage vivent dans `src/target.js` (versionnées, diffables) ;
 * ce binaire n'applique que la dérivation. Rejouer après chaque extraction.
 *
 *   node bin/build-target.js [--inventory f] [--output f]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTargetModel, withOverrides, withTypes } from '../src/target.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const INVENTORY_FILE = arg('inventory', path.join(ROOT, 'output', 'inventory.json'));
const OUTPUT_FILE = arg('output', path.join(ROOT, 'output', 'target-model.json'));
const OVERRIDES_FILE = arg('overrides', path.join(ROOT, 'output', 'target-overrides.json'));
const TYPES_FILE = arg('types', path.join(ROOT, 'output', 'target-types.json'));

if (!fs.existsSync(INVENTORY_FILE)) {
  console.error(`Inventaire introuvable : ${INVENTORY_FILE}\nLancer d'abord « npm run extract ».`);
  process.exit(1);
}

const inventory = JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8'));
let overrides = {};
if (fs.existsSync(OVERRIDES_FILE)) {
  overrides = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')).overrides || {};
}
// Registre local des types (page « Types cibles ») : fusionné comme au service,
// pour que l'artefact écrit reflète exactement le modèle servi.
let typesStore = { types: {}, removed: [] };
if (fs.existsSync(TYPES_FILE)) {
  const s = JSON.parse(fs.readFileSync(TYPES_FILE, 'utf8'));
  typesStore = { types: s.types || {}, removed: s.removed || [] };
}
const model0 = buildTargetModel(inventory);
model0.types = withTypes(model0.types, typesStore);
if (Object.keys(typesStore.types).length || typesStore.removed.length) {
  console.log(`Registre des types : ${Object.keys(typesStore.types).length} édition(s)/création(s), ${typesStore.removed.length} suppression(s) (target-types.json).`);
}
const model = Object.keys(overrides).length > 0 ? withOverrides(model0, overrides) : model0;

fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
fs.writeFileSync(OUTPUT_FILE, JSON.stringify(model, null, 1) + '\n');

const s = model.stats;
const fmt = (n) => Number(n).toLocaleString('fr-FR');
console.log(`Modèle cible écrit : ${OUTPUT_FILE}`);
console.log(`  feuilles typées : ${fmt(s.scalar)} · conteneurs agrégés : ${fmt(s.container)}`);
console.log('  par type cible :');
for (const [k, v] of Object.entries(s.byType).sort((a, b) => b[1] - a[1])) {
  console.log(`    ${k.padEnd(12)} ${fmt(v)}`);
}
console.log('  par sort :', Object.entries(s.bySort).map(([k, v]) => `${k} ${fmt(v)}`).join(' · '));
console.log('  statuts :', Object.entries(s.byStatus).map(([k, v]) => `${k} ${fmt(v)}`).join(' · '));
const edited = Object.values(model.fields).filter((f) => f.edited).length;
if (edited > 0) console.log(`  ✎ ${fmt(edited)} fiche(s) issues d'une édition manuelle (target-overrides.json).`);
if (s.arbitrer.length > 0) {
  console.log(`  ⚠ ${fmt(s.arbitrer.length)} chemin(s) à arbitrer (repli R3 ou statut explicite).`);
}
