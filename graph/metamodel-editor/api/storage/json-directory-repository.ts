import { constants as fsConstants } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import type { MetamodelDocument, ReferenceListDocument } from '../../shared/types.ts';
import { InvalidFileError, NotFoundError } from '../domain/errors.ts';
import {
  assertValidDocument,
  assertValidReferenceDocument,
  METAMODEL_ID_PATTERN,
  REFERENCE_LIST_ID_PATTERN,
} from '../domain/validation.ts';

export interface RepositoryConfig {
  dataDir: string;
  backupDir: string;
  seedFile: string;
  referencesDir?: string;
  backupKeep: number;
}

export class JsonDirectoryRepository {
  readonly dataDir: string;
  readonly backupDir: string;
  readonly referencesDir: string;
  readonly seedFile: string;
  readonly backupKeep: number;

  constructor(config: RepositoryConfig) {
    this.dataDir = path.resolve(config.dataDir);
    this.backupDir = path.resolve(config.backupDir);
    this.referencesDir = path.resolve(
      config.referencesDir ?? path.join(path.dirname(this.dataDir), 'references')
    );
    this.seedFile = path.resolve(config.seedFile);
    this.backupKeep = Math.max(1, config.backupKeep);
  }

  filePath(id: string): string {
    return path.join(this.dataDir, `${id}.json`);
  }

  async initialize(): Promise<{ seeded: boolean }> {
    await mkdir(this.dataDir, { recursive: true });
    await mkdir(this.backupDir, { recursive: true });
    await mkdir(this.referencesDir, { recursive: true });
    await access(this.dataDir, fsConstants.R_OK | fsConstants.W_OK);
    await access(this.backupDir, fsConstants.R_OK | fsConstants.W_OK);
    await access(this.referencesDir, fsConstants.R_OK | fsConstants.W_OK);

    let seeded = false;
    const existing = await this.listIds();
    if (existing.length === 0) {
      try {
        const seedStat = await stat(this.seedFile);
        if (!seedStat.isFile()) {
          await this.materializeReferences();
          return { seeded: false };
        }
      } catch {
        await this.materializeReferences();
        return { seeded: false };
      }

      const seedName = path.basename(this.seedFile, '.json');
      if (/^[a-z][a-z0-9_-]{0,63}$/.test(seedName)) {
        const raw = await readFile(this.seedFile, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        assertValidDocument(parsed, seedName);
        await copyFile(this.seedFile, this.filePath(seedName), fsConstants.COPYFILE_EXCL);
        seeded = true;
      }
    }

    await this.materializeReferences();
    return { seeded };
  }

  /**
   * S'assure que chaque référentiel déclaré possède son fichier JSON.
   * Si un seed de référentiel existe à côté du seed du méta-modèle, il est copié ;
   * sinon un fichier vide est créé.
   */
  private async materializeReferences(): Promise<void> {
    for (const metamodelId of await this.listIds()) {
      let doc: MetamodelDocument;
      try {
        doc = await this.read(metamodelId);
      } catch {
        continue;
      }
      for (const list of doc.referenceLists) {
        if (await this.existsReference(metamodelId, list.id)) continue;
        const expected = { metamodelId, listId: list.id, nodeTypeId: list.nodeTypeId };
        let initial: ReferenceListDocument | null = null;
        const seedReference = path.join(
          path.dirname(this.seedFile),
          'references',
          metamodelId,
          `${list.id}.json`
        );
        try {
          const rawSeed = await readFile(seedReference, 'utf8');
          initial = assertValidReferenceDocument(JSON.parse(rawSeed) as unknown, expected);
        } catch {
          initial = null;
        }
        if (!initial) {
          initial = assertValidReferenceDocument(
            {
              schemaVersion: 1,
              id: list.id,
              metamodelId,
              nodeTypeId: list.nodeTypeId,
              revision: 1,
              updatedAt: new Date().toISOString(),
              items: [],
            },
            expected
          );
        }
        await this.writeReference(initial);
      }
    }
  }

  async listIds(): Promise<string[]> {
    let entries: string[];
    try {
      entries = await readdir(this.dataDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    return entries
      .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
      .map((name) => name.slice(0, -5))
      .sort((a, b) => a.localeCompare(b));
  }

  async exists(id: string): Promise<boolean> {
    try {
      await access(this.filePath(id), fsConstants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async readRaw(id: string): Promise<string> {
    try {
      return await readFile(this.filePath(id), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`Méta-modèle introuvable : ${id}`);
      }
      throw error;
    }
  }

  async read(id: string): Promise<MetamodelDocument> {
    const raw = await this.readRaw(id);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (error) {
      throw new InvalidFileError(
        `Le fichier ${id}.json n'est pas un JSON valide : ${(error as Error).message}`
      );
    }
    try {
      return assertValidDocument(parsed, id);
    } catch (error) {
      throw new InvalidFileError(
        `Le fichier ${id}.json ne respecte pas le schéma : ${(error as Error).message}`
      );
    }
  }

  async write(doc: MetamodelDocument): Promise<void> {
    await this.atomicWrite(this.filePath(doc.id), `${JSON.stringify(doc, null, 2)}\n`);
  }

  private async atomicWrite(target: string, content: string): Promise<void> {
    const dir = path.dirname(target);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(
      dir,
      `.tmp-${path.basename(target)}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    );
    const handle = await open(tmp, 'w');
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(tmp, target);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
    await this.syncDirectory(dir);
  }

  private async syncDirectory(dir = this.dataDir): Promise<void> {
    try {
      const handle = await open(dir, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch {
      // Best effort selon le système de fichiers.
    }
  }

  private referenceFilePath(metamodelId: string, listId: string): string {
    if (!METAMODEL_ID_PATTERN.test(metamodelId) || !REFERENCE_LIST_ID_PATTERN.test(listId)) {
      throw new NotFoundError(`Référentiel introuvable : ${metamodelId}/${listId}`);
    }
    return path.join(this.referencesDir, metamodelId, `${listId}.json`);
  }

  async existsReference(metamodelId: string, listId: string): Promise<boolean> {
    try {
      await access(this.referenceFilePath(metamodelId, listId), fsConstants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async readReference(
    metamodelId: string,
    listId: string,
    expectedNodeTypeId: string
  ): Promise<ReferenceListDocument> {
    const target = this.referenceFilePath(metamodelId, listId);
    let raw: string;
    try {
      raw = await readFile(target, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`Référentiel introuvable : ${metamodelId}/${listId}`);
      }
      throw error;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (error) {
      throw new InvalidFileError(
        `Le référentiel ${metamodelId}/${listId}.json n'est pas un JSON valide : ${(error as Error).message}`
      );
    }
    try {
      return assertValidReferenceDocument(parsed, {
        metamodelId,
        listId,
        nodeTypeId: expectedNodeTypeId,
      });
    } catch (error) {
      throw new InvalidFileError(
        `Le référentiel ${metamodelId}/${listId}.json ne respecte pas le schéma : ${(error as Error).message}`
      );
    }
  }

  async writeReference(doc: ReferenceListDocument): Promise<void> {
    await this.atomicWrite(
      this.referenceFilePath(doc.metamodelId, doc.id),
      `${JSON.stringify(doc, null, 2)}\n`
    );
  }

  async backupReference(metamodelId: string, listId: string): Promise<void> {
    if (!(await this.existsReference(metamodelId, listId))) return;
    const targetDir = path.join(this.backupDir, 'references', metamodelId, listId);
    await mkdir(targetDir, { recursive: true });
    await this.copyBackup(this.referenceFilePath(metamodelId, listId), targetDir);
    await this.pruneBackups(targetDir);
  }

  async backup(id: string): Promise<void> {
    if (!(await this.exists(id))) return;
    const targetDir = path.join(this.backupDir, id);
    await mkdir(targetDir, { recursive: true });
    await this.copyBackup(this.filePath(id), targetDir);
    await this.pruneBackups(targetDir);
  }

  private async copyBackup(source: string, targetDir: string): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(targetDir, `${stamp}.json`);
    await copyFile(source, target, fsConstants.COPYFILE_EXCL).catch(async (error) => {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const suffix = Math.random().toString(16).slice(2, 8);
        await copyFile(source, path.join(targetDir, `${stamp}-${suffix}.json`));
      } else {
        throw error;
      }
    });
  }

  private async pruneBackups(dir: string): Promise<void> {
    const files = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
    const excess = files.length - this.backupKeep;
    for (let i = 0; i < excess; i += 1) {
      await rm(path.join(dir, files[i]), { force: true });
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await rm(this.filePath(id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`Méta-modèle introuvable : ${id}`);
      }
      throw error;
    }
  }

  async health(): Promise<boolean> {
    try {
      await access(this.dataDir, fsConstants.R_OK | fsConstants.W_OK);
      await access(this.referencesDir, fsConstants.R_OK | fsConstants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}
