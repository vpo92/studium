import crypto from 'node:crypto';
import type { ReferenceItem } from '../../shared/types.ts';

export type ReferenceKind = 'place' | 'moral-entity' | 'document';

export type InstitutionType =
  | 'universite'
  | 'college'
  | 'faculte'
  | 'nation_universitaire'
  | 'diocese'
  | 'eglise'
  | 'cathedrale'
  | 'chapelle'
  | 'paroisse'
  | 'abbaye'
  | 'prieure'
  | 'couvent'
  | 'collegiale'
  | 'commanderie'
  | 'hopital'
  | 'chapitre'
  | 'ordre_religieux'
  | 'administration_royale'
  | 'justice'
  | 'autre_institution_religieuse'
  | 'autre_institution';

export type InstitutionTypeSource = 'field' | 'text-pattern' | 'dictionary';

export interface InstitutionMention {
  type: InstitutionType;
  label: string;
  typeSource: InstitutionTypeSource;
  aliases?: string[];
}

export const LIST_FOR_KIND: Record<ReferenceKind, string> = {
  place: 'places',
  'moral-entity': 'moral-entities',
  document: 'documents',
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
  institutionType?: InstitutionType;
  typeSource?: InstitutionTypeSource;
  suggestedId?: string;
  description?: string;
  truncated?: boolean;
  originalLength?: number;
}

export interface ExtractionResult {
  documentsScanned: number;
  occurrences: number;
  candidates: Record<ReferenceKind, ExtractedCandidate[]>;
  rejected: RejectedCandidate[];
  rejectedCount: number;
}

export interface ExtractionMetadata {
  version: 1 | 2;
  source: string;
  occurrences: number;
  fields: Record<string, number>;
  sampleReferences: string[];
  extractedAt: string;
  truncated?: boolean;
  originalLength?: number;
}

export interface MergeOptions {
  sourceLabel: string;
  extractedAt: string;
  compact?: boolean;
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
  aliases: Map<string, number>;
  occurrences: number;
  fields: Map<string, number>;
  references: Set<string>;
  preferredLabel?: string;
  institutionType?: InstitutionType;
  typeSource?: InstitutionTypeSource;
}

interface UnqualifiedInstitution {
  raw: string;
  field: string;
  reference: string;
}

interface AccumulatorState {
  documentsScanned: number;
  occurrences: number;
  candidates: Record<ReferenceKind, Map<string, CandidateAccumulator>>;
  rejected: RejectedCandidate[];
  rejectedCount: number;
  unqualifiedInstitutions: UnqualifiedInstitution[];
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
      document: new Map(),
    },
    rejected: [],
    rejectedCount: 0,
    unqualifiedInstitutions: [],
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
      aliases: new Map(),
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

const INSTITUTION_TYPE_LABELS: Partial<Record<InstitutionType, string>> = {
  universite: 'Université',
  college: 'Collège',
  faculte: 'Faculté',
  nation_universitaire: 'Nation',
  diocese: 'Diocèse',
  eglise: 'Église',
  cathedrale: 'Cathédrale',
  chapelle: 'Chapelle',
  paroisse: 'Paroisse',
  abbaye: 'Abbaye',
  prieure: 'Prieuré',
  couvent: 'Couvent',
  collegiale: 'Collégiale',
  commanderie: 'Commanderie',
  hopital: 'Hôpital',
  chapitre: 'Chapitre',
  ordre_religieux: 'Ordre',
  administration_royale: 'Administration',
  justice: 'Justice',
};

const MORAL_EXCLUDED_TOP_LEVELS = new Set(['bibliography']);
const MORAL_EXCLUDED_FIELDS = new Set([
  'origin.birthPlace',
  'origin.movesInOutParis',
  'travels.travels',
  'politicalCareer.exil',
  'politicalCareer.jailed',
]);

function isExcludedMoralField(fieldPath: string): boolean {
  if (MORAL_EXCLUDED_FIELDS.has(fieldPath)) return true;
  if (MORAL_EXCLUDED_TOP_LEVELS.has(fieldPath.split('.')[0])) return true;
  return fieldPath.split('.').includes('dateAndPlace');
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return `${text[0].toLocaleUpperCase('fr')}${text.slice(1)}`;
}

/** Nettoie un jeton d'institution brut (marqueurs de parseur, dates, parenthèses). */
export function cleanInstitutionName(raw: string): string {
  let text = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/%[^%]*%?/g, ' ')
    .replace(/[£$*&|]/g, ' ')
    .replace(/=/g, ' ')
    .replace(/[’]/g, "'")
    .replace(/[()[\]{}«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, '');
  return text.trim();
}

/** Nettoie un texte de contexte sans perdre la ponctuation utile aux frontières de noms. */
function cleanContextText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/%[^%]*%?/g, ' ')
    .replace(/[£$*&|]/g, ' ')
    .replace(/=/g, ' ')
    .replace(/[’]/g, "'")
    .replace(/[«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingInstitutionType(type: InstitutionType, name: string): string {
  const patterns: Partial<Record<InstitutionType, RegExp>> = {
    universite: /^universit[ée]\s+/i,
    college: /^coll[èe]ge\s+/i,
    faculte: /^facult[ée]\s+/i,
    diocese: /^(?:dioc[èe]se|archev[êe]ch[ée]|[ée]v[êe]ch[ée])\s+/i,
    eglise: /^[ée]glise\s+/i,
    cathedrale: /^cath[ée]drale\s+/i,
    chapelle: /^chapelle\s+/i,
    paroisse: /^paroisse\s+/i,
    abbaye: /^abbaye\s+/i,
    prieure: /^prieur[ée]\s+/i,
    couvent: /^couvent\s+/i,
    collegiale: /^coll[ée]giale\s+/i,
    commanderie: /^commanderie\s+/i,
    hopital: /^h[oô]pital\s+/i,
    chapitre: /^chapitre\s+/i,
    nation_universitaire: /^nation\s+/i,
    ordre_religieux: /^ordre\s+/i,
  };
  const pattern = patterns[type];
  if (!pattern) return name;
  return name.replace(pattern, '').trim();
}

function isValidInstitutionName(name: string): boolean {
  if (name.length < 2 || name.length > 90) return false;
  if (!/[A-Za-zÀ-ÖØ-öø-ÿŒÆœæ]/.test(name)) return false;
  if (/^\d/.test(name)) return false;
  if (/[%$*£&|{}[\]=<>/]/.test(name)) return false;
  if (/[,;:!?]/.test(name)) return false;
  if (/^[A-Za-z]{0,3}\d[\dA-Za-z-]*$/.test(name)) return false;
  if (/^[A-ZÀ-Ý0-9 .'-]+$/.test(name) && /[0-9IVXLCDM]/.test(name)) return false;
  if (/^(?:de|du|des|la|le|les|en|au|aux|sur|pour|par|avec|dans|saint|sainte|notre|dame)$/i.test(name)) {
    return false;
  }
  return true;
}

function joinWithPreposition(
  prefix: string,
  name: string,
  prep: ReturnType<typeof prepositionFromMatchedPrefix>
): string {
  const lowerName = name.toLocaleLowerCase('fr');
  if (prep === 'du') return `${prefix} du ${name}`;
  if (prep === 'des') return `${prefix} des ${name}`;
  if (prep === 'de-la') return `${prefix} de la ${name}`;
  if (prep === 'de-l') return `${prefix} de l'${name}`;
  if (prep === "d'") return `${prefix} d'${name}`;
  if (prep === 'de') {
    if (lowerName.startsWith('le ')) return `${prefix} du ${name.slice(3)}`;
    if (lowerName.startsWith('la ')) return `${prefix} de la ${name.slice(3)}`;
    if (lowerName.startsWith('les ')) return `${prefix} des ${name.slice(4)}`;
    if (lowerName.startsWith("l'")) return `${prefix} de l'${name.slice(2)}`;
    return `${prefix} de ${name}`;
  }

  if (lowerName.startsWith('le ')) return `${prefix} du ${name.slice(3)}`;
  if (lowerName.startsWith('la ')) return `${prefix} de la ${name.slice(3)}`;
  if (lowerName.startsWith('les ')) return `${prefix} des ${name.slice(4)}`;
  if (lowerName.startsWith("l'")) return `${prefix} de l'${name.slice(2)}`;
  if (prefix === 'Couvent' && /s$/i.test(name) && !/^(?:Saint|Sainte|Notre)/i.test(name)) {
    return `${prefix} des ${name}`;
  }
  if (/^[aeiouyàâäéèêëîïôöùûüœæh]/i.test(name)) return `${prefix} d'${name}`;
  return `${prefix} de ${name}`;
}

function formatInstitutionLabel(
  type: InstitutionType,
  rawName: string,
  prep: ReturnType<typeof prepositionFromMatchedPrefix> = null
): string | null {
  let name = cleanInstitutionName(stripLeadingInstitutionType(type, cleanInstitutionName(rawName)));
  if (!name) return null;
  if (name.startsWith('de ') || name.startsWith("d'")) {
    const stripped = name.replace(/^(?:de\s+la\s+|de\s+|d['’]\s*)/i, '').trim();
    if (stripped) name = stripped;
  }
  name = capitalizeFirst(name);
  if (!isValidInstitutionName(name)) return null;
  if (type === 'ordre_religieux') {
    return joinWithPreposition('Ordre', name, prep);
  }
  const prefix = INSTITUTION_TYPE_LABELS[type] ?? 'Institution';
  if (type === 'nation_universitaire') {
    if (/^(?:anglo[- ]|allemande\b|anglaise\b|germanique\b|polonaise\b|saxonne\b|fran[çc]aise\b|picarde\b|normande\b|navarraise\b)/i.test(name)) {
      return `Nation ${name.toLocaleLowerCase('fr')}`;
    }
  }
  return joinWithPreposition(prefix, name, prep);
}

function prepTypeFromMatchedPrefix(matched: string): ReturnType<typeof prepositionFromMatchedPrefix> {
  return prepositionFromMatchedPrefix(matched);
}

function prepositionFromMatchedPrefix(
  matched: string
): 'du' | 'des' | 'de-la' | 'de-l' | "d'" | 'de' | null {
  const lower = matched.toLocaleLowerCase('fr').replace(/\s+/g, ' ').trimEnd();
  if (/\bdu$/.test(lower)) return 'du';
  if (/\bdes$/.test(lower)) return 'des';
  if (/\bde la$/.test(lower)) return 'de-la';
  if (/\bde l'$/.test(lower)) return 'de-l';
  if (/\bd'$/.test(lower)) return "d'";
  if (/\bde$/.test(lower)) return 'de';
  return null;
}

const NAME_CONNECTORS = new Set(['de', 'du', 'des', 'la', 'le', 'les']);

interface CapturedName {
  name: string;
  end: number;
}

/** Capture un nom propre à partir d'un index dans un texte (arrêt aux mots communs / ponctuation). */
function captureProperNameWithEndAt(text: string, start: number): CapturedName {
  const initial = text.slice(start);
  const leading = /^[\s'«]*/.exec(initial)?.[0].length ?? 0;
  const base = start + leading;
  const slice = initial.slice(leading);
  const boundary = slice.search(/[,;:.!?()[\]{}]/);
  const segment = boundary >= 0 ? slice.slice(0, boundary) : slice;
  const tokenRegex = /\S+/g;
  const kept: string[] = [];
  let end = base;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(segment)) !== null && kept.length < 8) {
    const rawToken = match[0];
    const token = rawToken.replace(/^[\s«"'(\[]+|[\s»"'.,;:!?)\]]+$/g, '');
    if (!token) break;
    const startsProper =
      /^[A-ZÀ-ÝŒÆ]/.test(token) || /^(?:l'|d')[A-ZÀ-ÝŒÆ]/.test(token);
    const lower = token.toLocaleLowerCase('fr');
    if (startsProper) {
      kept.push(token);
      end = base + match.index + rawToken.length;
      continue;
    }
    if (kept.length > 0 && NAME_CONNECTORS.has(lower)) {
      const nextMatch = /\S+/.exec(segment.slice(match.index + rawToken.length));
      const next = nextMatch?.[0]?.replace(/^[\s«"'(\[]+|[\s»"'.,;:!?)\]]+$/g, '');
      if (next && (/^[A-ZÀ-ÝŒÆ]/.test(next) || /^(?:l'|d')[A-ZÀ-ÝŒÆ]/.test(next))) {
        kept.push(lower);
        end = base + match.index + rawToken.length;
        continue;
      }
    }
    break;
  }
  while (kept.length > 0 && NAME_CONNECTORS.has(kept[kept.length - 1].toLocaleLowerCase('fr'))) {
    kept.pop();
    end = base;
  }
  return { name: kept.join(' ').trim(), end };
}

function captureProperNameAt(text: string, start: number): string {
  return captureProperNameWithEndAt(text, start).name;
}

function extractParentheticalProperName(text: string, end: number): string | null {
  const rest = text.slice(end);
  const match = /^\s*\(([^)]{2,80})\)/.exec(rest);
  if (!match) return null;
  const content = cleanInstitutionName(match[1]);
  if (!content || !/^[A-ZÀ-ÝŒÆ]/.test(content)) return null;
  if (
    /(?<![A-Za-zÀ-ÿ])(?:dioc[èe]se|archev[êe]ch[ée]|[ée]v[êe]ch[ée]|paroisse|[ée]glise|abbaye|prieur[ée]|couvent|coll[èe]ge|universit[ée]|facult[ée]|ordre|lecteur|boursier|ma[iî]tre|chanoine|cur[ée]|prieur|abb[ée]|vicaire|official|recteur)(?![A-Za-zÀ-ÿ])/i.test(
      content
    )
  ) {
    return null;
  }
  if (/[0-9%=/<>]/.test(content)) return null;
  if (!isValidInstitutionName(content)) return null;
  return content;
}

function forEachRegexMatch(
  text: string,
  regex: RegExp,
  callback: (match: RegExpExecArray) => void
): void {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) regex.lastIndex += 1;
    callback(match);
  }
}

const PREP_PATTERN = String.raw`(?:(?:de|du|des)\s+(?:la\s+)?|d['’]\s*|d\s+)?`;

const TEXT_KEYWORD_PATTERNS: Array<{ type: InstitutionType; regex: RegExp }> = [
  { type: 'universite', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])universit[ée]\s+${PREP_PATTERN}`, 'gi') },
  { type: 'college', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])coll[èe]ge\s+(?:\([^)]*\)\s*)?${PREP_PATTERN}`, 'gi') },
  { type: 'faculte', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])facult[ée]\s+${PREP_PATTERN}`, 'gi') },
  { type: 'diocese', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])(?:dioc[èe]se|archev[êe]ch[ée]|[ée]v[êe]ch[ée])\s+${PREP_PATTERN}`, 'gi') },
  { type: 'eglise', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])[ée]glise\s+(?:\([^)]*\)\s*)?${PREP_PATTERN}`, 'gi') },
  { type: 'cathedrale', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])cath[ée]drale\s+${PREP_PATTERN}`, 'gi') },
  { type: 'chapelle', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])chapelle\s+${PREP_PATTERN}`, 'gi') },
  { type: 'paroisse', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])paroisse\s+${PREP_PATTERN}`, 'gi') },
  { type: 'abbaye', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])abbaye\s+(?:\([^)]*\)\s*)?${PREP_PATTERN}`, 'gi') },
  { type: 'prieure', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])(?:prieur[ée]|prieur)\s+${PREP_PATTERN}`, 'gi') },
  { type: 'couvent', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])couvent\s+(?:\([^)]*\)\s*)?${PREP_PATTERN}`, 'gi') },
  { type: 'collegiale', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])coll[ée]giale\s+${PREP_PATTERN}`, 'gi') },
  { type: 'commanderie', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])commanderie\s+${PREP_PATTERN}`, 'gi') },
  { type: 'hopital', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])h[oô]pital\s+${PREP_PATTERN}`, 'gi') },
  { type: 'chapitre', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])chapitre\s+(?:coll[ée]gial\s+|cath[ée]dral\s+)?${PREP_PATTERN}`, 'gi') },
  { type: 'chapitre', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])chanoine\s+${PREP_PATTERN}`, 'gi') },
  { type: 'paroisse', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])cur[ée]\s+${PREP_PATTERN}`, 'gi') },
  { type: 'abbaye', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])abb[ée]\s+${PREP_PATTERN}`, 'gi') },
  { type: 'diocese', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])(?:[ée]v[êe]que|archev[êe]que)\s+${PREP_PATTERN}`, 'gi') },
  { type: 'nation_universitaire', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])nation\s+${PREP_PATTERN}`, 'gi') },
  { type: 'ordre_religieux', regex: new RegExp(String.raw`(?<![A-Za-zÀ-ÿ])ordre\s+${PREP_PATTERN}`, 'gi') },
];

const PARENTHETICAL_TYPES = new Set<InstitutionType>([
  'paroisse',
  'abbaye',
  'couvent',
  'chapitre',
  'prieure',
]);

const ADMIN_TEXT_PATTERNS: Array<{
  type: InstitutionType;
  base: string;
  regex: RegExp;
  requireName: boolean;
}> = [
  { type: 'justice', base: 'Châtelet', regex: new RegExp(String.raw`\bch[âa]telet\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'justice', base: 'Parlement', regex: new RegExp(String.raw`\bparlement\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'administration_royale', base: 'Chambre des comptes', regex: new RegExp(String.raw`\bchambre\s+des\s+comptes\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'justice', base: 'Chambre des enquêtes', regex: new RegExp(String.raw`\bchambre\s+des\s+enqu[êe]tes\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'justice', base: 'Chambre des requêtes', regex: new RegExp(String.raw`\bchambre\s+des\s+requ[êe]tes\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'justice', base: 'Cour des aides', regex: new RegExp(String.raw`\bcour\s+des\s+aides\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'administration_royale', base: 'Cour des comptes', regex: new RegExp(String.raw`\bcour\s+des\s+comptes\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'administration_royale', base: 'Grand Conseil', regex: new RegExp(String.raw`\bgrand\s+conseil\s+${PREP_PATTERN}`, 'gi'), requireName: false },
  { type: 'administration_royale', base: 'Conseil du roi', regex: /\bconseil\s+du\s+roi\b/gi, requireName: false },
  { type: 'administration_royale', base: 'Conseil étroit', regex: /\bconseil\s+[ée]troit\b/gi, requireName: false },
  { type: 'justice', base: 'Officialité', regex: new RegExp(String.raw`\bofficialit[ée]\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Bailliage', regex: new RegExp(String.raw`\bbailliage\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Sénéchaussée', regex: new RegExp(String.raw`\bs[ée]n[ée]chauss[ée]e\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Prévôté', regex: new RegExp(String.raw`\bpr[ée]v[ôo]t[ée]\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Grenier à sel', regex: new RegExp(String.raw`\bgrenier\s+[àa]\s+sel\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Amirauté', regex: new RegExp(String.raw`\bamiraut[ée]\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'justice', base: 'Maréchaussée', regex: new RegExp(String.raw`\bmar[ée]chauss[ée]e\s+${PREP_PATTERN}`, 'gi'), requireName: true },
  { type: 'administration_royale', base: 'Hôtel de ville', regex: new RegExp(String.raw`\bh[ôo]tel\s+de\s+ville\s+${PREP_PATTERN}`, 'gi'), requireName: false },
];

const ORDER_PATTERNS: Array<{ regex: RegExp; label: string; aliases?: string[] }> = [
  { regex: /\bO\.S\.B\.?/gi, label: 'Ordre de Saint-Benoît', aliases: ['O.S.B.'] },
  { regex: /\bO\.Cist\.?/gi, label: 'Ordre cistercien', aliases: ['O.Cist.'] },
  { regex: /\bO\.P\.?/gi, label: 'Ordre des Prêcheurs', aliases: ['O.P.'] },
  { regex: /\bO\.F\.M\.?/gi, label: 'Ordre des Frères mineurs', aliases: ['O.F.M.'] },
  { regex: /\bO\.S\.A\.?/gi, label: 'Ordre de Saint-Augustin', aliases: ['O.S.A.'] },
  { regex: /\bO\.Carm\.?/gi, label: 'Ordre des Carmes', aliases: ['O.Carm.'] },
  { regex: /\bO\.Praem\.?/gi, label: 'Ordre de Prémontré', aliases: ['O.Praem.'] },
  { regex: /\bb[ée]n[ée]dictin(?:e)?s?\b/gi, label: 'Ordre de Saint-Benoît', aliases: ['Bénédictins'] },
  { regex: /\bcistercien(?:ne)?s?\b/gi, label: 'Ordre cistercien', aliases: ['Cisterciens'] },
  { regex: /\bdom[i]+cains?\b/gi, label: 'Ordre des Prêcheurs', aliases: ['Dominicains'] },
  { regex: /\bfr[ae]n?ciscains?\b/gi, label: 'Ordre des Frères mineurs', aliases: ['Franciscains'] },
  { regex: /\baugustins?\b/gi, label: 'Ordre de Saint-Augustin', aliases: ['Augustins'] },
  { regex: /\bcarmes?\b/gi, label: 'Ordre des Carmes', aliases: ['Carmes'] },
  { regex: /\bpr[ée]montr[ée](?:s|es)?\b/gi, label: 'Ordre de Prémontré', aliases: ['Prémontrés'] },
  { regex: /\btempliers?\b/gi, label: 'Ordre du Temple', aliases: ['Templiers'] },
  { regex: /\bhospitaliers?\b/gi, label: "Ordre de l'Hôpital", aliases: ['Hospitaliers'] },
  { regex: /\bteutoniques?\b/gi, label: 'Ordre teutonique', aliases: ['Teutoniques'] },
  { regex: /\bj[ée]suites?\b/gi, label: 'Compagnie de Jésus', aliases: ['Jésuites'] },
];

type WorkingMention = Omit<InstitutionMention, 'aliases'> & { aliases: Set<string> };

function addMentionToMap(
  map: Map<string, WorkingMention>,
  mention: InstitutionMention
): void {
  const key = `${mention.type}|${normalizeKey(mention.label)}`;
  const existing = map.get(key);
  if (existing) {
    for (const alias of mention.aliases ?? []) existing.aliases.add(alias);
    return;
  }
  map.set(key, {
    ...mention,
    aliases: new Set(mention.aliases ?? []),
  });
}

export function parseInstitutionMentionsFromText(raw: string): InstitutionMention[] {
  const text = cleanContextText(raw);
  if (!text) return [];
  const mentions = new Map<string, WorkingMention>();

  for (const { type, regex } of TEXT_KEYWORD_PATTERNS) {
    forEachRegexMatch(text, regex, (match) => {
      const start = match.index + match[0].length;
      if (type === 'nation_universitaire') {
        const tail = text.slice(start);
        const adjective = /^(anglo[- ]allemande|anglo[- ]germanique|allemande|anglaise|germanique|polonaise|saxonne|fran[çc]aise|picarde|normande|navarraise)\b/i.exec(tail);
        if (adjective) {
          addMentionToMap(mentions, {
            type,
            label: `Nation ${adjective[1].toLocaleLowerCase('fr')}`,
            typeSource: 'text-pattern',
          });
          return;
        }
      }
      const captured = captureProperNameWithEndAt(text, start);
      if (!captured.name) return;
      const parenthetical = PARENTHETICAL_TYPES.has(type)
        ? extractParentheticalProperName(text, captured.end)
        : null;
      const name = parenthetical ?? captured.name;
      if (type === 'ordre_religieux') {
        const prep = parenthetical ? null : prepTypeFromMatchedPrefix(match[0]);
        const formatted = formatInstitutionLabel(type, name, prep);
        if (formatted) addMentionToMap(mentions, { type, label: formatted, typeSource: 'text-pattern' });
        return;
      }
      const prep = parenthetical ? null : prepTypeFromMatchedPrefix(match[0]);
      const label = formatInstitutionLabel(type, name, prep);
      if (label) addMentionToMap(mentions, { type, label, typeSource: 'text-pattern' });
    });
  }

  for (const { type, base, regex, requireName } of ADMIN_TEXT_PATTERNS) {
    forEachRegexMatch(text, regex, (match) => {
      const name = captureProperNameAt(text, match.index + match[0].length);
      if (requireName && !name) return;
      const prep = prepTypeFromMatchedPrefix(match[0]);
      const label = name
        ? joinWithPreposition(base, capitalizeFirst(name), prep)
        : base;
      addMentionToMap(mentions, { type, label, typeSource: 'text-pattern' });
    });
  }

  for (const { regex, label, aliases } of ORDER_PATTERNS) {
    forEachRegexMatch(text, regex, (match) => {
      addMentionToMap(mentions, {
        type: 'ordre_religieux',
        label,
        typeSource: 'dictionary',
        aliases: aliases ? [...aliases, match[0]] : [match[0]],
      });
    });
  }

  return [...mentions.values()].map(({ aliases, ...mention }) => ({
    ...mention,
    aliases: [...aliases],
  }));
}

const TOKEN_TYPE_PATTERNS: Array<{ type: InstitutionType; regex: RegExp }> = [
  { type: 'universite', regex: /^universit[ée]\b/i },
  { type: 'college', regex: /^coll[èe]ge\b/i },
  { type: 'faculte', regex: /^facult[ée]\b/i },
  { type: 'diocese', regex: /^(?:dioc[èe]se|archev[êe]ch[ée]|[ée]v[êe]ch[ée])\b/i },
  { type: 'eglise', regex: /^[ée]glise\b/i },
  { type: 'cathedrale', regex: /^cath[ée]drale\b/i },
  { type: 'chapelle', regex: /^chapelle\b/i },
  { type: 'paroisse', regex: /^paroisse\b/i },
  { type: 'abbaye', regex: /^abbaye\b/i },
  { type: 'prieure', regex: /^prieur[ée]\b/i },
  { type: 'couvent', regex: /^couvent\b/i },
  { type: 'collegiale', regex: /^coll[ée]giale\b/i },
  { type: 'commanderie', regex: /^commanderie\b/i },
  { type: 'hopital', regex: /^h[oô]pital\b/i },
  { type: 'chapitre', regex: /^chapitre\b/i },
  { type: 'nation_universitaire', regex: /^nation\b/i },
  { type: 'ordre_religieux', regex: /^ordre\b/i },
];

export function parseInstitutionMentionsFromToken(raw: string): InstitutionMention[] {
  const cleaned = cleanInstitutionName(raw);
  if (!cleaned) return [];
  const mentions = new Map<string, WorkingMention>();

  for (const { regex, label, aliases } of ORDER_PATTERNS) {
    forEachRegexMatch(cleaned, regex, (match) => {
      addMentionToMap(mentions, {
        type: 'ordre_religieux',
        label,
        typeSource: 'dictionary',
        aliases: aliases ? [...aliases, match[0]] : [match[0]],
      });
    });
  }

  for (const { type, regex } of TOKEN_TYPE_PATTERNS) {
    const keywordMatch = regex.exec(cleaned);
    if (!keywordMatch) continue;
    let rest = cleaned.slice(keywordMatch[0].length).trim();
    if (!rest) continue;
    if (type === 'ordre_religieux') {
      const label = capitalizeFirst(cleaned).replace(/\s+/g, ' ').trim();
      if (isValidInstitutionName(rest)) {
        addMentionToMap(mentions, { type, label, typeSource: 'field' });
      }
      continue;
    }
    let prep: ReturnType<typeof prepositionFromMatchedPrefix> = null;
    const prepMatch = /^((?:de|du|des)\s+(?:la\s+)?|d['']\s*|d\s+)?(.*)$/i.exec(rest);
    if (prepMatch) {
      prep = prepositionFromMatchedPrefix(prepMatch[1] ?? '');
      rest = (prepMatch[2] ?? '').trim();
    }
    if (!rest) continue;
    if (type === 'nation_universitaire') {
      const adjective = /^(anglo[- ]allemande|anglo[- ]germanique|allemande|anglaise|germanique|polonaise|saxonne|fran[çc]aise|picarde|normande|navarraise)$/i.exec(rest);
      if (adjective) {
        addMentionToMap(mentions, {
          type,
          label: `Nation ${adjective[1].toLocaleLowerCase('fr')}`,
          typeSource: 'field',
          aliases: [cleaned],
        });
        continue;
      }
    }
    rest = rest.replace(/\s+(?:[A-Z]\.){1,}[A-Z]\.?$/i, '').trim();
    const label = formatInstitutionLabel(type, rest, prep);
    if (label) {
      addMentionToMap(mentions, {
        type,
        label,
        typeSource: 'field',
        aliases: cleaned.toLocaleLowerCase('fr') === label.toLocaleLowerCase('fr') ? [] : [cleaned],
      });
    }
  }

  return [...mentions.values()].map(({ aliases, ...mention }) => ({
    ...mention,
    aliases: [...aliases],
  }));
}

function addInstitutionCandidate(
  state: AccumulatorState,
  field: string,
  reference: string,
  mention: InstitutionMention,
  aliasRaw?: string
): void {
  const key = normalizeKey(mention.label);
  if (!key) {
    recordRejected(state, 'moral-entity', mention.label, field, 'INVALID_KEY');
    return;
  }
  state.occurrences += 1;
  let candidate = state.candidates['moral-entity'].get(key);
  if (!candidate) {
    candidate = {
      key,
      variants: new Map(),
      aliases: new Map(),
      occurrences: 0,
      fields: new Map(),
      references: new Set(),
      preferredLabel: mention.label,
      institutionType: mention.type,
      typeSource: mention.typeSource,
    };
    state.candidates['moral-entity'].set(key, candidate);
  }
  if (!candidate.preferredLabel) candidate.preferredLabel = mention.label;
  if (!candidate.institutionType) candidate.institutionType = mention.type;
  if (!candidate.typeSource) candidate.typeSource = mention.typeSource;
  candidate.occurrences += 1;
  candidate.variants.set(mention.label, (candidate.variants.get(mention.label) ?? 0) + 1);
  candidate.fields.set(field, (candidate.fields.get(field) ?? 0) + 1);
  candidate.references.add(reference);

  const aliases = [...(mention.aliases ?? [])];
  if (aliasRaw) aliases.push(aliasRaw);
  for (const rawAlias of aliases) {
    const alias = cleanInstitutionName(rawAlias);
    if (!alias || alias.length > MAX_LABEL_LENGTH) continue;
    if (alias.toLocaleLowerCase('fr') === mention.label.toLocaleLowerCase('fr')) continue;
    candidate.aliases.set(alias, (candidate.aliases.get(alias) ?? 0) + 1);
  }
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

  const fieldPath = path.join('.');
  const excludedMoralField = isExcludedMoralField(fieldPath);
  const localPlaces = new Map<string, LocalCandidate>();
  const localMentions = new Map<string, WorkingMention>();

  if (typeof node.value === 'string') {
    const explicitPlace = isExplicitPlacePath(path);
    if (explicitPlace) addLocal(localPlaces, node.value, explicitPlace);
    if (!excludedMoralField) {
      for (const mention of parseInstitutionMentionsFromText(node.value)) {
        addMentionToMap(localMentions, mention);
      }
    }
  }

  if (isRecord(node.meta)) {
    addMetaValues(node.meta.places, path, 'places', localPlaces);
    if (!excludedMoralField) {
      const rawInstitutions = Array.isArray(node.meta.institutions)
        ? node.meta.institutions
        : typeof node.meta.institutions === 'string'
          ? [node.meta.institutions]
          : [];
      for (const raw of rawInstitutions) {
        if (typeof raw !== 'string') continue;
        const cleaned = cleanInstitutionName(raw);
        if (!cleaned) {
          recordRejected(state, 'moral-entity', raw, fieldPath, 'EMPTY');
          continue;
        }
        const tokenMentions = parseInstitutionMentionsFromToken(raw);
        if (tokenMentions.length > 0) {
          for (const mention of tokenMentions) {
            addMentionToMap(localMentions, {
              ...mention,
              aliases: [...(mention.aliases ?? []), cleaned],
            });
          }
          continue;
        }
        if (fieldPath === 'origin.diocese') {
          const label = formatInstitutionLabel('diocese', cleaned);
          if (label) {
            addMentionToMap(localMentions, {
              type: 'diocese',
              label,
              typeSource: 'field',
              aliases: [cleaned],
            });
            continue;
          }
        }
        state.unqualifiedInstitutions.push({ raw, field: fieldPath, reference });
      }

      if (
        fieldPath === 'curriculum.university' ||
        fieldPath === 'professionalCareer.universityFunction'
      ) {
        const rawPlaces = Array.isArray(node.meta.places)
          ? node.meta.places
          : typeof node.meta.places === 'string'
            ? [node.meta.places]
            : [];
        for (const rawPlace of rawPlaces) {
          if (typeof rawPlace !== 'string') continue;
          const cleanedPlace = cleanCandidate(rawPlace);
          if (!cleanedPlace || !isValidInstitutionName(cleanedPlace)) continue;
          const label = formatInstitutionLabel('universite', cleanedPlace);
          if (label) {
            addMentionToMap(localMentions, {
              type: 'universite',
              label,
              typeSource: 'field',
            });
          }
        }
      }
    }
  }

  for (const { raw, field } of localPlaces.values()) {
    addCandidate(state, 'place', raw, field, reference);
  }
  if (!excludedMoralField) {
    for (const mention of localMentions.values()) {
      addInstitutionCandidate(state, fieldPath, reference, {
        ...mention,
        aliases: [...mention.aliases],
      });
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === 'raw' || key === 'meta' || key === '_id' || key === '__v') continue;
    if (key === 'reference' && path.length > 0 && path[0] !== 'bibliography') {
      const refs = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
      for (const raw of refs) {
        if (typeof raw === 'string') {
          addReferenceCandidate(state, raw, `${path.join('.')}.reference`, reference);
        }
      }
    }
    walkDocument(state, value, [...path, key], reference);
  }
}

function cleanReferenceText(raw: string): string {
  let text = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[£$%*&|]/g, ' ')
    .replace(/=/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/^[\s.,;:!?/]+/, '').replace(/[\s.,;:]+$/, '');
  return text.trim();
}

function shortDocumentHash(value: string): string {
  return crypto.createHash('sha1').update(value).digest('hex').slice(0, 8);
}

function addReferenceCandidate(
  state: AccumulatorState,
  raw: string,
  field: string,
  reference: string
): void {
  const cleaned = cleanReferenceText(raw);
  if (!cleaned) {
    recordRejected(state, 'document', raw, field, 'EMPTY');
    return;
  }
  if (cleaned.length > 1000) {
    recordRejected(state, 'document', raw, field, 'TOO_LONG');
    return;
  }
  const key = normalizeKey(cleaned);
  if (!key) {
    recordRejected(state, 'document', raw, field, 'INVALID_KEY');
    return;
  }
  state.occurrences += 1;
  let candidate = state.candidates.document.get(key);
  if (!candidate) {
    candidate = {
      key,
      variants: new Map(),
      aliases: new Map(),
      occurrences: 0,
      fields: new Map(),
      references: new Set(),
    };
    state.candidates.document.set(key, candidate);
  }
  candidate.occurrences += 1;
  candidate.variants.set(cleaned, (candidate.variants.get(cleaned) ?? 0) + 1);
  candidate.fields.set(field, (candidate.fields.get(field) ?? 0) + 1);
  candidate.references.add(reference);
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
      const fullLabel = variants[0]?.[0] ?? candidate.key;
      const truncated = kind === 'document' && fullLabel.length > MAX_LABEL_LENGTH;
      const label = truncated ? `${fullLabel.slice(0, MAX_LABEL_LENGTH - 1)}…` : (candidate.institutionType
        ? (candidate.preferredLabel ?? fullLabel)
        : fullLabel);
      const rawAliases = candidate.institutionType
        ? [...candidate.aliases.entries()]
            .sort((a, b) => {
              if (b[1] !== a[1]) return b[1] - a[1];
              return a[0].localeCompare(b[0], 'fr');
            })
            .map(([value]) => value)
            .filter((value) => value.toLocaleLowerCase('fr') !== label.toLocaleLowerCase('fr'))
        : variants.slice(1).map(([value]) => value);
      const aliases = kind === 'document'
        ? [...new Set(rawAliases
            .map((value) => (value.length > MAX_LABEL_LENGTH ? `${value.slice(0, MAX_LABEL_LENGTH - 1)}…` : value))
            .filter((value) => value.toLocaleLowerCase('fr') !== label.toLocaleLowerCase('fr')))]
            .slice(0, 5)
        : rawAliases;
      const fields: Record<string, number> = {};
      for (const field of [...candidate.fields.keys()].sort((a, b) => a.localeCompare(b))) {
        fields[field] = candidate.fields.get(field) ?? 0;
      }
      const references = [...candidate.references].sort((a, b) => a.localeCompare(b, 'fr'));
      const documentExtra = kind === 'document'
        ? {
            suggestedId: `doc-${slugifyCandidate(fullLabel).slice(0, 48).replace(/-+$/g, '') || 'reference'}-${shortDocumentHash(candidate.key)}`,
            description: truncated
              ? (fullLabel.length > 500 ? `${fullLabel.slice(0, 499)}…` : fullLabel)
              : '',
            ...(truncated ? { truncated: true, originalLength: fullLabel.length } : {}),
          }
        : {};
      result.push({
        key: candidate.key,
        label,
        aliases,
        occurrences: candidate.occurrences,
        fields,
        references: references.slice(0, MAX_REPORT_REFERENCES),
        referenceCount: references.length,
        referencesTruncated: references.length > MAX_REPORT_REFERENCES,
        ...(candidate.institutionType
          ? {
              institutionType: candidate.institutionType,
              typeSource: candidate.typeSource,
            }
          : {}),
        ...documentExtra,
      });
    }
    result.sort((a, b) => {
      if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
      return a.label.localeCompare(b.label, 'fr');
    });
    return result;
  };

  const placeKeys = new Set(state.candidates.place.keys());
  for (const unqualified of state.unqualifiedInstitutions) {
    const key = normalizeKey(cleanCandidate(unqualified.raw));
    const reason = key && placeKeys.has(key) ? 'PLACE_CONFLICT' : 'NO_INSTITUTION_CONTEXT';
    recordRejected(state, 'moral-entity', unqualified.raw, unqualified.field, reason);
  }

  return {
    documentsScanned: state.documentsScanned,
    occurrences: state.occurrences,
    candidates: {
      place: finalizeKind('place'),
      'moral-entity': finalizeKind('moral-entity'),
      document: finalizeKind('document'),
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
  const compact = options.compact === true;
  const sortedFields = compact
    ? [...fields.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5)
    : [...fields.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const truncated = candidates.some((candidate) => candidate.truncated === true);
  const originalLength = truncated
    ? Math.max(...candidates.map((candidate) => candidate.originalLength ?? 0))
    : undefined;
  return {
    version: compact || candidates.some((candidate) => candidate.institutionType) ? 2 : 1,
    source: options.sourceLabel,
    occurrences,
    fields: Object.fromEntries(sortedFields),
    sampleReferences: [...references]
      .sort((a, b) => a.localeCompare(b, 'fr'))
      .slice(0, compact ? 3 : MAX_METADATA_REFERENCES),
    extractedAt: options.extractedAt,
    ...(truncated ? { truncated: true, originalLength } : {}),
  };
}

function addAliasIfRelevant(aliases: string[], alias: string, label: string): void {
  const cleaned = alias.trim();
  if (!cleaned) return;
  const cleanedLower = cleaned.toLocaleLowerCase('fr');
  if (cleanedLower === label.trim().toLocaleLowerCase('fr')) return;
  if (aliases.some((existing) => existing.trim().toLocaleLowerCase('fr') === cleanedLower)) {
    return;
  }
  if (aliases.length < MAX_ALIASES) aliases.push(cleaned);
}

export interface InstitutionGroupDefinition {
  id: string;
  label: string;
  types: InstitutionType[];
}

export const INSTITUTION_GROUPS: InstitutionGroupDefinition[] = [
  {
    id: 'groupe-universites-facultes',
    label: 'Universités, facultés et nations',
    types: ['universite', 'faculte', 'nation_universitaire'],
  },
  { id: 'groupe-colleges', label: 'Collèges', types: ['college'] },
  { id: 'groupe-dioceses', label: 'Diocèses et archevêchés', types: ['diocese'] },
  {
    id: 'groupe-eglises',
    label: 'Églises, chapelles, paroisses et chapitres',
    types: ['eglise', 'cathedrale', 'chapelle', 'paroisse', 'chapitre'],
  },
  {
    id: 'groupe-abbayes-couvents',
    label: 'Abbayes, prieurés, couvents et collégiales',
    types: ['abbaye', 'prieure', 'couvent', 'collegiale'],
  },
  {
    id: 'groupe-ordres-religieux',
    label: 'Ordres religieux et commanderies',
    types: ['ordre_religieux', 'commanderie'],
  },
  {
    id: 'groupe-administrations',
    label: 'Administrations et justice',
    types: ['administration_royale', 'justice'],
  },
  { id: 'groupe-hopitaux', label: 'Hôpitaux', types: ['hopital'] },
  {
    id: 'groupe-autres',
    label: 'Autres institutions',
    types: ['autre_institution_religieuse', 'autre_institution'],
  },
];

/**
 * Regroupe les personnes morales typées sous des nœuds de catégorie.
 * Préserve les items manuels et une éventuelle hiérarchie manuelle (parentId
 * vers un autre item que les groupes générés).
 */
export function organizeMoralEntityItems(items: ReferenceItem[]): ReferenceItem[] {
  const groupIds = new Set(INSTITUTION_GROUPS.map((group) => group.id));
  const typeToGroup = new Map<InstitutionType, string>();
  for (const group of INSTITUTION_GROUPS) {
    for (const type of group.types) typeToGroup.set(type, group.id);
  }

  const contents: ReferenceItem[] = [];
  for (const item of items) {
    if (item.metadata?.grouping === true && groupIds.has(item.id)) continue;
    contents.push({
      ...item,
      aliases: [...item.aliases],
      externalIds: { ...item.externalIds },
      metadata: structuredClone(item.metadata),
    });
  }

  const childrenByGroup = new Map<string, ReferenceItem[]>();
  const ungrouped: ReferenceItem[] = [];
  for (const item of contents) {
    const type = item.metadata?.institutionType;
    const groupId =
      typeof type === 'string' ? typeToGroup.get(type as InstitutionType) : undefined;
    if (!groupId) {
      ungrouped.push(item);
      continue;
    }
    const manualParent =
      item.parentId !== null && !groupIds.has(item.parentId) ? item.parentId : null;
    const updated = { ...item, parentId: manualParent ?? groupId };
    if (manualParent) {
      ungrouped.push(updated);
      continue;
    }
    const bucket = childrenByGroup.get(groupId) ?? [];
    bucket.push(updated);
    childrenByGroup.set(groupId, bucket);
  }

  const groups: ReferenceItem[] = [];
  for (const group of INSTITUTION_GROUPS) {
    const children = childrenByGroup.get(group.id);
    if (!children || children.length === 0) continue;
    groups.push({
      id: group.id,
      label: group.label,
      description: '',
      aliases: [],
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: { grouping: true, institutionGroup: true },
    });
  }

  const groupedChildren = INSTITUTION_GROUPS.flatMap(
    (group) => childrenByGroup.get(group.id) ?? []
  );
  return [...groups, ...groupedChildren, ...ungrouped];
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
    const suggestedMatch = candidate.suggestedId && existingIds.has(candidate.suggestedId) && workingById.has(candidate.suggestedId)
      ? candidate.suggestedId
      : undefined;
    const matchedId =
      suggestedMatch ??
      keyToExistingId.get(candidate.key) ??
      (slug && existingIds.has(slug) ? slug : undefined);
    if (matchedId && workingById.has(matchedId)) {
      const bucket = grouped.get(matchedId) ?? [];
      bucket.push(candidate);
      grouped.set(matchedId, bucket);
    } else {
      const id = allocateId(candidate.suggestedId ?? slug, usedIds);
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
    const typedCandidate = candidatesForItem.find((candidate) => candidate.institutionType);
    const metadata = {
      ...structuredClone(original.metadata),
      ...(typedCandidate?.institutionType
        ? { institutionType: typedCandidate.institutionType }
        : {}),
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
      description: candidate.description ?? '',
      aliases: candidate.aliases.slice(0, options.compact ? 5 : MAX_ALIASES),
      parentId: null,
      active: true,
      externalIds: {},
      validFrom: null,
      validTo: null,
      metadata: {
        ...(candidate.institutionType
          ? { institutionType: candidate.institutionType }
          : {}),
        extraction: extractionMetadataFor([candidate], options),
      },
    });
    stats.added += 1;
    stats.addedIds.push(id);
  }

  return { items, stats };
}
