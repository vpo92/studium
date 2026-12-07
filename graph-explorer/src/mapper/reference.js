import { cleanText } from './normalize.js';
import { documentFicheId, documentTypeId, physicalPersonId } from './ids.js';

export function pickReferenceSection(fiche) {
  const section = {};
  ['_id', 'reference', 'title', 'link'].forEach(key => {
    if (fiche && fiche[key] !== undefined && fiche[key] !== null && fiche[key] !== '') {
      section[key] = fiche[key];
    }
  });
  return section;
}

/**
 * Section « référence » : fiche de niveau document + nœud PhysicalPerson.
 * Le nom de la personne est complété plus tard par la section identity.
 */
export function buildReferenceSection(fiche, builder) {
  const reference = String(fiche?.reference ?? '').trim();
  if (!reference) {
    builder.addWarning('missing_reference', 'La fiche ne contient pas de référence.');
    return null;
  }

  const mongoId = fiche?._id ? String(fiche._id) : null;
  const title = cleanText(fiche?.title) || reference;
  const ppId = physicalPersonId(reference);
  const ficheId = documentFicheId(reference);
  const documentTypeNodeId = documentTypeId('fiche');

  builder.addNode({
    id: ppId,
    type: 'PhysicalPerson',
    labels: ['PhysicalPerson'],
    label: title,
    properties: {
      reference,
      mongo_ids: mongoId ? [mongoId] : [],
      name: title,
    },
  });

  builder.addNode({
    id: ficheId,
    type: 'Document',
    labels: ['Document'],
    label: `Fiche ${reference}`,
    properties: {
      name: title,
      source_id: `fiche:${reference}`,
      doc_type: 'FICHE',
      link: fiche?.link || null,
      mongo_ids: mongoId ? [mongoId] : [],
    },
  });

  builder.addNode({
    id: documentTypeNodeId,
    type: 'DocumentType',
    labels: ['DocumentType'],
    label: 'fiche',
    properties: {
      documenttypedescription: 'fiche',
    },
  });

  builder.addEdge({
    type: 'LinkedTo',
    source: ficheId,
    target: ppId,
    label: 'fiche de',
    properties: {
      link_type: 'fiche de',
      certainty: 'certain',
    },
  });

  builder.addEdge({
    type: 'AttachedTo',
    source: ficheId,
    target: documentTypeNodeId,
    label: 'type de document',
    properties: {
      certainty: 'certain',
    },
  });

  return { reference, ppId, ficheId, mongoId };
}
