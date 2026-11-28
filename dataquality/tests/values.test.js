import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Scanner } from '../src/scanner.js';
import { dumpValues, readValues, valueSlug, pruneValueFiles } from '../src/values.js';

function tmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `dq-values-${name}-`));
}

test('valueSlug est sûr et sans collision', () => {
  const a = valueSlug('origin.birthPlace[].value');
  const b = valueSlug('origin.birthPlace_value');
  assert.match(a, /^origin_birthPlace_value__[0-9a-f]{8}$/);
  assert.notEqual(a, b);
  assert.doesNotMatch(a, /[^A-Za-z0-9_]/);
});

test('dumpValues écrit une table de fréquences par feuille value, rien d’autre', async () => {
  const docs = [];
  for (let i = 0; i < 40; i++) {
    docs.push({ origin: { birthPlace: [{ value: i % 2 ? 'Normandie ?' : 'Normandie ;', comment: 'note' }] } });
  }
  docs.push({ origin: { birthPlace: [{ value: 'Sens' }] }, reference: 1796 });
  docs.push({ curriculum: { university: [{ value: 'Paris' }] } });

  const scanner = new Scanner();
  const stats = await scanner.run(docs);
  const dir = tmpDir('dump');
  const written = dumpValues(stats, dir, { generatedAt: '2026-11-27T00:00:00.000Z' });

  assert.equal(written, 2); // birthPlace[].value et university[].value — ni `comment`, ni `reference`
  const found = readValues(dir, 'origin.birthPlace[].value');
  assert.ok(found);
  assert.equal(found.data.path, 'origin.birthPlace[].value');
  assert.equal(found.data.approximate, false);
  assert.equal(found.data.distinct, 3);
  assert.equal(found.data.occurrences, 41);
  assert.deepEqual(found.data.values, [
    ['Normandie ;', 20],
    ['Normandie ?', 20],
    ['Sens', 1],
  ]);
  assert.equal(readValues(dir, 'n.existe.pas'), null);
  assert.equal(readValues(dir, 'origin.birthPlace[].comment'), null, 'les satellites n’ont pas de table');

  const stats2 = await new Scanner().run(docs);
  const keep = new Set(stats2.filter((s) => s.valueCounts.size > 0).map((s) => valueSlug(s.path)));
  keep.delete(valueSlug('curriculum.university[].value'));
  assert.equal(pruneValueFiles(dir, keep), 1);
  assert.equal(readValues(dir, 'curriculum.university[].value'), null);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('le plafond de valeurs distinctes est configurable', async () => {
  const docs = Array.from({ length: 60 }, (_, i) => ({ x: { value: `v${i}` } }));
  const scanner = new Scanner({ topValuesLimit: 10 });
  await scanner.run(docs);
  const x = scanner.getStats().find((s) => s.path === 'x.value');
  assert.equal(x.valueCounts.size, 10);
  assert.equal(x.valuesApproximate, true);
});
