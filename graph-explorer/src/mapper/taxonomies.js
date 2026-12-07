import { cleanText, normKey } from './normalize.js';

/**
 * Sous-ensemble des taxonomies T3/T4 utile à la section `identity`.
 * Les listes complètes sont dans spec/mapping_rules.md ; elles seront
 * chargées depuis des fichiers JSON lors de l'extension aux autres sections.
 */
const RANK_TERMS = [
  'étudiant',
  'suppôt',
  'gradué',
  'bachelier',
  'bachelier ès arts',
  'bachelier biblique',
  'bachelier formé',
  'bachelier sententiaire',
  'bachelier curseur',
  'bachelier en théologie',
  'bachelier en décret',
  'bachelier ès lois',
  'bachelier in utroque iure',
  'licencié',
  'licencié ès arts',
  'licencié en théologie',
  'licencié décret',
  'licencié ès lois',
  'licencié in utroque iure',
  'maître',
  'maître ès arts',
  'maître en théologie',
  'docteur',
  'docteur ès arts',
  'docteur en théologie',
  'docteur en décret',
  'docteur régent',
  'docteur en médecine',
  'docteur ès lois',
  'docteur in utroque iure',
];

const ROLE_TERMS = [
  'lecteur', 'candidat', 'maître régent', 'recteur', 'procureur', 'écolâtre',
  'professeur', 'témoin', 'auditeur', 'référendaire', 'régent', 'examinateur',
  'coursier', "maître d'école", 'précepteur', 'enseignant', 'fellow', 'socius',
  'député', 'conservateur', 'notaire', 'scribe', 'chef de nation', 'boursier',
  'pupille', 'clerc', 'prêtre', 'curé', 'chapelain', 'vicaire',
  'vicaire général', 'sous-diacre', 'diacre', 'acolyte', 'tonsuré', 'confesseur',
  'pénitencier', 'aumônier', 'prédicateur', 'bénéficier', 'laïc', 'chanoine',
  'chanoine prébendé', 'chanoine régulier', 'chanoine augustin', 'archidiacre',
  'archiprêtre', 'doyen', 'doyen rural', 'chantre', 'sous-chantre', 'préchantre',
  'trésorier', 'chevecier', 'camérier', 'sacriste', 'bedeau', 'évêque',
  'archevêque', 'cardinal', 'cardinal-prêtre', 'cardinal-évêque',
  'cardinal-diacre', 'légat', 'nonce', 'patriarche', 'pape', 'protonotaire',
  'abréviateur', 'collecteur', 'sous-collecteur', 'familier', 'official',
  'frère', 'frère dominicain', 'frère franciscain', 'frère augustin',
  'frère carme', 'moine', 'moine bénédictin', 'moine clunisien',
  'moine cistercien', 'religieux', 'convers', 'abbé', 'abbesse', 'prieur',
  'prieur provincial', 'prieur général', 'grand-prieur', 'sous-prieur',
  'gardien', 'custode', 'questeur', 'définiteur', 'provincial', 'ministre',
  'maître général', 'visiteur', 'inquisiteur', 'avocat', 'juriste', 'juge',
  'promoteur', 'lieutenant', 'assesseur', 'arbitre', 'conseiller-clerc',
  'conseiller-lai', 'tabellion', 'roi', 'reine', 'duc', 'comte', 'conseiller',
  'secrétaire', 'chancelier', 'vice-chancelier', 'chambellan', 'argentier',
  'bailli', 'sénéchal', 'prévôt', 'receveur', 'sergent', 'garde', 'scelleur',
  'consul', 'échevin', 'jurat', 'administrateur', 'gouverneur', 'proviseur',
  'mandataire', 'ambassadeur', 'envoyé', 'représentant', 'délégué',
  'commissaire', 'membre', 'missionnaire', 'protecteur', 'protégé',
  'fondateur', 'médecin', 'chirurgien', 'barbier', 'apothicaire', 'libraire',
  'parcheminier', 'enlumineur', 'imprimeur', 'écrivain', 'marchand',
  'changeur', 'drapier', 'orfèvre', 'boucher', 'tisserand', 'verrier',
  'horloger', 'croisé', 'pèlerin',
];

const RANK_ALIASES = {
  'maitre arts': 'maître ès arts',
  'maitre en arts': 'maître ès arts',
  'maitrise es arts': 'maître ès arts',
  'maitrise arts': 'maître ès arts',
  'baccalaureat es arts': 'bachelier ès arts',
  'licence es arts': 'licencié ès arts',
  'bachelier=biblique': 'bachelier biblique',
  'bachelier biblique en theologie': 'bachelier biblique',
  'bachelier=forme': 'bachelier formé',
  'bachelier forme en theologie': 'bachelier formé',
  'docteur en sainte theologie': 'docteur en théologie',
  'docteur es arts': 'docteur ès arts',
  'docteur es lois': 'docteur ès lois',
  'docteur en medecine': 'docteur en médecine',
};

function makeMap(terms, aliases = {}) {
  const map = new Map();
  terms.forEach(term => {
    map.set(normKey(term), term);
  });
  Object.entries(aliases).forEach(([alias, term]) => {
    map.set(normKey(alias), term);
  });
  return map;
}

const RANKS = makeMap(RANK_TERMS, RANK_ALIASES);
const ROLES = makeMap(ROLE_TERMS);

function candidates(value) {
  const cleaned = cleanText(value, { stripLeadingQuestion: true });
  if (!cleaned) {
    return [];
  }
  const parts = cleaned.split(/[,;:]/).map(part => part.trim()).filter(Boolean);
  return [cleaned, ...parts];
}

/**
 * Résout la valeur de `identity.status` vers un grade T4 ou un rôle T3.
 * Retourne null si la valeur n'appartient à aucune taxonomie.
 */
export function resolveStatus(value) {
  for (const candidate of candidates(value)) {
    const key = normKey(candidate);
    if (RANKS.has(key)) {
      const term = RANKS.get(key);
      return {
        kind: 'rank',
        term,
        id: `rank:${normKey(term)}`,
        label: term,
      };
    }
    if (ROLES.has(key)) {
      const term = ROLES.get(key);
      return {
        kind: 'role',
        term,
        id: `role:${normKey(term)}`,
        label: term,
      };
    }
  }
  return null;
}

const ROLE_ENTRIES_BY_LENGTH = Array.from(ROLES.entries())
  .sort(([a], [b]) => b.length - a.length);

/**
 * Tente d'extraire un rôle T3 en tête (ou dans) une valeur libre.
 * Ex. « Maître d'école à Avranches » → maître d'école ;
 *      « Lecteur au couvent … » → lecteur.
 * Les termes les plus longs sont testés d'abord pour éviter que « maître »
 * ne capture « maître d'école ».
 */
export function resolveRoleFromText(value) {
  const exact = resolveStatus(value);
  if (exact?.kind === 'role') {
    return exact;
  }

  const cleaned = cleanText(value);
  if (!cleaned) {
    return null;
  }

  // On cherche un rôle en tête de valeur ou en tête d'un segment
  // (« Paris (Faculté : maître-régent …) », « Cologne : lecteur … »).
  // On ne cherche pas au milieu d'une phrase pour éviter « pour le Pape ».
  const segments = [cleaned, ...cleaned.split(/[:;(),]+/)]
    .map(segment => normKey(segment))
    .filter(Boolean);

  for (const [key, term] of ROLE_ENTRIES_BY_LENGTH) {
    if (key.length < 3) {
      continue;
    }
    if (segments.some(segment => segment === key || segment.startsWith(`${key} `))) {
      return {
        kind: 'role',
        term,
        id: `role:${key}`,
        label: term,
      };
    }
  }

  return null;
}

export const ranks = RANKS;
export const roles = ROLES;
