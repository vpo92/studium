# Spécification de mapping — Prosopography JSON → Graphe DAPHNE (modèle factuoïde)

Complète et prolonge `spec_rg.md` (règles R1–R3 conservées et harmonisées).

## Introduction — but du projet

**Studium** est une base de données prosopographique consacrée aux personnes qui
ont fréquenté les écoles et l'Université de Paris du XIIe au XVIe siècle. Chaque
fiche décrit une personne — identité, origine, parenté et relations, cursus
universitaire, carrière ecclésiastique, professionnelle et politique, voyages,
commissions, biens, production textuelle, bibliographie — sous la forme d'un
document JSON structuré en sections et en « entrées d'information » (EI, §A).
Le corpus compte aujourd'hui environ 29 000 fiches, saisies et enrichies par
des historiens.

Le projet consiste à **projeter ce corpus dans un graphe Neo4j conforme au
modèle factuoïde DAPHNE v2**, afin de rendre exploitable ce qui fait la valeur
scientifique des fiches : les relations. Le modèle documentaire actuel
(MongoDB + API REST Node.js + interface PHP) reste adapté à la consultation et
à l'édition d'une fiche isolée ; il l'est beaucoup moins pour répondre à des
questions réticulaires — qui a été l'élève de qui, quels réseaux de patronage
relient les bénéficiers d'une même institution, comment circulent les
personnes entre universités, cours et diocèses, quels acteurs se rencontrent
dans un même acte. Le graphe rend ces questions interrogeables directement
(Cypher) et visualisables.

**MongoDB reste la source de vérité.** Neo4j est une couche dérivée : le graphe
est (re)construit à partir des fiches JSON, fiche par fiche, de façon
réexécutable ; aucune donnée n'est éditée dans le graphe et aucune double
saisie n'est introduite. La projection suit le schéma `schemaDAPHNE_v2.jpg` :
une personne physique, des noms, des lieux, des zones, des entités morales,
des rôles, des grades, des œuvres et des sources, reliés par des faits
(`Factoid`) datés et localisés. Ce choix conserve la granularité historique de
la fiche (qui, quoi, où, quand, d'après quelle source) tout en produisant un
modèle interopérable.

Le public visé est celui des **chercheurs et historiens** : le graphe doit
servir l'analyse de réseaux (parenté, sociabilité, enseignement, patronage,
service, controverses, circulation des personnes et des œuvres), et non
remplacer l'interface d'édition ni exposer le corpus à un public non
spécialiste.

Ce document est le **contrat de mapping** entre le JSON source et le graphe
cible. Il décrit, champ par champ, les nœuds et relations produits, les règles
de normalisation et de dédoublonnage, les décisions d'arbitrage (partie P) et
les taxonomies contrôlées (partie Q). Il fait référence pour toute évolution de
l'ingestion. L'implémentation actuelle (`api/src/services/graph/`) projette
volontairement un modèle plus aplati, décrit dans `spec/graph_model.md` ; en
cas d'écart, c'est la présente spécification qui définit la cible.

Sources :
- **Modèle source** : JSON « prosopography » — `api/types/Prosopography.js`,
  `batchs/src/rawFilesParser/types.js`, et les fiches réelles de référence
  (`graph-explorer/fixtures/487.json`, `graph-explorer/fixtures/50875.json`, …).
- **Modèle cible** : `schémaDAPHNE_v2.jpg` (modèle factuoïde).
- **Corpus complet** : extraction `dataquality` (`fields.duckdb`,
  28 990 fiches) → rapport `spec/taxonomie_role_extraction.md` pour les
  taxonomie T3 (rôles et grades, ex-T4 réintégrée) ; script `spec/extract_roles.py`.
- **Notes** : `« … »` = valeur littérale ; `X[]` = tableau ; `→` = « génère ».
  Les noms de nœuds et de relations sont ceux du schéma DAPHNE.

## Sommaire

- [Introduction — but du projet](#introduction--but-du-projet)
- [A. Conventions générales](#a-conventions-générales)
- [B. Règles génériques de mapping d'une EI](#b-règles-génériques-de-mapping-dune-ei)
- [C. Section `identity`](#c-section-identity)
- [D. Section `origin`](#d-section-origin)
- [E. Section `relationalInsertion`](#e-section-relationalinsertion)
- [F. Section `curriculum`](#f-section-curriculum)
- [G. Section `ecclesiasticalCareer`](#g-section-ecclesiasticalcareer)
- [H. Section `professionalCareer`](#h-section-professionalcareer)
- [I. Section `politicalCareer`](#i-section-politicalcareer)
- [J. Sections `travels`, `commissions`](#j-sections-travels-commissions)
- [K. Section `assets`](#k-section-assets)
- [L. Sections `distinctiveSign`, `orality`, `otherActivities`](#l-sections-distinctivesign-orality-otheractivities)
- [M. Section `textualProduction` (œuvres)](#m-section-textualproduction-œuvres)
  - [Structure source rappelée](#structure-source-rappelée)
- [N. Section `bibliography`](#n-section-bibliography)
- [O. Champs de niveau fiche](#o-champs-de-niveau-fiche-provenance-non-mapped-ou-faiblement-mapped)
- [Points ouverts — informations manquantes](#points-ouverts--informations-manquantes)
- [P. Décisions consolidées](#p-décisions-consolidées)
  - [P.1 — Nommage canonique (exécution de D12)](#p1--nommage-canonique-exécution-de-d12)
- [Q. Taxonomies](#q-taxonomies)
  - [T1 — `kinship`](#t1--kinship-propriété-de-connectedby-décision-d1)
  - [T2 — `link_type`](#t2--link_type-propriété-de-linkedto-décision-d2)
  - [T3 — `Role.role_description`](#t3--rolerole_description-rôles-fonctions-et-grades-décisions-d3d12d22--verrouillée)
  - [T5 — `FactoidType`](#t5--factoidtype-décisions-d3-r14)
  - [T6 — `DocumentType`](#t6--documenttype-décisions-d3-d18)
  - [T7 — `genre`](#t7--genre-décision-d9)
  - [T8 — `certainty`](#t8--certainty-r13-d14)
  - [T9 — sous-types techniques](#t9--sous-types-techniques)
  - [T10 — temporalité](#t10--temporalité-décision-d4)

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
  `GroupP`) ;
- les `Factoid`, `Name` sont propres à la fiche : clé préfixée
  `<reference>:<section>:<champ>:<sha1(value)>` (fusion par référence, D19),
  à l'exception du fait canonique « Naissance »
  `factoid:<reference>:naissance` (D23).

### Notation des relations

Une relation DAPHNE est n-aire dans le schéma (ellipse reliant plusieurs
entités). Par défaut elle est instanciée en arc binaire dont les extrémités
sont précisées entre parenthèses, avec ses propriétés d'attribut.
**Exception (D20)** : seule `Participate` est **réifiée** par un nœud
intermédiaire `(:Participate {certainty, role})` reliant la fiche
(`PhysicalPerson`) et le `Factoid`. Le `Role` éventuel est rattaché
directement au `Factoid` par `WITH_ROLE`, et non au nœud `Participate`.
Pour `curriculum.grades`, le grade (un `Role` T3 du sous-ensemble `grades`)
est relié directement au `Factoid` par `WITH_RANK` :
`Factoid -[:WITH_RANK]-> Role(grade)` (D22).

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
  `label` (libellé affiché dans le graphe) ← `description` par défaut,
  `description` ← `value` normalisée,
  `original_text` ← `value` brute,
  `notes` ← `comment[]` concaténés,
  `certainty` ← R13,
  `problem` ← extrait textuel du commentaire posant un problème savant
  (« attribution douteuse », « discuté », question méthodologique ; absent
  si aucun — D14) } ;
- un **nœud intermédiaire `Participate` {certainty}** réifiant la relation
  n-aire du schéma : il relie le `PhysicalPerson` de la fiche et ce `Factoid`
  (D20) ;
- si un rôle (T3) est reconnu, une relation `WITH_ROLE` **directement depuis
  le `Factoid`** vers ce nœud (D20) ; pour `curriculum.grades`, le grade
  (`Role` T3 du sous-ensemble `grades`) est relié **directement au `Factoid`**
  par `WITH_RANK`, sans `Role` générique (D22) ;
- une relation `HasType` {certainty} vers un nœud `FactoidType` déduit du
  champ (R14), sauf pour `curriculum.grades`, qui ne crée ni `FactoidType`
  « Grade » ni `HasType` (D22, R36) ;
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
- une relation `OccuredAt` {certainty, `datingType`, `precision`} du `Factoid`
  vers ce `Time`.
`datingType` (D4) est dérivé du `type` source (`SIMPLE` → `exact`, `NEAR` →
`approximatif`, `BEFORE` → `ante`, `AFTER` → `post`) et, à défaut, des mots de la
valeur (`vers`, `avant`, `après`). Il est porté par `OccuredAt`, jamais par le
nœud `Time`, afin que l'`Instant` reste partagé par année. Pour un `TimeInterval`,
les qualificatifs des bornes sont `beginDatingType` / `finishDatingType` sur
`OccuredAt`. `precision` et `granularity` valent `year` ; T10 est éditable.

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

**`curriculum.university` (R35, D21)** : ce champ n'est pas mappé vers le
graphe. Il ne produit ni `Place`, ni `Moral entity`, ni relation, ni
avertissement.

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

**Exception de désambiguïsation** : certaines valeurs de `meta.institutions`
sont en réalité des lieux (« Lyon » dans « Concile de Lyon ») ou des villes
saisies à la place d'une institution. Si la valeur est un lieu connu (ville,
diocèse, région — ressource `geo-classification.json`, alimentée notamment par
`api/resources/json/birthplace.json` et `dioceses-studium-points.json`), elle
génère un nœud `Place` ou `Zone` et la relation `TookPlaceAt`/`TookPlaceIn`
correspondante, **et non** un `Moral entity`. Le cas est journalisé (R80).

**`curriculum.university` (R35, D21)** : ce champ est ignoré et ne déclenche
aucune résolution d'institution : aucune université, sous-institution ou
`Place` de repli n'est créée, et aucun avertissement `unknown_university`
n'est émis.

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
Exemples : `origin.birthPlace` → « Naissance », `curriculum.grades` →
« Grade », `travels.travels` → « Déplacement ». La liste
figée est la taxonomie **T5** (un type par champ des sections C–N).

Exception (D22) : `curriculum.grades` ne crée pas de nœud `FactoidType`
« Grade » ni de relation `HasType` ; le type T5 « Grade » reste au catalogue
mais n'est pas matérialisé pour ce champ.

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
`identity.datesOfLife` alimente les faits de vie (D5, D23) :
- la date de début (`startDate.date`) → relation `OccuredAt` vers l'`Instant`
  du **fait canonique « Naissance »** unique par fiche (R20, D23) ; si
  `origin.birthPlace` est absent, ce fait canonique est créé ici ;
- la date de fin (`endDate.date`) → `Factoid` « Décès » relié par `OccuredAt`
  à l'`Instant` correspondant.
Chaque extrémité conserve sa propre `certainty` (R13) sur son `OccuredAt` ; le
fait canonique « Naissance » porte un seul `Participate` (D20) et un seul
`HasType` vers `factoid_type:naissance`. Si une seule extrémité est renseignée,
seul le fait correspondant est créé. Le `TimeInterval` global de `datesOfLife`
n'est pas créé (redondant avec les deux instants).

#R19
`identity.status.value` **n'est pas mappé** vers le graphe (D7) : aucun
`Factoid` « Statut », aucun nœud `Role` et aucune relation
`Participate` ne sont créés, sans avertissement. Le champ est ignoré car il
fait doublon avec les faits de cursus et de carrière.

---

## D. Section `origin`

#R20
`origin.birthPlace` alimente le **même** `Factoid` canonique « Naissance »
que R18 (D23), unique par fiche, d'identifiant stable
`factoid:<reference>:naissance`, dont le **libellé affiché** dans le graphe
(`label`) est « Naissance ». Si la date de naissance est absente de
`identity.datesOfLife`, ce fait est créé ici.

Règles de fusion du fait « Naissance » (D23) :
- `description` : concaténation par ` — ` des descriptions non vides des EI
  contributrices, dans l'ordre date de naissance (`Naissance (<année>)`) puis
  lieu de naissance (`origin.birthPlace`) ; la valeur normalisée du lieu est
  donc conservée ;
- `original_text` : valeurs brutes distinctes des EI contributrices,
  concaténées par ` ; ` ;
- `certainty` du `Factoid` : la plus prudente des EI contributrices
  (`uncertain` > `probable` > `certain`) ; chaque relation issue d'une EI
  (`OccuredAt`, `TookPlaceAt`, `TookPlaceIn`, `ReferTo`, etc.) conserve la
  `certainty` de son EI ;
- `notes` et `problem` : union dédupliquée des textes des EI contributrices ;
- `Participate` et `HasType` vers `factoid_type:naissance` ne sont créés
  qu'une fois ; `Participate.role` vaut `birthPlace` si `origin.birthPlace`
  existe, sinon `datesOfLife`.

`meta.places` → `Place` + `TookPlaceAt` (R8) ; si un diocèse/zone est
identifiable, `isLocated` Place→Zone (R9).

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
« écolier » relié au `Factoid` par `WITH_ROLE` + `TookPlaceAt`/`hasRoleIn`
selon R8/R10.

#R35
`curriculum.university` **n'est pas mappé** vers le graphe (D21) : aucun
`Factoid` « Études universitaires », aucun `Role`, aucun nœud
`Participate`, aucune `Moral entity` d'université, aucun `Place` ni `Time`,
et aucune relation ne sont créés, sans avertissement (`unknown_university`
inclus). Le champ est ignoré : il fait doublon avec les faits de cursus et de
carrière, en particulier `curriculum.grades`.

#R36
`grades` → `Factoid` « Grade » + `Role` T3 du sous-ensemble `grades`
{`role_description` ← grade (« Maître ès arts », « bachelier », « étudiant »
…), `role_id` ← `role:<norm_key>`} relié **directement au `Factoid`** par
`WITH_RANK` (D22), sans `Role` générique `enseignant`, sans `WITH_ROLE` et sans
passer par le nœud `Participate`. Le grade est donc un `Role` T3 (pas un type
de nœud distinct) ; le lieu d'obtention passe par `TookPlaceAt` (parenthèses
« (Paris) » extraites de `value` → `Place`). Les termes de grades sont ceux de
T3 (ex-T4), sous-ensemble `roles.grades` de la taxonomie des rôles ; aucun
`WITH_RANK` n'est créé pour les autres champs et aucun `WITH_ROLE` n'est créé
pour `curriculum.grades`. Aucun nœud `FactoidType` « Grade » ni relation
`HasType` n'est créé pour ce champ (D22). `grades` est la source du grade et
de son lieu de collation ; aucune institution universitaire n'est créée depuis
`curriculum.university` (R35, D21).

#R37
`universityCollege` → `Factoid` « Collège » + `belongedTo` vers la `Moral
entity` du collège (R10 renforcé : appartenance institutionnelle).

#R38
`collegeFundations` → `Factoid` « Fondation de collège » + `Role`
« fondateur » (T3) relié au `Factoid` par `WITH_ROLE` + `hasRoleIn` vers la
`Moral entity` fondée. La fondation n'est pas réifiée en `Object` (D10) : sa
description reste en `Factoid.description`.

---

## G. Section `ecclesiasticalCareer`

#R39
`ecclesiasticalStatus` → nœud `Role` {`role_description` : diacre, prêtre,
sous-diacre…} relié au `Factoid` « Statut ecclésiastique » par `WITH_ROLE` +
`Participate` {certainty} du `PhysicalPerson` au travers de ce `Factoid`.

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
Chaque champ → `Factoid` (R4) + `Role` relié directement au `Factoid` par
`WITH_ROLE` + `hasRoleIn` / `hasFunctionIn` vers les `Moral entity` (R10) +
`LinkedTo`/`ConnectedBy` vers les `Person` (R11). Correspondance `Role` par
défaut :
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

#R81
Lorsqu'une `Moral entity` (université, collège, couvent, institution) est
localisée dans un `Place` connu de la même EI ou de la même fiche, créer
`(Moral entity)-[:locatedIn {certainty}]->(Place)`. Cette relation porte la
localisation de l'institution, distincte du lieu du fait
(`Factoid -[:TookPlaceAt]-> Place`). Le `Place` peut lui-même être relié à une
`Zone` par `isLocated` (R9). `locatedIn` ne remplace pas `TookPlaceAt` pour
les autres sections ; il est utilisé lorsque le lieu qualifie l'institution et
non le fait.

---

## Points ouverts — informations manquantes

Ces questions ont toutes été **tranchées** : les décisions consolidées
(D1–D22) figurent en section P et les taxonomies qui en découlent en
section Q. Le tableau ci-dessous est conservé comme historique ; chaque
règle du corps du document renvoie désormais aux décisions `Dx` et non
plus aux questions `Qx`.

| # | Question | Impact |
|---|----------|--------|
| Q1 | **Vocabulaire des `kinship`** de `ConnectedBy` (père, mère, frère, oncle, tuteur, neveu…) : liste contrôlée et motif d'extraction à partir du texte français/latin. | R24, R11 |
| Q2 | **Liste des `link_type`** de `LinkedTo` (`amitié`, `inimitié`, `controverse`, `service`, `discipline`, `mandat`, `dédicace`, `mention`, `œuvre citée`, `contexte`, `porte sur`…) : arbitrer et figer le vocabulaire. | R22–R33, R62–R73 |
| Q3 | **Thésaurus `Role` / `FactoidType` / `DocumentType` / `Object_type` / `PropertyName`** : le JSON ne contient que du texte libre ; il faut une liste contrôlée (issue du Manuel de la base Studium ?) et une procédure de normalisation (« Maître ès arts » vs « Maître en arts »). | R4, R14, R34–R47, R71 |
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
| Q4 | **`datingType` / `precision` / `granularity`** : qualificatifs portés par `OccuredAt` (`exact`, `approximatif`, `ante`, `post`), `granularity` sur `Time`, `precision: year` ; T10 éditable | R6 |
| Q5 | **`datesOfLife`** : un fait canonique « Naissance » unique par fiche (fusionné avec `origin.birthPlace`, D23) et un fait « Décès » | R18, R20, R50 |
| Q6 | **`activityPeriod` vs `Time`/`AsOf`** : `PhysicalPerson.activityPeriod` et  `activityMediane` sont transformés en attribut du noeud Principal de la fiche "PhysicalPerson" | R17 |
| Q7 | **`identity.status`** : non mappé vers le graphe (doublons) | R19 |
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
| D3 | Vocabulaires contrôlés → taxonomie T3 (`Role` : rôles, fonctions et grades, ex-T4 réintégrée), T5 (`FactoidType`), T6 (`DocumentType`) ; T3 verrouillée sur extraction du corpus complet (rapport `taxonomie_role_extraction.md`). Les listes `Object_type`/`PropertyName` deviennent sans objet (D10). | R4, R14, R34–R47, R71 |
| D4 | `OccuredAt.datingType` et `OccuredAt.precision`, `Time.granularity` : **renseignés** depuis `meta.dates.type` et les mots de la valeur. Types `exact`, `approximatif`, `ante`, `post` ; granularité et précision `year`. T10 éditable et validée. | R6, R35 |
| D5 | `identity.datesOfLife` → date de naissance rattachée au **`Factoid` canonique unique « Naissance »** (D23) et **`Factoid` « Décès »**, chacun relié à son `Instant`. | R18, R20, R50 |
| D6 | `activityPeriod` et `activityMediane` → **simples attributs** du `PhysicalPerson` ; pas de `Time`/`AsOf` pour l'identité. | R17 |
| D7 | `identity.status` **non mappé** vers le graphe : aucun `Factoid`, `Role` ni `Participate` ; champ ignoré car doublon avec les faits de cursus et de carrière. | R19 |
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
| D20 | Réification : **seule `Participate`** reçoit un nœud intermédiaire (arity personne × factoid) ; le `Role` éventuel est rattaché directement au `Factoid` par `WITH_ROLE`, jamais au nœud `Participate`. Les autres relations n-aires restent des arcs binaires typés. | R4–R9, R34, R36–R47 |
| D21 | **`curriculum.university` non mappé** : champ ignoré car doublon avec les faits de cursus, notamment `curriculum.grades`. Aucun `Factoid`, `Role`, `Participate`, `Moral entity`, `Place`, `Time` ni avertissement `unknown_university`. T11 est conservée comme liste de référence mais n'est pas appliquée par le mapping. | R8, R10, R35 |
| D22 | **T4 réintégrée à T3 ; grades reliés directement au `Factoid`** : les 30 grades universitaires rejoignent T3 dans le groupe existant `universite`, renommé « Université, enseignement et grades » (52 termes), et sont marqués dans le sous-ensemble `roles.grades`. Il n'y a plus de taxonomie `ranks` séparée. Dans le graphe, `curriculum.grades` produit un `Factoid` « Grade » relié directement par `WITH_RANK` à un `Role` T3 (terme du sous-ensemble `grades`), sans `Role` générique `enseignant` ni `WITH_ROLE` ; aucun nœud `Rank` ni type de nœud « grade » n'est créé ; aucun `FactoidType` « Grade » ni relation `HasType` n'est créé pour ce champ. | R4, R36, D3, D20, Q |
| D23 | **Un seul `Factoid` « Naissance » par fiche** : `identity.datesOfLife` (date) et `origin.birthPlace` (lieu) alimentent le fait canonique `factoid:<reference>:naissance`, de libellé `Naissance`. `description`, `original_text`, `certainty`, `notes`/`problem` sont fusionnés ; `Participate`, `HasType` et `OccuredAt` sont uniques ; les lieux et sources des deux EI sont rattachés au même fait. Aucun second `Factoid` « Naissance » n'est créé. | R18, R20, clés de fusion |

### P.1 — Nommage canonique (exécution de D12)

La référence est la clé réellement présente dans MongoDB (les échantillons
`graph-explorer/fixtures/*.json`) ; les déclarations TypeScript sont corrigées pour s'aligner :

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
créée comme nouveau terme. **T3 (rôles et grades) est verrouillée** sur
extraction du corpus complet (28 990 fiches) — rapport
`spec/taxonomie_role_extraction.md`, script relançable
`spec/extract_roles.py`. L'ancienne taxonomie T4 des grades est réintégrée à
T3 (D22). T1, T2, T5–T9 sont des listes closes définies par la spec ; T10
(temporalité) est éditable et validée (D4). Une lecture de T3 en hiérarchie
à deux niveaux (groupe → terme), sans modification des termes ni de leur
appartenance, est proposée dans `spec/taxonomie_hierarchie.md`.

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

### T3 — `Role.role_description` (rôles, fonctions et grades, décisions D3/D12/D22 — VERROUILLÉE)

Normalisation : singulier, minuscule, **sans complément de lieu ni
d'institution** (« chanoine d'Amiens » → `Role: chanoine` + `Place:
Amiens` ; « maître d'école à Paris en 1380 » → `Role: maître d'école` +
lieu + date via R8/R6). Les grades universitaires (ex-T4) sont rattachés à
T3 dans le groupe « Université, enseignement et grades » (D22) et listés dans
le sous-ensemble `roles.grades` de `taxonomies.json` ; `curriculum.grades` les
matérialise en `Role` (terme du sous-ensemble `grades`) relié directement au
`Factoid` par `WITH_RANK` (R36).
Latinismes mappés vers le terme français (dictionnaire `MERGE` du script) :
`magister`→maître, `nuntius`→nonce, `clericus`→clerc, `frater`→frère,
`lector`→lecteur, `temptator/exinator`→examinateur, `archdeacon`→archidiacre,
`cursor`→coursier, `socius`→socius.
Les sigles d'ordre (`O.P.`, `O.F.M.`, `O.S.B.`, `O.Cist.`, `O.Clun.`,
`O.E.S.A.`, `O.Carm.`, `O.Praem.`) ne sont **pas** des rôles : ils créent
la `Moral entity` de l'ordre, le rôle étant `frère X` / `moine X` /
`chanoine régulier`. Les actes de grâce (`provision`, `expectative`,
`supplique`, `mandat`, `sentence`…) et les institutions rencontrées en
tête de valeur (`parlement`, `concile`, `abbaye`, `couvent`…) ne sont pas
des rôles.

Liste close (~194 termes après réintégration des grades ; occurrences = corpus du 2026-12-06, rapport §2) :

- **Université / école** : `lecteur` 4217 · `candidat` 3998 · `maître
  régent` 2187 · `recteur` 1650 · `procureur` (de nation) 1234 ·
  `écolâtre` 256 · `écolier` (R34) · `professeur` 220 · `témoin` 153 · `auditeur` 124 ·
  `référendaire` 25 · `régent` 76 · `examinateur` 101 · `coursier` 20 ·
  `maître d'école` 126 · `précepteur` 69 · `enseignant` 24 · `fellow` 55 ·
  `socius` 42 · `député` 41 · `conservateur` 24 · `notaire` (Université)
  478 · `scribe` 88 · `chef de nation` · `boursier` · `pupille`
- **Clergé séculier — ordres et cura** : `clerc` 3255 · `prêtre` 2677 ·
  `curé` 1375 · `chapelain` 1487 · `vicaire` 497 · `vicaire général` 44 ·
  `sous-diacre` 414 · `diacre` 251 · `acolyte` 28 · `tonsuré` ·
  `confesseur` 145 · `pénitencier` 97 · `aumônier` 86 · `prédicateur` 34 ·
  `bénéficier` · `laïc` 113
- **Dignités cathédrales** : `chanoine` 11341 · `chanoine prébendé` 279 ·
  `chanoine régulier` 227 · `chanoine augustin` 46 · `archidiacre` 1505 ·
  `archiprêtre` 120 · `doyen` 1117 · `doyen rural` 23 · `chantre` 417 ·
  `sous-chantre` 72 · `préchantre` 48 · `trésorier` 338 · `chevecier` 20 ·
  `camérier` 31 · `sacriste` 38 · `bedeau` 80 · `écolâtre` (cf. univ.)
- **Épiscopat / curie** : `évêque` 1268 · `archevêque` 288 · `cardinal`
  67 · `cardinal-prêtre` · `cardinal-évêque` · `cardinal-diacre` · `légat`
  220 · `nonce` 305 · `patriarche` 33 · `pape` (traîne longue) ·
  `protonotaire` 89 · `abréviateur` 43 · `collecteur` 78 ·
  `sous-collecteur` 30 · `familier` 430 · `official` 552
- **Ordres réguliers — rôles** : `frère` 237 · `frère dominicain` 702 ·
  `frère franciscain` 539 · `frère augustin` 255 · `frère carme` 83 ·
  `moine` 107 · `moine bénédictin` 547 · `moine clunisien` 39 · `moine
  cistercien` 37 · `religieux` 28 · `convers` · `abbé` 759 · `abbesse` ·
  `prieur` 699 · `prieur provincial` 46 · `prieur général` 30 ·
  `grand-prieur` · `sous-prieur` 34 · `gardien` 61 · `custode` ·
  `questeur` · `définiteur` 137 · `provincial` 160 · `ministre` 98 ·
  `maître général` 27 · `visiteur` 64 · `inquisiteur` 68
- **Justice / droit** : `avocat` 274 · `juriste` · `juge` 46 ·
  `promoteur` · `lieutenant` 34 · `assesseur` · `arbitre` ·
  `conseiller-clerc` 151 · `conseiller-lai` 44 · `tabellion` 23 ·
  `notaire` 478
- **Administration royale et urbaine** : `roi` 61 · `reine` · `duc` 23 ·
  `comte` · `conseiller` 571 · `secrétaire` 299 · `chancelier` 424 ·
  `vice-chancelier` 40 · `chambellan` 26 · `argentier` · `bailli` 26 ·
  `sénéchal` · `prévôt` 541 · `receveur` 201 · `sergent` 23 · `garde` 24 ·
  `scelleur` 24 · `consul` · `échevin` · `jurat` · `administrateur` 50 ·
  `gouverneur` · `proviseur` 34 · `mandataire` · `trésorier` (de France)
- **Diplomatie / missions** : `ambassadeur` 270 · `envoyé` 250 ·
  `représentant` 144 · `délégué` 110 · `commissaire` 67 · `membre` (de
  commission) 356 · `missionnaire` · `protecteur` · `protégé` 109 ·
  `fondateur` 36
- **Médecine et arts du livre** : `médecin` 574 · `chirurgien` 66 ·
  `barbier` 59 · `apothicaire` · `libraire` 173 · `parcheminier` 25 ·
  `enlumineur` 20 · `imprimeur` · `écrivain`
- **Métiers divers** : `marchand` 37 · `changeur` · `drapier` · `orfèvre`
  · `boucher` 26 · `tisserand` · `verrier` · `horloger` · `croisé` ·
  `pèlerin`

#### Grades universitaires (ex-T4, rattachés à T3 — décision D22)

Les 30 grades universitaires de l'ancienne T4 sont des termes de T3 rattachés
au groupe `universite` (renommé « Université, enseignement et grades »). Ils
restent documentés en sous-familles de progression (statuts généraux,
bachelier, licencié, maître, docteur), sans constituer une hiérarchie
supplémentaire. Liste close (grade × faculté ; occurrences = corpus,
rapport §3) :

`étudiant` 7731 · `suppôt` 844 · `gradué` 4161 · `bachelier` 4829 ·
`bachelier ès arts` 4457 · `bachelier biblique (thebiblicus)` 45 ·
`bachelier formé (formatus)` 19 · `bachelier sententiaire` 21 ·
`bachelier curseur` 16 · `bachelier en théologie` · `bachelier en
décret` 90 · `bachelier ès lois` 68 · `bachelier in utroque iure` 125 ·
`licencié` 3104 · `licencié ès arts` 2851 · `licencié en théologie` ·
`licencié décret` 21 · `licencié ès lois` 166 · `licencié in utroque
iure` 354 · `maître` 4920 · `maître ès arts` 7893 · `maître en
théologie` · `docteur` 1231 · `docteur ès arts` · `docteur en théologie`
· `docteur en décret` · `docteur régent` · `docteur en médecine` ·
`docteur ès lois` 17 · `docteur in utroque iure` 183

**Sigles des matricules** (dictionnaire figé) : `B.A`→`bachelier ès
arts` · `M.A`→`maître ès arts` · `L.A`→`licencié ès arts` ·
`B.T`→`bachelier en théologie` · `L.T`→`licencié en théologie` ·
`B.D`→`bachelier en décret` · `B.CN.L`/`É.CN.L`→`bachelier`/`licencié`
en droit canon · `MAG`→`maître ès arts` · lat. `magister`→`maître ès
arts` (avec la faculté si elle est nommée).

Règle de normalisation : « Maître ès arts »/« Maître en arts »/« maîtrise
ès arts » → `maître ès arts` ; « Docteur en théologie »/« Docteur en
sainte théologie » → `docteur en théologie` ; « bachelier=biblique »,
« bachelier-formé » → formes ci-dessus.

Ces termes restent des entrées de T3, mais `curriculum.grades` les résout
via le sous-ensemble `roles.grades` et produit un nœud `Role` (terme du
sous-ensemble `grades`, sans type de nœud distinct) relié directement au
`Factoid` « Grade » par `WITH_RANK` : `Factoid` « Grade »
`-[:WITH_RANK]->` `Role` (grade) (R36, D22). Aucun `Role` générique
`enseignant` ni `WITH_ROLE` n'est créé pour ce champ. Les autres champs
continuent de produire des `Role` directement rattachés au `Factoid` par
`WITH_ROLE`. Liaison R19 (D7) : `identity.status.value`
n'est pas mappé vers le graphe ; T3 sert aux champs de cursus (notamment
`curriculum.grades`) et de carrière, pas à créer un `Factoid` « Statut ».

Règle d'import : toute valeur importée est rapprochée (lemmatisation +
`MERGE`) ; si aucun terme de la liste ne correspond, le `Role` (rôle ou grade)
n'est pas créé, l'information reste dans `Factoid.description`, et le terme
inconnu est journalisé pour revue (R80). Les termes < 20 occurrences non repris ci
sont listés au rapport §2 (traîne longue) — les reprendre les ajoute à la
liste par simple PR sur ce fichier.

### T5 — `FactoidType` (décisions D3, R14)

Liste **dérivée mécaniquement** de la spec : un type par champ des
sections C→N, libellé = celui des règles (naissance, décès,
diocèse d'origine, mobilité, classe sociale d'origine, réseau familial,
service, amitié/enimitié, controverse, relation personnelle, groupe
d'appartenance, relation politique, relation professionnelle, exécution
testamentaire, relation maître-élève, formation préscolaire, grade,
collège, fondation de collège, statut ecclésiastique, position séculière, bénéfice, ordre régulier, fonction
régulière, fonction pontificale, fonction, fondation, métiers et
fonctions de la section H, position importante, emprisonnement, exil, mort
violente, fait de justice, séjour/voyage, commission, logement, revenu,
testament, don, emblème, sceau, oralité, autre activité, dédicace,
composition/datation, contexte, attribut). Aucun libellé hors liste. Le type
« grade » reste dans la liste T5 mais n'est pas matérialisé par
`curriculum.grades` (D22, R36).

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

### T10 — temporalité (décision D4)

`datingType` : `exact`, `approximatif`, `ante`, `post`.
`precision` et `granularity` : `year` (les valeurs `second|day|month|decade|century`
restent réservées à un enrichissement de la saisie).

Correspondances par défaut, éditables et complétables par alias :
`SIMPLE` → `exact`, `NEAR` → `approximatif`, `BEFORE` → `ante`,
`AFTER` → `post`, `vers`/`environ` → `approximatif`, `avant` → `ante`,
`après` → `post`.

Les quatre types source doivent toujours rester résolubles, directement ou par
alias ; `year` doit rester présent dans les précisions et granularités. Une
résolution impossible produit `taxonomy_reject` et l'absence de la propriété.

### T11 — universités (décision D21)

Liste contrôlée des villes universitaires et de leur libellé d'institution :

```text
Paris → Université de Paris
Oxford → Université d'Oxford
Cambridge → Université de Cambridge
Bologne → Université de Bologne
Padoue → Université de Padoue
Cologne → Université de Cologne
Montpellier → Université de Montpellier
Naples → Université de Naples
Vienne → Université de Vienne
...
```

Chaque entrée porte un libellé canonique et des alias (formes latines,
vernaculaires, variantes orthographiques). La liste est matérialisée dans
`universities.json` (T11). Elle est conservée comme vocabulaire de référence,
mais n'est pas utilisée par le mapping dans cette itération :
`curriculum.university` est ignoré (R35, D21) et ne crée ni `Moral entity` ni
`Place`, et ne produit pas `unknown_university`.
