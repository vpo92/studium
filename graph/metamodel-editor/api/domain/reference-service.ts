import type {
  MetamodelDocument,
  ReferenceItem,
  ReferenceItemInput,
  ReferenceItemPatch,
  ReferenceListDefinition,
  ReferenceListDocument,
  ReferenceListSummary,
} from '../../shared/types.ts';
import {
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  PreconditionRequiredError,
  ValidationError,
} from './errors.ts';
import type { MetamodelService } from './metamodel-service.ts';
import {
  assertValidReferenceDocument,
  normalizeReferenceItemInput,
  normalizeReferenceItemPatch,
} from './validation.ts';

export interface ReferenceRepository {
  existsReference(metamodelId: string, listId: string): Promise<boolean>;
  readReference(
    metamodelId: string,
    listId: string,
    expectedNodeTypeId: string
  ): Promise<ReferenceListDocument>;
  writeReference(doc: ReferenceListDocument): Promise<void>;
  backupReference(metamodelId: string, listId: string): Promise<void>;
}

const ITEM_PATCH_KEYS = [
  'label',
  'description',
  'aliases',
  'parentId',
  'active',
  'externalIds',
  'validFrom',
  'validTo',
  'metadata',
] as const;

export class ReferenceService {
  private readonly repo: ReferenceRepository;
  private readonly metamodels: Pick<MetamodelService, 'getDocument'>;
  private readonly now: () => Date;
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    repo: ReferenceRepository,
    metamodels: Pick<MetamodelService, 'getDocument'>,
    now: () => Date = () => new Date()
  ) {
    this.repo = repo;
    this.metamodels = metamodels;
    this.now = now;
  }

  private key(metamodelId: string, listId: string): string {
    return `${metamodelId}/${listId}`;
  }

  private async withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.queues.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    }
  }

  private checkRevision(doc: ReferenceListDocument, expectedRevision: number | undefined): void {
    if (expectedRevision === undefined) throw new PreconditionRequiredError();
    if (!Number.isInteger(expectedRevision) || expectedRevision !== doc.revision) {
      throw new PreconditionFailedError(doc.revision);
    }
  }

  private expectation(metamodelId: string, list: ReferenceListDefinition) {
    return { metamodelId, listId: list.id, nodeTypeId: list.nodeTypeId };
  }

  private emptyDocument(
    metamodelId: string,
    list: ReferenceListDefinition,
    updatedAt: string
  ): ReferenceListDocument {
    return {
      schemaVersion: 1,
      id: list.id,
      metamodelId,
      nodeTypeId: list.nodeTypeId,
      revision: 1,
      updatedAt,
      items: [],
    };
  }

  private async resolve(
    metamodelId: string,
    listId: string
  ): Promise<{ metamodel: MetamodelDocument; list: ReferenceListDefinition }> {
    const metamodel = await this.metamodels.getDocument(metamodelId);
    const list = metamodel.referenceLists.find((item) => item.id === listId);
    if (!list) throw new NotFoundError(`Référentiel introuvable : ${listId}`);
    return { metamodel, list };
  }

  /** Crée le fichier vide au premier accès si un référentiel déclaré n'a pas encore de fichier. */
  private async ensureReference(
    metamodelId: string,
    list: ReferenceListDefinition
  ): Promise<ReferenceListDocument> {
    return this.withLock(this.key(metamodelId, list.id), async () => {
      if (await this.repo.existsReference(metamodelId, list.id)) {
        return this.repo.readReference(metamodelId, list.id, list.nodeTypeId);
      }
      const empty = assertValidReferenceDocument(
        this.emptyDocument(metamodelId, list, this.now().toISOString()),
        this.expectation(metamodelId, list)
      );
      await this.repo.writeReference(empty);
      return empty;
    });
  }

  async listReferenceLists(metamodelId: string): Promise<ReferenceListSummary[]> {
    const metamodel = await this.metamodels.getDocument(metamodelId);
    const summaries: ReferenceListSummary[] = [];
    for (const list of metamodel.referenceLists) {
      const doc = await this.ensureReference(metamodelId, list);
      summaries.push({
        ...list,
        revision: doc.revision,
        updatedAt: doc.updatedAt,
        itemCount: doc.items.length,
        activeCount: doc.items.filter((item) => item.active).length,
      });
    }
    return summaries;
  }

  async getReferenceList(metamodelId: string, listId: string): Promise<ReferenceListDocument> {
    const { list } = await this.resolve(metamodelId, listId);
    return this.ensureReference(metamodelId, list);
  }

  /**
   * Remplace l'ensemble des valeurs d'un référentiel (synchronisation en lot).
   * Contrôle optimiste sur la révision du référentiel, sauvegarde puis écriture atomique.
   */
  async replaceReferenceItems(
    metamodelId: string,
    listId: string,
    items: ReferenceItem[],
    expectedRevision: number | undefined
  ): Promise<ReferenceListDocument> {
    const { list } = await this.resolve(metamodelId, listId);
    const expected = this.expectation(metamodelId, list);
    return this.withLock(this.key(metamodelId, listId), async () => {
      const exists = await this.repo.existsReference(metamodelId, listId);
      const current = exists
        ? await this.repo.readReference(metamodelId, listId, list.nodeTypeId)
        : assertValidReferenceDocument(
            this.emptyDocument(metamodelId, list, this.now().toISOString()),
            expected
          );
      this.checkRevision(current, expectedRevision);
      const normalizedItems = items.map((item) =>
        normalizeReferenceItemInput(item as unknown as Record<string, unknown>)
      );
      const candidate: ReferenceListDocument = {
        ...current,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
        items: normalizedItems,
      };
      const validated = this.validateCandidate(candidate, expected);
      if (exists) await this.repo.backupReference(metamodelId, listId);
      await this.repo.writeReference(validated);
      return validated;
    });
  }

  async getReferenceItem(
    metamodelId: string,
    listId: string,
    itemId: string
  ): Promise<ReferenceItem> {
    const doc = await this.getReferenceList(metamodelId, listId);
    const item = doc.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new NotFoundError(`Valeur de référence introuvable : ${itemId}`);
    return item;
  }

  private validateCandidate(
    candidate: ReferenceListDocument,
    expected: { metamodelId: string; listId: string; nodeTypeId: string }
  ): ReferenceListDocument {
    return assertValidReferenceDocument(candidate, expected);
  }

  async createReferenceItem(
    metamodelId: string,
    listId: string,
    input: ReferenceItemInput,
    expectedRevision: number | undefined
  ): Promise<ReferenceListDocument> {
    const { list } = await this.resolve(metamodelId, listId);
    const expected = this.expectation(metamodelId, list);
    return this.withLock(this.key(metamodelId, listId), async () => {
      let current: ReferenceListDocument;
      if (await this.repo.existsReference(metamodelId, listId)) {
        current = await this.repo.readReference(metamodelId, listId, list.nodeTypeId);
      } else {
        current = assertValidReferenceDocument(
          this.emptyDocument(metamodelId, list, this.now().toISOString()),
          expected
        );
      }
      this.checkRevision(current, expectedRevision);
      const item = normalizeReferenceItemInput(input as unknown as Record<string, unknown>);
      const candidate: ReferenceListDocument = {
        ...current,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
        items: [...current.items, item],
      };
      const validated = this.validateCandidate(candidate, expected);
      await this.repo.writeReference(validated);
      return validated;
    });
  }

  async updateReferenceItem(
    metamodelId: string,
    listId: string,
    itemId: string,
    patch: ReferenceItemPatch,
    expectedRevision: number | undefined
  ): Promise<ReferenceListDocument> {
    const { list } = await this.resolve(metamodelId, listId);
    const expected = this.expectation(metamodelId, list);
    if (patch && 'id' in (patch as Record<string, unknown>)) {
      throw new ValidationError('Identifiant immuable', [
        { path: 'id', code: 'IMMUTABLE_ID', message: "L'identifiant d'une valeur est immuable." },
      ]);
    }
    const unknown = Object.keys(patch ?? {}).filter(
      (key) => !ITEM_PATCH_KEYS.includes(key as (typeof ITEM_PATCH_KEYS)[number])
    );
    if (unknown.length > 0) {
      throw new ValidationError('Champ de modification non autorisé', [
        { path: unknown[0], code: 'UNKNOWN_FIELD', message: `Champ inconnu : ${unknown[0]}` },
      ]);
    }
    return this.withLock(this.key(metamodelId, listId), async () => {
      if (!(await this.repo.existsReference(metamodelId, listId))) {
        throw new NotFoundError(`Valeur de référence introuvable : ${itemId}`);
      }
      const current = await this.repo.readReference(metamodelId, listId, list.nodeTypeId);
      this.checkRevision(current, expectedRevision);
      const index = current.items.findIndex((item) => item.id === itemId);
      if (index === -1) throw new NotFoundError(`Valeur de référence introuvable : ${itemId}`);
      const itemPatch = normalizeReferenceItemPatch(patch as unknown as Record<string, unknown>);
      const nextItem: ReferenceItem = { ...current.items[index], ...itemPatch, id: itemId };
      const items = [...current.items];
      items[index] = nextItem;
      const candidate: ReferenceListDocument = {
        ...current,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
        items,
      };
      const validated = this.validateCandidate(candidate, expected);
      await this.repo.writeReference(validated);
      return validated;
    });
  }

  async deleteReferenceItem(
    metamodelId: string,
    listId: string,
    itemId: string,
    expectedRevision: number | undefined
  ): Promise<ReferenceListDocument> {
    const { list } = await this.resolve(metamodelId, listId);
    const expected = this.expectation(metamodelId, list);
    return this.withLock(this.key(metamodelId, listId), async () => {
      if (!(await this.repo.existsReference(metamodelId, listId))) {
        throw new NotFoundError(`Valeur de référence introuvable : ${itemId}`);
      }
      const current = await this.repo.readReference(metamodelId, listId, list.nodeTypeId);
      this.checkRevision(current, expectedRevision);
      const item = current.items.find((candidate) => candidate.id === itemId);
      if (!item) throw new NotFoundError(`Valeur de référence introuvable : ${itemId}`);
      const children = current.items.filter((candidate) => candidate.parentId === itemId);
      if (children.length > 0) {
        throw new ConflictError(
          'REFERENCE_ITEM_IN_USE',
          `La valeur ${itemId} est parente de : ${children.map((child) => child.id).join(', ')}.`
        );
      }
      const candidate: ReferenceListDocument = {
        ...current,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
        items: current.items.filter((entry) => entry.id !== itemId),
      };
      const validated = this.validateCandidate(candidate, expected);
      await this.repo.backupReference(metamodelId, listId);
      await this.repo.writeReference(validated);
      return validated;
    });
  }
}
