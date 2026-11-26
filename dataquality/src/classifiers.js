/**
 * Classification des nœuds découverts :
 *  - catégories / entités fonctionnelles du modèle prosopographique ;
 *  - structures reconnues (SimpleInformation, ProsopographyInformation,
 *    MetaInformation, RangeInformation, DateInformation).
 */

export const CATEGORIES = [
  { keys: ['_id', 'reference'], key: 'system', label: 'Identifiants & système' },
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
  { keys: ['title', 'link'], key: 'meta', label: 'Métadonnées de fiche' },
  { keys: ['extras'], key: 'extras', label: 'Extras' },
  { keys: ['raw'], key: 'raw', label: 'Données brutes (import)' },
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

// Clés satellites tolérées autour d'un `value` pour reconnaître une structure
// de type « information » du modèle Studium.
const INFO_SATELLITES = new Set([
  'meta',
  'reference',
  'comment',
  'certain',
  'link',
  'source',
  'type',
  'page',
  'volume',
  'diff',
]);

/**
 * Détecte la structure fonctionnelle d'un nœud objet à partir des noms de ses
 * enfants directs. Retourne null si le nœud ne correspond à aucune structure
 * connue.
 */
export function detectStructure(name, childNames) {
  const names = new Set(childNames);

  if (names.has('startDate') && names.has('endDate')) return 'DateInformation';
  if (names.has('from') && names.has('to')) return 'RangeInformation';

  if (names.has('value')) {
    const satellites = [...names].filter((n) => n !== 'value');
    if (satellites.every((s) => INFO_SATELLITES.has(s))) {
      return names.has('meta') ? 'ProsopographyInformation' : 'SimpleInformation';
    }
  }

  if (name === 'meta' && !names.has('value')) return 'MetaInformation';

  return null;
}

export const STRUCTURE_DESCRIPTIONS = {
  SimpleInformation: '{ value, certain?, comment?, link?, source? }',
  ProsopographyInformation: '{ value, meta?, reference?, comment? }',
  MetaInformation: 'regroupement des index (dates, names, places, titles, institutions…)',
  RangeInformation: '{ from, to }',
  DateInformation: '{ type, startDate, endDate }',
};
