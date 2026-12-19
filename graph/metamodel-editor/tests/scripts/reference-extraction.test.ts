import { describe, expect, it } from 'vitest';
import type { ReferenceItem } from '../../shared/types.ts';
import {
  cleanCandidate,
  createAccumulator,
  extractFromDocument,
  finalizeExtraction,
  findConflicts,
  mergeCandidatesIntoItems,
  normalizeKey,
  organizeMoralEntityItems,
  slugifyCandidate,
} from '../../scripts/lib/reference-extraction.ts';

function extractedAtOf(item: ReferenceItem): unknown {
  return (item.metadata.extraction as { extractedAt?: unknown } | undefined)?.extractedAt;
}

function existingItem(overrides: Partial<ReferenceItem> = {}): ReferenceItem {
  return {
    id: 'paris',
    label: 'Paris',
    description: 'Capitale',
    aliases: ['Lutetia'],
    parentId: null,
    active: true,
    externalIds: { geonames: '2988507' },
    validFrom: null,
    validTo: null,
    metadata: { manual: true },
    ...overrides,
  };
}

describe('extraction des référentiels depuis les fiches prosopographiques', () => {
  it('nettoie les marqueurs et normalise les clés', () => {
    expect(cleanCandidate('*Italie.')).toBe('Italie');
    expect(cleanCandidate('Paris)')).toBe('Paris');
    expect(cleanCandidate(' £Sainte-Geneviève?, ')).toBe('Sainte-Geneviève');
    expect(normalizeKey('Université de Paris')).toBe('universite de paris');
    expect(normalizeKey('Cœur et Æther')).toBe('coeur et aether');
    expect(slugifyCandidate('Université de Paris')).toBe('universite-de-paris');
    expect(slugifyCandidate('Étudiant')).toBe('etudiant');
  });

  it('extrait lieux et personnes morales, agrège variantes et références', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '22945',
      origin: {
        birthPlace: {
          value: '*Italie.',
          meta: { dates: null, names: null, places: ['Italie.'], institutions: null },
        },
        diocese: { value: 'Diocèse de Rome' },
      },
      curriculum: {
        university: [
          {
            value: '*Paris (Faculté de £Théologie)',
            meta: {
              dates: null,
              names: null,
              places: ['Paris'],
              institutions: ['Théologie'],
              isComment: false,
              isLink: false,
            },
          },
        ],
      },
      datesOfLife: [
        {
          value: 'Mort à *Avignon',
          meta: {
            dates: [],
            names: null,
            places: ['Avignon', null],
            institutions: ['Sainte-Geneviève'],
            isComment: false,
            isLink: false,
          },
        },
      ],
      raw: ['<2a>\t*Italie.', '<2b>\t£Rome'],
    });
    extractFromDocument(state, {
      reference: '10091',
      origin: {
        birthPlace: { value: 'Paris', meta: { places: ['Paris)'] } },
      },
      curriculum: {
        university: {
          value: '*Paris',
          meta: { places: ['Paris.'], institutions: ['Théologie'] },
        },
      },
    });

    const extraction = finalizeExtraction(state);
    expect(extraction.documentsScanned).toBe(2);
    expect(extraction.rejectedCount).toBe(3);

    const places = extraction.candidates.place;
    expect(places[0].label).toBe('Paris');
    const paris = places.find((candidate) => candidate.key === 'paris');
    expect(paris).toMatchObject({
      label: 'Paris',
      aliases: [],
      occurrences: 3,
      referenceCount: 2,
      references: ['10091', '22945'],
    });
    expect(paris?.fields).toMatchObject({
      'origin.birthPlace': 1,
      'curriculum.university.meta.places': 2,
    });
    const italie = places.find((candidate) => candidate.key === 'italie');
    expect(italie?.occurrences).toBe(1);
    const avignon = places.find((candidate) => candidate.key === 'avignon');
    expect(avignon?.fields).toEqual({ 'datesOfLife.meta.places': 1 });
    expect(places.map((candidate) => candidate.label).sort()).toEqual([
      'Avignon',
      'Diocèse de Rome',
      'Italie',
      'Paris',
    ]);

    const moralEntities = extraction.candidates['moral-entity'];
    expect(moralEntities.map((candidate) => candidate.label).sort()).toEqual([
      'Diocèse de Rome',
      'Faculté de Théologie',
      'Université de Paris',
    ]);
    const diocese = moralEntities.find((candidate) => candidate.label === 'Diocèse de Rome');
    expect(diocese).toMatchObject({
      institutionType: 'diocese',
      typeSource: 'text-pattern',
      occurrences: 1,
      references: ['22945'],
    });
    const faculte = moralEntities.find((candidate) => candidate.label === 'Faculté de Théologie');
    expect(faculte).toMatchObject({
      institutionType: 'faculte',
      typeSource: 'text-pattern',
      occurrences: 1,
      references: ['22945'],
    });
    const universite = moralEntities.find((candidate) => candidate.label === 'Université de Paris');
    expect(universite).toMatchObject({
      institutionType: 'universite',
      typeSource: 'field',
      occurrences: 2,
      referenceCount: 2,
      references: ['10091', '22945'],
    });
    expect(universite?.fields).toEqual({ 'curriculum.university': 2 });

    expect(findConflicts(places, moralEntities)).toEqual(['Diocèse de Rome']);
  });

  it('signale les candidats présents à la fois dans les deux familles et les rejets', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '1',
      a: { value: 'x', meta: { places: ['Rome', ''], institutions: ['Rome'] } },
      b: { value: 'y', meta: { places: ['a'.repeat(121)] } },
    });
    const extraction = finalizeExtraction(state);
    expect(extraction.rejectedCount).toBe(3);
    expect(extraction.rejected.map((rejected) => rejected.reason)).toEqual([
      'EMPTY',
      'TOO_LONG',
      'PLACE_CONFLICT',
    ]);
    expect(extraction.candidates['moral-entity']).toEqual([]);
    expect(
      findConflicts(extraction.candidates.place, extraction.candidates['moral-entity'])
    ).toEqual([]);
  });

  it('type les institutions depuis leur champ et le contexte textuel, et ignore les jetons nus', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '500',
      origin: {
        diocese: { value: 'Diocèse de Chartres.', meta: { institutions: ['Chartres.'] } },
      },
      curriculum: {
        university: {
          value: 'Paris (Nation de France ) %1403%.',
          meta: { places: ['Paris'], institutions: ['France'] },
        },
        universityCollege: {
          value: 'Boursier grammairien au collège de Navarre à Paris en %1315% ;',
          meta: { places: ['Paris'], institutions: ['Navarre'] },
        },
      },
      ecclesiasticalCareer: {
        regularOrder: {
          value: "O.S.B. : moine bénédictin de l'abbaye de Marmoutier au diocèse de Tours en %1403% ;",
          meta: { institutions: ['Marmoutier', 'Tours)'] },
        },
        secularPosition: {
          value: 'Curé de Paris (Saint-Jacques de la Boucherie) %1407-1417% ;',
          meta: { institutions: ['Paris'] },
        },
      },
      professionalCareer: {
        universityFunction: {
          value: 'Paris (Faculté de Décret : lecteur des Décrétales (L. I) en %1415%) ;',
          meta: { places: ['Paris'], institutions: ['Décret', 'Décrétales'] },
        },
      },
    });
    extractFromDocument(state, {
      reference: '501',
      origin: { diocese: { value: 'Diocèse de X', meta: { institutions: ['Le=Mans'] } } },
      curriculum: {
        universityCollege: {
          value: 'Couvent (franciscain) de Paris (Cordeliers) ;',
          meta: { places: ['Cordeliers'], institutions: ['Paris'] },
        },
      },
      bibliography: { otherBases: { value: '17', meta: { institutions: ['17', '4', '46-2214144'] } } },
      travels: {
        travels: {
          value: 'Voyage (motif universitaire) à Paris',
          meta: { places: ['Paris'], institutions: ['France'] },
        },
      },
    });

    const extraction = finalizeExtraction(state);
    const labels = extraction.candidates['moral-entity'].map((candidate) => candidate.label).sort();
    expect(labels).toEqual([
      'Abbaye de Marmoutier',
      'Collège de Navarre',
      'Couvent des Cordeliers',
      'Diocèse de Chartres',
      'Diocèse de Tours',
      'Diocèse du Mans',
      'Faculté de Décret',
      'Nation de France',
      'Ordre de Saint-Benoît',
      'Ordre des Frères mineurs',
      'Paroisse de Saint-Jacques de la Boucherie',
      'Université de Paris',
    ]);
    const byLabel = new Map(
      extraction.candidates['moral-entity'].map((candidate) => [candidate.label, candidate])
    );
    expect(byLabel.get('Diocèse de Chartres')).toMatchObject({
      institutionType: 'diocese',
      aliases: ['Chartres'],
    });
    expect(byLabel.get('Diocèse du Mans')).toMatchObject({
      institutionType: 'diocese',
      aliases: ['Le Mans'],
    });
    expect(byLabel.get('Collège de Navarre')).toMatchObject({ institutionType: 'college' });
    expect(byLabel.get('Couvent des Cordeliers')).toMatchObject({ institutionType: 'couvent' });
    expect(byLabel.get('Paroisse de Saint-Jacques de la Boucherie')).toMatchObject({
      institutionType: 'paroisse',
    });
    expect(byLabel.get('Faculté de Décret')).toMatchObject({ institutionType: 'faculte' });
    expect(byLabel.get('Université de Paris')).toMatchObject({ institutionType: 'universite' });
    expect(byLabel.has('Décret')).toBe(false);
    expect(byLabel.has('Décrétales')).toBe(false);
    expect(byLabel.has('France')).toBe(false);
    expect(byLabel.has('17')).toBe(false);
    expect(extraction.rejected.every((rejected) => rejected.reason !== 'FIELD_EXCLUDED')).toBe(true);
  });
});

describe('fusion dans les référentiels existants', () => {
  const sourceLabel = 'mongodb:studium.prosopography';

  it('ajoute, met à jour sans écraser les champs manuels et conserve les items absents', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '10',
      origin: { birthPlace: { value: 'Paris', meta: { places: ['Paris', 'Paris)'] } } },
      curriculum: {
        university: {
          value: 'Université de Paris',
          meta: { places: ['Paris'], institutions: ['Université de Paris'] },
        },
      },
    });
    extractFromDocument(state, {
      reference: '11',
      origin: { birthPlace: { value: 'Paris', meta: { places: ['Paris'] } } },
      curriculum: {
        university: {
          value: 'Universite de Paris',
          meta: { institutions: ['Universite de Paris'] },
        },
      },
    });
    extractFromDocument(state, {
      reference: '12',
      curriculum: {
        university: {
          value: 'Université de Paris',
          meta: { institutions: ['Université de Paris'] },
        },
      },
    });
    const extraction = finalizeExtraction(state);
    const existing = [existingItem()];

    const result = mergeCandidatesIntoItems(existing, extraction.candidates.place, {
      sourceLabel,
      extractedAt: '2026-12-18T10:00:00.000Z',
    });

    expect(result.stats.added).toBe(0);
    expect(result.stats.updated).toBe(1);
    expect(result.stats.preserved).toBe(0);
    const paris = result.items.find((item) => item.id === 'paris');
    expect(paris).toMatchObject({
      id: 'paris',
      label: 'Paris',
      description: 'Capitale',
      parentId: null,
      active: true,
      externalIds: { geonames: '2988507' },
      metadata: { manual: true },
    });
    // Les variantes ne différant que par la ponctuation de bord sont nettoyées.
    expect(paris?.aliases).toEqual(['Lutetia']);
    expect(paris?.metadata.extraction).toMatchObject({
      version: 1,
      source: sourceLabel,
      occurrences: 3,
      sampleReferences: ['10', '11'],
      extractedAt: '2026-12-18T10:00:00.000Z',
    });

    const entityResult = mergeCandidatesIntoItems(
      [],
      extraction.candidates['moral-entity'],
      {
        sourceLabel,
        extractedAt: '2026-12-18T10:00:00.000Z',
      }
    );
    expect(entityResult.stats.added).toBe(1);
    const universite = entityResult.items.find(
      (item) => item.id === 'universite-de-paris'
    );
    expect(universite).toMatchObject({
      label: 'Université de Paris',
      description: '',
      aliases: ['Universite de Paris'],
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: { institutionType: 'universite' },
    });
    expect(universite?.metadata.extraction).toMatchObject({
      version: 2,
      source: sourceLabel,
      occurrences: 3,
      sampleReferences: ['10', '11', '12'],
    });
  });

  it('conserve les items existants non revus et garde la hiérarchie manuelle', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '1',
      origin: { birthPlace: { value: 'Lyon', meta: { places: ['Lyon'] } } },
    });
    const extraction = finalizeExtraction(state);
    const existing = [
      existingItem({
        id: 'paris',
        parentId: 'ile-de-france',
        active: false,
      }),
      existingItem({ id: 'ile-de-france', label: 'Île-de-France', aliases: [] }),
    ];
    const result = mergeCandidatesIntoItems(existing, extraction.candidates.place, {
      sourceLabel,
      extractedAt: '2026-12-18T10:00:00.000Z',
    });
    expect(result.stats).toEqual({
      added: 1,
      updated: 0,
      unchanged: 0,
      preserved: 2,
      addedIds: ['lyon'],
      updatedIds: [],
    });
    expect(result.items[0]).toEqual(existing[0]);
    expect(result.items[1]).toEqual(existing[1]);
    expect(result.items[2].parentId).toBeNull();
  });

  it('est idempotent : une seconde fusion identique ne change rien', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '42',
      curriculum: {
        university: { value: 'x', meta: { institutions: ['Collège de Navarre'] } },
      },
    });
    extractFromDocument(state, {
      reference: '43',
      curriculum: {
        university: { value: 'y', meta: { institutions: ['College de Navarre'] } },
      },
    });
    extractFromDocument(state, {
      reference: '44',
      curriculum: {
        university: { value: 'z', meta: { institutions: ['Collège de Navarre'] } },
      },
    });
    const extraction = finalizeExtraction(state);
    expect(extraction.candidates['moral-entity']).toHaveLength(1);
    expect(extraction.candidates['moral-entity'][0]).toMatchObject({
      label: 'Collège de Navarre',
      aliases: ['College de Navarre'],
      occurrences: 3,
    });
    const first = mergeCandidatesIntoItems([], extraction.candidates['moral-entity'], {
      sourceLabel,
      extractedAt: '2026-12-18T10:00:00.000Z',
    });
    expect(first.stats.added).toBe(1);
    expect(extractedAtOf(first.items[0])).toBe('2026-12-18T10:00:00.000Z');

    const second = mergeCandidatesIntoItems(first.items, extraction.candidates['moral-entity'], {
      sourceLabel,
      extractedAt: '2026-12-19T12:00:00.000Z',
    });
    expect(second.stats).toEqual({
      added: 0,
      updated: 0,
      unchanged: 1,
      preserved: 0,
      addedIds: [],
      updatedIds: [],
    });
    expect(extractedAtOf(second.items[0])).toBe('2026-12-18T10:00:00.000Z');

    const third = mergeCandidatesIntoItems(second.items, extraction.candidates['moral-entity'], {
      sourceLabel,
      extractedAt: '2026-12-19T12:00:00.000Z',
    });
    expect(third.items).toEqual(second.items);
  });

  it('extrait et fusionne les documents depuis les champs reference imbriqués', () => {
    const state = createAccumulator();
    const longRef = `AUTEUR (P.), &Un titre très long ${'x'.repeat(150)}&, Paris, 2026, 12.`;
    const longCleaned = longRef
      .replace(/[£$%*&|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[\s.,;:]+$/, '');
    extractFromDocument(state, {
      reference: '9001',
      bibliography: {
        workReferences: [{ value: 'NE DOIT PAS ETRE EXTRAIT', meta: {} }],
      },
      curriculum: {
        grades: [
          {
            value: 'Maître ès arts',
            reference: [
              '   CUP: IV, 81 (n° 1796). ',
              'GOROHOV :  618 ;',
              longRef,
            ],
          },
        ],
      },
      identity: {
        name: [{ value: 'Jean', meta: {} }],
        nameVariant: [{ value: 'Johannes', reference: ['CUP: IV, 81 (n° 1796).'] }],
      },
    });
    const extraction = finalizeExtraction(state);
    const docs = extraction.candidates.document;
    expect(docs.map((c) => c.label).sort()).toEqual([
      'CUP: IV, 81 (n° 1796)',
      'GOROHOV : 618',
      `${longCleaned.slice(0, 119)}…`,
    ].sort());
    const cup = docs.find((c) => c.label === 'CUP: IV, 81 (n° 1796)');
    expect(cup).toMatchObject({
      occurrences: 2,
      description: '',
      aliases: [],
      suggestedId: expect.stringMatching(/^doc-[a-z0-9-]+-[0-9a-f]{8}$/),
    });
    expect(cup?.fields).toEqual({
      'curriculum.grades.reference': 1,
      'identity.nameVariant.reference': 1,
    });
    expect(cup?.references).toEqual(['9001']);
    const long = docs.find((c) => c.truncated === true);
    expect(long).toMatchObject({
      truncated: true,
      originalLength: longCleaned.length,
      description: longCleaned,
    });
    expect(long?.label).toHaveLength(120);
    expect(docs.some((c) => c.label.includes('NE DOIT PAS'))).toBe(false);

    const first = mergeCandidatesIntoItems([], docs, {
      sourceLabel: 'mongodb:studium.prosopography',
      extractedAt: '2026-12-19T10:00:00.000Z',
      compact: true,
    });
    expect(first.stats.added).toBe(3);
    expect(first.items.find((item) => item.label === 'CUP: IV, 81 (n° 1796)')?.id).toBe(cup?.suggestedId);
    const longItem = first.items.find((item) => item.label.startsWith('AUTEUR'));
    expect(longItem?.description).toBe(longCleaned);
    expect(longItem?.metadata.extraction).toMatchObject({
      version: 2,
      truncated: true,
      originalLength: longCleaned.length,
    });

    const second = mergeCandidatesIntoItems(first.items, docs, {
      sourceLabel: 'mongodb:studium.prosopography',
      extractedAt: '2026-12-20T10:00:00.000Z',
      compact: true,
    });
    expect(second.stats).toEqual({
      added: 0,
      updated: 0,
      unchanged: 3,
      preserved: 0,
      addedIds: [],
      updatedIds: [],
    });
    expect(second.items).toEqual(first.items);
  });

  it('regroupe les personnes morales typées sous des catégories sans écraser une hiérarchie manuelle', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '1',
      origin: { diocese: { value: 'Diocèse de Chartres' } },
      curriculum: {
        university: {
          value: 'Université de Paris',
          meta: { places: ['Paris'] },
        },
      },
    });
    const extraction = finalizeExtraction(state);
    const merged = mergeCandidatesIntoItems(
      [],
      extraction.candidates['moral-entity'],
      { sourceLabel, extractedAt: '2026-12-18T10:00:00.000Z' }
    );
    const manual = existingItem({
      id: 'institution-manuelle',
      label: 'Institution manuelle',
      metadata: { institutionType: 'college' },
      parentId: 'parent-manuel',
    });
    const items = organizeMoralEntityItems([...merged.items, manual]);
    const groups = items.filter((item) => item.metadata.grouping === true);
    expect(groups.map((group) => group.id)).toEqual([
      'groupe-universites-facultes',
      'groupe-dioceses',
    ]);
    const diocese = items.find((item) => item.label === 'Diocèse de Chartres');
    const universite = items.find((item) => item.label === 'Université de Paris');
    expect(diocese).toMatchObject({
      id: 'diocese-de-chartres',
      parentId: 'groupe-dioceses',
      metadata: { institutionType: 'diocese' },
    });
    expect(universite).toMatchObject({
      id: 'universite-de-paris',
      parentId: 'groupe-universites-facultes',
      metadata: { institutionType: 'universite' },
    });
    expect(items.find((item) => item.id === 'institution-manuelle')?.parentId).toBe(
      'parent-manuel'
    );
    expect(organizeMoralEntityItems(items)).toEqual(items);
  });

  it('gère les rapprochements et les collisions de slug', () => {
    const state = createAccumulator();
    extractFromDocument(state, {
      reference: '1',
      a: { meta: { places: ['Saint-Denis'] } },
    });
    extractFromDocument(state, {
      reference: '2',
      a: { meta: { places: ['Saint Denis'] } },
    });
    // Les deux se normalisent en « saint denis » : une seule entrée.
    const extraction = finalizeExtraction(state);
    expect(extraction.candidates.place).toHaveLength(1);

    // Deux clés distinctes mais même slug après troncature à 64 caractères.
    const prefix = 'a'.repeat(70);
    const collision = mergeCandidatesIntoItems(
      [],
      [
        {
          key: `${prefix} x`,
          label: `${prefix} x`,
          aliases: [],
          occurrences: 1,
          fields: {},
          references: ['1'],
          referenceCount: 1,
          referencesTruncated: false,
        },
        {
          key: `${prefix} y`,
          label: `${prefix} y`,
          aliases: [],
          occurrences: 1,
          fields: {},
          references: ['2'],
          referenceCount: 1,
          referencesTruncated: false,
        },
      ],
      { sourceLabel, extractedAt: '2026-12-18T10:00:00.000Z' }
    );
    expect(collision.items).toHaveLength(2);
    expect(collision.items[0].id).toBe('a'.repeat(64));
    expect(collision.items[1].id).toBe(`${'a'.repeat(62)}-2`);
  });
});
