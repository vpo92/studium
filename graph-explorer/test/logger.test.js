import test from 'node:test';
import assert from 'node:assert/strict';

import { redactMongoUrl, sanitizeText, serializeError } from '../src/logger.js';

test('logger : masque les identifiants MongoDB', () => {
  assert.equal(
    redactMongoUrl('mongodb://user:secret@mongo:27017/studium'),
    'mongodb://user:***@mongo:27017/studium'
  );
  assert.equal(
    redactMongoUrl('mongodb+srv://user:secret@cluster.example/studium'),
    'mongodb+srv://user:***@cluster.example/studium'
  );
  assert.equal(redactMongoUrl(''), null);
  assert.equal(redactMongoUrl(null), null);
});

test('logger : nettoie les chaînes et sérialise les erreurs', () => {
  assert.equal(
    sanitizeText('Échec mongodb://user:secret@host/db injoignable'),
    'Échec mongodb://***@host/db injoignable'
  );
  const error = new Error('Connexion mongodb+srv://user:secret@host/db refusée');
  error.code = 'ECONNREFUSED';
  const serialized = serializeError(error);
  assert.equal(serialized.name, 'Error');
  assert.equal(serialized.code, 'ECONNREFUSED');
  assert.doesNotMatch(serialized.message, /secret/);
  assert.doesNotMatch(serialized.stack, /secret/);
});
