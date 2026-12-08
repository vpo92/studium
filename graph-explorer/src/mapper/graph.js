import { GraphBuilder } from './graph-builder.js';
import { buildReferenceSection } from './reference.js';
import { buildIdentitySection } from './identity.js';
import { buildOriginSection } from './origin.js';
import { buildProfessionalCareerSection } from './professional.js';
import { collectSelfKeys } from './persons.js';

const SCOPE = ['reference', 'identity', 'origin', 'professionalCareer'];

export class GraphError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = 'GraphError';
    this.status = status;
  }
}

/**
 * Convertit une fiche Studium en graphe DAPHNE.
 * Itération 2 : `reference`, `identity`, `origin` et `professionalCareer`.
 */
export function buildGraph(fiche) {
  if (!fiche || typeof fiche !== 'object' || Array.isArray(fiche)) {
    throw new GraphError('La fiche doit être un objet JSON.');
  }

  const reference = String(fiche.reference ?? '').trim();
  if (!reference) {
    throw new GraphError('La fiche ne contient pas de référence exploitable.');
  }

  const builder = new GraphBuilder(reference);
  const referenceContext = buildReferenceSection(fiche, builder);
  const context = {
    ...(referenceContext || { reference }),
    reference,
    selfKeys: collectSelfKeys(fiche),
  };

  buildIdentitySection(fiche, builder, context);
  buildOriginSection(fiche, builder, context);
  buildProfessionalCareerSection(fiche, builder, context);

  return builder.toJSON(SCOPE);
}
