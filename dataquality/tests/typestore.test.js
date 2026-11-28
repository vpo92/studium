import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeTypeKey,
  sanitizeTypeDef,
  withTypes,
  containersUsingType,
  SEMANTIC_TYPES,
} from '../src/target.js';

test('sanitizeTypeKey — clés sûres acceptées, farfelues rejetées', () => {
  assert.deepEqual(sanitizeTypeKey(' monnaie '), { ok: true, key: 'monnaie' });
  assert.equal(sanitizeTypeKey('a-b_2').ok, true);
  assert.equal(sanitizeTypeKey('x').ok, false, 'trop courte');
  assert.equal(sanitizeTypeKey('Lieu').ok, false, 'majuscule initiale');
  assert.equal(sanitizeTypeKey('2fr').ok, false, 'chiffre initial');
  assert.equal(sanitizeTypeKey('avec espace').ok, false);
  assert.equal(sanitizeTypeKey('a'.repeat(31)).ok, false, 'trop longue');
});

test('sanitizeTypeDef — création : nom et structure requis', () => {
  const good = sanitizeTypeDef({ label: 'Monnaie', structure: '{ montant, devise }' });
  assert.equal(good.ok, true);
  assert.equal(good.def.label, 'Monnaie');
  assert.equal(sanitizeTypeDef({ label: 'Monnaie' }).error.includes('structure'), true);
  assert.equal(sanitizeTypeDef({ structure: '{}' }).error.includes('nom'), true);
  assert.equal(sanitizeTypeDef({ label: '   ', structure: '{}' }).error.includes('nom'), true);
  assert.equal(sanitizeTypeDef({ normalisation: 'x'.repeat(2001) }).error.includes('normalisation'), true);
  assert.equal(sanitizeTypeDef({}).ok, false);
});

test('sanitizeTypeDef — patch : rubriques bornées, vides autorisés pour effacer', () => {
  const patch = sanitizeTypeDef({ label: '' }, { partial: true });
  assert.equal(patch.ok, true);
  assert.deepEqual(patch.def, { label: '' });
  assert.equal(sanitizeTypeDef({}, { partial: true }).ok, false, 'rien à enregistrer');
  assert.equal(sanitizeTypeDef({ machin: 'x' }, { partial: true }).ok, false, 'les clés inconnues sont ignorées');
  assert.equal(sanitizeTypeDef({ label: 'x'.repeat(61) }, { partial: true }).ok, false);
});

test('withTypes — le registre passe sur le code, removed masque', () => {
  const seed = { lieu: { label: 'Lieu' }, url: { label: 'URL' } };
  const out = withTypes(seed, { types: { monnaie: { label: 'Monnaie' } }, removed: ['url'] });
  assert.deepEqual(Object.keys(out).sort(), ['lieu', 'monnaie']);
  assert.equal(out.monnaie.key, 'monnaie', 'la clé est portée par la définition stockée');
  assert.equal(out.lieu, seed.lieu, 'un type intact vient tel quel du code');
  assert.deepEqual(Object.keys(withTypes(seed, {})), ['lieu', 'url'], 'un registre absent = code seul');
});

test('containersUsingType — audit du dictionnaire R1 pour la suppression', () => {
  const lieu = containersUsingType('lieu').map((c) => c.name);
  assert.ok(lieu.includes('birthPlace') && lieu.includes('diocese'));
  assert.ok(containersUsingType('identifiant').map((c) => c.name).includes('ISTC'));
  assert.deepEqual(containersUsingType('systeme'), [], 'aucun conteneur ne dérive vers les types hors périmètre');
  assert.deepEqual(containersUsingType('inexistant'), []);
});

test('chaque type du code porte désormais une description', () => {
  for (const [key, def] of Object.entries(SEMANTIC_TYPES)) {
    assert.ok(typeof def.description === 'string' && def.description.length > 0, `${key} sans description`);
  }
});
