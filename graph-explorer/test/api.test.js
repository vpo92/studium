import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

test('API : charger et convertir une fiche en mode fixtures', async t => {
  process.env.FICHE_SOURCE = 'fixtures';

  const { createApp } = await import('../src/app.js');
  const { closeMongo } = await import('../src/ficheRepository.js');
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await closeMongo();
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
  assert.deepEqual(health.scope, ['reference', 'identity', 'origin', 'professionalCareer']);

  const ficheResponse = await fetch(`${base}/api/references/487`);
  assert.equal(ficheResponse.status, 200);
  const loaded = await ficheResponse.json();
  assert.equal(loaded.reference, '487');
  assert.equal(loaded.sections.length, 4);
  assert.deepEqual(
    loaded.sections.map(section => section.key),
    ['reference', 'identity', 'origin', 'professionalCareer']
  );
  assert.equal(loaded.sections[1].value.name[0].value, 'ALEXANDER de Villa Dei');
  assert.equal(loaded.sections[2].value.birthPlace[0].value, 'Normandie (Ville-Dieu).');
  assert.ok(loaded.sections[3].value.universityFunction.length >= 1);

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
  assert.ok(converted.graph.edges.some(edge => edge.data.type === 'Main_name'));

  const missingResponse = await fetch(`${base}/api/references/000000`);
  assert.equal(missingResponse.status, 404);
});
