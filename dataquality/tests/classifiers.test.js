import test from 'node:test';
import assert from 'node:assert/strict';
import { detectStructure, categoryFor, CATEGORIES, STRUCTURE_DESCRIPTIONS } from '../src/classifiers.js';

test('detectStructure reconnaît le conteneur « Information » à sa feuille value', () => {
  assert.equal(detectStructure('name[]', ['value']), 'Information');
  assert.equal(detectStructure('diocese[]', ['value', 'comment']), 'Information');
});

test('detectStructure refuse les objets sans feuille value', () => {
  assert.equal(detectStructure('curriculum', ['university', 'grades']), null);
  assert.equal(detectStructure('meta', ['names', 'dates', 'places']), null, 'un meta sans value n’est plus une structure');
  assert.equal(detectStructure('mystery', ['from', 'to']), null);
});

test('une seule structure est documentée (modèle simplifié)', () => {
  assert.deepEqual(Object.keys(STRUCTURE_DESCRIPTIONS), ['Information']);
});

test('categoryFor regroupe les clés de premier niveau métier', () => {
  assert.equal(categoryFor('identity').label, 'Identité');
  assert.equal(categoryFor('origin').label, 'Origines & ancrage parisien');
  assert.equal(categoryFor('quelqueChoseInconnu').key, 'other');
});

test('les champs hors périmètre (système, import, rabats) ne sont plus catégorisés', () => {
  // Ils ne sont plus extraits du tout : s’ils apparaissaient, ce serait un signal.
  for (const k of ['_id', 'reference', 'title', 'link', 'raw']) {
    assert.equal(categoryFor(k).key, 'other', `${k} ne doit plus avoir de catégorie dédiée`);
  }
});

test('toutes les clés métier réelles sont catégorisées', () => {
  const realKeys = ['identity', 'origin', 'curriculum', 'ecclesiasticalCareer', 'bibliography', 'extras',
    'relationalInsertion', 'professionalCareer', 'politicalCareer', 'textualProduction', 'travels', 'assets',
    'commissions', 'otherActivities', 'distinctiveSign', 'orality'];
  for (const k of realKeys) {
    assert.notEqual(categoryFor(k).key, 'other', `${k} devrait avoir une catégorie dédiée`);
  }
  assert.ok(CATEGORIES.length >= 9);
});
