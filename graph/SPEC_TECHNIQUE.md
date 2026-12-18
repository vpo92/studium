# Spécification technique — Éditeur de méta-modèles DAPHNE

| Élément | Valeur |
|---|---|
| Statut | **Implémenté — MVP + référentiels (`schemaVersion: 2`)** |
| Date | 2026-12-18 |
| Périmètre | `graph/metamodel-editor/` |
| Sources étudiées | `graph/schemaDAPHNE_v2 (2).jpg`, `graph/graphe_fusionAegidiusRomanus (1).png` |
| Runtime cible | **Node.js 26.x LTS** (version Active LTS au 2026-12-18 : 26.15.1) |

> Cette spécification décrit le méta-modèle (types de nœuds et de relations) et les référentiels de valeurs. Les instances du graphe prosopographique restent hors périmètre.

---

## 1. Contexte

Le dossier `graph/` contient deux documents visuels :

1. **`schemaDAPHNE_v2 (2).jpg`** — le méta-modèle objet DAPHNE : types d'entités (jaune), types de relations (cyan), héritages (`XT`, ex. `Translation isA Edition`, `Instant`/`TimeInterval`/`CompositeTime` spécialisent `Time`). Les cardinalités présentes sur l'image ne sont pas modélisées dans l'outil (choix validé).
2. **`graphe_fusionAegidiusRomanus (1).png`** — un exemple de graphe de prosopographie issu de ce modèle (personnes physiques, factoids, documents, lieux, temporalités, relations `Participate`, `Named`, `LinkedTo`, etc.).

L'objectif est de fournir un outil léger permettant de **définir et maintenir plusieurs méta-modèles** (et non les instances du graphe) :

- les **types de nœuds** ;
- les **types de relations** entre ces nœuds, avec contraintes de types source/cible ;
- la gestion de **plusieurs méta-modèles indépendants**, chacun stocké dans **son propre fichier JSON écrit sur le disque** (`1 méta-modèle = 1 fichier`) ;
- la gestion de **valeurs de référence** déclarées par type de nœud (`Place`, `Rank`, `Moral_entity`, `Role`, `Domain`, `FactoidType`…), stockées dans **un fichier JSON par référentiel** (`data/references/<metamodelId>/<listId>.json`) ;
- une architecture séparée **IHM / API / stockage JSON**.

---

## 2. Objectifs et périmètre

### 2.1 Objectifs (MVP)

- Gestion de plusieurs méta-modèles : lister, créer, renommer, supprimer, sélectionner et importer/exporter.
- **1 méta-modèle = 1 fichier JSON sur disque** : `data/metamodels/<metamodelId>.json` ; toute création ou modification est immédiatement persistée.
- CRUD des types de nœuds : identifiant stable, libellé, description, groupe/catégorie, couleur, type parent (héritage simple).
- CRUD des types de relations : identifiant stable, libellé, description, orientation, types de nœuds source et cible autorisés (multi-types).
- Gestion des **référentiels** : déclarations `referenceLists` dans le méta-modèle (`id`, `label`, `nodeTypeId`, `hierarchical`), CRUD des valeurs (identifiant stable, libellé, alias, parent, statut actif, identifiants externes, période, métadonnées JSON libres), validation des parents/cycles et import/export JSON du document de référentiel. Import/export CSV différé.
- Validation complète de chaque méta-modèle côté API (références, doublons, cycles d'héritage, cohérence identifiant/fichier) et de chaque référentiel (ids uniques, parents connus, absence de cycle, cohérence type/fichier).
- Migration des méta-modèles `schemaVersion: 1` vers `schemaVersion: 2` (`referenceLists: []` par défaut).
- Persistance fichier par fichier, avec écriture atomique et contrôle de concurrence optimiste indépendant par méta-modèle.
- Import / export du fichier JSON d'un méta-modèle (sauvegarde, partage).
- IHM simple permettant de choisir un méta-modèle, d'éditer ses deux collections et de visualiser les relations sous forme de tableau et de schéma.
- Démarrage en une commande, image Docker optionnelle avec volume persistant pour les fichiers JSON.

### 2.2 Hors périmètre (V1)

- Édition des instances du graphe (personnes, factoids, documents réels).
- Multi-utilisateurs, authentification, gestion fine des rôles (l'outil est prévu pour un usage local ou derrière un reverse proxy protégé).
- Base de données (MongoDB, PostgreSQL…) : volontairement remplacée par des fichiers JSON sur disque.
- Partage collaboratif d'un même méta-modèle entre plusieurs utilisateurs simultanés, droits d'accès par méta-modèle.
- Propriétés/attributs détaillés des types et méta-propriétés DAPHNE (`certainty`, `precision`, `volume`, `pages`, etc.).
- Héritage multiple et contraintes OCL avancées.
- Édition collaborative temps réel.

### 2.3 Évolutions envisageables (hors MVP)

- Champs `attributes[]` paramétrables sur les types de nœuds et de relations.
- Coloration / filtrage avancés du schéma, export Mermaid ou SVG.
- Historique des révisions et restauration depuis l'IHM.
- Génération d'un schéma JSON-LD / OpenAPI dérivé du méta-modèle.

---

## 3. Choix techniques

| Domaine | Choix | Justification |
|---|---|---|
| Runtime | **Node.js 26 LTS** (26.15.1) | Dernière ligne Active LTS ; support TypeScript natif (type stripping) sans étape de build côté API. |
| Langage | **TypeScript** strict | Contrat de données explicite, partagé entre API, domaine et IHM. |
| API | **Fastify 5** | Léger, validation JSON Schema native (Ajv), performances, écosystème mature. |
| Validation | **JSON Schema** dans `shared/` | Une seule source de vérité, réutilisée par l'API et l'IHM. |
| IHM | **TypeScript + Vite**, DOM natif, aucune dépendance UI | Outil simple, pas de surcoût framework ; build statique servi par l'API en production. |
| Stockage | **1 méta-modèle = 1 fichier JSON** dans `data/metamodels/<id>.json` | Demandé ; lisible, versionnable, facile à sauvegarder, isolation naturelle entre méta-modèles. |
| Écriture | Écriture atomique (fichier temporaire + `rename`) + file d'attente en mémoire **par fichier** | Évite les fichiers tronqués et les écritures concurrentes sur un même méta-modèle. |
| Concurrence | En-tête `ETag` = numéro de `revision` du méta-modèle, écritures conditionnelles `If-Match` | Empêche l'écrasement d'une modification concurrente sur un même méta-modèle. |
| Tests | **Vitest** (unitaire + intégration API via `fastify.inject`) | Même outillage pour le backend et le frontend. |
| Déploiement | `node` direct + `Dockerfile` multi-stage (Node 26 Alpine) | Simple, reproductible. |

---

## 4. Architecture

### 4.1 Vue d'ensemble

```mermaid
flowchart LR
  subgraph Client["IHM — navigateur"]
    UI["Vues TypeScript<br/>(liste, formulaires, aperçu)"]
    Store["État applicatif<br/>(store + client API)"]
    UI --> Store
  end

  subgraph Serveur["API — Node.js 26 LTS / Fastify"]
    Static["Service des fichiers statiques<br/>(web/dist)"]
    Routes["Routes REST /api/v1"]
    Domain["Service domaine<br/>(règles métier + validation)"]
    RepoPort["Port MetamodelRepository"]
    Routes --> Domain
    Domain --> RepoPort
  end

  subgraph Persistance["Stockage — fichiers JSON sur disque"]
    Dir[("data/metamodels/")]
    JSON1[("daphne.json")]
    JSON2[("mon-autre-modele.json")]
    Backup[("data/backups/<metamodelId>/<br/>AAAA-MM-JJTHH-mm-ss.json")]
    Dir --- JSON1
    Dir --- JSON2
  end

  Schema["shared/metamodel.schema.json<br/>(JSON Schema)"]
  Store -->|"HTTP JSON /api/v1"| Routes
  UI -->|"GET /"| Static
  RepoPort -->|"1 méta-modèle = 1 fichier<br/>lecture / écriture atomique"| Dir
  RepoPort -.->|"sauvegarde avant import / suppression"| Backup
  Schema -.->|"validation"| Routes
  Schema -.->|"validation formulaire"| Store
```

### 4.2 Séparation des couches

- **IHM (`web/`)** : ne connaît que l'API HTTP et le JSON Schema. Aucun accès direct aux fichiers ; elle gère la sélection du méta-modèle courant.
- **API (`api/`)** :
  - `api/routes/` : adaptation HTTP (parsing, statuts, en-têtes, mapping des erreurs), routes scopées par `:metamodelId`.
  - `api/domain/` : règles métier pures, sans dépendance HTTP ni fichiers (`validateMetamodel`, `addNodeType`, `updateRelationType`, etc.).
  - `api/storage/` : implémentation du port `MetamodelRepository` sur les fichiers JSON d'un répertoire (liste, lecture, création, écriture atomique, verrou par fichier, sauvegardes, suppression).
- **Contrat partagé (`shared/`)** : `metamodel.schema.json`, types TypeScript dérivés, énumérations de codes d'erreur.
- **Données (`data/`)** : `data/metamodels/` (un fichier par méta-modèle, source de vérité), `data/seed/` (jeu initial copié sur disque au premier démarrage) et `data/backups/`.

### 4.3 Arborescence cible

```text
graph/
├── SPEC_TECHNIQUE.md
└── metamodel-editor/
    ├── package.json                 # scripts dev/build/start/test
    ├── tsconfig.json
    ├── Dockerfile
    ├── README.md
    ├── shared/
    │   ├── metamodel.schema.json    # JSON Schema du document
    │   └── types.ts                 # types partagés (optionnel)
    ├── data/
    │   ├── metamodels/              # 1 méta-modèle = 1 fichier JSON
    │   │   └── daphne.json          # écrit sur disque au premier démarrage
    │   ├── seed/
    │   │   └── daphne.json          # source initiale versionnée
    │   └── backups/                 # sauvegardes horodatées par méta-modèle (gitignorées)
    ├── api/
    │   ├── server.ts                # point d'entrée HTTP
    │   ├── app.ts                   # construction Fastify (testable)
    │   ├── config.ts
    │   ├── routes/
    │   │   ├── health.ts
    │   │   ├── metamodels.ts
    │   │   ├── node-types.ts
    │   │   └── relation-types.ts
    │   ├── domain/
    │   │   ├── model.ts
    │   │   ├── validation.ts
    │   │   ├── metamodel-service.ts
    │   │   └── errors.ts
    │   └── storage/
    │       └── json-directory-repository.ts
    ├── web/
    │   ├── index.html
    │   ├── vite.config.ts
    │   └── src/
    │       ├── main.ts
    │       ├── api-client.ts
    │       ├── store.ts
    │       ├── views/
    │       │   ├── metamodels-view.ts
    │       │   ├── node-types-view.ts
    │       │   ├── relation-types-view.ts
    │       │   └── preview-view.ts
    │       └── styles.css
    └── tests/
        ├── domain/
        ├── storage/
        └── api/
```

En développement : Vite sert l'IHM (`http://localhost:5173`) et proxy les requêtes `/api` vers Fastify (`http://localhost:3000`). En production : Fastify sert `web/dist` et l'API sur le même origin (pas de CORS nécessaire).

---

## 5. Modèle de données

### 5.1 Diagramme de classes

```mermaid
classDiagram
  class MetamodelDocument {
    +int schemaVersion
    +string id
    +string name
    +string description
    +int revision
    +string updatedAt
    +ReferenceListDefinition[] referenceLists
    +NodeType[] nodeTypes
    +RelationType[] relationTypes
  }

  class ReferenceListDefinition {
    +string id
    +string label
    +string nodeTypeId
    +bool hierarchical
  }

  class ReferenceListDocument {
    +int schemaVersion
    +string id
    +string metamodelId
    +string nodeTypeId
    +int revision
    +string updatedAt
    +ReferenceItem[] items
  }

  class ReferenceItem {
    +string id
    +string label
    +string description
    +string[] aliases
    +string parentId
    +bool active
    +map externalIds
    +string validFrom
    +string validTo
    +map metadata
  }

  class NodeType {
    +string id
    +string label
    +string description
    +string group
    +string color
    +string parentId
  }

  class RelationType {
    +string id
    +string label
    +string description
    +bool directed
  }

  class RelationEndpoint {
    +string[] nodeTypeIds
  }

  MetamodelDocument "1" *-- "0..*" NodeType : nodeTypes
  MetamodelDocument "1" *-- "0..*" RelationType : relationTypes
  MetamodelDocument "1" *-- "0..*" ReferenceListDefinition : referenceLists
  ReferenceListDefinition "1" --> "1" NodeType : nodeTypeId
  ReferenceListDocument "1" *-- "0..*" ReferenceItem : items
  ReferenceListDocument "1" --> "1" MetamodelDocument : metamodelId
  ReferenceItem "0..1" --> "0..1" ReferenceItem : parentId
  RelationType "1" *-- "1" RelationEndpoint : source
  RelationType "1" *-- "1" RelationEndpoint : target
  RelationEndpoint "0..*" --> "0..*" NodeType : nodeTypeIds
  NodeType "0..1" --> "0..1" NodeType : parentId
```

### 5.2 Détail des champs

#### Document racine `MetamodelDocument`

| Champ | Type | Obligatoire | Description |
|---|---|---|---|
| `schemaVersion` | entier = `2` (v1 migré automatiquement) | oui | Version du format de fichier. Un document v1 est migré en v2 avec `referenceLists: []`. |
| `id` | string | oui | Identifiant stable du méta-modèle, `^[a-z][a-z0-9_-]{0,63}$`, unique, **immuable**. Détermine le nom du fichier : `<id>.json`. |
| `name` | string | oui | Nom lisible (1 à 80 caractères), modifiable. |
| `description` | string | non (défaut `""`) | Description (≤ 500 caractères), modifiable. |
| `revision` | entier ≥ 1 | oui | Incrémenté à chaque écriture ; sert d'`ETag` pour ce méta-modèle. |
| `updatedAt` | date ISO 8601 UTC | oui | Date de dernière écriture. |
| `referenceLists` | `ReferenceListDefinition[]` | oui | Référentiels déclarés (ids uniques, un seul référentiel par `nodeTypeId`). |
| `nodeTypes` | `NodeType[]` | oui | Types de nœuds, IDs uniques. |
| `relationTypes` | `RelationType[]` | oui | Types de relations, IDs uniques. |

#### `ReferenceListDefinition` et `ReferenceListDocument`

| Champ (déclaration) | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `id` | string | oui | `^[a-z][a-z0-9_-]{0,63}$`, unique ; nom du fichier `data/references/<metamodelId>/<id>.json`. |
| `label` | string | oui | 1 à 80 caractères. |
| `nodeTypeId` | string | oui | Doit exister dans `nodeTypes` ; un seul référentiel par type de nœud. |
| `hierarchical` | booléen | oui | Indique si la hiérarchie (`parentId`) est pertinente pour ce référentiel. |

Un fichier de référentiel contient `schemaVersion` (= 1), `id`, `metamodelId`, `nodeTypeId`, `revision` (propre au référentiel, sert d'`ETag`), `updatedAt`, `items`. Chaque `ReferenceItem` possède `id` (slug stable), `label`, et les champs optionnels normalisés `description`, `aliases`, `parentId`, `active`, `externalIds`, `validFrom`, `validTo`, `metadata` (objet JSON libre). Les types de champs spécifiques sont volontairement laissés dans `metadata` en première version.

#### `NodeType`

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `id` | string | oui | `^[A-Za-z][A-Za-z0-9_]*$`, unique, **immuable** après création. |
| `label` | string | oui | 1 à 80 caractères. |
| `description` | string | non (défaut `""`) | ≤ 500 caractères. |
| `group` | string | non (défaut `""`) | Regroupement libre affiché dans l'IHM (ex. `Acteur`, `Document`, `Temps`). |
| `color` | string | non | Couleur hexadécimale `#RRGGBB` ; une couleur par défaut est proposée. |
| `parentId` | string \| null | non (défaut `null`) | Référence un `NodeType` existant ; héritage simple, sans cycle. |

#### `RelationType`

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `id` | string | oui | Même motif que `NodeType.id`, unique parmi les relations, **immuable**. |
| `label` | string | oui | 1 à 80 caractères. |
| `description` | string | non | ≤ 500 caractères. |
| `directed` | booléen | non (défaut `true`) | Relation orientée source → cible ou non. |
| `source` | `RelationEndpoint` | oui | Extrémité source. |
| `target` | `RelationEndpoint` | oui | Extrémité cible. |

#### `RelationEndpoint`

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `nodeTypeIds` | string[] | oui | Au moins 1 ID, sans doublon ; chaque ID doit exister dans `nodeTypes`. |

Une relation relie donc uniquement des types de nœuds source autorisés à des types de nœuds cible autorisés. Aucune cardinalité n'est portée par le méta-modèle : l'outil ne gère que les types de nœuds et les types de relations.

### 5.3 Règles de validation métier

| Code | Règle |
|---|---|
| `INVALID_METAMODEL_ID` | `id` du méta-modèle conforme à `^[a-z][a-z0-9_-]{0,63}$` (nom de fichier sûr, sans séparateur de chemin). |
| `DUPLICATE_METAMODEL_ID` | Aucun fichier `data/metamodels/<id>.json` existant à la création ou à l'import. |
| `ID_FILENAME_MISMATCH` | Le champ `id` doit correspondre au nom du fichier (contrôle à la lecture et lors d'un `PUT`/`PATCH`). |
| `INVALID_ID` | ID de type de nœud/relation conforme au motif et non vide. |
| `DUPLICATE_NODE_ID` / `DUPLICATE_RELATION_ID` | Unicité des IDs dans chaque collection. |
| `UNKNOWN_PARENT` | `parentId` référence un `NodeType` existant. |
| `INHERITANCE_CYCLE` | La chaîne des `parentId` ne forme pas de cycle (auto-référence incluse). |
| `UNKNOWN_ENDPOINT_TYPE` | Chaque ID de `nodeTypeIds` existe dans `nodeTypes`. |
| `EMPTY_ENDPOINT_TYPES` | Chaque extrémité référence au moins un type. |
| `NODE_TYPE_IN_USE` | Suppression d'un `NodeType` refusée s'il est utilisé par une relation, un référentiel, ou s'il est parent d'un autre type. |
| `INVALID_COLOR` | `color` au format `#RRGGBB`. |
| `INVALID_SCHEMA_VERSION` | `schemaVersion` supportée (2, ou 1 pour migration). |
| `INVALID_REFERENCE_LIST_ID` / `DUPLICATE_REFERENCE_LIST_ID` | Identifiant de référentiel conforme au motif et unique. |
| `UNKNOWN_NODE_TYPE` / `DUPLICATE_REFERENCE_NODE_TYPE` | `nodeTypeId` d'un référentiel existant et unique parmi les référentiels. |
| `DUPLICATE_REFERENCE_ITEM_ID` | Unicité des `id` de valeurs dans un référentiel. |
| `UNKNOWN_REFERENCE_PARENT` / `REFERENCE_ITEM_CYCLE` | `parentId` référence une valeur existante du même référentiel, sans cycle. |
| `REFERENCE_ITEM_IN_USE` | Suppression d'une valeur parente refusée tant qu'elle a des enfants. |
| `ID_FILENAME_MISMATCH` / `REFERENCE_METAMODEL_MISMATCH` / `REFERENCE_NODE_TYPE_MISMATCH` | Cohérence de l'enveloppe d'un fichier de référentiel avec son chemin et sa déclaration. |

Les règles sont implémentées dans `api/domain/validation.ts` (fonctions pures) et doublées dans le JSON Schema pour la forme/structure des requêtes. Les invariants inter-entités (cycles, références, unicité) restent la responsabilité du domaine.

### 5.4 Exemple de fichier JSON

Fichier `data/metamodels/daphne.json` :

```json
{
  "schemaVersion": 2,
  "id": "daphne",
  "name": "DAPHNE",
  "description": "Méta-modèle de prosopographie DAPHNE.",
  "revision": 1,
  "updatedAt": "2026-12-18T10:00:00.000Z",
  "referenceLists": [
    { "id": "places", "label": "Lieux", "nodeTypeId": "Place", "hierarchical": true }
  ],
  "nodeTypes": [
    {
      "id": "PhysicalPerson",
      "label": "Physical person",
      "description": "Personne physique de la prosopographie.",
      "group": "Acteur",
      "color": "#4A90D9",
      "parentId": null
    },
    {
      "id": "Person",
      "label": "Person",
      "description": "Personne morale ou physique.",
      "group": "Acteur",
      "color": "#F2C94C",
      "parentId": null
    },
    {
      "id": "Factoid",
      "label": "Factoid",
      "description": "Événement ou fait élémentaire.",
      "group": "Factoid",
      "color": "#F2C94C",
      "parentId": null
    },
    {
      "id": "Document",
      "label": "Document",
      "description": "Document source.",
      "group": "Document",
      "color": "#F2C94C",
      "parentId": null
    },
    {
      "id": "Edition",
      "label": "Edition",
      "description": "Édition d'un document.",
      "group": "Document",
      "color": "#F2C94C",
      "parentId": null
    },
    {
      "id": "Translation",
      "label": "Translation",
      "description": "Traduction d'une édition.",
      "group": "Document",
      "color": "#F2C94C",
      "parentId": "Edition"
    },
    {
      "id": "Time",
      "label": "Time",
      "description": "Entité temporelle.",
      "group": "Temps",
      "color": "#F2C94C",
      "parentId": null
    },
    {
      "id": "Instant",
      "label": "Instant",
      "description": "Date ou instant ponctuel.",
      "group": "Temps",
      "color": "#F2C94C",
      "parentId": "Time"
    }
  ],
  "relationTypes": [
    {
      "id": "Participate",
      "label": "Participate",
      "description": "Participation d'un acteur à un factoid.",
      "directed": true,
      "source": {
        "nodeTypeIds": ["PhysicalPerson", "Person"]
      },
      "target": {
        "nodeTypeIds": ["Factoid"]
      }
    },
    {
      "id": "Named",
      "label": "Named",
      "description": "Nom associé à une personne ou à un objet.",
      "directed": true,
      "source": {
        "nodeTypeIds": ["Name"]
      },
      "target": {
        "nodeTypeIds": ["PhysicalPerson", "Person"]
      }
    }
  ]
}
```

> Note : le JSON ci-dessus est **illustratif** (extrait). Le jeu initial `daphne` livré avec l'outil sera une transcription complète et vérifiée du schéma `schemaDAPHNE_v2`, copiée sur disque dans `data/metamodels/daphne.json` au premier démarrage.

---

## 6. API REST

Base : `/api/v1`. Toutes les réponses sont en `application/json` (UTF-8), sauf les erreurs (`application/problem+json`, RFC 9457) et l'export (téléchargement JSON). Toutes les routes `/metamodels/:metamodelId/...` sont scopées à un méta-modèle et donc à son fichier `data/metamodels/<metamodelId>.json`.

### 6.1 Endpoints des méta-modèles

| Méthode | Chemin | Rôle | Corps / En-têtes | Réponses |
|---|---|---|---|---|
| GET | `/health` | Vérification de santé | — | `200 {status:"ok"}`, `503` si répertoire de données inutilisable |
| GET | `/api/v1/metamodels` | Lister les méta-modèles | — | `200` (résumés) |
| POST | `/api/v1/metamodels` | Créer un méta-modèle vide (crée le fichier sur disque) | `{id, name, description?}` | `201` + `Location`, `ETag`, `409`, `422` |
| GET | `/api/v1/metamodels/:metamodelId` | Document complet | — | `200`, `ETag`, `404`, `422` (fichier invalide) |
| PUT | `/api/v1/metamodels/:metamodelId` | Remplacement complet validé | Document + `If-Match` | `200`, `404`, `412`, `422`, `428` |
| PATCH | `/api/v1/metamodels/:metamodelId` | Modifier `name` / `description` | Champs partiels + `If-Match` | `200`, `404`, `412`, `422`, `428` |
| DELETE | `/api/v1/metamodels/:metamodelId` | Sauvegarder puis supprimer le fichier | `If-Match` | `204`, `404`, `412`, `428` |
| POST | `/api/v1/metamodels/validate` | Validation sans écriture | Document | `200 {valid:true}` ou `422` |
| GET | `/api/v1/metamodels/:metamodelId/export` | Téléchargement du fichier JSON | — | `200` + `Content-Disposition: attachment`, `404` |
| POST | `/api/v1/metamodels/import` | Importer un document comme nouveau méta-modèle (écrit un nouveau fichier) | Document | `201` + `Location`, `ETag`, `409`, `422` |

Format de `GET /api/v1/metamodels` :

```json
{
  "metamodels": [
    {
      "id": "daphne",
      "name": "DAPHNE",
      "description": "Méta-modèle de prosopographie DAPHNE.",
      "revision": 12,
      "updatedAt": "2026-12-18T10:00:00.000Z",
      "nodeTypeCount": 24,
      "relationTypeCount": 35,
      "valid": true
    }
  ]
}
```

Un fichier présent sur disque mais invalide n'empêche pas la liste : il apparaît avec `"valid": false` et un champ `error` (l'identifiant est alors dérivé du nom du fichier). Les autres méta-modèles restent utilisables.

### 6.2 Endpoints des types de nœuds et de relations

Tous les chemins sont préfixés par `/api/v1/metamodels/:metamodelId`.

| Méthode | Chemin | Rôle | Corps / En-têtes | Réponses |
|---|---|---|---|---|
| GET | `/node-types` | Liste des types de nœuds | — | `200`, `ETag` |
| POST | `/node-types` | Créer un type de nœud | `NodeType` + `If-Match` | `201` + `Location`, `409`, `412`, `422` |
| GET | `/node-types/:id` | Détail | — | `200`, `404` |
| PATCH | `/node-types/:id` | Modifier (hors `id`) | Champs partiels + `If-Match` | `200`, `404`, `409`, `412`, `422` |
| DELETE | `/node-types/:id` | Supprimer | `If-Match` | `204`, `404`, `409`, `412` |
| GET | `/relation-types` | Liste des types de relations | — | `200`, `ETag` |
| POST | `/relation-types` | Créer un type de relation | `RelationType` + `If-Match` | `201` + `Location`, `409`, `412`, `422` |
| GET | `/relation-types/:id` | Détail | — | `200`, `404` |
| PATCH | `/relation-types/:id` | Modifier (hors `id`) | Champs partiels + `If-Match` | `200`, `404`, `412`, `422` |
| DELETE | `/relation-types/:id` | Supprimer | `If-Match` | `204`, `412` |

### 6.2bis Endpoints des référentiels

Tous les chemins sont préfixés par `/api/v1/metamodels/:metamodelId/reference-lists`.

| Méthode | Chemin | Rôle | Corps / En-têtes | Réponses |
|---|---|---|---|---|
| GET | `/` | Lister les référentiels déclarés (révision, compteurs actifs/total) | — | `200` |
| GET | `/:listId` | Document complet du référentiel | — | `200`, `ETag`, `404`, `422` |
| PUT | `/:listId` | Remplacer toutes les valeurs du référentiel (synchronisation en lot) | `{items: ReferenceItem[]}` + `If-Match` (révision du référentiel) | `200`, `ETag`, `404`, `412`, `413`, `422`, `428` |
| GET | `/:listId/items` | Lister les valeurs | — | `200`, `ETag` |
| POST | `/:listId/items` | Créer une valeur | `ReferenceItemInput` + `If-Match` (révision du référentiel) | `201` + `Location`, `ETag`, `412`, `422`, `428` |
| GET | `/:listId/items/:itemId` | Détail d'une valeur | — | `200`, `404` |
| PATCH | `/:listId/items/:itemId` | Modifier une valeur (hors `id`) | `ReferenceItemPatch` + `If-Match` | `200`, `ETag`, `404`, `409`, `412`, `422` |
| DELETE | `/:listId/items/:itemId` | Supprimer une valeur (refus si enfants) | `If-Match` | `204`, `ETag`, `404`, `409`, `412`, `422` |

- L'`ETag` d'un référentiel est sa propre `revision` (indépendante de celle du méta-modèle).
- Les fichiers de référentiels déclarés mais absents sont matérialisés vides au démarrage (ou au premier accès) ; les seeds de référentiels sont copiés depuis `data/seed/references/<metamodelId>/<listId>.json`.
- Chaque suppression de valeur sauvegarde le référentiel dans `data/backups/references/<metamodelId>/<listId>/` avant écriture.
- La suppression d'une valeur parente est refusée (`409 REFERENCE_ITEM_IN_USE`) tant que des valeurs ont `parentId` pointant vers elle.
- Les types de champs spécifiques (coordonnées, ordre…) sont laissés dans `metadata` (objet JSON libre) en V1 ; import/export CSV différé.
- Le script `scripts/extract-reference-lists.ts` (`npm run refs:extract`, dry-run par défaut ; `--apply` via l'API) alimente `places` et `moral-entities` depuis la collection MongoDB `prosopography` (lecture seule) : extraction de `origin.birthPlace`, `origin.diocese`, `*.meta.places` et `*.meta.institutions`, normalisation/regroupement des variantes, fusion idempotente préservant les champs manuels. Les nouveaux items sont créés à plat (`parentId: null`) ; les rapports JSON/Markdown sont écrits dans `data/reports/`.

Règles transverses :

- **`ETag`** : `"<revision>"` du méta-modèle ciblé (ex. `"12"`), renvoyé par les `GET` d'un méta-modèle et de ses collections, ainsi que par toutes les écritures réussies sur ce méta-modèle.
- **`If-Match`** : obligatoire pour toute mutation d'un méta-modèle existant (`POST`, `PATCH`, `PUT`, `DELETE` sous `/metamodels/:metamodelId`). Absent → `428 Precondition Required` ; différent de la révision courante → `412 Precondition Failed` avec le document courant dans le corps d'erreur ou un `GET` de rechargement côté IHM. La création (`POST /metamodels`) et l'import d'un nouveau méta-modèle n'exigent pas `If-Match`.
- **Chaque mutation réussie** incrémente `revision`, met à jour `updatedAt` et **réécrit immédiatement le fichier du méta-modèle sur le disque**.
- **`PATCH`** : fusion partielle des champs fournis ; `id` en corps est ignoré ou refusé (`422`).
- **Isolation** : une mutation sur `:metamodelId` n'affecte que son fichier ; les fichiers des autres méta-modèles ne sont pas touchés.
- **Erreurs** :

```json
{
  "type": "https://daphne.local/problems/validation",
  "title": "Méta-modèle invalide",
  "status": 422,
  "detail": "2 erreurs de validation",
  "errors": [
    { "path": "relationTypes[1].target.nodeTypeIds[0]", "code": "UNKNOWN_ENDPOINT_TYPE", "message": "Type de nœud inconnu : Foo" }
  ]
}
```

Codes de statut utilisés : `200`, `201`, `204`, `400` (JSON malformé), `404` (méta-modèle ou type inconnu), `409` (identifiant de méta-modèle déjà existant, doublon, suppression contrainte), `412`, `422` (validation / fichier invalide), `428`, `500`.

### 6.3 Séquence d'une modification avec contrôle de concurrence

```mermaid
sequenceDiagram
  actor U as Utilisateur
  participant IHM as IHM (navigateur)
  participant API as API Fastify
  participant Dom as Service domaine
  participant Repo as Repository JSON
  participant FS as data/metamodels/daphne.json

  U->>IHM: Sélectionne "daphne" puis modifie les types cibles de "Participate"
  IHM->>API: PATCH /api/v1/metamodels/daphne/relation-types/Participate<br/>If-Match: "12"
  API->>Repo: lire("daphne")
  Repo->>FS: lecture
  FS-->>Repo: document (revision 12)
  alt Revision différente
    API-->>IHM: 412 Precondition Failed
    IHM-->>U: Message "Méta-modèle modifié ailleurs, rechargement"
  else Révision identique
    API->>Dom: updateRelationType(doc, id, patch)
    Dom->>Dom: validation structure + règles métier
    alt Validation en échec
      Dom-->>API: erreurs
      API-->>IHM: 422 Problem Details
      IHM-->>U: Affichage des erreurs par champ
    else Valide
      Dom-->>API: nouveau document (revision 13)
      API->>Repo: écrire("daphne", doc, revision attendue = 12)
      Repo->>FS: écriture .tmp + fsync + rename
      Repo-->>API: ok
      API-->>IHM: 200 document + ETag "13"
      IHM->>IHM: Met à jour le store et l'affichage
    end
  end
```

---

## 7. Stockage JSON

### 7.1 Principes

- **1 méta-modèle = 1 fichier** : `data/metamodels/<metamodelId>.json` (répertoire configurable via `METAMODEL_DATA_DIR`).
- **1 référentiel = 1 fichier** : `data/references/<metamodelId>/<listId>.json` (répertoire configurable via `METAMODEL_REFERENCES_DIR`).
- Les sauvegardes de référentiels sont stockées dans `data/backups/references/<metamodelId>/<listId>/`.
- Le nom du fichier est **toujours** `<id>.json` ; l'`id` est validé par le motif `^[a-z][a-z0-9_-]{0,63}$` et immuable. Le contenu du fichier porte le même `id`.
- Le fichier est **la source de vérité** : aucun état métier n'est conservé uniquement en mémoire. Toute création, modification, renommage, import ou suppression est immédiatement matérialisé sur le disque.
- Les fichiers temporaires (`.tmp-*`) et les sauvegardes sont hors de `data/metamodels/` pour ne jamais être listés comme des méta-modèles.

### 7.2 Démarrage

1. Créer `data/metamodels/` et `data/backups/` s'ils n'existent pas ; vérifier les droits de lecture/écriture (sinon échec explicite).
2. Scanner `data/metamodels/*.json` :
   - chaque fichier est lu et validé ;
   - un fichier invalide ou dont l'`id` ne correspond pas au nom du fichier est conservé tel quel (jamais écrasé), signalé dans les logs, listé avec `valid: false`, et les autres méta-modèles restent utilisables ;
   - un fichier vide ou absent n'est pas un méta-modèle valide et n'est pas supprimé automatiquement.
3. **Premier démarrage** : si le répertoire ne contient aucun fichier `*.json`, copier le seed versionné `data/seed/daphne.json` vers `data/metamodels/daphne.json` (écriture réelle sur disque) ; les démarrages suivants ne réécrivent jamais les fichiers existants.

### 7.3 Écriture, concurrence et sauvegardes

- Toutes les mutations d'un même méta-modèle passent par une **file d'attente en mémoire dédiée à cet `id`** (promesses chaînées, map `id → queue`). Deux méta-modèles différents ne se bloquent pas mutuellement. Pas de verrou distribué : un seul processus API est supposé (documenté).
- **Écriture atomique d'un fichier** :
  1. sérialisation JSON indentée (2 espaces) ;
  2. écriture dans `data/metamodels/.tmp-<id>-<pid>-<timestamp>` ;
  3. `fsync` du fichier puis `rename` vers `data/metamodels/<id>.json` ;
  4. `fsync` du répertoire (best effort selon OS).
- **Création** (`POST /metamodels`) : vérification de l'absence de `data/metamodels/<id>.json`, puis écriture du document vide (`revision: 1`, `nodeTypes: []`, `relationTypes: []`) sur disque avant de répondre `201`.
- **Suppression** (`DELETE`) : sauvegarde préalable puis suppression du fichier `<id>.json`.
- **Remplacement complet** (`PUT /:id`) : sauvegarde préalable du fichier courant, puis écriture atomique.
- **Import** (`POST /metamodels/import`) : crée un **nouveau** fichier `<id>.json` ; si un fichier de ce nom existe déjà → `409`, aucun écrasement.
- **Sauvegardes** : `data/backups/<metamodelId>/<AAAA-MM-JJTHH-mm-ss-SSS>.json`, conservation des N dernières par méta-modèle (N = 20 par défaut, `METAMODEL_BACKUP_KEEP`).
- **Contrôle de concurrence** : la révision attendue (`If-Match`) est vérifiée **dans la section critique de la file du méta-modèle** juste avant l'écriture, pas seulement au niveau de la route.

### 7.4 Contraintes

- Taille attendue : quelques dizaines de types de nœuds et de relations par méta-modèle (< 1 Mo par fichier, nombre de méta-modèles limité à quelques dizaines). Aucun besoin d'index ou de base ; un scan du répertoire suffit pour lister.
- Chaque fichier doit rester lisible/éditable à la main ; pas de minification.
- Encodage UTF-8, fins de ligne LF.
- Le volume Docker doit monter `data/metamodels/` (et idéalement `data/backups/`) pour que les fichiers survivent au conteneur.

---

## 8. IHM

### 8.1 Écrans et navigation

Application monopage organisée autour du **méta-modèle sélectionné**. Routes par fragment : `#/metamodels` (gestion), `#/metamodels/:id/node-types`, `#/metamodels/:id/relation-types`, `#/metamodels/:id/references`, `#/metamodels/:id/references/:listId`, `#/metamodels/:id/preview`.

1. **En-tête** : titre, **sélecteur de méta-modèle** (liste déroulante des méta-modèles + entrée « Gérer les méta-modèles »), nom et `id` du méta-modèle actif, révision courante, état (`Enregistré` / `Enregistrement…` / `Conflit`), boutons `Importer` (crée un nouveau méta-modèle) et `Exporter` (méta-modèle actif).
2. **Navigation latérale** :
   - `Méta-modèles` : liste/gestion ;
   - puis, pour le méta-modèle actif : `Types de nœuds`, `Types de relations`, `Référentiels`, `Aperçu`.
   - **Référentiels** : vue d'ensemble (référentiels déclarés, type de nœud, compteurs, révision, mise à jour) ; vue détaillée par référentiel (recherche, filtre actif/inactif, hiérarchie par `parentId`, tableau des valeurs, formulaire modal commun avec `metadata` et `externalIds` JSON libres, suppression confirmée).
3. **Zone principale** :
   - **Méta-modèles** : tableau/cartes (nom, `id`, nombre de types de nœuds/relations, révision, date de mise à jour, actions Ouvrir / Renommer / Exporter / Supprimer) + formulaire de création (`id`, `nom`, `description`) + bouton `Importer un JSON`. Un méta-modèle invalide est affiché en erreur (`valid: false`) avec une action `Voir l'erreur`, sans bloquer les autres.
   - **Types de nœuds** : tableau (couleur, libellé, ID, groupe, parent, actions Modifier/Supprimer) + formulaire latéral ou modal de création/édition. Suppression désactivée avec info-bulle si le type est utilisé.
   - **Types de relations** : tableau (libellé, types source, types cible, orientation, actions) + formulaire avec :
     - sélection multiple des types source et cible (cases à cocher / liste à sélection multiple) ;
     - aperçu textuel de la règle : `PhysicalPerson —Participate→ Factoid`.
   - **Aperçu** : rendu SVG simple sans dépendance : boîtes des types (groupées par `group`, bordure de couleur), flèches relationnelles étiquetées ; sélection d'un type pour ne voir que ses relations ; note indiquant qu'il s'agit d'une vue schématique (pas de mise en page automatique avancée).

### 8.2 Comportement et états

- **Chargement initial** : `GET /api/v1/metamodels` pour alimenter le sélecteur ; si la route contient un `:id`, `GET /api/v1/metamodels/:id` ; sinon afficher la liste des méta-modèles. Si la liste est vide, état vide avec actions `Créer un méta-modèle` et `Importer`.
- **Changement de méta-modèle** : chargement du document ciblé, réinitialisation du formulaire et de la sélection ; le `:id` est reflété dans l'URL et mémorisé (`localStorage`) pour rouvrir le dernier méta-modèle.
- **Création d'un méta-modèle** : formulaire `id` (immuable, aide sur le format), `nom`, `description` ; appel `POST /api/v1/metamodels` ; redirection vers `#/metamodels/:id/node-types`. Le fichier correspondant est créé sur disque.
- **Renommage** : `PATCH /api/v1/metamodels/:id` avec `If-Match` ; l'`id` et le nom de fichier ne changent pas.
- **Suppression d'un méta-modèle** : confirmation explicite indiquant que le fichier sera supprimé du disque (une sauvegarde est conservée) ; appel `DELETE` avec `If-Match` ; retour à la liste.
- **Formulaire** : validation locale (champs obligatoires, motif d'ID, cohérence) avant appel API ; les erreurs serveur (`422`) sont mappées par `path` sur les champs concernés.
- **Sauvegarde** : chaque action CRUD envoie `If-Match` avec la révision du méta-modèle actif ; en cas de `412`, message clair et bouton « Recharger le méta-modèle » (pas de fusion automatique en V1).
- **Suppression d'un type** : confirmation explicite ; si `409` (`NODE_TYPE_IN_USE`), message listant les relations ou enfants bloquants.
- **Import** : sélection d'un fichier JSON local, validation via `POST /api/v1/metamodels/validate`, affichage synthétique (id, nom, nombre de types/relations) avant confirmation ; `POST /api/v1/metamodels/import` crée un nouveau méta-modèle sur disque et l'ouvre. Si l'`id` existe déjà → message d'erreur invitant à modifier l'`id` (pas d'écrasement en V1).
- **Export** : télécharge le fichier du méta-modèle actif via `GET /api/v1/metamodels/:id/export`.
- **Accessibilité** : labels associés aux champs, navigation clavier, contraste AA, messages d'erreur avec `aria-live`, focus visible.
- **Responsive** : priorité bureau ; les tableaux deviennent des cartes sous 900 px.

### 8.3 Maquette textuelle (indicative)

```text
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ DAPHNE — Éditeur de méta-modèles   [DAPHNE (daphne) ▾]   Révision 12 · Enregistré     │
│                                              [Importer un méta-modèle] [Exporter]      │
├──────────────────┬───────────────────────────────────────────────────────────────────┤
│ Méta-modèles     │ Types de relations — daphne                                       │
│ ─────────────    │ ┌──────────────┬──────────────────┬──────────────┬───────────────┐ │
│ Types de nœuds   │ │ Relation     │ Source           │ Cible        │ Actions       │ │
│ Types de relations│ ├──────────────┼──────────────────┼──────────────┼───────────────┤ │
│ Aperçu           │ │ Participate  │ PhysicalPerson   │ Factoid      │ Modifier  ⋮   │ │
│                  │ │              │ Person           │              │               │ │
│                  │ │ Named        │ Name             │ PhysicalPerson│ Modifier ⋮  │ │
│                  │ │              │                  │ Person       │               │ │
│                  │ └──────────────┴──────────────────┴──────────────┴───────────────┘ │
│                  │ [+ Nouveau type de relation]                                      │
└──────────────────┴───────────────────────────────────────────────────────────────────┘
```

---

## 9. Exploitation, configuration et sécurité

### 9.1 Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3009` | Port HTTP de l'API. |
| `HOST` | `127.0.0.1` | Interface d'écoute (`0.0.0.0` en conteneur). |
| `METAMODEL_DATA_DIR` | `./data/metamodels` | Répertoire des fichiers JSON (1 méta-modèle = 1 fichier `<id>.json`). |
| `METAMODEL_REFERENCES_DIR` | `./data/references` | Répertoire des référentiels (1 référentiel = 1 fichier `<metamodelId>/<listId>.json`). |
| `METAMODEL_SEED_FILE` | `./data/seed/daphne.json` | Fichier seed copié dans `METAMODEL_DATA_DIR` si le répertoire est vide au démarrage (seeds de référentiels dans `references/` à côté). |
| `METAMODEL_BACKUP_DIR` | `./data/backups` | Répertoire des sauvegardes par méta-modèle et par référentiel. |
| `METAMODEL_BACKUP_KEEP` | `20` | Nombre de sauvegardes conservées par méta-modèle ou référentiel. |
| `LOG_LEVEL` | `info` | Niveau de logs Fastify (pino). |
| `WEB_DIST_DIR` | `./web/dist` | Build statique de l'IHM. |
| `BASE_PATH` | *(vide)* | Préfixe public d'un reverse proxy (ex. `/proxy/3009`). |

### 9.2 Sécurité

- Écriture limitée au répertoire `METAMODEL_DATA_DIR` : `:metamodelId` est validé par `^[a-z][a-z0-9_-]{0,63}$`, le chemin résolu est vérifié comme étant bien un enfant direct de `METAMODEL_DATA_DIR` (protection contre la traversée de chemin `../` et les séparateurs). Aucun chemin de fichier n'est accepté depuis le client.
- Taille maximale du corps JSON : 1 Mo par défaut (`bodyLimit` Fastify), sauf `PUT /api/v1/metamodels/:id/reference-lists/:listId` limité à 16 Mo pour les synchronisations en lot volumineuses (référentiels complets).
- Validation stricte : schémas avec `additionalProperties: false` pour les corps de requête.
- En-têtes de sécurité de base (`Content-Security-Policy` restreinte sans CDN, `X-Content-Type-Options: nosniff`, `Referrer-Policy`).
- Pas d'authentification intégrée en V1 ; recommandation de déployer derrière un reverse proxy authentifié (SSO/basic auth) si exposé hors localhost. Ce point est à confirmer.
- Aucun secret dans les fichiers JSON.

### 9.3 Logs et supervision

- Logs structurés JSON (pino) : méthode, route, `metamodelId`, statut, durée, révision.
- `GET /health` : `200` si `METAMODEL_DATA_DIR` existe, est lisible et inscriptible ; `503` sinon (détail minimal, sans exposer les chemins absolus).
- Arrêt propre (`SIGTERM`) : attente de la fin des files d'écriture en cours avant fermeture.

---

## 10. Tests et critères d'acceptation

### 10.1 Stratégie de tests

- **Domaine (unitaires)** : chaque règle de validation (table §5.3), opérations CRUD pures, cycles d'héritage, suppressions bloquées.
- **Stockage (unitaires/intégration)** : listing multi-fichiers, création de fichier sur disque, lecture fichier absent/invalide sans bloquer les autres, correspondance `id`/nom de fichier, écriture atomique, incrément de révision, sauvegardes, suppression de fichier, sérialisation de deux écritures concurrentes sur un même méta-modèle et absence de blocage entre deux méta-modèles distincts, seed copié uniquement au premier démarrage.
- **API (intégration via `fastify.inject`)** : statuts, CRUD des méta-modèles, isolation des routes par `:metamodelId`, `ETag`/`If-Match` (`412`, `428`), conflit d'`id` à la création/import (`409`), contrat Problem Details, import/export, validation.
- **IHM** : tests de logique de store (liste, sélection, changement de méta-modèle, conflit) et de rendu (Vitest + DOM simulé) ; parcours manuel ou Playwright optionnel en V2.

Objectif de couverture : ≥ 85 % sur `api/domain` et `api/storage`.

### 10.2 Critères d'acceptation du MVP

1. L'API démarre avec Node.js 26 LTS et sert l'IHM sur une même origine.
2. Au premier démarrage, le seed est copié sur disque dans `data/metamodels/daphne.json` ; chaque méta-modèle correspond à exactement un fichier `data/metamodels/<id>.json` lisible manuellement.
3. Depuis l'IHM, on peut lister, créer, sélectionner, renommer et supprimer plusieurs méta-modèles ; créer un méta-modèle crée immédiatement son fichier sur disque et supprimer le retire du disque (après sauvegarde).
4. Les modifications d'un méta-modèle sont immédiatement écrites dans son fichier et sont toujours présentes après redémarrage de l'API ; les autres fichiers ne sont pas modifiés.
5. On peut créer, modifier et supprimer un type de nœud et un type de relation dans le méta-modèle sélectionné.
6. Une relation peut cibler plusieurs types de nœuds en source et en cible.
7. Toute tentative de créer un doublon (y compris un méta-modèle d'`id` existant), un cycle d'héritage, une référence inconnue ou de supprimer un type utilisé est refusée avec un message explicite (API `4xx`, IHM).
8. Deux onglets modifiant le même méta-modèle : le second reçoit un `412` et l'IHM propose de recharger ; modifier deux méta-modèles différents n'entre pas en conflit.
9. L'export produit un JSON valide réimportable comme nouveau méta-modèle ; l'import d'un `id` existant est refusé sans écrasement.
10. Le méta-modèle DAPHNE initial (types et relations extraits de `schemaDAPHNE_v2`) est visible dans l'IHM et son aperçu graphique.
11. Lancement en local documenté (`npm install`, `npm run dev`, `npm run build && npm start`) et image Docker fonctionnelle avec volume pour `data/metamodels/` et `data/backups/`.
12. Tests automatisés verts (`npm test`).

---

## 11. Plan de réalisation (après validation)

| Lot | Contenu | Livrable |
|---|---|---|
| L0 | Squelette du projet, `shared/metamodel.schema.json`, seed DAPHNE versionné (`data/seed/daphne.json`) | Schéma + seed valides |
| L1 | Domaine + repository multi-fichiers sur disque (liste, création, écriture atomique, file par méta-modèle, sauvegardes, suppression) + tests unitaires | Services validés |
| L2 | API Fastify + routes méta-modèles et routes imbriquées + gestion `ETag`/erreurs + tests d'intégration | API fonctionnelle |
| L3 | IHM (gestion et sélection des méta-modèles, CRUD nœuds/relations, aperçu SVG, import/export) | IHM utilisable |
| L4 | Dockerfile, README, vérification des critères d'acceptation | MVP livrable |
| L5 | Référentiels : `schemaVersion: 2` + migration, `referenceLists`, fichiers `data/references/`, API CRUD, validation parent/cycles, IHM onglet Référentiels, seed DAPHNE (6 référentiels), tests | Référentiels livrés |

---

## 12. Points à valider avant développement

1. **Stack** : Node.js 26 LTS + Fastify 5 + TypeScript + Vite sans framework UI — OK ?
2. **Héritage** : conserver `parentId` (héritage simple, ex. `Translation → Edition`, `Instant → Time`) dans le MVP ?
3. **Concurrence** : `ETag`/`If-Match` par méta-modèle avec rejet `412` (pas de fusion) — acceptable pour un usage simple ?
4. **Import/export** et sauvegardes automatiques dans le MVP — utiles ou à reporter ?
5. **Aperçu graphique** : SVG schématique sans bibliothèque de layout en V1 — suffisant ?
6. **Jeu initial DAPHNE** : transcrire l'intégralité de `schemaDAPHNE_v2` (entités et relations, sans les cardinalités) comme seed `daphne.json` à valider ensemble lors du lot L0.
7. **Multi-méta-modèles** : `id` en minuscules/kebab-case imposé, fichier `data/metamodels/<id>.json`, suppression avec sauvegarde préalable et pas d'écrasement à l'import — OK ?
8. **Sécurité** : pas d'authentification intégrée en V1 (usage local / reverse proxy) — OK ?
