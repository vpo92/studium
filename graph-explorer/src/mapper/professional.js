import {
  asArray,
  certaintyFrom,
  cleanText,
  displayText,
  entryValue,
  extractProblem,
  isPlaceholder,
  joinNotes,
  parseDateMeta,
} from './normalize.js';
import { factoidId } from './ids.js';
import { addFactoid } from './factoid.js';
import { addEntryInstitutions, addEntryPlaces } from './geo.js';
import { addFactoidPeople } from './persons.js';
import { addFactoidSources, addFactoidTitles } from './sources.js';
import { resolveRoleFromText } from './taxonomies.js';

const FIELDS = {
  professorOrPerceptor: {
    label: 'Professeur/précepteur',
    slug: 'professeur_precepteur',
    institutionLink: 'hasRoleIn',
    personLink: 'discipline',
    fallbackRole: 'professeur',
  },
  universityFunction: {
    label: 'Fonction universitaire',
    slug: 'fonction_universitaire',
    institutionLink: 'hasFunctionIn',
    personLink: 'professionnelle',
  },
  lawFunction: {
    label: 'Fonction juridique',
    slug: 'fonction_juridique',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
    fallbackRole: 'juriste',
  },
  propertiesAdministrator: {
    label: 'Administration de biens',
    slug: 'administration_biens',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
    fallbackRole: 'administrateur',
  },
  townAdministrator: {
    label: 'Administration urbaine',
    slug: 'administration_urbaine',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  culturalFunction: {
    label: 'Fonction culturelle',
    slug: 'fonction_culturelle',
    institutionLink: 'hasFunctionIn',
    personLink: 'professionnelle',
  },
  kingdomChurchFunction: {
    label: 'Fonction royale (Église)',
    slug: 'fonction_royale_eglise',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  kingdomCulturalFunction: {
    label: 'Fonction royale (culture)',
    slug: 'fonction_royale_culture',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  kingdomVariousFunction: {
    label: 'Fonction royale (divers)',
    slug: 'fonction_royale_divers',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  royalAdministration: {
    label: 'Administration royale',
    slug: 'administration_royale',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  localAdministrationFunction: {
    label: 'Administration locale',
    slug: 'administration_locale',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
  representation: {
    label: 'Mission/représentation',
    slug: 'mission_representation',
    institutionLink: 'hasRoleIn',
    personLink: 'mandataire',
    fallbackRole: 'mandataire',
  },
  business: {
    label: 'Affaires',
    slug: 'affaires',
    institutionLink: 'hasRoleIn',
    personLink: 'client',
  },
  medicine: {
    label: 'Médecine',
    slug: 'medecine',
    institutionLink: 'hasRoleIn',
    personLink: 'client',
    fallbackRole: 'médecin',
  },
  otherJob: {
    label: 'Autre métier',
    slug: 'autre_metier',
    institutionLink: 'hasRoleIn',
    personLink: 'professionnelle',
  },
};

const FIELD_ALIASES = {
  kingdowChurchFunction: 'kingdomChurchFunction',
};

function yearsFromEntry(entry) {
  return parseDateMeta(entry).flatMap(date => {
    if (date.kind === 'instant') {
      return [date.date];
    }
    return [date.begin, date.finish].filter(value => value !== null && value !== undefined);
  });
}

function buildProfessionalFactoid(builder, {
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
  const id = factoidId(reference, 'professionalCareer', field, raw);
  const roleNode = resolveRoleFromText(raw)
    || (descriptor.fallbackRole ? resolveRoleFromText(descriptor.fallbackRole) : null);
  const description = displayText(raw) || raw;

  addFactoid(builder, {
    id,
    description,
    originalText: raw,
    certainty,
    notes: joinNotes(entry?.comment),
    problem: extractProblem(entry?.comment),
    factoidTypeSlug: descriptor.slug,
    factoidTypeLabel: descriptor.label,
    ppId,
    role: field,
    roleNode,
    timeYears: yearsFromEntry(entry),
  });

  const meta = entry?.meta || {};
  addEntryPlaces(builder, {
    factoidId: id,
    certainty,
    names: meta.places,
    zones: meta.zones || meta.zone,
  });
  addEntryInstitutions(builder, {
    factoidId: id,
    certainty,
    names: meta.institutions,
    placeNames: meta.places,
    relationType: descriptor.institutionLink,
  });
  addFactoidPeople(builder, {
    factoidId: id,
    entry,
    selfKeys,
    linkType: descriptor.personLink,
    certainty,
  });
  addFactoidSources(builder, id, entry?.reference, certainty);
  addFactoidTitles(builder, id, meta.titles, certainty);

  return id;
}

/**
 * Section `professionalCareer` : tous les champs du catalogue R47.
 */
export function buildProfessionalCareerSection(fiche, builder, context) {
  const reference = context?.reference || String(fiche?.reference ?? '');
  const ppId = context?.ppId;
  const selfKeys = context?.selfKeys || new Set();
  const career = fiche?.professionalCareer;

  if (!career || typeof career !== 'object') {
    builder.addWarning(
      'missing_professional_career',
      'La fiche ne contient pas de section professionalCareer.'
    );
    return;
  }

  Object.keys(career).forEach(field => {
    const canonical = FIELD_ALIASES[field] || field;
    const descriptor = FIELDS[canonical];
    if (!descriptor) {
      builder.addWarning(
        'unknown_field',
        `Champ professionalCareer inconnu : ${field}.`,
        { reference, section: 'professionalCareer', field }
      );
      return;
    }

    asArray(career[field]).forEach(entry => {
      buildProfessionalFactoid(builder, {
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
