import crypto from 'node:crypto';

const FJPG_TAGS = /[$£%*&]/g;
const TRAILING_PUNCTUATION = /[\s.;,:]+$/;

/**
 * Nettoyage des valeurs FJPG : balises syntaxiques, tabulations, espaces.
 * La valeur brute reste disponible séparément dans `original_text`.
 */
export function cleanText(value, options = {}) {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value)
    .replace(/\r\n?/g, ' ')
    .replace(/\t/g, ' ')
    .replace(FJPG_TAGS, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/=+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (options.stripLeadingComment && text.startsWith('/')) {
    text = text.slice(1).trim();
  }
  if (options.stripLeadingQuestion) {
    text = text.replace(/^\?+\s*/, '');
  }
  if (options.stripTrailingPunctuation !== false) {
    text = text.replace(TRAILING_PUNCTUATION, '').trim();
  }

  return text;
}

/** Clé canonique de fusion / comparaison. */
export function normKey(value) {
  return cleanText(value, { stripTrailingPunctuation: false })
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slug(value) {
  return normKey(value).replace(/ /g, '_') || 'node';
}

/** Clé de fusion d'une référence bibliographique. */
export function sourceNormKey(value) {
  const withoutUrls = String(value ?? '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ');
  const withoutYears = withoutUrls.replace(
    /\([^)]*(?:\b1[0-9]{3}\b|\b20[0-9]{2}\b)[^)]*\)/g,
    ' '
  );
  return normKey(withoutYears);
}

/**
 * Extrait volume et pages du motif « SIGLE: volume, pages ».
 * Le libellé complet reste la propriété `name` du Document source.
 */
export function parseReference(value) {
  const text = cleanText(value);
  const match = text.match(/^(.+?)\s*:\s*([^,]+?)(?:\s*\([^)]*\))?\s*,\s*(.+)$/);
  if (!match) {
    return { text, volume: null, pages: null };
  }
  return {
    text,
    volume: cleanText(match[2]) || null,
    pages: cleanText(match[3]) || null,
  };
}

export function sha1Short(value, length = 12) {
  return crypto
    .createHash('sha1')
    .update(String(value))
    .digest('hex')
    .slice(0, length);
}

export function asArray(value) {
  if (value === null || value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export function firstEntry(value) {
  if (Array.isArray(value)) {
    return value.length ? value[0] : null;
  }
  return value ?? null;
}

export function entryValue(value) {
  const entry = firstEntry(value);
  if (entry && typeof entry === 'object' && !Array.isArray(entry) && 'value' in entry) {
    return entry.value;
  }
  return entry;
}

export function entryMeta(value) {
  const entry = firstEntry(value);
  return entry && typeof entry === 'object' && entry.meta && typeof entry.meta === 'object'
    ? entry.meta
    : {};
}

export function entryComments(value) {
  const entry = firstEntry(value);
  if (!entry || typeof entry !== 'object') {
    return [];
  }
  return asArray(entry.comment)
    .map(comment => String(comment))
    .filter(Boolean);
}

export function isPlaceholder(value) {
  const text = cleanText(value, { stripTrailingPunctuation: false });
  if (!text) {
    return true;
  }
  return /^\?+$/.test(text) || /^\?*\s*MS\.?$/i.test(text);
}

export function certaintyFrom(value) {
  const text = String(value ?? '').toLowerCase();
  if (!text) {
    return 'certain';
  }
  if (text.includes('?')) {
    return 'uncertain';
  }
  if (/attribution douteuse|douteu|incertain|probable/.test(text)) {
    return 'probable';
  }
  return 'certain';
}

export function toInt(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

/** Extrait les années (3 ou 4 chiffres) d'un texte. */
export function extractYears(value) {
  const matches = String(value ?? '').match(/\b\d{3,4}\b/g) || [];
  return matches.map(Number).filter(year => Number.isFinite(year));
}

/**
 * Lit `meta.dates` et retourne une liste de dates structurées :
 *   { kind: 'instant', date: 1248 }
 *   { kind: 'interval', begin: 1180, finish: 1225 }
 */
export function parseDateMeta(entry) {
  const meta = entry && typeof entry === 'object' ? entry.meta || {} : {};
  const dates = asArray(meta.dates);
  const result = [];

  dates.forEach(date => {
    if (!date || typeof date !== 'object') {
      return;
    }

    if (date.type === 'INTERVAL' || date.startDate || date.endDate) {
      const start = date.startDate && typeof date.startDate === 'object'
        ? date.startDate
        : null;
      const end = date.endDate && typeof date.endDate === 'object'
        ? date.endDate
        : null;
      const begin = toInt(
        start?.date
        ?? start?.value
        ?? date.begin
        ?? date.start
      );
      const finish = toInt(
        end?.date
        ?? end?.value
        ?? date.finish
        ?? date.end
      );
      result.push({
        kind: 'interval',
        begin,
        finish,
        beginRawType: start?.type || null,
        finishRawType: end?.type || null,
        openStart: begin === null,
        openEnd: finish === null,
        rawType: 'INTERVAL',
      });
      return;
    }

    const dateValue = toInt(date.date ?? date.value ?? date);
    if (dateValue !== null) {
      result.push({
        kind: 'instant',
        date: dateValue,
        rawType: date.type || 'SIMPLE',
      });
    }
  });

  return result;
}

function looksLikeDeath(raw, comments) {
  return /^\s*[-–—]/.test(String(raw)) ||
    /(meurt|mort|décès|deces|obit|death|funérailles|funerailles)/i.test(
      `${raw || ''} ${comments || ''}`
    );
}

/** Type source approximatif déduit d'un texte libre. */
export function inferRawDateType(value) {
  const text = String(value ?? '');
  if (/\bvers\b|\benviron\b|\bcirca\b|\bc\.\s*\d/i.test(text)) {
    return 'NEAR';
  }
  if (/\bavant\b|\bante\b/i.test(text)) {
    return 'BEFORE';
  }
  if (/\baprès\b|\bapres\b|\bpost\b/i.test(text)) {
    return 'AFTER';
  }
  return 'SIMPLE';
}

/**
 * Détermine les deux extrémités de `identity.datesOfLife`.
 * Retourne { raw, certainty, birth, death, ambiguous, comments,
 *           birthRawType, deathRawType, source }.
 */
export function parseDatesOfLife(entry) {
  const raw = String(entryValue(entry) ?? '');
  const comments = entryComments(entry).join(' ');
  const certainty = certaintyFrom(raw);
  const metaDates = parseDateMeta(entry);
  const years = extractYears(raw);

  let birth = null;
  let death = null;
  let birthRawType = null;
  let deathRawType = null;
  let ambiguous = false;
  let source = 'none';

  const interval = metaDates.find(date => date.kind === 'interval');
  if (interval) {
    birth = interval.begin;
    death = interval.finish;
    birthRawType = interval.beginRawType;
    deathRawType = interval.finishRawType;
    source = 'meta';
  } else {
    const instants = metaDates.filter(date => date.kind === 'instant');

    if (instants.length >= 2) {
      birth = instants[0].date;
      death = instants[instants.length - 1].date;
      birthRawType = instants[0].rawType;
      deathRawType = instants[instants.length - 1].rawType;
      source = 'meta';
    } else if (instants.length === 1) {
      if (years.length >= 2) {
        birth = years[0];
        death = years[years.length - 1];
        birthRawType = inferRawDateType(raw);
        deathRawType = inferRawDateType(raw);
        source = 'value';
      } else if (looksLikeDeath(raw, comments)) {
        death = instants[0].date;
        deathRawType = instants[0].rawType;
        source = 'meta';
      } else {
        birth = instants[0].date;
        birthRawType = instants[0].rawType;
        ambiguous = true;
        source = 'meta';
      }
    } else if (years.length >= 2) {
      birth = years[0];
      death = years[years.length - 1];
      birthRawType = inferRawDateType(raw);
      deathRawType = inferRawDateType(raw);
      source = 'value';
    } else if (years.length === 1) {
      if (looksLikeDeath(raw, comments)) {
        death = years[0];
        deathRawType = inferRawDateType(raw);
      } else {
        birth = years[0];
        birthRawType = inferRawDateType(raw);
        ambiguous = true;
      }
      source = 'value';
    }
  }

  if (birth !== null && death !== null && birth > death) {
    [birth, death] = [death, birth];
    [birthRawType, deathRawType] = [deathRawType, birthRawType];
  }

  return {
    raw,
    certainty,
    birth,
    death,
    ambiguous,
    comments,
    birthRawType,
    deathRawType,
    source,
  };
}

/** Période d'activité affichable, ex. « 1190-1240 ». */
export function parseActivityPeriod(entry) {
  const raw = String(entryValue(entry) ?? '');
  const text = cleanText(raw, {
    stripLeadingQuestion: true,
    stripTrailingPunctuation: true,
  })
    .replace(/\s*[-–—]\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

/** Année médiane d'activité, depuis identity ou extras. */
export function parseActivityMediane(identity, extras) {
  const candidates = [
    identity?.activityMediane,
    extras?.activityMediane,
  ];

  for (const candidate of candidates) {
    const entry = firstEntry(candidate);
    if (!entry) {
      continue;
    }
    const dates = parseDateMeta(entry);
    const instant = dates.find(date => date.kind === 'instant');
    if (instant) {
      return instant.date;
    }
    const interval = dates.find(date => date.kind === 'interval');
    if (interval && interval.begin !== null && interval.finish !== null) {
      return Math.trunc((interval.begin + interval.finish) / 2);
    }
    const years = extractYears(entryValue(entry));
    if (years.length) {
      return years[0];
    }
    const direct = toInt(entryValue(entry));
    if (direct !== null) {
      return direct;
    }
  }

  return null;
}

export function genderCode(value) {
  const text = cleanText(value).toLowerCase();
  if (text === 'male' || text === 'masculin' || text === 'm' || text === 'homme') {
    return 'M';
  }
  if (text === 'female' || text === 'féminin' || text === 'feminin' || text === 'f' || text === 'femme') {
    return 'F';
  }
  return text || null;
}

export function joinNotes(comments) {
  const notes = asArray(comments)
    .map(comment => cleanText(comment, { stripLeadingComment: true }))
    .filter(Boolean);
  return notes.length ? notes.join(' ') : null;
}

/** Valeur lisible pour les descriptions (sans ? de tête ni de fin). */
export function displayText(value) {
  return cleanText(value, {
    stripLeadingQuestion: true,
    stripTrailingPunctuation: true,
  })
    .replace(/\?+\s*$/, '')
    .trim();
}

/**
 * Extrait les personnes citées entre `$...$`.
 * `$Nom, qualité$` → nom + shortdesc.
 */
export function parsePersonMentions(value, ignoreKeys) {
  const text = String(value ?? '');
  const ignore = ignoreKeys instanceof Set ? ignoreKeys : new Set(ignoreKeys || []);
  const results = [];
  const seen = new Set();
  const regex = /\$([^$]+)\$/g;
  let match = regex.exec(text);

  while (match) {
    const raw = match[1];
    const decoded = cleanText(raw);
    if (decoded) {
      const comma = decoded.indexOf(',');
      const name = (comma >= 0 ? decoded.slice(0, comma) : decoded).trim();
      const shortdesc = comma >= 0 ? decoded.slice(comma + 1).trim() : null;
      const key = normKey(name);
      if (key && key.length > 1 && !ignore.has(key) && !seen.has(key)) {
        seen.add(key);
        results.push({
          id: `person:${key}`,
          name,
          shortdesc: shortdesc || null,
          certainty: certaintyFrom(raw),
        });
      }
    }
    match = regex.exec(text);
  }

  return results;
}

export function parseMetaNames(meta, ignoreKeys) {
  if (!meta || !Array.isArray(meta.names)) {
    return [];
  }
  const ignore = ignoreKeys instanceof Set ? ignoreKeys : new Set(ignoreKeys || []);
  return meta.names
    .map(name => {
      const decoded = cleanText(name);
      const key = normKey(decoded);
      if (!key || key.length < 2 || ignore.has(key)) {
        return null;
      }
      return {
        id: `person:${key}`,
        name: decoded,
        shortdesc: null,
        certainty: certaintyFrom(name),
      };
    })
    .filter(Boolean);
}

const PROBLEM_MARKERS = /attribution douteuse|douteu|incertain|probable|discut|peut-être|peut etre|sans doute|hypothèse|hypothese|\?/i;

/**
 * D14 : conserve l'extrait textuel du commentaire qui pose un problème savant.
 * Retourne la première phrase contenant un marqueur, ou null.
 */
export function extractProblem(comments) {
  const text = joinNotes(comments);
  if (!text) {
    return null;
  }
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map(sentence => sentence.trim())
    .filter(Boolean);
  const problem = sentences.find(sentence => PROBLEM_MARKERS.test(sentence));
  return problem || null;
}

export function yearRange(begin, finish) {
  if (begin !== null && finish !== null) {
    return begin === finish ? String(begin) : `${begin}–${finish}`;
  }
  if (begin !== null) {
    return String(begin);
  }
  if (finish !== null) {
    return String(finish);
  }
  return '';
}
