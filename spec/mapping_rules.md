# Spécification de mapping — Prosopography JSON → Graphe DAPHNE (modèle factuoïde)

Complète et prolonge `spec_rg.md` (règles R1–R3 conservées et harmonisées).

Sources :
- **Modèle source** : JSON « prosopography » — `api/types/Prosopography.js`,
  `batchs/src/rawFilesParser/types.js`, et les fiches réelles de référence
  (`neo4j/487.json`, `neo4j/50875.json`, …).
- **Modèle cible** : `schémaDAPHNE_v2.jpg` (modèle factuoïde).
- **Notes** : `« … »` = valeur littérale ; `X[]` = tableau ; `→` = « génère ».
  Les noms de nœuds et de relations sont ceux du schéma DAPHNE.

---

## A. Conventions générales

### Définition : entrée d'information (EI)

Dans toutes les sections de parcours, la plus petite unité est une EI :

```
{ value: string,
  meta: { dates[], names[], places[], institutions[], titles[] },
  comment: string[],
  reference: string[] }
```

Le tableau `[EI]` d'un champ génère un nœud par EI. Les métadonnées `dates`,
`names`, `places`, `institutions`, `titles` sont la source principale des
nœuds et relations périphériques (règles R6 à R12).

### Normalisation (appliquée à toute valeur, avant mapping)

- suppression des balises syntaxiques FJPG : `$`, `£`, `%`, `*`, `&`, `=`
  (devient espace), tabulations ;
- un `/` initial signale un commentaire : la valeur est mise en `notes`, pas
  en `description` ;
- ponctuation finale (`.`, `,`, `;`, `:`) supprimée pour les clés de fusion,
  conservée dans `original_text` ;
- `value` vide, `?` seul, ou `?MS.` : **aucun nœud n'est créé** (placeholder).

### Clés de fusion

- `norm_key` : minuscules, sans accents, sans ponctuation (dédoublonnage
  global des `Place`, `Zone`, `Moral entity`, `Person`, `Document`, `Role`,
  `Rank`, `GroupP`) ;
- les `Factoid`, `Name` sont propres à la fiche : clé préfixée
  `<mongo_id>:<section>:<champ>:<sha1(value)>`.

### Notation des relations

Une relation DAPHNE est n-aire dans le schéma (ellipse reliant plusieurs
entités). Dans le graphe, elle est instanciée en arc dont les extrémités sont
précisées entre parenthèses, avec ses propriétés d'attribut.

---

## B. Règles génériques de mapping d'une EI

#R1
Chaque prosopography génère un nœud `PhysicalPerson` dont la propriété
`reference` correspond à l'attribut `reference` de l'objet de départ
(`_id` est conservé comme clé d'identité interne).

#R2
Le champ `identity.name.value[]` de la prosopography doit générer un nœud
`Name` ayant comme propriété `completeName` la valeur `identity.name.value`,
et ayant un lien avec le nœud `PhysicalPerson` de type `Main_name`
{certainty} (attribut du schéma : `Main_name`).

#R3
Le champ `identity.nameVariant.value[]` de la prosopography doit générer un
nœud `Name` pour chaque valeur ayant comme propriété `completeName` la valeur
`identity.nameVariant.value[]`, et ayant un lien avec le nœud `PhysicalPerson`
de type `Named` {certainty}.

#R4
**Patron « Factoid »** : chaque EI d'un champ de parcours (`origin`,
`relationalInsertion`, `curriculum`, `ecclesiasticalCareer`,
`professionalCareer`, `politicalCareer`, `travels`, `commissions`, `assets`,
`distinctiveSign`, `orality`, `otherActivities`) génère :
- un nœud `Factoid` {
  `description` ← `value` normalisée,
  `original_text` ← `value` brute,
  `notes` ← `comment[]` concaténés,
  `certainty` ← R13,
  `problem` ← vide sauf marqueur explicite } ;
- une relation `Participate` {certainty} entre le `PhysicalPerson` de la
  fiche et ce `Factoid` ;
- une relation `HasType` {certainty} vers un nœud `FactoidType` déduit du
  champ (R14) ;
- le nom du champ JSON est conservé comme propriété `role` de `Participate`
  en attendant le thésaurus `Role` (voir Point ouverts Q3).

#R5
Le champ `reference[]` d'une EI génère pour chaque chaîne :
- un nœud `Document` { `name` ← référence normalisée, `source_id` ←
  `source:<norm_key>` } (déduplication : `WEIJERS: 1 (1994), 56-58.` et
  `WEIJERS: 1, 56-58.` = un seul nœud, R12) ;
- une relation `ReferTo` {certainty, `volume`, `pages`} du `Factoid` (ou du
  `Document` en contexte production, R74) vers ce `Document` source.
`volume`/`pages` sont extraits du motif `SIGLE: volume, pages` quand il est
présent.

#R6
Le champ `meta.dates[]` d'une EI génère :
- un nœud `Time` — `Instant` si `type=SIMPLE` (`instant_id`), `TimeInterval`
  si `type=INTERVAL` (`interval_id`, `begin` ← `startDate.date`, `finish` ←
  `endDate.date`) ; `granularity` déduit de la précision de la date saisie
  (année seule = `year`) ;
- une relation `OccuredAt` {certainty, `datingType`, `precision`} du
  `Factoid` vers ce `Time`.
`datingType` ← lexique de la valeur : `vers|environ|circa` → `approximatif`,
`avant|avant le` → `ante`, `après|depuis` → `post`, sinon `exact` (Q4).

#R7
Si une EI porte plusieurs `meta.dates[]`, créer autant de nœuds `Time` et de
relations `OccuredAt`. Si la même date apparaît deux fois, fusionner
(nœuds identiques par `norm_key`).

#R8
Le champ `meta.places[]` d'une EI génère un nœud `Place` {`place_description`
← nom normalisé} et une relation `TookPlaceAt` {certainty, `precision`} du
`Factoid` vers ce `Place`. (Pas de `Place` si la « place » est en réalité une
œuvre ou un objet, détecté via `meta.titles` — ex. « sentence sur le
Talmud ».)

#R9
Le champ `meta.zone`/`meta.zones` (ou un lieu identifié comme région — voir
Q8) génère un nœud `Zone` {`zone_description`} et une relation `TookPlaceIn`
{certainty, `precision`} du `Factoid` vers cette `Zone`. La relation
`isLocated` {certainty} Place→Zone est créée quand les deux sont présents
dans la même EI.

#R10
Le champ `meta.institutions[]` d'une EI génère un nœud `Moral entity` et une
relation `hasRoleIn` du `Factoid` vers ce `Moral entity` (rôles de
fonction : `hasFunctionIn`, cf. sections G et H). Le nom de l'institution est
nettoyé des ponctuations parasites (« Eberbach, » → « Eberbach »).

#R11
Les personnes citées — mentions `$Nom, qualité$` dans `value`/`comment` et
champ `meta.names[]` — génèrent un nœud `Person` {`shortdesc` ← partie après
la première virgule, nom normalisé pour `norm_key`}. Le nom déjà porté par la
fiche (`identity.name`/`nameVariant`) ne produit pas de `Person` distinct :
il pointe vers le `PhysicalPerson` de la fiche. La relation qui rattache ce
`Person`/`PhysicalPerson` au `Factoid` dépend du champ (R18–R24,
`ConnectedBy` {`kinship`, certainty} ou `LinkedTo` {`link_type`, certainty}).

#R12
Le champ `meta.titles[]` d'une EI (hors `textualProduction`) génère un nœud
`Document` {name ← titre} et une relation `LinkedTo` {link_type:
`œuvre citée`, certainty} depuis le `Factoid`.

#R13
`certainty` (attribut du schéma sur presque toutes les relations) est calculé
sur la valeur brute : présence de `?` → `uncertain` ; mots `douteux`,
`incertain`, `probable`, `attribution douteuse` → `probable` ; sinon
`certain`. Il est porté par le `Factoid` et dupliqué sur les relations
`ReferTo`, `OccuredAt`, `TookPlaceAt`, `TookPlaceIn`, `Main_name`, `Named`
issues de la même EI.

#R14
Chaque champ JSON identifié correspond à un nœud `FactoidType`
{`description` ← libellé français du manuel de la base}, relié par `HasType`.
Exemples : `origin.birthPlace` → « Naissance », `curriculum.university` →
« Études universitaires », `travels.travels` → « Déplacement ». La liste
contrôle complète est un **point ouvert** (Q3).

---

## C. Section `identity`

#R15
`identity.shortDescription.value` → propriété `shortdesc` du `PhysicalPerson`
(attribut hérité de `Person` via la généralisation XT du schéma). Pas de
`Factoid`.

#R16
`identity.gender.value` (`male`|`female`) → propriété `genre` du
`PhysicalPerson`. Codage cible à fixer (Q9).

#R17
`identity.datesOfActivity` → propriété `activityPeriod` du `PhysicalPerson`
(valeur normalisée, ex. « 1190-1240 ») ; génère en outre un `TimeInterval`
(R6) relié au `PhysicalPerson` par `AsOf` {certainty}, et la médiane
`identity.activityMediane.value` (et `extras.activityMediane`, année seule) →
`Instant` relié par `AsOf` (Q6).

#R18
`identity.datesOfLife` → un `Factoid` de type « Dates de vie » (R4) relié au
`PhysicalPerson` par `Participate`, avec `OccuredAt` vers le `TimeInterval`
(`begin` ← `startDate`, `finish` ← `endDate`). Le schéma DAPHNE ne prévoit
pas de séparation naissance/mort : **ne pas** la déduire (Q5).

#R19
`identity.status.value` (ex. « Maître ») → nœud `Role` {`role_description`}
+ `Factoid` de type « Statut » rattaché au `PhysicalPerson` (R4, `Participate`
vers le `Role`). Alternative `PropertyName`/`HasProperty` : voir Q7.

---

## D. Section `origin`

#R20
`origin.birthPlace` → `Factoid` « Naissance » (R4) ; `meta.places` → `Place`
+ `TookPlaceAt` (R8) ; si un diocèse/zone est identifiable,
`isLocated` Place→Zone (R9).

#R21
`origin.diocese` → `Factoid` « Diocèse d'origine » (R4) + rattachement :
`Moral entity` du diocèse via `hasRoleIn` (R10) **ou** `Zone` via
`TookPlaceIn` (R9). Tranché par la ressource
`api/resources/json/dioceses-studium-points.json` (Q8) : diocèses listés →
`Zone`, sinon `Moral entity`.

#R22
`origin.movesInOutParis` → EI génériques (R4–R11) : Factoid « Mobilité » ;
les `$...$` de la valeur (`$CLÉMENT VII$`) → `Person` + `LinkedTo`
{link_type: `mention`, certainty}.

---

## E. Section `relationalInsertion`

#R23
`socialClassOrigin` et `personalSocialClass` → `Factoid` (« Classe sociale
d'origine » / « Classe sociale ») + `HasProperty` {certainty} vers un nœud
`PropertyName` {`propertyName_label` = « classe sociale »} ; la valeur
(« Noble ») est portée par `Factoid.description` (alternative `Object`/
`Impact` : Q10).

#R24
`familyNetwork` → `Factoid` « Réseau familial » ; chaque `Person` extrait
(R11) est relié au `PhysicalPerson` de la fiche par `ConnectedBy`
{`kinship`, certainty}. `kinship` extrait du texte (« Son père est », « sa
mère », « oncle », « frère », « neveu », « tuteur »…) — lexique à normaliser
(Q1). Si aucune parenté identifiable : `LinkedTo` {link_type:
`relation familiale`}.

#R25
`personalServicesRelationship` → `Factoid` « Service » + `Role` « serviteur/
chapelain etc. » via `Participate` + `LinkedTo` {link_type: `service`} vers le
`Person` du serviteur (mention `$...$`) + `hasRoleIn` le cas échéant.

#R26
`friends` → `Factoid` « Amitié/enimitié » + `LinkedTo` {link_type: `amitié`,
certainty} vers chaque `Person` (R11). Qualifié par la présence de mots
« ennemi », « adversaire » → link_type `inimitié`.

#R27
`controversyOrDebates` → `Factoid` « Controverse » + `LinkedTo` {link_type:
`controverse`} vers les `Person` cités ; si la controverse cite une œuvre
(`meta.titles`), `LinkedTo` {link_type: `objet du débat`} vers le `Document`
(R12).

#R28
`connectionsWith` → `Factoid` « Relation personnelle » + `LinkedTo`
{link_type: `relation`, certainty} vers les `Person` cités.

#R29
`memberOfGroups` → nœud `GroupP` {`group_descr` ← `value`} + relation
`PersonGroup` {certainty} entre le `PhysicalPerson` et le `GroupP` (pas de
`Factoid` systématique, sauf datation : alors Factoid + rattachement). Une
`GroupP` peut être rattachée à une `Moral entity` par `IsLinkedTo`
{certainty} et à un autre `GroupP` par `Subset` {certainty} (Q11).

#R30
`politicalRelationships` → `Factoid` « Relation politique » + `LinkedTo`
{link_type: `politique`} vers `Person` + `hasRoleIn` vers `Moral entity`
(R10).

#R31
`professionalRelationships` → `Factoid` « Relation professionnelle » +
`LinkedTo` {link_type: `professionnelle`} vers `Person`.

#R32
`willExecutor` → `Factoid` « Exécution testamentaire » + `LinkedTo`
{link_type: `exécution testamentaire`} vers le testateur `Person` (R11).

#R33
`studentProfessorRelationships` → `Factoid` « Relation maître-élève » +
`LinkedTo` {link_type: `discipline`, certainty} vers le `Person` concerné
(« Son maître est $ALBERT le Grand$ » → link de la fiche vers ALBERT ;
si le texte inverse « X est son élève », inverser le sens).

---

## F. Section `curriculum`

#R34
`preUniversity` → `Factoid` « Formation préscolaire/universitaire » + `Role`
« écolier » + `TookPlaceAt`/`hasRoleIn` selon R8/R10.

#R35
`university` → `Factoid` « Études universitaires » + `Role` « étudiant » via
`Participate` + `hasRoleIn` (l'université, `Moral entity`) + `TookPlaceAt`
(ville, R8) + `OccuredAt` (R6). Ex. « Paris vers 1180-1225 » : Place=Paris,
TimeInterval=1180→1225, datingType=`approximatif`.

#R36
`grades` → nœud `Rank` {`rankname` ← grade (« Maître ès arts », « bachelier »
…)} + `Participate` {certainty} Factoid↔Rank ; le lieu d'obtention via
`TookPlaceAt` (parenthèses « (Paris) » extraites de `value` → `Place`).

#R37
`universityCollege` → `Factoid` « Collège » + `belongedTo` vers la `Moral
entity` du collège (R10 renforcé : appartenance institutionnelle).

#R38
`collegeFundations` → `Factoid` « Fondation de collège » + `Role`
« fondateur » + `hasRoleIn` vers la `Moral entity` fondée ; la fondation
elle-même peut devenir un nœud `Object` relié par `Impact` {impact_type:
`fondation`, certainty} (Q10).

---

## G. Section `ecclesiasticalCareer`

#R39
`ecclesiasticalStatus` → nœud `Role` {`role_description` : diacre, prêtre,
sous-diacre…} + `Participate` {certainty} du `PhysicalPerson` au travers d'un
`Factoid` « Statut ecclésiastique ».

#R40
`secularPosition` → `Factoid` « Position séculière » + `Role` + `hasRoleIn`.

#R41
`benefits` → `Factoid` « Bénéfice » + nœud `Object` {`object_description` ←
bénéfice, `value` ← revenu éventuel} relié par `Impact` {impact_type:
`bénéfice`, certainty, quantity} + `hasRoleIn` vers la `Moral entity` du
bénéfice (prieuré, cure, doyennerie).

#R42
`regularOrder` → `belongedTo` {certainty} vers la `Moral entity` de l'ordre
(« Dominicain ») + `Factoid` « Ordre régulier » daté par `OccuredAt` si
`meta.dates` (vêture, profession).

#R43
`regularFunctions` → `Factoid` « Fonction dans l'ordre » + `Role`
(maître des novices, provincial…) + `hasFunctionIn` vers la `Moral entity`
d'exercice (couvent, province).

#R44
`popFunctions` (fonctions pontificales/curie) → `Factoid` « Fonction
pontificale » + `Role` + `hasFunctionIn` vers la curie/le pape (`Moral
entity`) ; `LinkedTo` {link_type: `protecteur`} vers les `Person` cités.

#R45
`otherFunctions` → `Factoid` « Fonction » générique (R4–R11).

#R46
`communityFundations` → `Factoid` « Fondation » + `hasRoleIn` (communauté
fondatrice) + `Impact` {impact_type: `fondation`, quantity} si un bien ou une
somme est nommé (nœud `Object`).

---

## H. Section `professionalCareer`

#R47
Chaque champ → `Factoid` (R4) + `Role` via `Participate` + `hasRoleIn` /
`hasFunctionIn` vers les `Moral entity` (R10) + `LinkedTo`/`ConnectedBy` vers
les `Person` (R11). Correspondance `Role` par défaut :
- `professorOrPerceptor` → rôle « professeur/précepteur » ; les élèves ou
  maîtres cités en `$…$` → `LinkedTo` {link_type: `discipline`} ;
- `universityFunction` → rôle + `hasFunctionIn` vers l'université ;
- `lawFunction` → rôle « juriste/avocat/procureur » ;
- `propertiesAdministrator` → rôle « administrateur » + `hasRoleIn` vers la
  `Moral entity` dont les biens sont gérés + `Object` (biens) via `Impact` ;
- `townAdministrator` → rôle + `hasRoleIn` vers la commune (`Moral entity`)
  et `TookPlaceAt` (ville) ;
- `culturalFunction` → rôle + `hasFunctionIn` ;
- `kingdowChurchFunction`, `kingdomCulturalFunction`,
  `kingdomVariousFunction` → rôle + `hasRoleIn` vers le royaume
  (`Moral entity`, ex. France, Aragon) — attention au nom de champ fautif
  `kingdow` (Q12) ;
- `royalAdministration` → idem + `Role` ;
- `localAdministrationFunction` → rôle + `hasRoleIn` (Moral entity locale) ;
- `representation` → Factoid « Mission/représentation » + `LinkedTo`
  {link_type: `mandataire`} vers le mandant `Person` + `TookPlaceAt` du lieu
  de mission ;
- `business` → rôle (« médecin », « marchand »…) + `LinkedTo` {link_type:
  `client/proTECTeur`} vers les `Person` servis ;
- `medicine` → rôle « médecin » + `LinkedTo` vers les patients `Person` ;
- `otherJob` → rôle libre depuis `value`.

---

## I. Section `politicalCareer`

#R48
`importantPosition` → `Factoid` « Position importante » + `Role` +
`hasRoleIn`.

#R49
`jailed`, `exil`, `justiceFacts` → `Factoid` (« Emprisonnement », « Exil »,
« Fait de justice ») + `TookPlaceAt`/`TookPlaceIn` des lieux cités +
`OccuredAt` + `LinkedTo` {link_type: `initiateur`} vers les `Person` (R11,
ex. « à l'initiative de $...$ »).

#R50
`violentDeath` → `Factoid` « Mort violente » ; si une date est portée, elle
alimente aussi le `TimeInterval` de R18 via le `Factoid` « Dates de vie »
(fusion par `OccuredAt`).

---

## J. Sections `travels`, `commissions`

#R51
`travels.travels` → `Factoid` « Séjour/voyage » + `TookPlaceAt` (villes) +
`TookPlaceIn` (régions/pays) + `OccuredAt` (R6–R9). Chaque séjour daté de la
même EI crée un arc `OccuredAt` par intervalle (R7).

#R52
`commissions.universityCommission` et `commissions.otherCommission` →
`Factoid` « Commission » + `Role` « membre de commission » + `hasRoleIn` vers
l'institution émettrice + `ReferTo` (R5) ; la mention d'un texte de mission
(`meta.titles`, ex. « les limites du pouvoir… ») → `Document` + `LinkedTo`
{link_type: `mandat`} (R12).

---

## K. Section `assets`

#R53
`assets.parisHousing` / `assets.otherHousing` → `Factoid` (« Logement ») +
`TookPlaceAt` + `Object` {`object_description` ← « maison », `value` ←
contenu} relié par `Impact` {impact_type: `propriété`}.

#R54
`assets.incomes` → `Factoid` « Revenu/rente » + `Object`
{`object_description` ← source du revenu} + `Impact` {impact_type: `revenu`,
quantity ← montant, certainty}. Le montant et la monnaie (florin, livre
parisis…) sont extraits du texte : « un florin » → quantity=1, devise à
normaliser (Q13).

#R55
`assets.will` → `Factoid` « Testament » ; `Person` exécuteurs/légataires
(mentions `$…$`) via `LinkedTo` {link_type: `exécution testamentaire` /
`légataire`} ; chaque legs → nœud `Object` + `Impact` {impact_type: `legs`,
quantity} ; si le testament est cité comme source (R5), le `Document`
correspondant est relié par `ReferTo`.

#R56
`assets.gifts` → `Factoid` « Libéralité/don » + `hasRoleIn` vers la `Moral
entity` bénéficiaire (collège, couvent) + `Impact` {impact_type: `don`,
quantity} vers l'`Object` donné le cas échéant ; `Object` relié à un
`Object_type` par `Correspond` {certainty} (Q10).

---

## L. Sections `distinctiveSign`, `orality`, `otherActivities`

#R57
`distinctiveSign.emblems` et `distinctiveSign.seals` → `Factoid` (« Emblème »,
« Sceau ») + nœud `Object` {`object_description` ← description héraldique,
`value` ← légende} via `Impact` {impact_type: `emblème|sceau`}. Si l'empreinte
est rattachée à un manuscrit précis, relier aussi l'`Exemplaire` par
`LinkedTo` {link_type: `sceau sur`}.

#R58
`orality.orality` (paroles rapportées, surnoms, réputation orale) → `Factoid` « Oralité »
avec `original_text` ← citation brute, `description` ← glose.

#R59
`otherActivities.otherActivities` → `Factoid` « Autre activité » + `Role`
issu de `value` (R4–R11 sans règle spécifique).

---

## M. Section `textualProduction` (œuvres)

### Structure source rappelée

`textualProduction.<section>` = `{value, meta, opus[]}` ; chaque `opus` porte
`mainTitle`, `title[]`, `titleVariant[]`, `dateAndPlace[]`, `language[]`,
`otherLanguage{latine, anglaise, allemande, française, hollandaise, italienne,
espagnole, tchèque, gaélique, danoise, hongroise, galloise, provençale,
polonaise, portugaise, suédoise, grecque, romanche, hébraïque, catalane}`,
`manuscrits[]`, `incipits[]`, `colophon[]`, `editionBefore1700[]`,
`modernEdition[]`, `editorialWork[]`, `dedicaceOrAdress[]`, `versionWork[]`,
`versions[]`, `context[]`, `comment[]`, `reference[]`.

#R60
Chaque `opus` → nœud `Document` {`name` ← `mainTitle` ou premier `title`,
`language` ← `language[]`} : c'est l'œuvre. La clé de fusion est
`<mongo_id>:<section>:<index>:<norm_key(titre)>`.

#R61
(PhysicalPerson)-[:`produit` {certainty}]->(:Document œuvre) pour chaque opus
des sections positives (`religion`, `philosophy`, `philosophyExtended`,
`science`, `medicineOpus`, `litterature`, `justice`, `pratical`, `music`,
`administrativePractice`, `history`, `political`, `manyFields`).

#R62
Sections `discussed*` (`discussedReligion`, `discussedPhilosophy`, …) → même
`Document` + (PhysicalPerson)-[:`produit` {certainty: `probable`}]->(Document)
et `Document.problem` non renseigné (c'est le `Factoid` qui porte `problem`,
Q14) : la discussion d'attribution est matérialisée par une relation
`Implied` {certainty: `probable`, role: `attribution discutée`} du `Document`
vers un `Factoid` « Attribut » rattaché au `PhysicalPerson` (Q14).

#R63
`opus.titleVariant[]` → `Document` distinct quand le titre variant est
substantif, relié à l'œuvre mère par `IsPartOf` {certainty} (attribut du
schéma) ; sinon propriété secondaire de l'œuvre.

#R64
`opus.dateAndPlace[]` → EI (R4–R11) : crée un `Factoid` « Composition/
datation » rattaché par `Participate` à la fois au `PhysicalPerson` et — par
un arc `LinkedTo` {link_type: `porte sur`} — au `Document` œuvre ; les dates
→ `OccuredAt`, les lieux → `TookPlaceAt` (R6, R8). Les valeurs commençant par
`/` (commentaires) vont en `notes` du `Factoid`.

#R65
`opus.editionBefore1700[]` et `opus.modernEdition[]` → nœud `Edition`
{`title` ← référence d'édition, `publicationdate`, `editor`, `pages`
extrais} ; relation (Document œuvre)-[:`Published` {certainty}]->(:Edition).
`editor` ← premier nom de personne de la référence (ex. « LIND (L.R.) ») ;
`publicationdate` ← année (R6) ; `pages` ← motif `p. 65-103`. Extraction
fragile : Q15.

#R66
`opus.editorialWork[]` → `Edition` ou `Document` selon le contenu (travail
éditorial, étude) relié par `ReferTo` {certainty} à l'œuvre (Q15).

#R67
`opus.manuscrits[]` → nœud `Exemplaire` {`reference` ← cote complète,
`sheet` ← folios `f. 164-175`, `archivingLocation` ← ville+bibliothèque,
`scribeName` ← « copié par $X$ »} ; relation
(:Document œuvre)-[:`witnessed`]->(:Exemplaire) ; `IssuedBy` est réservé aux
Document-sources (Q16).

#R68
`opus.incipits[]`, `opus.colophon[]` → nœud `Incipit` {`text`} ;
(:Exemplaire)-[:`contains`]->(:Incipit). **Si le JSON ne rattache pas
l'incipit à un témoin précis** (cas général), l'`Incipit` est rattaché au
`Document` œuvre par la même relation `contains` portée par le premier
`Exemplaire` quand il existe, sinon à l'œuvre (Q16).

#R69
`opus.versions[]` → `Document` enfant {`name` ← `versionWork` ou le titre
spécifique} relié à l'œuvre parente par `IsPartOf` {certainty} +
`DocumentType` « version »/« traduction » par `BelongsTo` {certainty}
(R71).

#R70
`opus.otherLanguage` et les clés `française`, `anglaise`, `allemande`,
`hollandaise`, `italienne`, `espagnole`, `grecque`, `hébraïque`,
`provençale`, `catalane`, `danoise`, `latine`, `suédoise`, `portugaise`,
`gaélique`, `tchèque`, `romanche`, `galloise`, `hongroise` des `versions` →
`Document` traduction (sous-type `Edition`/`Translation` du schéma) portant la
`language` adéquate, relié à l'œuvre par `IsPartOf` {certainty}.

#R71
Chaque sous-section (`religion`, `philosophy`, `science`, …) → nœud
`DocumentType` {`documenttypedescription` ← libellé} ;
(:Document œuvre)-[:`AttachedTo` {certainty}]->(:DocumentType) — relation
d'attachement typologique du schéma. Les sections `discussed*` partagent le
`DocumentType` de leur racine (ex. `discussedReligion` → « Religion »).

#R72
`opus.dedicaceOrAdress[]` → `Factoid` « Dédicace » (R4) relié à l'œuvre par
`LinkedTo` {link_type: `dédicace`} + `ConnectedBy`/`LinkedTo` {link_type:
`dédicataire`} vers le `Person` dédicataire (`$…$`).

#R73
`opus.context[]` → `notes` du `Factoid` « Contexte » relié à l'œuvre
(même patron que R64, link_type `contexte`).

#R74
`opus.reference[]` → `Document` source + (:Document œuvre)-[:`ReferTo`
{certainty, volume, pages}]->(:Document source) (R5 appliqué aux œuvres).

---

## N. Section `bibliography`

#R75
`bibliography.workSources[]` → `Document` source (R5) ; ce sont les sources
manuscrites/éditées des œuvres : relier par `ReferTo` {certainty} au(x)
`Document` œuvre(s) concerné(s) si le `value` contient un titre `meta.titles`,
sinon au `PhysicalPerson` (Q17).

#R76
`bibliography.workReferences[]`, `bookReferences[]` → `Document` source
(sigle ou bibliographie complète) relié au `PhysicalPerson` par une relation
`Implied` {certainty, role: `bibliographie`} (littérature sur la personne). Les
vol. et pages extraits → propriétés `volume`/`pages` si la relation
`ReferTo` est retenue à la place de `Implied` (Q17).

#R77
`bibliography.otherBases[]` → `Document` source {`name` ← base citée,
`language` éventuel} + `Implied` {role: `base de données`} ; si un `MS.` est
cité, créer en plus l'`Exemplaire` correspondant (R67) et le rattacher.

---

## O. Champs de niveau fiche (provenance, non mapped ou faiblement mapped)

#R78
`title` (vedette de la fiche) → propriété `name`/`title` du `PhysicalPerson`
(uniquement comme étiquette de repli si `identity.name` est vide).

#R79
`link`, `raw[]`, `extras` (hors `activityMediane`), `_id` → propriétés de
provenance sur le `PhysicalPerson` (`source_url`, `mongo_id`) ; `raw` n'est
pas converti (réservoir pour rejeu du parseur). Ces champs n'ont pas
d'équivalent dans le schéma DAPHNE : conservés hors graphe ou en propriétés
libres (Q18).

#R80
Clés JSON non reconnues (ex. `undefined` observé dans des opus, `medecine`
vs `medicine`) → journalisées en rapport de migration, jamais ignorées en
silence.

---

## Points ouverts — informations manquantes

Les règles ci-dessus ne peuvent être implémentées sans décider les points
suivants. Ils sont listés avec leur impact.

| # | Question | Impact |
|---|----------|--------|
| Q1 | **Vocabulaire des `kinship`** de `ConnectedBy` (père, mère, frère, oncle, tuteur, neveu…) : liste contrôlée et motif d'extraction à partir du texte français/latin. | R24, R11 |
| Q2 | **Liste des `link_type`** de `LinkedTo` (`amitié`, `inimitié`, `controverse`, `service`, `discipline`, `mandat`, `dédicace`, `mention`, `œuvre citée`, `contexte`, `porte sur`…) : arbitrer et figer le vocabulaire. | R22–R33, R62–R73 |
| Q3 | **Thésaurus `Role` / `Rank` / `FactoidType` / `DocumentType` / `Object_type` / `PropertyName`** : le JSON ne contient que du texte libre ; il faut une liste contrôlée (issue du Manuel de la base Studium ?) et une procédure de normalisation (« Maître ès arts » vs « Maître en arts »). | R4, R14, R34–R47, R71 |
| Q4 | **`datingType` et `precision` d'`OccuredAt`** : le parseur ne fournit que l'année ; décider la dérivation depuis les mots de la valeur (« vers », « avant », « après », « ? ») et la granularité (`granularity`). | R6 |
| Q5 | **`datesOfLife`** : le schéma DAPHNE n'a pas de nœud naissance/mort distincts ; faut-il créer deux `Factoid` typés (naissance / mort) quand le texte le permet, ou un seul Factoid « dates de vie » ? | R18, R50 |
| Q6 | **`activityPeriod` vs `Time`/`AsOf`** : `PhysicalPerson.activityPeriod` est une chaîne ; le `TimeInterval` doit-il coexister (duplication) ou servir seul ? `activityMediane` n'a pas d'attribut dans le schéma : `AsOf` ou propriété libre ? | R17 |
| Q7 | **`identity.status`** : `Role`+`Participate` (choix R19) vs `PropertyName`+`HasProperty`. Trancher. | R19 |
| Q8 | **Diocèse : `Zone` ou `Moral entity`** ? Décision binaire à figer (et appliqueable à toute ville-évêché). La ressource `dioceses-studium-points.json` peut arbitrer. | R21, R9 |
| Q9 | **Codage du `genre`** : `male/female` (JSON) vers le format attendu par `PhysicalPerson.genre` du schéma (M/F, français, URI ?). | R16 |
| Q10 | **`Object` vs `PropertyName`/`HasProperty`** : quand une EI porte un bien/bénéfice/montant, créer `Object`+`Impact` (avec `impact_type` et `quantity` contrôlés) ou une simple propriété ? Vocabulaire `impact_type` à définir (`bénéfice`, `legs`, `don`, `revenu`, `fondation`, `propriété`, `emblème`, `sceau`). | R23, R38, R41, R46, R53–R57 |
| Q11 | **`GroupP`** : distinction groupe social (`Subset`, `IsLinkedTo` vers `Moral entity`) vs personne morale (`Moral entity`+`belongedTo`) ; la frontière JSON est poreuse (`memberOfGroups` vs `universityCollege`). | R29, R37 |
| Q12 | **Coquilles du modèle source** : `kingdowChurchFunction`, `diosese`/`diocese` (api/types), `friends`/`friendsOrEnemies`, `description`/`shortDescription`, `mediane`/`activityMediane`, `origine`/`origin.birthPlace` : figer **le nommage canonique** entre `api/types/Prosopography.js`, `batchs/src/rawFilesParser/types.js` et les données Mongo réelles. | Toutes les règles |
| Q13 | **Montants et monnaies** (`incomes`, `gifts`, legs) : unité cible de `quantity`, conversion/florin/livre, parsing (« un florin » = 1 ?). | R54–R56 |
| Q14 | **`problem` du `Factoid`** : aucun marqueur dans le JSON ; faut-il le dériver des mentions « attribution douteuse », des `?`, ou l'abandonner ? | R4, R62 |
| Q15 | **Extraction `Edition`** : `editor`, `publicationdate`, `pages`, distinction édition ancienne/moderne/travail éditorial reposent sur des motifs regex fragiles ; accepter ou exiger un champ structuré côté saisie ? | R65–R66 |
| Q16 | **Rattachement `Incipit`↔`Exemplaire`** : le JSON attache les incipits à l'œuvre, pas au témoin ; `contains` (1,1 dans le schéma) doit-il être relâché (0,n) ou faut-il un `Exemplaire` vide ? | R67–R68 |
| Q17 | **Sens des arcs `bibliography`** : `Implied` vs `ReferTo` vs `IssuedBy` pour la littérature secondaire sur la personne ; arbitrage à figer. | R75–R77 |
| Q18 | **Métadonnées de fiche** (`link`, `raw`, `extras`, `title`) : hors graphe, propriété libre, ou nœud `Document` de type « fiche » ? | R78–R80 |
| Q19 | **Fiches en double** : plusieurs `_id` pour une même `reference` (observé à l'import Mongo) ; `PhysicalPerson` unique par référence ou par `_id` ? | R1 |
| Q20 | **Relations n-aire du schéma** (`Participate` relie Personne+Rôle+Factoid d'un seul tenant) : le rendu graphe (arcs binaires) doit figer ses extrémités et porteurs de propriétés ; idem pour `TookPlaceAt`/`TookPlaceIn`/`OccuredAt` (Document ? dans l'arité). | R4–R9 |




| # | Réponses | Impact |
|---|----------|--------|
| Q1 | Taxonomie des relations  | R24, R11 |
| Q2 | Taxonomie des relations | R22–R33, R62–R73 |
| Q3 | Taxonomie des professions | R4, R14, R34–R47, R71 |
| Q4 | Question à poser | R6 |
| Q5 | **`datesOfLife`** : deux Factoid naissance et décès | R18, R50 |
| Q6 | **`activityPeriod` vs `Time`/`AsOf`** : `PhysicalPerson.activityPeriod` et  `activityMediane` sont transformés en attribut du noeud Principal de la fiche "PhysicalPerson" | R17 |
| Q7 | **`identity.status`** : le champs doit devenir un Factoid Role + relation Participate | R19 |
| Q8 | **Diocèse :** Un dioceses est une zone | R21, R9 |
| Q9 | **Codage du `genre`** : male => M et female => f | R16 |
| Q10 | **`Object` vs `PropertyName`/`HasProperty`** : une simple propriété | R23, R38, R41, R46, R53–R57 |
| Q11 | **`GroupP`** : Ok pour pa proposition | R29, R37 |
| Q12 | **Coquilles du modèle source** : Bug à corriger | Toutes les règles |
| Q13 | **Montants et monnaies** (`incomes`, `gifts`, legs) : conserver la valeur sous forme de chaine de caractère. | R54–R56 |
| Q14 | **`problem` du `Factoid`** : oui | R4, R62 |
| Q15 | **Extraction `Edition`** : accepter | R65–R66 |
| Q16 | **Rattachement `Incipit`↔`Exemplaire`** : relâché (0,n)  | R67–R68 |
| Q17 | **Sens des arcs `bibliography`** :  `ReferTo` | R75–R77 |
| Q18 | **Métadonnées de fiche** (`link`, `raw`, `extras`, `title`) : nœud `Document` de type « fiche » ? | R78–R80 |
| Q19 | **Fiches en double** : plusieurs `_id` pour une même `reference` (observé à l'import Mongo) ; `PhysicalPerson` unique par référence  | R1 |
| Q20 | **Relations n-aire du schéma** : Il faut ajouter un noeud intermediaire. | R4–R9 |
