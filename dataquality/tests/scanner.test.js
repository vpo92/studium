import test from 'node:test';
import assert from 'node:assert/strict';
import { Scanner, typeOfValue } from '../src/scanner.js';
import { FIXTURES } from './fixtures.js';

test('typeOfValue classe les types JS et BSON', () => {
  assert.equal(typeOfValue('x'), 'string');
  assert.equal(typeOfValue(42), 'number');
  assert.equal(typeOfValue(true), 'boolean');
  assert.equal(typeOfValue(null), 'null');
  assert.equal(typeOfValue([1]), 'array');
  assert.equal(typeOfValue(new Date()), 'date');
  assert.equal(typeOfValue({ a: 1 }), 'object');
  assert.equal(typeOfValue({ _bsontype: 'ObjectId', toString: () => 'x' }), 'objectId');
  assert.equal(typeOfValue({ _bsontype: 'Long' }), 'long');
});

test('le scanner infère chemins, tableaux et occurrences', async () => {
  const scanner = new Scanner();
  await scanner.run(FIXTURES);
  const stats = scanner.getStats();
  const byPath = new Map(stats.map((s) => [s.path, s]));
  assert.equal(scanner.docsScanned, 3);

  const name = byPath.get('identity.name');
  assert.equal(name.count, 2);
  assert.deepEqual(name.types, [['array', 2]]);
  assert.equal(name.arrayLength.max, 1);
  assert.equal(name.arrayLength.empty, 0);

  const item = byPath.get('identity.name[]');
  assert.equal(item.kind, 'arrayItem');
  assert.equal(item.count, 2);
  assert.equal(item.parent, 'identity.name');

  const value = byPath.get('identity.name[].value');
  assert.equal(value.count, 2);
  assert.equal(value.types[0][0], 'string');
  assert.equal(value.valueCounts.size, 2);

  const status = byPath.get('identity.status');
  assert.equal(status.count, 2);
  assert.equal(status.arrayLength.empty, 1);
  const statusItems = byPath.get('identity.status[]');
  assert.equal(statusItems.count, 1, 'le seul item vient du doc A ; le tableau vide de B n’en ajoute aucun');

  assert.equal(byPath.get('origin.diocese[].value').count, 1, 'présent sur le seul doc avec origin');
  assert.equal(byPath.get('identity.gender[].value').valueCounts.size, 2);
});

test('les valeurs nulles et les types hétérogènes sont tracés', async () => {
  const scanner = new Scanner();
  await scanner.run(FIXTURES);
  const byPath = new Map(scanner.getStats().map((s) => [s.path, s]));
  const ref = byPath.get('reference');
  assert.equal(ref.count, 3);
  assert.equal(ref.nulls, 1);
  const typeNames = ref.types.map(([t]) => t);
  assert.ok(typeNames.includes('number') && typeNames.includes('null'));
});

test('les ObjectId sont profilés comme scalaires bson', async () => {
  const scanner = new Scanner();
  await scanner.run(FIXTURES);
  const id = scanner.getStats().find((s) => s.path === '_id');
  assert.equal(id.types[0][0], 'objectId');
  assert.equal(id.samples.length, 3);
});

test('la profondeur maximale tronque la descendance', async () => {
  const scanner = new Scanner({ maxDepth: 1 });
  await scanner.run([{ a: { b: { c: 1 } } }]);
  const byPath = new Map(scanner.getStats().map((s) => [s.path, s]));
  assert.equal(byPath.get('a').truncated, true);
  assert.ok(!byPath.has('a.b'));
});

test('un document invalide n’interrompt pas le scan', async () => {
  const scanner = new Scanner();
  await scanner.run([{ a: 1 }, null, { a: 2 }]);
  assert.equal(scanner.docsScanned, 3);
  assert.equal(scanner.errors, 1);
  assert.equal(scanner.getStats().find((s) => s.path === 'a').count, 2);
});

test('les valeurs distinctes sont bornées (mode approx)', async () => {
  const scanner = new Scanner({ topValuesLimit: 5 });
  const docs = Array.from({ length: 50 }, (_, i) => ({ x: `v${i}` }));
  await scanner.run(docs);
  const x = scanner.getStats().find((s) => s.path === 'x');
  assert.equal(x.valueCounts.size, 5);
  assert.equal(x.valuesApproximate, true);
  assert.equal(x.count, 50);
});
