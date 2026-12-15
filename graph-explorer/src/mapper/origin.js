import {
  asArray,
  certaintyFrom,
  displayText,
  entryValue,
  extractProblem,
  firstEntry,
  isPlaceholder,
  joinNotes,
} from './normalize.js';
import { birthFactoidId, factoidId } from './ids.js';
import { addFactoid } from './factoid.js';
import { buildEntryDateSpecs } from './dates.js';
import { addEntryPlaces, addZone } from './geo.js';
import { addFactoidPeople } from './persons.js';
import { addFactoidSources, addFactoidTitles } from './sources.js';

function extractDioceseName(entry) {
  const meta = entry?.meta || {};
  const candidates = [
    ...asArray(meta.places),
    ...asArray(meta.institutions),
    entryValue(entry),
  ];

  for (const candidate of candidates) {
    const value = displayText(candidate);
    if (!value || isPlaceholder(value)) {
      continue;
    }
    const name = value
      .replace(/^Dioc[eè]se\s+(?:d[’']|de\s+|du\s+|des\s+)?/i, '')
      .replace(/[?]+$/g, '')
      .trim();
    if (name) {
      return name;
    }
  }
  return null;
}

function addOriginEntry(builder, {
  reference,
  ppId,
  selfKeys,
  field,
  entry,
  factoidTypeSlug,
  factoidTypeLabel,
  factoidLabel,
  factoidIdOverride,
  linkType = 'mention',
}) {
  const raw = String(entryValue(entry) ?? '');
  if (!raw || isPlaceholder(raw)) {
    return null;
  }

  const certainty = certaintyFrom(raw);
  const id = factoidIdOverride || factoidId(reference, 'origin', field, raw);
  const description = displayText(raw) || raw;

  addFactoid(builder, {
    id,
    label: factoidLabel || description,
    description,
    originalText: raw,
    certainty,
    notes: joinNotes(entry?.comment),
    problem: extractProblem(entry?.comment),
    factoidTypeSlug,
    factoidTypeLabel,
    ppId,
    role: field,
    roleNode: null,
    timeSpecs: buildEntryDateSpecs(entry, {
      builder,
      reference,
      section: 'origin',
      field,
    }),
  });

  const meta = entry?.meta || {};
  const geo = addEntryPlaces(builder, {
    factoidId: id,
    certainty,
    names: meta.places,
    zones: meta.zones || meta.zone,
  });

  addFactoidPeople(builder, {
    factoidId: id,
    entry,
    selfKeys,
    linkType,
    certainty,
  });
  addFactoidSources(builder, id, entry?.reference, certainty);
  addFactoidTitles(builder, id, meta.titles, certainty);

  return { id, certainty, places: geo.places, zones: geo.zones };
}

/**
 * Section `origin` : naissance, diocèse d'origine, mobilité Paris.
 */
export function buildOriginSection(fiche, builder, context) {
  const reference = context?.reference || String(fiche?.reference ?? '');
  const ppId = context?.ppId;
  const selfKeys = context?.selfKeys || new Set();
  const origin = fiche?.origin;

  if (!origin || typeof origin !== 'object') {
    builder.addWarning('missing_origin', 'La fiche ne contient pas de section origin.');
    return;
  }

  const birthEntry = firstEntry(origin.birthPlace);
  const birth = birthEntry
    ? addOriginEntry(builder, {
      reference,
      ppId,
      selfKeys,
      field: 'birthPlace',
      entry: birthEntry,
      factoidTypeSlug: 'naissance',
      factoidTypeLabel: 'Naissance',
      factoidLabel: 'Naissance',
      factoidIdOverride: birthFactoidId(reference),
    })
    : null;

  const dioceseEntry = firstEntry(origin.diocese ?? origin.diosese);
  if (dioceseEntry) {
    const raw = String(entryValue(dioceseEntry) ?? '');
    const dioceseName = extractDioceseName(dioceseEntry);
    if (raw && dioceseName && !isPlaceholder(raw)) {
      const certainty = certaintyFrom(raw);
      const id = factoidId(reference, 'origin', 'diocese', raw);
      const zone = addZone(builder, dioceseName);

      addFactoid(builder, {
        id,
        description: displayText(raw) || raw,
        originalText: raw,
        certainty,
        notes: joinNotes(dioceseEntry.comment),
        problem: extractProblem(dioceseEntry.comment),
        factoidTypeSlug: 'diocese_origine',
        factoidTypeLabel: "Diocèse d'origine",
        ppId,
        role: 'diocese',
        roleNode: null,
        timeSpecs: buildEntryDateSpecs(dioceseEntry, {
          builder,
          reference,
          section: 'origin',
          field: 'diocese',
        }),
      });

      if (zone) {
        builder.addEdge({
          type: 'TookPlaceIn',
          source: id,
          target: zone.id,
          label: 'zone',
          properties: { certainty },
        });

        if (birth) {
          birth.places.forEach(place => {
            builder.addEdge({
              type: 'isLocated',
              source: place.id,
              target: zone.id,
              label: 'situé dans',
              properties: { certainty },
            });
          });
        }
      }

      addFactoidPeople(builder, {
        factoidId: id,
        entry: dioceseEntry,
        selfKeys,
        linkType: 'mention',
        certainty,
      });
      addFactoidSources(builder, id, dioceseEntry.reference, certainty);
      addFactoidTitles(builder, id, dioceseEntry.meta?.titles, certainty);
    }
  }

  asArray(origin.movesInOutParis).forEach(entry => {
    addOriginEntry(builder, {
      reference,
      ppId,
      selfKeys,
      field: 'movesInOutParis',
      entry,
      factoidTypeSlug: 'mobilite',
      factoidTypeLabel: 'Mobilité',
      linkType: 'mention',
    });
  });

  const knownKeys = new Set(['birthPlace', 'diocese', 'diosese', 'movesInOutParis']);
  Object.keys(origin).forEach(key => {
    if (!knownKeys.has(key)) {
      builder.addWarning(
        'unknown_field',
        `Champ origin inconnu : ${key}.`,
        { reference, section: 'origin', field: key }
      );
    }
  });
}
