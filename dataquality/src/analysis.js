/**
 * Analyse des valeurs d'un champ : nettoyage (casse, accents, ponctuation) et
 * rapprochement des valeurs similaires, avec propositions de regroupement.
 *
 * Deux passes :
 *   1. Normalisation — minuscules, accents supprimés, toute ponctuation/symbole
 *      remisé par une espace, espaces réduites — puis regroupement à clé égale
 *      (« Normandie ? » et « Normandie ; » → « normandie »).
 *   2. Rapprochement — fusion des groupes dont la signature de mots triés est
 *      identique, indépendamment de l'ordre (« Chartres, France » et
 *      « France, Chartres » → même groupe).
 *
 * La forme proposée (canonical) de chaque regroupement est la variante la plus
 * fréquente **amputée de toute ponctuation**, casse et accents conservés.
 */

/** Forme nettoyée d'une valeur brute : sans casse, accents ni ponctuation. */
export function normalizeValue(raw) {
  let s = String(raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  s = s.toLowerCase();
  s = s.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** Signature de mots triés : deux valeurs de même signature sont des variantes. */
function tokenSignature(normalized) {
  if (!normalized) return '';
  return normalized.split(' ').sort().join('\u0001');
}

const byCountThenAlpha = (a, b) => b.count - a.count || a.value.localeCompare(b.value, 'fr');

const HAS_PUNCTUATION = /[\p{P}\p{S}]/u;
const PUNCTUATION_ALL = /[\p{P}\p{S}]+/gu;

/**
 * Retire la ponctuation d'une valeur en conservant casse et accents —
 * forme proposée par les regroupements (« Normandie ? » → « Normandie »).
 */
export function stripPunctuation(raw) {
  return String(raw).replace(PUNCTUATION_ALL, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Regroupe une table de fréquences `[[valeur, occurrences], …]` (triée ou non).
 *
 * @returns {{summary: object, groups: object[]}}
 *  - summary  compteurs distincts avant/après nettoyage et rapprochement ;
 *  - groups   propositions de regroupement (≥ 2 variantes), richesse d'abord.
 */
export function groupValues(values) {
  // Passe 1 : nettoyage.
  const byNormalized = new Map();
  let occurrences = 0;
  let noPunctuation = 0;
  for (const [raw, count] of values) {
    occurrences += count;
    if (!HAS_PUNCTUATION.test(raw)) noPunctuation += 1;
    const normalized = normalizeValue(raw);
    if (!byNormalized.has(normalized)) byNormalized.set(normalized, []);
    byNormalized.get(normalized).push({ value: raw, count });
  }

  // Passe 2 : rapprochement par signature de mots triés.
  const bySignature = new Map();
  for (const [normalized, variants] of byNormalized) {
    const sig = tokenSignature(normalized);
    let g = bySignature.get(sig);
    if (!g) {
      g = { normalizedForms: new Map(), variants: [], total: 0 };
      bySignature.set(sig, g);
    }
    g.normalizedForms.set(normalized, (g.normalizedForms.get(normalized) || 0) + 1);
    g.variants.push(...variants);
    g.total += variants.reduce((acc, v) => acc + v.count, 0);
  }

  const groups = [];
  for (const g of bySignature.values()) {
    if (g.variants.length < 2) continue;
    g.variants.sort(byCountThenAlpha);
    const normalizedList = [...g.normalizedForms.keys()].sort();
    const source = g.variants[0]; // variante la plus fréquente
    const canonical = stripPunctuation(source.value);
    groups.push({
      canonical, // forme proposée : sans ponctuation, casse et accents conservés
      canonicalEmpty: canonical === '', // groupe entièrement fait de symboles
      source: source.value, // dont elle provient
      normalized: normalizedList[0],
      normalizedForms: normalizedList,
      reordered: normalizedList.length > 1, // fusion par ordre des mots
      variants: g.variants,
      total: g.total,
      savings: g.variants.length - 1,
    });
  }
  groups.sort((a, b) => b.savings - a.savings || b.total - a.total);

  const distinctRaw = values.length;
  const distinctNormalized = byNormalized.size;
  const distinctMerged = bySignature.size;
  const inGroups = groups.reduce((acc, g) => acc + g.variants.length, 0);

  return {
    summary: {
      occurrences,
      distinctRaw,
      distinctNormalized,
      distinctMerged,
      cleanedAway: distinctRaw - distinctNormalized, // fusions dues au seul nettoyage
      reorderedAway: distinctNormalized - distinctMerged, // fusions d'ordre des mots
      reductionPct: distinctRaw ? Math.round(((distinctRaw - distinctMerged) / distinctRaw) * 1000) / 10 : 0,
      proposedGroups: groups.length,
      valuesInGroups: inGroups,
      singletons: distinctMerged - groups.length,
      noPunctuation, // valeurs distinctes ne contenant aucun signe de ponctuation
      emptyAfterCleaning: byNormalized.has('') ? byNormalized.get('').reduce((acc, v) => acc + v.count, 0) : 0,
    },
    groups,
  };
}
