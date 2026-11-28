/**
 * Modèle cible — typologie sémantique et règles de dérivation.
 *
 * Principe (voir docs/mode-operatoire-modele-cible.md) : chaque **feuille
 * `value`** de l'inventaire reçoit une fiche de modélisation cible dérivée
 * par règles déterministes, dans l'ordre :
 *   R1  dictionnaire de conteneurs (sémantique métier du `.value`) ;
 *   R2  conteneurs de langue sous `versions[]` (dénormalisation, à arbitrer) ;
 *   R3  repli générique → statut « à arbitrer ».
 * Les satellites (`meta`, `comment`, `reference`…) et les chemins système ne
 * sont plus extraits : ils n'entrent donc plus dans le modèle cible.
 * L'humain ne part jamais d'une page blanche : il valide ou arbitre une fiche
 * déjà pré-remplie.
 */

/* ——— Typologie fermée : un type = une structure cible + un référentiel ——— */

export const SEMANTIC_TYPES = {
  lieu: {
    label: 'Lieu',
    description: 'Entité géographique normalisée « Pays / Région / Ville », rattachée à un identifiant d\'autorité.',
    structure: '{ pays, région, ville, uri }',
    rendu: '« Pays/Région/Ville »',
    referentiel: 'GeoNames (plié), RGRH pour le médiéval ;Uri obligatoire',
    normalisation:
      'Ponctuation et symboles retirés ; remonter la hiérarchie administrative (une région seule est complétée avec son pays : « Normandie » → « France/Normandie ») ; « Diocèse de X » → type = diocèse, ville extraite.',
    validation: 'uri non null ; au moins une composante géographique non vide.',
  },
  personne: {
    label: 'Personne',
    description: 'Forme nominative d\'une personne, rattachée à sa notice d\'autorité interne (uriNotice).',
    structure: '{ forme, rôle?, uriNotice }',
    rendu: '« NOM Prénom » + lien notice',
    referentiel: 'Notice d\'autorité interne Studium ; VIAF en enrichissement',
    normalisation:
      'Forme nominative normalisée (majuscules conservées comme dans la base) ; séparateurs médiévaux « = » traités (« DU=PIN » → « Du Pin ») ; marqueur $…$ retiré et converti en lien de rôle.',
    validation: 'uriNotice résolvable pour toute personne récurrente ; hapax textuels autorisés.',
  },
  institution: {
    label: 'Institution',
    description: 'Collectivité nommée (université, ordre, couvent, curie…) : nom officiel, sigle, uri.',
    structure: '{ nom, sigle?, uri }',
    rendu: '« Nom officiel (sigle) »',
    referentiel: 'Autorité interne Studium ; ROR/ISNI quand disponible',
    normalisation:
      'Sigles développés et inversement (« O.F.M. : frère franciscain » → ordre = Franciscains, sigle = O.F.M.) ; formes latines/françaises rattachées à une même entité.',
    validation: 'uri non null ; sigle depuis une liste publiée.',
  },
  oeuvre: {
    label: 'Œuvre / titre',
    description: 'Titre d\'opus ou d\'œuvre : forme canonique, variantes rattachées, notice dédiée.',
    structure: '{ titre, formeVariante?, uri }',
    rendu: 'Titre court + lien notice œuvre',
    referentiel: 'Notice d\'autorité œuvre interne ; BnF/VIAF en enrichissement',
    normalisation:
      'Marqueurs &…& retirés et convertis en lien œuvre ; titre court canonique, variantes rattachées (titleVariant) ; langue de la version portée par la relation, pas par le titre.',
    validation: 'titre sans préfixe éditorial (« Inc. : », « Ed. ») — ces mentions sont des attributs, pas du contenu.',
  },
  evenement: {
    label: 'Événement',
    description: 'Factette datée et située (mort, procès, fondation, voyage…) : le récit source est conservé.',
    structure: '{ type, date?, lieu?, acteurs[], montant?, récit }',
    rendu: 'Factette structurée + récit d\'origine conservé',
    referentiel: 'Date : ISO 8601 ; lieu : GeoNames ; acteurs : notices personne',
    normalisation:
      'Le récit est conservé tel quel dans « récit » ; les marqueurs %date%, $personne$, &titre% sont extraits vers les champs typés correspondants.',
    validation: 'au moins (date OU lieu OU acteurs) renseigné après extraction, sinon retour en texte simple.',
  },
  charge: {
    label: 'Charge / fonction',
    description: 'Fonction exercée : intitulé du répertoire fermé + employeur, lieu, période.',
    structure: '{ intituléNormalisé, employeur?, période?, lieu?, uri? }',
    rendu: '« Fonction » ou « Fonction (employeur) » — « avocat (Parlement de Paris) »',
    referentiel:
      'Répertoire fermé des intitulés normalisés publié dans output/charge-repertoire.json (régénéré par « npm run repertoire », 1 346 intitulés issus des valeurs) ; employeur : notice institution, ou personne pour un service direct (pape, roi, mécène)',
    normalisation:
      'Chaque valeur subit la transformation « texte → fiche » : « Avocat au Parlement de Paris ; » → { intituléNormalisé : « avocat », employeur : « Parlement de Paris » }. L\'intitulé est la tête nominale seule (« Candidat à un bénéfice sur le Magnus Rotulus… %1403% » → « candidat », source &Magnus Rotulus&, date %1403%) ; les compléments sont redistribués — institution ou souverain vers « employeur », ville/diocèse vers « lieu », %…% vers « période », discipline (« en théologie », « ès arts ») hors intitulé. Orthographe stabilisée, singulier, accents modernisés (« maistres » → « maître »).',
    validation:
      'intitulé ∈ répertoire publié, sinon proposition d\'extension tracée (jamais une valeur libre) ; employeur résolvable en notice institution (uri) ou personne (uriNotice) ; « lieu » et « employeur » non redondants (une ville n\'est pas un employeur sauf commune-institution : échevinage).',
  },
  vocabulaire: {
    label: 'Vocabulaire contrôlé',
    description: 'Terme d\'une liste fermée publiée : code machine + label humain, extension tracée.',
    structure: '{ code, label }',
    rendu: 'Label humain, code machine',
    referentiel: 'Liste fermée publiée dans le dictionnaire de données',
    normalisation:
      'Synonymes et variantes regroupés sous un code unique ; toute valeur hors liste crée une proposition d\'extension, jamais une valeur libre.',
    validation: 'code ∈ liste publiée.',
  },
  date: {
    label: 'Date / période',
    description: 'Instant ou période exprimé en ISO 8601, avec niveau de précision.',
    structure: '{ valeur ISO 8601, précision, type?, borne?, période? }',
    rendu: '« v. 1418 », « 1411-1418 »',
    referentiel: 'ISO 8601 / ISO 8601-2 (intervalles et précision)',
    normalisation:
      'Marqueurs %…% retirés après extraction (« %1464-1464% » → 1464/1464) ; années seules autorisées (précision = année) ; dates négatives ou vides signalées comme anomalies.',
    validation: 'valeur parsable en ISO 8601 ; précision ∈ {année, mois, jour, intervalle, estimatif}.',
  },
  texte: {
    label: 'Texte libre',
    description: 'Texte savant non typé (récit, incipit, description) : contenu + langue.',
    structure: '{ contenu, langue }',
    rendu: 'Texte',
    referentiel: '— (langue : ISO 639-2 si identifiée)',
    normalisation:
      'Ponctuation de saisie nettoyée en bout de chaîne (« ; », « ? » finaux) ; la ponctuation et les marqueurs internes au texte sont conservés (valeur savante) ; préfixes de convention (« Inc. : », « Expl. : ») convertis en attribut.',
    validation: 'non vide après nettoyage.',
  },
  source: {
    label: 'Source / référence bibliographique',
    description: 'Référence bibliographique ou archivistique : citation normalisée, base factorisée.',
    structure: '{ citation, base?, auteur?, année?, uri? }',
    rendu: 'Citation développée + clé courte',
    referentiel: 'Répertoire des bases dépouillées (ORESM, RAG, Studial…) ; ISTC/GW pour les éditions',
    normalisation:
      'Citation complète conservée ; la base d\'origine (« RAG », « Dépouillement ORESM… ») est factorisée dans un répertoire ; URL internes et signatures d\'édition (ISTC ia00589000) extraites comme identifiants.',
    validation: 'si l\'entrée vise une édition : identifiant ISTC/GW lorsqu\'existant.',
  },
  identifiant: {
    label: 'Identifiant',
    description: 'Code émis par un tiers (matricule, cote, ISTC…) dont le format est tenu par regex.',
    structure: 'string (format regex documenté)',
    rendu: 'Code',
    referentiel: 'Émetteur de l\'identifiant (matricule interne, cote d\'archive, ISTC…)',
    normalisation:
      'Format imposé par regex avec exemple canonique ; aucune concaténation de sens dans l\'identifiant.',
    validation: 'regex respectée ; unicité garantie côté émetteur.',
  },
  url: {
    label: 'URL / lien',
    description: 'Adresse ou lien interne normalisé, vérifié résolvable.',
    structure: 'string normalisée',
    rendu: 'Lien',
    referentiel: 'Convention interne du site (chemin + slug)',
    normalisation:
      'Slug en minuscules sans accent ni espace ; espaces encodées ; cohérence avec la notice cible vérifiée.',
    validation: 'schéma « /individus/… » ou URL absolue ; lien non résolu signalé.',
  },
  booleen: {
    label: 'Attribut booléen',
    description: 'Attribut vrai/faux portant sur l\'observation, jamais champ séparé dans la cible.',
    structure: 'boolean',
    rendu: 'oui/non',
    referentiel: '—',
    normalisation:
      'Attribut de la structure d\'observation (ex. « le commentaire porte sur la valeur »), jamais un champ séparé dans la cible.',
    validation: 'valeur absente = faux ; ni null ni string.',
  },
  systeme: {
    label: 'Système',
    description: 'Donnée technique gérée par la base (ObjectId, horodatage), hors modèle métier.',
    structure: 'conservé tel quel',
    rendu: '—',
    referentiel: '—',
    normalisation: 'Géré par la base (ObjectId, horodatage), hors modèle métier.',
    validation: '—',
  },
  abandon: {
    label: 'Hors modèle cible',
    description: 'Donnée hors modèle cible : non migrée, archivée telle quelle.',
    structure: '—',
    rendu: '—',
    referentiel: '—',
    normalisation: 'Donnée import ou doublon sans valeur cible : à ne pas migrer, archivage brut.',
    validation: '—',
  },
};

/* ——— Couche registre des types (édition manuelle) ———
 * La typologie ci-dessus reste la source en code ; les personnalisations de
 * la page « Types cibles » (création, édition, suppression) vivent dans
 * `output/target-types.json` — dictionnaire complet `types` + liste
 * `removed` — fusionné à la volée au service, comme les overrides de fiches.
 * Supprimer l'entrée d'un type = retour à la définition du code.
 */

/** Clé (identifiant) d'un type : stable, immutable, sûre en URL et en CSS. */
export const TYPE_KEY_RE = /^[a-z][a-z0-9_-]{1,29}$/;

/** Rubriques modifiables d'un type cible, avec bornes de longueur. */
export const TYPE_FIELDS = {
  label: 60,
  description: 600,
  structure: 200,
  rendu: 200,
  referentiel: 500,
  normalisation: 2000,
  validation: 1000,
};

/** Valide la clé d'un type. Retourne {ok, key} ou {ok:false, error}. */
export function sanitizeTypeKey(raw) {
  const key = String(raw || '').trim();
  if (!TYPE_KEY_RE.test(key)) {
    return { ok: false, error: 'clé de type invalide : minuscule initiale puis 1–29 caractères [a-z0-9_-]' };
  }
  return { ok: true, key };
}

/**
 * Valide la définition d'un type. En création (`partial:false`), `label` et
 * `structure` sont requis ; en édition, seul le patch fourni est validé.
 * Retourne {ok, def} ou {ok:false, error}.
 */
export function sanitizeTypeDef(body, { partial = false } = {}) {
  const def = {};
  for (const [field, max] of Object.entries(TYPE_FIELDS)) {
    const v = body && body[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string' || v.length > max) {
      return { ok: false, error: `champ « ${field} » invalide (${max} caractères max)` };
    }
    const trimmed = v.trim();
    if (trimmed === '' && !partial) continue; // création : les vides prennent le défaut
    def[field] = trimmed;
  }
  if (Object.keys(def).length === 0) return { ok: false, error: 'rien à enregistrer' };
  if (!partial && !def.label) return { ok: false, error: 'un type cible doit avoir un nom (label)' };
  if (!partial && !def.structure) return { ok: false, error: 'un type cible doit avoir une structure' };
  return { ok: true, def };
}

/** Fusionne le registre stocké par-dessus les types du code. */
export function withTypes(types, store) {
  const removed = new Set((store && store.removed) || []);
  const out = {};
  for (const [key, def] of Object.entries(types)) {
    if (!removed.has(key)) out[key] = def;
  }
  for (const [key, def] of Object.entries((store && store.types) || {})) {
    if (!removed.has(key)) out[key] = { ...def, key };
  }
  return out;
}

/** Conteneurs du dictionnaire R1 dont les feuilles dérivent vers ce type. */
export function containersUsingType(key) {
  const hits = [];
  for (const [name, f] of Object.entries(CONTAINERS)) {
    if (f.type === key) {
      hits.push({ name, sort: f.sort || 'transformer', status: f.status || 'proposé', note: f.note });
    }
  }
  return hits;
}

/* ——— R1 : dictionnaire des conteneurs (sémantique du `.value`) ———
 * Clé = nom du conteneur (dernier segment signifiant avant `value`).
 * sort : conserver | transformer | restructurer | fusionner | abandonner. */

export const CONTAINERS = {
  /* Identité */
  name: { type: 'personne', sort: 'transformer', note: 'Forme nominative de la personne : notice d\'autorité interne, variante canonique « NOM Prénom ».' },
  nameVariant: { type: 'personne', sort: 'transformer', note: 'Variante nominative rattachée à la forme principale (attribute, pas une personne distincte).' },
  gender: { type: 'vocabulaire', sort: 'transformer', note: 'Liste fermée (male/female/incertain) : codes + labels publiés.' },
  status: { type: 'vocabulaire', sort: 'transformer', note: 'Statut ecclésiastique/social (« Maître », « Étudiant »…) : répertoire clos, 6 valeurs observées.' },
  shortDescription: { type: 'texte', sort: 'conserver', note: 'Crochet biographique libre ; ne remplace pas le statut (vocabulaire) ni les dates.' },
  datesOfLife: { type: 'date', sort: 'transformer', note: '« %    -1418% » → bornes ISO ; une vie = intervalle [naissance?, mort?], jamais une chaîne brute.' },
  datesOfActivity: { type: 'date', sort: 'transformer', note: 'Période d\'activité (« %1464-1464% ») → intervalle ISO + précision.' },
  activityMediane: { type: 'date', sort: 'transformer', note: 'Médiane d\'activité calculée : entier d\'année, régénéré depuis datesOfActivity, type string à corriger.' },

  /* Origines */
  birthPlace: { type: 'lieu', sort: 'transformer', note: 'Lieu de naissance « Pays/Région/Ville » : « Normandie ? » → France/Normandie + uri GeoNames (cf. fiche d\'exemple du mode opératoire).' },
  diocese: { type: 'lieu', sort: 'transformer', note: 'Diocèse = lieu de type particulier : ville extraite + attribut type=diocèse (« Diocèse de Rouen ; » → Rouen).' },
  movesInOutParis: { type: 'evenement', sort: 'restructurer', note: 'Récit de mouvement (« Il quitte Paris en %1382% ») : départ/arrivée/date extraits des marqueurs, récit conservé.' },

  /* Curriculum */
  university: { type: 'institution', sort: 'restructurer', note: 'Valeurs mixtes lieu + date + narration (« Paris %1464%. », « ? ») : université typée, date extraite, « ? » → certitude, pas une valeur.' },
  universityCollege: { type: 'institution', sort: 'transformer', note: 'Collège universitaire : notice institution (sigle + nom développé).' },
  collegeFundations: { type: 'institution', sort: 'restructurer', note: 'Fondation de collège : événement typé {institution fondée, date, fondateur} ; le récit source est conservé.' },
  preUniversity: { type: 'institution', sort: 'transformer', status: 'à arbitrer', note: 'Éducation pré-universitaire ambiguë (« Son précepteur est $…$ » vs « Tournai (École capitulaire) ») : arbitrer école (institution) vs précepteur (relation personne).' },
  grades: { type: 'vocabulaire', sort: 'restructurer', note: 'Gradé : grade dans liste fermée (bachelier, licencié, maître…) + date + faculté extraits du récit (« Étudiant (Paris) en %1464% ? »).' },

  /* Carrière ecclésiastique */
  secularPosition: { type: 'charge', sort: 'restructurer', note: 'Position séculière narrée (« Candidat à un bénéfice… %1403% ») : charge + date + source extraites.' },
  regularOrder: { type: 'institution', sort: 'transformer', note: 'Ordre religieux : sigle canonique (O.F.M., O.P.) + nom développé, notice institution unique par ordre.' },
  regularFunctions: { type: 'charge', sort: 'restructurer', note: 'Fonction dans l\'ordre (prieur, gardien…) : intitulé du répertoire + employeur (couvent, abbaye) + période + ville (lieu).' },
  popFunctions: { type: 'charge', sort: 'restructurer', note: 'Fonction pastorale (curé, archidiacre…) : répertoire des charges + employeur (curie, chapitre, prélat) + lieu + date.' },
  otherFunctions: { type: 'charge', sort: 'restructurer', note: 'Autres fonctions ecclésiastiques : même traitement que les charges.' },
  ecclesiasticalStatus: { type: 'vocabulaire', sort: 'transformer', note: 'Ordre/degré ecclésiastique (prêtre, diacre…) : liste fermée.' },
  communityFundations: { type: 'evenement', sort: 'restructurer', note: 'Fondation de communauté : événement {institution, date, lieu, fondateur}.' },
  benefits: { type: 'charge', sort: 'restructurer', note: 'Bénéfice détenu : charge + lieu + période ; narrations à décomposer (ex. évêchés « in partibus »).' },

  /* Bibliographie */
  workReferences: { type: 'source', sort: 'transformer', note: 'Références savantes citant la personne : citation normalisée + auteur/année factorisés.' },
  workSources: { type: 'source', sort: 'transformer', note: 'Sources documentaires primaires : citation + cote normalisée dans la fiche source.' },
  bookReferences: { type: 'source', sort: 'transformer', note: 'Références bibliographiques sur les livres possédés : même gabarit source.' },
  otherBases: { type: 'source', sort: 'transformer', note: 'Autres bases interrogées : la base (ORESM, RAG…) devient un code du répertoire des bases, plus une phrase libre.' },

  /* Insertion relationnelle */
  friends: { type: 'personne', sort: 'restructurer', note: 'Relation personnelle : $PERSONNE$ devient un lien vers la notice + rôle « ami » ; la phrase est conservée en récit.' },
  familyNetwork: { type: 'personne', sort: 'restructurer', note: 'Réseau familial : personne + degré de parenté extrait ; valeurs parasites (« Bourgeoisie ? ») à réaffecter vers socialClass.' },
  connectionsWith: { type: 'personne', sort: 'restructurer', note: 'Relations diverses : personne + type de lien.' },
  politicalRelationships: { type: 'personne', sort: 'restructurer', note: 'Relations politiques : personne + rôle/faction.' },
  professionalRelationships: { type: 'personne', sort: 'restructurer', note: 'Relations professionnelles : personne + rôle (protecteur, collègue…).' },
  studentProfessorRelationships: { type: 'personne', sort: 'restructurer', note: 'Relation maître-élève : deux personnes typées + discipline + date.' },
  willExecutor: { type: 'personne', sort: 'restructurer', note: 'Exécuteur testamentaire : personne + rôle + date du testament.' },
  memberOfGroups: { type: 'institution', sort: 'restructurer', note: 'Appartenance (« Amauricien », « Partisan des Bourguignons ») : parti/communauté = notice groupe + période.' },
  controversyOrDebates: { type: 'evenement', sort: 'restructurer', note: 'Polémique : événement {adversaire(s), œuvre en cause, date}.' },
  personalServicesRelationship: { type: 'evenement', sort: 'restructurer', note: 'Service rendu : événement {maître, date, lieu}.' },
  socialClassOrigin: { type: 'vocabulaire', sort: 'transformer', note: 'Classe d\'origine (« Noble », « Bourgeoisie ») : liste fermée + variantes regroupées.' },
  personalSocialClass: { type: 'vocabulaire', sort: 'transformer', note: 'Classe sociale acquise : même liste que socialClassOrigin, valeur distincte.' },

  /* Carrière professionnelle — toutes charges */
  universityFunction: { type: 'charge', sort: 'restructurer', note: 'Charge universitaire (régent, chancelier…) : répertoire + employeur (université, faculté, collège) + date.' },
  professorOrPerceptor: { type: 'charge', sort: 'restructurer', note: 'Professeur/précepteur : charge + employeur (université ou famille patronne) + discipline + public.' },
  townAdministrator: { type: 'charge', sort: 'restructurer', note: 'Administrateur municipal : charge + employeur (la commune, ville comme institution) + date.' },
  royalAdministration: { type: 'charge', sort: 'restructurer', note: 'Administration royale : charge + employeur (cour royale, chancellerie, hôtel) + date.' },
  representation: { type: 'charge', sort: 'restructurer', note: 'Représentation (envoyé, procureur…) : charge + mandat + employeur (partie représentée).' },
  propertiesAdministrator: { type: 'charge', sort: 'restructurer', note: 'Administrateur de biens : charge + employeur (établissement administré).' },
  localAdministrationFunction: { type: 'charge', sort: 'restructurer', note: 'Administration locale : charge + circonscription (lieu ; seigneur ou cour comme employeur si nommé) + date.' },
  lawFunction: { type: 'charge', sort: 'restructurer', note: 'Fonction juridique (official, avocat…) : charge + employeur (Parlement de Paris, Châtelet, cour d\'Église — 1/3 des valeurs profilées, ex. « Avocat au Parlement de Paris ») + date.' },
  kingdowChurchFunction: { type: 'charge', sort: 'restructurer', note: 'Fonction ecclésiale du royaume ; ⚠ clé source fautive (« kingdow ») : renommer kingdomChurchFunction à la migration.' },
  kingdomVariousFunction: { type: 'charge', sort: 'restructurer', note: 'Fonctions variées du royaume : charge + date.' },
  kingdomCulturalFunction: { type: 'charge', sort: 'restructurer', note: 'Fonction culturelle du royaume : charge + date.' },
  culturalFunction: { type: 'charge', sort: 'restructurer', note: 'Fonction culturelle : charge + employeur (mécène ou institution) + lieu.' },
  medicine: { type: 'charge', sort: 'restructurer', note: 'Activité médicale (« Médecin ? », « Barbier à Paris en %1425% ») : charge + spécialité + employeur (cour, ville, collège) quand nommé + lieu + date + certitude.' },
  business: { type: 'charge', sort: 'restructurer', note: 'Activité d\'affaires : charge/métier + lieu + période.' },
  otherJob: { type: 'charge', sort: 'restructurer', note: 'Autres métiers : charge + spécialité ; conteneur pauvre (peu de satellites), à consolider.' },

  /* Carrière politique */
  violentDeath: { type: 'evenement', sort: 'restructurer', note: 'Mort violente : événement {date, lieu, causes, victimes/adversaires}.' },
  justiceFacts: { type: 'evenement', sort: 'restructurer', note: 'Faits de justice : événement {procès, juridiction, date, verdict}.' },
  jailed: { type: 'evenement', sort: 'restructurer', note: 'Emprisonnement : événement {lieu (Châtelet…), date, motif}.' },
  importantPosition: { type: 'charge', sort: 'restructurer', note: 'Position politique éminente : charge + employeur (souverain, cour) + date.' },
  exil: { type: 'evenement', sort: 'restructurer', note: 'Exil : événement {départ, destination, dates, motif} extraits du récit.' },

  /* Production textuelle (et opus rattachés ailleurs) */
  science: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine d\'activité littéraire : le conteneur porte déjà le domaine — value devrait être absent ou constant ; à fusionner dans le typage de l\'opus.' },
  religion: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine religieux (voir science).' },
  pratical: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine pratique (voir science).' },
  political: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine politique (voir science).' },
  philosophy: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine philosophique (voir science).' },
  philosophyExtended: { type: 'vocabulaire', sort: 'transformer', note: 'Sous-domaine philosophique : code de la nomenclature à 2 niveaux (voir science).' },
  music: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine musical (voir science).' },
  medicineOpus: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine médical (voir science).' },
  manyFields: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine pluriel : code « plusieurs champs » + liste des domaines concernés.' },
  litterature: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine littéraire (voir science).' },
  justice: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine juridique (voir science).' },
  history: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine historique (voir science).' },
  administrativePractice: { type: 'vocabulaire', sort: 'transformer', note: 'Domaine de la pratique administrative (voir science).' },
  discussedScience: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (science) : sujets = codes/thèses rattachés à l\'opus, pas des phrases.' },
  discussedReligion: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (religion) : voir discussedScience.' },
  discussedPratical: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (pratique) : voir discussedScience.' },
  discussedPolitical: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (politique) : voir discussedScience.' },
  discussedPhilosophyExtended: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (philosophie étendue) : voir discussedScience.' },
  discussedPhilosophy: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (philosophie) : voir discussedScience.' },
  discussedMedicine: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (médecine) : voir discussedScience.' },
  discussedLitterature: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (littérature) : voir discussedScience.' },
  discussedJustice: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (justice) : voir discussedScience.' },
  discussedHistory: { type: 'vocabulaire', sort: 'transformer', note: 'Sujets discutés (histoire) : voir discussedScience.' },
  title: { type: 'oeuvre', sort: 'transformer', note: 'Titre d\'opus : notice œuvre, marqueurs &…& convertis en lien.' },
  titleVariant: { type: 'oeuvre', sort: 'transformer', note: 'Variante de titre rattachée à la notice œuvre (attribut de forme, pas une œuvre distincte).' },
  versionWork: { type: 'oeuvre', sort: 'transformer', note: 'Œuvre originale dont il existe une version : pointe vers la notice œuvre canonique.' },
  editorialWork: { type: 'source', sort: 'transformer', note: 'Travail éditorial moderne sur l\'opus : édition critique (référence + éditeur).' },
  modernEdition: { type: 'source', sort: 'transformer', note: 'Édition moderne : citation + identifiant (ISTC/GW quand applicable).' },
  editionBefore1700: { type: 'source', sort: 'restructurer', note: 'Édition ancienne (« Ed. Paris %1526% in &Opera& ») : lieu + date + titre d\'édition extraits ; ISTC si connu.' },
  incipits: { type: 'texte', sort: 'transformer', note: 'Incipit latin : texte nu, le préfixe de convention « Inc. : » devient un attribut ; « Inc. : \\" » (vide) = anomalie dataquality.' },
  colophon: { type: 'texte', sort: 'transformer', note: 'Colophon / explicit latin : préfixe « Expl. : » → attribut.' },
  manuscrits: { type: 'source', sort: 'transformer', note: 'Témoin manuscrit : cote + dépôt (institution) ; mentions d\'atelier (« /Non retenu par LANZA et TOSTE. ») à requalifier.' },
  dateAndPlace: { type: 'evenement', sort: 'restructurer', note: 'Date et lieu de composition : {date ISO, lieu uri} ; « ? » et « /Attribution incertaine » → attribut certitude.' },
  dedicaceOrAdress: { type: 'personne', sort: 'restructurer', note: 'Dédicace / destinataire : personne typée + rôle « dédicataire » extrait de « Adressé à $…$ ».' },
  language: { type: 'vocabulaire', sort: 'transformer', note: 'Langue de la version : code ISO 639-2 (« Latin » → lat) ; liste fermée, 9 valeurs observées.' },
  otherLanguage: { type: 'vocabulaire', sort: 'transformer', note: 'Langue secondaire : même liste que language.' },
  context: { type: 'texte', sort: 'restructurer', note: 'Contexte de l\'opus : commentaire + personnes/œuvres citées ($…$, &…&) transformés en liens.' },
  ISTC: { type: 'identifiant', sort: 'transformer', note: 'Numéro ISTC/GW : regex « (ia|st|nb|ge)…\\d{7} » extraite de la phrase (« ISTC ia00589000. »).' },
  undefined: { type: 'source', sort: 'transformer', status: 'à arbitrer', note: '⚠ conteneur « undefined » apparu hors modèle documenté ; contient des references d\'atelier (WEIJERS…, BAMAT…) — requalifier ou absorber dans workReferences.' },

  /* Voyages / Biens / Commissions / Signe / Oralité / Autres */
  travels: { type: 'evenement', sort: 'restructurer', note: 'Voyage/séjour : {destination uri, dates, motif} extraits du récit.' },
  will: { type: 'evenement', sort: 'restructurer', note: 'Testament : événement {date, lieu de dépôt (cote), legs[] avec montants} ; les legs sont typés séparément (cf. gifts).' },
  parisHousing: { type: 'lieu', sort: 'restructurer', note: 'Résidence parisienne : adresse/quartier typé + période extraite du récit fiscal (« taxée en %1282%… »).' },
  otherHousing: { type: 'lieu', sort: 'restructurer', note: 'Autre résidence : lieu + période.' },
  incomes: { type: 'evenement', sort: 'restructurer', note: 'Revenus : revenu typé {montant, devise, date, débiteur(personne/institution)} extrait du récit.' },
  gifts: { type: 'evenement', sort: 'restructurer', note: 'Dons/libéralités : {donateur, bénéficiaire, montant+devise, date, objet} factorisés, récit conservé.' },
  universityCommission: { type: 'charge', sort: 'restructurer', note: 'Commission universitaire : charge + employeur (université) + mission + date.' },
  otherCommission: { type: 'charge', sort: 'restructurer', note: 'Autres commissions : charge + employeur (mandant : pape, roi, chapitre) + date.' },
  otherActivities: { type: 'charge', sort: 'restructurer', note: 'Activités diverses (« Membre de la Confrérie… ») : activité typée + groupe + lieu ; fourre-tout à surveiller.' },
  seals: { type: 'texte', sort: 'conserver', note: 'Description héraldique/glyptique du sceau : texte savant (+ image à terme) ; date et forme = attributs extraits.' },
  emblems: { type: 'texte', sort: 'conserver', note: 'Description des emblèmes : comme seals.' },
  orality: { type: 'charge', sort: 'restructurer', note: 'Prédication / oralité : charge (« prédicateur ») + lieu + période ; narratif sinon.' },
  illustration: { type: 'texte', sort: 'conserver', note: 'Description d\'enluminure/illustration (« calligraphie richement ornée… ») : texte descriptif + sujet &…& vers œuvre, style comme attribut.' },
};

/* Alias de conteneurs : noms de langues utilisés comme conteneurs de versions
   (« versions[].française[].value ») et clés fautives/selon-graphie. */
const CONTAINER_ALIASES = {
  'ISTC-GW': 'ISTC',
  ISTC_GW: 'ISTC',
  française: 'versionLangue',
  latine: 'versionLangue',
  italienne: 'versionLangue',
  allemande: 'versionLangue',
  anglaise: 'versionLangue',
  moyenefrançaise: 'versionLangue',
};
CONTAINERS.versionLangue = {
  type: 'oeuvre',
  sort: 'restructurer',
  note: 'Version traduite/adaptée dans une langue donnée : rattachée à l\'opus source ; la langue est un attribut (code ISO), pas un nom de champ — dénormalisation à corriger à la migration.',
};

const FALLBACK = {
  type: 'texte',
  sort: 'transformer',
  status: 'à arbitrer',
  rule: 'R3:fallback',
  note: 'Aucune règle ne couvre ce chemin : par défaut texte libre à requalifier lors de la revue (étape 4 du mode opératoire).',
};

/* ——— Signaux dataquality calculés depuis l'inventaire ——— */

const MARKER_RE = /[$%&]/;
const NOISE_RE = /[;?.,]$|\s\?$/;

function scalarTypes(node) {
  return node.types.filter((t) => ['string', 'number', 'boolean', 'date', 'objectId', 'long', 'decimal128'].includes(t.type));
}

function isScalarLeaf(node) {
  return (!node.children || node.children.length === 0) && scalarTypes(node).length > 0;
}

function computeSignals(node) {
  const pool = [...(node.topValues || []).map((v) => v.value), ...(node.samples || [])];
  const values = pool.filter((v) => typeof v === 'string');
  const markers = values.filter((v) => MARKER_RE.test(v)).length;
  const noise = values.filter((v) => NOISE_RE.test(v)).length;
  const denom = values.length || 1;
  return {
    occurrences: node.occurrences,
    occurrenceRate: node.occurrenceRate,
    distinct: node.distinct,
    valuesApproximate: Boolean(node.valuesApproximate),
    inlineMarkers: markers / denom >= 0.05,
    punctuationNoise: noise / denom >= 0.2,
  };
}

/* ——— Résolution d'une fiche ——— */

/** Nom du conteneur d'une feuille `value` : dernier segment signifiant. */
function containerOf(path) {
  const segs = path.split('.');
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i].replace(/\[\]$/, '');
    if (!s || s === 'value') continue;
    return s;
  }
  return segs[0].replace(/\[\]$/, '');
}

/**
 * Dérive la fiche cible d'une feuille `value`.
 * Retourne {type, sort, status, rule, note, cardinalite}.
 */
export function deriveFiche(node) {
  const path = node.path;
  const inArray = node.name.endsWith('[]') || path.includes('[].');
  const cardinalite = inArray ? 'plusieurs par conteneur' : 'unique par notice';

  const finish = (f, rule) => ({
    ...f,
    rule: rule || f.rule,
    cardinalite: f.cardinalite || (inArray ? 'plusieurs par conteneur' : 'unique par notice'),
    status: f.status || 'proposé',
    sort: f.sort || 'transformer',
  });

  // R1 — dictionnaire des conteneurs
  const raw = containerOf(path);
  const container = CONTAINER_ALIASES[raw] || raw;
  if (CONTAINERS[container]) {
    const f = CONTAINERS[container];
    const alias = CONTAINER_ALIASES[raw];
    return finish({ ...f, rule: `R1:${raw}${alias ? `→${alias}` : ''}` });
  }

  // R2 — conteneurs de langues sous `versions[]` (dénormalisation du modèle).
  if (/\.versions\[\]\./.test(path) && CONTAINERS.versionLangue) {
    return finish({
      ...CONTAINERS.versionLangue,
      rule: `R2:${raw}→versionLangue`,
      status: 'à arbitrer',
    });
  }

  // R3 — repli
  return finish(FALLBACK);
}

/* ——— Construction du modèle cible complet ——— */

/** Agrège les fiches des feuilles d'un sous-arbre (pour les nœuds conteneurs). */
function aggregate(node, fiches) {
  if (isScalarLeaf(node)) return null;
  const counts = new Map();
  let scalar = 0;
  let arbitrer = 0;
  const walk = (n) => {
    if (isScalarLeaf(n)) {
      scalar += 1;
      const f = fiches.get(n.path);
      if (f) {
        counts.set(f.type, (counts.get(f.type) || 0) + 1);
        if (f.status === 'à arbitrer') arbitrer += 1;
      }
      return;
    }
    (n.children || []).forEach(walk);
  };
  walk(node);
  if (scalar === 0) return null;
  const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    type: dominant[0],
    sort: 'n/a',
    status: arbitrer > 0 ? 'à arbitrer' : 'proposé',
    rule: 'AGG',
    note: `Conteneur « observation » — ${scalar} feuille(s) value typée(s), type dominant « ${SEMANTIC_TYPES[dominant[0]].label} » (${dominant[1]}/${scalar}).`,
    leaves: scalar,
    dominantShare: Math.round((dominant[1] / scalar) * 100),
  };
}

/* ——— Couche d'édition manuelle (overrides) ———
 * Les fiches dérivées par règles restent la source générée ; les corrections
 * humaines (page Analyse → ⚙ Paramétrer) sont stockées dans un fichier
 * d'overrides fusionné par-dessus le modèle, identifiables (`edited: true`).
 * Supprimer l'entrée d'override = retour à la règle. */

export const TARGET_SORTS = ['conserver', 'transformer', 'restructurer', 'fusionner', 'abandonner'];
export const TARGET_STATUSES = ['proposé', 'à arbitrer', 'validé'];

/** Valide/assainit un patch de fiche venant de l'UI. Retourne {ok, patch|error}.
 * `types` = typologie effective (code + registre local) pour la validation du type. */
export function sanitizeTargetPatch(body, types = SEMANTIC_TYPES) {
  const patch = {};
  if (body.type !== undefined) {
    if (!types[body.type]) return { ok: false, error: `type cible inconnu : ${body.type}` };
    patch.type = body.type;
  }
  if (body.sort !== undefined) {
    if (!TARGET_SORTS.includes(body.sort)) return { ok: false, error: `sort inconnu : ${body.sort}` };
    patch.sort = body.sort;
  }
  if (body.status !== undefined) {
    if (!TARGET_STATUSES.includes(body.status)) return { ok: false, error: `statut inconnu : ${body.status}` };
    patch.status = body.status;
  }
  if (body.cardinalite !== undefined) {
    if (typeof body.cardinalite !== 'string' || body.cardinalite.length > 120) {
      return { ok: false, error: 'cardinalité invalide' };
    }
    patch.cardinalite = body.cardinalite.trim();
  }
  if (body.note !== undefined) {
    if (typeof body.note !== 'string' || body.note.length > 4000) {
      return { ok: false, error: 'note invalide (4 000 caractères max)' };
    }
    patch.note = body.note.trim();
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: 'rien à enregistrer' };
  return { ok: true, patch };
}

/** Applique les overrides sur un modèle cible (fusion, marque `edited`).
 * La validation du type se fait sur la typologie effective du modèle
 * (code + registre local des types). */
export function applyOverrides(model, overrides) {
  for (const [p, patch] of Object.entries(overrides || {})) {
    const base = model.fields[p];
    const clean = sanitizeTargetPatch(patch, model.types || SEMANTIC_TYPES);
    if (!clean.ok) continue; // un override corrompu n'empoisonne pas le modèle
    model.fields[p] = {
      ...(base || { rule: 'OVR:manuel', status: 'proposé', sort: 'transformer' }),
      ...clean.patch,
      rule: base ? base.rule : 'OVR:manuel',
      edited: true,
      editedAt: patch.editedAt || model.fields[p]?.editedAt || null,
    };
  }
  return model;
}

/** Recalcule les stats agrégées après fusion (mêmes clés que la génération). */
export function recomputeStats(model) {
  const stats = { scalar: 0, container: 0, byType: {}, bySort: {}, byStatus: {}, arbitrer: [] };
  const bump = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };
  for (const [p, f] of Object.entries(model.fields)) {
    if (f.rule === 'AGG') { stats.container += 1; continue; }
    stats.scalar += 1;
    bump(stats.byType, f.type);
    bump(stats.bySort, f.sort);
    bump(stats.byStatus, f.status);
    if (f.status === 'à arbitrer') stats.arbitrer.push(p);
  }
  model.stats = stats;
  return model;
}

/** Construit le modèle cible complet depuis un inventaire.
 * Retourne {meta, types, fields} — fields indexé par chemin.
 */
export function buildTargetModel(inventory) {
  const nodes = [];
  const walk = (n) => {
    nodes.push(n);
    (n.children || []).forEach(walk);
  };
  inventory.categories.forEach((c) => c.fields.forEach(walk));

  const fiches = new Map();
  const stats = { scalar: 0, container: 0, byType: {}, bySort: {}, byStatus: {}, arbitrer: [] };
  const bump = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };

  // Passe 1 : feuilles scalaires (fiches dérivées par règles).
  for (const n of nodes) {
    if (!isScalarLeaf(n)) continue;
    const f = deriveFiche(n);
    f.signals = computeSignals(n);
    fiches.set(n.path, f);
    stats.scalar += 1;
    bump(stats.byType, f.type);
    bump(stats.bySort, f.sort);
    bump(stats.byStatus, f.status);
    if (f.status === 'à arbitrer') stats.arbitrer.push(n.path);
  }
  // Passe 2 : nœuds conteneurs (agrégation des feuilles descendantes).
  for (const n of nodes) {
    if (isScalarLeaf(n)) continue;
    const agg = aggregate(n, fiches);
    if (agg) {
      fiches.set(n.path, agg);
      stats.container += 1;
    }
  }

  // Le modèle est la dérivation PURE par règles. Les corrections humaines
  // vivent dans `target-overrides.json` et sont fusionnées à la volée
  // (serveur) ou à l'export (build), jamais mélangées ici — c'est ce qui rend
  // « rétablir la règle » toujours correct.
  return {
    meta: {
      sourceInventory: {
        generatedAt: inventory.meta.generatedAt,
        documentsScanned: inventory.meta.documentsScanned,
        fieldCount: inventory.meta.fieldCount,
      },
      generatedAt: new Date().toISOString(),
      tool: 'studium-dataquality/bin/build-target.js',
      rulesVersion: '2.0.0',
      doc: 'docs/mode-operatoire-modele-cible.md',
    },
    types: SEMANTIC_TYPES,
    sorts: TARGET_SORTS,
    statuses: TARGET_STATUSES,
    stats,
    fields: Object.fromEntries(fiches),
  };
}

/**
 * Fusionne les overrides dans un modèle : produit `fields` = merged et
 * `base` = snapshots purs des chemins édités (pour permettre le reset).
 * N'a pas d'effet de bord sur le modèle d'entrée (clone peu profond).
 */
export function withOverrides(model, overrides) {
  const merged = { ...model, fields: { ...model.fields }, base: { ...(model.base || {}) } };
  for (const p of Object.keys(overrides || {})) {
    if (merged.fields[p] && !merged.base[p]) merged.base[p] = merged.fields[p];
  }
  applyOverrides(merged, overrides);
  recomputeStats(merged);
  return merged;
}
