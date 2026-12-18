import { describe, expect, it } from 'vitest';
import type { MetamodelDocument } from '../../shared/types.ts';
import {
  assertValidDocument,
  collectDocumentIssues,
} from '../../api/domain/validation.ts';

function baseDoc(): MetamodelDocument {
  return {
    schemaVersion: 1,
    id: 'test',
    name: 'Test',
    description: '',
    revision: 1,
    updatedAt: '2026-12-18T00:00:00.000Z',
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
});
