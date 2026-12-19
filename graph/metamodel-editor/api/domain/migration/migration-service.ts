import crypto from 'node:crypto';
import type { MetamodelDocument, ReferenceListDocument } from '../../../shared/types.ts';
import type { MigrationGraph, MigrationGraphEdge, MigrationGraphNode, MigrationResponse } from '../../../shared/migration.ts';
import { AppError } from '../errors.ts';
import type { MetamodelService } from '../metamodel-service.ts';
import type { ReferenceService } from '../reference-service.ts';
import { buildMigrationGraph } from './mapper.ts';
import { stableStringify } from './normalize.ts';

export interface MigrationServiceConfig {
  studiumApiUrl: string;
  studiumApiTimeoutMs: number;
}

const NEEDED_REFERENCE_LISTS = [
  'places',
  'ranks',
  'roles',
  'moral-entities',
  'factoid-types',
];

const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const METAMODEL_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

export class MigrationService {
  private readonly metamodels: MetamodelService;
  private readonly references: ReferenceService;
  private readonly config: MigrationServiceConfig;

  constructor(
    metamodels: MetamodelService,
    references: ReferenceService,
    config: MigrationServiceConfig
  ) {
    this.metamodels = metamodels;
    this.references = references;
    this.config = config;
  }

  private async fetchFiche(reference: string): Promise<{ fiche: Record<string, unknown>; fetchedAt: string; durationMs: number }> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.studiumApiTimeoutMs);
    const url = `${this.config.studiumApiUrl.replace(/\/+$/, '')}/prosopography/${encodeURIComponent(reference)}`;
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new AppError(
          504,
          'LEGACY_API_TIMEOUT',
          'API Studium trop lente',
          `L’API Studium n’a pas répondu dans le délai de ${this.config.studiumApiTimeoutMs} ms.`
        );
      }
      throw new AppError(
        502,
        'LEGACY_API_NOT_AVAILABLE',
        'API Studium indisponible',
        `Impossible de joindre l’API Studium : ${(error as Error).message}`
      );
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 404) {
      throw new AppError(404, 'FICHE_NOT_FOUND', 'Fiche introuvable', `Aucune fiche ${reference} dans l’API Studium.`);
    }
    if (!response.ok) {
      throw new AppError(
        502,
        'LEGACY_API_NOT_AVAILABLE',
        'API Studium indisponible',
        `L’API Studium a répondu HTTP ${response.status}.`
      );
    }
    const raw = await response.text();
    if (raw.length > 5 * 1024 * 1024) {
      throw new AppError(
        502,
        'LEGACY_API_INVALID_RESPONSE',
        'Réponse API Studium invalide',
        'La fiche renvoyée dépasse la taille maximale de 5 Mo.'
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new AppError(
        502,
        'LEGACY_API_INVALID_RESPONSE',
        'Réponse API Studium invalide',
        'L’API Studium n’a pas renvoyé un JSON valide.'
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AppError(
        502,
        'LEGACY_API_INVALID_RESPONSE',
        'Réponse API Studium invalide',
        'L’API Studium n’a pas renvoyé un objet fiche.'
      );
    }
    return {
      fiche: parsed as Record<string, unknown>,
      fetchedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    };
  }

  private buildTypeHierarchy(metamodel: MetamodelDocument): Map<string, string | null> {
    return new Map(metamodel.nodeTypes.map((type) => [type.id, type.parentId ?? null]));
  }

  private typeMatches(
    actualType: string,
    allowedTypes: string[],
    parents: Map<string, string | null>
  ): boolean {
    let current: string | null | undefined = actualType;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      if (allowedTypes.includes(current)) return true;
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    return false;
  }

  private validateGraph(metamodel: MetamodelDocument, graph: MigrationGraph): void {
    const nodeTypes = new Map(metamodel.nodeTypes.map((type) => [type.id, type]));
    const relationTypes = new Map(metamodel.relationTypes.map((rel) => [rel.id, rel]));
    const parents = this.buildTypeHierarchy(metamodel);
    const nodeTypeById = new Map<string, string>();
    for (const node of graph.nodes as MigrationGraphNode[]) {
      if (!nodeTypes.has(node.data.type)) {
        throw new AppError(
          422,
          'METAMODEL_INVALID',
          'Méta-modèle incompatible',
          `Le type de nœud « ${node.data.type} » est absent du méta-modèle ${metamodel.id}.`
        );
      }
      nodeTypeById.set(node.data.id, node.data.type);
    }
    for (const edge of graph.edges as MigrationGraphEdge[]) {
      const relation = relationTypes.get(edge.data.type);
      if (!relation) {
        throw new AppError(
          422,
          'METAMODEL_INVALID',
          'Méta-modèle incompatible',
          `Le type de relation « ${edge.data.type} » est absent du méta-modèle ${metamodel.id}.`
        );
      }
      const sourceType = nodeTypeById.get(edge.data.source);
      const targetType = nodeTypeById.get(edge.data.target);
      if (!sourceType || !targetType) {
        throw new AppError(500, 'CONVERSION_FAILED', 'Conversion invalide', `Relation ${edge.data.id} avec extrémité absente.`);
      }
      if (!this.typeMatches(sourceType, relation.source.nodeTypeIds, parents)) {
        throw new AppError(
          422,
          'METAMODEL_INVALID',
          'Méta-modèle incompatible',
          `Relation ${relation.id} : source ${sourceType} non autorisée (${relation.source.nodeTypeIds.join(', ')}).`
        );
      }
      if (!this.typeMatches(targetType, relation.target.nodeTypeIds, parents)) {
        throw new AppError(
          422,
          'METAMODEL_INVALID',
          'Méta-modèle incompatible',
          `Relation ${relation.id} : cible ${targetType} non autorisée (${relation.target.nodeTypeIds.join(', ')}).`
        );
      }
    }
  }

  async getMigration(reference: string, metamodelId = 'daphne'): Promise<MigrationResponse> {
    if (!REFERENCE_PATTERN.test(reference) || reference.includes('..')) {
      throw new AppError(
        400,
        'INVALID_REFERENCE',
        'Référence invalide',
        'La référence doit contenir 1 à 64 caractères alphanumériques, ., _ ou -, sans « .. ».'
      );
    }
    if (!METAMODEL_PATTERN.test(metamodelId)) {
      throw new AppError(400, 'INVALID_REFERENCE', 'Paramètre invalide', 'Identifiant de méta-modèle invalide.');
    }

    const startedAt = Date.now();
    const fetched = await this.fetchFiche(reference);
    let metamodel: MetamodelDocument;
    try {
      metamodel = await this.metamodels.getDocument(metamodelId);
    } catch {
      throw new AppError(
        404,
        'METAMODEL_NOT_FOUND',
        'Méta-modèle introuvable',
        `Le méta-modèle ${metamodelId} est introuvable.`
      );
    }

    const referenceDocuments: Record<string, ReferenceListDocument> = {};
    const referenceListRevisions: Record<string, number> = {};
    for (const listId of NEEDED_REFERENCE_LISTS) {
      if (!metamodel.referenceLists.some((list) => list.id === listId)) continue;
      const doc = await this.references.getReferenceList(metamodelId, listId);
      referenceDocuments[listId] = doc;
      referenceListRevisions[listId] = doc.revision;
    }

    let mapped;
    try {
      mapped = buildMigrationGraph(fetched.fiche, referenceDocuments);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        500,
        'CONVERSION_FAILED',
        'Conversion impossible',
        (error as Error).message || 'Erreur interne de conversion.'
      );
    }
    this.validateGraph(metamodel, mapped.graph);

    const convertedAt = new Date().toISOString();
    const inputsHash = `sha256:${crypto
      .createHash('sha256')
      .update(
        stableStringify({
          specVersion: 1,
          metamodelId,
          metamodelRevision: metamodel.revision,
          referenceListRevisions,
          fiche: fetched.fiche,
        })
      )
      .digest('hex')}`;

    return {
      meta: {
        specVersion: 1,
        metamodelId,
        metamodelRevision: metamodel.revision,
        referenceListRevisions,
        fetchedAt: fetched.fetchedAt,
        convertedAt,
        durationMs: Date.now() - startedAt,
        inputsHash,
      },
      source: {
        reference: String(fetched.fiche.reference ?? reference),
        mongoId: fetched.fiche._id ? String(fetched.fiche._id) : null,
        title: typeof fetched.fiche.title === 'string' ? fetched.fiche.title : '',
        link: typeof fetched.fiche.link === 'string' ? fetched.fiche.link : null,
        fiche: fetched.fiche,
      },
      metamodel: {
        id: metamodel.id,
        name: metamodel.name,
        revision: metamodel.revision,
        nodeTypes: metamodel.nodeTypes.map((type) => type.id),
        relationTypes: metamodel.relationTypes.map((rel) => rel.id),
      },
      graph: mapped.graph,
      diagnostics: {
        warnings: mapped.warnings,
        unmapped: mapped.unmapped,
      },
    };
  }
}
