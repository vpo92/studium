/**
 * Classification des nœuds découverts :
 *  - catégories / entités fonctionnelles du modèle prosopographique ;
 *  - structure reconnue : le conteneur « information », dont seule la
 *    feuille `value` est retenue par l'extraction (les satellites `meta`,
 *    `comment`, `reference`… ne sont ni scannés ni affichés).
 */

export const CATEGORIES = [
  { keys: ['identity'], key: 'identity', label: 'Identité' },
  { keys: ['origin'], key: 'origin', label: 'Origines & ancrage parisien' },
  { keys: ['curriculum'], key: 'curriculum', label: 'Curriculum (université, grades)' },
  { keys: ['ecclesiasticalCareer'], key: 'ecclesiastical', label: 'Carrière ecclésiastique' },
  { keys: ['bibliography'], key: 'bibliography', label: 'Bibliographie & sources' },
  { keys: ['relationalInsertion'], key: 'relational', label: 'Insertion relationnelle' },
  { keys: ['professionalCareer'], key: 'professional', label: 'Carrière professionnelle' },
  { keys: ['politicalCareer'], key: 'political', label: 'Carrière politique' },
  { keys: ['textualProduction'], key: 'production', label: 'Production textuelle' },
  { keys: ['travels'], key: 'travels', label: 'Voyages' },
  { keys: ['assets'], key: 'assets', label: 'Biens & patrimoine' },
  { keys: ['commissions'], key: 'commissions', label: 'Commissions' },
  { keys: ['otherActivities'], key: 'activities', label: 'Autres activités' },
  { keys: ['distinctiveSign'], key: 'sign', label: 'Signe distinctif' },
  { keys: ['orality'], key: 'orality', label: 'Oralité' },
  { keys: ['extras'], key: 'extras', label: 'Extras' },
];

const CATEGORY_BY_KEY = new Map();
for (const cat of CATEGORIES) {
  for (const k of cat.keys) CATEGORY_BY_KEY.set(k, cat);
}

export const UNCATEGORISED = { key: 'other', label: 'Non catégorisé' };

/** Retourne la catégorie d'une clé de premier niveau. */
export function categoryFor(topKey) {
  return CATEGORY_BY_KEY.get(topKey) || UNCATEGORISED;
}

/**
 * Détecte la structure fonctionnelle d'un nœud objet à partir des noms de ses
 * enfants directs. Le modèle simplifié ne retient qu'une seule structure :
 * le conteneur « information », identifiable à la présence d'un enfant
 * `value` (ses satellites ne sont pas scannés). Retourne null sinon.
 */
export function detectStructure(name, childNames) {
  return new Set(childNames).has('value') ? 'Information' : null;
}

export const STRUCTURE_DESCRIPTIONS = {
  Information: 'conteneur « observation » — seule la feuille { value } est retenue',
};
