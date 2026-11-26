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

test('les catégories suivent l’ordre du modèle', async () => {
  const inv = await inventory();
  const keys = inv.categories.map((c) => c.key);
  assert.deepEqual(keys, ['system', 'identity', 'origin', 'extras', 'other']);
  assert.equal(findField(inv.categories[0], '_id').path, '_id');
  assert.equal(findField(inv.categories[0], 'reference').path, 'reference');
  assert.equal(findField(inv.categories.find((c) => c.key === 'other'), 'mystery').path, 'mystery');
});

test('les structures sont détectées et propagées aux champs tableaux', async () => {
  const inv = await inventory();
  const identity = inv.categories.find((c) => c.key === 'identity').fields.find((f) => f.name === 'identity');
  const name = identity.children.find((c) => c.name === 'name');
  const nameItems = name.children.find((c) => c.name === 'name[]');
  assert.equal(nameItems.structure, 'ProsopographyInformation');
  assert.equal(name.structure, 'ProsopographyInformation', 'structure mirroir du champ vers ses items');
  const variantItems = identity.children.find((c) => c.name === 'nameVariant').children.find((c) => c.name === 'nameVariant[]');
  assert.equal(variantItems.children.find((c) => c.name === 'meta').structure, 'MetaInformation');
  const value = nameItems.children.find((c) => c.name === 'value');
  assert.equal(value.occurrenceRate, 100, 'taux vs conteneur parent (items), pas vs documents');
});

test('les taux de présence reflètent les documents', async () => {
  const inv = await inventory();
  const identity = inv.categories.find((c) => c.key === 'identity').fields.find((f) => f.name === 'identity');
  const originCat = inv.categories.find((c) => c.key === 'origin');
  assert.equal(identity.occurrenceRate, 66.67);
  assert.equal(originCat.documentsPresent, 1);
  assert.equal(originCat.fields[0].occurrenceRate, 33.33);
});

test('laRangeInformation du champ mystère est annotée', async () => {
  const inv = await inventory();
  const mystery = inv.categories.find((c) => c.key === 'other').fields.find((f) => f.name === 'mystery');
  assert.equal(mystery.structure, 'RangeInformation');
  assert.deepEqual(
    mystery.children.map((c) => c.name).sort(),
    ['from', 'to']
  );
});

test('méta de l’inventaire', async () => {
  const inv = await inventory();
  assert.equal(inv.meta.documentsScanned, 3);
  assert.ok(inv.meta.fieldCount > 10);
});
