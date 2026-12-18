import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../api/app.ts';

async function fileExists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

describe('API méta-modèles', () => {
  let root: string;
  let dataDir: string;
  let backupDir: string;
  let referencesDir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'daphne-api-'));
    dataDir = path.join(root, 'metamodels');
    backupDir = path.join(root, 'backups');
    referencesDir = path.join(root, 'references');
    app = await createApp({
      config: {
        dataDir,
        backupDir,
        referencesDir,
        seedFile: path.join(root, 'seed.json'),
        serveStatic: false,
      },
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });

  async function createModel(id: string, name = id): Promise<void> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels',
      payload: { id, name },
    });
    expect(response.statusCode).toBe(201);
  }

  async function getDoc(id: string): Promise<{ doc: Record<string, unknown>; etag: string }> {
    const response = await app.inject({ method: 'GET', url: `/api/v1/metamodels/${id}` });
    expect(response.statusCode).toBe(200);
    return { doc: response.json(), etag: response.headers.etag as string };
  }

  it('démarre vide, expose /health et crée un fichier JSON sur disque', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const list = await app.inject({ method: 'GET', url: '/api/v1/metamodels' });
    expect(list.json()).toEqual({ metamodels: [] });

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels',
      payload: { id: 'mon-modele', name: 'Mon modèle', description: 'Test' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers.etag).toBe('"1"');
    expect(created.headers.location).toBe('/api/v1/metamodels/mon-modele');
    expect(await fileExists(path.join(dataDir, 'mon-modele.json'))).toBe(true);
    const onDisk = JSON.parse(await readFile(path.join(dataDir, 'mon-modele.json'), 'utf8'));
    expect(onDisk.id).toBe('mon-modele');
    expect(onDisk.revision).toBe(1);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels',
      payload: { id: 'mon-modele', name: 'Doublon' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe('DUPLICATE_METAMODEL_ID');
  });

  it('gère les types de nœuds avec If-Match, persistance et règles métier', async () => {
    await createModel('alpha');
    const node = {
      id: 'Person',
      label: 'Person',
      color: '#4A90D9',
      group: 'Acteur',
    };

    const missingHeader = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      payload: node,
    });
    expect(missingHeader.statusCode).toBe(428);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'if-match': '"1"' },
      payload: node,
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers.etag).toBe('"2"');
    expect(created.json().revision).toBe(2);
    expect(created.json().nodeTypes).toHaveLength(1);
    expect(created.json().nodeTypes[0]).toMatchObject({
      id: 'Person',
      description: '',
      color: '#4A90D9',
      parentId: null,
    });
    const onDisk = JSON.parse(await readFile(path.join(dataDir, 'alpha.json'), 'utf8'));
    expect(onDisk.revision).toBe(2);
    expect(onDisk.nodeTypes[0].id).toBe('Person');

    const stale = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/alpha/node-types/Person',
      headers: { 'if-match': '"1"' },
      payload: { label: 'Personne' },
    });
    expect(stale.statusCode).toBe(412);

    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/alpha/node-types/Person',
      headers: { 'if-match': '"2"' },
      payload: { label: 'Personne' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().nodeTypes[0].label).toBe('Personne');

    const invalidParent = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'if-match': '"3"' },
      payload: { id: 'Bad', label: 'Bad', parentId: 'Inconnu' },
    });
    expect(invalidParent.statusCode).toBe(422);
    expect(invalidParent.json().errors.map((e: { code: string }) => e.code)).toContain(
      'UNKNOWN_PARENT'
    );

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'if-match': '"3"' },
      payload: { id: 'Person', label: 'Doublon' },
    });
    expect(duplicate.statusCode).toBe(422);
    expect(duplicate.json().errors.map((e: { code: string }) => e.code)).toContain(
      'DUPLICATE_NODE_ID'
    );
  });

  it('gère les relations, l’isolation entre méta-modèles et les suppressions bloquées', async () => {
    await createModel('alpha');
    await createModel('beta');
    await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'if-match': '"1"' },
      payload: { id: 'Person', label: 'Person' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'if-match': '"2"' },
      payload: { id: 'Factoid', label: 'Factoid' },
    });

    const relation = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/relation-types',
      headers: { 'if-match': '"3"' },
      payload: {
        id: 'Participate',
        label: 'Participate',
        source: { nodeTypeIds: ['Person'] },
        target: { nodeTypeIds: ['Factoid'] },
      },
    });
    expect(relation.statusCode).toBe(201);
    expect(relation.json().relationTypes[0].directed).toBe(true);
    expect(relation.headers.etag).toBe('"4"');

    const deleteInUse = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/node-types/Person',
      headers: { 'if-match': '"4"' },
    });
    expect(deleteInUse.statusCode).toBe(409);
    expect(deleteInUse.json().code).toBe('NODE_TYPE_IN_USE');

    // beta n'a pas été modifié
    const beta = await getDoc('beta');
    expect(beta.doc.revision).toBe(1);
    expect(beta.doc.nodeTypes).toEqual([]);

    const deleteRelation = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/relation-types/Participate',
      headers: { 'if-match': '"4"' },
    });
    expect(deleteRelation.statusCode).toBe(204);
    expect(deleteRelation.headers.etag).toBe('"5"');
    const alpha = await getDoc('alpha');
    expect(alpha.doc.revision).toBe(5);
    expect(alpha.doc.relationTypes).toEqual([]);
  });

  it('expose validation, import, export, renommage et suppression avec sauvegarde', async () => {
    await createModel('alpha');
    const { doc } = await getDoc('alpha');
    const exported = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/export',
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-disposition']).toContain('alpha.json');
    expect(JSON.parse(exported.body).id).toBe('alpha');

    const valid = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/validate',
      payload: doc,
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toEqual({ valid: true });

    const importedDoc = { ...doc, id: 'copie', name: 'Copie' };
    const imported = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/import',
      payload: importedDoc,
    });
    expect(imported.statusCode).toBe(201);
    expect(imported.headers.etag).toBe('"1"');
    expect(await fileExists(path.join(dataDir, 'copie.json'))).toBe(true);

    const duplicateImport = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/import',
      payload: doc,
    });
    expect(duplicateImport.statusCode).toBe(409);

    const renamed = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/copie',
      headers: { 'if-match': '"1"' },
      payload: { name: 'Copie renommée' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('Copie renommée');
    expect(renamed.json().revision).toBe(2);

    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/copie',
      headers: { 'if-match': '"2"' },
    });
    expect(deleted.statusCode).toBe(204);
    expect(await fileExists(path.join(dataDir, 'copie.json'))).toBe(false);
    const backups = await readdir(path.join(backupDir, 'copie'));
    expect(backups.length).toBe(1);
  });

  it('signale un fichier invalide dans la liste sans bloquer les autres', async () => {
    await createModel('bon');
    await import('node:fs/promises').then(({ writeFile }) =>
      writeFile(path.join(dataDir, 'mauvais.json'), '{"schemaVersion":1}')
    );
    const list = await app.inject({ method: 'GET', url: '/api/v1/metamodels' });
    expect(list.statusCode).toBe(200);
    const metamodels = list.json().metamodels as Array<{ id: string; valid: boolean }>;
    expect(metamodels.find((m) => m.id === 'bon')?.valid).toBe(true);
    expect(metamodels.find((m) => m.id === 'mauvais')?.valid).toBe(false);
    const detail = await app.inject({ method: 'GET', url: '/api/v1/metamodels/mauvais' });
    expect(detail.statusCode).toBe(422);
  });

  it('accepte le préfixe public d’un reverse proxy (BASE_PATH)', async () => {
    const proxyApp = await createApp({
      config: {
        dataDir,
        backupDir,
        referencesDir,
        seedFile: path.join(root, 'seed.json'),
        serveStatic: false,
        basePath: '/proxy/3009',
      },
      logger: false,
    });
    try {
      const health = await proxyApp.inject({ method: 'GET', url: '/proxy/3009/health' });
      expect(health.statusCode).toBe(200);
      const list = await proxyApp.inject({ method: 'GET', url: '/proxy/3009/api/v1/metamodels' });
      expect(list.statusCode).toBe(200);
      const redirect = await proxyApp.inject({ method: 'GET', url: '/proxy/3009' });
      expect(redirect.statusCode).toBe(308);
      expect(redirect.headers.location).toBe('/proxy/3009/');
      const root = await proxyApp.inject({ method: 'GET', url: '/health' });
      expect(root.statusCode).toBe(200);
    } finally {
      await proxyApp.close();
    }
  });

  it('migre un méta-modèle v1 importé ou validé vers schemaVersion 2', async () => {
    const v1 = {
      schemaVersion: 1,
      id: 'legacy',
      name: 'Legacy',
      description: '',
      revision: 1,
      updatedAt: '2026-12-18T00:00:00.000Z',
      nodeTypes: [],
      relationTypes: [],
    };
    const validated = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/validate',
      payload: v1,
    });
    expect(validated.statusCode).toBe(200);
    const imported = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/import',
      payload: v1,
    });
    expect(imported.statusCode).toBe(201);
    expect(imported.json().schemaVersion).toBe(2);
    expect(imported.json().referenceLists).toEqual([]);
    const onDisk = JSON.parse(await readFile(path.join(dataDir, 'legacy.json'), 'utf8'));
    expect(onDisk.schemaVersion).toBe(2);
    expect(onDisk.referenceLists).toEqual([]);
  });

  it('gère les valeurs de référence (CRUD, validation, cycles, sauvegardes, conflits)', async () => {
    await createModel('alpha');
    const { doc } = await getDoc('alpha');
    const prepared = {
      ...doc,
      nodeTypes: [
        {
          id: 'Place',
          label: 'Place',
          description: '',
          group: 'Lieu',
          color: '#4D7C0F',
          parentId: null,
        },
      ],
      referenceLists: [
        { id: 'places', label: 'Lieux', nodeTypeId: 'Place', hierarchical: true },
      ],
    };
    const updatedMeta = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha',
      headers: { 'if-match': '"1"' },
      payload: prepared,
    });
    expect(updatedMeta.statusCode).toBe(200);
    expect(updatedMeta.json().revision).toBe(2);

    const lists = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/reference-lists',
    });
    expect(lists.statusCode).toBe(200);
    expect(lists.json().referenceLists).toEqual([
      {
        id: 'places',
        label: 'Lieux',
        nodeTypeId: 'Place',
        hierarchical: true,
        revision: 1,
        updatedAt: expect.any(String),
        itemCount: 0,
        activeCount: 0,
      },
    ]);
    expect(await fileExists(path.join(referencesDir, 'alpha', 'places.json'))).toBe(true);

    const listDoc = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
    });
    expect(listDoc.statusCode).toBe(200);
    expect(listDoc.headers.etag).toBe('"1"');
    expect(listDoc.json().items).toEqual([]);

    const noHeader = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items',
      payload: { id: 'paris', label: 'Paris' },
    });
    expect(noHeader.statusCode).toBe(428);

    const paris = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items',
      headers: { 'if-match': '"1"' },
      payload: {
        id: 'paris',
        label: 'Paris',
        description: 'Ville de Paris',
        aliases: ['Lutetia'],
        externalIds: { geonames: '2988507' },
        metadata: { type: 'ville' },
      },
    });
    expect(paris.statusCode).toBe(201);
    expect(paris.headers.etag).toBe('"2"');
    expect(paris.headers.location).toBe(
      '/api/v1/metamodels/alpha/reference-lists/places/items/paris'
    );
    expect(paris.json().items[0]).toMatchObject({
      id: 'paris',
      label: 'Paris',
      active: true,
      parentId: null,
      validFrom: null,
      metadata: { type: 'ville' },
    });
    const onDisk = JSON.parse(
      await readFile(path.join(referencesDir, 'alpha', 'places.json'), 'utf8')
    );
    expect(onDisk.revision).toBe(2);
    expect(onDisk.items[0].label).toBe('Paris');

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items',
      headers: { 'if-match': '"2"' },
      payload: { id: 'paris', label: 'Doublon' },
    });
    expect(duplicate.statusCode).toBe(422);
    expect(duplicate.json().errors.map((e: { code: string }) => e.code)).toContain(
      'DUPLICATE_REFERENCE_ITEM_ID'
    );

    const child = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items',
      headers: { 'if-match': '"2"' },
      payload: { id: 'ile-de-france', label: 'Île-de-France', parentId: 'paris' },
    });
    expect(child.statusCode).toBe(201);
    expect(child.headers.etag).toBe('"3"');

    const cycle = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/paris',
      headers: { 'if-match': '"3"' },
      payload: { parentId: 'ile-de-france' },
    });
    expect(cycle.statusCode).toBe(422);
    expect(cycle.json().errors.map((e: { code: string }) => e.code)).toContain(
      'REFERENCE_ITEM_CYCLE'
    );

    const stale = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/paris',
      headers: { 'if-match': '"1"' },
      payload: { label: 'Paris (obsolète)' },
    });
    expect(stale.statusCode).toBe(412);

    const updatedItem = await app.inject({
      method: 'PATCH',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/ile-de-france',
      headers: { 'if-match': '"3"' },
      payload: { active: false, validTo: '1789' },
    });
    expect(updatedItem.statusCode).toBe(200);
    expect(updatedItem.headers.etag).toBe('"4"');
    expect(updatedItem.json().items[1]).toMatchObject({
      id: 'ile-de-france',
      active: false,
      validTo: '1789',
    });

    const single = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/paris',
    });
    expect(single.statusCode).toBe(200);
    expect(single.json().label).toBe('Paris');

    const deleteParent = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/paris',
      headers: { 'if-match': '"4"' },
    });
    expect(deleteParent.statusCode).toBe(409);
    expect(deleteParent.json().code).toBe('REFERENCE_ITEM_IN_USE');

    const deleteChild = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/ile-de-france',
      headers: { 'if-match': '"4"' },
    });
    expect(deleteChild.statusCode).toBe(204);
    expect(deleteChild.headers.etag).toBe('"5"');

    const deleteParis = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/reference-lists/places/items/paris',
      headers: { 'if-match': '"5"' },
    });
    expect(deleteParis.statusCode).toBe(204);
    expect(deleteParis.headers.etag).toBe('"6"');
    const backups = await readdir(path.join(backupDir, 'references', 'alpha', 'places'));
    expect(backups.length).toBeGreaterThanOrEqual(1);

    const deleteNodeType = await app.inject({
      method: 'DELETE',
      url: '/api/v1/metamodels/alpha/node-types/Place',
      headers: { 'if-match': '"2"' },
    });
    expect(deleteNodeType.statusCode).toBe(409);
    expect(deleteNodeType.json().code).toBe('NODE_TYPE_IN_USE');
    expect(deleteNodeType.json().detail).toContain('référentiels');

    const missingList = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/reference-lists/inconnu',
    });
    expect(missingList.statusCode).toBe(404);
  });

  it('remplace un référentiel via PUT avec If-Match, validation et sauvegarde', async () => {
    await createModel('alpha');
    const { doc } = await getDoc('alpha');
    const prepared = {
      ...doc,
      nodeTypes: [
        {
          id: 'Place',
          label: 'Place',
          description: '',
          group: 'Lieu',
          color: '#4D7C0F',
          parentId: null,
        },
      ],
      referenceLists: [
        { id: 'places', label: 'Lieux', nodeTypeId: 'Place', hierarchical: true },
      ],
    };
    const updatedMeta = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha',
      headers: { 'if-match': '"1"' },
      payload: prepared,
    });
    expect(updatedMeta.statusCode).toBe(200);

    const initial = await app.inject({
      method: 'GET',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.headers.etag).toBe('"1"');

    const item = {
      id: 'paris',
      label: 'Paris',
      description: '',
      aliases: ['Lutetia'],
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: {
        extraction: {
          version: 1,
          source: 'mongodb:studium.prosopography',
          occurrences: 12,
          fields: { 'origin.birthPlace': 7 },
          sampleReferences: ['1', '2'],
          extractedAt: '2026-12-18T00:00:00.000Z',
        },
      },
    };

    const missingHeader = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      payload: { items: [item] },
    });
    expect(missingHeader.statusCode).toBe(428);

    const stale = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      headers: { 'if-match': '"0"' },
      payload: { items: [item] },
    });
    expect(stale.statusCode).toBe(412);

    const replaced = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      headers: { 'if-match': '"1"' },
      payload: { items: [item, { ...item, id: 'lyon', label: 'Lyon' }] },
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.headers.etag).toBe('"2"');
    expect(replaced.json().items).toHaveLength(2);
    expect(replaced.json().items[0].metadata.extraction.occurrences).toBe(12);

    const onDisk = JSON.parse(
      await readFile(path.join(referencesDir, 'alpha', 'places.json'), 'utf8')
    );
    expect(onDisk.revision).toBe(2);
    expect(onDisk.items.map((entry: { id: string }) => entry.id)).toEqual(['paris', 'lyon']);
    const backups = await readdir(path.join(backupDir, 'references', 'alpha', 'places'));
    expect(backups.length).toBeGreaterThanOrEqual(1);

    const invalid = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      headers: { 'if-match': '"2"' },
      payload: {
        items: [item, { ...item }],
      },
    });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().errors.map((e: { code: string }) => e.code)).toContain(
      'DUPLICATE_REFERENCE_ITEM_ID'
    );

    const unknownParent = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      headers: { 'if-match': '"2"' },
      payload: {
        items: [{ ...item, parentId: 'inconnu' }],
      },
    });
    expect(unknownParent.statusCode).toBe(422);
    expect(unknownParent.json().errors.map((e: { code: string }) => e.code)).toContain(
      'UNKNOWN_REFERENCE_PARENT'
    );
  });

  it('accepte un remplacement de référentiel volumineux via la limite dédiée', async () => {
    await createModel('alpha');
    const { doc } = await getDoc('alpha');
    const prepared = {
      ...doc,
      nodeTypes: [
        {
          id: 'Place',
          label: 'Place',
          description: '',
          group: 'Lieu',
          color: '#4D7C0F',
          parentId: null,
        },
      ],
      referenceLists: [
        { id: 'places', label: 'Lieux', nodeTypeId: 'Place', hierarchical: true },
      ],
    };
    await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha',
      headers: { 'if-match': '"1"' },
      payload: prepared,
    });

    const largeItem = {
      id: 'paris',
      label: 'Paris',
      description: '',
      aliases: [],
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: {
        extraction: { occurrences: 1, fields: {}, extractedAt: '2026-12-18T00:00:00.000Z' },
        padding: 'x'.repeat(1_200_000),
      },
    };
    const payload = JSON.stringify({ items: [largeItem] });
    expect(payload.length).toBeGreaterThan(1024 * 1024);

    const replaced = await app.inject({
      method: 'PUT',
      url: '/api/v1/metamodels/alpha/reference-lists/places',
      headers: { 'content-type': 'application/json', 'if-match': '"1"' },
      payload,
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.headers.etag).toBe('"2"');
    expect(replaced.json().items).toHaveLength(1);

    const tooLarge = await app.inject({
      method: 'POST',
      url: '/api/v1/metamodels/alpha/node-types',
      headers: { 'content-type': 'application/json', 'if-match': '"2"' },
      payload: JSON.stringify({
        id: 'Person',
        label: 'Person',
        description: 'x'.repeat(1_100_000),
      }),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json().title).toBe('Requête trop volumineuse');
  });

  it('sérialise les écritures concurrentes sur un même méta-modèle', async () => {
    await createModel('alpha');
    const [a, b] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/metamodels/alpha/node-types',
        headers: { 'if-match': '"1"' },
        payload: { id: 'A', label: 'A' },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/metamodels/alpha/node-types',
        headers: { 'if-match': '"1"' },
        payload: { id: 'B', label: 'B' },
      }),
    ]);
    const statuses = [a.statusCode, b.statusCode].sort();
    expect(statuses).toEqual([201, 412]);
    const { doc } = await getDoc('alpha');
    expect(doc.revision).toBe(2);
    expect((doc.nodeTypes as unknown[]).length).toBe(1);
  });
});
