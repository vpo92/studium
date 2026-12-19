import { createServer, type Server } from 'node:http';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../api/app.ts';
import type { ReferenceItem } from '../../shared/types.ts';

function refItem(overrides: Partial<ReferenceItem> & { id: string; label: string }): ReferenceItem {
  return {
    description: '',
    aliases: [],
    parentId: null,
    active: true,
    externalIds: {},
    validFrom: null,
    validTo: null,
    metadata: {},
    ...overrides,
  };
}

function refDoc(listId: string, nodeTypeId: string, items: ReferenceItem[]) {
  return {
    schemaVersion: 1,
    id: listId,
    metamodelId: 'daphne',
    nodeTypeId,
    revision: 2,
    updatedAt: '2026-12-19T00:00:00.000Z',
    items,
  };
}

const FICHE = {
  _id: '5de688db7b945ca77ef0f36a',
  reference: '9001',
  title: 'JEAN Test',
  link: '/individus/9001-jean-test',
  identity: {
    name: [{ value: 'JEAN Test', meta: {} }],
    nameVariant: [{ value: 'Johannes Test', meta: { names: ['Johannes Test'] } }],
    shortDescription: [{ value: 'Maître ès arts', meta: {} }],
    datesOfLife: [
      {
        value: '%1400-1450%',
        meta: {
          dates: [
            {
              type: 'INTERVAL',
              startDate: { type: 'SIMPLE', date: 1400 },
              endDate: { type: 'SIMPLE', date: 1450 },
            },
          ],
        },
      },
    ],
    datesOfActivity: [{ value: '%1420-1430%', meta: {} }],
    activityMediane: [{ value: '%1425%', meta: {} }],
    gender: [{ value: 'male', meta: {} }],
    status: [{ value: 'Maître', meta: {} }],
  },
  origin: {
    birthPlace: [{ value: 'Paris (Ville-Dieu).', meta: { places: ['Paris', 'Ville-Dieu'] } }],
    diocese: [{ value: 'Diocèse de Chartres.', meta: { institutions: ['Chartres'] } }],
  },
  curriculum: {
    preUniversity: [{ value: 'Étudiant à Paris', meta: { places: ['Paris'] } }],
    university: [{ value: 'Paris (Nation de France)', meta: { places: ['Paris'] } }],
    grades: [{ value: 'Maître ès arts (Paris)', meta: { places: ['Paris'] } }],
    universityCollege: [
      { value: 'Collège de Navarre à Paris', meta: { places: ['Paris'] } },
    ],
    collegeFundations: [
      { value: 'Fondation au collège de Navarre', meta: { institutions: ['Collège de Navarre'] } },
    ],
  },
  extras: { activityMediane: 1425 },
  raw: ['<1a> 9001'],
};

describe('API migration DAPHNE', () => {
  let root: string;
  let app: FastifyInstance;
  let server: Server;
  let stubRequests: string[];
  let stubHandler: (url: string, res: import('node:http').ServerResponse) => void;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'daphne-migration-'));
    const dataDir = path.join(root, 'metamodels');
    const backupDir = path.join(root, 'backups');
    const referencesDir = path.join(root, 'references', 'daphne');
    const seedDir = path.join(root, 'seed');
    await mkdir(dataDir, { recursive: true });
    await mkdir(backupDir, { recursive: true });
    await mkdir(referencesDir, { recursive: true });
    await mkdir(seedDir, { recursive: true });

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const seedFile = path.join(seedDir, 'daphne.json');
    await copyFile(path.join(repoRoot, 'data', 'metamodels', 'daphne.json'), seedFile);

    await writeFile(
      path.join(referencesDir, 'ranks.json'),
      JSON.stringify(refDoc('ranks', 'Rank', [refItem({ id: 'maitre-es-arts', label: 'maître ès arts' })]))
    );
    await writeFile(
      path.join(referencesDir, 'roles.json'),
      JSON.stringify(refDoc('roles', 'Role', [refItem({ id: 'etudiant', label: 'étudiant' })]))
    );
    await writeFile(
      path.join(referencesDir, 'places.json'),
      JSON.stringify(
        refDoc('places', 'Place', [
          refItem({ id: 'paris', label: 'Paris' }),
          refItem({ id: 'ville-dieu', label: 'Ville-Dieu' }),
        ])
      )
    );
    await writeFile(
      path.join(referencesDir, 'moral-entities.json'),
      JSON.stringify(
        refDoc('moral-entities', 'Moral_entity', [
          refItem({
            id: 'diocese-de-chartres',
            label: 'Diocèse de Chartres',
            metadata: { institutionType: 'diocese' },
          }),
          refItem({
            id: 'college-de-navarre',
            label: 'Collège de Navarre',
            metadata: { institutionType: 'college' },
          }),
        ])
      )
    );
    await writeFile(
      path.join(referencesDir, 'factoid-types.json'),
      JSON.stringify(
        refDoc('factoid-types', 'FactoidType', [
          refItem({ id: 'naissance', label: 'Naissance' }),
          refItem({ id: 'deces', label: 'Décès' }),
          refItem({ id: 'enseignement', label: 'Enseignement' }),
          refItem({ id: 'etude', label: 'Étude' }),
          refItem({ id: 'diplomation', label: 'Diplomation' }),
        ])
      )
    );

    stubRequests = [];
    stubHandler = (_url, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(FICHE));
    };
    server = createServer((req, res) => {
      const url = req.url ?? '';
      stubRequests.push(url);
      stubHandler(url, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('port de test indisponible');
    app = await createApp({
      config: {
        dataDir,
        backupDir,
        referencesDir: path.join(root, 'references'),
        seedFile,
        serveStatic: false,
        studiumApiUrl: `http://127.0.0.1:${address.port}`,
        studiumApiTimeoutMs: 300,
      },
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  it('retourne la fiche et un graphe DAPHNE typé pour root, identity, origin et curriculum', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/migration/fiches/9001',
    });
    expect(response.statusCode).toBe(200);
    expect(stubRequests).toEqual(['/prosopography/9001']);
    const payload = response.json();
    expect(payload.meta).toMatchObject({
      specVersion: 1,
      metamodelId: 'daphne',
      referenceListRevisions: { places: 2, ranks: 2, roles: 2, 'moral-entities': 2, 'factoid-types': 2 },
    });
    expect(payload.meta.inputsHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(payload.source).toMatchObject({
      reference: '9001',
      mongoId: '5de688db7b945ca77ef0f36a',
      title: 'JEAN Test',
    });

    const nodes = payload.graph.nodes as Array<{ data: { id: string; type: string; label: string; properties: Record<string, unknown>; sourcePaths: string[] } }>;
    const edges = payload.graph.edges as Array<{ data: { type: string; source: string; target: string; sourcePaths: string[] } }>;
    const byLabel = new Map(nodes.map((node) => [`${node.data.type}:${node.data.label}`, node.data]));
    expect(byLabel.has('Physical_person:JEAN Test')).toBe(true);
    expect(byLabel.has('Document:Fiche 9001')).toBe(true);
    expect(byLabel.get('DocumentType:fiche')).toBeDefined();
    expect(byLabel.has('Name:JEAN Test')).toBe(true);
    expect(byLabel.has('Name:Johannes Test')).toBe(true);
    expect(byLabel.has('Factoid:Naissance')).toBe(true);
    expect(byLabel.has('Factoid:Décès')).toBe(true);
    expect(byLabel.has('Place:Paris')).toBe(true);
    expect(byLabel.has('Place:Ville-Dieu')).toBe(true);
    expect(byLabel.has('Moral_entity:Diocèse de Chartres')).toBe(true);
    expect(byLabel.has('Factoid:Diplomation')).toBe(true);
    expect(byLabel.has('Rank:maître ès arts')).toBe(true);
    expect(byLabel.has('Moral_entity:Collège de Navarre')).toBe(true);
    expect(byLabel.has('Role:étudiant')).toBe(true);

    expect(edges.some((e) => e.data.type === 'AttachedTo')).toBe(true);
    expect(edges.some((e) => e.data.type === 'IssuedBy')).toBe(true);
    expect(edges.some((e) => e.data.type === 'Main_name' && e.data.source.startsWith('name:') && e.data.target === 'physical_person:9001')).toBe(true);
    expect(edges.some((e) => e.data.type === 'Named')).toBe(true);
    expect(edges.some((e) => e.data.type === 'HasType')).toBe(true);
    expect(edges.some((e) => e.data.type === 'OccuredAt')).toBe(true);
    expect(edges.some((e) => e.data.type === 'TookPlaceAt')).toBe(true);
    expect(edges.some((e) => e.data.type === 'Participate' && e.data.source === 'rank:maitre-es-arts')).toBe(true);
    expect(edges.every((edge) => edge.data.sourcePaths.length > 0)).toBe(true);

    expect(payload.diagnostics.unmapped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourcePath: '/raw', reason: 'raw_ignore' }),
        expect.objectContaining({ sourcePath: '/identity/status', reason: 'champ_ignore' }),
        expect.objectContaining({ sourcePath: '/curriculum/university', reason: 'champ_ignore' }),
        expect.objectContaining({ sourcePath: '/extras', reason: 'section_hors_perimetre' }),
      ])
    );
    expect(payload.diagnostics.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'unsupported_section', section: 'extras' })])
    );
  });

  it('refuse les références invalides sans appeler l’API amont', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/migration/fiches/..%2Fsecret',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('INVALID_REFERENCE');
    expect(stubRequests).toEqual([]);
  });

  it('mappe les erreurs de l’API racine en Problem Details', async () => {
    stubHandler = (_url, res) => {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'prosopography not found' }));
    };
    const notFound = await app.inject({ method: 'GET', url: '/api/v1/migration/fiches/404' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json().code).toBe('FICHE_NOT_FOUND');

    stubHandler = (_url, res) => {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('indisponible');
    };
    const unavailable = await app.inject({ method: 'GET', url: '/api/v1/migration/fiches/503' });
    expect(unavailable.statusCode).toBe(502);
    expect(unavailable.json().code).toBe('LEGACY_API_NOT_AVAILABLE');

    stubHandler = (_url, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('pas un json');
    };
    const invalid = await app.inject({ method: 'GET', url: '/api/v1/migration/fiches/200' });
    expect(invalid.statusCode).toBe(502);
    expect(invalid.json().code).toBe('LEGACY_API_INVALID_RESPONSE');
  });

  it('retourne 504 quand l’API racine dépasse le timeout', async () => {
    stubHandler = (_url, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(FICHE));
      }, 800);
    };
    const response = await app.inject({ method: 'GET', url: '/api/v1/migration/fiches/9001' });
    expect(response.statusCode).toBe(504);
    expect(response.json().code).toBe('LEGACY_API_TIMEOUT');
  });
});
