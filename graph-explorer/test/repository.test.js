import test from 'node:test';
import assert from 'node:assert/strict';

process.env.LOG_LEVEL = 'silent';

import { loadFiche, RepositoryError } from '../src/ficheRepository.js';

test('chargement d\'une fixture locale', async () => {
  const loaded = await loadFiche('487', { source: 'fixtures' });
  assert.equal(loaded.source, 'fixture');
  assert.equal(String(loaded.fiche.reference), '487');
  assert.match(loaded.sourceLabel, /487\.json$/);
});

test('référence inconnue en mode fixtures', async () => {
  await assert.rejects(
    () => loadFiche('000000', { source: 'fixtures' }),
    error => error instanceof RepositoryError && error.status === 404
  );
});

test('référence invalide', async () => {
  await assert.rejects(
    () => loadFiche('../487', { source: 'fixtures' }),
    error => error instanceof RepositoryError && error.status === 400
  );
});

test('référence vide', async () => {
  await assert.rejects(
    () => loadFiche('', { source: 'fixtures' }),
    error => error instanceof RepositoryError && error.status === 400
  );
});
