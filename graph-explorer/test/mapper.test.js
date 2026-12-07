import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGraph } from '../src/mapper/graph.js';
import { resolveRoleFromText } from '../src/mapper/taxonomies.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, '../../neo4j');

function loadFixture(reference) {
  return JSON.parse(fs.readFileSync(path.join(fixturesDir, `${reference}.json`), 'utf8'));
}

function nodeById(graph, id) {
  return graph.nodes.find(node => node.data.id === id);
}

function nodesOfType(graph, type) {
  return graph.nodes.filter(node => node.data.type === type);
}

function nodeByLabel(graph, type, label) {
  return graph.nodes.find(node => node.data.type === type && node.data.label === label);
}

function edgeTypes(graph) {
  return new Set(graph.edges.map(edge => edge.data.type));
}

function factoidNodes(graph) {
  return nodesOfType(graph, 'Factoid');
}

test('fiche 487 : référence, noms et statut', () => {
  const graph = buildGraph(loadFixture('487'));

  const person = nodeById(graph, 'physical_person:487');
  assert.ok(person);
  assert.equal(person.data.type, 'PhysicalPerson');
  assert.equal(person.data.properties.reference, '487');
  assert.equal(person.data.properties.name, 'ALEXANDER de Villa Dei');
  assert.equal(person.data.properties.genre, 'M');
  assert.equal(person.data.properties.activityPeriod, '1190-1240');
  assert.equal(person.data.properties.activityMediane, 1215);
  assert.equal(person.data.properties.mongo_ids.length, 1);

  // R3 : les deux variantes sont conservées, même si l'une se normalise
  // comme le nom principal.
  assert.equal(nodesOfType(graph, 'Name').length, 3);
  assert.ok(nodeById(graph, 'document:fiche:487'));
  assert.ok(nodeById(graph, 'document_type:fiche'));
  assert.ok(nodeById(graph, 'rank:maitre'));
  assert.ok(nodeById(graph, 'factoid_type:statut'));

  const types = edgeTypes(graph);
  [
    'Main_name',
    'Named',
    'HasType',
    'HAS_PARTICIPATION',
    'PARTICIPATES_IN',
    'WITH_RANK',
    'LinkedTo',
    'AttachedTo',
  ].forEach(type => assert.ok(types.has(type), `relation ${type} attendue`));

  // 487 ne possède pas datesOfLife : pas de fait « Décès ». Le fait
  // « Naissance » existe en revanche via origin.birthPlace.
  assert.equal(factoidNodes(graph).some(node => /Décès/.test(node.data.label)), false);
  assert.ok(nodeById(graph, 'factoid_type:naissance'));
  assert.equal(nodeById(graph, 'factoid_type:deces'), undefined);
});

test('fiche 50875 : dates de vie, deux instants et statut', () => {
  const graph = buildGraph(loadFixture('50875'));

  const person = nodeById(graph, 'physical_person:50875');
  assert.equal(person.data.properties.name, 'AEGIDIUS Romanus');
  assert.equal(person.data.properties.activityPeriod, '1265-1316');
  assert.equal(person.data.properties.activityMediane, 1291);

  const factoids = factoidNodes(graph);
  const birth = factoids.find(node => node.data.properties.description.startsWith('Naissance'));
  const death = factoids.find(node => node.data.properties.description.startsWith('Décès'));
  assert.ok(birth);
  assert.ok(death);

  assert.ok(nodeById(graph, 'instant:1245'));
  assert.ok(nodeById(graph, 'instant:1316'));
  assert.ok(nodeById(graph, 'factoid_type:naissance'));
  assert.ok(nodeById(graph, 'factoid_type:deces'));
  assert.ok(nodeById(graph, 'rank:maitre'));

  const lifeFactoidIds = new Set([birth.data.id, death.data.id]);
  const lifeOccurredAt = graph.edges.filter(edge =>
    edge.data.type === 'OccuredAt' && lifeFactoidIds.has(edge.data.source)
  );
  assert.equal(lifeOccurredAt.length, 2);
});

test('fiche 385 : une seule année de datesOfLife interprétée comme décès', () => {
  const graph = buildGraph(loadFixture('385'));
  assert.ok(nodeById(graph, 'instant:1280'));

  const factoids = factoidNodes(graph);
  assert.equal(factoids.some(node => node.data.properties.description.startsWith('Naissance')), false);
  const death = factoids.find(node => node.data.properties.description.startsWith('Décès'));
  assert.ok(death);
  assert.equal(death.data.properties.certainty, 'certain');
});

test('fiche 1533 : dates de vie et certitude incertaine', () => {
  const graph = buildGraph(loadFixture('1533'));
  assert.ok(nodeById(graph, 'instant:1217'));
  assert.ok(nodeById(graph, 'instant:1274'));

  const factoids = factoidNodes(graph);
  const lifeFactoids = factoids.filter(node => /Naissance|Décès/.test(node.data.properties.description));
  assert.equal(lifeFactoids.length, 2);
  lifeFactoids.forEach(node => {
    assert.equal(node.data.properties.certainty, 'uncertain');
  });
});

test('fiche 487 : origin et professionalCareer', () => {
  const graph = buildGraph(loadFixture('487'));

  assert.ok(nodeByLabel(graph, 'Zone', 'Normandie'));
  assert.ok(nodeByLabel(graph, 'Zone', 'Avranches'));
  assert.ok(nodeByLabel(graph, 'Place', 'Ville-Dieu'));
  assert.ok(nodeByLabel(graph, 'Place', 'Paris'));

  const originBirth = factoidNodes(graph)
    .find(node => node.data.label.includes('Normandie'));
  assert.ok(originBirth);
  assert.equal(originBirth.data.properties.certainty, 'certain');

  const diocese = factoidNodes(graph)
    .find(node => node.data.label.includes('Avranches'));
  assert.ok(diocese);
  assert.equal(diocese.data.properties.certainty, 'uncertain');

  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceIn' && edge.data.target === 'zone:avranches'
  ));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'isLocated' && edge.data.target === 'zone:avranches'
  ));
  assert.ok(graph.edges.some(edge => edge.data.type === 'ReferTo'));

  assert.ok(nodeByLabel(graph, 'Role', "maître d'école"));
  assert.ok(nodeByLabel(graph, 'Role', 'enseignant'));
  assert.ok(nodeByLabel(graph, 'Person', 'IVO'));
  assert.ok(nodeByLabel(graph, 'Person', 'RODOLPHE'));
  assert.ok(nodeById(graph, 'instant:1200'));
  assert.ok(nodeById(graph, 'instant:1225'));

  const sourceDocuments = nodesOfType(graph, 'Document')
    .filter(node => node.data.properties.doc_type === 'SOURCE');
  assert.ok(sourceDocuments.length >= 2);
});

test('fiche 385 : lieux, diocèse et absence de faux rôle « pape »', () => {
  const graph = buildGraph(loadFixture('385'));

  assert.ok(nodeByLabel(graph, 'Zone', 'Allemagne'));
  assert.ok(nodeByLabel(graph, 'Zone', 'Augsbourg'));
  assert.ok(nodeByLabel(graph, 'Place', 'Lavingen'));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'isLocated'
    && edge.data.source.includes('lavingen')
    && edge.data.target === 'zone:augsbourg'
  ));

  assert.ok(nodeByLabel(graph, 'Role', 'lecteur'));
  assert.equal(nodeByLabel(graph, 'Role', 'pape'), undefined);

  // « Lyon » est une ville, saisie dans meta.institutions : elle doit être
  // reclassée en Place, pas en MoralEntity.
  assert.ok(nodeByLabel(graph, 'Place', 'Lyon'));
  assert.equal(nodeByLabel(graph, 'MoralEntity', 'Lyon'), undefined);
  assert.ok(graph.warnings.some(warning => warning.code === 'institution_reclassified_as_place'));

  const representation = factoidNodes(graph)
    .filter(node => node.data.label.includes('mission') || node.data.label.includes('Concile'));
  assert.ok(representation.length >= 2);
});

test('fiche 50875 : origin, précepteur et fonctions universitaires', () => {
  const graph = buildGraph(loadFixture('50875'));

  assert.ok(nodeByLabel(graph, 'Zone', 'Italie'));
  assert.ok(nodeByLabel(graph, 'Zone', 'Rome'));
  assert.ok(nodeByLabel(graph, 'Place', 'Paris'));

  const preceptor = factoidNodes(graph)
    .find(node => node.data.label.includes('Précepteur'));
  assert.ok(preceptor);
  assert.equal(preceptor.data.properties.certainty, 'uncertain');
  assert.ok(preceptor.data.properties.problem);
  assert.ok(nodeByLabel(graph, 'Role', 'précepteur'));
  assert.ok(nodeByLabel(graph, 'Person', 'PHILIPPE IV le Bel'));
  assert.equal(nodeByLabel(graph, 'Person', 'Aegidius ROMANUS'), undefined);

  assert.ok(nodeByLabel(graph, 'Role', 'lecteur'));
  assert.ok(nodeByLabel(graph, 'Role', 'maître régent'));
  assert.ok(nodeById(graph, 'instant:1271'));
  assert.ok(nodeById(graph, 'instant:1277'));
  assert.ok(nodeById(graph, 'instant:1285'));
  assert.ok(nodeById(graph, 'instant:1291'));
  assert.ok(graph.edges.some(edge => edge.data.type === 'ReferTo'));
});

test('origin.movesInOutParis : mobilité et personne citée', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999997',
    title: 'Test',
    identity: { name: [{ value: 'Test PERSON' }] },
    origin: {
      movesInOutParis: [{
        value: 'Il se rend à Paris pour rencontrer $CLÉMENT VII$.',
        meta: { names: ['CLÉMENT VII'] },
      }],
    },
  });

  assert.ok(nodeById(graph, 'factoid_type:mobilite'));
  assert.ok(nodeByLabel(graph, 'Person', 'CLÉMENT VII'));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'LinkedTo' && edge.data.properties.link_type === 'mention'
  ));
});

test('extraction de rôle : pas de faux positif au milieu d’une phrase', () => {
  assert.equal(resolveRoleFromText('Il effectue des missions pour le Pape en Flandres'), null);
  assert.equal(resolveRoleFromText("Maître d'école à Avranches").label, "maître d'école");
  assert.equal(resolveRoleFromText('Paris (Faculté de Théologie : maître-régent au couvent)').label, 'maître régent');
});

test('statut T3 : création d\'un Role', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999998',
    title: 'Test',
    identity: {
      name: [{ value: 'Test PERSON' }],
      status: [{ value: 'Chanoine' }],
    },
  });

  assert.ok(nodeById(graph, 'role:chanoine'));
  assert.equal(nodesOfType(graph, 'Rank').length, 0);
  assert.ok(graph.edges.some(edge => edge.data.type === 'WITH_ROLE'));
});

test('statut inconnu : pas de nœud Role/Rank et avertissement', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999999',
    title: 'Test',
    identity: {
      name: [{ value: 'Test PERSON' }],
      status: [{ value: 'Statut totalement inconnu' }],
    },
  });

  assert.equal(nodesOfType(graph, 'Rank').length, 0);
  assert.equal(nodesOfType(graph, 'Role').length, 0);
  assert.ok(graph.warnings.some(warning => warning.code === 'unknown_status'));
});

test('conversion déterministe', () => {
  const fiche = loadFixture('50875');
  assert.deepEqual(buildGraph(fiche), buildGraph(fiche));
});

test('toutes les relations pointent vers des nœuds existants', () => {
  const graph = buildGraph(loadFixture('50875'));
  const ids = new Set(graph.nodes.map(node => node.data.id));
  graph.edges.forEach(edge => {
    assert.ok(ids.has(edge.data.source), `source absente: ${edge.data.source}`);
    assert.ok(ids.has(edge.data.target), `cible absente: ${edge.data.target}`);
  });
  assert.equal(graph.warnings.some(warning => warning.code.startsWith('missing_')), false);
});
