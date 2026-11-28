import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveFiche, buildTargetModel, CONTAINERS, SEMANTIC_TYPES } from '../src/target.js';

/** Feuille `value` (seule forme que l'extraction simplifiée produit). */
const leaf = (path, name = 'value', samples = []) => ({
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

test('.value d’un lieu racine → lieu, règle R1 (dictionnaire des conteneurs)', () => {
  const f = deriveFiche(leaf('origin.birthPlace[].value', 'value', ['Normandie ?', 'Chartres, France ;']));
  assert.equal(f.type, 'lieu');
  assert.equal(f.rule, 'R1:birthPlace');
  assert.equal(f.sort, 'transformer');
  assert.equal(f.status, 'proposé');
  assert.equal(f.cardinalite, 'plusieurs par conteneur');
  assert.ok(f.note.includes('GeoNames'));
});

test('.value unique par notice (racine) → cardinalité simple', () => {
  const f = deriveFiche(leaf('identity.shortDescription.value'));
  assert.equal(f.type, 'texte');
  assert.equal(f.cardinalite, 'unique par notice');
});

test('alias de conteneurs tracé dans la règle (française → versionLangue)', () => {
  const f = deriveFiche(leaf('textualProduction.history.opus[].versions[].française[].value'));
  assert.equal(f.type, 'oeuvre');
  assert.equal(f.rule, 'R1:française→versionLangue');
});

test('conteneurs ambigus explicites → statut « à arbitrer »', () => {
  assert.equal(deriveFiche(leaf('curriculum.preUniversity[].value')).status, 'à arbitrer');
  assert.equal(deriveFiche(leaf('textualProduction.science.opus[].undefined[].value')).status, 'à arbitrer');
});

test('conteneurs de langue inconnus sous versions[] → version d’œuvre à arbitrer (R2)', () => {
  const f = deriveFiche(leaf('textualProduction.science.opus[].versions[].espagnole[].value'));
  assert.equal(f.type, 'oeuvre');
  assert.equal(f.rule, 'R2:espagnole→versionLangue');
  assert.equal(f.status, 'à arbitrer');
});

test('chemin inconnu → repli R3 texte + à arbitrer', () => {
  const f = deriveFiche(leaf('quelquePart.novelField[].value'));
  assert.equal(f.rule, 'R3:fallback');
  assert.equal(f.type, 'texte');
  assert.equal(f.status, 'à arbitrer');
});

test('satellites et chemins système ne dérivent plus de fiche dédiée', () => {
  // L'extraction ne les produit plus ; s'ils réapparaissaient, ils tombent en repli.
  for (const path of ['origin.birthPlace[].comment', 'identity.name[].meta.names[]', 'X.meta.dates[].date']) {
    const name = path.split('.').pop();
    assert.equal(deriveFiche(leaf(path, name)).rule, 'R3:fallback', `${path} n'est plus couvert par R2/R3 historique`);
  }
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
