import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeValue, stripPunctuation, groupValues } from '../src/analysis.js';

test('normalizeValue nettoie casse, accents et ponctuation', () => {
  assert.equal(normalizeValue('Normandie ?'), 'normandie');
  assert.equal(normalizeValue('Normandie ;'), 'normandie');
  assert.equal(normalizeValue('Île-de-France ?'), 'ile de france');
  assert.equal(normalizeValue('  Anjou-Maine.  '), 'anjou maine');
  assert.equal(normalizeValue('Saint-Sulpice'), 'saint sulpice');
  assert.equal(normalizeValue('$Michel CARNIFICIS$'), 'michel carnificis');
  assert.equal(normalizeValue('?'), '');
});

test('stripPunctuation retire la ponctuation en conservant casse et accents', () => {
  assert.equal(stripPunctuation('Normandie ?'), 'Normandie');
  assert.equal(stripPunctuation('  Normandie ;  '), 'Normandie');
  assert.equal(stripPunctuation('Île-de-France (Paris) ;'), 'Île de France Paris');
  assert.equal(stripPunctuation('$Ada de STUPIS$'), 'Ada de STUPIS');
  assert.equal(stripPunctuation('? ;'), '');
});

test('groupValues fusionne les variantes nettoyées', () => {
  const { summary, groups } = groupValues([
    ['Normandie ?', 1658],
    ['Normandie ;', 235],
    ['Normandie', 42],
    ['Picardie ?', 790],
  ]);
  assert.equal(summary.distinctRaw, 4);
  assert.equal(summary.distinctNormalized, 2);
  assert.equal(summary.distinctMerged, 2);
  assert.equal(summary.cleanedAway, 2);
  assert.equal(summary.reorderedAway, 0);
  assert.equal(summary.proposedGroups, 1);
  assert.equal(groups.length, 1);
  const g = groups[0];
  assert.equal(g.canonical, 'Normandie');
  assert.equal(g.source, 'Normandie ?');
  assert.equal(g.normalized, 'normandie');
  assert.equal(g.variants.length, 3);
  assert.equal(g.total, 1658 + 235 + 42);
  assert.deepEqual(g.variants.map((v) => v.count), [1658, 235, 42]);
});

test('groupValues rapproche aussi les valeurs de même contenu, ordre des mots différent', () => {
  const { summary, groups } = groupValues([
    ['Chartres, France', 30],
    ['France, Chartres', 7],
    ['Paris', 100],
  ]);
  assert.equal(summary.distinctRaw, 3);
  assert.equal(summary.distinctNormalized, 3);
  assert.equal(summary.distinctMerged, 2);
  assert.equal(summary.reorderedAway, 1);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].reordered, true);
  assert.equal(groups[0].canonical, 'Chartres France');
  assert.equal(groups[0].source, 'Chartres, France');
  assert.deepEqual(groups[0].normalizedForms, ['chartres france', 'france chartres']);
});

test('les valeurs de ponctuation seule deviennent un groupe « vide » signalé', () => {
  const { summary, groups } = groupValues([
    ['?', 5],
    [';', 2],
    ['Sens', 50],
  ]);
  assert.equal(summary.emptyAfterCleaning, 7);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].canonical, '');
  assert.equal(groups[0].canonicalEmpty, true);
  assert.equal(groups[0].normalized, '');
  assert.equal(groups[0].total, 7);
});

test('aucune valeur = sommaire à zéro, pas de groupe', () => {
  const { summary, groups } = groupValues([]);
  assert.deepEqual(groups, []);
  assert.equal(summary.distinctRaw, 0);
  assert.equal(summary.reductionPct, 0);
});

test('un champ propre produit zéro regroupement', () => {
  const { summary, groups } = groupValues([
    ['Sens', 10],
    ['Paris', 20],
  ]);
  assert.equal(groups.length, 0);
  assert.equal(summary.distinctMerged, 2);
  assert.equal(summary.noPunctuation, 2);
  assert.equal(summary.singletons, 2);
});
