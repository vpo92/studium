// Spec unitaire du job d'extraction de champ (ticket #18) : aucune base
// réelle n'est requise — le client MongoDB est simulé (curseur émettant des
// documents aux formes réellement observées en base : conteneurs à clés
// numériques, `{ value: string, meta, comment, reference }`, scalaires) et
// l'écriture est faite dans un répertoire temporaire.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';

jest.mock('../../src/utils/db', () => ({
  get: jest.fn(),
}));

const dbMock = require('../../src/utils/db');

process.env.MONGODB_CONNECTION_STRING = 'mongodb://fake-host:27017/studium-test';

let exportDir = null;
beforeEach(() => {
  exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studium-extract-'));
  process.env.EXPORT_DIR = exportDir;
});
afterEach(() => {
  // node 8 : pas de fs.rmSync — suppression manuelle du répertoire temporaire.
  fs.readdirSync(exportDir).forEach((name) => fs.unlinkSync(path.join(exportDir, name)));
  fs.rmdirSync(exportDir);
});

const extractLib = require('../../src/services/jobs/extractFieldLib');
const extractFieldJob = require('../../src/services/jobs/extractFieldJob');

// ---------------------------------------------------------------------------
// Faux client MongoDB : find().stream() émet les documents en objectMode
// ---------------------------------------------------------------------------

let docs = [];
let seenFilter = null;
let seenOptions = null;

function fakeClient() {
  const collectionHandle = {
    count: () => Promise.resolve(docs.length),
    find: (filter, options) => {
      seenFilter = filter;
      seenOptions = options;
      const stream = new PassThrough({ objectMode: true });
      process.nextTick(() => {
        docs.forEach((doc) => stream.write(doc));
        stream.end();
      });
      return { stream: () => stream };
    },
  };
  return {
    collection: () => collectionHandle,
    db: () => ({ collection: () => collectionHandle }),
  };
}

function makeCtx(job) {
  const steps = [];
  const messages = [];
  let stopped = false;
  return {
    job: job,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    steps: steps,
    messages: messages,
    stop: () => { stopped = true; },
    shouldStop: () => stopped,
    isCancelled: () => stopped,
    counters: () => ({ processed: steps.length, succeeded: steps.length, failedCount: 0 }),
    setTotal: async (total) => { job.total = total; },
    setMessage: async (message) => { messages.push(message); job.message = message; },
    step: async (step) => { steps.push(step); },
  };
}

function jobFixture(params, extra) {
  return Object.assign({
    _id: 'job-1',
    type: 'extract-field',
    params: params,
    createdAt: new Date('2026-11-26T10:00:00Z'),
    cursor: null,
  }, extra || {});
}

function runJob(params, extra) {
  const ctx = makeCtx(jobFixture(params, extra));
  return extractFieldJob.run(ctx).then(() => ctx);
}

function readExport(ctx, params) {
  const fileName = params.fileName
    || extractLib.buildExportName(params.field, stampOfJob(ctx.job));
  return fs.readFileSync(path.join(exportDir, fileName), 'utf8');
}

function stampOfJob(job) {
  // même horodatage local que backupLib.stampOf
  const d = new Date(job.createdAt);
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
    + `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function listFiles() {
  return fs.readdirSync(exportDir).filter((n) => n.endsWith('.txt'));
}

// ---------------------------------------------------------------------------
// Contrat de données (formes réelles de la base)
// ---------------------------------------------------------------------------

describe('extractFieldLib — formes de données observées en base', () => {
  test('conteneur à clés numériques trié, entrées { value }', () => {
    const node = {
      1: { value: 'Deuxième', meta: {} },
      0: { value: 'Premier', meta: {}, reference: { 0: 'CUP: IV' } },
      10: { value: 'Onzième' },
    };
    const stats = { skipped: 0 };
    expect(extractLib.extractValues(node, stats)).toEqual(
      ['Premier', 'Deuxième', 'Onzième']
    );
    expect(stats.skipped).toBe(0);
  });

  test('tableau et objet simple tolérés (écritures futures)', () => {
    expect(extractLib.extractValues([{ value: 'a' }, { value: 'b' }], { skipped: 0 }))
      .toEqual(['a', 'b']);
    expect(extractLib.extractValues({ value: 'unique' }, { skipped: 0 })).toEqual(['unique']);
  });

  test('scalaire direct (extras.activityMediane : int)', () => {
    expect(extractLib.extractValues(1403, { skipped: 0 })).toEqual(['1403']);
  });

  test('objet typé value.value (forme du ticket, anticipée)', () => {
    expect(extractLib.extractValues({ value: { value: 'né le 1280' } }, { skipped: 0 }))
      .toEqual(['né le 1280']);
  });

  test('balisage %…% conservé, \\r\\n remplacés, vides ignorées', () => {
    const stats = { skipped: 0 };
    const values = extractLib.extractValues({
      0: { value: '%    -1414%' },
      1: { value: 'ligne1\r\nligne2' },
      2: { value: '   ' },
    }, stats);
    expect(values).toEqual(['%    -1414%', 'ligne1 ligne2']);
    expect(stats.skipped).toBe(1);
  });

  test('entrée sans value = ignorée (comptée, pas dévinée)', () => {
    const stats = { skipped: 0 };
    expect(extractLib.extractValues({ 0: { meta: { dates: {} } } }, stats)).toEqual([]);
    expect(stats.skipped).toBe(1);
  });

  test('resolvePath traverse tableaux et objets', () => {
    const doc = { curriculum: { grades: { 0: { value: 'Maître ès arts' } } } };
    expect(extractLib.resolvePath(doc, 'curriculum.grades')).toEqual(doc.curriculum.grades);
    expect(extractLib.resolvePath(doc, 'curriculum.inexistant')).toBe(null);
    expect(extractLib.resolvePath(doc, 'inexistant.naturel')).toBe(null);
  });
});

describe('extractFieldLib — validation', () => {
  test('field obligatoire et chemin pointé valide', () => {
    expect(extractLib.validateField('curriculum.grades')).toBe('curriculum.grades');
    expect(() => extractLib.validateField('')).toThrow(/obligatoire/);
    expect(() => extractLib.validateField('grades; rm -rf')).toThrow(/invalide/);
    expect(() => extractLib.validateField('a.b.c.d.e.f.g')).toThrow(/invalide/);
    try {
      extractLib.validateField(null);
    } catch (error) {
      expect(error.status).toBe(400);
    }
  });

  test('fileName : fichier plat .txt uniquement', () => {
    expect(extractLib.validateExportName('grades.txt')).toBe('grades.txt');
    expect(() => extractLib.validateExportName('../etc/passwd.txt')).toThrow(/invalide/);
    expect(() => extractLib.validateExportName('grades.csv')).toThrow(/invalide/);
  });
});

// ---------------------------------------------------------------------------
// Job extract-field
// ---------------------------------------------------------------------------

describe('extractFieldJob — type enregistré', () => {
  test('métadonnées de registre', () => {
    expect(extractFieldJob.type).toBe('extract-field');
    expect(extractFieldJob.label).toBeTruthy();
    expect(extractFieldJob.description).toBeTruthy();
  });
});

describe('extractFieldJob — exécution sur données simulées', () => {
  const records = [
    {
      _id: '0001',
      curriculum: {
        grades: {
          0: { value: 'Maître ès arts (Paris) %1253%' },
          1: { value: 'Bachelier %1250%', reference: { 0: 'CUP: IV' } },
        },
      },
    },
    {
      _id: '0002',
      curriculum: {
        grades: { 0: { value: 'Maître ès arts (Paris) %1253%' } },
      },
    },
    {
      _id: '0003',
      curriculum: {
        grades: { 0: { value: 'Docteur ès théologie' } },
      },
    },
    { _id: '0004', curriculum: {} },
    {
      _id: '0005',
      curriculum: { grades: { 0: { meta: {} } } }, // sans value -> ignorée
    },
  ];

  beforeEach(() => {
    docs = records;
    seenFilter = null;
    seenOptions = null;
    dbMock.get.mockReturnValue(fakeClient());
  });

  test('extraction brute : 1 valeur par ligne, ordre de parcours', async () => {
    const ctx = await runJob({ field: 'curriculum.grades' });
    const content = readExport(ctx, ctx.job.params);
    expect(content.split('\n').filter((l) => l !== '')).toEqual([
      'Maître ès arts (Paris) %1253%',
      'Bachelier %1250%',
      'Maître ès arts (Paris) %1253%',
      'Docteur ès théologie',
    ]);
    // projection limitée au champ + pas de toArray : le find est piloté
    // par le curseur (stream).
    expect(seenOptions.projection).toEqual({ 'curriculum.grades': 1 });
    // un step par lot + 1 pour l'export final
    expect(ctx.steps[ctx.steps.length - 1].reference).toBe('export');
  });

  test('unique : dédoublonné, tri par fréquence décroissante puis alphabétique', async () => {
    docs = [
      { _id: 'a', curriculum: { grades: { 0: { value: 'x' }, 1: { value: 'y' } } } },
      { _id: 'b', curriculum: { grades: { 0: { value: 'z' } } } },
      { _id: 'c', curriculum: { grades: { 0: { value: 'x' }, 1: { value: 'z' } } } },
      { _id: 'd', curriculum: { grades: { 0: { value: 'x' } } } },
    ];
    const ctx = await runJob({ field: 'curriculum.grades', unique: true });
    const content = fs.readFileSync(
      path.join(exportDir, extractLib.buildExportName('curriculum.grades', stampOfJob(ctx.job))),
      'utf8'
    );
    expect(content.split('\n').filter((l) => l !== '')).toEqual(['x', 'z', 'y']);
  });

  test('withCount : préfixe <count>\\t<valeur>', async () => {
    docs = [
      { _id: 'a', curriculum: { grades: { 0: { value: 'x' } } } },
      { _id: 'b', curriculum: { grades: { 0: { value: 'x' }, 1: { value: 'y' } } } },
    ];
    const ctx = await runJob({ field: 'curriculum.grades', unique: true, withCount: true });
    const content = fs.readFileSync(
      path.join(exportDir, extractLib.buildExportName('curriculum.grades', stampOfJob(ctx.job))),
      'utf8'
    );
    expect(content.split('\n').filter((l) => l !== '')).toEqual(['2\tx', '1\ty']);
  });

  test('fileName explicite respecté', async () => {
    const ctx = await runJob({ field: 'curriculum.grades', fileName: 'grades.txt' });
    expect(listFiles()).toEqual(['grades.txt']);
    expect(fs.readFileSync(path.join(exportDir, 'grades.txt'), 'utf8'))
      .toContain('Docteur ès théologie');
  });

  test('paramètre field manquant = échec du job (400)', async () => {
    await expect(runJob({})).rejects.toThrow(/obligatoire/);
    expect(listFiles()).toEqual([]);
  });

  test('reprise : filtre _id > curseur et ajout au .part existant', async () => {
    const fileName = extractLib.buildExportName('curriculum.grades', '20261126-100000');
    fs.writeFileSync(path.join(exportDir, `${fileName}.part`), 'Déjà extrait\n', 'utf8');
    // job rejoué avec un curseur persisté et un mode brut
    const ctx = await runJob(
      { field: 'curriculum.grades', fileName: fileName },
      { cursor: '0002', createdAt: new Date('2026-11-26T10:00:00Z') }
    );
    expect(seenFilter).toEqual({ _id: { $gt: '0002' } });
    const content = fs.readFileSync(path.join(exportDir, fileName), 'utf8');
    expect(content.startsWith('Déjà extrait\n')).toBe(true);
    expect(content).toContain('Docteur ès théologie');
    // le .part a été absorbé par le renommage final
    expect(fs.existsSync(path.join(exportDir, `${fileName}.part`))).toBe(false);
  });

  test('annulation en cours de scan : pas de fichier final', async () => {
    const ctx = makeCtx(jobFixture({ field: 'curriculum.grades' }));
    ctx.stop();
    await extractFieldJob.run(ctx);
    // aucune écriture finale : le partiel seul peut exister
    expect(listFiles().filter((n) => n.endsWith('.txt') && !n.endsWith('.part'))).toEqual([]);
  });
});
