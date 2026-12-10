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
  addMoralEntity,
  addPlace,
  isKnownPlaceName,
  isZoneName,
} from './geo.js';
import { addFactoidPeople } from './persons.js';
import { addFactoidSources, addFactoidTitles } from './sources.js';
import { resolveUniversity } from './universities.js';
import {
  resolveRankFromText,
  resolveRoleFromText,
} from './taxonomies.js';

const INSTITUTION_KEYWORD = /(couvent|abbaye|coll[eè]ge|école|ecole|université|universite|monastère|monastere|studium|prieuré|prieure|cloître|cloitre|séminaire|seminaire|facult[eé]|nation)/i;
const EXPLICIT_INSTITUTION = /(couvent|abbaye|monast[eè]re|prieur[eé]|coll[eè]ge|[eé]cole|s[eé]minaire|clo[iî]tre)/i;
const SUB_INSTITUTION = /(facult[eé]|nation)/i;
const UNIVERSITY_INSTITUTION = /(universit[eé]|studium generale)/i;
const PARENTHETICAL_PLACE_START = /^[A-ZÀ-ÖØ-Þ]/;
const CITY_STOP_WORDS = /\s+(?:vers|avant|apr[eè]s|à partir|a partir|au|aux|en|et|ou|jusqu['’]?[aà]|entre)\b/i;

const FIELDS = {
  preUniversity: {
    label: 'Formation préscolaire/universitaire',
    slug: 'formation_prescolaire_universitaire',
    institutionLink: 'hasRoleIn',
    institutionFromValue: true,
    defaultRole: 'écolier',
  },
  university: {
    label: 'Études universitaires',
    slug: 'etudes_universitaires',
    defaultRank: 'étudiant',
    universityResolution: true,
  },
  grades: {
    label: 'Grade',
    slug: 'grade',
    rankFromText: true,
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

function institutionKind(name) {
  if (UNIVERSITY_INSTITUTION.test(name)) {
    return 'university';
  }
  if (SUB_INSTITUTION.test(name)) {
    return 'sub';
  }
  if (EXPLICIT_INSTITUTION.test(name)) {
    return 'explicit';
  }
  return 'explicit';
}

/**
 * D21 : extrait les villes candidates d'une valeur `curriculum.university`
 * (« Paris vers 1180-1225 », « Oxford à partir de 1214 », « Paris au couvent
 * … »). Le résultat est ensuite résolu dans T11.
 */
function extractCityCandidates(raw) {
  const text = displayText(raw);
  if (!text) {
    return [];
  }
  const withoutDate = text
    .replace(/\s+\d{3,4}(?:\s*[-–]\s*\d{3,4})?.*$/, '')
    .trim();

  return withoutDate
    .split(/[;,]/)
    .map(part => part.replace(/\s*\([^)]*\).*$/, '').trim())
    .map(part => part.split(CITY_STOP_WORDS)[0].trim())
    .filter(Boolean);
}

function universityCityNames(raw, meta, metaSplit) {
  const candidates = uniqueNames([
    ...extractCityCandidates(raw),
    ...asArray(meta.places),
    ...metaSplit.places.filter(name => isKnownPlaceName(name) || isZoneName(name)),
  ]);

  return uniqueNames(candidates.map(name => {
    const university = resolveUniversity(name);
    return university ? university.city : name;
  }));
}

/**
 * D21/R35/R81 : résout l'université ou l'institution d'accueil d'une EI
 * `curriculum.university`.
 *
 * Précédence :
 * 1. institution explicite (couvent, collège, studium, etc.) ;
 * 2. sous-institution (faculté, nation) + université éventuelle ;
 * 3. université déduite de T11 ;
 * 4. Place de repli avec `unknown_university`.
 */
function addUniversityResolution(builder, {
  factoidId,
  raw,
  meta,
  certainty,
  reference,
}) {
  const metaSplit = partitionInstitutions(meta.institutions);
  const valueInstitution = extractInstitutionFromValue(raw);
  const institutionNames = uniqueNames(
    valueInstitution ? [valueInstitution] : metaSplit.institutions
  );
  const cityNames = universityCityNames(raw, meta, metaSplit);
  const placeNodes = cityNames.map(name => addPlace(builder, name)).filter(Boolean);

  const explicit = [];
  const sub = [];
  institutionNames.forEach(name => {
    if (institutionKind(name) === 'sub') {
      sub.push(name);
    } else {
      explicit.push(name);
    }
  });

  const institutionNodes = [];
  const createInstitution = name => {
    const node = addMoralEntity(builder, name);
    if (!node) {
      return null;
    }
    institutionNodes.push(node);
    builder.addEdge({
      type: 'hasRoleIn',
      source: factoidId,
      target: node.id,
      label: 'rôle dans',
      properties: { certainty },
    });
    return node;
  };

  explicit.forEach(createInstitution);
  sub.forEach(createInstitution);

  if (!explicit.length) {
    cityNames.forEach(city => {
      const university = resolveUniversity(city);
      if (university) {
        createInstitution(university.label);
        return;
      }

      const place = placeNodes.find(node => normKey(node.label) === normKey(city));
      if (place) {
        builder.addEdge({
          type: 'TookPlaceAt',
          source: factoidId,
          target: place.id,
          label: 'lieu',
          properties: { certainty },
        });
        builder.addWarning(
          'unknown_university',
          `« ${city} » n'est pas une université connue de T11 : classé en Place.`,
          {
            reference,
            section: 'curriculum',
            field: 'university',
            value: city,
          }
        );
      }
    });
  }

  institutionNodes.forEach(node => {
    placeNodes.forEach(place => {
      addLocatedIn(builder, node.id, place.id, certainty);
    });
  });
}

function resolveCurriculumRole(builder, descriptor, raw, context) {
  if (descriptor.rankFromText) {
    const rank = resolveRankFromText(raw);
    if (!rank) {
      builder.addWarning(
        'unknown_grade',
        `Le grade « ${raw} » n'appartient pas à la taxonomie T4.`,
        context
      );
    }
    return rank;
  }

  if (descriptor.defaultRank) {
    const rank = resolveRankFromText(descriptor.defaultRank);
    if (!rank) {
      builder.addWarning(
        'taxonomy_reject',
        `Le grade « ${descriptor.defaultRank} » est absent de T4.`,
        context
      );
    }
    return rank;
  }

  if (descriptor.noRole) {
    return null;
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
  return role;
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
  const roleNode = resolveCurriculumRole(builder, descriptor, raw, warningContext);

  addFactoid(builder, {
    id,
    description: displayText(raw) || raw,
    originalText: raw,
    certainty,
    notes: joinNotes(entry?.comment),
    problem: extractProblem(entry?.comment),
    factoidTypeSlug: descriptor.slug,
    factoidTypeLabel: descriptor.label,
    ppId,
    role: field,
    roleNode,
    timeSpecs: buildEntryDateSpecs(entry, {
      builder,
      reference,
      section: 'curriculum',
      field,
    }),
  });

  if (descriptor.universityResolution) {
    addUniversityResolution(builder, {
      factoidId: id,
      raw,
      meta,
      certainty,
      reference,
    });
  } else {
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
 * Section `curriculum` : formation préuniversitaire, études universitaires,
 * grades, collèges et fondations de collège.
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
