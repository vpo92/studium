import type {
  MetamodelDocument,
  NodeType,
  RelationEndpoint,
  RelationType,
  ValidationIssue,
} from '../../shared/types.ts';
import { ValidationError } from './errors.ts';

export const METAMODEL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const TYPE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
export const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown, min = 0, max = Infinity): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: string[],
  path: string,
  issues: ValidationIssue[]
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      issues.push({
        path: `${path}.${key}`,
        code: 'UNKNOWN_FIELD',
        message: `Champ inconnu : ${key}`,
      });
    }
  }
}

function validateEndpoint(
  endpoint: unknown,
  path: string,
  nodeIds: Set<string>,
  issues: ValidationIssue[]
): void {
  if (!isRecord(endpoint)) {
    issues.push({ path, code: 'INVALID_ENDPOINT', message: 'Extrémité de relation invalide.' });
    return;
  }
  checkAllowedKeys(endpoint, ['nodeTypeIds'], path, issues);
  const ids = endpoint.nodeTypeIds;
  if (!Array.isArray(ids) || ids.length === 0) {
    issues.push({
      path: `${path}.nodeTypeIds`,
      code: 'EMPTY_ENDPOINT_TYPES',
      message: 'Au moins un type de nœud est requis.',
    });
    return;
  }
  const seen = new Set<string>();
  ids.forEach((rawId, index) => {
    const idPath = `${path}.nodeTypeIds[${index}]`;
    if (!isString(rawId) || !TYPE_ID_PATTERN.test(rawId)) {
      issues.push({ path: idPath, code: 'INVALID_ID', message: 'Identifiant de type invalide.' });
      return;
    }
    if (seen.has(rawId)) {
      issues.push({
        path: idPath,
        code: 'DUPLICATE_ENDPOINT_TYPE',
        message: `Type de nœud présent plusieurs fois : ${rawId}`,
      });
    }
    seen.add(rawId);
    if (!nodeIds.has(rawId)) {
      issues.push({
        path: idPath,
        code: 'UNKNOWN_ENDPOINT_TYPE',
        message: `Type de nœud inconnu : ${rawId}`,
      });
    }
  });
}

/**
 * Valide la structure et les règles métier d'un document de méta-modèle.
 * Retourne la liste des problèmes sans lever d'exception.
 */
export function collectDocumentIssues(input: unknown, expectedId?: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return [{ path: '', code: 'INVALID_DOCUMENT', message: 'Le document doit être un objet JSON.' }];
  }

  checkAllowedKeys(
    input,
    [
      'schemaVersion',
      'id',
      'name',
      'description',
      'revision',
      'updatedAt',
      'nodeTypes',
      'relationTypes',
    ],
    '',
    issues
  );

  if (input.schemaVersion !== 1) {
    issues.push({
      path: 'schemaVersion',
      code: 'INVALID_SCHEMA_VERSION',
      message: 'schemaVersion doit être égal à 1.',
    });
  }

  if (!isString(input.id) || !METAMODEL_ID_PATTERN.test(input.id)) {
    issues.push({
      path: 'id',
      code: 'INVALID_METAMODEL_ID',
      message: 'Identifiant de méta-modèle invalide (minuscules, chiffres, _ ou -, 64 caractères max).',
    });
  } else if (expectedId !== undefined && input.id !== expectedId) {
    issues.push({
      path: 'id',
      code: 'ID_FILENAME_MISMATCH',
      message: `L'identifiant du document (${input.id}) doit correspondre à celui attendu (${expectedId}).`,
    });
  }

  if (!isString(input.name, 1, 80)) {
    issues.push({ path: 'name', code: 'INVALID_NAME', message: 'Le nom doit contenir 1 à 80 caractères.' });
  }
  if (!isString(input.description, 0, 500)) {
    issues.push({
      path: 'description',
      code: 'INVALID_DESCRIPTION',
      message: 'La description doit contenir au plus 500 caractères.',
    });
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1) {
    issues.push({
      path: 'revision',
      code: 'INVALID_REVISION',
      message: 'La révision doit être un entier supérieur ou égal à 1.',
    });
  }
  if (!isString(input.updatedAt) || Number.isNaN(Date.parse(input.updatedAt))) {
    issues.push({
      path: 'updatedAt',
      code: 'INVALID_DATE',
      message: 'updatedAt doit être une date ISO 8601 valide.',
    });
  }

  if (!Array.isArray(input.nodeTypes)) {
    issues.push({ path: 'nodeTypes', code: 'INVALID_LIST', message: 'nodeTypes doit être un tableau.' });
  }
  if (!Array.isArray(input.relationTypes)) {
    issues.push({
      path: 'relationTypes',
      code: 'INVALID_LIST',
      message: 'relationTypes doit être un tableau.',
    });
  }

  const nodeIds = new Set<string>();
  const parents = new Map<string, string | null>();
  const nodeIndexById = new Map<string, number>();
  const nodeTypes = Array.isArray(input.nodeTypes) ? input.nodeTypes : [];

  nodeTypes.forEach((rawNode, index) => {
    const path = `nodeTypes[${index}]`;
    if (!isRecord(rawNode)) {
      issues.push({ path, code: 'INVALID_NODE_TYPE', message: 'Type de nœud invalide.' });
      return;
    }
    checkAllowedKeys(
      rawNode,
      ['id', 'label', 'description', 'group', 'color', 'parentId'],
      path,
      issues
    );

    const nodeId = rawNode.id;
    if (!isString(nodeId) || !TYPE_ID_PATTERN.test(nodeId)) {
      issues.push({
        path: `${path}.id`,
        code: 'INVALID_ID',
        message: 'Identifiant invalide (lettre initiale, lettres/chiffres/underscores).',
      });
    } else {
      if (nodeIds.has(nodeId)) {
        issues.push({
          path: `${path}.id`,
          code: 'DUPLICATE_NODE_ID',
          message: `Identifiant de type de nœud en double : ${nodeId}`,
        });
      }
      nodeIds.add(nodeId);
      if (!nodeIndexById.has(nodeId)) nodeIndexById.set(nodeId, index);
    }

    if (!isString(rawNode.label, 1, 80)) {
      issues.push({ path: `${path}.label`, code: 'INVALID_LABEL', message: 'Libellé requis (1 à 80 caractères).' });
    }
    if (!isString(rawNode.description, 0, 500)) {
      issues.push({
        path: `${path}.description`,
        code: 'INVALID_DESCRIPTION',
        message: 'Description invalide (500 caractères max).',
      });
    }
    if (!isString(rawNode.group, 0, 80)) {
      issues.push({ path: `${path}.group`, code: 'INVALID_GROUP', message: 'Groupe invalide (80 caractères max).' });
    }
    if (!isString(rawNode.color) || !COLOR_PATTERN.test(rawNode.color)) {
      issues.push({ path: `${path}.color`, code: 'INVALID_COLOR', message: 'Couleur attendue au format #RRGGBB.' });
    }
    const parentId = rawNode.parentId;
    if (parentId !== null && parentId !== undefined) {
      if (!isString(parentId) || !TYPE_ID_PATTERN.test(parentId)) {
        issues.push({ path: `${path}.parentId`, code: 'INVALID_ID', message: 'parentId invalide.' });
      } else {
        if (isString(nodeId)) parents.set(nodeId, parentId);
        else parents.set(`#${index}`, parentId);
      }
    } else if (isString(nodeId)) {
      parents.set(nodeId, null);
    }
  });

  // Vérification des parents et des cycles
  for (const [nodeKey, parentId] of parents) {
    if (parentId === null) continue;
    const index = nodeIndexById.get(nodeKey);
    const path = index !== undefined ? `nodeTypes[${index}].parentId` : `nodeTypes.${nodeKey}.parentId`;
    if (!nodeIds.has(parentId)) {
      issues.push({
        path,
        code: 'UNKNOWN_PARENT',
        message: `Type parent inconnu : ${parentId}`,
      });
      continue;
    }
    if (parentId === nodeKey) {
      issues.push({
        path,
        code: 'INHERITANCE_CYCLE',
        message: `Un type ne peut pas être son propre parent : ${nodeKey}`,
      });
      continue;
    }
    let cursor: string | null | undefined = parentId;
    const visited = new Set<string>([nodeKey]);
    while (cursor) {
      if (visited.has(cursor)) {
        issues.push({
          path,
          code: 'INHERITANCE_CYCLE',
          message: `Cycle d'héritage détecté pour ${nodeKey}.`,
        });
        break;
      }
      visited.add(cursor);
      cursor = parents.get(cursor) ?? null;
    }
  }

  const relationIds = new Set<string>();
  const relationTypes = Array.isArray(input.relationTypes) ? input.relationTypes : [];
  relationTypes.forEach((rawRelation, index) => {
    const path = `relationTypes[${index}]`;
    if (!isRecord(rawRelation)) {
      issues.push({ path, code: 'INVALID_RELATION_TYPE', message: 'Type de relation invalide.' });
      return;
    }
    checkAllowedKeys(
      rawRelation,
      ['id', 'label', 'description', 'directed', 'source', 'target'],
      path,
      issues
    );

    const relId = rawRelation.id;
    if (!isString(relId) || !TYPE_ID_PATTERN.test(relId)) {
      issues.push({
        path: `${path}.id`,
        code: 'INVALID_ID',
        message: 'Identifiant invalide (lettre initiale, lettres/chiffres/underscores).',
      });
    } else {
      if (relationIds.has(relId)) {
        issues.push({
          path: `${path}.id`,
          code: 'DUPLICATE_RELATION_ID',
          message: `Identifiant de type de relation en double : ${relId}`,
        });
      }
      relationIds.add(relId);
    }

    if (!isString(rawRelation.label, 1, 80)) {
      issues.push({ path: `${path}.label`, code: 'INVALID_LABEL', message: 'Libellé requis (1 à 80 caractères).' });
    }
    if (!isString(rawRelation.description, 0, 500)) {
      issues.push({
        path: `${path}.description`,
        code: 'INVALID_DESCRIPTION',
        message: 'Description invalide (500 caractères max).',
      });
    }
    if (typeof rawRelation.directed !== 'boolean') {
      issues.push({ path: `${path}.directed`, code: 'INVALID_BOOLEAN', message: 'directed doit être un booléen.' });
    }
    validateEndpoint(rawRelation.source, `${path}.source`, nodeIds, issues);
    validateEndpoint(rawRelation.target, `${path}.target`, nodeIds, issues);
  });

  return issues;
}

export function assertValidDocument(input: unknown, expectedId?: string): MetamodelDocument {
  const issues = collectDocumentIssues(input, expectedId);
  if (issues.length > 0) {
    throw new ValidationError(`${issues.length} erreur(s) de validation`, issues);
  }
  return input as MetamodelDocument;
}

export function normalizeNodeInput(input: Record<string, unknown>): NodeType {
  const node: NodeType = {
    id: input.id as string,
    label: typeof input.label === 'string' ? input.label.trim() : (input.label as string),
    description: typeof input.description === 'string' ? input.description : '',
    group: typeof input.group === 'string' ? input.group : '',
    color: typeof input.color === 'string' ? input.color : '#F2C94C',
    parentId:
      input.parentId === undefined || input.parentId === null
        ? null
        : (input.parentId as string),
  };
  return node;
}

export function normalizeRelationInput(input: Record<string, unknown>): RelationType {
  const source = input.source as Partial<RelationEndpoint> | undefined;
  const target = input.target as Partial<RelationEndpoint> | undefined;
  return {
    id: input.id as string,
    label: typeof input.label === 'string' ? input.label.trim() : (input.label as string),
    description: typeof input.description === 'string' ? input.description : '',
    directed: input.directed === undefined ? true : (input.directed as boolean),
    source: { nodeTypeIds: Array.isArray(source?.nodeTypeIds) ? [...source.nodeTypeIds] : [] },
    target: { nodeTypeIds: Array.isArray(target?.nodeTypeIds) ? [...target.nodeTypeIds] : [] },
  };
}
