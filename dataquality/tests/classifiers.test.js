import test from 'node:test';
import assert from 'node:assert/strict';
import { detectStructure, categoryFor, CATEGORIES } from '../src/classifiers.js';

test('detectStructure reconnaît ProsopographyInformation', () => {
  assert.equal(detectStructure('name[]', ['value', 'meta']), 'ProsopographyInformation');
  assert.equal(detectStructure('diocese[]', ['value', 'meta', 'reference']), 'ProsopographyInformation');
});

test('detectStructure reconnaît SimpleInformation', () => {
  assert.equal(detectStructure('x', ['value']), 'SimpleInformation');
  assert.equal(detectStructure('x', ['value', 'certain', 'comment', 'link']), 'SimpleInformation');
});

test('detectStructure reconnaît les plages et dates', () => {
  assert.equal(detectStructure('mystery', ['from', 'to']), 'RangeInformation');
  assert.equal(detectStructure('dates[]', ['type', 'startDate', 'endDate']), 'DateInformation');
});

test('detectStructure reconnaît MetaInformation', () => {
  assert.equal(detectStructure('meta', ['names', 'dates', 'places']), 'MetaInformation');
  assert.equal(detectStructure('meta', ['value', 'names']), null, 'un meta avec value reste une information');
});

test('detectStructure refuse les objets non conformes', () => {
  assert.equal(detectStructure('x', ['value', 'trucEnPlus']), null);
  assert.equal(detectStructure('curriculum', ['university', 'grades']), null);
});

test('categoryFor regroupe les clés de premier niveau', () => {
  assert.equal(categoryFor('identity').label, 'Identité');
  assert.equal(categoryFor('_id').key, 'system');
  assert.equal(categoryFor('reference').key, 'system');
  assert.equal(categoryFor('title').key, 'meta');
  assert.equal(categoryFor('quelqueChoseInconnu').key, 'other');
});

test('toutes les clés réelles connues sont catégorisées', () => {
  const realKeys = ['_id', 'reference', 'identity', 'origin', 'curriculum', 'ecclesiasticalCareer', 'bibliography', 'title', 'link', 'extras', 'raw',
    'relationalInsertion', 'professionalCareer', 'politicalCareer', 'textualProduction', 'travels', 'assets', 'commissions', 'otherActivities', 'distinctiveSign', 'orality'];
  for (const k of realKeys) {
    assert.notEqual(categoryFor(k).key, 'other', `${k} devrait avoir une catégorie dédiée`);
  }
  assert.ok(CATEGORIES.length >= 9);
});
