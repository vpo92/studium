import {
  asArray,
  cleanText,
  entryValue,
  normKey,
  parseMetaNames,
  parsePersonMentions,
} from './normalize.js';

/** Noms de la fiche elle-même, à ne pas recréer comme Person citée. */
export function collectSelfKeys(fiche) {
  const keys = new Set();
  const identity = fiche?.identity || {};
  [identity.name, identity.nameVariant].forEach(field => {
    asArray(field).forEach(entry => {
      const value = cleanText(entryValue(entry));
      const key = normKey(value);
      if (key) {
        keys.add(key);
      }
    });
  });
  return keys;
}

export function addFactoidPeople(builder, {
  factoidId,
  entry,
  selfKeys,
  linkType,
  certainty,
}) {
  const mentions = [];
  [entryValue(entry)]
    .concat(asArray(entry?.comment))
    .filter(Boolean)
    .forEach(value => {
      parsePersonMentions(value, selfKeys).forEach(person => mentions.push(person));
    });
  parseMetaNames(entry?.meta, selfKeys).forEach(person => mentions.push(person));

  const seen = new Set();
  mentions.forEach(person => {
    if (seen.has(person.id)) {
      return;
    }
    seen.add(person.id);
    builder.addNode({
      id: person.id,
      type: 'Person',
      labels: ['Person'],
      label: person.name,
      properties: {
        person_id: person.id,
        name: person.name,
        shortdesc: person.shortdesc,
      },
    });
    builder.addEdge({
      type: 'LinkedTo',
      source: factoidId,
      target: person.id,
      label: linkType,
      properties: {
        link_type: linkType,
        certainty,
      },
    });
  });

  return mentions;
}
