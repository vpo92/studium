import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('API : charger et convertir une fiche en mode fixtures', async t => {
  process.env.FICHE_SOURCE = 'fixtures';
  process.env.LOG_LEVEL = 'silent';

  // Les écritures de taxonomies sont isolées dans un répertoire temporaire.
  const resources = fileURLToPath(new URL('../src/mapper/resources/', import.meta.url));
  const taxonomyDir = await mkdtemp(path.join(os.tmpdir(), 'studium-taxonomies-'));
  await copyFile(
    path.join(resources, 'taxonomies.json'),
    path.join(taxonomyDir, 'taxonomies.json')
  );
  await copyFile(
    path.join(resources, 'geo-classification.json'),
    path.join(taxonomyDir, 'geo-classification.json')
  );
  await copyFile(
    path.join(resources, 'universities.json'),
    path.join(taxonomyDir, 'universities.json')
  );
  process.env.TAXONOMY_DATA_DIR = taxonomyDir;

  const { createApp } = await import('../src/app.js');
  const { closeMongo } = await import('../src/ficheRepository.js');
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await closeMongo();
    await rm(taxonomyDir, { recursive: true, force: true });
  });

  const pageResponse = await fetch(`${base}/`);
  assert.equal(pageResponse.status, 200);
  const page = await pageResponse.text();
  assert.match(page, /href="styles\.css"/);
  assert.match(page, /src="app\.js"/);
  assert.doesNotMatch(page, /href="\/styles\.css"/);
  assert.doesNotMatch(page, /src="\/app\.js"/);

  const appJsResponse = await fetch(`${base}/app.js`);
  assert.equal(appJsResponse.status, 200);
  const appJs = await appJsResponse.text();
  assert.match(appJs, /api\/references/);
  assert.match(appJs, /api\/convert/);

  const vendorResponse = await fetch(`${base}/vendor/cytoscape.min.js`);
  assert.equal(vendorResponse.status, 200);
  assert.ok((await vendorResponse.text()).length > 1000);

  const healthResponse = await fetch(`${base}/api/health`);
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.status, 'ok');
  assert.deepEqual(health.scope, ['reference', 'identity', 'curriculum', 'origin', 'professionalCareer']);

  const ficheResponse = await fetch(`${base}/api/references/487`);
  assert.equal(ficheResponse.status, 200);
  const loaded = await ficheResponse.json();
  assert.equal(loaded.reference, '487');
  assert.equal(loaded.sections.length, 5);
  assert.deepEqual(
    loaded.sections.map(section => section.key),
    ['reference', 'identity', 'curriculum', 'origin', 'professionalCareer']
  );
  assert.equal(loaded.sections[1].value.name[0].value, 'ALEXANDER de Villa Dei');
  assert.ok(loaded.sections[2].value.university.length >= 1);
  assert.equal(loaded.sections[3].value.birthPlace[0].value, 'Normandie (Ville-Dieu).');
  assert.ok(loaded.sections[4].value.universityFunction.length >= 1);

  const convertResponse = await fetch(`${base}/api/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference: '487' }),
  });
  assert.equal(convertResponse.status, 200);
  const converted = await convertResponse.json();
  assert.equal(converted.reference, '487');
  assert.ok(converted.graph.nodes.length > 0);
  assert.ok(converted.graph.edges.length > 0);
  assert.ok(converted.graph.nodes.some(node => node.data.id === 'physical_person:487'));
  assert.ok(converted.graph.nodes.some(node => node.data.id === 'interval:1200:1225'));
  assert.equal(converted.graph.nodes.some(node => node.data.id === 'factoid_type:etudes_universitaires'), false);
  assert.equal(converted.graph.nodes.some(node => node.data.id === 'factoid_type:grade'), false);
  const birthFactoid = converted.graph.nodes.find(node =>
    node.data.type === 'Factoid'
    && node.data.properties.description.includes('Normandie')
  );
  assert.ok(birthFactoid);
  assert.equal(birthFactoid.data.label, 'Naissance');
  // `enseignant` reste présent via professionalCareer (R36 ne crée pas de Role générique).
  assert.ok(converted.graph.nodes.some(node =>
    node.data.type === 'Role'
    && node.data.id === 'role:enseignant'
    && node.data.properties.role_description === 'enseignant'
  ));
  assert.ok(converted.graph.nodes.some(node =>
    node.data.type === 'Role'
    && node.data.id === 'role:etudiant'
    && node.data.properties.role_description === 'étudiant'
  ));
  assert.ok(converted.graph.nodes.some(node =>
    node.data.type === 'Role'
    && node.data.id === 'role:maitre es arts'
  ));
  assert.equal(converted.graph.nodes.some(node => node.data.type === 'Rank'), false);
  const etudiantGradeFactoid = converted.graph.nodes.find(node =>
    node.data.type === 'Factoid'
    && node.data.properties.description === 'Étudiant ès arts (Paris)'
  );
  assert.ok(etudiantGradeFactoid);
  assert.ok(converted.graph.edges.some(edge =>
    edge.data.type === 'WITH_RANK'
    && edge.data.source === etudiantGradeFactoid.data.id
    && edge.data.target === 'role:etudiant'
  ));
  assert.equal(
    converted.graph.edges.some(edge =>
      edge.data.type === 'WITH_ROLE'
      && edge.data.source === etudiantGradeFactoid.data.id
    ),
    false
  );
  assert.equal(
    converted.graph.edges.some(edge =>
      edge.data.type === 'WITH_RANK'
      && edge.data.source.startsWith('role:')
    ),
    false
  );
  assert.ok(converted.graph.nodes.some(node =>
    node.data.type === 'RoleGroup' && node.data.id === 'role_group:universite'
  ));
  assert.ok(converted.graph.edges.some(edge =>
    edge.data.type === 'SUBCLASS_OF'
    && edge.data.target === 'role_group:universite'
  ));
  assert.ok(converted.graph.edges.some(edge => edge.data.type === 'Main_name'));

  const missingResponse = await fetch(`${base}/api/references/000000`);
  assert.equal(missingResponse.status, 404);

  const taxonomyPageResponse = await fetch(`${base}/taxonomies.html`);
  assert.equal(taxonomyPageResponse.status, 200);
  const taxonomyPage = await taxonomyPageResponse.text();
  assert.match(taxonomyPage, /href="styles\.css"/);
  assert.match(taxonomyPage, /href="taxonomies\.css"/);
  assert.match(taxonomyPage, /src="taxonomies\.js"/);
  assert.match(taxonomyPage, /id="hierarchy-panel"/);
  assert.doesNotMatch(taxonomyPage, /taxonomy-graph/);
  assert.match(taxonomyPage, /href="\.\/"/);
  assert.doesNotMatch(taxonomyPage, /(?:href|src)="\//);

  const taxonomyJsResponse = await fetch(`${base}/taxonomies.js`);
  assert.equal(taxonomyJsResponse.status, 200);
  assert.match(await taxonomyJsResponse.text(), /api\/taxonomies/);

  const taxonomiesResponse = await fetch(`${base}/api/taxonomies`);
  assert.equal(taxonomiesResponse.status, 200);
  const taxonomies = await taxonomiesResponse.json();
  assert.deepEqual(
    taxonomies.taxonomies.map(item => item.key),
    ['roles', 'datingTypes', 'precisions', 'granularities', 'zones', 'cities']
  );
  assert.ok(taxonomies.taxonomies.find(item => item.key === 'roles').terms.includes('lecteur'));
  assert.ok(taxonomies.taxonomies.find(item => item.key === 'zones').terms.includes('normandie'));
  assert.ok(taxonomies.taxonomies.find(item => item.key === 'cities').terms.includes('lyon'));
  const datingTypes = taxonomies.taxonomies.find(item => item.key === 'datingTypes');
  assert.ok(datingTypes.terms.includes('exact'));
  assert.equal(datingTypes.aliases.SIMPLE, 'exact');
  assert.equal(datingTypes.aliases.NEAR, 'approximatif');

  const invalidTaxonomyResponse = await fetch(`${base}/api/taxonomies/roles`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: ['lecteur', 'lecteur'], aliases: {} }),
  });
  assert.equal(invalidTaxonomyResponse.status, 400);
  assert.match((await invalidTaxonomyResponse.json()).message, /doublon/i);

  const invalidT10Response = await fetch(`${base}/api/taxonomies/datingTypes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      terms: ['exact', 'approximatif', 'post'],
      aliases: { SIMPLE: 'exact', NEAR: 'approximatif', AFTER: 'post' },
    }),
  });
  assert.equal(invalidT10Response.status, 400);
  assert.match((await invalidT10Response.json()).message, /BEFORE/);

  const afterInvalidT10 = await (await fetch(`${base}/api/taxonomies`)).json();
  assert.deepEqual(
    afterInvalidT10.taxonomies.find(item => item.key === 'datingTypes').terms,
    datingTypes.terms
  );

  const roles = taxonomies.taxonomies.find(item => item.key === 'roles');
  assert.ok(Array.isArray(roles.nodes));
  assert.ok(roles.terms.includes('maître ès arts'));
  assert.ok(roles.terms.includes('docteur en médecine'));
  assert.equal(roles.aliases['maitre arts'], 'maître ès arts');
  assert.equal(roles.grades.length, 30);
  assert.ok(roles.grades.includes('maître ès arts'));
  assert.ok(roles.grades.includes('étudiant'));
  assert.equal(roles.grades.includes('enseignant'), false);
  assert.ok(roles.nodes.some(node =>
    node.id === 'group:universite'
    && node.level === 'group'
    && node.label === 'Université, enseignement et grades'
  ));
  assert.ok(roles.nodes.some(node => node.id === 'term:lecteur' && node.parent === 'group:universite'));
  assert.ok(roles.nodes.some(node => node.id === 'term:etudiant' && node.parent === 'group:universite'));
  assert.ok(roles.nodes.some(node => node.id === 'term:maitre-es-arts' && node.parent === 'group:universite'));
  assert.equal(
    roles.nodes.filter(node => node.level === 'term' && node.parent === 'group:universite').length,
    52
  );

  const rolesGraphResponse = await fetch(`${base}/api/taxonomies/roles/graph`);
  assert.equal(rolesGraphResponse.status, 200);
  const rolesGraph = await rolesGraphResponse.json();
  assert.ok(rolesGraph.nodes.some(node => node.data.id === 'role_group:universite'));
  assert.ok(rolesGraph.edges.some(edge =>
    edge.data.type === 'SUBCLASS_OF'
    && edge.data.source === 'role:lecteur'
    && edge.data.target === 'role_group:universite'
  ));

  const removedRanksResponse = await fetch(`${base}/api/taxonomies/ranks/graph`);
  assert.equal(removedRanksResponse.status, 404);
  const removedRanksSave = await fetch(`${base}/api/taxonomies/ranks`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: ['maître'], aliases: {} }),
  });
  assert.equal(removedRanksSave.status, 400);

  const saveTaxonomyResponse = await fetch(`${base}/api/taxonomies/roles`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      terms: [...roles.terms, 'testeur temporaire'],
      aliases: roles.aliases,
      nodes: [
        ...roles.nodes,
        {
          id: 'term:testeur-temporaire',
          label: 'testeur temporaire',
          level: 'term',
          parent: 'group:universite',
          order: roles.nodes.length + 1,
        },
      ],
    }),
  });
  assert.equal(saveTaxonomyResponse.status, 200);
  const savedTaxonomies = await saveTaxonomyResponse.json();
  const savedRoles = savedTaxonomies.taxonomies.find(item => item.key === 'roles');
  assert.ok(savedRoles.terms.includes('testeur temporaire'));
  assert.deepEqual(savedRoles.grades, roles.grades);

  const invalidHierarchyResponse = await fetch(`${base}/api/taxonomies/roles`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      terms: roles.terms,
      aliases: roles.aliases,
      nodes: roles.nodes.filter(node => node.id !== 'term:lecteur'),
    }),
  });
  assert.equal(invalidHierarchyResponse.status, 400);

  const { resolveRoleFromText, resolveDatingType } = await import('../src/mapper/taxonomies.js');
  assert.equal(resolveRoleFromText('Testeur temporaire')?.term, 'testeur temporaire');

  const saveT10Response = await fetch(`${base}/api/taxonomies/datingTypes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      terms: ['exact', 'approximatif', 'avant', 'post'],
      aliases: {
        SIMPLE: 'exact',
        NEAR: 'approximatif',
        BEFORE: 'avant',
        AFTER: 'post',
      },
    }),
  });
  assert.equal(saveT10Response.status, 200);
  assert.equal(resolveDatingType('BEFORE'), 'avant');

  const convertedT10 = await fetch(`${base}/api/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference: '4925' }),
  });
  assert.equal(convertedT10.status, 200);
  const convertedT10Body = await convertedT10.json();
  assert.ok(convertedT10Body.graph.edges.some(edge =>
    edge.data.type === 'OccuredAt' && edge.data.properties.datingType === 'avant'
  ));

  const cities = taxonomies.taxonomies.find(item => item.key === 'cities');
  const saveCitiesResponse = await fetch(`${base}/api/taxonomies/cities`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: [...cities.terms, 'testville'] }),
  });
  assert.equal(saveCitiesResponse.status, 200);

  const { isKnownPlaceName } = await import('../src/mapper/geo.js');
  assert.equal(isKnownPlaceName('Testville'), true);

  const zones = taxonomies.taxonomies.find(item => item.key === 'zones');
  const overlapResponse = await fetch(`${base}/api/taxonomies/zones`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: [...zones.terms, 'lyon'] }),
  });
  assert.equal(overlapResponse.status, 400);
  assert.match((await overlapResponse.json()).message, /zone et comme ville/i);

  const reloadResponse = await fetch(`${base}/api/taxonomies/reload`, { method: 'POST' });
  assert.equal(reloadResponse.status, 200);
  assert.ok((await reloadResponse.json()).revision >= 3);
});
