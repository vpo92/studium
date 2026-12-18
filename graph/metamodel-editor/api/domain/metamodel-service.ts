import type {
  MetamodelCreate,
  MetamodelDocument,
  MetamodelPatch,
  MetamodelSummary,
  NodeType,
  NodeTypeInput,
  NodeTypePatch,
  RelationType,
  RelationTypeInput,
  RelationTypePatch,
  ValidationIssue,
} from '../../shared/types.ts';
import {
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  PreconditionRequiredError,
  ValidationError,
} from './errors.ts';
import {
  assertValidDocument,
  collectDocumentIssues,
  METAMODEL_ID_PATTERN,
  normalizeNodeInput,
  normalizeRelationInput,
} from './validation.ts';

export interface MetamodelRepository {
  initialize(): Promise<{ seeded: boolean }>;
  listIds(): Promise<string[]>;
  exists(id: string): Promise<boolean>;
  read(id: string): Promise<MetamodelDocument>;
  write(doc: MetamodelDocument): Promise<void>;
  backup(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  health(): Promise<boolean>;
}

const NODE_PATCH_KEYS = ['label', 'description', 'group', 'color', 'parentId'] as const;
const RELATION_PATCH_KEYS = ['label', 'description', 'directed', 'source', 'target'] as const;

export class MetamodelService {
  private readonly repo: MetamodelRepository;
  private readonly now: () => Date;
  private readonly queues = new Map<string, Promise<void>>();

  constructor(repo: MetamodelRepository, now: () => Date = () => new Date()) {
    this.repo = repo;
    this.now = now;
  }

  async initialize(): Promise<{ seeded: boolean }> {
    return this.repo.initialize();
  }

  async health(): Promise<boolean> {
    return this.repo.health();
  }

  private assertMetamodelId(id: string): void {
    if (!METAMODEL_ID_PATTERN.test(id)) {
      throw new ValidationError('Identifiant de méta-modèle invalide', [
        {
          path: 'id',
          code: 'INVALID_METAMODEL_ID',
          message: 'Identifiant de méta-modèle invalide.',
        },
      ]);
    }
  }

  private async withLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.queues.set(id, tail);
    try {
      return await run;
    } finally {
      if (this.queues.get(id) === tail) {
        this.queues.delete(id);
      }
    }
  }

  private checkRevision(doc: MetamodelDocument, expectedRevision: number | undefined): void {
    if (expectedRevision === undefined) throw new PreconditionRequiredError();
    if (!Number.isInteger(expectedRevision) || expectedRevision !== doc.revision) {
      throw new PreconditionFailedError(doc.revision);
    }
  }

  private bump(doc: MetamodelDocument, changes: Partial<MetamodelDocument>): MetamodelDocument {
    return {
      ...doc,
      ...changes,
      revision: doc.revision + 1,
      updatedAt: this.now().toISOString(),
    };
  }

  private validateCandidate(
    doc: unknown,
    expectedId: string
  ): MetamodelDocument {
    const issues: ValidationIssue[] | null = collectDocumentIssues(doc, expectedId);
    if (issues && issues.length > 0) {
      throw new ValidationError(`${issues.length} erreur(s) de validation`, issues);
    }
    return doc as MetamodelDocument;
  }

  async listMetamodels(): Promise<MetamodelSummary[]> {
    const ids = await this.repo.listIds();
    const summaries: MetamodelSummary[] = [];
    for (const id of ids) {
      try {
        const doc = await this.repo.read(id);
        summaries.push({
          id: doc.id,
          name: doc.name,
          description: doc.description,
          revision: doc.revision,
          updatedAt: doc.updatedAt,
          nodeTypeCount: doc.nodeTypes.length,
          relationTypeCount: doc.relationTypes.length,
          valid: true,
        });
      } catch (error) {
        summaries.push({
          id,
          name: id,
          description: '',
          revision: 0,
          updatedAt: '',
          nodeTypeCount: 0,
          relationTypeCount: 0,
          valid: false,
          error: error instanceof Error ? error.message : 'Fichier invalide',
        });
      }
    }
    return summaries;
  }

  async getDocument(id: string): Promise<MetamodelDocument> {
    this.assertMetamodelId(id);
    return this.repo.read(id);
  }

  async createMetamodel(input: MetamodelCreate): Promise<MetamodelDocument> {
    const id = input?.id;
    this.assertMetamodelId(id);
    const doc: MetamodelDocument = {
      schemaVersion: 2,
      id,
      name: typeof input.name === 'string' ? input.name.trim() : (input.name as string),
      description: typeof input.description === 'string' ? input.description : '',
      revision: 1,
      updatedAt: this.now().toISOString(),
      referenceLists: [],
      nodeTypes: [],
      relationTypes: [],
    };
    const validated = assertValidDocument(doc, id);
    return this.withLock(id, async () => {
      if (await this.repo.exists(id)) {
        throw new ConflictError(
          'DUPLICATE_METAMODEL_ID',
          `Un méta-modèle avec l'identifiant ${id} existe déjà.`
        );
      }
      await this.repo.write(validated);
      return validated;
    });
  }

  async patchMetamodel(
    id: string,
    patch: MetamodelPatch,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(id);
    const unknown = Object.keys(patch ?? {}).filter((key) => !['name', 'description'].includes(key));
    if (unknown.length > 0) {
      throw new ValidationError('Champ de modification non autorisé', [
        { path: unknown[0], code: 'UNKNOWN_FIELD', message: `Champ inconnu : ${unknown[0]}` },
      ]);
    }
    return this.withLock(id, async () => {
      const doc = await this.repo.read(id);
      this.checkRevision(doc, expectedRevision);
      const changes: Partial<MetamodelDocument> = {};
      if (patch.name !== undefined) changes.name = patch.name.trim();
      if (patch.description !== undefined) changes.description = patch.description;
      const candidate = this.validateCandidate({ ...doc, ...changes }, id);
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async deleteMetamodel(id: string, expectedRevision: number | undefined): Promise<void> {
    this.assertMetamodelId(id);
    await this.withLock(id, async () => {
      const doc = await this.repo.read(id);
      this.checkRevision(doc, expectedRevision);
      await this.repo.backup(id);
      await this.repo.remove(id);
    });
  }

  async putMetamodel(
    id: string,
    input: unknown,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(id);
    const validated = assertValidDocument(input, id);
    return this.withLock(id, async () => {
      const current = await this.repo.read(id);
      this.checkRevision(current, expectedRevision);
      const updated: MetamodelDocument = {
        ...validated,
        id,
        schemaVersion: 2,
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
      };
      await this.repo.backup(id);
      await this.repo.write(updated);
      return updated;
    });
  }

  async importMetamodel(input: unknown): Promise<MetamodelDocument> {
    const validated = assertValidDocument(input);
    const id = validated.id;
    return this.withLock(id, async () => {
      if (await this.repo.exists(id)) {
        throw new ConflictError(
          'DUPLICATE_METAMODEL_ID',
          `Un méta-modèle avec l'identifiant ${id} existe déjà.`
        );
      }
      const imported: MetamodelDocument = {
        ...validated,
        schemaVersion: 2,
        revision: 1,
        updatedAt: this.now().toISOString(),
      };
      await this.repo.write(imported);
      return imported;
    });
  }

  validateDocument(input: unknown): { valid: true } {
    assertValidDocument(input);
    return { valid: true };
  }

  async listNodeTypes(id: string): Promise<NodeType[]> {
    return (await this.getDocument(id)).nodeTypes;
  }

  async createNodeType(
    metamodelId: string,
    input: NodeTypeInput,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    const node = normalizeNodeInput(input as unknown as Record<string, unknown>);
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      if (doc.nodeTypes.some((item) => item.id === node.id)) {
        throw new ValidationError('Type de nœud déjà existant', [
          {
            path: 'id',
            code: 'DUPLICATE_NODE_ID',
            message: `Identifiant de type de nœud en double : ${node.id}`,
          },
        ]);
      }
      const candidate = this.validateCandidate(
        { ...doc, nodeTypes: [...doc.nodeTypes, node] },
        metamodelId
      );
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async updateNodeType(
    metamodelId: string,
    typeId: string,
    patch: NodeTypePatch,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    if (patch && 'id' in (patch as Record<string, unknown>)) {
      throw new ValidationError('Identifiant immuable', [
        { path: 'id', code: 'IMMUTABLE_ID', message: "L'identifiant d'un type est immuable." },
      ]);
    }
    const unknown = Object.keys(patch ?? {}).filter(
      (key) => !NODE_PATCH_KEYS.includes(key as (typeof NODE_PATCH_KEYS)[number])
    );
    if (unknown.length > 0) {
      throw new ValidationError('Champ de modification non autorisé', [
        { path: unknown[0], code: 'UNKNOWN_FIELD', message: `Champ inconnu : ${unknown[0]}` },
      ]);
    }
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      const index = doc.nodeTypes.findIndex((item) => item.id === typeId);
      if (index === -1) throw new NotFoundError(`Type de nœud introuvable : ${typeId}`);
      const current = doc.nodeTypes[index];
      const nextNode: NodeType = {
        ...current,
        ...patch,
        id: current.id,
        label: patch.label !== undefined ? patch.label.trim() : current.label,
      };
      const nodeTypes = [...doc.nodeTypes];
      nodeTypes[index] = nextNode;
      const candidate = this.validateCandidate({ ...doc, nodeTypes }, metamodelId);
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async deleteNodeType(
    metamodelId: string,
    typeId: string,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      if (!doc.nodeTypes.some((item) => item.id === typeId)) {
        throw new NotFoundError(`Type de nœud introuvable : ${typeId}`);
      }
      const blockingRelations = doc.relationTypes.filter(
        (relation) =>
          relation.source.nodeTypeIds.includes(typeId) ||
          relation.target.nodeTypeIds.includes(typeId)
      );
      const children = doc.nodeTypes.filter((node) => node.parentId === typeId);
      const referenceLists = (doc.referenceLists ?? []).filter(
        (list) => list.nodeTypeId === typeId
      );
      if (blockingRelations.length > 0 || children.length > 0 || referenceLists.length > 0) {
        const parts: string[] = [];
        if (blockingRelations.length > 0) {
          parts.push(`relations : ${blockingRelations.map((r) => r.id).join(', ')}`);
        }
        if (children.length > 0) {
          parts.push(`types enfants : ${children.map((n) => n.id).join(', ')}`);
        }
        if (referenceLists.length > 0) {
          parts.push(`référentiels : ${referenceLists.map((l) => l.id).join(', ')}`);
        }
        throw new ConflictError(
          'NODE_TYPE_IN_USE',
          `Le type ${typeId} est utilisé par ${parts.join(' ; ')}.`
        );
      }
      const candidate = this.validateCandidate(
        { ...doc, nodeTypes: doc.nodeTypes.filter((item) => item.id !== typeId) },
        metamodelId
      );
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async listRelationTypes(id: string): Promise<RelationType[]> {
    return (await this.getDocument(id)).relationTypes;
  }

  async createRelationType(
    metamodelId: string,
    input: RelationTypeInput,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    const relation = normalizeRelationInput(input as unknown as Record<string, unknown>);
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      if (doc.relationTypes.some((item) => item.id === relation.id)) {
        throw new ValidationError('Type de relation déjà existant', [
          {
            path: 'id',
            code: 'DUPLICATE_RELATION_ID',
            message: `Identifiant de type de relation en double : ${relation.id}`,
          },
        ]);
      }
      const candidate = this.validateCandidate(
        { ...doc, relationTypes: [...doc.relationTypes, relation] },
        metamodelId
      );
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async updateRelationType(
    metamodelId: string,
    relationId: string,
    patch: RelationTypePatch,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    if (patch && 'id' in (patch as Record<string, unknown>)) {
      throw new ValidationError('Identifiant immuable', [
        { path: 'id', code: 'IMMUTABLE_ID', message: "L'identifiant d'un type est immuable." },
      ]);
    }
    const unknown = Object.keys(patch ?? {}).filter(
      (key) => !RELATION_PATCH_KEYS.includes(key as (typeof RELATION_PATCH_KEYS)[number])
    );
    if (unknown.length > 0) {
      throw new ValidationError('Champ de modification non autorisé', [
        { path: unknown[0], code: 'UNKNOWN_FIELD', message: `Champ inconnu : ${unknown[0]}` },
      ]);
    }
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      const index = doc.relationTypes.findIndex((item) => item.id === relationId);
      if (index === -1) throw new NotFoundError(`Type de relation introuvable : ${relationId}`);
      const current = doc.relationTypes[index];
      const nextRelation: RelationType = {
        ...current,
        ...patch,
        id: current.id,
        label: patch.label !== undefined ? patch.label.trim() : current.label,
        source: patch.source ? { nodeTypeIds: [...patch.source.nodeTypeIds] } : current.source,
        target: patch.target ? { nodeTypeIds: [...patch.target.nodeTypeIds] } : current.target,
      };
      const relationTypes = [...doc.relationTypes];
      relationTypes[index] = nextRelation;
      const candidate = this.validateCandidate({ ...doc, relationTypes }, metamodelId);
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }

  async deleteRelationType(
    metamodelId: string,
    relationId: string,
    expectedRevision: number | undefined
  ): Promise<MetamodelDocument> {
    this.assertMetamodelId(metamodelId);
    return this.withLock(metamodelId, async () => {
      const doc = await this.repo.read(metamodelId);
      this.checkRevision(doc, expectedRevision);
      if (!doc.relationTypes.some((item) => item.id === relationId)) {
        throw new NotFoundError(`Type de relation introuvable : ${relationId}`);
      }
      const candidate = this.validateCandidate(
        {
          ...doc,
          relationTypes: doc.relationTypes.filter((item) => item.id !== relationId),
        },
        metamodelId
      );
      const updated = this.bump(candidate, {});
      await this.repo.write(updated);
      return updated;
    });
  }
}
