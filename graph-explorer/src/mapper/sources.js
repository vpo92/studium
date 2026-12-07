import { asArray, cleanText, normKey, parseReference, sourceNormKey } from './normalize.js';

export function addSourceDocument(builder, reference) {
  const text = cleanText(reference);
  const key = sourceNormKey(reference);
  if (!text || !key) {
    return null;
  }
  const id = `source:${key}`;
  const parsed = parseReference(reference);
  builder.addNode({
    id,
    type: 'Document',
    labels: ['Document'],
    label: text,
    properties: {
      name: text,
      source_id: id,
      doc_type: 'SOURCE',
    },
  });
  return {
    id,
    name: text,
    volume: parsed.volume,
    pages: parsed.pages,
  };
}

export function addFactoidSources(builder, factoidId, references, certainty) {
  const seen = new Set();
  asArray(references)
    .map(reference => addSourceDocument(builder, reference))
    .filter(Boolean)
    .forEach(source => {
      if (seen.has(source.id)) {
        return;
      }
      seen.add(source.id);
      builder.addEdge({
        type: 'ReferTo',
        source: factoidId,
        target: source.id,
        label: 'référence',
        properties: {
          certainty,
          volume: source.volume,
          pages: source.pages,
        },
      });
    });
}

export function addCitationDocument(builder, title) {
  const name = cleanText(title);
  const key = normKey(name);
  if (!name || !key) {
    return null;
  }
  const id = `document:citation:${key}`;
  builder.addNode({
    id,
    type: 'Document',
    labels: ['Document'],
    label: name,
    properties: {
      name,
      doc_type: 'CITATION',
      source_id: id,
    },
  });
  return { id, name };
}

export function addFactoidTitles(builder, factoidId, titles, certainty, linkType = 'œuvre citée') {
  const seen = new Set();
  asArray(titles)
    .map(title => addCitationDocument(builder, title))
    .filter(Boolean)
    .forEach(document => {
      if (seen.has(document.id)) {
        return;
      }
      seen.add(document.id);
      builder.addEdge({
        type: 'LinkedTo',
        source: factoidId,
        target: document.id,
        label: linkType,
        properties: {
          link_type: linkType,
          certainty,
        },
      });
    });
}
