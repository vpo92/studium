import { sha1Short } from './normalize.js';

export function physicalPersonId(reference) {
  return `physical_person:${reference}`;
}

export function nameId(reference, kind, value) {
  return `name:${reference}:identity:${kind}:${sha1Short(value)}`;
}

export function documentFicheId(reference) {
  return `document:fiche:${reference}`;
}

export function documentTypeId(slug) {
  return `document_type:${slug}`;
}

export function factoidId(reference, section, field, value) {
  return `factoid:${reference}:${section}:${field}:${sha1Short(value)}`;
}

/** Fait canonique « Naissance » unique par fiche (D23). */
export function birthFactoidId(reference) {
  return `factoid:${reference}:naissance`;
}

export function participateId(factoid) {
  return `participate:${factoid}`;
}

export function instantId(year) {
  return `instant:${year}`;
}

export function intervalId(begin, finish) {
  const from = begin === null || begin === undefined ? 'open' : String(begin);
  const to = finish === null || finish === undefined ? 'open' : String(finish);
  return `interval:${from}:${to}`;
}
