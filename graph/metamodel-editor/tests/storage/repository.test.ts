import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MetamodelDocument } from '../../shared/types.ts';
import { JsonDirectoryRepository } from '../../api/storage/json-directory-repository.ts';
import { InvalidFileError, NotFoundError } from '../../api/domain/errors.ts';

function sampleDoc(id: string): MetamodelDocument {
  return {
    schemaVersion: 1,
    id,
    name: id,
    description: '',
    revision: 1,
    updatedAt: '2026-12-18T00:00:00.000Z',
    nodeTypes: [
      {
        id: 'Person',
        label: 'Person',
        description: '',
        group: '',
        color: '#4A90D9',
        parentId: null,
      },
    ],
    relationTypes: [],
  };
}

describe('JsonDirectoryRepository', () => {
  let root: string;
  let dataDir: string;
  let backupDir: string;
  let seedFile: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'daphne-repo-'));
    dataDir = path.join(root, 'metamodels');
    backupDir = path.join(root, 'backups');
    seedFile = path.join(root, 'seed', 'daphne.json');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function repo(backupKeep = 2): JsonDirectoryRepository {
    return new JsonDirectoryRepository({ dataDir, backupDir, seedFile, backupKeep });
  }

  it('crée les répertoires et ne copie le seed qu’au premier démarrage', async () => {
    const seedDoc = sampleDoc('daphne');
    await import('node:fs/promises').then(({ mkdir }) =>
      mkdir(path.dirname(seedFile), { recursive: true })
    );
    await writeFile(seedFile, JSON.stringify(seedDoc));

    const repository = repo();
    const first = await repository.initialize();
    expect(first.seeded).toBe(true);
    expect(await repository.exists('daphne')).toBe(true);
    expect(await repository.listIds()).toEqual(['daphne']);
    const onDisk = JSON.parse(await readFile(path.join(dataDir, 'daphne.json'), 'utf8'));
    expect(onDisk.id).toBe('daphne');

    // Modifier le fichier puis réinitialiser ne doit pas le réécraser
    const doc = await repository.read('daphne');
    doc.revision = 4;
    await repository.write(doc);
    const second = await repository.initialize();
    expect(second.seeded).toBe(false);
    expect((await repository.read('daphne')).revision).toBe(4);
  });

  it('écrit de façon atomique et liste plusieurs fichiers', async () => {
    const repository = repo();
    await repository.initialize();
    await repository.write(sampleDoc('alpha'));
    const beta = sampleDoc('beta');
    beta.revision = 3;
    await repository.write(beta);

    expect(await repository.listIds()).toEqual(['alpha', 'beta']);
    expect((await repository.read('beta')).revision).toBe(3);
    const files = await readdir(dataDir);
    expect(files.filter((name) => name.startsWith('.tmp-'))).toEqual([]);
  });

  it('signale un fichier invalide ou absent sans fuite de chemin', async () => {
    const repository = repo();
    await repository.initialize();
    await writeFile(path.join(dataDir, 'broken.json'), '{ not json');
    await expect(repository.read('broken')).rejects.toBeInstanceOf(InvalidFileError);
    await expect(repository.read('missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(await repository.listIds()).toEqual(['broken']);
  });

  it('crée des sauvegardes et conserve seulement les N dernières', async () => {
    const repository = repo(2);
    await repository.initialize();
    await repository.write(sampleDoc('alpha'));
    await repository.backup('alpha');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await repository.backup('alpha');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await repository.backup('alpha');
    const backups = await readdir(path.join(backupDir, 'alpha'));
    expect(backups.length).toBe(2);
  });

  it('supprime un fichier', async () => {
    const repository = repo();
    await repository.initialize();
    await repository.write(sampleDoc('alpha'));
    await repository.remove('alpha');
    expect(await repository.exists('alpha')).toBe(false);
    await expect(repository.remove('alpha')).rejects.toBeInstanceOf(NotFoundError);
  });
});
