import {
  asArray,
  certaintyFrom,
  cleanText,
  displayText,
  entryValue,
  extractProblem,
  isPlaceholder,
  joinNotes,
  normKey,
} from './normalize.js';
import { factoidId } from './ids.js';
import { addFactoid } from './factoid.js';
import { buildEntryDateSpecs } from './dates.js';
import {
  addEntryInstitutions,
  addEntryPlaces,
  addLocatedIn,
} from './geo.js';
import { addFactoidPeople } from './persons.js';
import { addFactoidSources, addFactoidTitles } from './sources.js';
import { resolveGradeFromText, resolveRoleFromText } from './taxonomies.js';

const INSTITUTION_KEYWORD = /(couvent|abbaye|coll[eè]ge|école|ecole|université|universite|monastère|monastere|studium|prieuré|prieure|cloître|cloitre|séminaire|seminaire|facult[eé]|nation)/i;
const PARENTHETICAL_PLACE_START = /^[A-ZÀ-ÖØ-Þ]/;

// `curriculum.university` est ignoré (doublon avec `curriculum.grades`).
const IGNORED_FIELDS = new Set(['university']);

const FIELDS = {
  preUniversity: {
    label: 'Formation préscolaire/universitaire',
    slug: 'formation_prescolaire_universitaire',
    institutionLink: 'hasRoleIn',
    institutionFromValue: true,
    defaultRole: 'écolier',
  },
  grades: {
    label: 'Grade',
    slug: 'grade',
    noFactoidType: true,
    genericRole: 'enseignant',
    parentheticalPlaces: true,
  },
  universityCollege: {
    label: 'Collège',
    slug: 'college',
    institutionLink: 'belongedTo',
    institutionFromValue: true,
    noRole: true,
  },
  collegeFundations: {
    label: 'Fondation de collège',
    slug: 'fondation_college',
    institutionLink: 'hasRoleIn',
    institutionFromValue: true,
    defaultRole: 'fondateur',
    metaInstitutionsAsInstitutions: true,
  },
};

function cleanCurriculumName(name) {
  let text = cleanText(name);
  while (true) {
    const opens = (text.match(/\(/g) || []).length;
    const closes = (text.match(/\)/g) || []).length;
    if (closes <= opens || !/\)\s*$/.test(text)) {
      return text;
    }
    text = text.replace(/\)\s*$/, '').trim();
  }
}

function uniqueNames(names) {
  const seen = new Set();
  return asArray(names)
    .map(cleanCurriculumName)
    .filter(Boolean)
    .filter(name => {
      const key = normKey(name);
      if (!key || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

/**
 * Extrait le nom d'institution présent dans la valeur d'une EI de cursus.
 * Ex. « Couvent (dominicain) de Paris (Jacobins) %1242-1248% » → le couvent.
 */
function extractInstitutionFromValue(raw) {
  const text = displayText(raw)
    .replace(/\s+\d{3,4}(?:\s*[-–]\s*\d{3,4})?.*$/, '')
    .replace(/\s*[;:].*$/, '')
    .trim();
  if (!text) {
    return null;
  }
  const match = INSTITUTION_KEYWORD.exec(text);
  if (!match) {
    return null;
  }
  return cleanText(text.slice(match.index));
}

/**
 * R36 : le lieu d'obtention d'un grade est parfois entre parenthèses
 * (« Maître ès arts (Paris) ») sans être repris dans `meta.places`.
 */
function extractParentheticalPlaces(raw) {
  const text = String(raw ?? '');
  const places = [];
  const regex = /\(([^)]+)\)/g;
  let match = regex.exec(text);

  while (match) {
    const candidate = cleanText(match[1])
      .replace(/\?+\s*$/g, '')
      .trim();
    if (
      candidate
      && !/\d{3,4}/.test(candidate)
      && PARENTHETICAL_PLACE_START.test(candidate)
      && !INSTITUTION_KEYWORD.test(candidate)
    ) {
      places.push(candidate);
    }
    match = regex.exec(text);
  }

  return places;
}

function partitionInstitutions(names) {
  const institutions = [];
  const places = [];
  uniqueNames(names).forEach(name => {
    if (INSTITUTION_KEYWORD.test(name)) {
      institutions.push(name);
    } else {
      places.push(name);
    }
  });
  return { institutions, places };
}

/**
 * Résout les nœuds taxonomiques d'une EI de cursus.
 *
 * Pour `grades`, le fait est relié à un `Role` générique (`enseignant`) et le
 * grade lui-même est un `Role` T3 rattaché à ce rôle par `WITH_RANK`,
 * conformément à la chaîne `Factoid → Role → Role(grade)`. Pour les autres
 * champs, le rôle est résolu directement dans T3.
 */
function resolveCurriculumNodes(builder, descriptor, raw, context) {
  if (descriptor.noRole) {
    return { roleNode: null, gradeNode: null };
  }

  if (descriptor.genericRole) {
    const roleNode = resolveRoleFromText(descriptor.genericRole);
    const gradeNode = resolveGradeFromText(raw);

    if (!roleNode) {
      builder.addWarning(
        'taxonomy_reject',
        `Le rôle « ${descriptor.genericRole} » est absent de T3 : aucun nœud Role créé.`,
        context
      );
    }
    if (!gradeNode) {
      builder.addWarning(
        'unknown_grade',
        `Le grade « ${raw} » n'appartient pas à la taxonomie T3 (rôles et grades).`,
        context
      );
    }
    return { roleNode, gradeNode };
  }

  const role = descriptor.defaultRole
    ? resolveRoleFromText(descriptor.defaultRole) || resolveRoleFromText(raw)
    : resolveRoleFromText(raw);

  if (!role && descriptor.defaultRole) {
    builder.addWarning(
      'taxonomy_reject',
      `Le rôle « ${descriptor.defaultRole} » est absent de T3 : aucun nœud Role créé.`,
      context
    );
  }
  return { roleNode: role, gradeNode: null };
}

function buildCurriculumFactoid(builder, {
  reference,
  ppId,
  selfKeys,
  field,
  descriptor,
  entry,
}) {
  const raw = String(entryValue(entry) ?? '');
  if (!raw || isPlaceholder(raw)) {
    return null;
  }

  const certainty = certaintyFrom(raw);
  const id = factoidId(reference, 'curriculum', field, raw);
  const meta = entry?.meta || {};
  const warningContext = { reference, section: 'curriculum', field };
  const { roleNode, gradeNode } = resolveCurriculumNodes(
    builder,
    descriptor,
    raw,
    warningContext
  );

  addFactoid(builder, {
    id,
    description: displayText(raw) || raw,
    originalText: raw,
    certainty,
    notes: joinNotes(entry?.comment),
    problem: extractProblem(entry?.comment),
    factoidTypeSlug: descriptor.noFactoidType ? null : descriptor.slug,
    factoidTypeLabel: descriptor.noFactoidType ? null : descriptor.label,
    ppId,
    role: field,
    roleNode,
    gradeNode,
    timeSpecs: buildEntryDateSpecs(entry, {
      builder,
      reference,
      section: 'curriculum',
      field,
    }),
  });

  const metaSplit = partitionInstitutions(meta.institutions);
  const metaInstitutions = descriptor.metaInstitutionsAsInstitutions
    ? [...metaSplit.institutions, ...metaSplit.places]
    : metaSplit.institutions;
  const metaInstitutionPlaces = descriptor.metaInstitutionsAsInstitutions
    ? []
    : metaSplit.places;

  const placeNames = uniqueNames([
    ...asArray(meta.places),
    ...(descriptor.parentheticalPlaces ? extractParentheticalPlaces(raw) : []),
    ...metaInstitutionPlaces,
  ]);

  const placeResult = addEntryPlaces(builder, {
    factoidId: id,
    certainty,
    names: placeNames,
    zones: meta.zones || meta.zone,
  });

  if (descriptor.institutionLink) {
    const institutionNames = uniqueNames([
      ...metaInstitutions,
      ...(descriptor.institutionFromValue ? [extractInstitutionFromValue(raw)] : []),
    ]);
    if (institutionNames.length) {
      const institutionResult = addEntryInstitutions(builder, {
        factoidId: id,
        certainty,
        names: institutionNames,
        placeNames,
        relationType: descriptor.institutionLink,
      });
      institutionResult.institutions.forEach(institution => {
        placeResult.places.forEach(place => {
          addLocatedIn(builder, institution.id, place.id, certainty);
        });
      });
    }
  }

  addFactoidPeople(builder, {
    factoidId: id,
    entry,
    selfKeys,
    linkType: 'mention',
    certainty,
  });
  addFactoidSources(builder, id, entry?.reference, certainty);
  addFactoidTitles(builder, id, meta.titles, certainty);

  return id;
}

/**
 * Section `curriculum` : formation préuniversitaire, grades, collèges et
 * fondations de collège. `curriculum.university` est volontairement ignoré
 * (doublon avec `curriculum.grades`).
 */
export function buildCurriculumSection(fiche, builder, context) {
  const reference = context?.reference || String(fiche?.reference ?? '');
  const ppId = context?.ppId;
  const selfKeys = context?.selfKeys || new Set();
  const curriculum = fiche?.curriculum;

  if (!curriculum || typeof curriculum !== 'object') {
    builder.addWarning(
      'missing_curriculum',
      'La fiche ne contient pas de section curriculum.'
    );
    return;
  }

  Object.keys(curriculum).forEach(field => {
    if (IGNORED_FIELDS.has(field)) {
      return;
    }

    const descriptor = FIELDS[field];
    if (!descriptor) {
      builder.addWarning(
        'unknown_field',
        `Champ curriculum inconnu : ${field}.`,
        { reference, section: 'curriculum', field }
      );
      return;
    }

    asArray(curriculum[field]).forEach(entry => {
      buildCurriculumFactoid(builder, {
        reference,
        ppId,
        selfKeys,
        field,
        descriptor,
        entry,
      });
    });
  });
}
