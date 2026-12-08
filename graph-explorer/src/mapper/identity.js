import {
  asArray,
  certaintyFrom,
  cleanText,
  entryComments,
  entryValue,
  firstEntry,
  genderCode,
  isPlaceholder,
  joinNotes,
  parseActivityMediane,
  parseActivityPeriod,
  parseDatesOfLife,
} from './normalize.js';
import { resolveStatus } from './taxonomies.js';
import {
  factoidId,
  nameId,
  physicalPersonId,
} from './ids.js';
import { addFactoid } from './factoid.js';
import { buildLifeDateSpecs } from './dates.js';

function firstClean(value) {
  const text = cleanText(entryValue(value));
  return text && !isPlaceholder(text) ? text : null;
}

/**
 * Section `identity` : noms, attributs de la personne, dates de vie et statut.
 * Le graphe reste volontairement limité à la cible de cette itération.
 */
export function buildIdentitySection(fiche, builder, referenceContext) {
  const reference = referenceContext?.reference || String(fiche?.reference ?? '');
  const ppId = referenceContext?.ppId || physicalPersonId(reference);
  const identity = fiche?.identity;

  if (!identity || typeof identity !== 'object') {
    builder.addWarning('missing_identity', 'La fiche ne contient pas de section identity.');
    return;
  }

  const mainName = firstClean(identity.name);
  const shortDescription = firstClean(identity.shortDescription);
  const gender = firstClean(identity.gender);
  const activityPeriod = parseActivityPeriod(firstEntry(identity.datesOfActivity));
  const activityMediane = parseActivityMediane(identity, fiche.extras);

  builder.addNode({
    id: ppId,
    type: 'PhysicalPerson',
    labels: ['PhysicalPerson'],
    label: mainName || undefined,
    properties: {
      reference,
      name: mainName || undefined,
      shortdesc: shortDescription || undefined,
      genre: genderCode(gender) || undefined,
      activityPeriod: activityPeriod || undefined,
      activityMediane: activityMediane ?? undefined,
      mongo_ids: fiche?._id ? [String(fiche._id)] : [],
    },
  });

  if (!mainName) {
    builder.addWarning('missing_main_name', 'identity.name est vide : le nom principal est absent.');
  }

  const nameEntries = [];
  const mainEntry = firstEntry(identity.name);
  if (mainName) {
    nameEntries.push({ entry: mainEntry, value: mainName, relation: 'Main_name' });
  }

  // R3 : chaque valeur de nameVariant génère un Name. On ne dédoublonne que
  // les variantes strictement identiques entre elles ; une variante qui se
  // normalise comme le nom principal reste un nœud distinct.
  const seenVariantValues = new Set();
  asArray(identity.nameVariant)
    .map(entry => ({ entry, value: firstClean(entry) }))
    .filter(item => item.value)
    .forEach(item => {
      if (seenVariantValues.has(item.value)) {
        return;
      }
      seenVariantValues.add(item.value);
      nameEntries.push({ ...item, relation: 'Named' });
    });

  nameEntries.forEach(item => {
    const id = nameId(reference, item.relation === 'Main_name' ? 'name' : 'nameVariant', item.value);
    const certainty = certaintyFrom(entryValue(item.entry));
    builder.addNode({
      id,
      type: 'Name',
      labels: ['Name'],
      label: item.value,
      properties: {
        completeName: item.value,
        certainty,
      },
    });
    builder.addEdge({
      type: item.relation,
      source: ppId,
      target: id,
      label: item.relation === 'Main_name' ? 'nom principal' : 'nom',
      properties: { certainty },
    });
  });

  const lifeEntry = firstEntry(identity.datesOfLife);
  if (lifeEntry) {
    const life = parseDatesOfLife(lifeEntry);
    const lifeSpecs = buildLifeDateSpecs(life, { builder, reference });
    const notes = joinNotes(entryComments(lifeEntry));

    if (life.birth !== null) {
      addFactoid(builder, {
        id: factoidId(reference, 'identity', 'datesOfLife', `${life.raw}:birth`),
        description: `Naissance${life.birth !== null ? ` (${life.birth})` : ''}`,
        originalText: life.raw,
        certainty: life.certainty,
        notes: life.death === null ? notes : null,
        factoidTypeSlug: 'naissance',
        factoidTypeLabel: 'Naissance',
        ppId,
        role: 'datesOfLife',
        roleNode: null,
        timeSpecs: lifeSpecs.birth ? [lifeSpecs.birth] : [],
      });
    }

    if (life.death !== null) {
      addFactoid(builder, {
        id: factoidId(reference, 'identity', 'datesOfLife', `${life.raw}:death`),
        description: `Décès${life.death !== null ? ` (${life.death})` : ''}`,
        originalText: life.raw,
        certainty: life.certainty,
        notes,
        factoidTypeSlug: 'deces',
        factoidTypeLabel: 'Décès',
        ppId,
        role: 'datesOfLife',
        roleNode: null,
        timeSpecs: lifeSpecs.death ? [lifeSpecs.death] : [],
      });
    }

    if (life.birth === null && life.death === null) {
      builder.addWarning(
        'unparsed_life_dates',
        `datesOfLife non interprétable pour la fiche ${reference}.`,
        { value: life.raw }
      );
    } else if (life.ambiguous) {
      builder.addWarning(
        'ambiguous_life_dates',
        `Une seule année de datesOfLife a été interprétée comme ${life.birth !== null ? 'naissance' : 'décès'} pour la fiche ${reference}.`,
        { value: life.raw }
      );
    }
  }

  const statusEntry = firstEntry(identity.status);
  const statusValue = firstClean(identity.status);
  if (statusValue) {
    const resolved = resolveStatus(statusValue);
    addFactoid(builder, {
      id: factoidId(reference, 'identity', 'status', statusValue),
      description: `Statut : ${statusValue}`,
      originalText: String(entryValue(statusEntry) ?? ''),
      certainty: certaintyFrom(entryValue(statusEntry)),
      notes: null,
      factoidTypeSlug: 'statut',
      factoidTypeLabel: 'Statut',
      ppId,
      role: 'status',
      roleNode: resolved,
      timeSpecs: [],
    });

    if (!resolved) {
      builder.addWarning(
        'unknown_status',
        `Le statut « ${statusValue} » n'appartient ni à T3 ni à T4.`,
        { value: statusValue }
      );
    }
  }
}
