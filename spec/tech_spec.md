# Spécification technique — projection du corpus Studium vers le graphe DAPHNE v2

**Statut** : spécification de référence, mise à jour avec D7 (`identity.status` ignoré), D20 (`Role` rattaché au `Factoid`), D21 (`curriculum.university` ignoré), D22 (T4 réintégrée à T3, grades rattachés directement au `Factoid` par `WITH_RANK`), T11 (`universities.json`) et la relation `locatedIn`.
**Référence normative** : `spec/mapping_rules.md` (règles R1–R81, décisions D1–D22, taxonomies T1–T11).
**Périmètre** : ingestion des fiches prosopographiques JSON de MongoDB vers Neo4j.
**Source de vérité** : MongoDB. Neo4j est une couche dérivée, reconstructible, sans écriture
retour vers MongoDB.
**Document de référence du modèle actuel** : `spec/graph_model.md` (modèle aplati, à remplacer).

---

## 1. Objectif et principes directeurs

Le traitement à réaliser est une **chaîne de projection** :

```
MongoDB / fichier JSON
        │
        ▼
[lecture + validation d'enveloppe]
        │
        ▼
[nettoyage FJPG + normalisation]
        │
        ▼
[extraction des entités et des faits]
        │
        ▼
[assemblage d'un payload de graphe par fiche]
        │
        ▼
[écriture idempotente dans Neo4j]
        │
        ▼
[vérification + rapport de migration]
```

Principes à respecter dans l'implémentation :

1. **Une fiche = une unité de reconstruction.** Le graphe d'une fiche peut être supprimé et
   reconstruit sans toucher aux entités partagées (lieux, sources, rôles, etc.).
2. **Aucune donnée n'est éditée dans Neo4j.** Toute correction se fait dans MongoDB puis
   réimport.
3. **Aucune double saisie.** Les champs non reconnus sont journalisés, jamais corrigés
   silencieusement dans le graphe.
4. **Le modèle cible est celui de `mapping_rules.md`**, pas celui de l'implémentation actuelle.
   En cas d'écart, la spec de mapping gagne.
5. **Les taxonomies sont fermées.** Une valeur hors T1–T11 ne crée pas de nœud ; elle reste
   dans `Factoid.description` et est signalée au rapport (R80).
6. **Le traitement est réexécutable et déterministe.** Deux imports de la même fiche doivent
   produire exactement le même payload logique.

### 1.1 Démarche en bref

1. **Figer les vocabulaires** : transformer T1–T11 en fichiers JSON versionnés et figer le
   catalogue `(section, champ) → FactoidType`.
2. **Construire un payload en mémoire** : refondre `builder.js` pour produire un graphe
   complet d'une fiche sans accès Neo4j, testable en `--dry-run`.
3. **Implémenter le cœur** : identité, `Factoid` + `Participate`, `Time`, lieux/zones,
   institutions, personnes, sources.
4. **Couvrir les sections** : C–L, puis `textualProduction` (œuvres, éditions, témoins,
   incipits, versions), puis `bibliography` et `Document` « Fiche ».
5. **Écrire et nettoyer** : réécrire `writer.js` avec les nouveaux labels/relations et une
   suppression par `owner_reference` pour garantir l'idempotence.
6. **Vérifier et rapporter** : adapter `verify.js`, produire `report.jsonl`/`summary.json`,
   passer les fixtures puis le corpus complet.

Le reste du document détaille chaque étape, les structures de données, les règles de
mapping et les tests attendus.

---

## 2. Point de départ : ce qui existe et ce qui doit changer

L'implémentation actuelle se trouve dans `api/src/services/graph/`. Elle est déjà une bonne
base (normalisation, extraction des sections, écriture par lots, vérification), mais elle
projette volontairement un modèle **aplati** qui ne respecte pas la cible.

### 2.1 Écarts principaux

| Sujet | Implémentation actuelle | Cible `mapping_rules.md` | Action |
|---|---|---|---|
| Clé `PhysicalPerson` | `person:<mongo_id>` | une seule personne par `reference`, `mongo_ids[]` | remplacer la clé et agréger les `_id` |
| `Name` | clé avec `mongo_id`, relations `MAIN_NAME`/`NAMED` | clé propre à la fiche (`<reference>:...`) et relations `Main_name`/`Named` | renommer les relations, changer la clé |
| Dates | propriétés plates `date_start/date_end` | nœuds `Time` (`Instant`/`TimeInterval`) + `OccuredAt` | créer les nœuds `Time` |
| Rôles | `Role` créé pour chaque champ, relation `HAS_ROLE` | `Role` T3 rattaché au `Factoid` + `Participate` réifié ; grades en `Role` reliés directement au `Factoid` par `WITH_RANK` | séparer rôle, grade et participation |
| Type de fait | `FactoidType` par section | `FactoidType` par champ (T5) + `HasType` | catalogue champ → type |
| Sections | `careers.js` couvre 7 sections | toutes les sections C–N, y compris `assets`, `politicalCareer`, `distinctiveSign`, `orality`, `otherActivities` | compléter le catalogue |
| `participate` | absent | nœud intermédiaire `(:Participate)` | ajouter la réification |
| `problem` | absent | extrait textuel du commentaire problématique | ajouter l'extraction |
| `quantity_text` | absent | montants conservés en chaîne | ajouter l'extraction |
| `GroupP` | absent | `GroupP` | ajouter |
| `DocumentType` | absent | nœud `DocumentType` + `AttachedTo`/`BelongsTo` | ajouter |
| `textualProduction` | modèle partiel, `rejected` | `produit`, `Attribut`, `Composition/datation`, `Dédicace`, `Contexte`, `Edition`, `Exemplaire`, `Incipit`, versions/traductions | refondre |
| Bibliographie | `HAS_BIBLIOGRAPHY` direct personne→source | `Document` « Fiche » + `ReferTo` | ajouter la fiche et changer les arcs |
| Lieux/zones | `meta.places` toujours en `Place` | `Place` vs `Zone` selon diocèse/région | ajouter la classification géographique |
| `meta.titles` | partiellement utilisé | `Document` + `LinkedTo` selon le champ | généraliser |
| `mongo_ids` | absent | agrégation des doublons de référence | ajouter |
| `certainty=rejected` | utilisé pour les œuvres rejetées | `probable` + `problem` (D14) | supprimer `rejected` |

### 2.2 Fichiers à faire évoluer

| Fichier actuel | Devenir |
|---|---|
| `api/src/services/graph/normalize.js` | conserver et étendre : dates, problème, montants, références, mentions, rôles |
| `api/src/services/graph/model.js` | remplacer le `GraphModel` plat par un constructeur de payload générique |
| `api/src/services/graph/identity.js` | adapter à la clé `reference` et aux deux faits de vie (`identity.status` ignoré) |
| `api/src/services/graph/careers.js` | remplacer par un moteur de faits génériques + catalogue de champs |
| `api/src/services/graph/production.js` | refondre selon R60–R74 |
| `api/src/services/graph/bibliography.js` | ajouter le `Document` « Fiche » et `ReferTo` |
| `api/src/services/graph/writer.js` | réécrire les requêtes Cypher et la stratégie de nettoyage |
| `api/src/services/graph/verify.js` | adapter aux nouveaux labels/relations |
| `api/src/services/graph/reader.js` | adapter la traversée et les noms de relations |
| `api/scripts/import-neo4j.js` | ajouter rapport, reprise, options de corpus |
| `admin/resources/js/view.js` | mettre à jour les libellés et sélecteurs de relations |

Il est recommandé de **ne pas réécrire le CLI ni la configuration** : `config.js`, `sync.js`
et la structure du CLI restent utilisables. Le travail porte sur le constructeur de modèle
et le writer.

---

## 3. Architecture cible

### 3.1 Modules

Créer une couche claire, testable sans Neo4j, avec les modules suivants :

```
api/src/services/graph/
├── config.js                 # existant : connexion .env / Neo4j
├── reader.js                 # existant : lecture du graphe pour l'API
├── sync.js                   # existant : orchestration d'une fiche
├── builder.js                # orchestration : fiche -> payload
├── normalize.js              # nettoyage, clés, dates, mentions, références
├── taxonomies.js             # chargement + validation T1..T9
├── entities.js               # Place, Zone, MoralEntity, Person, Document source, Time
├── factoid.js                # fabrique Factoid + Participate
├── identity.js               # section identity
├── sections.js               # catalogue des champs C–N et mapping générique
├── production.js             # section textualProduction
├── bibliography.js           # section bibliography + Document « Fiche »
├── payload.js                # IR -> structures sérialisables pour Cypher
├── writer.js                 # requêtes Cypher, contraintes, nettoyage
├── verify.js                 # contrôles post-import
└── report.js                 # rapport JSONL + résumé
```

### 3.2 Modèle interne (IR)

Le constructeur ne doit pas écrire directement en Cypher. Il produit un objet intermédiaire
normalisé, puis `payload.js` le transforme en tableaux prêts pour `UNWIND`.

Proposition d'IR :

```js
{
  reference: '487',
  mongo_ids: ['5de691957b945ca77ef11d64'],
  person: {
    id: 'physical_person:487',
    reference: '487',
    name: 'ALEXANDER de Villa Dei',
    shortdesc: '...',
    genre: 'M',
    activityPeriod: '1190-1240',
    activityMediane: 1215
  },
  names: [ { id, completeName, relation: 'Main_name'|'Named', certainty } ],
  factoids: [ { id, description, original_text, notes, certainty, problem,
                factoidType, participate: {...}, time: [...], places: [...],
                zones: [...], institutions: [...], people: [...], sources: [...],
                titles: [...], quantity_text? } ],
  documents: [ { id, kind: 'work'|'source'|'fiche', name, ... } ],
  editions: [ ... ],
  exemplaires: [ ... ],
  incipits: [ ... ],
  groups: [ ... ],
  relations: [ { type, from, to, props } ]   // relations non portées par un fait
}
```

Deux options sont possibles :

- **IR typé** (recommandé) : structures dédiées `factoids`, `documents`, etc., comme
  aujourd'hui. Plus lisible et plus facile à tester.
- **IR générique** : `nodes[]` + `edges[]`. Plus simple pour le writer, mais moins pratique
  pour les règles métier.

La spec retient l'IR typé, avec une phase finale de mise à plat dans `payload.js`.

### 3.3 Cycle de vie d'une fiche

```
readFiche()
  -> validateEnvelope()
  -> normalizeEnvelope()
  -> extractIdentity()
  -> extractSections()
  -> extractTextualProduction()
  -> extractBibliography()
  -> dedupeAndLink()
  -> buildPayload()
  -> writeGraph()
  -> verifyGraph()
  -> report()
```

Chaque étape doit être **pure** (pas d'accès réseau) sauf `readFiche`, `writeGraph` et
`verifyGraph`. C'est ce qui permet le `--dry-run` et les tests dorés.

---

## 4. Modèle physique Neo4j

### 4.1 Labels et propriétés

Les noms conceptuels de `mapping_rules.md` sont conservés. Pour les labels contenant un
espace (`Moral entity`), le label physique retenu est `MoralEntity` : les espaces sont
possibles en Cypher avec backticks, mais ils compliquent l'outillage (driver, exports,
requêtes). Un commentaire de code et la documentation de `spec/graph_model.md` doivent
rappeler que `MoralEntity` implémente l'entité `Moral entity` du schéma DAPHNE.

| Label | Propriétés principales | Clé unique |
|---|---|---|
| `PhysicalPerson` | `reference`, `mongo_ids[]`, `name`, `shortdesc`, `genre`, `activityPeriod`, `activityMediane`, `created_at`, `updated_at` | `reference` |
| `Name` | `completeName`, `certainty`, `owner_reference` | `norm_key` |
| `Factoid` | `description`, `original_text`, `notes`, `certainty`, `problem`, `quantity_text`, `owner_reference` | `norm_key` |
| `FactoidType` | `description` | `norm_key` |
| `Time:Instant` | `date` (entier), `instant_id`, `granularity` | `norm_key` |
| `Time:TimeInterval` | `begin`, `finish`, `interval_id`, `granularity`, `open_start`, `open_end` | `norm_key` |
| `Place` | `place_description` | `norm_key` |
| `Zone` | `zone_description` | `norm_key` |
| `MoralEntity` | `name` | `norm_key` |
| `Person` | `shortdesc`, `name` | `norm_key` |
| `Role` | `role_description` (rôle ou grade T3) | `norm_key` |
| `Document` | `name`, `source_id`, `doc_type`, `link`, `owner_reference`, `mongo_ids[]` (fiche) | `norm_key` |
| `DocumentType` | `documenttypedescription` | `norm_key` |
| `Edition` | `title`, `publicationdate`, `editor`, `pages`, `edition_type` | `norm_key` |
| `Exemplaire` | `reference`, `archivingLocation`, `sheet`, `scribeName` | `norm_key` |
| `Incipit` | `text`, `kind` | `norm_key` |
| `GroupP` | `group_descr` | `norm_key` |
| `Participate` | `certainty`, `role` (nom de champ brut tant que T3 non résolu), `participate_id` | `norm_key` |

Tous les nœuds portent aussi `norm_key` (clé technique de fusion) et, lorsque le schéma
DAPHNE le prévoit, un alias `*_id` de même valeur (`place_id`, `zone_id`, `factoid_id`,
`instant_id`, `interval_id`, `role_id`, `doc_id`, `edition_id`,
`exemplaire_id`, `incipit_id`, `group_id`, `participate_id`). Les alias évitent de coupler
les requêtes Cypher à un nom technique unique.

`Document.doc_type` est une **propriété technique de filtrage** (`SOURCE`, `WORK`, `FICHE`),
et non un remplacement de `DocumentType`. Elle permet des requêtes efficaces sans jointure
et préserve la compatibilité de l'API actuelle.

### 4.2 Relations

Les relations DAPHNE sont conservées avec leur casse exacte. Les relations techniques
propres à l'implémentation sont signalées `(technique)`.

| Relation | Source → cible | Propriétés | Règle |
|---|---|---|---|
| `Main_name` | `PhysicalPerson` → `Name` | `certainty` | R2 |
| `Named` | `PhysicalPerson` → `Name` | `certainty` | R3 |
| `HasType` | `Factoid` → `FactoidType` | `certainty` | R4, R14 ; absent pour `curriculum.grades` (D22) |
| `OccuredAt` | `Factoid` → `Time` | `certainty`, `datingType`, `precision` ; pour un intervalle : `beginDatingType`, `finishDatingType` | R6, R7 |
| `TookPlaceAt` | `Factoid` → `Place` | `certainty` ; `precision` réservée (absente en v1) | R8 |
| `TookPlaceIn` | `Factoid` → `Zone` | `certainty` ; `precision` réservée (absente en v1) | R9 |
| `isLocated` | `Place` → `Zone` | `certainty` | R9 |
| `locatedIn` | `MoralEntity` → `Place` | `certainty` | R81 |
| `ReferTo` | `Factoid` → `Document` source ; `Document` œuvre → `Document` source ; `Document` fiche → `Document` source ; `Edition` → `Document` œuvre (travail éditorial) | `certainty`, `volume`, `pages` | R5, R66, R74–R77 |
| `LinkedTo` | `Factoid` → `Person` / `Document` ; `Document` fiche → `PhysicalPerson` | `link_type`, `certainty` | R11, R12, R22–R33, R62–R73, R79 |
| `ConnectedBy` | `PhysicalPerson` → `Person` | `kinship`, `certainty` | R24 |
| `hasRoleIn` | `Factoid` → `MoralEntity` | `certainty` | R10, R41, R56 |
| `hasFunctionIn` | `Factoid` → `MoralEntity` | `certainty` | R43, R44, R47 |
| `belongedTo` | `PhysicalPerson` / `Factoid` → `MoralEntity` | `certainty` | R37, R42 |
| `PersonGroup` | `PhysicalPerson` → `GroupP` | `certainty` | R29 |
| `IsLinkedTo` | `GroupP` → `MoralEntity` | `certainty` | R29 |
| `Subset` | `GroupP` → `GroupP` | `certainty` | R29 |
| `produit` | `PhysicalPerson` → `Document` œuvre | `certainty` | R61, R62 |
| `Published` | `Document` œuvre → `Edition` | `certainty` | R65 |
| `PUBLISHED_AT` (technique) | `Edition` → `Place` | aucune | lieu d'édition, si présent |
| `witnessed` | `Document` œuvre → `Exemplaire` | `certainty` | R67 |
| `contains` | `Exemplaire` ou `Document` œuvre → `Incipit` | `certainty` | R68 |
| `IsPartOf` | `Document` enfant → `Document` parent | `certainty` | R63, R69, R70 |
| `BelongsTo` | `Document` → `DocumentType` | `certainty` | R69, R70 |
| `AttachedTo` | `Document` → `DocumentType` | `certainty` | R71, R77, R79 |
| `HAS_PARTICIPATION` (technique) | `PhysicalPerson` → `Participate` | `certainty`, `role` | D20 |
| `PARTICIPATES_IN` (technique) | `Participate` → `Factoid` | aucune | D20 |
| `WITH_ROLE` (technique) | `Factoid` → `Role` (rôle T3) | aucune | D20 |
| `WITH_RANK` (technique) | `Factoid` → `Role` (grade du sous-ensemble `grades` T3) | aucune | D22, R36 |

### 4.3 Réification de `Participate` et rattachement du rôle/grade

La relation n-aire `Participate` du schéma DAPHNE est réifiée par un nœud qui relie la
personne au fait. Le rôle qualifie le `Factoid` et lui est donc rattaché directement,
sans passer par le nœud `Participate`. Pour `curriculum.grades`, le grade (`Role` T3 du
sous-ensemble `grades`) est relié directement au `Factoid` par `WITH_RANK` :

```
(:PhysicalPerson)-[:HAS_PARTICIPATION {certainty, role}]->(:Participate {certainty, role})
(:Participate)-[:PARTICIPATES_IN]->(:Factoid)
(:Factoid)-[:WITH_ROLE]->(:Role)     // si un rôle T3 est reconnu
(:Factoid)-[:WITH_RANK]->(:Role)     // grade de curriculum.grades, directement depuis le Factoid
```

Règles :

- un `Participate` est créé pour **chaque** `Factoid` de parcours, même sans rôle ;
- `Participate.role` contient le nom du champ JSON (`grades`, `benefits`, …) tant que
  le rôle normalisé n'est pas déterminé ; si un `Role` est créé, la propriété `role`
  peut être conservée comme information de traçabilité ;
- `WITH_ROLE` a toujours pour source le `Factoid`, jamais le nœud `Participate` ; le cas
  s'applique à tous les champs produisant un rôle (`curriculum.preUniversity`,
  `curriculum.collegeFundations`, `professionalCareer.*`, et les futurs champs C–N
  concernés), à l'exclusion de `curriculum.grades` ;
- les grades universitaires (ex-T4) restent des termes de T3 (D22) et sont des `Role`
  dans le graphe : `curriculum.grades` relie directement le `Factoid` au `Role` (grade
  T3 du sous-ensemble `grades`) par `WITH_RANK`, sans `Role` générique `enseignant` ni
  `WITH_ROLE`. Aucun type de nœud distinct « grade »/`Rank` n'est créé ; aucun
  `WITH_RANK` n'est créé pour les autres champs ; aucun `FactoidType` « Grade » ni
  relation `HasType` n'est créé pour `curriculum.grades` (D22). `identity.status`
  (R19, D7) et `curriculum.university` (R35, D21) ne sont pas mappés ;
- `Participate` porte `owner_reference` pour le nettoyage.

Cette modélisation est la traduction physique du n-ary `Participate` ; les relations
techniques `HAS_PARTICIPATION`, `PARTICIPATES_IN`, `WITH_ROLE` et `WITH_RANK` ne font
pas partie du schéma conceptuel et doivent être documentées comme telles.

### 4.4 Contraintes et index

Créer si elles n'existent pas :

```cypher
CREATE CONSTRAINT physical_person_reference IF NOT EXISTS
FOR (n:PhysicalPerson) REQUIRE n.reference IS UNIQUE;

CREATE CONSTRAINT name_norm_key IF NOT EXISTS
FOR (n:Name) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT factoid_norm_key IF NOT EXISTS
FOR (n:Factoid) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT factoid_type_norm_key IF NOT EXISTS
FOR (n:FactoidType) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT instant_norm_key IF NOT EXISTS
FOR (n:Instant) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT interval_norm_key IF NOT EXISTS
FOR (n:TimeInterval) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT place_norm_key IF NOT EXISTS
FOR (n:Place) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT zone_norm_key IF NOT EXISTS
FOR (n:Zone) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT moral_entity_norm_key IF NOT EXISTS
FOR (n:MoralEntity) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT person_norm_key IF NOT EXISTS
FOR (n:Person) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT role_norm_key IF NOT EXISTS
FOR (n:Role) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT document_norm_key IF NOT EXISTS
FOR (n:Document) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT document_type_norm_key IF NOT EXISTS
FOR (n:DocumentType) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT edition_norm_key IF NOT EXISTS
FOR (n:Edition) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT exemplaire_norm_key IF NOT EXISTS
FOR (n:Exemplaire) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT incipit_norm_key IF NOT EXISTS
FOR (n:Incipit) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT group_p_norm_key IF NOT EXISTS
FOR (n:GroupP) REQUIRE n.norm_key IS UNIQUE;

CREATE CONSTRAINT participate_norm_key IF NOT EXISTS
FOR (n:Participate) REQUIRE n.norm_key IS UNIQUE;
```

Index utiles (non uniques) :

```cypher
CREATE INDEX document_source_id IF NOT EXISTS FOR (n:Document) ON (n.source_id);
CREATE INDEX document_owner IF NOT EXISTS FOR (n:Document) ON (n.owner_reference);
CREATE INDEX factoid_owner IF NOT EXISTS FOR (n:Factoid) ON (n.owner_reference);
CREATE INDEX name_owner IF NOT EXISTS FOR (n:Name) ON (n.owner_reference);
CREATE INDEX participate_owner IF NOT EXISTS FOR (n:Participate) ON (n.owner_reference);
```

### 4.5 Clés de fusion

| Élément | `norm_key` |
|---|---|
| `PhysicalPerson` | `physical_person:<reference>` |
| `Name` | `name:<reference>:identity:<name\|nameVariant>:<sha1(nom nettoyé)>` |
| `Factoid` | `factoid:<reference>:<section>:<champ>:<sha1(valeur brute)>` |
| `FactoidType` | `factoid_type:<slug>` |
| `Instant` | `instant:<année>` (ou `instant:<norm_key(valeur)>` si non numérique) |
| `TimeInterval` | `interval:<début>:<fin>` (`open` pour une borne absente) |
| `Place` | `place:<norm_key(nom)>` |
| `Zone` | `zone:<norm_key(nom)>` |
| `MoralEntity` | `moral_entity:<norm_key(nom)>` |
| `Person` | `person:<norm_key(nom)>` |
| `Role` | `role:<norm_key(terme T3, rôle ou grade)>` |
| `Document` source | `source:<sourceNormKey(référence)>` |
| `Document` œuvre | `document:<reference>:<section>:<index>:<norm_key(titre)>` |
| `Document` version | `<norm_key(œuvre)>:version:<index>:<norm_key(titre)>` |
| `Document` fiche | `fiche:<reference>` |
| `DocumentType` | `document_type:<slug>` |
| `Edition` | `edition:<norm_key(œuvre)>:<type>:<sha1(texte)>` |
| `Exemplaire` | `exemplaire:<norm_key(œuvre)>:<norm_key(référence)>` |
| `Incipit` | `incipit:<norm_key(œuvre)>:<kind>:<sha1(texte)>` |
| `GroupP` | `group:<norm_key(valeur)>` |
| `Participate` | `participate:<norm_key(factoid)>` |

Les clés des `Name` et `Factoid` sont **propres à la fiche** : elles utilisent `reference`,
pas `_id` MongoDB. Ainsi deux `_id` partageant une même `reference` produisent les mêmes
nœuds et sont fusionnés (D19).

---

## 5. Pipeline détaillé

### 5.1 Lecture et validation d'enveloppe

Entrées acceptées :

- un fichier JSON (`--file`) ;
- la collection MongoDB `prosopography` (`--mongo`) ;
- un flux de références (`--references`, utile pour rejouer un échantillon ou les échecs).

Contrôles bloquants ou signalés :

| Cas | Comportement |
|---|---|
| fiche non objet | erreur de fiche, pas d'écriture |
| `reference` absente ou vide | fiche ignorée, comptée dans le rapport |
| `reference` dupliquée dans MongoDB | importée, `mongo_ids` agrégés, signalée |
| `raw` / `extras` | jamais exportés dans le graphe (D18/R79) |
| clé de section inconnue | signalée (R80), ignorée |
| `textualProduction` inconnue | signalée (R80) |

La lecture MongoDB doit rester compatible avec le driver `mongodb` actuel (l'API utilise
`mongodb@2`). Le CLI actuel utilise `MongoClient.connect` en callback ; ne pas changer de
driver sans nécessité.

La `reference` est **toujours convertie en chaîne** avant construction des clés (`487`,
`50875`, …), même si MongoDB la stocke comme nombre. C'est la clé fonctionnelle de la
`PhysicalPerson`.

**Nommage canonique (D12/P.1).** Le lecteur doit utiliser les clés réellement présentes
dans MongoDB, avec une tolérance transitoire pour les variantes fautives :

| Clé canonique | Variante à tolérer / corriger | Comportement |
|---|---|---|
| `identity.shortDescription` | `identity.description` | lire les deux, préférer `shortDescription` |
| `identity.activityMediane` | `identity.mediane` | lire les deux |
| `origin.diocese` | `origin.diosese` | lire les deux |
| `relationalInsertion.friends` | `friendsOrEnemies` | lire les deux |
| `professionalCareer.kingdomChurchFunction` | `kingdowChurchFunction` | lire les deux, journaliser la clé fautive |
| `textualProduction.medicineOpus` | `medicine` | lire les deux dans `textualProduction` uniquement |
| `textualProduction.discussedManyFields` | absent de certains types | accepter la clé si présente |
| `bibliography.workSources` | absent de `bibliography.js` | accepter la clé |

La correction définitive des clés MongoDB et des types TypeScript reste une tâche de la
source (D12) ; le lecteur du graphe ne doit pas perdre de données pendant la transition.

### 5.2 Normalisation

Fonctions à conserver/étendre dans `normalize.js` :

| Fonction | Rôle |
|---|---|
| `cleanText(value)` | supprime `$ £ % * &`, tabulations, `=`, normalise les espaces, retire la ponctuation finale |
| `normKey(value)` | minuscules, sans accents, sans ponctuation, espaces normalisés |
| `sourceNormKey(value)` | `normKey` + suppression des URL, crochets et années entre parenthèses |
| `isPlaceholder(value)` | vide, `?`, `?MS.` |
| `certaintyFrom(value)` | `uncertain` si `?`, `probable` si mots de doute, sinon `certain` |
| `parseDateMeta(meta)` | retourne la liste des dates structurées |
| `parsePersonMentions(value, ignore)` | extrait `$Nom, qualité$` |
| `parseMetaNames(meta, ignore)` | extrait `meta.names` |
| `parseManuscript(value)` | `Exemplaire` |
| `parseReference(value)` | source + volume + pages |
| `extractProblem(comments)` | extrait la phrase problématique |
| `extractQuantityText(value)` | montant/monnaie en chaîne |
| `sha1Short(value)` | identifiant stable |

Règles de normalisation à ajouter ou corriger :

1. **Commentaire de valeur** : si la valeur commence par `/`, elle ne produit pas de
   `description` ; le texte est placé dans `notes`. C'est une correction par rapport au
   code actuel, qui retire le `/` et conserve la valeur en description.
2. **Ponctuation finale** : retirée des clés et des valeurs lisibles, conservée dans
   `original_text`.
3. **Balises FJPG** : `$`, `£`, `%`, `*`, `&`, `=` deviennent des espaces (sauf `$...$`
   utilisés pour les personnes, qui sont parsés **avant** le nettoyage global).
4. **Placeholders** : aucun nœud, aucun `Factoid`, aucune ligne de relation.
5. **`certainty`** : calculé sur la **valeur brute** du champ (R13), pas sur les
   commentaires. Pour une date, utiliser `value` de la date et, si présent, son booléen
   `certain`.

### 5.3 Identité

#### `identity.name` et `identity.nameVariant`

- `name` : un nœud `Name` par valeur non vide ; relation `Main_name {certainty}`.
- `nameVariant` : un nœud `Name` par valeur ; relation `Named {certainty}`.
- `PhysicalPerson.name` : nom principal nettoyé ; si `identity.name` est vide, utiliser
  `prosopography.title` (R78).
- `shortdesc` : `identity.shortDescription.value` nettoyé.
- `genre` : `male` → `M`, `female` → `F` (T7), sinon valeur nettoyée ou absence.
- `activityPeriod` : `identity.datesOfActivity.value` nettoyé (ex. `1222-1280`).
- `activityMediane` : `identity.activityMediane` ou `extras.activityMediane`, converti en
  entier. Aucun `Time` ni `AsOf` (D6).
- `mongo_ids` : tous les `_id` rencontrés pour la même `reference`.

Les `reference[]` portées par les entrées d'identité (hors noms) ne sont pas mappées par
R2/R3 : la spec ne prévoit pas d'arc `SOURCED_BY` depuis `Name` ou `PhysicalPerson`. Les
références éventuelles sont donc journalisées, pas exportées, sauf si une règle ultérieure
les prend en charge.

#### `identity.datesOfLife`

Faits de vie distincts (D5, D23) :

| Fait | Source | `OccuredAt` |
|---|---|---|
| « Naissance » (canonique, unique par fiche) | `startDate.date` + `origin.birthPlace` | `Instant` de la date de début |
| « Décès » | `endDate.date` | `Instant` de la date de fin |

- Le fait « Naissance » est canonique et unique par fiche : identifiant stable
  `factoid:<reference>:naissance`, libellé `Naissance` (D23). `identity.datesOfLife`
  fournit la date (`OccuredAt`) et `origin.birthPlace` fournit les lieux et sources du
  **même** `Factoid` ; si l'un des deux champs est absent, le fait est créé à partir de
  l'autre.
- Si `meta.dates` est vide, tenter une extraction depuis la valeur :
  - deux années → début = première, fin = seconde ;
  - une seule année → pour `datesOfLife`, l'affecter à la fin (décès) si la valeur
    comporte un `-` initial ou un vocabulaire funéraire ; sinon créer un seul fait de
    décès par défaut et journaliser l'ambiguïté.
- Chaque fait porte son propre `certainty` et un seul `Participate` ; pour le fait
  canonique « Naissance », la `certainty` du nœud est la plus prudente des EI
  contributrices (`uncertain` > `probable` > `certain`), tandis que chaque relation
  (`OccuredAt`, `TookPlaceAt`, `TookPlaceIn`, `ReferTo`, etc.) conserve la certitude de
  l'EI dont elle provient.
- Chaque `OccuredAt` porte son `datingType` T10 ; les qualificatifs de `startDate` et
  `endDate` sont conservés séparément.
- Le `TimeInterval` global de `datesOfLife` **n'est pas créé** (R18).

#### Fait canonique « Naissance » (D23)

Règles de fusion entre `identity.datesOfLife` et `origin.birthPlace` :

- identifiant : `factoid:<reference>:naissance` ; libellé affiché : `Naissance` ;
- `description` : concaténation par ` — ` des descriptions non vides des EI
  contributrices, dans l'ordre date (`Naissance (<année>)`) puis lieu de naissance ;
- `original_text` : valeurs brutes distinctes concaténées par ` ; ` ;
- `certainty` : la plus prudente des EI contributrices ; les relations gardent la
  certitude de leur EI d'origine ;
- `notes` et `problem` : union dédupliquée des textes ; `Participate` et
  `HasType → factoid_type:naissance` sont créés une seule fois ;
- `Participate.role` : `birthPlace` si `origin.birthPlace` existe, sinon `datesOfLife` ;
- aucun second `Factoid` « Naissance » n'est créé pour la fiche.

#### `identity.status`

- Champ **non mappé** vers le graphe (R19, D7) : aucun `Factoid` « Statut », aucun
  nœud `Role`, aucune relation `Participate` et aucun avertissement.
- Le champ est ignoré car il fait doublon avec les faits de cursus et de carrière.

### 5.4 Fabrique générique `Factoid` + `Participate`

Pseudo-code :

```js
function buildFactoid(ctx, section, field, entry, index) {
  const raw = entry.value == null ? '' : String(entry.value);
  if (!raw || isPlaceholder(raw)) return null;

  const isComment = /^\s*\//.test(raw);
  const description = isComment ? null : cleanText(raw);
  const notes = joinNotes(entry.comment, isComment ? cleanText(raw) : null);
  const certainty = certaintyFrom(raw);
  const problem = extractProblem(entry.comment);

  const factoid = {
    id: `factoid:${ctx.reference}:${section}:${field}:${sha1Short(raw)}`,
    description,
    original_text: raw.trim(),
    notes,
    certainty,
    problem,
    factoid_type: factoidTypeFor(section, field),
    quantity_text: extractQuantityText(raw)
  };

  const participate = {
    id: `participate:${factoid.id}`,
    factoid: factoid.id,
    person: ctx.personId,
    certainty,
    role: field                  // rôle brut tant que T3 non résolue
  };

  // WITH_ROLE : toujours depuis factoid.id vers Role (jamais pour curriculum.grades).
  // Pour curriculum.grades, le grade est un Role relié directement au Factoid par WITH_RANK.
  const roleNode = resolveRole(section, field, raw, entry);
  const gradeNode = resolveGrade(section, field, raw, entry);

  const links = {
    times: buildTimes(entry.meta),
    places: buildPlaces(entry.meta, entry, ctx),
    zones: buildZones(entry.meta, entry, section, ctx),
    institutions: buildInstitutions(entry.meta, field, certainty),
    people: buildPeople(entry, ctx, section, field),
    sources: buildSources(entry, section, certainty),
    titles: buildTitles(entry.meta, section, field, certainty)
  };

  return { factoid, participate, roleNode, gradeNode, links };
}
```

Points d'attention :

- `description` vide (entrée commentaire) : le `Factoid` existe quand même si la valeur
  contient de l'information ; sinon, ne pas créer de fait.
- `original_text` conserve la valeur brute, y compris les balises FJPG.
- `notes` concatène les commentaires ; les commentaires FJPG commençant par `/` sont
  nettoyés du slash.
- `problem` : voir §5.7.
- `HasType` : relation `Factoid -> FactoidType` avec `certainty` ; absente pour
  `curriculum.grades` (pas de `FactoidType` « Grade », D22).
- `Participate` : toujours créé, même sans rôle ; il relie la personne au `Factoid`.
- `WITH_ROLE` : si un rôle est résolu, la relation part du `Factoid` vers le `Role`
  (jamais du `Participate`) ; `curriculum.grades` ne crée pas de `WITH_ROLE`, le grade
  est un `Role` T3 relié directement au `Factoid` par `WITH_RANK`.

### 5.5 Entités périphériques

#### `Time` / `Instant` / `TimeInterval`

- `meta.dates[]` peut contenir :
  - `{ type: 'SIMPLE', date: 1248 }` → `(:Time:Instant {date: 1248})` ;
  - `{ type: 'INTERVAL', startDate: { date: 1180 }, endDate: { date: 1225 } }` →
    `(:Time:TimeInterval {begin: 1180, finish: 1225})`.
- Chaque date crée un `OccuredAt` ; plusieurs dates = plusieurs arcs (R7).
- Deux dates identiques fusionnent par `norm_key`.
- `datingType` est porté par `OccuredAt`, jamais par le nœud `Time` : `Instant`
  reste partagé par année et les qualificatifs de deux faits ne se contaminent pas.
- `granularity` est porté par `Time` ; `precision` par `OccuredAt`. Les deux valent
  `year` tant que la saisie ne fournit pas le jour ou le mois.
- T10 résout les types source :
  - `SIMPLE` → `exact` ;
  - `NEAR` → `approximatif` ;
  - `BEFORE` → `ante` ;
  - `AFTER` → `post`.
  Les termes peuvent être renommés ; les alias de T10 doivent toujours couvrir les
  quatre types source.
- Pour un `TimeInterval`, les qualificatifs des bornes sont portés par l’arc
  `OccuredAt` (`beginDatingType`, `finishDatingType`), pas par le nœud partagé.
- Un intervalle sans borne de fin produit `open_end: true` et la clé
  `interval:<début>:open` ; sans borne de début, `open_start: true` et
  `interval:open:<fin>`.
- Un intervalle sans aucune borne, ou une date non numérique, produit
  `ambiguous_date` et aucun nœud `Time`.
- `datesOfLife` reste composé de deux `Instant` (D5) ; les qualificatifs de
  `startDate`/`endDate` sont reportés sur les deux `OccuredAt`.
- `date_display` n'est pas nécessaire sur `Time` ; conserver la valeur lisible dans
  `Factoid.original_text`/`description`.

#### `Place`, `Zone`, `isLocated`

Algorithme :

1. `meta.zones` / `meta.zone` → `Zone`.
2. `origin.diocese` → `Zone` (D8).
3. `meta.places` → `Place` par défaut. `curriculum.university` est ignoré
   (R35, D21) : ce champ ne produit ni `Place`, ni `MoralEntity`, ni
   avertissement `unknown_university`.
4. Si un nom de `meta.places` est un diocèse connu (`api/resources/json/dioceses-studium-points.json`),
   une région ou un pays connu (liste `regions.json` à maintenir), le classer en `Zone`.
5. Si une entrée contient à la fois un `Place` et une `Zone`, créer `isLocated`
   `Place -> Zone` avec la `certainty` du fait.
6. Pour `origin.birthPlace`, rattacher le(s) `Place` au `Zone` du diocèse de la même fiche
   (`origin.diocese`) même si les deux informations viennent d'EI différentes (R21).
7. Si un nom de `meta.places` correspond à un titre de `meta.titles`, ne pas créer de
   `Place` : créer un `Document` (R8).

La classification géographique est un point de risque : elle repose sur des listes. Elle
doit être centralisée dans `api/src/services/graph/resources/geo-classification.json` avec
au minimum :

- les diocèses (issus de `dioceses-studium-points.json`, champ `Chef_lieu`/`Diocèse`) ;
- les pays et grandes régions historiques (France, Italie, Allemagne, Flandres, Bohême,
  Aragon, Castille, Angleterre, Écosse, etc.) ;
- les zones observées dans le corpus (`meta.zones`).

Tout nom non classé reste `Place` et est signalé si le contexte suggère une région
(`en`, `dans`, `royaume de`, `diocèse de`).

#### `MoralEntity`

- `meta.institutions` → nœud `MoralEntity` (`name` nettoyé des ponctuations parasites :
  `Eberbach,` → `Eberbach`).
- Relation par défaut : `hasRoleIn` (R10).
- Pour les fonctions : `hasFunctionIn` (R43, R44, R47).
- Pour l'appartenance (collège, ordre) : `belongedTo` (R37, R42).
- Localisation de l'institution : `locatedIn` {certainty} vers un `Place`
  (R81). La ville du fait, quand elle existe, reste un `Place` ; le lien
  `locatedIn` porte la localisation de l'institution, pas celle du `Factoid`.
- Ne pas créer de `MoralEntity` pour les actes, les grades ou les rôles (T3) : un nom
  d'institution en tête de valeur ne suffit pas.
- **Arbitrage lieu/institution (R10, exception)** : si une valeur de `meta.institutions`
  correspond à un lieu connu — `Zone` de `geo-classification.json`, ville de la liste
  `cities`, ou nom déjà présent dans `meta.places` de la même EI — créer `Place`/`Zone` et
  `TookPlaceAt`/`TookPlaceIn` au lieu d'un `MoralEntity`. Exemple : `Lyon` dans
  « Concile de Lyon » est une ville, pas une institution. Journaliser
  `institution_reclassified_as_place`.
- **`curriculum.university` ignoré (R35, D21)** : ce champ ne produit ni
  `MoralEntity` (université, faculté, nation, couvent), ni `Place`, ni
  avertissement. T11 n'est pas appliquée par le mapping.

#### `Person`

- Sources : `$...$` dans `value` et `comment`, `meta.names`.
- Découpage : le nom est la partie avant la première virgule ; la partie après devient
  `shortdesc`.
- `norm_key` : `person:<normKey(nom)>`.
- Auto-référence : si le nom correspond à `identity.name` ou `nameVariant` de la fiche,
  ne pas créer de `Person` distinct ; utiliser la `PhysicalPerson` de la fiche.
- Les `Person` sont globales et fusionnées par nom ; un même nom cité dans plusieurs fiches
  pointe vers le même nœud.
- La relation dépend du champ (voir catalogue §5.6) :
  - `LinkedTo` depuis le `Factoid` (amitié, controverse, service, etc.) ;
  - `ConnectedBy` depuis la `PhysicalPerson` (réseau familial).
- `shortdesc` : la qualité après la virgule, nettoyée.

#### `Document` source

- `reference[]` d'une EI : un `Document` par référence.
- `source_id` = `source:<sourceNormKey(référence)>` ; `name` = forme la plus courte
  rencontrée ; `variants[]` = toutes les formes.
- `ReferTo` depuis le `Factoid` avec `certainty`, `volume`, `pages`.
- Extraction `volume`/`pages` :

```js
// WEIJERS: 1 (1994), 56-58.  ->  volume=1, pages=56-58
// CUP: I, 209-210 (n° 178).  ->  volume=I, pages=209-210
const m = ref.match(/^(.+?):\s*([^,]+?)(?:\s*\([^)]*\))?\s*,\s*(.+?)\.?$/);
```

Si le motif n'est pas reconnu, `volume`/`pages` sont absents ; la référence reste un
`Document` source.

#### `meta.titles`

- Hors `textualProduction` (R12) : `Document {name: titre}` + `LinkedTo` depuis le
  `Factoid`, `link_type: 'œuvre citée'`.
- Exceptions de `link_type` :
  - `controversyOrDebates` → `objet du débat` (R27) ;
  - `commissions.*` → `mandat` (R52) ;
  - `textualProduction` → traitement spécifique §5.7.

### 5.6 Catalogue des champs C–N

Le catalogue est la source de vérité pour T5. Chaque entrée `(section, champ)` doit être
déclarée dans `sections.js` avec : `factoidType`, `role`, `personLink`,
`institutionLink`, `special`. Une clé non déclarée est signalée (R80).

#### C. `identity`

| Champ | `FactoidType` | Rôle / grade | Remarques |
|---|---|---|---|
| `name` | — | — | `Name` + `Main_name` |
| `nameVariant` | — | — | `Name` + `Named` |
| `shortDescription` | — | — | `PhysicalPerson.shortdesc` |
| `datesOfLife` | `Naissance` (fait canonique), `Décès` | — | `Naissance` fusionnée avec `origin.birthPlace` (D23), `Décès` distinct ; deux `Instant` |
| `datesOfActivity` | — | — | `activityPeriod` |
| `activityMediane` | — | — | `activityMediane` |
| `gender` | — | — | `genre` M/F |
| `status` | — | — | non mappé (doublon, R19/D7) |

#### D. `origin`

| Champ | `FactoidType` | Rôle | Remarques |
|---|---|---|---|
| `birthPlace` | `Naissance` | — | même `Factoid` canonique unique que `datesOfLife` (`factoid:<reference>:naissance`, D23), libellé `Naissance`, `description`/`original_text`/`certainty` fusionnés ; `Place`/`Zone`, `TookPlaceAt`/`TookPlaceIn` ; `isLocated` vers diocèse |
| `diocese` | `Diocèse d'origine` | — | `Zone`, `TookPlaceIn` ; rattacher les lieux de naissance |
| `movesInOutParis` | `Mobilité` | — | `$...$` → `LinkedTo` `mention` |

#### E. `relationalInsertion`

| Champ | `FactoidType` | Lien personnes | Remarques |
|---|---|---|---|
| `socialClassOrigin` | `Classe sociale d'origine` | — | valeur en `description` (D10) |
| `personalSocialClass` | `Classe sociale` | — | valeur en `description` |
| `familyNetwork` | `Réseau familial` | `ConnectedBy {kinship}` | `kinship` T1 ; fallback `LinkedTo` `relation familiale` |
| `personalServicesRelationship` | `Service` | `LinkedTo` `service` | `Role` T3 si possible ; `hasRoleIn` |
| `friends` | `Amitié/enimitié` | `LinkedTo` `amitié`/`inimitié` | « ennemi », « adversaire » → `inimitié` |
| `controversyOrDebates` | `Controverse` | `LinkedTo` `controverse` | `meta.titles` → `Document` + `objet du débat` |
| `connectionsWith` | `Relation personnelle` | `LinkedTo` `relation` | — |
| `memberOfGroups` | `Groupe d'appartenance` (si daté) | `PersonGroup` | `GroupP` ; `IsLinkedTo`/`Subset` si explicite |
| `politicalRelationships` | `Relation politique` | `LinkedTo` `politique` | `hasRoleIn` |
| `professionalRelationships` | `Relation professionnelle` | `LinkedTo` `professionnelle` | — |
| `willExecutor` | `Exécution testamentaire` | `LinkedTo` `exécution testamentaire` | cible = testateur |
| `studentProfessorRelationships` | `Relation maître-élève` | `LinkedTo` `discipline` | inverser le sens si « X est son élève » |

#### F. `curriculum`

| Champ | `FactoidType` | Rôle / grade | Remarques |
|---|---|---|---|
| `preUniversity` | `Formation préscolaire/universitaire` | `Role: écolier` (T3) | `Place`/`MoralEntity` |
| `university` | — | — | non mappé (doublon avec `grades`, R35/D21) : aucun `Factoid`, `Role`, `Participate`, `MoralEntity`, `Place` ni avertissement |
| `grades` | — (pas de `FactoidType`/`HasType`) | `Role` (grade T3) | `Factoid → Role(grade)` directement par `WITH_RANK` ; lieu extrait des parenthèses `(Paris)` ou `meta.places` |
| `universityCollege` | `Collège` | — | `belongedTo` vers `MoralEntity` |
| `collegeFundations` | `Fondation de collège` | `Role: fondateur` | `hasRoleIn` vers le collège fondé |

#### G. `ecclesiasticalCareer`

| Champ | `FactoidType` | Rôle / grade | Remarques |
|---|---|---|---|
| `ecclesiasticalStatus` | `Statut ecclésiastique` | `Role` T3 | diacre, prêtre, sous-diacre… |
| `secularPosition` | `Position séculière` | `Role` T3 | `hasRoleIn` |
| `benefits` | `Bénéfice` | `Role` T3 si possible | `hasRoleIn` ; `quantity_text` |
| `regularOrder` | `Ordre régulier` | `Role` (`frère X`, `moine X`) | `belongedTo` ; `OccuredAt` si daté |
| `regularFunctions` | `Fonction dans l'ordre` | `Role` T3 | `hasFunctionIn` |
| `popFunctions` | `Fonction pontificale` | `Role` T3 | `hasFunctionIn` ; `LinkedTo` `protecteur` |
| `otherFunctions` | `Fonction` | `Role` T3 si possible | `hasRoleIn`/`hasFunctionIn` |
| `communityFundations` | `Fondation` | — | `hasRoleIn` ; `quantity_text` |

#### H. `professionalCareer`

| Champ | `FactoidType` | Rôle | Liens spécifiques |
|---|---|---|---|
| `professorOrPerceptor` | `Professeur/précepteur` | `professeur`/`précepteur` | élèves/maîtres → `LinkedTo` `discipline` |
| `universityFunction` | `Fonction universitaire` | T3 | `hasFunctionIn` université |
| `lawFunction` | `Fonction juridique` | `juriste`/`avocat`/`procureur` | `hasRoleIn` |
| `propertiesAdministrator` | `Administration de biens` | `administrateur` | `hasRoleIn` |
| `townAdministrator` | `Administration urbaine` | T3 | `hasRoleIn` commune, `TookPlaceAt` |
| `culturalFunction` | `Fonction culturelle` | T3 | `hasFunctionIn` |
| `kingdowChurchFunction` | `Fonction royale (Église)` | T3 | `hasRoleIn` royaume ; **clé source à corriger** (D12) |
| `kingdomCulturalFunction` | `Fonction royale (culture)` | T3 | `hasRoleIn` royaume |
| `kingdomVariousFunction` | `Fonction royale (divers)` | T3 | `hasRoleIn` royaume |
| `royalAdministration` | `Administration royale` | T3 | `hasRoleIn` royaume |
| `localAdministrationFunction` | `Administration locale` | T3 | `hasRoleIn` entité locale |
| `representation` | `Mission/représentation` | T3 | `LinkedTo` `mandataire`, `TookPlaceAt` |
| `business` | `Affaires` | `médecin`/`marchand`… | `LinkedTo` `client`/`protecteur` |
| `medicine` | `Médecine` | `médecin` | `LinkedTo` patients |
| `otherJob` | `Autre métier` | rôle libre issu de `value` | T3 si possible, sinon description |

#### I. `politicalCareer`

| Champ | `FactoidType` | Rôle | Remarques |
|---|---|---|---|
| `importantPosition` | `Position importante` | T3 | `hasRoleIn` |
| `jailed` | `Emprisonnement` | — | lieux, dates, `LinkedTo` `initiateur` |
| `exil` | `Exil` | — | idem |
| `justiceFacts` | `Fait de justice` | — | idem |
| `violentDeath` | `Mort violente` | — | partager l'`Instant` avec le fait « Décès » |

#### J. `travels`, `commissions`

| Champ | `FactoidType` | Rôle | Remarques |
|---|---|---|---|
| `travels.travels` | `Séjour/voyage` | — | `Place`/`Zone`, un `OccuredAt` par date |
| `commissions.universityCommission` | `Commission` | `membre` (T3) | `hasRoleIn` ; `ReferTo` ; `meta.titles` → `mandat` |
| `commissions.otherCommission` | `Commission` | `membre` (T3) | idem |

#### K. `assets`

| Champ | `FactoidType` | Remarques |
|---|---|---|
| `parisHousing` | `Logement` | `TookPlaceAt` ; description du bien en `description` |
| `otherHousing` | `Logement` | idem |
| `incomes` | `Revenu/rente` | `quantity_text` (D13) |
| `will` | `Testament` | exécuteurs/légataires → `LinkedTo` ; `quantity_text` |
| `gifts` | `Libéralité/don` | `hasRoleIn` bénéficiaire ; `quantity_text` |

#### L. `distinctiveSign`, `orality`, `otherActivities`

| Champ | `FactoidType` | Remarques |
|---|---|---|
| `distinctiveSign.emblems` | `Emblème` | description héraldique en `description` |
| `distinctiveSign.seals` | `Sceau` | si manuscrit identifié, `LinkedTo` `sceau sur` vers l'`Exemplaire` |
| `orality.orality` | `Oralité` | `original_text` = citation brute ; `description` = glose |
| `otherActivities.otherActivities` | `Autre activité` | `Role` T3 si possible |

#### M. `textualProduction`

Voir §5.7.

#### N. `bibliography`

Voir §5.8.

### 5.7 Extraction du `problem` et des montants

#### `problem`

Objectif : conserver l'extrait textuel qui signale un problème savant (D14), sans inventer.

Algorithme :

1. Concaténer `entry.comment[]` (et, pour les œuvres, `opus.comment`, `opus.context`,
   `section.value` selon le cas).
2. Découper en phrases (`[.!?]` suivis d'un espace ou fin de chaîne).
3. Chercher les marqueurs :
   `attribution douteuse`, `douteu`, `incertain`, `probable`, `discuté`, `discutée`,
   `peut-être`, `sans doute`, `hypothèse`, `?`.
4. Retourner la première phrase contenant un marqueur, nettoyée, sans ponctuation finale.
5. Si aucun marqueur : propriété absente.

Le `problem` ne doit pas être déduit d'un simple `?` présent dans une date ou une valeur
ambigüe sans commentaire : il doit venir d'un **commentaire** ou d'une section
`discussed*`.

#### `quantity_text`

Pour `benefits`, `communityFundations`, `incomes`, `gifts`, `will` :

- chercher un montant et une unité dans la valeur :
  `(\d+|[a-zà-ÿ]+)\s+(florin|florins|livre|livres|sou|sous|denier|deniers|marc|marcs|écu|écus|...)\b` ;
- retourner la sous-chaîne exacte, par exemple `un florin` ;
- ne jamais convertir en nombre ;
- si aucun motif : propriété absente, valeur conservée en `description`.

### 5.8 `textualProduction`

#### Structure source

`textualProduction.<section> = { value, meta, opus[] }` ; chaque `opus` porte :

`mainTitle`, `title[]`, `titleVariant[]`, `dateAndPlace[]`, `language[]`,
`otherLanguage{...}`, `manuscrits[]`, `incipits[]`, `colophon[]`,
`editionBefore1700[]`, `modernEdition[]`, `editorialWork[]`, `dedicaceOrAdress[]`,
`versionWork[]`, `versions[]`, `context[]`, `comment[]`, `reference[]`.

#### Sections et `DocumentType`

- Chaque section (`religion`, `philosophy`, `philosophyExtended`, `science`,
  `medicineOpus`, `litterature`, `justice`, `pratical`, `music`,
  `administrativePractice`, `history`, `political`, `manyFields`) crée un
  `DocumentType` (T6) et un lien `AttachedTo` depuis l'œuvre.
- Les sections `discussed*` partagent le `DocumentType` de leur racine
  (`discussedReligion` → `théologie`, etc.).
- Les libellés exacts T6 doivent être repris dans `taxonomies/document-types.json`.

#### Œuvre

Pour chaque `opus` :

1. Titre = `mainTitle`, sinon premier `title`, sinon `versionWork`, sinon
   `<section> <index+1>`.
2. `Document {name: titre, doc_type: 'WORK', owner_reference: reference}`.
3. `norm_key = document:<reference>:<section>:<index>:<normKey(titre)>`.
4. `language` = première langue de `language[]` (ou `otherLanguage` si présent),
   normalisée T9.
5. `AttachedTo` vers `DocumentType` de la section.
6. Section positive : `(PhysicalPerson)-[:produit {certainty}]->(Document)`.
7. Section `discussed*` :
   - `(PhysicalPerson)-[:produit {certainty: 'probable'}]->(Document)` ;
   - `Factoid` « Attribut » avec `certainty: 'probable'`, `problem` extrait ;
   - `Participate` du fait ;
   - `(Factoid)-[:LinkedTo {link_type: 'porte sur'}]->(Document)`.

#### Champs de l'opus

| Champ | Traitement |
|---|---|
| `titleVariant[]` | si variante substantive : `Document` enfant + `IsPartOf` ; sinon propriété `title_variants` |
| `dateAndPlace[]` | un `Factoid` « Composition/datation » par entrée ; dates → `Time` + `OccuredAt` ; lieux → `Place`/`Zone` + `TookPlaceAt`/`TookPlaceIn` ; `LinkedTo` `porte sur` vers l'œuvre ; valeurs `/` en `notes` |
| `editionBefore1700[]` | `Edition` (`edition_type: 'avant 1700'`) + `Published` |
| `modernEdition[]` | `Edition` (`edition_type: 'moderne'`) + `Published` |
| `editorialWork[]` | `Edition` ou `Document` `travail éditorial` ; `ReferTo` depuis l'édition/le document vers l'œuvre |
| `manuscrits[]` | `Exemplaire` + `witnessed` |
| `incipits[]` | `Incipit {kind: 'incipit'}` + `contains` |
| `colophon[]` | `Incipit {kind: 'colophon'}` + `contains` |
| `explicit`/`explicits` | `Incipit {kind: 'explicit'}` + `contains` |
| `versions[]` | `Document` enfant + `IsPartOf` + `DocumentType` `version` via `BelongsTo` ; traiter récursivement les champs utiles |
| `otherLanguage` / clés de langue de `versions` | `Document` traduction/`Edition` avec `language` ; `IsPartOf` ; `DocumentType` `traduction` via `BelongsTo` |
| `dedicaceOrAdress[]` | `Factoid` « Dédicace » ; `LinkedTo` `dédicace` vers l'œuvre ; `LinkedTo` `dédicataire` vers `Person` |
| `context[]` | `Factoid` « Contexte » ; `notes` ; `LinkedTo` `contexte` vers l'œuvre |
| `reference[]` | `Document` source + `ReferTo` depuis l'œuvre |
| `comment[]` | `notes` de l'œuvre |

#### `Edition`

Propriétés :

- `title` : texte nettoyé de la référence ;
- `publicationdate` : année détectée ;
- `editor` : premier nom de personne (ex. `LIND (L.R.)`) ;
- `pages` : motif `p. 65-103` / `65-103` ;
- `edition_type` : `avant 1700` ou `moderne` (T9).

Si l'entrée d'édition porte un lieu de publication (`meta.places`), créer un `Place` et
une relation technique `PUBLISHED_AT` depuis l'`Edition` (le schéma DAPHNE ne détaille pas
cet arc dans R65, mais il est nécessaire pour conserver l'information de lieu).

Règles D15 : extraction par motifs acceptée ; une propriété non détectée est absente, sans
blocage.

`Edition.edition_type` porte la valeur `avant 1700` ou `moderne`. Les `DocumentType`
`édition avant 1700` et `édition moderne` de T6 sont créés dans le référentiel de
vocabulaire ; la spec ne prévoit pas de relation obligatoire entre une `Edition` et ces
nœuds. Si un lien est souhaité, ajouter une extension explicite
`(:Edition)-[:BelongsTo]->(:DocumentType)` et la documenter (ce n'est pas R65).

#### `Exemplaire`

- `reference` : cote complète (`MS. Paris, BnF lat. 14927, f. 164-175`) ;
- `archivingLocation` : ville + bibliothèque (`Paris, BnF`) ; ne pas se limiter à la
  première virgule : parser `MS. <ville>, <bibliothèque> [cote]` et conserver les deux
  premiers segments quand le second ressemble à un sigle de bibliothèque (`BnF`, `BM`,
  `UB`, `BAV`, …) ;
- `sheet` : folios (`f. 164-175`) ;
- `scribeName` : « copié par $X$ ».

#### `Incipit`

- `kind` ∈ `incipit`, `explicit`, `colophon` (T9) ;
- `contains` : `(Document)-[:contains]->(Incipit)` par défaut ; si le JSON rattache
  explicitement l'incipit à un témoin, `(Exemplaire)-[:contains]->(Incipit)` (D16,
  cardinalité 0,n).

### 5.9 `bibliography` et `Document` « Fiche »

Créer **un seul** `Document` « Fiche » par `reference` :

```
(:Document {
  norm_key: 'fiche:<reference>',
  source_id: 'fiche:<reference>',
  doc_type: 'FICHE',
  name: <title de la fiche>,
  link: <link>,
  mongo_ids: [...]
})
```

- `DocumentType` `fiche` + `AttachedTo` (T6/R79).
- `(Document fiche)-[:LinkedTo {link_type: 'fiche de'}]->(PhysicalPerson)` (direction
  conforme à T2 : `Document fiche → PhysicalPerson`).
- La fiche est le point d'attache des références bibliographiques.

| Champ | Traitement |
|---|---|
| `bibliography.workSources` | `Document` source ; `ReferTo` depuis l'œuvre si `meta.titles` identifie une œuvre, sinon depuis la fiche (D17) |
| `bibliography.workReferences` | `Document` source + `ReferTo` depuis la fiche, avec `volume`/`pages` |
| `bibliography.bookReferences` | idem |
| `bibliography.otherBases` | `Document` source + `ReferTo` depuis la fiche ; `DocumentType` `base de données` via `AttachedTo` ; si `MS.` cité, créer l'`Exemplaire` |

Chaque `Document` source cité en bibliographie reçoit un `DocumentType` :
`source bibliographique` pour `workSources`, `workReferences`, `bookReferences`, et
`base de données` pour `otherBases` (T6, `AttachedTo`).

**Direction de `ReferTo` en bibliographie.** La spec de mapping est ambiguë : R75/R76
décrivent le `Document` source « relié au » `Document` œuvre/fiche, tandis que R77 dit
« `ReferTo` depuis la Fiche ». La direction retenue ici est celle de R77, cohérente avec
R5/R74 (l'entité qui cite renvoie vers sa source) :

```cypher
(:Document {doc_type:'WORK'|'FICHE'})-[:ReferTo]->(:Document {doc_type:'SOURCE'})
```

Ce point doit être confirmé lors de la revue du mapping ; s'il est tranché autrement, seul
le sens des arcs de `bibliography.js` change, pas les nœuds.

La correspondance `workSources` → œuvre se fait par recherche, dans la fiche courante, d'un
`Document` œuvre dont `name`, `mainTitle` ou `title_variants` correspond à un titre de
`meta.titles` (comparaison `normKey`). Si aucun ne correspond, la cible est la fiche.

Les champs `bookOwner` et `library` (présents dans certains documents) ne sont pas couverts
par la spec : ils doivent être journalisés en `unknown_field` et non exportés silencieusement.

### 5.10 Assemblage et dédoublonnage

Avant l'écriture :

1. dédoublonner les nœuds par `norm_key` ;
2. fusionner les propriétés : la valeur la plus informative gagne (nom le plus long pour
   les lieux, forme la plus courte pour les sources) ;
3. dédoublonner les relations par `(type, from, to, propriétés discriminantes)` ;
4. vérifier qu'aucune relation ne pointe vers un nœud absent du payload ou de la base ;
5. vérifier que les `Person` auto-référencées ne sont pas créées ;
6. vérifier que les `Factoid` ont tous un `Participate` ;
7. vérifier que les `Document` œuvre ont tous un `produit` (sauf si section `discussed*`
   → `produit` avec `certainty: probable`).

---

## 6. Taxonomies

### 6.1 Fichiers de référence

Ne pas parser `mapping_rules.md` à l'exécution. Créer des fichiers JSON versionnés dans
`api/src/services/graph/taxonomies/` :

| Fichier | Contenu | Source |
|---|---|---|
| `kinship.json` | T1 | `mapping_rules.md` §Q |
| `link-types.json` | T2 | §Q |
| `roles.json` | T3 (rôles, fonctions et grades ex-T4) + alias/sigles + nœuds de hiérarchie | §Q + `spec/taxonomie_role_extraction.md` |
| `factoid-types.json` | T5 | catalogue §5.6 |
| `document-types.json` | T6 | §Q |
| `genders.json` | T7 | §Q |
| `certainties.json` | T8 | §Q |
| `incipit-kinds.json`, `edition-types.json`, `languages.json` | T9 | §Q |
| `geo-classification.json` | `zones` (pays/régions) et `cities` (villes/diocèses) | `birthplace.json` (`City_Geonames`), `dioceses-studium-points.json` (`Chef_lieu`), liste manuelle |
| `universities.json` | T11 : ville → libellé « Université de <ville> », alias | §Q T11 + liste manuelle |

> Dans l'explorateur `graph-explorer`, les listes T3/T10 sont regroupées dans
> `src/mapper/resources/taxonomies.json` (`roles`, `datingTypes`,
> `precisions`, `granularities`, `aliases`), à côté de
> `geo-classification.json`. Ces fichiers sont éditables depuis la page
> `/taxonomies.html` ; les écritures sont atomiques et le serveur recharge son
> cache immédiatement. Les doublons de clé normalisée, collisions d'alias et
> chevauchements zone/ville sont refusés. La sauvegarde de T10 est refusée si
> `SIMPLE`, `NEAR`, `BEFORE` ou `AFTER` n'est résolu par aucun terme ni alias,
> ou si `year` disparaît des précisions/granularités.
>
> T11 (`universities.json`) est une liste contrôlée versionnée, non éditable
> depuis la page Taxonomies dans cette itération. Elle peut être maintenue par
> édition du fichier puis rechargement du serveur, mais n'est pas utilisée par
> le mapping tant que `curriculum.university` est ignoré (R35, D21).

T3 peut en outre porter une liste `nodes` : chaque nœud est un groupe
(`level: group`) ou un terme (`level: term`), et un terme référence son groupe
par `parent`. `terms` reste le miroir plat des termes et sert au mapping ;
`graph-explorer` expose la hiérarchie sous forme de nœuds `RoleGroup`
reliés aux feuilles par `SUBCLASS_OF`, et permet de l'éditer dans la vue
**Hiérarchie** textuelle de `/taxonomies.html`. Les groupes ne sont pas des valeurs
importables : seules les feuilles sont résolues par le mapping.

Chaque fichier est chargé une fois au démarrage et exposé par `taxonomies.js` :

```js
{
  kinship: new Set([...]),
  linkTypes: new Set([...]),
  roles: new Map([[alias, canonical], ...]),
  datingTypes: new Map([[alias, canonical], ...]),
  precisions: new Map([...]),
  granularities: new Map([...]),
  universities: new Map([[cityOrAlias, { label, city }], ...]),
  factoidTypes: new Map([[fieldKey, label], ...]),
  documentTypes: new Map([...]),
  genders: { male: 'M', female: 'F' },
  certainties: new Set(['certain', 'probable', 'uncertain']),
  languages: new Map([...])
}
```

**Extraction T1 (`kinship`).** Le vocabulaire est fermé, mais le texte est libre. Implémenter
un extracteur déterministe :

1. chercher les motifs `son|sa|ses <terme> est $X$`, `il est le <terme> de $X$`,
   `$X$ est son <terme>` ;
2. normaliser le terme (minuscule, singulier, sans déterminant) et le rapprocher de
   `kinship.json` ;
3. orienter l'arc **de la `PhysicalPerson` vers la `Person` citée** :
   - « Son père est $X$ » → `père` ;
   - « Il est le fils de $X$ » → `fils` ;
   - « $X$ est son père » → inverser en `fils`/`fille` selon `genre` de la fiche ;
   - si le genre n'est pas connu, utiliser `parent` (terme générique T1) plutôt que de
     deviner ;
4. si aucun terme T1 n'est reconnu : `LinkedTo {link_type: 'relation familiale'}`
   (R24) et journalisation.

L'inversion `père`/`mère` ↔ `fils`/`fille` doit être testée explicitement : c'est le
principal risque de direction inversée dans `ConnectedBy`.

### 6.2 Normalisation des rôles (T3)

Le script `spec/extract_roles.py` contient déjà la logique de lemmatisation. La version JS
doit reproduire les étapes suivantes :

1. nettoyage FJPG, espaces, ponctuation ;
2. suppression des sigles d'ordre en tête (`O.P.`, `O.F.M.`, etc.) ;
3. suppression des copules (`il est`, `elle fut`, …) ;
4. découpage en segments (`;`, `,`, `:`) ;
5. prise de la tête de segment (1 à 3 mots) ;
6. arrêt sur les prépositions (`de`, `du`, `à`, `en`, `dans`, …), les villes et les noms
   propres ;
7. application du dictionnaire `MERGE` (latinismes, variantes orthographiques) ;
8. rapprochement exact avec `roles.json` ;
9. si aucune correspondance : pas de `Role`, valeur conservée dans `Factoid.description`
   et journalisée.

Les formes canoniques doivent être en **minuscules, singulier, sans complément de lieu ni
d'institution** (T3). Les grades universitaires (ex-T4) font partie de T3 (D22).

**Point de cohérence (T3 rôles et grades).** `écolier` a été ajouté explicitement à T3
pour satisfaire R34 ; `curriculum.preUniversity` crée donc un `Role: écolier` rattaché
au `Factoid` par `WITH_ROLE`. Les grades (ex-T4), dont `étudiant`, appartiennent
désormais à T3 dans le groupe `universite` renommé « Université, enseignement et
grades » et sont listés dans `roles.grades` ; `curriculum.grades` crée un `Role` (grade
T3) relié directement au `Factoid` par `WITH_RANK`, sans `Role` générique `enseignant` ni
`WITH_ROLE`. Aucun type de nœud distinct « grade » n'est créé.
`curriculum.university` n'est pas mappé (R35, D21).

- `curriculum.preUniversity` : `Role: écolier` (T3) via `WITH_ROLE` depuis le `Factoid` ;
- `curriculum.grades` : `Role` (grade T3) via `WITH_RANK` directement depuis le `Factoid` ;
- `commissions.*` : utiliser `membre` (terme T3), le complément « de commission » restant
  dans la description.

### 6.3 Normalisation des grades (T3, ex-T4)

- Rapprochement exact avec le sous-ensemble `grades` de la taxonomie T3 fusionnée
  (`roles.json`, ex-T4 incluse) après nettoyage ; le résultat est un nœud `Role`
  (terme du sous-ensemble `grades`) ;
- alias de grades conservés dans T3 (`maitre arts`, `baccalaureat es arts`, etc.) ;
- sigles (`B.A`, `M.A`, `L.A`, `B.T`, `L.T`, `MAG`, etc.) → forme canonique ;
- formes `Maître ès arts` / `Maître en arts` / `maîtrise ès arts` → `maître ès arts` ;
- `bachelier=biblique` / `bachelier-formé` → formes corrigées.

### 6.4 Vocabulaire `link_type` (T2)

Utiliser les valeurs exactes de T2, jamais des libellés libres. Si un champ doit produire
un lien non listé, utiliser le fallback `relation` et journaliser.

### 6.5 Valeurs hors taxonomie

Pour chaque valeur refusée, écrire une entrée de rapport :

```json
{
  "type": "taxonomy_reject",
  "taxonomy": "T3",
  "reference": "487",
  "section": "ecclesiasticalCareer",
  "field": "secularPosition",
  "value": "chanoine d'Amiens",
  "reason": "no match"
}
```

Une valeur refusée ne bloque pas l'import de la fiche : le fait reste créé, avec la valeur
en `description`, et le rapport permet une revue manuelle.

---

## 7. Écriture Neo4j et idempotence

### 7.1 Stratégie de nettoyage

Chaque nœud créé pour une fiche (hors entités partagées) porte `owner_reference` :

- `Name`, `Factoid`, `Participate` ;
- `Document` œuvre/version/traduction/fiche ;
- `Edition`, `Exemplaire`, `Incipit` ;
- `GroupP` si le groupe est propre à la fiche (sinon le laisser partagé et ne supprimer
  que les arcs depuis la personne).

La propriété `owner_reference` doit être écrite **sur les enfants** (`Edition`, `Exemplaire`,
`Incipit`) et pas seulement sur le `Document` œuvre, afin que le nettoyage puisse les
retrouver même si la relation au parent a déjà été supprimée.

Avant réécriture d'une fiche :

```cypher
// 1. Supprimer les faits et participations de la fiche
MATCH (f:Factoid {owner_reference: $reference})
DETACH DELETE f;

MATCH (p:Participate {owner_reference: $reference})
DETACH DELETE p;

// 2. Supprimer les noms de la fiche
MATCH (n:Name {owner_reference: $reference})
DETACH DELETE n;

// 3. Supprimer les documents produits par la fiche et leurs enfants
MATCH (d:Document {owner_reference: $reference})
OPTIONAL MATCH (d)-[:Published|witnessed|contains]->(child)
DETACH DELETE child, d;

// 4. Supprimer les éventuels enfants orphelins marqués owner_reference
MATCH (e:Edition {owner_reference: $reference}) DETACH DELETE e;
MATCH (e:Exemplaire {owner_reference: $reference}) DETACH DELETE e;
MATCH (i:Incipit {owner_reference: $reference}) DETACH DELETE i;

// 5. Supprimer les arcs directs de la personne qui seront recréés
MATCH (p:PhysicalPerson {reference: $reference})
OPTIONAL MATCH (p)-[r:Main_name|Named|LinkedTo|PersonGroup|belongedTo|produit|HAS_PARTICIPATION]->()
DELETE r;
```

Ne **jamais** supprimer :

- `PhysicalPerson` (mise à jour par `MERGE`) ;
- `Place`, `Zone`, `MoralEntity`, `Person`, `Role`, `FactoidType`,
  `DocumentType`, `Document` source (partagés) ;
- `Time` (partagé, fusionné par date).

Après suppression, recréer le payload complet de la fiche. Cette stratégie garantit qu'une
information supprimée dans MongoDB disparaît du graphe.

**Migration depuis l'ancien modèle.** Les nœuds produits par l'implémentation actuelle
(`HAS_FACTOID`, `PRODUCED`, `MAIN_NAME`, `AT_PLACE`, `HAS_BIBLIOGRAPHY`, etc.) ne portent
pas `owner_reference` et ne seront pas nettoyés par la requête ci-dessus. Deux options :

- recommandé : importer dans une **base Neo4j vide** (ou une base dédiée `studium_v2`), puis
  basculer l'API après validation ;
- sinon : exécuter une migration one-shot qui supprime les anciens labels/relations de la
  base avant le premier import v2, ou ajouter une option CLI `--reset` explicite.

Ne pas lancer le nouvel import sur un graphe ancien sans nettoyage : les deux modèles
cohabiteraient et fausseraient les contrôles.

### 7.2 Payload et requêtes

`payload.js` produit des tableaux :

```js
{
  person: {...},
  names: [...],
  factoids: [...],
  participates: [...],
  places: [...],
  zones: [...],
  moralEntities: [...],
  persons: [...],
  roles: [...],
  factoidTypes: [...],
  documentTypes: [...],
  documents: [...],
  editions: [...],
  exemplaires: [...],
  incipits: [...],
  groups: [...],
  relations: [...]
}
```

Le writer utilise `UNWIND $rows AS row` et `MERGE` sur `norm_key` :

```cypher
UNWIND $factoids AS f
MERGE (n:Factoid {norm_key: f.norm_key})
ON CREATE SET n.created_at = datetime()
SET n += f.props
SET n.updated_at = datetime();
```

Cas particulier de `PhysicalPerson` : `mongo_ids` est un tableau **cumulatif**, il ne doit
pas être écrasé par `SET p += $props`. Utiliser une requête dédiée :

```cypher
MERGE (p:PhysicalPerson {reference: $person.reference})
ON CREATE SET p.created_at = datetime(), p.mongo_ids = []
SET p += $person.props_sans_mongo_ids
SET p.mongo_ids = CASE
  WHEN $person.mongo_id IN coalesce(p.mongo_ids, [])
  THEN p.mongo_ids
  ELSE coalesce(p.mongo_ids, []) + $person.mongo_id
END
SET p.updated_at = datetime();
```

Si un `_id` disparaît de MongoDB, il reste dans `mongo_ids` ; c'est acceptable pour la
traçabilité, mais un rapport `duplicate_reference` doit permettre de repérer les cas.

Ordre d'écriture à respecter :

1. contraintes (hors transaction) ;
2. nettoyage de la fiche ;
3. entités partagées : `Time`, `Place`, `Zone`, `MoralEntity`, `Person`, `Role`,
   `FactoidType`, `DocumentType`, `Document` source ;
4. `PhysicalPerson` et `Name` ;
5. `Factoid` + `Participate` + liens ;
6. `Document` œuvres + `Edition`/`Exemplaire`/`Incipit` + liens ;
7. `Document` fiche + `ReferTo` bibliographiques.

Les relations doivent être créées après les nœuds, dans la même transaction si possible.
Pour les gros volumes (ex. 1 815 témoins pour la fiche 50875), découper les `UNWIND` en
lots de 500 à 1 000 éléments pour éviter les transactions trop grosses.

### 7.3 Transactions et reprise

- Une transaction par fiche est acceptable pour les fiches courantes.
- Pour les fiches volumineuses, utiliser plusieurs transactions :
  nettoyage, nœuds, relations, enfants.
- Le CLI doit pouvoir reprendre avec `--skip`/`--limit` et `--references`.
- En cas d'échec d'une fiche : consigner l'erreur, continuer, code de sortie `1`.
- Ne pas paralléliser les écritures de plusieurs fiches au début : les entités partagées
  provoquent des conflits d'écriture. Optimiser seulement après mesure.

### 7.4 Performance

- Créer les contraintes/index avant l'import complet.
- Utiliser `UNWIND` et des lots.
- Éviter les requêtes Cypher par élément.
- Mesurer sur 100, 1 000 puis 29 000 fiches.
- Objectif indicatif : import complet en moins de quelques heures sur l'environnement cible ;
  la valeur exacte doit être mesurée, pas supposée.

---

## 8. Vérification et rapports

### 8.1 Contrôles par fiche

`verify.js` doit vérifier, pour une `reference` :

| Contrôle | Attendu |
|---|---|
| `PhysicalPerson` | exactement 1 nœud pour la référence |
| `mongo_ids` | contient tous les `_id` importés |
| `Name` | 1 `Main_name`, N `Named` |
| `Factoid` | nombre attendu = somme des EI non-placeholders |
| `Participate` | 1 par `Factoid` |
| `HasType` | 1 par `Factoid`, sauf les `Factoid` de `curriculum.grades` |
| `Time` | nombre attendu = nombre de dates |
| `Place`/`Zone` | pas de doublon de `norm_key` pour la fiche |
| `Document` source | pas de doublon de `source_id` |
| `Document` œuvre | 1 `produit` par œuvre |
| `Edition`/`Exemplaire`/`Incipit` | comptes attendus |
| `Document` fiche | 1 par référence |
| `ReferTo` bibliographique | comptes attendus |
| taxonomies | aucune valeur hors T1–T11 créée comme nœud |

Les contrôles de type « aucun nœud `TimeInterval`/`Participate`/`Named` » de
`verify.js` actuel doivent être **supprimés** : ces nœuds sont désormais attendus.
Ajouter à la place :

```cypher
MATCH (n)
WHERE n:Object OR n:PropertyName
RETURN count(n) AS forbidden;
```

et vérifier l'absence de relations `Impact`, `HasProperty`, `Correspond` (D10).

### 8.2 Rapport de migration

Produire deux sorties :

1. **`report.jsonl`** : une ligne par anomalie ou décision de mapping ;
2. **`summary.json`** : compteurs agrégés.

Types d'entrées `report.jsonl` :

| `type` | Contenu |
|---|---|
| `unknown_field` | section/champ inconnu (R80) |
| `unknown_section` | section inconnue |
| `taxonomy_reject` | valeur hors T1–T11 |
| `placeholder` | valeur vide/`?` ignorée |
| `parse_error` | erreur de parsing d'une EI |
| `duplicate_reference` | plusieurs `_id` pour une `reference` |
| `ambiguous_date` | date non interprétable |
| `ambiguous_geo` | lieu non classé Place/Zone |
| `missing_diocese` | diocèse absent de la ressource |
| `missing_work_title` | œuvre sans titre exploitable |
| `empty_factoid` | EI sans valeur exploitable |
| `unmapped_key` | clé JSON non reconnue |

`summary.json` :

```json
{
  "started_at": "...",
  "finished_at": "...",
  "fiches_total": 28990,
  "fiches_ok": 0,
  "fiches_failed": 0,
  "nodes": { "PhysicalPerson": 0, "Name": 0, "Factoid": 0, "Time": 0, "Place": 0 },
  "edges": { "Main_name": 0, "HasType": 0, "OccuredAt": 0 },
  "by_section": { "origin": 0, "curriculum": 0, "textualProduction": 0 },
  "warnings": 0,
  "errors": 0
}
```

### 8.3 Audit du corpus

Utiliser `dataquality/data/fields.duckdb` pour :

- vérifier la couverture des champs (nombre de fiches avec chaque section) ;
- identifier les clés inconnues ;
- mesurer les valeurs hors taxonomie avant l'import complet ;
- produire un échantillon stratifié de 50 fiches pour revue manuelle.

Le script `spec/extract_roles.py` reste la référence pour T3 (rôles et grades, ex-T4) ; il ne fait pas partie du
runtime.

---

## 9. Impact sur l'API et l'interface

- `reader.js` doit accepter les nouveaux labels/relations. La traversée générique
  `(p)-[*1..depth]-(n)` continue de fonctionner, mais les libellés de relations affichés
  dans `admin/resources/js/view.js` doivent être complétés :
  `Main_name`, `Named`, `HasType`, `OccuredAt`, `TookPlaceAt`, `TookPlaceIn`,
  `isLocated`, `hasRoleIn`, `hasFunctionIn`, `ConnectedBy`, `LinkedTo`, `ReferTo`,
  `produit`, `Published`, `witnessed`, `contains`, `IsPartOf`, `BelongsTo`, `AttachedTo`,
  `HAS_PARTICIPATION`, `PARTICIPATES_IN`, `WITH_ROLE`, `WITH_RANK`.
- Le filtre de l'interface qui s'appuie sur `HAS_FACTOID`/`PRODUCED` doit être adapté :
  soit utiliser les nouveaux types, soit conserver des relations techniques de
  compatibilité. La spec recommande d'adapter l'interface, pas de dupliquer les arcs.
- `GET /:reference/graph` reste inchangé côté contrat ; seuls les types de relations
  changent.
- `FEAT_GRAPH` reste le feature flag.

---

## 10. Tests

### 10.1 Tests unitaires

| Module | Cas à couvrir |
|---|---|
| `normalize` | balises FJPG, commentaires `/`, placeholders, accents, ponctuation, `sourceNormKey` |
| `dates` | SIMPLE, NEAR, BEFORE, AFTER, INTERVAL, dates multiples, intervalle ouvert, date vide, année seule |
| `certainty` | `?`, `douteux`, `probable`, `certain` |
| `problem` | commentaire avec/sans marqueur, plusieurs phrases |
| `quantity` | « un florin », « 20 livres parisis », absence de montant |
| `references` | volume/pages, sigle, URL, année entre parenthèses |
| `persons` | `$Nom, qualité$`, `meta.names`, auto-référence, doublons |
| `places` | `meta.places`, `meta.zones`, diocèse, titre dans `places` |
| `roles et grades` | T3 (ex-T4 incluse), sous-ensemble `grades`, relation directe `Factoid → Role(grade)` par `WITH_RANK`, lieux en suffixe, valeur inconnue |
| `factoid` | un fait par EI, `Participate`, `HasType` (sauf grades), `certainty` ; un seul fait canonique « Naissance » par fiche (fusion `datesOfLife` + `birthPlace`, D23) |
| `sections` | chaque champ du catalogue produit le bon type et les bons liens |
| `production` | œuvre, version, édition, témoin, incipit, dédicace, contexte |
| `bibliography` | fiche, `ReferTo`, `workSources` |

### 10.2 Tests de non-régression sur fixtures

Fixtures existantes : `graph-explorer/fixtures/487.json`,
`graph-explorer/fixtures/50875.json`, `graph-explorer/fixtures/385.json`,
`graph-explorer/fixtures/1533.json`.

Créer des **golden files** JSON du payload (trié de façon stable) pour 487 et 50875, et
comparer après chaque évolution. Les tests doivent vérifier :

- le nombre de `Factoid` par section ;
- le nombre de `Name`, `Time`, `Place`, `Zone`, `MoralEntity`, `Person` ;
- les relations clés (`Main_name`, `Named`, `HasType`, `OccuredAt`, `TookPlaceAt`,
  `TookPlaceIn`, `isLocated`, `ReferTo`, `produit`, `Attribut`) ;
- l'absence de doublons de lieux/sources ;
- un seul `Factoid` « Naissance » par fiche lorsqu'elle contient à la fois
  `identity.datesOfLife` et `origin.birthPlace` (D23, fixture 1533) ;
- l'absence de `Object`/`PropertyName`/`Impact`/`HasProperty`.

Les anciens tests qui attendent `HAS_FACTOID`, `MAIN_NAME`, `PRODUCED` et l'absence de
`TimeInterval`/`Participate` doivent être réécrits.

### 10.3 Tests d'intégration Neo4j

- Utiliser une base Neo4j de test (conteneur ou base dédiée).
- Importer 487 deux fois de suite : les comptes doivent être identiques.
- Importer 50875 et vérifier les volumes (37 `Factoid`, 178 œuvres, 1 815 témoins,
  260 éditions, 135 incipits, 1 209 sources) **après adaptation au nouveau modèle**.
- Vérifier les chemins Cypher :

```cypher
MATCH (p:PhysicalPerson {reference: '487'})-[:HAS_PARTICIPATION]->(part:Participate)
      -[:PARTICIPATES_IN]->(f:Factoid)
OPTIONAL MATCH (f)-[:WITH_ROLE]->(r:Role)
OPTIONAL MATCH (f)-[:WITH_RANK]->(rg:Role)
RETURN f.description, r.role_description, rg.role_description;
```

- Vérifier les liens de personnes :

```cypher
MATCH (p:PhysicalPerson {reference: '50875'})-[:HAS_PARTICIPATION]->(:Participate)
      -[:PARTICIPATES_IN]->(f:Factoid)-[l:LinkedTo]->(other:Person)
RETURN f.description, l.link_type, other.shortdesc;
```

### 10.4 Test de corpus

- `--dry-run` sur les 28 990 fiches : aucune exception non gérée.
- Rapport : lister les fiches en échec et les valeurs hors taxonomie.
- Comparer les compteurs avec `dataquality` (nombre de fiches, sections).
- Échantillon manuel de 50 fiches relu par un historien.

---

## 11. Plan d'implémentation

| Étape | Contenu | Dépendances |
|---|---|---|
| 0 | Geler les taxonomies JSON (T1–T11) et le catalogue `sections.js` | validation de `mapping_rules.md` |
| 1 | IR + `payload.js` + normalisation étendue | — |
| 2 | Identité, `PhysicalPerson`, `Name`, dates de vie | étape 1 |
| 3 | Fabrique `Factoid` + `Participate` + entités périphériques | étapes 1–2 |
| 4 | Catalogue C–L (origin, relational, curriculum, carrières, politique, voyages, assets, etc.) | étape 3 |
| 5 | `textualProduction` complet | étapes 3–4 |
| 6 | `bibliography` + `Document` fiche | étape 5 |
| 7 | Writer, nettoyage idempotent, contraintes | étapes 2–6 |
| 8 | Vérification, rapport, CLI | étape 7 |
| 9 | Tests fixtures + tests d'intégration | étapes 2–8 |
| 10 | Import corpus complet, audit, documentation | étape 9 |

Chaque étape doit être livrée avec ses tests et une mise à jour de `spec/graph_model.md`.
La documentation de `graph_model.md` doit être réécrite à la fin pour décrire le modèle
réel, et non le modèle aplati actuel.

---

## 12. Critères d'acceptation

1. **Conformité** : toutes les règles R1–R81 et décisions D1–D22 sont couvertes par le
   catalogue et les tests.
2. **Taxonomies** : aucune valeur hors T1–T11 n'est créée comme nœud ; les rejets sont
   rapportés.
3. **Pas de modèle interdit** : aucun `Object`, `PropertyName`, `Impact`, `HasProperty`,
   `Correspond`.
4. **Idempotence** : deux imports consécutifs d'une même fiche donnent les mêmes comptes
   et les mêmes propriétés.
5. **Reproductibilité** : le graphe d'une fiche est entièrement reconstruit à partir de
   MongoDB ; aucune donnée propre au graphe n'est nécessaire.
6. **Traçabilité** : chaque `Factoid` porte `original_text`, `notes`, `certainty` et, si
   applicable, `problem`.
7. **Doublons** : une même `reference` avec plusieurs `_id` produit une `PhysicalPerson`
   unique et `mongo_ids[]`.
8. **Rapport** : toute fiche en échec ou toute clé inconnue est journalisée ; aucune
   perte silencieuse.
9. **Performance** : l'import complet est mesuré et documenté ; pas de requête Cypher
   par élément.
10. **Documentation** : `spec/graph_model.md` décrit le modèle réel et `spec/tech_spec.md`
    reste la référence d'implémentation.
11. **D21** : `curriculum.university` n'est pas mappé (aucun `Factoid`, `Role`,
    `Participate`, `MoralEntity`, `Place`, `Time` ni avertissement).
12. **Localisation** : dans `curriculum`, toute `MoralEntity` localisée par une ville de
    la même EI porte un `locatedIn` vers le `Place`, sans remplacer les `TookPlaceAt`
    propres aux autres sections. Les autres sections pourront étendre `locatedIn` dans
    une itération ultérieure.
13. **Rôles et grades** : `WITH_ROLE` part toujours du `Factoid` vers le `Role` (rôle
    T3) et n'est jamais créé pour `curriculum.grades` ; pour `curriculum.grades`, le
    grade (`Role` T3 du sous-ensemble `grades`) est relié directement au `Factoid` par
    `WITH_RANK`, sans `Role` générique `enseignant` ; aucun type de nœud distinct
    « grade » n'est créé ; aucun `FactoidType` « Grade » ni relation `HasType` n'est
    créé pour `curriculum.grades` ; aucune relation de rôle ou de grade n'a pour source
    un nœud `Participate`.
14. **D23** : un seul `Factoid` « Naissance » par fiche, d'identifiant
    `factoid:<reference>:naissance`, fusionnant `identity.datesOfLife` (date) et
    `origin.birthPlace` (lieu), avec un seul `Participate` et un seul `HasType` vers
    `factoid_type:naissance`.

---

## 13. Risques et points à trancher

| Risque / question | Impact | Proposition |
|---|---|---|
| Label `Moral entity` avec espace | outillage, requêtes | utiliser `MoralEntity` et documenter l'équivalence |
| Doublon de `Factoid` « Naissance » (datesOfLife + origin.birthPlace) | doublon conceptuel | interdit par D23 : fusion en un seul fait canonique `factoid:<reference>:naissance` (R18, R20) |
| Sens de `personalServicesRelationship` | rôle du serviteur vs de la personne servie | implémenter le texte littéral, signaler les cas ambigus |
| Orientation `studentProfessorRelationships` | arc dans le mauvais sens | parser les tournures « son maître est X » / « X est son élève » ; tests dédiés |
| Classification Place/Zone | nombreux faux positifs | listes `geo-classification.json` + revue du rapport |
| `Talmud` dans `meta.places` | `Place` au lieu de `Document` | utiliser `meta.titles` quand présent ; sinon rapport `ambiguous_geo` |
| Rôles hors T3 | perte de rôle | garder la valeur en description + rapport ; T3 verrouillée |
| Dates non numériques | `Time` impossible | `ambiguous_date` + absence de nœud |
| Volumétrie des œuvres (1 815 témoins) | transactions lourdes | lots de 500–1 000, transactions multiples |
| `rejected` encore présent dans d'anciens graphes | incohérence | migration : supprimer/réécrire ; ne plus produire `rejected` |
| Interface admin | relations inconnues | mettre à jour `view.js` et les filtres |
| `mongo_ids` et doublons de référence | conflits de propriétés | last-write-wins documenté + rapport `duplicate_reference` |

---

## Annexe A — Exemple de déclaration de champ

```js
// sections.js
{
  section: 'curriculum',
  field: 'grades',
  factoidType: null,              // pas de FactoidType « Grade » (D22)
  role: null,                     // pas de Role générique : grade relié directement par WITH_RANK
  grade: 'fromValue',             // Role T3 extrait du sous-ensemble grades
  relations: {
    person: null,
    institution: null,
    place: 'TookPlaceAt',
    time: 'OccuredAt'
  },
  special: 'gradePlaceFromParentheses'
}
```

## Annexe B — Exemple de payload

```json
{
  "person": {
    "norm_key": "physical_person:487",
    "reference": "487",
    "mongo_ids": ["5de691957b945ca77ef11d64"],
    "name": "ALEXANDER de Villa Dei",
    "genre": "M",
    "activityPeriod": "1190-1240",
    "activityMediane": 1215
  },
  "names": [
    {
      "norm_key": "name:487:identity:name:...",
      "completeName": "ALEXANDER de Villa Dei",
      "relation": "Main_name",
      "certainty": "certain"
    }
  ],
  "factoids": [
    {
      "norm_key": "factoid:487:curriculum:grades:...",
      "description": "Bachelier en théologie (Paris) 1242",
      "original_text": "Bachelier en théologie (Paris) %1242% ;",
      "certainty": "certain",
      "factoid_type": null,
      "participate": {
        "norm_key": "participate:factoid:487:curriculum:grades:...",
        "role": "grades"
      }
    }
  ]
}
```

## Annexe C — Commandes cibles

```bash
# Une fiche, sans écriture, avec rapport
node scripts/import-neo4j.js --file ../graph-explorer/fixtures/487.json --dry-run --report /tmp/487.jsonl

# Une fiche, écriture + vérification
node scripts/import-neo4j.js --file ../graph-explorer/fixtures/487.json --verify

# Corpus complet, reprise et rapport
node scripts/import-neo4j.js --mongo --batch-size 100 --report /tmp/import.jsonl

# Rejouer les références en échec
node scripts/import-neo4j.js --mongo --references 487,50875
```

## Annexe D — Définition de « terminé »

- [ ] Le catalogue C–N est complet et testé.
- [ ] Les taxonomies T1–T11 sont chargées et validées.
- [ ] `Factoid` + `Participate` + `Role` (grade) sont écrits conformément à D20/D22 (`WITH_RANK` directement depuis le `Factoid` vers le `Role` grade, sans `WITH_ROLE` ni `Role` générique pour `curriculum.grades`).
- [ ] Les `Time`, `Place`, `Zone`, `MoralEntity`, `Person`, `Document` sont fusionnés
      correctement et sans doublon.
- [ ] `textualProduction` et `bibliography` sont conformes à R60–R79.
- [ ] L'import est idempotent et le nettoyage par `owner_reference` fonctionne.
- [ ] Les fixtures 487 et 50875 passent avec des golden files à jour.
- [ ] Le rapport de migration est produit et exploitable.
- [ ] `spec/graph_model.md` et `spec/tech_spec.md` sont à jour.
