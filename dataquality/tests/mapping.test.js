import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLieu } from '../src/mapping.js';

test('région seule → France (pays implicite) + région normalisée', () => {
  const r = mapLieu('Normandie');
  assert.equal(r.rendu, 'France / Normandie');
  assert.deepEqual(r.parts.map((p) => p.niveau), ['pays', 'région']);
});

test('« Île de France Paris » → France / Île-de-France / Paris', () => {
  const r = mapLieu('Île de France Paris');
  assert.equal(r.rendu, 'France / Île-de-France / Paris');
  assert.deepEqual(r.parts.map((p) => p.label), ['France', 'Île-de-France', 'Paris']);
});

test('hiérarchie étrangère déjà présente dans la valeur est conservée', () => {
  assert.equal(mapLieu('Italie Toscane Florence').rendu, 'Italie / Toscane / Florence');
  assert.equal(mapLieu('Pays Bas Hollande Delft').rendu, 'Pays-Bas / Hollande / Delft');
  assert.equal(mapLieu('Allemagne du Nord Lübeck').rendu, 'Saint-Empire / Allemagne du Nord / Lübeck');
});

test('pays seul sans région → un seul niveau', () => {
  assert.equal(mapLieu('Angleterre').rendu, 'Angleterre');
});

test('région historique à rattachement ambigu n’invente pas de pays', () => {
  assert.equal(mapLieu('Flandre Bruges').rendu, 'comté de Flandre / Flandre / Bruges');
});

test('toponymes multi-mots avec connecteurs', () => {
  assert.equal(mapLieu('Châlons en Champagne').rendu, 'France / Champagne / Châlons-en-Champagne');
  assert.equal(mapLieu('Semur en Auxois').rendu, 'France / Bourgogne (duché) / Semur-en-Auxois');
  assert.equal(mapLieu('Comté de Bourgogne Poligny').rendu, 'France / Comté de Bourgogne / Poligny');
});

test('écart source / référentiel signalé, assertion de la source conservée', () => {
  const r = mapLieu('Bourgogne Sens');
  assert.equal(r.rendu, 'France / Bourgogne (duché) / Sens');
  assert.equal(r.ecarts.length, 1);
  assert.match(r.ecarts[0], /Île-de-France/);
});

test('terme inconnu → non cartographié (reste en file d’enrichissement)', () => {
  assert.equal(mapLieu('Trifouillis les Ombrelles'), null);
  const r = mapLieu('Normandie Trifouillis');
  assert.equal(r.rendu, 'France / Normandie');
  assert.deepEqual(r.inconnues, ['Trifouillis']);
});

test('vide ou ponctuation seule → null', () => {
  assert.equal(mapLieu('?'), null);
  assert.equal(mapLieu('  '), null);
});
