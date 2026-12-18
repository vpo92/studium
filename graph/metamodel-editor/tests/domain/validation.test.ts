import { describe, expect, it } from 'vitest';
import type { MetamodelDocument, ReferenceListDocument } from '../../shared/types.ts';
import {
  assertValidDocument,
  assertValidReferenceDocument,
  collectDocumentIssues,
  collectReferenceIssues,
  migrateDocument,
} from '../../api/domain/validation.ts';

function baseDoc(): MetamodelDocument {
  return {
    schemaVersion: 2,
    id: 'test',
    name: 'Test',
    description: '',
    revision: 1,
    updatedAt: '2026-12-18T00:00:00.000Z',
    referenceLists: [],
    nodeTypes: [
      {
        id: 'Person',
        label: 'Person',
        description: '',
        group: 'Acteur',
        color: '#4A90D9',
        parentId: null,
      },
      {
        id: 'Factoid',
        label: 'Factoid',
        description: '',
        group: 'Factoid',
        color: '#F2C94C',
        parentId: null,
      },
    ],
    relationTypes: [
      {
        id: 'Participate',
        label: 'Participate',
        description: '',
        directed: true,
        source: { nodeTypeIds: ['Person'] },
        target: { nodeTypeIds: ['Factoid'] },
      },
    ],
  };
}

describe('validation du méta-modèle', () => {
  it('accepte un document valide', () => {
    expect(collectDocumentIssues(baseDoc())).toEqual([]);
    expect(() => assertValidDocument(baseDoc(), 'test')).not.toThrow();
  });

  it('détecte un identifiant de méta-modèle invalide et une discordance de fichier', () => {
    const doc = baseDoc();
    doc.id = 'Bad Id!';
    const codes = collectDocumentIssues(doc).map((issue) => issue.code);
    expect(codes).toContain('INVALID_METAMODEL_ID');

    const mismatch = collectDocumentIssues(baseDoc(), 'autre').map((i) => i.code);
    expect(mismatch).toContain('ID_FILENAME_MISMATCH');
  });

  it('détecte les doublons de types de nœuds et de relations', () => {
    const doc = baseDoc();
    doc.nodeTypes.push({ ...doc.nodeTypes[0] });
    doc.relationTypes.push({ ...doc.relationTypes[0] });
    const codes = collectDocumentIssues(doc).map((issue) => issue.code);
    expect(codes).toContain('DUPLICATE_NODE_ID');
    expect(codes).toContain('DUPLICATE_RELATION_ID');
  });

  it('détecte un parent inconnu et un cycle d’héritage', () => {
    const doc = baseDoc();
    doc.nodeTypes[0].parentId = 'Inconnu';
    expect(collectDocumentIssues(doc).map((i) => i.code)).toContain('UNKNOWN_PARENT');

    const cyclic = baseDoc();
    cyclic.nodeTypes[0].parentId = 'Factoid';
    cyclic.nodeTypes[1].parentId = 'Person';
    const codes = collectDocumentIssues(cyclic).map((i) => i.code);
    expect(codes).toContain('INHERITANCE_CYCLE');

    const self = baseDoc();
    self.nodeTypes[0].parentId = 'Person';
    expect(collectDocumentIssues(self).map((i) => i.code)).toContain('INHERITANCE_CYCLE');
  });

  it('détecte les types d’extrémité inconnus et les extrémités vides', () => {
    const doc = baseDoc();
    doc.relationTypes[0].source.nodeTypeIds = ['Inconnu'];
    doc.relationTypes[0].target.nodeTypeIds = [];
    const codes = collectDocumentIssues(doc).map((i) => i.code);
    expect(codes).toContain('UNKNOWN_ENDPOINT_TYPE');
    expect(codes).toContain('EMPTY_ENDPOINT_TYPES');
  });

  it('détecte une couleur invalide et un champ inconnu', () => {
    const doc = baseDoc() as MetamodelDocument & { extra?: string };
    doc.nodeTypes[0].color = 'red';
    doc.extra = 'boom';
    const codes = collectDocumentIssues(doc).map((i) => i.code);
    expect(codes).toContain('INVALID_COLOR');
    expect(codes).toContain('UNKNOWN_FIELD');
  });

  it('migre un document v1 vers v2 avec referenceLists vide', () => {
    const v1 = { ...baseDoc(), schemaVersion: 1 } as Record<string, unknown>;
    delete v1.referenceLists;
    expect(migrateDocument(v1)).toMatchObject({ schemaVersion: 2, referenceLists: [] });
    expect(collectDocumentIssues(v1)).toEqual([]);
    const migrated = assertValidDocument(v1, 'test');
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.referenceLists).toEqual([]);
  });

  it('valide les déclarations de référentiels du méta-modèle', () => {
    const doc = baseDoc();
    doc.referenceLists = [
      { id: 'persons', label: 'Personnes', nodeTypeId: 'Person', hierarchical: false },
    ];
    expect(collectDocumentIssues(doc)).toEqual([]);

    const duplicate = baseDoc();
    duplicate.referenceLists = [
      { id: 'persons', label: 'Personnes', nodeTypeId: 'Person', hierarchical: false },
      { id: 'persons', label: 'Doublon', nodeTypeId: 'Factoid', hierarchical: false },
    ];
    expect(collectDocumentIssues(duplicate).map((i) => i.code)).toContain(
      'DUPLICATE_REFERENCE_LIST_ID'
    );

    const sameNodeType = baseDoc();
    sameNodeType.referenceLists = [
      { id: 'persons', label: 'Personnes', nodeTypeId: 'Person', hierarchical: false },
      { id: 'acteurs', label: 'Acteurs', nodeTypeId: 'Person', hierarchical: false },
    ];
    expect(collectDocumentIssues(sameNodeType).map((i) => i.code)).toContain(
      'DUPLICATE_REFERENCE_NODE_TYPE'
    );

    const unknownType = baseDoc();
    unknownType.referenceLists = [
      { id: 'inconnu', label: 'Inconnu', nodeTypeId: 'Inconnu', hierarchical: false },
    ];
    expect(collectDocumentIssues(unknownType).map((i) => i.code)).toContain(
      'UNKNOWN_NODE_TYPE'
    );

    const invalid = baseDoc();
    invalid.referenceLists = [
      { id: 'Bad Id', label: '', nodeTypeId: 'Person', hierarchical: 'oui' as unknown as boolean },
    ];
    const codes = collectDocumentIssues(invalid).map((i) => i.code);
    expect(codes).toContain('INVALID_REFERENCE_LIST_ID');
    expect(codes).toContain('INVALID_LABEL');
    expect(codes).toContain('INVALID_BOOLEAN');
  });
});

function referenceDoc(): ReferenceListDocument {
  return {
    schemaVersion: 1,
    id: 'places',
    metamodelId: 'test',
    nodeTypeId: 'Place',
    revision: 1,
    updatedAt: '2026-12-18T00:00:00.000Z',
    items: [
      {
        id: 'paris',
        label: 'Paris',
        description: '',
        aliases: ['Lutetia'],
        parentId: null,
        active: true,
        externalIds: { geonames: '2988507' },
        validFrom: null,
        validTo: null,
        metadata: { type: 'ville' },
      },
      {
        id: 'ile-de-france',
        label: 'Île-de-France',
        description: '',
        aliases: [],
        parentId: null,
        active: true,
        externalIds: {},
        validFrom: null,
        validTo: null,
        metadata: {},
      },
    ],
  };
}

const referenceExpectation = {
  metamodelId: 'test',
  listId: 'places',
  nodeTypeId: 'Place',
};

describe('validation des référentiels', () => {
  it('accepte un référentiel valide et normalise les champs optionnels', () => {
    const doc = referenceDoc();
    expect(collectReferenceIssues(doc, referenceExpectation)).toEqual([]);
    const validated = assertValidReferenceDocument(doc, referenceExpectation);
    expect(validated.items).toHaveLength(2);

    const minimal = {
      ...doc,
      items: [{ id: 'paris', label: 'Paris' }],
    };
    const normalized = assertValidReferenceDocument(minimal, referenceExpectation);
    expect(normalized.items[0]).toEqual({
      id: 'paris',
      label: 'Paris',
      description: '',
      aliases: [],
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: {},
    });
  });

  it('détecte les identifiants en double, les champs invalides et les incohérences d’enveloppe', () => {
    const doc = referenceDoc();
    doc.items.push({ ...doc.items[0] });
    expect(collectReferenceIssues(doc, referenceExpectation).map((i) => i.code)).toContain(
      'DUPLICATE_REFERENCE_ITEM_ID'
    );

    const wrong = referenceDoc() as unknown as Record<string, unknown>;
    wrong.id = 'roles';
    wrong.metamodelId = 'autre';
    wrong.nodeTypeId = 'Role';
    const codes = collectReferenceIssues(wrong, referenceExpectation).map((i) => i.code);
    expect(codes).toContain('ID_FILENAME_MISMATCH');
    expect(codes).toContain('REFERENCE_METAMODEL_MISMATCH');
    expect(codes).toContain('REFERENCE_NODE_TYPE_MISMATCH');

    const badItem = referenceDoc();
    (badItem.items[0] as unknown as Record<string, unknown>).metadata = ['x'];
    (badItem.items[0] as unknown as Record<string, unknown>).aliases = ['Paris', 'Paris'];
    const badCodes = collectReferenceIssues(badItem, referenceExpectation).map((i) => i.code);
    expect(badCodes).toContain('INVALID_METADATA');
    expect(badCodes).toContain('DUPLICATE_ALIAS');
  });

  it('détecte les parents inconnus et les cycles de parenté', () => {
    const unknown = referenceDoc();
    unknown.items[0].parentId = 'inconnu';
    expect(collectReferenceIssues(unknown, referenceExpectation).map((i) => i.code)).toContain(
      'UNKNOWN_REFERENCE_PARENT'
    );

    const cycle = referenceDoc();
    cycle.items[0].parentId = 'ile-de-france';
    cycle.items[1].parentId = 'paris';
    expect(collectReferenceIssues(cycle, referenceExpectation).map((i) => i.code)).toContain(
      'REFERENCE_ITEM_CYCLE'
    );

    const self = referenceDoc();
    self.items[0].parentId = 'paris';
    expect(collectReferenceIssues(self, referenceExpectation).map((i) => i.code)).toContain(
      'REFERENCE_ITEM_CYCLE'
    );
  });
});
