import crypto from 'node:crypto';

const FJPG_TAGS = /[$£%*&]/g;
const TRAILING_PUNCTUATION = /[\s.;,:]+$/;

export function cleanText(
  value: unknown,
  options: { stripLeadingComment?: boolean; stripLeadingQuestion?: boolean; stripTrailingPunctuation?: boolean } = {}
): string {
  if (value === null || value === undefined) return '';
  let text = String(value)
    .replace(/\r\n?/g, ' ')
    .replace(/\t/g, ' ')
    .replace(FJPG_TAGS, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/=+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (options.stripLeadingComment && text.startsWith('/')) text = text.slice(1).trim();
  if (options.stripLeadingQuestion) text = text.replace(/^\?+\s*/, '');
  if (options.stripTrailingPunctuation !== false) text = text.replace(TRAILING_PUNCTUATION, '').trim();
  return text;
}

export function normKey(value: unknown): string {
  return cleanText(value, { stripTrailingPunctuation: false })
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slug(value: unknown): string {
  return normKey(value).replace(/\s+/g, '-') || 'element';
}

export function sha1Short(value: unknown, length = 12): string {
  return crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, length);
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((key) => obj[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function asArray(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function firstEntry(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? value[0] : null;
  return value ?? null;
}

export function entryValue(value: unknown): unknown {
  const entry = firstEntry(value);
  if (entry && typeof entry === 'object' && !Array.isArray(entry) && 'value' in entry) {
    return (entry as Record<string, unknown>).value;
  }
  return entry;
}

export function entryMeta(entry: unknown): Record<string, unknown> {
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const meta = (entry as Record<string, unknown>).meta;
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      return meta as Record<string, unknown>;
    }
  }
  return {};
}

export function isPlaceholder(value: unknown): boolean {
  const text = cleanText(value, { stripTrailingPunctuation: false });
  if (!text) return true;
  return /^\?+$/.test(text) || /^\?*\s*MS\.?$/i.test(text);
}

export function certaintyFrom(value: unknown): 'certain' | 'probable' | 'uncertain' {
  const text = String(value ?? '').toLowerCase();
  if (!text) return 'certain';
  if (text.includes('?')) return 'uncertain';
  if (/attribution douteuse|douteu|incertain|probable/.test(text)) return 'probable';
  return 'certain';
}

export function toInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

export function extractYears(value: unknown): number[] {
  const matches = String(value ?? '').match(/\b\d{3,4}\b/g) || [];
  return matches.map(Number).filter(Number.isFinite);
}

export function displayText(value: unknown): string {
  return cleanText(value, { stripLeadingQuestion: true, stripTrailingPunctuation: true })
    .replace(/\?+\s*$/, '')
    .trim();
}

export function joinNotes(comments: unknown): string | null {
  const notes = asArray(comments)
    .map((comment) => cleanText(comment, { stripLeadingComment: true }))
    .filter(Boolean);
  return notes.length ? notes.join(' ') : null;
}

export interface ParsedMetaDate {
  kind: 'instant' | 'interval';
  date?: number;
  begin?: number | null;
  finish?: number | null;
  rawType?: string;
  beginRawType?: string | null;
  finishRawType?: string | null;
}

export function parseDateMeta(entry: unknown): ParsedMetaDate[] {
  const meta = entryMeta(entry);
  const dates = asArray(meta.dates);
  const result: ParsedMetaDate[] = [];
  for (const date of dates) {
    if (!date || typeof date !== 'object') continue;
    const d = date as Record<string, unknown>;
    if (d.type === 'INTERVAL' || d.startDate || d.endDate) {
      const start = d.startDate && typeof d.startDate === 'object' ? (d.startDate as Record<string, unknown>) : null;
      const end = d.endDate && typeof d.endDate === 'object' ? (d.endDate as Record<string, unknown>) : null;
      const begin = toInt(start?.date ?? start?.value ?? d.begin ?? d.start);
      const finish = toInt(end?.date ?? end?.value ?? d.finish ?? d.end);
      if (begin !== null || finish !== null) {
        result.push({
          kind: 'interval',
          begin,
          finish,
          beginRawType: typeof start?.type === 'string' ? start.type : null,
          finishRawType: typeof end?.type === 'string' ? end.type : null,
          rawType: 'INTERVAL',
        });
      }
      continue;
    }
    const value = toInt(d.date ?? d.value ?? d);
    if (value !== null) {
      result.push({ kind: 'instant', date: value, rawType: typeof d.type === 'string' ? d.type : 'SIMPLE' });
    }
  }
  return result;
}

export function inferRawDateType(value: unknown): string {
  const text = String(value ?? '');
  if (/\bvers\b|\benviron\b|\bcirca\b|\bc\.\s*\d/i.test(text)) return 'NEAR';
  if (/\bavant\b|\bante\b/i.test(text)) return 'BEFORE';
  if (/\baprès\b|\bapres\b|\bpost\b/i.test(text)) return 'AFTER';
  return 'SIMPLE';
}

export interface EntryTimeSpec {
  kind: 'instant' | 'interval';
  date?: number;
  begin?: number | null;
  finish?: number | null;
  datingType: string;
  beginDatingType?: string | null;
  finishDatingType?: string | null;
  precision: 'year';
  granularity: 'year';
}

export function parseEntryTimeSpecs(entry: unknown): EntryTimeSpec[] {
  const metaDates = parseDateMeta(entry);
  const specs: EntryTimeSpec[] = [];
  for (const date of metaDates) {
    if (date.kind === 'interval') {
      specs.push({
        kind: 'interval',
        begin: date.begin ?? null,
        finish: date.finish ?? null,
        datingType: 'INTERVAL',
        beginDatingType: date.beginRawType ?? 'SIMPLE',
        finishDatingType: date.finishRawType ?? 'SIMPLE',
        precision: 'year',
        granularity: 'year',
      });
    } else if (date.date !== undefined) {
      specs.push({
        kind: 'instant',
        date: date.date,
        datingType: date.rawType ?? 'SIMPLE',
        precision: 'year',
        granularity: 'year',
      });
    }
  }
  if (specs.length > 0) return specs;
  const raw = entryValue(entry);
  const years = extractYears(raw);
  if (years.length >= 2) {
    const datingType = inferRawDateType(raw);
    return [
      {
        kind: 'interval',
        begin: years[0],
        finish: years[years.length - 1],
        datingType: 'INTERVAL',
        beginDatingType: datingType,
        finishDatingType: datingType,
        precision: 'year',
        granularity: 'year',
      },
    ];
  }
  if (years.length === 1) {
    return [
      {
        kind: 'instant',
        date: years[0],
        datingType: inferRawDateType(raw),
        precision: 'year',
        granularity: 'year',
      },
    ];
  }
  return [];
}

export interface ParsedDatesOfLife {
  raw: string;
  certainty: 'certain' | 'probable' | 'uncertain';
  birth: number | null;
  death: number | null;
  birthRawType: string | null;
  deathRawType: string | null;
  ambiguous: boolean;
}

function looksLikeDeath(raw: unknown, comments: unknown): boolean {
  return (
    /^\s*[-–—]/.test(String(raw ?? '')) ||
    /(meurt|mort|décès|deces|obit|death|funérailles|funerailles)/i.test(
      `${raw || ''} ${cleanText(comments)}`
    )
  );
}

export function parseDatesOfLife(entry: unknown): ParsedDatesOfLife {
  const raw = String(entryValue(entry) ?? '');
  const comments = asArray((entry as Record<string, unknown> | null)?.comment).join(' ');
  const metaDates = parseDateMeta(entry);
  const years = extractYears(raw);
  let birth: number | null = null;
  let death: number | null = null;
  let birthRawType: string | null = null;
  let deathRawType: string | null = null;
  let ambiguous = false;

  const interval = metaDates.find((date) => date.kind === 'interval');
  if (interval) {
    birth = interval.begin ?? null;
    death = interval.finish ?? null;
    birthRawType = interval.beginRawType ?? null;
    deathRawType = interval.finishRawType ?? null;
  } else {
    const instants = metaDates.filter((date) => date.kind === 'instant' && date.date !== undefined);
    if (instants.length >= 2) {
      birth = instants[0].date ?? null;
      death = instants[instants.length - 1].date ?? null;
      birthRawType = instants[0].rawType ?? null;
      deathRawType = instants[instants.length - 1].rawType ?? null;
    } else if (instants.length === 1) {
      if (years.length >= 2) {
        birth = years[0];
        death = years[years.length - 1];
        birthRawType = inferRawDateType(raw);
        deathRawType = birthRawType;
      } else if (looksLikeDeath(raw, comments)) {
        death = instants[0].date ?? null;
        deathRawType = instants[0].rawType ?? null;
      } else {
        birth = instants[0].date ?? null;
        birthRawType = instants[0].rawType ?? null;
        ambiguous = true;
      }
    } else if (years.length >= 2) {
      birth = years[0];
      death = years[years.length - 1];
      birthRawType = inferRawDateType(raw);
      deathRawType = birthRawType;
    } else if (years.length === 1) {
      if (looksLikeDeath(raw, comments)) {
        death = years[0];
        deathRawType = inferRawDateType(raw);
      } else {
        birth = years[0];
        birthRawType = inferRawDateType(raw);
        ambiguous = true;
      }
    }
  }
  if (birth !== null && death !== null && birth > death) {
    [birth, death] = [death, birth];
    [birthRawType, deathRawType] = [deathRawType, birthRawType];
  }
  return {
    raw,
    certainty: certaintyFrom(raw),
    birth,
    death,
    birthRawType,
    deathRawType,
    ambiguous,
  };
}

export function parseActivityMediane(identity: unknown, extras: unknown): number | null {
  const id = identity && typeof identity === 'object' ? (identity as Record<string, unknown>) : null;
  const ex = extras && typeof extras === 'object' ? (extras as Record<string, unknown>) : null;
  for (const candidate of [id?.activityMediane, ex?.activityMediane]) {
    const entry = firstEntry(candidate);
    if (!entry) continue;
    const dates = parseDateMeta(entry);
    const instant = dates.find((date) => date.kind === 'instant');
    if (instant?.date !== undefined) return instant.date;
    const interval = dates.find((date) => date.kind === 'interval');
    if (interval && interval.begin != null && interval.finish != null) {
      return Math.trunc((interval.begin + interval.finish) / 2);
    }
    const years = extractYears(entryValue(entry));
    if (years.length) return years[0];
    const direct = toInt(entryValue(entry));
    if (direct !== null) return direct;
  }
  return null;
}

export function genderCode(value: unknown): string | null {
  const text = cleanText(value).toLowerCase();
  if (text === 'male' || text === 'masculin' || text === 'm' || text === 'homme') return 'M';
  if (text === 'female' || text === 'féminin' || text === 'feminin' || text === 'f' || text === 'femme') return 'F';
  return text || null;
}

export interface PersonMention {
  id: string;
  name: string;
  shortdesc: string | null;
  certainty: 'certain' | 'probable' | 'uncertain';
}

export function parsePersonMentions(value: unknown, ignoreKeys: Set<string>): PersonMention[] {
  const text = String(value ?? '');
  const results: PersonMention[] = [];
  const seen = new Set<string>();
  const regex = /\$([^$]+)\$/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const decoded = cleanText(match[1]);
    if (!decoded) continue;
    const comma = decoded.indexOf(',');
    const name = (comma >= 0 ? decoded.slice(0, comma) : decoded).trim();
    const shortdesc = comma >= 0 ? decoded.slice(comma + 1).trim() : null;
    const key = normKey(name);
    if (key.length > 1 && !ignoreKeys.has(key) && !seen.has(key)) {
      seen.add(key);
      results.push({ id: `person:${slug(name)}`, name, shortdesc: shortdesc || null, certainty: certaintyFrom(match[1]) });
    }
  }
  return results;
}

export function parseMetaNames(meta: Record<string, unknown>, ignoreKeys: Set<string>): PersonMention[] {
  if (!Array.isArray(meta.names)) return [];
  const results: PersonMention[] = [];
  const seen = new Set<string>();
  for (const name of meta.names) {
    const decoded = cleanText(name);
    const key = normKey(decoded);
    if (key.length > 1 && !ignoreKeys.has(key) && !seen.has(key)) {
      seen.add(key);
      results.push({ id: `person:${slug(decoded)}`, name: decoded, shortdesc: null, certainty: certaintyFrom(decoded) });
    }
  }
  return results;
}
