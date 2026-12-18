import type {
  MetamodelDocument,
  NodeType,
  ReferenceItem,
  ReferenceItemPatch,
  ReferenceListDefinition,
  ReferenceListDocument,
  RelationEndpoint,
  RelationType,
  ValidationIssue,
} from '../../shared/types.ts';
import { ValidationError } from './errors.ts';

export const METAMODEL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const TYPE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
export const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
export const REFERENCE_LIST_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const REFERENCE_ITEM_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown, min = 0, max = Infinity): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

/**
 * Migration des documents de méta-modèle v1 vers v2 : ajout de `referenceLists`.
 * Un document v2 ou d'une version inconnue est retourné tel quel.
 */
export function migrateDocument(input: unknown): unknown {
  if (!isRecord(input) || input.schemaVersion !== 1) return input;
  const { schemaVersion: _version, ...rest } = input;
  return {
    ...rest,
    schemaVersion: 2,
    referenceLists: Array.isArray(input.referenceLists) ? input.referenceLists : [],
  };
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
export function collectDocumentIssues(rawInput: unknown, expectedId?: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const input = migrateDocument(rawInput);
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
      'referenceLists',
      'nodeTypes',
      'relationTypes',
    ],
    '',
    issues
  );

  if (input.schemaVersion !== 2) {
    issues.push({
      path: 'schemaVersion',
      code: 'INVALID_SCHEMA_VERSION',
      message: 'schemaVersion doit être égal à 2 (ou 1 pour un document à migrer).',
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
  if (!Array.isArray(input.referenceLists)) {
    issues.push({
      path: 'referenceLists',
      code: 'INVALID_LIST',
      message: 'referenceLists doit être un tableau.',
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

  const referenceLists = Array.isArray(input.referenceLists) ? input.referenceLists : [];
  const referenceListIds = new Set<string>();
  const referenceNodeTypeIds = new Set<string>();
  referenceLists.forEach((rawList, index) => {
    const path = `referenceLists[${index}]`;
    if (!isRecord(rawList)) {
      issues.push({
        path,
        code: 'INVALID_REFERENCE_LIST',
        message: 'Définition de référentiel invalide.',
      });
      return;
    }
    checkAllowedKeys(rawList, ['id', 'label', 'nodeTypeId', 'hierarchical'], path, issues);

    const listId = rawList.id;
    if (!isString(listId) || !REFERENCE_LIST_ID_PATTERN.test(listId)) {
      issues.push({
        path: `${path}.id`,
        code: 'INVALID_REFERENCE_LIST_ID',
        message: 'Identifiant de référentiel invalide (minuscules, chiffres, _ ou -).',
      });
    } else {
      if (referenceListIds.has(listId)) {
        issues.push({
          path: `${path}.id`,
          code: 'DUPLICATE_REFERENCE_LIST_ID',
          message: `Identifiant de référentiel en double : ${listId}`,
        });
      }
      referenceListIds.add(listId);
    }

    if (!isString(rawList.label, 1, 80)) {
      issues.push({
        path: `${path}.label`,
        code: 'INVALID_LABEL',
        message: 'Libellé requis (1 à 80 caractères).',
      });
    }

    const nodeTypeId = rawList.nodeTypeId;
    if (!isString(nodeTypeId) || !TYPE_ID_PATTERN.test(nodeTypeId)) {
      issues.push({
        path: `${path}.nodeTypeId`,
        code: 'INVALID_ID',
        message: 'Identifiant de type de nœud invalide.',
      });
    } else {
      if (!nodeIds.has(nodeTypeId)) {
        issues.push({
          path: `${path}.nodeTypeId`,
          code: 'UNKNOWN_NODE_TYPE',
          message: `Type de nœud inconnu pour le référentiel : ${nodeTypeId}`,
        });
      }
      if (referenceNodeTypeIds.has(nodeTypeId)) {
        issues.push({
          path: `${path}.nodeTypeId`,
          code: 'DUPLICATE_REFERENCE_NODE_TYPE',
          message: `Un référentiel existe déjà pour le type de nœud : ${nodeTypeId}`,
        });
      }
      referenceNodeTypeIds.add(nodeTypeId);
    }

    if (typeof rawList.hierarchical !== 'boolean') {
      issues.push({
        path: `${path}.hierarchical`,
        code: 'INVALID_BOOLEAN',
        message: 'hierarchical doit être un booléen.',
      });
    }
  });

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
  const migrated = migrateDocument(input);
  const issues = collectDocumentIssues(migrated, expectedId);
  if (issues.length > 0) {
    throw new ValidationError(`${issues.length} erreur(s) de validation`, issues);
  }
  return migrated as MetamodelDocument;
}

function normalizeReferenceStoredItem(raw: Record<string, unknown>): ReferenceItem {
  return {
    id: raw.id as string,
    label: raw.label as string,
    description: typeof raw.description === 'string' ? raw.description : '',
    aliases: Array.isArray(raw.aliases) ? [...(raw.aliases as string[])] : [],
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    active: raw.active === undefined ? true : (raw.active as boolean),
    externalIds: isRecord(raw.externalIds)
      ? { ...(raw.externalIds as Record<string, string>) }
      : {},
    validFrom: typeof raw.validFrom === 'string' ? raw.validFrom : null,
    validTo: typeof raw.validTo === 'string' ? raw.validTo : null,
    metadata: isRecord(raw.metadata) ? { ...raw.metadata } : {},
  };
}

export interface ReferenceExpectation {
  metamodelId: string;
  listId: string;
  nodeTypeId: string;
}

/**
 * Valide un fichier de référentiel et ses règles internes (ids uniques,
 * parents connus, absence de cycle, champs autorisés).
 */
export function collectReferenceIssues(
  input: unknown,
  expected: ReferenceExpectation
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return [
      {
        path: '',
        code: 'INVALID_REFERENCE_DOCUMENT',
        message: 'Le référentiel doit être un objet JSON.',
      },
    ];
  }
  checkAllowedKeys(
    input,
    ['schemaVersion', 'id', 'metamodelId', 'nodeTypeId', 'revision', 'updatedAt', 'items'],
    '',
    issues
  );

  if (input.schemaVersion !== 1) {
    issues.push({
      path: 'schemaVersion',
      code: 'INVALID_SCHEMA_VERSION',
      message: 'schemaVersion du référentiel doit être égal à 1.',
    });
  }
  if (!isString(input.id) || !REFERENCE_LIST_ID_PATTERN.test(input.id)) {
    issues.push({
      path: 'id',
      code: 'INVALID_REFERENCE_LIST_ID',
      message: 'Identifiant de référentiel invalide.',
    });
  } else if (input.id !== expected.listId) {
    issues.push({
      path: 'id',
      code: 'ID_FILENAME_MISMATCH',
      message: `L'identifiant du référentiel (${input.id}) doit correspondre à celui attendu (${expected.listId}).`,
    });
  }
  if (!isString(input.metamodelId) || !METAMODEL_ID_PATTERN.test(input.metamodelId)) {
    issues.push({
      path: 'metamodelId',
      code: 'INVALID_METAMODEL_ID',
      message: 'Identifiant de méta-modèle invalide.',
    });
  } else if (input.metamodelId !== expected.metamodelId) {
    issues.push({
      path: 'metamodelId',
      code: 'REFERENCE_METAMODEL_MISMATCH',
      message: `Le référentiel appartient à ${input.metamodelId} au lieu de ${expected.metamodelId}.`,
    });
  }
  if (!isString(input.nodeTypeId) || !TYPE_ID_PATTERN.test(input.nodeTypeId)) {
    issues.push({
      path: 'nodeTypeId',
      code: 'INVALID_ID',
      message: 'Type de nœud du référentiel invalide.',
    });
  } else if (input.nodeTypeId !== expected.nodeTypeId) {
    issues.push({
      path: 'nodeTypeId',
      code: 'REFERENCE_NODE_TYPE_MISMATCH',
      message: `Le référentiel cible ${input.nodeTypeId} au lieu de ${expected.nodeTypeId}.`,
    });
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1) {
    issues.push({
      path: 'revision',
      code: 'INVALID_REVISION',
      message: 'La révision du référentiel doit être un entier supérieur ou égal à 1.',
    });
  }
  if (!isString(input.updatedAt) || Number.isNaN(Date.parse(input.updatedAt))) {
    issues.push({
      path: 'updatedAt',
      code: 'INVALID_DATE',
      message: 'updatedAt doit être une date ISO 8601 valide.',
    });
  }

  if (!Array.isArray(input.items)) {
    issues.push({ path: 'items', code: 'INVALID_LIST', message: 'items doit être un tableau.' });
    return issues;
  }

  const itemIds = new Set<string>();
  const parents = new Map<string, { parentId: string; path: string }>();
  const items = input.items;
  items.forEach((rawItem, index) => {
    const path = `items[${index}]`;
    if (!isRecord(rawItem)) {
      issues.push({
        path,
        code: 'INVALID_REFERENCE_ITEM',
        message: 'Valeur de référence invalide.',
      });
      return;
    }
    checkAllowedKeys(
      rawItem,
      [
        'id',
        'label',
        'description',
        'aliases',
        'parentId',
        'active',
        'externalIds',
        'validFrom',
        'validTo',
        'metadata',
      ],
      path,
      issues
    );

    const itemId = rawItem.id;
    if (!isString(itemId) || !REFERENCE_ITEM_ID_PATTERN.test(itemId)) {
      issues.push({
        path: `${path}.id`,
        code: 'INVALID_REFERENCE_ITEM_ID',
        message: 'Identifiant invalide (minuscules, chiffres, _ ou -, 64 caractères max).',
      });
    } else {
      if (itemIds.has(itemId)) {
        issues.push({
          path: `${path}.id`,
          code: 'DUPLICATE_REFERENCE_ITEM_ID',
          message: `Identifiant de valeur en double : ${itemId}`,
        });
      }
      itemIds.add(itemId);
    }

    if (!isString(rawItem.label, 1, 120)) {
      issues.push({
        path: `${path}.label`,
        code: 'INVALID_LABEL',
        message: 'Libellé requis (1 à 120 caractères).',
      });
    }
    if (rawItem.description !== undefined && !isString(rawItem.description, 0, 500)) {
      issues.push({
        path: `${path}.description`,
        code: 'INVALID_DESCRIPTION',
        message: 'Description invalide (500 caractères max).',
      });
    }
    if (rawItem.aliases !== undefined) {
      if (!Array.isArray(rawItem.aliases) || rawItem.aliases.length > 100) {
        issues.push({
          path: `${path}.aliases`,
          code: 'INVALID_ALIASES',
          message: 'aliases doit être un tableau de 100 entrées maximum.',
        });
      } else {
        const seenAliases = new Set<string>();
        rawItem.aliases.forEach((alias, aliasIndex) => {
          const aliasPath = `${path}.aliases[${aliasIndex}]`;
          if (!isString(alias, 1, 120)) {
            issues.push({
              path: aliasPath,
              code: 'INVALID_ALIAS',
              message: 'Alias invalide (1 à 120 caractères).',
            });
            return;
          }
          if (seenAliases.has(alias)) {
            issues.push({
              path: aliasPath,
              code: 'DUPLICATE_ALIAS',
              message: `Alias en double : ${alias}`,
            });
          }
          seenAliases.add(alias);
        });
      }
    }
    if (rawItem.parentId !== undefined && rawItem.parentId !== null) {
      if (!isString(rawItem.parentId) || !REFERENCE_ITEM_ID_PATTERN.test(rawItem.parentId)) {
        issues.push({
          path: `${path}.parentId`,
          code: 'INVALID_ID',
          message: 'parentId invalide.',
        });
      } else {
        parents.set(isString(itemId) ? itemId : `#${index}`, {
          parentId: rawItem.parentId,
          path: `${path}.parentId`,
        });
      }
    }
    if (rawItem.active !== undefined && typeof rawItem.active !== 'boolean') {
      issues.push({
        path: `${path}.active`,
        code: 'INVALID_BOOLEAN',
        message: 'active doit être un booléen.',
      });
    }
    if (rawItem.externalIds !== undefined) {
      if (
        !isRecord(rawItem.externalIds) ||
        Object.values(rawItem.externalIds).some((value) => !isString(value, 0, 200))
      ) {
        issues.push({
          path: `${path}.externalIds`,
          code: 'INVALID_EXTERNAL_IDS',
          message: 'externalIds doit être un objet de chaînes de caractères (200 max).',
        });
      }
    }
    for (const field of ['validFrom', 'validTo'] as const) {
      const value = rawItem[field];
      if (value !== undefined && value !== null && !isString(value, 0, 80)) {
        issues.push({
          path: `${path}.${field}`,
          code: 'INVALID_TEXT',
          message: `${field} doit être une chaîne de 80 caractères maximum ou null.`,
        });
      }
    }
    if (rawItem.metadata !== undefined && !isRecord(rawItem.metadata)) {
      issues.push({
        path: `${path}.metadata`,
        code: 'INVALID_METADATA',
        message: 'metadata doit être un objet JSON libre.',
      });
    }
  });

  for (const [itemId, info] of parents) {
    if (info.parentId === itemId) {
      issues.push({
        path: info.path,
        code: 'REFERENCE_ITEM_CYCLE',
        message: `Une valeur ne peut pas être son propre parent : ${itemId}`,
      });
      continue;
    }
    if (!itemIds.has(info.parentId)) {
      issues.push({
        path: info.path,
        code: 'UNKNOWN_REFERENCE_PARENT',
        message: `Valeur parente inconnue : ${info.parentId}`,
      });
      continue;
    }
    let cursor: string | null | undefined = info.parentId;
    const visited = new Set<string>([itemId]);
    while (cursor) {
      if (visited.has(cursor)) {
        issues.push({
          path: info.path,
          code: 'REFERENCE_ITEM_CYCLE',
          message: `Cycle de parenté détecté pour ${itemId}.`,
        });
        break;
      }
      visited.add(cursor);
      cursor = parents.get(cursor)?.parentId ?? null;
    }
  }

  return issues;
}

export function assertValidReferenceDocument(
  input: unknown,
  expected: ReferenceExpectation
): ReferenceListDocument {
  const issues = collectReferenceIssues(input, expected);
  if (issues.length > 0) {
    throw new ValidationError(
      `${issues.length} erreur(s) de validation`,
      issues,
      'Référentiel invalide'
    );
  }
  const record = input as Record<string, unknown>;
  return {
    schemaVersion: 1,
    id: record.id as string,
    metamodelId: record.metamodelId as string,
    nodeTypeId: record.nodeTypeId as string,
    revision: record.revision as number,
    updatedAt: record.updatedAt as string,
    items: (record.items as Array<Record<string, unknown>>).map(normalizeReferenceStoredItem),
  };
}

function trimMaybe(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimAliases(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map((alias) => (typeof alias === 'string' ? alias.trim() : alias))
    : value;
}

function trimNullableText(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value.trim() : value;
}

export function normalizeReferenceItemInput(input: Record<string, unknown>): ReferenceItem {
  return {
    id: input.id as string,
    label: trimMaybe(input.label) as string,
    description: 'description' in input ? (input.description as string) : '',
    aliases: 'aliases' in input ? (trimAliases(input.aliases) as string[]) : [],
    parentId:
      input.parentId === undefined || input.parentId === null ? null : (input.parentId as string),
    active: input.active === undefined ? true : (input.active as boolean),
    externalIds:
      'externalIds' in input && isRecord(input.externalIds)
        ? { ...(input.externalIds as Record<string, string>) }
        : (('externalIds' in input ? input.externalIds : {}) as Record<string, string>),
    validFrom: 'validFrom' in input ? (trimNullableText(input.validFrom) as string | null) : null,
    validTo: 'validTo' in input ? (trimNullableText(input.validTo) as string | null) : null,
    metadata:
      'metadata' in input && isRecord(input.metadata)
        ? { ...input.metadata }
        : (('metadata' in input ? input.metadata : {}) as Record<string, unknown>),
  };
}

export function normalizeReferenceItemPatch(
  input: Record<string, unknown>
): ReferenceItemPatch {
  const patch: ReferenceItemPatch = {};
  if ('label' in input) patch.label = trimMaybe(input.label) as string;
  if ('description' in input) patch.description = input.description as string;
  if ('aliases' in input) patch.aliases = trimAliases(input.aliases) as string[];
  if ('parentId' in input) {
    patch.parentId = input.parentId === null ? null : (input.parentId as string);
  }
  if ('active' in input) patch.active = input.active as boolean;
  if ('externalIds' in input) {
    patch.externalIds = isRecord(input.externalIds)
      ? { ...(input.externalIds as Record<string, string>) }
      : (input.externalIds as Record<string, string>);
  }
  if ('validFrom' in input) {
    patch.validFrom = trimNullableText(input.validFrom) as string | null;
  }
  if ('validTo' in input) {
    patch.validTo = trimNullableText(input.validTo) as string | null;
  }
  if ('metadata' in input) {
    patch.metadata = isRecord(input.metadata)
      ? { ...input.metadata }
      : (input.metadata as Record<string, unknown>);
  }
  return patch;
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
