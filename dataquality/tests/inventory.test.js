import test from 'node:test';
import assert from 'node:assert/strict';
import { Scanner } from '../src/scanner.js';
import { buildInventory } from '../src/inventory.js';
import { FIXTURES } from './fixtures.js';

async function inventory() {
  const scanner = new Scanner();
  const stats = await scanner.run(FIXTURES);
  return buildInventory(stats, {
    documentsScanned: scanner.docsScanned,
    database: 'test',
    collection: 'prosopography',
    scanMode: 'full',
    generatedAt: new Date(0).toISOString(),
  });
}

function findField(cat, name) {
  return cat.fields.find((f) => f.name === name);
}

test('les catégories métier suivent l’ordre du modèle, sans système ni import', async () => {
  const inv = await inventory();
  const keys = inv.categories.map((c) => c.key);
  assert.deepEqual(keys, ['identity', 'origin']);
  const roots = inv.categories.flatMap((c) => c.fields);
  assert.ok(!roots.some((f) => ['_id', 'reference'].includes(f.name)), 'les chemins système ne sont pas extraits');
});

test('l’arbre ne garde que les feuilles value et leurs conteneurs', async () => {
  const inv = await inventory();
  const identity = inv.categories.find((c) => c.key === 'identity').fields.find((f) => f.name === 'identity');
  const name = identity.children.find((c) => c.name === 'name');
  const nameItems = name.children.find((c) => c.name === 'name[]');
  assert.deepEqual(nameItems.children.map((c) => c.name), ['value'], 'ni meta, ni reference sous un item');
  const variantItems = identity.children.find((c) => c.name === 'nameVariant').children.find((c) => c.name === 'nameVariant[]');
  assert.deepEqual(variantItems.children.map((c) => c.name), ['value']);
  const value = nameItems.children.find((c) => c.name === 'value');
  assert.equal(value.occurrenceRate, 100, 'taux vs conteneur parent (items), pas vs documents');
});

test('la structure « Information » est détectée et propagée aux champs tableaux', async () => {
  const inv = await inventory();
  const identity = inv.categories.find((c) => c.key === 'identity').fields.find((f) => f.name === 'identity');
  const name = identity.children.find((c) => c.name === 'name');
  const nameItems = name.children.find((c) => c.name === 'name[]');
  assert.equal(nameItems.structure, 'Information');
  assert.equal(name.structure, 'Information', 'structure mirroir du champ vers ses items');
});

test('les sous-arbres sans feuille value sont élagués (extras, mystery)', async () => {
  const inv = await inventory();
  assert.ok(!inv.categories.some((c) => c.key === 'extras'), 'extras ne porte aucune feuille value');
  assert.ok(!inv.categories.some((c) => c.key === 'other'), 'mystery {from,to} est hors périmètre');
});

test('les taux de présence reflètent les documents', async () => {
  const inv = await inventory();
  const identity = inv.categories.find((c) => c.key === 'identity').fields.find((f) => f.name === 'identity');
  const originCat = inv.categories.find((c) => c.key === 'origin');
  assert.equal(identity.occurrenceRate, 66.67);
  assert.equal(originCat.documentsPresent, 1);
  assert.equal(originCat.fields[0].occurrenceRate, 33.33);
});

test('méta de l’inventaire : fieldCount = feuilles value + ancêtres', async () => {
  const inv = await inventory();
  assert.equal(inv.meta.documentsScanned, 3);
  // identity (1) + 5 champs × 3 nœuds + origin (1) + diocese (3) = 20
  assert.equal(inv.meta.fieldCount, 20);
});
