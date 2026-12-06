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
  `<reference>:<section>:<champ>:<sha1(value)>` (fusion par référence, D19).

### Notation des relations

Une relation DAPHNE est n-aire dans le schéma (ellipse reliant plusieurs
entités). Par défaut elle est instanciée en arc binaire dont les extrémités
sont précisées entre parenthèses, avec ses propriétés d'attribut.
**Exception (D20)** : seule `Participate` est **réifiée** par un nœud
intermédiaire `(:Participate {certainty, role})` reliant la fiche
(`PhysicalPerson`), le `Factoid` et le `Role`/`Rank` éventuel.

---

## B. Règles génériques de mapping d'une EI

#R1
Chaque prosopography génère un nœud `PhysicalPerson` dont la propriété
`reference` correspond à l'attribut `reference` de l'objet de départ.
**Clé de fusion = `reference` (D19)** : plusieurs `_id` MongoDB d'une même
référence sont réunis dans un seul `PhysicalPerson` ; les identifiants
source sont conservés dans une propriété `mongo_ids` (tableau).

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
  `problem` ← extrait textuel du commentaire posant un problème savant
  (« attribution douteuse », « discuté », question méthodologique ; absent
  si aucun — D14) } ;
- un **nœud intermédiaire `Participate` {certainty}** réifiant la relation
  n-aire du schéma : il relie le `PhysicalPerson` de la fiche, ce `Factoid`
  et le `Role`/`Rank` éventuel (D20) ;
- une relation `HasType` {certainty} vers un nœud `FactoidType` déduit du
  champ (R14) ;
- tant que le `Role` normalisé (taxonomie T3) n'est pas reconnu, le nom du
  champ JSON est conservé comme propriété `role` du nœud `Participate`.

#R5
Le champ `reference[]` d'une EI génère pour chaque chaîne :
- un nœud `Document` { `name` ← référence normalisée, `source_id` ←
  `source:<norm_key>` } (déduplication § A — clés de fusion :
  `WEIJERS: 1 (1994), 56-58.` et
  `WEIJERS: 1, 56-58.` = un seul nœud) ;
- une relation `ReferTo` {certainty, `volume`, `pages`} du `Factoid` (ou du
  `Document` en contexte production, R74) vers ce `Document` source.
`volume`/`pages` sont extraits du motif `SIGLE: volume, pages` quand il est
présent.

#R6
Le champ `meta.dates[]` d'une EI génère :
- un nœud `Time` — `Instant` si `type=SIMPLE` (`instant_id`), `TimeInterval`
  si `type=INTERVAL` (`interval_id`, `begin` ← `startDate.date`, `finish` ←
  `endDate.date`) ;
- une relation `OccuredAt` {certainty} du `Factoid` vers ce `Time`.
`datingType`, `precision` et `granularity` ne sont **pas renseignés pour
l'instant** (D4) : la propriété est simplement absente. La taxonomie T10
est réservée pour un futur enrichissement de la saisie.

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
Le champ `meta.zone`/`meta.zones` (ou un lieu identifié comme région, ou un
diocèse — D8) génère un nœud `Zone` {`zone_description`} et une relation
`TookPlaceIn`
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
figée est la taxonomie **T5** (un type par champ des sections C–N).

---

## C. Section `identity`

#R15
`identity.shortDescription.value` → propriété `shortdesc` du `PhysicalPerson`
(attribut hérité de `Person` via la généralisation XT du schéma). Pas de
`Factoid`.

#R16
`identity.gender.value` → propriété `genre` du `PhysicalPerson`, avec le
codage figé (D9, taxonomie **T7**) : `male` → `M`, `female` → `F`.

#R17
`identity.datesOfActivity` et `identity.activityMediane` (y compris
`extras.activityMediane`) → **simples attributs** du nœud `PhysicalPerson`
(D6) : `activityPeriod` (valeur normalisée, ex. « 1190-1240 ») et
`activityMediane` (année entière). Aucun nœud `Time` ni relation `AsOf`
n'est créé pour ces deux champs d'identité.

#R18
`identity.datesOfLife` → **deux** `Factoid` (D5) : « Naissance » et
« Décès ». Le premier est relié par `OccuredAt` à l'`Instant` de
`startDate.date`, le second à celui de `endDate.date` ; chacun porte sa
propre `certainty` (R13 appliquée à son extrémité) et son nœud
`Participate` (D20). Si une seule extrémité est renseignée, un seul
`Factoid` est créé. Le `TimeInterval` global de `datesOfLife` n'est pas
créé (redondant avec les deux instants).

#R19
`identity.status.value` (ex. « Maître ») → `Factoid` « Statut » + nœud
`Role` {`role_description` ← statut normalisé selon la taxonomie T3},
l'ensemble relié au `PhysicalPerson` par le nœud `Participate` réifié
(D7, D20).

---

## D. Section `origin`

#R20
`origin.birthPlace` → `Factoid` « Naissance » (R4) ; `meta.places` → `Place`
+ `TookPlaceAt` (R8) ; si un diocèse/zone est identifiable,
`isLocated` Place→Zone (R9).

#R21
Un diocèse est une **Zone** (D8) : `origin.diocese` → `Factoid` « Diocèse
d'origine » + nœud `Zone` {`zone_description` ← nom du diocèse, ex.
« Avranches »} + `TookPlaceIn` (R9). Le `Place` de `origin.birthPlace`
présent dans la même fiche lui est rattaché par `isLocated` {certainty}
(ville → diocèse). Les noms absents de
`api/resources/json/dioceses-studium-points.json` sont typés Zone quand
même et signalés au rapport de migration.

#R22
`origin.movesInOutParis` → EI génériques (R4–R11) : Factoid « Mobilité » ;
les `$...$` de la valeur (`$CLÉMENT VII$`) → `Person` + `LinkedTo`
{link_type: `mention`, certainty}.

---

## E. Section `relationalInsertion`

#R23
`socialClassOrigin` et `personalSocialClass` → `Factoid` (« Classe sociale
d'origine » / « Classe sociale ») ; la valeur (« Noble ») reste une
**simple propriété** portée par `Factoid.description` (D10 : pas de nœuds
`PropertyName`, `Object`, pas de relations `HasProperty`, `Impact`).

#R24
`familyNetwork` → `Factoid` « Réseau familial » ; chaque `Person` extrait
(R11) est relié au `PhysicalPerson` de la fiche par `ConnectedBy`
{`kinship`, certainty}. `kinship` extrait du texte (« Son père est », « sa
mère », « oncle », « frère », « neveu », « tuteur »…) et normalisé dans la
taxonomie figée **T1** (D1). Si aucune parenté identifiable : `LinkedTo`
{link_type: `relation familiale`}.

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
{certainty} et à un autre `GroupP` par `Subset` {certainty} (D11).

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
le nœud `Participate` + `hasRoleIn` (l'université, `Moral entity`) + `TookPlaceAt`
(ville, R8) + `OccuredAt` (R6). Ex. « Paris vers 1180-1225 » : Place=Paris,
TimeInterval=1180→1225 ; `datingType` non renseigné (D4).

#R36
`grades` → nœud `Rank` {`rankname` ← grade (« Maître ès arts », « bachelier »
…)} + nœud `Participate` liant `Factoid` et `Rank` (D20) ; le lieu d'obtention via
`TookPlaceAt` (parenthèses « (Paris) » extraites de `value` → `Place`).

#R37
`universityCollege` → `Factoid` « Collège » + `belongedTo` vers la `Moral
entity` du collège (R10 renforcé : appartenance institutionnelle).

#R38
`collegeFundations` → `Factoid` « Fondation de collège » + `Role`
« fondateur » (T3) + `hasRoleIn` vers la `Moral entity` fondée. La
fondation n'est pas réifiée en `Object` (D10) : sa description reste en
`Factoid.description`.

---

## G. Section `ecclesiasticalCareer`

#R39
`ecclesiasticalStatus` → nœud `Role` {`role_description` : diacre, prêtre,
sous-diacre…} + `Participate` {certainty} du `PhysicalPerson` au travers d'un
`Factoid` « Statut ecclésiastique ».

#R40
`secularPosition` → `Factoid` « Position séculière » + `Role` + `hasRoleIn`.

#R41
`benefits` → `Factoid` « Bénéfice » + `hasRoleIn` vers la `Moral entity` du
bénéfice (prieuré, cure, doyennerie). Le bénéfice et son revenu éventuel
restent en `description` (D10 : pas de nœud `Object`, pas de relation
`Impact`).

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
fondatrice) ; le bien ou la somme nommés restent en
`description`/`quantity_text` (D10, D13).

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
  `Moral entity` dont les biens sont gérés (le détail des biens reste en
  `description`, D10) ;
- `townAdministrator` → rôle + `hasRoleIn` vers la commune (`Moral entity`)
  et `TookPlaceAt` (ville) ;
- `culturalFunction` → rôle + `hasFunctionIn` ;
- `kingdowChurchFunction`, `kingdomCulturalFunction`,
  `kingdomVariousFunction` → rôle + `hasRoleIn` vers le royaume
  (`Moral entity`, ex. France, Aragon) — attention au nom de champ fautif
  `kingdow` (D12 : la clé Mongo réelle est `kingdowChurchFunction`, elle
  doit être corrigée à la source, voir § P) ;
- `royalAdministration` → idem + `Role` ;
- `localAdministrationFunction` → rôle + `hasRoleIn` (Moral entity locale) ;
- `representation` → Factoid « Mission/représentation » + `LinkedTo`
  {link_type: `mandataire`} vers le mandant `Person` + `TookPlaceAt` du lieu
  de mission ;
- `business` → rôle (« médecin », « marchand »…) + `LinkedTo` {link_type:
  `client` ou `protecteur` (T2)} vers les `Person` servis ;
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
alimente le `Factoid` « Décès » de R18 (D5) en partageant le même nœud
`Instant` via `OccuredAt`.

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
`TookPlaceAt` ; la description du bien reste en `description` (D10 : pas de
nœud `Object`, pas de relation `Impact`).

#R54
`assets.incomes` → `Factoid` « Revenu/rente » ; le montant et la monnaie
(florin, livre parisis…) sont conservés **sous forme de chaîne** dans la
propriété `quantity_text` (D13), ex. « un florin » ; aucune conversion
numérique, pas de nœud `Object` (D10).

#R55
`assets.will` → `Factoid` « Testament » ; `Person` exécuteurs/légataires
(mentions `$…$`) via `LinkedTo` {link_type: `exécution testamentaire` /
`légataire`} (T2) ; chaque legs reste en `description` avec son montant en
`quantity_text` (D10, D13) ; si le testament est cité comme source (R5), le
`Document` correspondant est relié par `ReferTo`.

#R56
`assets.gifts` → `Factoid` « Libéralité/don » + `hasRoleIn` vers la `Moral
entity` bénéficiaire (collège, couvent) ; l'objet et le montant du don
restent en `description`/`quantity_text` (D10, D13).

---

## L. Sections `distinctiveSign`, `orality`, `otherActivities`

#R57
`distinctiveSign.emblems` et `distinctiveSign.seals` → `Factoid` (« Emblème »,
« Sceau »), la description héraldique et la légende restant en
`description`/`original_text` (D10 : pas de nœud `Object`). Si l'empreinte
est rattachée à un manuscrit précis, relier l'`Exemplaire` par
`LinkedTo` {link_type: `sceau sur`} (T2).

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
`<reference>:<section>:<index>:<norm_key(titre)>` (fusion par référence, D19).

#R61
(PhysicalPerson)-[:`produit` {certainty}]->(:Document œuvre) pour chaque opus
des sections positives (`religion`, `philosophy`, `philosophyExtended`,
`science`, `medicineOpus`, `litterature`, `justice`, `pratical`, `music`,
`administrativePractice`, `history`, `political`, `manyFields`).

#R62
Sections `discussed*` (`discussedReligion`, `discussedPhilosophy`, …) →
même `Document` + (PhysicalPerson)-[:`produit` {certainty: `probable`}]->(:Document) ;
le problème d'attribution est porté par un `Factoid` « Attribut » :
`certainty=probable`, `problem` ← extrait textuel de la discussion ou du
commentaire qui pose la question (D14), relié au `Document` par `LinkedTo`
{link_type: `porte sur`} (patron R64) et au `PhysicalPerson` par
`Participate` réifié (D20).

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
par motifs **acceptée en l'état** (D15) : une propriété non détectée est
simplement absente, sans blocage ni champ structuré exigé à la saisie.

#R66
`opus.editorialWork[]` → `Edition` ou `Document` selon le contenu (travail
éditorial, étude) relié par `ReferTo` {certainty} à l'œuvre (D15).

#R67
`opus.manuscrits[]` → nœud `Exemplaire` {`reference` ← cote complète,
`sheet` ← folios `f. 164-175`, `archivingLocation` ← ville+bibliothèque,
`scribeName` ← « copié par $X$ »} ; relation
(:Document œuvre)-[:`witnessed`]->(:Exemplaire) ; `IssuedBy` est réservé aux
Document-sources (D16).

#R68
`opus.incipits[]`, `opus.colophon[]` → nœud `Incipit` {`text`, `kind` ∈ T9} ;
relation `contains` **relâchée en 0,n** (D16) :
`(Exemplaire)-[:contains]->(Incipit)` quand le JSON rattache l'incipit à un
témoin précis (cas rare), sinon `(Document œuvre)-[:contains]->(Incipit)`
directement (cas général). Pas de nœud `Exemplaire` artificiel.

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
`bibliography.workSources[]` → `Document` source (R5) relié par `ReferTo`
{certainty} (D17) : au `Document` œuvre quand le `value` contient un titre
`meta.titles` identifiant l'œuvre, sinon au `Document` « Fiche » (D18).

#R76
`bibliography.workReferences[]`, `bookReferences[]` → `Document` source
(sigle ou bibliographie complète) relié par `ReferTo` {certainty, `volume`,
`pages`} (D17) au nœud `Document` « Fiche » (D18) qui décrit la personne ;
vol./pages extraits par le motif R5.

#R77
`bibliography.otherBases[]` → `Document` source {`name` ← base citée} +
`ReferTo` depuis la « Fiche » (D17) ; un `DocumentType` « base de données »
s'y applique (patron R71). Si un `MS.` est cité, créer en plus l'`Exemplaire`
correspondant (R67).

---

## O. Champs de niveau fiche (provenance, non mapped ou faiblement mapped)

#R78
`title` (vedette de la fiche) → propriété `name` du nœud `Document`
« Fiche » (D18, R79), et à défaut étiquette du `PhysicalPerson` si
`identity.name` est vide.

#R79
Les méta-données de fiche sont matérialisées par un nœud `Document`
« Fiche » (D18), unique par référence :
{`source_id` ← `fiche:<reference>`, `name` ← `title`, `link` ← `link`} ;
- typé par le nœud `DocumentType` « Fiche » via `AttachedTo` {certainty} ;
- relié au `PhysicalPerson` par `LinkedTo` {link_type: `fiche de`} (T2) ;
- il porte les `reference` et `mongo_ids`, et sert de point d'attache des
  références bibliographiques (R75–R77).
Les payloads `raw[]` et `extras` ne sont **pas exportés** dans le graphe
(réservoir de rejeu du parseur, conservé dans MongoDB).

#R80
Clés JSON non reconnues (ex. `undefined` observé dans des opus, `medecine`
vs `medicine`) → journalisées en rapport de migration, jamais ignorées en
silence.

---

## Points ouverts — informations manquantes

Ces questions ont toutes été **tranchées** : les décisions consolidées
(D1–D20) figurent en section P et les taxonomies qui en découlent en
section Q. Le tableau ci-dessous est conservé comme historique ; chaque
règle du corps du document renvoie désormais aux décisions `Dx` et non
plus aux questions `Qx`.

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

---

## P. Décisions consolidées

Les réponses ci-dessus sont reformulées comme décisions normatives. Une
décision prime sur tout texte de règle antérieur en cas de contradiction.

| ID | Décision | Règles impactées |
|----|----------|------------------|
| D1 | `ConnectedBy.kinship` : vocabulaire **figé** → taxonomie T1 (parentés). | R11, R24 |
| D2 | `LinkedTo.link_type` : vocabulaire **figé** → taxonomie T2 (types de lien). T1 et T2 sont deux taxonomies distinctes. | R12, R22–R33, R47, R49–R57, R62–R73, R79 |
| D3 | Vocabulaires contrôlés → taxonomies T3 (`Role`/professions), T4 (`Rank`/grades), T5 (`FactoidType`), T6 (`DocumentType`). Les listes `Object_type`/`PropertyName` deviennent sans objet (D10). | R4, R14, R19, R34–R47, R71 |
| D4 | `OccuredAt.datingType`, `OccuredAt.precision`, `Time.granularity` : **non renseignés pour l'instant** (propriétés absentes). Taxonomie T10 réservée. | R6, R35 |
| D5 | `identity.datesOfLife` → **deux `Factoid`** : « Naissance » et « Décès », chacun relié à son `Instant`. | R18, R50 |
| D6 | `activityPeriod` et `activityMediane` → **simples attributs** du `PhysicalPerson` ; pas de `Time`/`AsOf` pour l'identité. | R17 |
| D7 | `identity.status` → `Factoid` + `Role` + `Participate` (choix R19 confirmé). | R19 |
| D8 | Un diocèse est une **`Zone`**. | R9, R21 |
| D9 | `gender` : `male` → `M`, `female` → `F` (taxonomie T7 ; casse unifiée en majuscule). | R16 |
| D10 | Pas de nœuds `Object`/`PropertyName` ni de relations `Impact`/`HasProperty`/`Correspond` : les biens, bénéfices, montants, classes sociales, emblèmes restent des **propriétés simples** du `Factoid`. | R23, R38, R41, R46, R53–R57 |
| D11 | `GroupP` : patron R29 confirmé (`PersonGroup`, `IsLinkedTo`, `Subset`). | R29, R37 |
| D12 | **Bug à corriger à la source** : les noms de champs divergents sont alignés sur les clés Mongo réelles ; `api/types/Prosopography.js` et `batchs/src/rawFilesParser/types.js` doivent être corrigés (liste en annexe P.1). | Toutes |
| D13 | Montants et monnaies : conservés **sous forme de chaîne** (`Factoid.quantity_text`), sans conversion ni normalisation monétaire. | R46, R54–R56 |
| D14 | `Factoid.problem` conservé : contient l'**extrait textuel** du commentaire qui pose le problème savant ; absent sinon. | R4, R62 |
| D15 | Extraction `Edition` (`editor`, `publicationdate`, `pages`) : motifs regex **acceptés en l'état** ; propriété non détectée = propriété absente. | R65–R66 |
| D16 | `contains` relâché en **0,n** : un `Incipit` peut être rattaché directement au `Document` œuvre. | R67–R68 |
| D17 | Littérature bibliographique : relation **`ReferTo`** {certainty, volume, pages} (et non `Implied`/`IssuedBy`). | R75–R77 |
| D18 | Métadonnées de fiche : nœud **`Document` de type « Fiche »** par référence, porteur de `title`/`link`, point d'attache de la bibliographie ; `raw`/`extras` hors graphe. | R75, R78–R79 |
| D19 | `PhysicalPerson` **unique par `reference`** ; les `_id` multiples sont agrégés dans `mongo_ids`. | R1, clés de fusion |
| D20 | Réification : **seule `Participate`** reçoit un nœud intermédiaire (arity personne × factoid × rôle/rank) ; les autres relations n-aires restent des arcs binaires typés. | R4–R9, R35–R47 |

### P.1 — Nommage canonique (exécution de D12)

La référence est la clé réellement présente dans MongoDB (les échantillons
`neo4j/*.json`) ; les déclarations TypeScript sont corrigées pour s'aligner :

| Clé canonique (données) | Déclaration erronée à corriger |
|---|---|
| `identity.shortDescription` | `api/types` : `identity.description` |
| `identity.activityMediane` | `api/types` : `identity.mediane` ; `identity.origine` (supprimé, couvert par `origin.*`) |
| `identity.gender.value` = `male`/`female` | conforme |
| `origin.diocese` | `api/types` : `origin.diosese` |
| `relationalInsertion.friends` | `api/types` : `friendsOrEnemies` |
| `professionalCareer.kingdowChurchFunction` | coquille héritée des données : renommer `kingdomChurchFunction` **et** migrer les clés Mongo |
| `textualProduction.medicineOpus` / `.music` / `discussedMusical` | `batchs/types` : `medicine` (doublon de `professionalCareer.medicine`) à renommer `medicineOpus` partout |
| `textualProduction.discussedManyFields` | absent du `Prosopography.js` → à ajouter |
| `bibliography.workSources` | absent de `bibliography.js` (actuel) → à prendre en charge |

---

## Q. Taxonomies

Une **taxonomie** = liste de valeurs figées pour un type de données. Une
valeur hors liste est refusée à l'import (journalisée, D12/R80), jamais
créée comme nouveau terme. Les listes T1–T2 et T4–T9 sont **proposées
verrouillables** ; la liste T3 est une **amorce** à valider par expertise
(script d'extraction du corpus complet à lancer avant verrouillage).

### T1 — `kinship` (propriété de `ConnectedBy`, décision D1)

Forme figée : nominatif singulier, minuscule, sans déterminant ; sensé du
`PhysicalPerson` de la fiche vers la `Person` citée.

`père` · `mère` · `fils` · `fille` · `frère` · `sœur` · `oncle` · `tante` ·
`neveu` · `nièce` · `cousin` · `cousine` · `grand-père` · `grand-mère` ·
`beau-père` · `belle-mère` · `gendre` · `belle-fille` · `beau-frère` ·
`belle-sœur` · `conjoint` · `tuteur` · `curateur` · `parrain` · `marraine` ·
`filleul` · `filleule` · `parent` (générique, quand le degré est inconnu)

Termes du corpus à mapper : « son père est… », « fils de… », « son frère »,
« sa sœur », « son oncle », « son neveu », « son beau-frère », « sa nièce »,
« son tuteur ».

### T2 — `link_type` (propriété de `LinkedTo`, décision D2)

| Valeur | Créée par |
|---|---|
| `mention` | R22 (mobilité, citations nommées sans lien qualifié) |
| `relation familiale` | R24 (parenté non identifiée) |
| `amitié` / `inimitié` | R26 |
| `controverse` / `objet du débat` | R27 |
| `relation` | R28 (`connectionsWith`) |
| `politique` | R30 |
| `professionnelle` | R31 |
| `service` | R25 |
| `exécution testamentaire` | R32, R55 |
| `légataire` | R55 |
| `discipline` | R33, R47 (maître ↔ élève) |
| `protecteur` / `client` | R44, R47 |
| `mandataire` / `mandat` | R47, R52 |
| `initiateur` | R49 |
| `dédicace` / `dédicataire` | R72 |
| `œuvre citée` | R12 |
| `contexte` | R73 |
| `porte sur` | R62, R64 (factoid → œuvre) |
| `sceau sur` | R57 |
| `fiche de` | R79 (Document fiche → PhysicalPerson) |

### T3 — `Role` (professions et fonctions, décision D3) — AMORCE À VALIDER

Normalisation : singulier, minuscule, **sans complément de lieu ni
d'institution** (« chanoine d'Avranches » → `Role: chanoine` + `Place:
Avranches`). Les grades universitaires relèvent de T4, pas de T3.

- École/université : `écolâtre`, `régent`, `maître d'école`, `professeur`,
  `précepteur`, `pupille`?, `boursier`, `recteur`, `procurateur`, `chef de
  nation`
- Clergé séculier : `clerc`, `tonsuré`, `acolyte`, `sous-diacre`, `diacre`,
  `prêtre`, `chanoine`, `doyen`, `archidiacre`, `archiprêtre`, `chantre`,
  `trésorier`, `écolâtre`, `curé`, `vicaire`, `chapelain`, `aumônier`,
  `confesseur`, `pénitencier`
- Clergé régulier : `moine`, `frère`, `convers`, `abbé`, `prieur`,
  `gardien`, `questeur`, `définiteur`, `provincial`, `maître des novices`,
  `abbesse`, `prieure`, `beguine`?
- Curie/papauté : `cardinal`, `légat`, `nonce`, `proto-notaire`,
  `collecteur`, `familier du pape`, `chapelier`?, `camérier`?
- Justice/droit : `juriste`, `avocat`, `procureur`, `juge`, `official`,
  `promoteur`, `notaire`, `scrutateur`?
- Administration royale/locale : `secrétaire du roi`, `chancelier`,
  `conseiller`, `maître des requêtes`, `ambassadeur`, `messager`, `bailli`,
  `sénéchal`, `prévôt`, `consul`, `échevin`, `jurat`, `argentier`,
  `trésorier de France`, `collecteur d'aides`
- Médecine/arts mécaniques/économie : `médecin`, `chirurgien`,
  `apothicaire`, `herboriste`, `marchand`, `libraire`, `parcheminier`,
  `enlumineur`, `imprimeur`, `drapier`, `changeur`, `bankerier`?, `orfèvre`
- Autre : `croisé`, `pèlerin`, `guerrier`, `diplomaticien`?

→ Avant verrouillage : extraire les valeurs réelles de tous les champs
`*Functions*`, `*Position*`, `status`, `otherJob`, `business` des ~29 000
fiches Mongo, fréquence, puis arbitrer la liste définitive (préfixe `?` =
terme à confirmer).

### T4 — `Rank` (grades universitaires, décision D3)

Observé dans le corpus (11 fiches) + formes canoniques à figer :

`écolier` · `étudiant ès arts` · `bachelier ès arts` ·
`bachelier biblique (thebiblicus)` · `bachelier formé (formatus)` ·
`licencié ès arts` · `maître ès arts` · `bachelier en théologie` ·
`licencié en théologie` · `maître en théologie` · `régent en théologie` ·
`docteur en théologie` · `docteur en décret` · `docteur en loi` ·
`docteur en médecine` · `docteur ès arts`

Règle de normalisation : `Maître ès arts`/`Maître en arts` → `maître ès
arts` ; `Docteur en théologie`/`Docteur en sainte théologie` → `docteur en
théologie`. Les équivalents latins (`artium magister`, etc.) sont mappés
vers la forme française.

### T5 — `FactoidType` (décisions D3, R14)

Liste **dérivée mécaniquement** de la spec : un type par champ des
sections C→N, libellé = celui des règles (naissance, décès, statut,
diocèse d'origine, mobilité, classe sociale d'origine, réseau familial,
service, amitié/enimitié, controverse, relation personnelle, groupe
d'appartenance, relation politique, relation professionnelle, exécution
testamentaire, relation maître-élève, formation préscolaire, études
universitaires, grade, collège, fondation de collège, statut
ecclésiastique, position séculière, bénéfice, ordre régulier, fonction
régulière, fonction pontificale, fonction, fondation, métiers et
fonctions de la section H, position importante, emprisonnement, exil, mort
violente, fait de justice, séjour/voyage, commission, logement, revenu,
testament, don, emblème, sceau, oralité, autre activité, dédicace,
composition/datation, contexte, attribut). Aucun libellé hors liste.

### T6 — `DocumentType` (décisions D3, D18)

`fiche` · `source bibliographique` · `base de données` · `édition avant
1700` · `édition moderne` · `travail éditorial` · `version` · `traduction`
+ les types thématiques des sections `textualProduction` : `théologie`
(religion), `philosophie`, `philosophie étendue (naturalia)`, `sciences`,
`médecine (opus)`, `littérature`, `droit/justice`, `pratique`, `musique`,
`pratique administrative`, `histoire`, `politique`, `pluridisciplinaire`.

### T7 — `genre` (décision D9)

`M` · `F`

### T8 — `certainty` (R13, D14)

`certain` · `probable` · `uncertain`

(« rejected » n'est plus utilisé : une œuvre discutée devient
`certainty=probable` + `problem` textuel, D14/R62.)

### T9 — sous-types techniques

- `Incipit.kind` : `incipit` · `explicit` · `colophon`
- `Edition.edition_type` : `avant 1700` · `moderne`
- `Language` (opus/versions/translation) : liste des 20 clés
  `latine…catalane` (section M) mappée vers des noms de langue figés.

### T10 — réservée (décision D4)

`datingType` (`exact|approximatif|ante|post`…), `precision`, `granularity`
(`second|day|month|year|decade|century`…) : listes **non verrouillées**,
propriétés absentes jusqu'à l'enrichissement de la saisie.
