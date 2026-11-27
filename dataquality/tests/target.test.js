import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveFiche, buildTargetModel, CONTAINERS, SEMANTIC_TYPES } from '../src/target.js';

const leaf = (path, name, samples = []) => ({
  path,
  name,
  occurrences: 100,
  occurrenceRate: 50,
  distinct: 40,
  valuesApproximate: false,
  types: [{ type: 'string', count: 100, pct: 100 }],
  topValues: samples.map((value, i) => ({ value, count: 10 - i })),
  samples,
  children: [],
});

const SORTS = new Set(['conserver', 'transformer', 'restructurer', 'fusionner', 'abandonner']);

test('.value d’un lieu racine → lieu, règle R4', () => {
  const f = deriveFiche(leaf('origin.birthPlace[].value', 'value', ['Normandie ?', 'Chartres, France ;']));
  assert.equal(f.type, 'lieu');
  assert.equal(f.rule, 'R4:birthPlace');
  assert.equal(f.sort, 'transformer');
  assert.equal(f.status, 'proposé');
  assert.equal(f.cardinalite, 'plusieurs par conteneur');
  assert.ok(f.note.includes('GeoNames'));
});

test('satellites sous .meta. → index typés et dates', () => {
  assert.equal(deriveFiche(leaf('origin.birthPlace[].meta.places[]', 'places[]')).type, 'lieu');
  assert.equal(deriveFiche(leaf('identity.name[].meta.names[]', 'names[]')).type, 'personne');
  assert.equal(deriveFiche(leaf('identity.name[].meta.institutions[]', 'institutions[]')).type, 'institution');
  assert.equal(deriveFiche(leaf('identity.name[].meta.titles[]', 'titles[]')).type, 'oeuvre');
  assert.equal(deriveFiche(leaf('X.meta.dates[].date', 'date')).type, 'date');
  assert.equal(deriveFiche(leaf('X.meta.dates[].type', 'type')).type, 'vocabulaire');
  assert.equal(deriveFiche(leaf('X.meta.dates[].type', 'type')).rule, 'R2:dates.type');
  assert.equal(deriveFiche(leaf('X.meta.cotes[]', 'cotes[]')).type, 'identifiant');
});

test('satellites de conteneur : comment, reference, mainTitle, flags', () => {
  assert.equal(deriveFiche(leaf('origin.birthPlace[].comment', 'comment')).type, 'texte');
  assert.equal(deriveFiche(leaf('origin.birthPlace[].reference[]', 'reference[]')).type, 'source');
  assert.equal(deriveFiche(leaf('curriculum.grades[].opus[].mainTitle', 'mainTitle')).type, 'oeuvre');
  assert.equal(deriveFiche(leaf('X.meta.isComment', 'isComment')).type, 'booleen');
});

test('chemins système : _id, reference, title, link, raw', () => {
  assert.equal(deriveFiche(leaf('_id', '_id')).type, 'systeme');
  assert.equal(deriveFiche(leaf('raw[]', '[]')).type, 'abandon');
  assert.equal(deriveFiche(leaf('raw[]', '[]')).sort, 'abandonner');
  const ref = deriveFiche(leaf('reference', 'reference', ['16225', 'ADA de Stupis']));
  assert.equal(ref.type, 'identifiant');
  assert.equal(ref.status, 'à arbitrer'); // mélange matricules + noms
  assert.equal(deriveFiche(leaf('link', 'link')).type, 'url');
});

test('conteneurs ambigus explicites → statut « à arbitrer »', () => {
  assert.equal(deriveFiche(leaf('curriculum.preUniversity[].value', 'value')).status, 'à arbitrer');
  assert.equal(deriveFiche(leaf('textualProduction.science.opus[].undefined[].value', 'value')).status, 'à arbitrer');
});

test('conteneurs de langue sous versions[] → version d’œuvre à arbitrer', () => {
  const f = deriveFiche(leaf('textualProduction.science.opus[].versions[].espagnole[].value', 'value'));
  assert.equal(f.type, 'oeuvre');
  assert.match(f.rule, /→versionLangue$/);
  assert.equal(f.status, 'à arbitrer');
});

test('chemin inconnu → repli R5 texte + à arbitrer', () => {
  const f = deriveFiche(leaf('quelquePart.novelField[].value', 'value'));
  assert.equal(f.rule, 'R5:fallback');
  assert.equal(f.type, 'texte');
  assert.equal(f.status, 'à arbitrer');
});

test('signaux dataquality calculés depuis l’inventaire', () => {
  const model = buildTargetModel({
    meta: { generatedAt: 'x', documentsScanned: 1, fieldCount: 1 },
    categories: [
      {
        key: 'origin',
        fields: [
          leaf('origin.birthPlace[].value', 'value', ['Normandie ;', 'Paris %1400%', 'Rouen ?']),
        ],
      },
    ],
  });
  const f = model.fields['origin.birthPlace[].value'];
  assert.equal(f.type, 'lieu');
  assert.ok(f.signals.inlineMarkers, 'le marqueur %date% doit être détecté');
  assert.ok(f.signals.punctuationNoise, 'ponctuation de saisie majoritaire dans le top');
  assert.equal(model.stats.byType.lieu, 1);
});

test('buildTargetModel agrège les conteneurs (règle AGG)', () => {
  const model = buildTargetModel({
    meta: { generatedAt: 'x', documentsScanned: 1, fieldCount: 2 },
    categories: [
      {
        key: 'origin',
        fields: [
          {
            ...leaf('origin.birthPlace', 'birthPlace'),
            types: [{ type: 'object', count: 5, pct: 100 }],
            children: [leaf('origin.birthPlace[].value', 'value', ['Normandie'])],
          },
        ],
      },
    ],
  });
  const agg = model.fields['origin.birthPlace'];
  assert.equal(agg.rule, 'AGG');
  assert.equal(agg.type, 'lieu');
  assert.equal(agg.leaves, 1);
});

test('fusion d’overrides : patch borné, marque edited, retour à la règle possible', async () => {
  const { withOverrides } = await import('../src/target.js');
  const base = buildTargetModel({
    meta: { generatedAt: 'x', documentsScanned: 1, fieldCount: 2 },
    categories: [{ key: 'origin', fields: [leaf('origin.birthPlace[].value', 'value', ['Normandie'])] }],
  });
  assert.equal(base.fields['origin.birthPlace[].value'].type, 'lieu');

  const merged = withOverrides(base, { 'origin.birthPlace[].value': { type: 'institution', status: 'validé', note: 'arbitre' } });
  assert.equal(merged.fields['origin.birthPlace[].value'].type, 'institution');
  assert.equal(merged.fields['origin.birthPlace[].value'].status, 'validé');
  assert.equal(merged.fields['origin.birthPlace[].value'].edited, true);
  assert.ok(merged.base['origin.birthPlace[].value'], 'la fiche d’origine est conservée pour le reset');
  assert.equal(merged.stats.byType.institution, 1);
  assert.equal(merged.stats.byType.lieu, undefined);
});

test('sanitizeTargetPatch rejette un type ou un sort inconnu', async () => {
  const { sanitizeTargetPatch } = await import('../src/target.js');
  assert.equal(sanitizeTargetPatch({ type: 'lieu' }).ok, true);
  assert.equal(sanitizeTargetPatch({ type: 'machin' }).ok, false);
  assert.equal(sanitizeTargetPatch({ sort: 'invente' }).ok, false);
  assert.equal(sanitizeTargetPatch({ status: 'bidon' }).ok, false);
  assert.equal(sanitizeTargetPatch({}).ok, false);
});

test('cohérence de la typologie : chaque conteneur typé référence un type connu', () => {
  for (const [k, f] of Object.entries(CONTAINERS)) {
    assert.ok(SEMANTIC_TYPES[f.type], `conteneur ${k} → type inconnu ${f.type}`);
    assert.ok(f.sort === undefined || SORTS.has(f.sort), `conteneur ${k} → sort inconnu ${f.sort}`);
    assert.ok(f.note, `conteneur ${k} sans note`);
  }
});
