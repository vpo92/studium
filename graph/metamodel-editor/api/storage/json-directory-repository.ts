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
import type { MetamodelDocument } from '../../shared/types.ts';
import { InvalidFileError, NotFoundError } from '../domain/errors.ts';
import { assertValidDocument } from '../domain/validation.ts';

export interface RepositoryConfig {
  dataDir: string;
  backupDir: string;
  seedFile: string;
  backupKeep: number;
}

export class JsonDirectoryRepository {
  readonly dataDir: string;
  readonly backupDir: string;
  readonly seedFile: string;
  readonly backupKeep: number;

  constructor(config: RepositoryConfig) {
    this.dataDir = path.resolve(config.dataDir);
    this.backupDir = path.resolve(config.backupDir);
    this.seedFile = path.resolve(config.seedFile);
    this.backupKeep = Math.max(1, config.backupKeep);
  }

  filePath(id: string): string {
    return path.join(this.dataDir, `${id}.json`);
  }

  async initialize(): Promise<{ seeded: boolean }> {
    await mkdir(this.dataDir, { recursive: true });
    await mkdir(this.backupDir, { recursive: true });
    await access(this.dataDir, fsConstants.R_OK | fsConstants.W_OK);
    await access(this.backupDir, fsConstants.R_OK | fsConstants.W_OK);

    const existing = await this.listIds();
    if (existing.length > 0) return { seeded: false };

    try {
      const seedStat = await stat(this.seedFile);
      if (!seedStat.isFile()) return { seeded: false };
    } catch {
      return { seeded: false };
    }

    const seedName = path.basename(this.seedFile, '.json');
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(seedName)) return { seeded: false };
    const raw = await readFile(this.seedFile, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    assertValidDocument(parsed, seedName);
    await copyFile(this.seedFile, this.filePath(seedName), fsConstants.COPYFILE_EXCL);
    return { seeded: true };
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
    const target = this.filePath(doc.id);
    const tmp = path.join(
      this.dataDir,
      `.tmp-${doc.id}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    );
    const content = `${JSON.stringify(doc, null, 2)}\n`;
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
    await this.syncDirectory();
  }

  private async syncDirectory(): Promise<void> {
    try {
      const dir = await open(this.dataDir, 'r');
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    } catch {
      // Best effort selon le système de fichiers.
    }
  }

  async backup(id: string): Promise<void> {
    if (!(await this.exists(id))) return;
    const targetDir = path.join(this.backupDir, id);
    await mkdir(targetDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(targetDir, `${stamp}.json`);
    await copyFile(this.filePath(id), target, fsConstants.COPYFILE_EXCL).catch(async (error) => {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const suffix = Math.random().toString(16).slice(2, 8);
        await copyFile(this.filePath(id), path.join(targetDir, `${stamp}-${suffix}.json`));
      } else {
        throw error;
      }
    });
    await this.pruneBackups(targetDir);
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
      return true;
    } catch {
      return false;
    }
  }
}
