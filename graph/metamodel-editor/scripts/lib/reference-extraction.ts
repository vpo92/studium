import type { ReferenceItem } from '../../shared/types.ts';

export type ReferenceKind = 'place' | 'moral-entity';

export const LIST_FOR_KIND: Record<ReferenceKind, string> = {
  place: 'places',
  'moral-entity': 'moral-entities',
};

export interface RejectedCandidate {
  kind: ReferenceKind;
  raw: string;
  field: string;
  reason: string;
}

export interface ExtractedCandidate {
  key: string;
  label: string;
  aliases: string[];
  occurrences: number;
  fields: Record<string, number>;
  references: string[];
  referenceCount: number;
  referencesTruncated: boolean;
}

export interface ExtractionResult {
  documentsScanned: number;
  occurrences: number;
  candidates: Record<ReferenceKind, ExtractedCandidate[]>;
  rejected: RejectedCandidate[];
  rejectedCount: number;
}

export interface ExtractionMetadata {
  version: 1;
  source: string;
  occurrences: number;
  fields: Record<string, number>;
  sampleReferences: string[];
  extractedAt: string;
}

export interface MergeOptions {
  sourceLabel: string;
  extractedAt: string;
}

export interface MergeStats {
  added: number;
  updated: number;
  unchanged: number;
  preserved: number;
  addedIds: string[];
  updatedIds: string[];
}

export interface MergeResult {
  items: ReferenceItem[];
  stats: MergeStats;
}

interface CandidateAccumulator {
  key: string;
  variants: Map<string, number>;
  occurrences: number;
  fields: Map<string, number>;
  references: Set<string>;
}

interface AccumulatorState {
  documentsScanned: number;
  occurrences: number;
  candidates: Record<ReferenceKind, Map<string, CandidateAccumulator>>;
  rejected: RejectedCandidate[];
  rejectedCount: number;
}

const MAX_LABEL_LENGTH = 120;
const MAX_REPORT_REFERENCES = 100;
const MAX_METADATA_REFERENCES = 20;
const MAX_REJECTED_DETAILS = 100;
const MAX_ALIASES = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createAccumulator(): AccumulatorState {
  return {
    documentsScanned: 0,
    occurrences: 0,
    candidates: {
      place: new Map(),
      'moral-entity': new Map(),
    },
    rejected: [],
    rejectedCount: 0,
  };
}

/**
 * Nettoie un libellé extrait brut : marqueurs du parseur Studium (*, £, |, $),
 * ponctuation de bord, espaces multiples. Conserve les accents et la casse.
 */
export function cleanCandidate(raw: string): string {
  let text = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/^[\s*£|$#]+/, '');
  text = text.replace(/^[\s.,;:!?()\[\]{}«»"]+|[\s.,;:!?()\[\]{}«»"*£|$#]+$/g, '');
  text = text.replace(/^[\s*£|$#]+/, '');
  return text.trim();
}

/** Clé de regroupement : minuscules, sans accents, ponctuation réduite à des espaces. */
export function normalizeKey(text: string): string {
  return text
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Slug ASCII stable pour un identifiant de référence (64 caractères max). */
export function slugifyCandidate(text: string): string {
  return normalizeKey(text)
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

function recordRejected(
  state: AccumulatorState,
  kind: ReferenceKind,
  raw: string,
  field: string,
  reason: string
): void {
  state.rejectedCount += 1;
  if (state.rejected.length < MAX_REJECTED_DETAILS) {
    state.rejected.push({ kind, raw, field, reason });
  }
}

function addCandidate(
  state: AccumulatorState,
  kind: ReferenceKind,
  raw: string,
  field: string,
  reference: string
): void {
  if (typeof raw !== 'string') return;
  const cleaned = cleanCandidate(raw);
  if (!cleaned) {
    recordRejected(state, kind, raw, field, 'EMPTY');
    return;
  }
  if (cleaned.length > MAX_LABEL_LENGTH) {
    recordRejected(state, kind, raw, field, 'TOO_LONG');
    return;
  }
  const key = normalizeKey(cleaned);
  if (!key) {
    recordRejected(state, kind, raw, field, 'INVALID_KEY');
    return;
  }
  state.occurrences += 1;
  let candidate = state.candidates[kind].get(key);
  if (!candidate) {
    candidate = {
      key,
      variants: new Map(),
      occurrences: 0,
      fields: new Map(),
      references: new Set(),
    };
    state.candidates[kind].set(key, candidate);
  }
  candidate.occurrences += 1;
  candidate.variants.set(cleaned, (candidate.variants.get(cleaned) ?? 0) + 1);
  candidate.fields.set(field, (candidate.fields.get(field) ?? 0) + 1);
  candidate.references.add(reference);
}

interface LocalCandidate {
  raw: string;
  field: string;
}

function addLocal(
  local: Map<string, LocalCandidate>,
  raw: string,
  field: string
): void {
  const cleaned = cleanCandidate(raw);
  const key = cleaned ? normalizeKey(cleaned) : `raw:${raw}`;
  if (!local.has(key)) local.set(key, { raw, field });
}

function addMetaValues(
  value: unknown,
  path: string[],
  kindLabel: 'places' | 'institutions',
  local: Map<string, LocalCandidate>
): void {
  const field = `${path.join('.') || '(racine)'}.meta.${kindLabel}`;
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  for (const item of values) {
    if (typeof item !== 'string') continue;
    addLocal(local, item, field);
  }
}

function isExplicitPlacePath(path: string[]): string | null {
  const joined = path.join('.');
  if (joined === 'origin.birthPlace') return 'origin.birthPlace';
  if (joined === 'origin.diocese') return 'origin.diocese';
  return null;
}

function walkDocument(
  state: AccumulatorState,
  node: unknown,
  path: string[],
  reference: string
): void {
  if (Array.isArray(node)) {
    for (const item of node) walkDocument(state, item, path, reference);
    return;
  }
  if (!isRecord(node)) return;

  const localPlaces = new Map<string, LocalCandidate>();
  const localInstitutions = new Map<string, LocalCandidate>();

  if (typeof node.value === 'string') {
    const explicitPlace = isExplicitPlacePath(path);
    if (explicitPlace) addLocal(localPlaces, node.value, explicitPlace);
  }

  if (isRecord(node.meta)) {
    addMetaValues(node.meta.places, path, 'places', localPlaces);
    addMetaValues(node.meta.institutions, path, 'institutions', localInstitutions);
  }

  for (const { raw, field } of localPlaces.values()) {
    addCandidate(state, 'place', raw, field, reference);
  }
  for (const { raw, field } of localInstitutions.values()) {
    addCandidate(state, 'moral-entity', raw, field, reference);
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === 'raw' || key === 'meta' || key === '_id' || key === '__v') continue;
    walkDocument(state, value, [...path, key], reference);
  }
}

function referenceOfDocument(doc: Record<string, unknown>): string {
  if (typeof doc.reference === 'string' && doc.reference.trim()) return doc.reference.trim();
  if (doc.reference !== undefined && doc.reference !== null) return String(doc.reference);
  if (doc._id !== undefined && doc._id !== null) return String(doc._id);
  return 'sans-reference';
}

/** Accumule les lieux et institutions d'une fiche prosopographique. */
export function extractFromDocument(state: AccumulatorState, doc: unknown): void {
  state.documentsScanned += 1;
  if (!isRecord(doc)) return;
  walkDocument(state, doc, [], referenceOfDocument(doc));
}

export function finalizeExtraction(state: AccumulatorState): ExtractionResult {
  const finalizeKind = (kind: ReferenceKind): ExtractedCandidate[] => {
    const result: ExtractedCandidate[] = [];
    for (const candidate of state.candidates[kind].values()) {
      const variants = [...candidate.variants.entries()].sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'fr');
      });
      const label = variants[0]?.[0] ?? candidate.key;
      const aliases = variants.slice(1).map(([value]) => value);
      const fields: Record<string, number> = {};
      for (const field of [...candidate.fields.keys()].sort((a, b) => a.localeCompare(b))) {
        fields[field] = candidate.fields.get(field) ?? 0;
      }
      const references = [...candidate.references].sort((a, b) => a.localeCompare(b, 'fr'));
      result.push({
        key: candidate.key,
        label,
        aliases,
        occurrences: candidate.occurrences,
        fields,
        references: references.slice(0, MAX_REPORT_REFERENCES),
        referenceCount: references.length,
        referencesTruncated: references.length > MAX_REPORT_REFERENCES,
      });
    }
    result.sort((a, b) => {
      if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
      return a.label.localeCompare(b.label, 'fr');
    });
    return result;
  };

  return {
    documentsScanned: state.documentsScanned,
    occurrences: state.occurrences,
    candidates: {
      place: finalizeKind('place'),
      'moral-entity': finalizeKind('moral-entity'),
    },
    rejected: [...state.rejected],
    rejectedCount: state.rejectedCount,
  };
}

export function findConflicts(
  places: ExtractedCandidate[],
  moralEntities: ExtractedCandidate[]
): string[] {
  const placeKeys = new Set(places.map((candidate) => candidate.key));
  return moralEntities
    .filter((candidate) => placeKeys.has(candidate.key))
    .map((candidate) => candidate.label)
    .sort((a, b) => a.localeCompare(b, 'fr'));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function extractionWithoutTimestamp(item: ReferenceItem): unknown {
  const metadata = structuredClone(item.metadata);
  if (isRecord(metadata.extraction)) {
    delete metadata.extraction.extractedAt;
  }
  return { ...item, metadata };
}

function itemsEquivalentIgnoringTimestamp(a: ReferenceItem, b: ReferenceItem): boolean {
  return (
    stableStringify(extractionWithoutTimestamp(a)) ===
    stableStringify(extractionWithoutTimestamp(b))
  );
}

function cloneItem(item: ReferenceItem): ReferenceItem {
  return {
    ...item,
    aliases: [...item.aliases],
    externalIds: { ...item.externalIds },
    metadata: structuredClone(item.metadata),
  };
}

function extractionMetadataFor(
  candidates: ExtractedCandidate[],
  options: MergeOptions
): ExtractionMetadata {
  const fields = new Map<string, number>();
  const references = new Set<string>();
  let occurrences = 0;
  for (const candidate of candidates) {
    occurrences += candidate.occurrences;
    for (const [field, count] of Object.entries(candidate.fields)) {
      fields.set(field, (fields.get(field) ?? 0) + count);
    }
    for (const reference of candidate.references) references.add(reference);
  }
  return {
    version: 1,
    source: options.sourceLabel,
    occurrences,
    fields: Object.fromEntries(
      [...fields.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
    sampleReferences: [...references]
      .sort((a, b) => a.localeCompare(b, 'fr'))
      .slice(0, MAX_METADATA_REFERENCES),
    extractedAt: options.extractedAt,
  };
}

function addAliasIfRelevant(aliases: string[], alias: string, label: string): void {
  const cleaned = cleanCandidate(alias);
  if (!cleaned) return;
  if (cleaned.toLocaleLowerCase('fr') === label.toLocaleLowerCase('fr')) return;
  if (aliases.some((existing) => existing.toLocaleLowerCase('fr') === cleaned.toLocaleLowerCase('fr'))) {
    return;
  }
  if (aliases.length < MAX_ALIASES) aliases.push(cleaned);
}

function allocateId(slug: string, usedIds: Set<string>): string {
  const base = slug || 'valeur';
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    const tail = `-${suffix}`;
    candidate = `${base.slice(0, 64 - tail.length).replace(/-+$/g, '')}${tail}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Fusionne les candidats extraits dans une liste de références existante.
 * - préserve les items et champs manuels existants ;
 * - ne supprime jamais un item absent de l'extraction ;
 * - conserve la hiérarchie existante et crée les nouveaux items à plat (`parentId: null`) ;
 * - ignore le changement de date `extractedAt` pour détecter les mises à jour réelles.
 */
export function mergeCandidatesIntoItems(
  existing: ReferenceItem[],
  candidates: ExtractedCandidate[],
  options: MergeOptions
): MergeResult {
  const workingById = new Map<string, ReferenceItem>();
  for (const item of existing) workingById.set(item.id, cloneItem(item));

  const keyToExistingId = new Map<string, string>();
  const existingIds = new Set(existing.map((item) => item.id));
  for (const item of existing) {
    const keys = [item.label, ...item.aliases]
      .map((value) => normalizeKey(cleanCandidate(value)))
      .filter(Boolean);
    for (const key of keys) {
      if (!keyToExistingId.has(key)) keyToExistingId.set(key, item.id);
    }
  }

  const sortedCandidates = [...candidates].sort((a, b) => {
    if (a.key < b.key) return -1;
    if (a.key > b.key) return 1;
    return 0;
  });

  const grouped = new Map<string, ExtractedCandidate[]>();
  const newCandidates: Array<{ candidate: ExtractedCandidate; id: string }> = [];
  const usedIds = new Set(existingIds);

  for (const candidate of sortedCandidates) {
    const slug = slugifyCandidate(candidate.label);
    const matchedId =
      keyToExistingId.get(candidate.key) ??
      (slug && existingIds.has(slug) ? slug : undefined);
    if (matchedId && workingById.has(matchedId)) {
      const bucket = grouped.get(matchedId) ?? [];
      bucket.push(candidate);
      grouped.set(matchedId, bucket);
    } else {
      const id = allocateId(slug, usedIds);
      newCandidates.push({ candidate, id });
    }
  }

  const items: ReferenceItem[] = [];
  const stats: MergeStats = {
    added: 0,
    updated: 0,
    unchanged: 0,
    preserved: 0,
    addedIds: [],
    updatedIds: [],
  };

  for (const original of existing) {
    const candidatesForItem = grouped.get(original.id);
    if (!candidatesForItem || candidatesForItem.length === 0) {
      items.push(cloneItem(original));
      stats.preserved += 1;
      continue;
    }
    const aliases = [...original.aliases];
    for (const candidate of candidatesForItem) {
      addAliasIfRelevant(aliases, candidate.label, original.label);
      for (const alias of candidate.aliases) {
        addAliasIfRelevant(aliases, alias, original.label);
      }
    }
    const metadata = {
      ...structuredClone(original.metadata),
      extraction: extractionMetadataFor(candidatesForItem, options),
    };
    const candidateItem: ReferenceItem = {
      ...cloneItem(original),
      aliases,
      metadata,
    };
    if (itemsEquivalentIgnoringTimestamp(original, candidateItem)) {
      items.push(cloneItem(original));
      stats.unchanged += 1;
    } else {
      items.push(candidateItem);
      stats.updated += 1;
      stats.updatedIds.push(original.id);
    }
  }

  for (const { candidate, id } of newCandidates) {
    items.push({
      id,
      label: candidate.label,
      description: '',
      aliases: candidate.aliases.slice(0, MAX_ALIASES),
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: {
        extraction: extractionMetadataFor([candidate], options),
      },
    });
    stats.added += 1;
    stats.addedIds.push(id);
  }

  return { items, stats };
}
