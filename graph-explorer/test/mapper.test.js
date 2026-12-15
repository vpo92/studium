import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGraph } from '../src/mapper/graph.js';
import { resolveGradeFromText, resolveRoleFromText } from '../src/mapper/taxonomies.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, '../fixtures');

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

test('fiche 487 : référence, noms et absence de statut mappé', () => {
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
  assert.equal(nodesOfType(graph, 'Rank').length, 0);
  assert.ok(nodeById(graph, 'role:etudiant'));
  assert.ok(nodeById(graph, 'role:maitre es arts'));
  assert.equal(nodeById(graph, 'factoid_type:statut'), undefined);
  assert.equal(factoidNodes(graph).some(node => /^Statut/.test(node.data.label)), false);

  const types = edgeTypes(graph);
  [
    'Main_name',
    'Named',
    'HasType',
    'HAS_PARTICIPATION',
    'PARTICIPATES_IN',
    'WITH_ROLE',
    'LinkedTo',
    'AttachedTo',
  ].forEach(type => assert.ok(types.has(type), `relation ${type} attendue`));

  // 487 ne possède pas datesOfLife : pas de fait « Décès ». Le fait
  // « Naissance » existe en revanche via origin.birthPlace.
  assert.equal(factoidNodes(graph).some(node => /Décès/.test(node.data.label)), false);
  assert.ok(nodeById(graph, 'factoid_type:naissance'));
  assert.equal(nodeById(graph, 'factoid_type:deces'), undefined);
});

test('fiche 50875 : dates de vie et deux instants', () => {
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
  assert.equal(birth.data.id, 'factoid:50875:naissance');
  assert.equal(birth.data.label, 'Naissance');

  assert.ok(nodeById(graph, 'instant:1245'));
  assert.ok(nodeById(graph, 'instant:1316'));
  assert.ok(nodeById(graph, 'factoid_type:naissance'));
  assert.ok(nodeById(graph, 'factoid_type:deces'));
  assert.equal(nodesOfType(graph, 'Rank').length, 0);
  assert.ok(nodeById(graph, 'role:etudiant'));
  assert.ok(nodeById(graph, 'role:bachelier forme'));
  assert.ok(nodeById(graph, 'role:maitre en theologie'));
  assert.equal(nodeById(graph, 'factoid_type:statut'), undefined);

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

test('fiche 1533 : un seul Factoid canonique Naissance (D23)', () => {
  const graph = buildGraph(loadFixture('1533'));

  const birth = nodeById(graph, 'factoid:1533:naissance');
  assert.ok(birth);
  assert.equal(birth.data.type, 'Factoid');
  assert.equal(birth.data.label, 'Naissance');
  assert.equal(
    birth.data.properties.description,
    'Naissance (1217) — Italie (Latium : Civita di Bagno-Regio)'
  );
  assert.equal(birth.data.properties.original_text, '?%1217 -1274% ; Italie (Latium : Civita=di=Bagno-Regio).');
  assert.equal(birth.data.properties.certainty, 'uncertain');

  const births = factoidNodes(graph)
    .filter(node => node.data.label === 'Naissance' || node.data.properties.description.startsWith('Naissance'));
  assert.equal(births.length, 1);

  const typeEdges = graph.edges.filter(edge =>
    edge.data.type === 'HasType'
    && edge.data.source === birth.data.id
    && edge.data.target === 'factoid_type:naissance'
  );
  assert.equal(typeEdges.length, 1);
  assert.equal(typeEdges[0].data.properties.certainty, 'uncertain');

  const participations = graph.edges.filter(edge =>
    edge.data.type === 'PARTICIPATES_IN' && edge.data.target === birth.data.id
  );
  assert.equal(participations.length, 1);
  const participate = nodeById(graph, `participate:${birth.data.id}`);
  assert.ok(participate);
  assert.equal(participate.data.properties.role, 'birthPlace');
  assert.equal(participate.data.properties.certainty, 'uncertain');

  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'OccuredAt'
    && edge.data.source === birth.data.id
    && edge.data.target === 'instant:1217'
    && edge.data.properties.certainty === 'uncertain'
  ));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceAt'
    && edge.data.source === birth.data.id
    && edge.data.target === 'place:civita di bagno regio'
    && edge.data.properties.certainty === 'certain'
  ));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceIn'
    && edge.data.source === birth.data.id
    && edge.data.target === 'zone:italie'
  ));

  // Le décès reste un fait distinct.
  const death = factoidNodes(graph)
    .find(node => node.data.properties.description.startsWith('Décès'));
  assert.ok(death);
  assert.equal(graph.edges.some(edge =>
    edge.data.type === 'HasType'
    && edge.data.source === death.data.id
    && edge.data.target === 'factoid_type:deces'
  ), true);
});

test('fiche 487 : origin et professionalCareer', () => {
  const graph = buildGraph(loadFixture('487'));

  assert.ok(nodeByLabel(graph, 'Zone', 'Normandie'));
  assert.ok(nodeByLabel(graph, 'Zone', 'Avranches'));
  assert.ok(nodeByLabel(graph, 'Place', 'Ville-Dieu'));
  assert.ok(nodeByLabel(graph, 'Place', 'Paris'));

  const originBirth = factoidNodes(graph)
    .find(node => node.data.properties.description.includes('Normandie'));
  assert.ok(originBirth);
  assert.equal(originBirth.data.label, 'Naissance');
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
  assert.ok(nodeById(graph, 'interval:1200:1225'));
  assert.equal(nodeById(graph, 'interval:1200:1225').data.properties.begin, 1200);
  assert.equal(nodeById(graph, 'interval:1200:1225').data.properties.finish, 1225);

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
  assert.ok(nodeById(graph, 'interval:1271:1277'));
  assert.ok(nodeById(graph, 'interval:1285:1291'));
  assert.ok(nodeById(graph, 'instant:1286'));
  assert.ok(nodeById(graph, 'instant:1308'));
  assert.ok(nodeById(graph, 'instant:1310'));
  assert.ok(nodeById(graph, 'interval:1311:1312'));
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

test('fiche 487 : curriculum, grades et rôles (university ignoré)', () => {
  const graph = buildGraph(loadFixture('487'));

  assert.equal(nodeById(graph, 'factoid_type:etudes_universitaires'), undefined);
  assert.equal(nodeById(graph, 'factoid_type:grade'), undefined);
  assert.ok(nodeById(graph, 'role:enseignant'));
  assert.ok(nodeById(graph, 'role:etudiant'));
  assert.ok(nodeById(graph, 'role:maitre es arts'));
  assert.ok(nodeById(graph, 'place:paris'));

  assert.equal(
    factoidNodes(graph).some(node => node.data.properties.description === 'Paris vers 1180-1225'),
    false
  );
  assert.equal(nodeById(graph, 'interval:1180:1225'), undefined);
  assert.equal(nodeById(graph, 'moral_entity:universite de paris'), undefined);
  const etudiant = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Étudiant ès arts (Paris)');
  assert.ok(etudiant);
  assert.equal(
    graph.edges.some(edge =>
      edge.data.type === 'WITH_ROLE' && edge.data.source === etudiant.data.id
    ),
    false
  );
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'WITH_RANK'
    && edge.data.source === etudiant.data.id
    && edge.data.target === 'role:etudiant'
  ));

  const master = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Maître ès arts (Paris)');
  assert.ok(master);
  assert.equal(
    graph.edges.some(edge => edge.data.type === 'HasType' && edge.data.source === master.data.id),
    false
  );
  assert.ok(graph.edges.some(edge => edge.data.type === 'ReferTo' && edge.data.source === master.data.id));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceAt'
    && edge.data.source === master.data.id
    && edge.data.target === 'place:paris'
  ));

  const participation = graph.edges
    .find(edge => edge.data.type === 'PARTICIPATES_IN' && edge.data.target === master.data.id);
  assert.ok(participation);
  assert.equal(
    graph.edges.some(edge =>
      edge.data.type === 'WITH_ROLE' && edge.data.source === master.data.id
    ),
    false
  );
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'WITH_RANK'
    && edge.data.source === master.data.id
    && edge.data.target === 'role:maitre es arts'
  ));
  assert.equal(
    graph.edges.some(edge =>
      edge.data.type === 'WITH_ROLE'
      && edge.data.source.startsWith('participate:')
    ),
    false
  );
  assert.equal(
    graph.edges.some(edge =>
      edge.data.type === 'WITH_RANK'
      && edge.data.source.startsWith('role:')
    ),
    false
  );
});

test('fiche 1533 : préuniversitaire, collège et grades', () => {
  const graph = buildGraph(loadFixture('1533'));

  const preUniversity = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Couvent (franciscain) de Bagnoreggio');
  assert.ok(preUniversity);
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'HasType'
    && edge.data.source === preUniversity.data.id
    && edge.data.target === 'factoid_type:formation_prescolaire_universitaire'
  ));
  assert.ok(graph.edges.some(edge => edge.data.type === 'hasRoleIn' && edge.data.source === preUniversity.data.id));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceAt'
    && edge.data.source === preUniversity.data.id
    && edge.data.target === 'place:bagnoreggio'
  ));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'locatedIn'
    && edge.data.source.includes('moral_entity:couvent franciscain de bagnoreggio')
    && edge.data.target === 'place:bagnoreggio'
  ));
  assert.ok(nodeById(graph, 'role:ecolier'));
  const preUniversityParticipation = graph.edges
    .find(edge => edge.data.type === 'PARTICIPATES_IN' && edge.data.target === preUniversity.data.id);
  assert.ok(preUniversityParticipation);
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'WITH_ROLE'
    && edge.data.source === preUniversity.data.id
    && edge.data.target === 'role:ecolier'
  ));
  assert.equal(
    graph.warnings.some(warning => warning.field === 'preUniversity' && warning.code === 'taxonomy_reject'),
    false
  );

  const college = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Couvent (franciscain) de Paris (Cordeliers)');
  assert.ok(college);
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'belongedTo'
    && edge.data.source === college.data.id
    && edge.data.target === 'moral_entity:couvent franciscain de paris cordeliers'
  ));
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'locatedIn'
    && edge.data.source === 'moral_entity:couvent franciscain de paris cordeliers'
    && edge.data.target === 'place:paris'
  ));

  assert.equal(nodeById(graph, 'role:enseignant'), undefined);
  ['role:bachelier en theologie', 'role:maitre en theologie', 'role:maitre es arts']
    .forEach(id => assert.ok(nodeById(graph, id), `grade ${id} attendu`));
  assert.ok(nodeByLabel(graph, 'Person', 'Alexandre de HALES'));
});

test('fiche 385 : grades et collège (university ignoré)', () => {
  const graph = buildGraph(loadFixture('385'));

  assert.equal(nodeById(graph, 'factoid_type:etudes_universitaires'), undefined);
  assert.equal(nodeById(graph, 'interval:1222:1223'), undefined);
  assert.equal(nodeById(graph, 'moral_entity:universite de padoue'), undefined);
  assert.ok(nodeById(graph, 'place:padoue'));

  const grade = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Étudiant ès arts (Padoue)');
  assert.ok(grade);
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'TookPlaceAt'
    && edge.data.source === grade.data.id
    && edge.data.target === 'place:padoue'
  ));

  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'belongedTo'
    && edge.data.target === 'moral_entity:couvent dominicain de paris jacobins'
  ));
  assert.equal(nodeById(graph, 'role:enseignant'), undefined);
  ['role:etudiant', 'role:bachelier en theologie', 'role:maitre en theologie']
    .forEach(id => assert.ok(nodeById(graph, id), `grade ${id} attendu`));
});

test('curriculum.university ignoré : aucun Factoid, Role, institution, lieu ni avertissement', () => {
  const entries = [
    {
      value: 'Paris vers %1180-1225%.',
      meta: {
        dates: [{ type: 'INTERVAL', startDate: { type: 'SIMPLE', date: 1180 }, endDate: { type: 'SIMPLE', date: 1225 } }],
        places: ['Paris'],
      },
    },
    {
      value: 'Paris (Nation Anglo-allemande) %1363-1382% ;',
      meta: { places: ['Paris'], institutions: ['Anglo-allemande)'] },
    },
    {
      value: 'Paris au couvent (dominicain) de Paris (Saint-Jacques) %1246-1248% ;',
      meta: { places: ['Paris'], institutions: ['Paris'] },
    },
    {
      value: 'Vézelay 1300',
      meta: {},
    },
  ];

  entries.forEach((entry, index) => {
    const graph = buildGraph({
      _id: `test-id-${index}`,
      reference: `99998${index}`,
      title: 'Test',
      identity: { name: [{ value: 'Test ÉTUDIANT' }] },
      curriculum: { university: [entry] },
      origin: {},
      professionalCareer: {},
    });

    assert.equal(factoidNodes(graph).length, 0);
    assert.equal(nodesOfType(graph, 'Role').length, 0);
    assert.equal(nodesOfType(graph, 'Rank').length, 0);
    assert.equal(nodesOfType(graph, 'MoralEntity').length, 0);
    assert.equal(nodesOfType(graph, 'Place').length, 0);
    assert.equal(nodeById(graph, 'factoid_type:etudes_universitaires'), undefined);
    assert.equal(graph.warnings.some(warning => warning.code === 'unknown_university'), false);
    assert.deepEqual(graph.warnings, []);
  });
});

test('collegeFundations : rôle fondateur et institution fondée', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999993',
    title: 'Test fondation',
    identity: { name: [{ value: 'Test FONDATEUR' }] },
    curriculum: {
      collegeFundations: [{
        value: 'Fondation du collège de Bourgogne',
        meta: {
          dates: [{ type: 'SIMPLE', date: 1300 }],
          institutions: ['Collège de Bourgogne'],
        },
      }],
    },
  });

  assert.ok(nodeById(graph, 'factoid_type:fondation_college'));
  assert.ok(nodeById(graph, 'instant:1300'));
  assert.ok(nodeByLabel(graph, 'Role', 'fondateur'));
  assert.ok(graph.edges.some(edge => edge.data.type === 'hasRoleIn'));
});

test('Grades : Factoid → Role(grade) directement par WITH_RANK, sans nœud Rank', () => {
  ['487', '1533', '50875', '385'].forEach(reference => {
    const graph = buildGraph(loadFixture(reference));
    const roleEdges = graph.edges.filter(edge => edge.data.type === 'WITH_ROLE');
    assert.ok(roleEdges.length > 0, `relations rôle attendues pour ${reference}`);
    roleEdges.forEach(edge => {
      assert.ok(edge.data.source.startsWith('factoid:'), `source Factoid attendue: ${edge.data.source}`);
      const source = nodeById(graph, edge.data.source);
      assert.equal(source.data.type, 'Factoid');
      const target = nodeById(graph, edge.data.target);
      assert.equal(target.data.type, 'Role');
    });
    assert.equal(
      graph.edges.some(edge =>
        edge.data.type === 'WITH_ROLE'
        && edge.data.source.startsWith('participate:')
      ),
      false
    );
    assert.equal(
      graph.edges.some(edge =>
        edge.data.type === 'WITH_ROLE'
        && edge.data.source.includes(':curriculum:grades:')
      ),
      false
    );

    const gradeEdges = graph.edges.filter(edge => edge.data.type === 'WITH_RANK');
    assert.ok(gradeEdges.length > 0, `grades attendus pour ${reference}`);
    gradeEdges.forEach(edge => {
      const source = nodeById(graph, edge.data.source);
      const target = nodeById(graph, edge.data.target);
      assert.equal(source.data.type, 'Factoid');
      assert.ok(edge.data.source.includes(':curriculum:grades:'));
      assert.equal(target.data.type, 'Role');
      assert.notEqual(target.data.id, 'role:enseignant');
    });
    assert.equal(
      graph.edges.some(edge =>
        edge.data.type === 'WITH_RANK' && edge.data.source.startsWith('role:')
      ),
      false
    );
    assert.equal(nodesOfType(graph, 'Rank').length, 0);
    assert.equal(nodeById(graph, 'factoid_type:grade'), undefined);
    assert.equal(
      graph.edges.some(edge =>
        edge.data.type === 'HasType'
        && edge.data.source.includes(':curriculum:grades:')
      ),
      false
    );
  });
});

test('fiche 55654 : Bachelier en droit relié directement à Role(bachelier)', () => {
  const graph = buildGraph({
    _id: 'test-55654',
    reference: '55654',
    title: 'THEOBALDUS Rozé',
    identity: { name: [{ value: 'THEOBALDUS Rozé' }] },
    curriculum: { grades: [{ value: 'Bachelier en droit', meta: {} }] },
  });

  const grade = factoidNodes(graph)
    .find(node => node.data.properties.description === 'Bachelier en droit');
  assert.ok(grade);
  assert.equal(nodeById(graph, 'role:enseignant'), undefined);
  assert.equal(nodeById(graph, 'role:bachelier')?.data.type, 'Role');
  assert.ok(graph.edges.some(edge =>
    edge.data.type === 'WITH_RANK'
    && edge.data.source === grade.data.id
    && edge.data.target === 'role:bachelier'
  ));
  assert.equal(
    graph.edges.some(edge =>
      edge.data.type === 'WITH_ROLE' && edge.data.source === grade.data.id
    ),
    false
  );
  assert.equal(nodesOfType(graph, 'Rank').length, 0);
});

test('extraction de rôle ou grade : termes T3 fusionnés et lieux entre parenthèses', () => {
  assert.equal(resolveRoleFromText('Étudiant ès arts (Paris)')?.term, 'étudiant');
  assert.equal(resolveRoleFromText('Bachelier (biblique) en théologie (Paris)')?.term, 'bachelier biblique');
  assert.equal(resolveRoleFromText('Maître ès arts (Paris)')?.term, 'maître ès arts');
  assert.equal(resolveRoleFromText('Docteur en médecine (Montpellier)')?.term, 'docteur en médecine');
  assert.equal(resolveRoleFromText('Statut totalement inconnu'), null);
  assert.equal(resolveRoleFromText('Étudiant ès arts (Paris)')?.id, 'role:etudiant');

  assert.equal(resolveGradeFromText('Étudiant ès arts (Paris)')?.term, 'étudiant');
  assert.equal(resolveGradeFromText('Étudiant ès arts (Paris)')?.id, 'role:etudiant');
  assert.equal(resolveGradeFromText('Bachelier (biblique) en théologie (Paris)')?.term, 'bachelier biblique');
  assert.equal(resolveGradeFromText('Maître ès arts (Paris)')?.term, 'maître ès arts');
  assert.equal(resolveGradeFromText('Bachelier=formé en théologie (Paris)')?.term, 'bachelier formé');
  assert.equal(resolveGradeFromText('Docteur en médecine (Montpellier)')?.term, 'docteur en médecine');
  assert.equal(resolveGradeFromText('Enseignant les arts à Paris'), null);
});

test('extraction de rôle : pas de faux positif au milieu d’une phrase', () => {
  assert.equal(resolveRoleFromText('Il effectue des missions pour le Pape en Flandres'), null);
  assert.equal(resolveRoleFromText("Maître d'école à Avranches").label, "maître d'école");
  assert.equal(resolveRoleFromText('Paris (Faculté de Théologie : maître-régent au couvent)').label, 'maître régent');
});

test('identity.status ignoré : aucun Factoid, Role ni avertissement', () => {
  ['Chanoine', 'Maître', 'Statut totalement inconnu'].forEach((value, index) => {
    const graph = buildGraph({
      _id: `test-id-${index}`,
      reference: `99999${index}`,
      title: 'Test',
      identity: {
        name: [{ value: 'Test PERSON' }],
        status: [{ value }],
      },
    });

    assert.equal(factoidNodes(graph).length, 0);
    assert.equal(nodesOfType(graph, 'Role').length, 0);
    assert.equal(nodesOfType(graph, 'Rank').length, 0);
    assert.equal(nodeById(graph, 'factoid_type:statut'), undefined);
    assert.equal(graph.warnings.some(warning => warning.code === 'unknown_status'), false);
  });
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

test('T10 : NEAR, BEFORE, AFTER et qualificatifs d’intervalle', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999996',
    title: 'Test temporalité',
    identity: { name: [{ value: 'Test TEMPOREL' }] },
    professionalCareer: {
      universityFunction: [
        { value: 'Lecteur à Paris', meta: { dates: [{ type: 'NEAR', date: 1265 }] } },
        { value: 'Lecteur à Rome', meta: { dates: [{ type: 'BEFORE', date: 1278 }] } },
        { value: 'Lecteur à Lyon', meta: { dates: [{ type: 'AFTER', date: 1280 }] } },
        { value: 'Lecteur à Reims (vers 1270)', meta: { dates: [{ type: 'SIMPLE', date: 1270 }] } },
        {
          value: 'Lecteur à Bologne',
          meta: {
            dates: [{
              type: 'INTERVAL',
              startDate: { type: 'BEFORE', date: 1268 },
              endDate: { type: 'AFTER', date: 1270 },
            }],
          },
        },
      ],
    },
  });

  assert.ok(nodeById(graph, 'instant:1265'));
  assert.ok(nodeById(graph, 'instant:1278'));
  assert.ok(nodeById(graph, 'instant:1280'));
  assert.ok(nodeById(graph, 'instant:1270'));
  assert.ok(nodeById(graph, 'interval:1268:1270'));

  const byTarget = target => graph.edges.find(edge =>
    edge.data.type === 'OccuredAt' && edge.data.target === target
  );
  assert.equal(byTarget('instant:1265').data.properties.datingType, 'approximatif');
  assert.equal(byTarget('instant:1278').data.properties.datingType, 'ante');
  assert.equal(byTarget('instant:1280').data.properties.datingType, 'post');
  assert.equal(byTarget('instant:1270').data.properties.datingType, 'approximatif');
  assert.equal(byTarget('interval:1268:1270').data.properties.beginDatingType, 'ante');
  assert.equal(byTarget('interval:1268:1270').data.properties.finishDatingType, 'post');
});

test('T10 : intervalles ouverts et date non interprétable', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999995',
    title: 'Test intervalles ouverts',
    identity: { name: [{ value: 'Test OUVERT' }] },
    professionalCareer: {
      universityFunction: [
        {
          value: 'Fonction à partir de 1252',
          meta: {
            dates: [{
              type: 'INTERVAL',
              startDate: { type: 'SIMPLE', date: 1252 },
              endDate: null,
            }],
          },
        },
        {
          value: 'Fonction jusqu’en 1300',
          meta: {
            dates: [{
              type: 'INTERVAL',
              startDate: null,
              endDate: { type: 'SIMPLE', date: 1300 },
            }],
          },
        },
        {
          value: 'Fonction sans date exploitable',
          meta: { dates: [{ type: 'SIMPLE', date: 'inconnue' }] },
        },
      ],
    },
  });

  const openEnd = nodeById(graph, 'interval:1252:open');
  assert.ok(openEnd);
  assert.equal(openEnd.data.properties.finish, undefined);
  assert.equal(openEnd.data.properties.open_end, true);

  const openStart = nodeById(graph, 'interval:open:1300');
  assert.ok(openStart);
  assert.equal(openStart.data.properties.begin, undefined);
  assert.equal(openStart.data.properties.open_start, true);

  assert.ok(graph.warnings.some(warning => warning.code === 'ambiguous_date'));
});

test('datesOfLife : qualificatifs des deux extrémités', () => {
  const graph = buildGraph({
    _id: 'test-id',
    reference: '999994',
    title: 'Test dates de vie',
    identity: {
      name: [{ value: 'Test VIE' }],
      datesOfLife: [{
        value: 'vers 1200-1250',
        meta: {
          dates: [{
            type: 'INTERVAL',
            startDate: { type: 'NEAR', date: 1200 },
            endDate: { type: 'AFTER', date: 1250 },
          }],
        },
      }],
    },
  });

  const birth = factoidNodes(graph)
    .find(node => node.data.properties.description.startsWith('Naissance'));
  const death = factoidNodes(graph)
    .find(node => node.data.properties.description.startsWith('Décès'));
  assert.ok(birth);
  assert.ok(death);

  const edgeFor = factoid => graph.edges.find(edge =>
    edge.data.type === 'OccuredAt' && edge.data.source === factoid.data.id
  );
  assert.equal(edgeFor(birth).data.properties.datingType, 'approximatif');
  assert.equal(edgeFor(death).data.properties.datingType, 'post');
  assert.equal(nodesOfType(graph, 'TimeInterval').length, 0);
});

test('vecteur 385 : les dates professionnelles en intervalle deviennent TimeInterval', () => {
  const graph = buildGraph(loadFixture('385'));
  assert.ok(nodeById(graph, 'interval:1268:1269'));
  assert.ok(nodeById(graph, 'interval:1242:1248'));
  assert.ok(nodeById(graph, 'instant:1248'));
  assert.ok(nodeById(graph, 'instant:1256'));
  assert.equal(nodesOfType(graph, 'TimeInterval').length >= 5, true);
});
