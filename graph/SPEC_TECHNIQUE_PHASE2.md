# Spécification technique — Phase 2 : visualiseur de migration d’une fiche Studium vers DAPHNE

| Élément | Valeur |
|---|---|
| Périmètre | `graph/metamodel-editor/` (IHM + API), source legacy `api/` |
| Public cible | équipe Studium / DAPHNE (outil interne) |
| Base existante | Phase 1 : éditeur de méta-modèles et référentiels DAPHNE (`graph/SPEC_TECHNIQUE.md`) |
| Statut | Spécification proposée, à valider avant implémentation |
| Version fonctionnelle cible | `metamodel-editor` v1.1.0 |

## 1. Objet et objectifs

Ajouter à l’éditeur DAPHNE une vue **Migration** permettant de :

1. saisir l’identifiant d’une fiche prosopographique Studium (`reference`) ;
2. récupérer son JSON MongoDB **via l’API HTTP existante du dossier racine `api/`**, sans accès direct à MongoDB ;
3. convertir ce JSON en graphe conforme au méta-modèle **DAPHNE** courant et à ses référentiels ;
4. visualiser le graphe (nœuds typés, relations orientées, couleurs, légende, zoom, plein écran) ;
5. visualiser côte à côte la fiche source et la migration, avec **traçabilité champ JSON → nœud/relation** et diagnostics (avertissements, champs non mappés).

### 1.1 Objectifs non fonctionnels

- Lecture seule : aucune écriture en base, dans l’API racine ou dans les fichiers de référentiels.
- Déterminisme : pour une même fiche, le même méta-modèle et les mêmes révisions de référentiels, le graphe produit est identique.
- Fonctionnement derrière le reverse proxy existant, thème clair/sombre/auto existant.
- Aucune dépendance CDN ; tout est servi par l’application.
- Temps de réponse cible : conversion serveur < 500 ms pour une fiche courante (< 100 Ko), rendu IHM < 2 s.

### 1.2 Hors périmètre de la phase 2.0

- Modification de la fiche Studium ou de l’API racine `api/`.
- Écriture ou sauvegarde d’un graphe migré dans une base graphe.
- Authentification propre supplémentaire (l’outil reste interne, derrière l’accès déjà en place sur l’éditeur).
- Édition manuelle du graphe migré.
- Migration en lot multi-fiches (une fiche à la fois ; extension ultérieure possible).

## 2. Contexte technique existant

### 2.1 API racine `api/` (source de la fiche)

- Route Express existante : `GET /prosopography/:reference` (`api/src/routes/prosopographyRoutes.js`).
- Recherche MongoDB par champ `reference` (`api/src/services/prosopographyService.js`).
- Accès public, CORS `*`, réponse JSON de la fiche (exemple `23693`).
- En production, elle est exposée par nginx sous `/api/prosopography/:reference`.
- Références de test réelles : `23693`, `487`, `1533`, `50875`, `58754`, `12000`.
- Particularités du JSON :
  - champs structurés en tableaux d’entrées `{ value, meta, comment?, reference? }` ;
  - balises FJPG dans `value` (`$…$` personnes, `%…%` dates, `*…*`, `&…&`, `£…£`) ;
  - `meta.dates`, `meta.places`, `meta.institutions`, `meta.names`, `meta.titles`, `meta.zones` ;
  - sections optionnelles selon la fiche (`origin`, `curriculum`, `ecclesiasticalCareer`, `professionalCareer`, `relationalInsertion`, `politicalCareer`, `travels`, `assets`, `commissions`, `textualProduction`, `bibliography`, `extras`).

> Le terme « ID » dans la demande correspond à la **référence** de fiche acceptée par cette API (`23693`, etc.), pas à l’`_id` ObjectId MongoDB. L’API racine ne fournit pas de route par `_id` ; ce point est à confirmer (§12).

### 2.2 Éditeur DAPHNE (`graph/metamodel-editor/`, phase 1)

Déjà disponible et réutilisable :

- IHM TypeScript + Vite, DOM natif, thème clair/sombre/auto, routage par hash (`web/src/routing.ts`, `web/src/main.ts`) ;
- API Fastify 5 : `/api/v1/metamodels/:id`, `/node-types`, `/relation-types`, `/reference-lists/:listId` ;
- méta-modèle DAPHNE sur disque `data/metamodels/daphne.json` (27 types de nœuds, 42 types de relations) ;
- référentiels typés : `places`, `ranks`, `moral-entities`, `roles`, `domains`, `factoid-types`.

### 2.3 Prototype de conversion existant (`graph_spec:graph-explorer/`)

Un prototype `graph-explorer` existe sur la branche `graph_spec` (déployé aujourd’hui sous `/graph-explorer/`) :

- charge une fiche depuis MongoDB ou des fixtures, pas depuis l’API racine ;
- possède déjà un mapper fiche → graphe (`reference`, `identity`, `curriculum`, `origin`, `professionalCareer`) ;
- utilise Cytoscape et des taxonomies JSON locales.

**Décision proposée** : intégrer la phase 2 dans `graph/metamodel-editor` plutôt que de maintenir un second serveur. Le prototype `graph-explorer` sert de **référence fonctionnelle et de bibliothèque de règles** ; son accès MongoDB et ses taxonomies locales sont remplacés par :

- l’API racine `api/` pour la fiche ;
- le méta-modèle DAPHNE et les référentiels de l’éditeur pour les types, rôles, grades, lieux, institutions, domaines et types de faits.

## 3. Architecture cible

```mermaid
flowchart LR
    U["Navigateur\nIHM DAPHNE"] -->|hash #/migration/:reference| W["metamodel-editor\nweb/dist"]
    U -->|GET /api/v1/migration/fiches/:reference| A["metamodel-editor\nAPI Fastify"]
    U -->|GET /api/v1/metamodels/daphne| A
    A -->|GET {STUDIUM_API_URL}/prosopography/:reference| L["API racine api/\n(Express)"]
    L --> M[("MongoDB studium.prosopography")]
    A --> S[("data/metamodels/daphne.json\ndata/references/daphne/*.json")]
    A --> C["MigrationService\nfetch + mapping + validation"]
    C --> G["Graphe DAPHNE\n(nodes, edges, diagnostics)"]
    G --> A
```

### 3.1 Nouveaux modules

```text
graph/metamodel-editor/
├── api/
│   ├── config.ts                         # + STUDIUM_API_URL, STUDIUM_API_TIMEOUT_MS
│   ├── routes/migration.ts               # GET /api/v1/migration/fiches/:reference
│   └── domain/migration/
│       ├── migration-service.ts          # orchestration fetch → convert → valid
│       ├── legacy-api-client.ts          # client HTTP API racine
│       ├── graph-builder.ts              # graphe + traçabilité
│       ├── reference-resolver.ts         # résolution référentiels éditeur (cache révisions)
│       └── mappers/                      # un mapper par section (portés/adaptés de graph-explorer)
├── shared/
│   └── migration.types.ts, migration.schema.json
├── tests/
│   ├── api/migration.test.ts
│   └── scripts/migration-mapper.test.ts
└── web/src/
    ├── migration/                        # vue, arbre source, graphe, diagnostics, traçabilité
    └── routing.ts                        # + route #/migration[/:reference]
```

### 3.2 Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `STUDIUM_API_URL` | `http://127.0.0.1:3000` | Base de l’API racine `api/`, sans slash final. En stack : `http://studium_api:3000`. En public : `https://studium.vincentpoupet.fr/api`. |
| `STUDIUM_API_TIMEOUT_MS` | `8000` | Délai maximal de l’appel amont (ms). |

- L’URL amont est **exclusivement serveur** ; aucun paramètre client ne peut la modifier (pas de SSRF).
- En production, la stack `studium` ajoute ces variables au service `studium_metamodel_editor` ; `studium_api` est joignable sur le réseau Docker `default`.
- Aucun nouveau chemin nginx n’est nécessaire : la vue est servie sous `/metamodel-editor/` et appelle `/metamodel-editor/api/v1/migration/...` (chemins relatifs comme le reste de l’IHM).

## 4. Contrat API

### 4.1 `GET /api/v1/migration/fiches/:reference`

Paramètres :

- `:reference` : chaîne `1..64` caractères, motif `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, sans `..` ; sinon `400 INVALID_REFERENCE`.
- query `metamodelId` optionnel, défaut `daphne`, même motif qu’un id de méta-modèle.

Traitement serveur :

1. valider `reference` et `metamodelId` ;
2. charger le méta-modèle et ses référentiels depuis le dépôt local de l’éditeur ;
3. appeler `GET {STUDIUM_API_URL}/prosopography/{encodeURIComponent(reference)}` ;
4. si `404` amont → `404 FICHE_NOT_FOUND` ;
5. si timeout → `504 LEGACY_API_TIMEOUT` ; si amont indisponible/5xx/réponse non JSON → `502 LEGACY_API_NOT_AVAILABLE` (ou `502 LEGACY_API_INVALID_RESPONSE`) ;
6. convertir la fiche selon le méta-modèle et les référentiels ;
7. valider le graphe contre le méta-modèle (types et orientations de relations) ;
8. renvoyer `200 application/json`.

Réponse (contrat stable, versionné) :

```json
{
  "meta": {
    "specVersion": 1,
    "metamodelId": "daphne",
    "metamodelRevision": 13,
    "referenceListRevisions": { "places": 3, "roles": 3 },
    "fetchedAt": "2026-12-19T10:00:00.000Z",
    "convertedAt": "2026-12-19T10:00:00.050Z",
    "durationMs": 50,
    "inputsHash": "sha256:…"
  },
  "source": {
    "reference": "23693",
    "mongoId": "5de688db7b945ca77ef0f36a",
    "title": "MICHAEL Carnificis",
    "link": "/individus/23693-michaelcarnificis",
    "etag": null,
    "fiche": { "_id": "…", "reference": "23693", "identity": {}, "origin": {} }
  },
  "metamodel": {
    "id": "daphne",
    "name": "DAPHNE",
    "revision": 13,
    "nodeTypes": ["Name", "…"],
    "relationTypes": ["Participate", "…"]
  },
  "graph": {
    "nodes": [
      {
        "data": {
          "id": "physical_person:23693",
          "type": "Physical_person",
          "labels": ["Physical_person"],
          "label": "MICHAEL Carnificis",
          "properties": { "reference": "23693" },
          "sourcePaths": ["/identity/name/0/value"]
        }
      }
    ],
    "edges": [
      {
        "data": {
          "id": "Participate:physical_person:23693->factoid:23693:naissance",
          "type": "Participate",
          "source": "physical_person:23693",
          "target": "factoid:23693:naissance",
          "label": "participe",
          "properties": {},
          "sourcePaths": ["/identity/datesOfLife/0"]
        }
      }
    ],
    "summary": {
      "nodeCount": 0,
      "edgeCount": 0,
      "nodesByType": {},
      "edgesByType": {}
    }
  },
  "diagnostics": {
    "warnings": [
      {
        "code": "ambiguous_date",
        "severity": "warning",
        "section": "identity",
        "field": "datesOfLife",
        "sourcePath": "/identity/datesOfLife/0",
        "message": "Date non interprétable."
      }
    ],
    "unmapped": [
      {
        "sourcePath": "/extras/activityMediane",
        "section": "extras",
        "reason": "section_hors_perimetre"
      }
    ]
  }
}
```

### 4.2 Règles de contrat

- `graph.nodes[].data.type` appartient obligatoirement aux `nodeTypes[].id` du méta-modèle cible.
- `graph.edges[].data.type` appartient obligatoirement aux `relationTypes[].id` ; `source`/`target` appartiennent aux `nodeTypeIds` autorisés par cette relation.
- Identifiants de nœuds et d’arêtes **déterministes** et stables pour une même fiche (voir §5).
- Les nœuds et arêtes sont triés par `id` avant réponse.
- Les chemins `sourcePaths` sont des **JSON Pointer RFC 6901** (`/identity/name/0/value`) vers la fiche retournée dans `source.fiche`.
- `inputsHash` = SHA-256 du JSON canonique `{specVersion, metamodelId, metamodelRevision, referenceListRevisions, fiche}` ; il permet de détecter un changement de source ou de modèle.
- Les écritures et erreurs suivent le format Problem Details déjà utilisé par l’éditeur (`title`, `status`, `detail`, `code`, `type`).

### 4.3 Codes d’erreur

| Code | HTTP | Cas |
|---|---:|---|
| `INVALID_REFERENCE` | 400 | Référence ou `metamodelId` invalide. |
| `FICHE_NOT_FOUND` | 404 | L’API racine répond 404 pour cette référence. |
| `METAMODEL_NOT_FOUND` | 404 | Méta-modèle cible absent de l’éditeur. |
| `METAMODEL_INVALID` | 422 | Méta-modèle cible invalide ou incomplet. |
| `CONVERSION_FAILED` | 500 | Erreur interne de conversion. |
| `LEGACY_API_NOT_AVAILABLE` | 502 | API racine injoignable ou 5xx. |
| `LEGACY_API_TIMEOUT` | 504 | Délai amont dépassé. |

### 4.4 Cache et références

- Les documents référentiels (`places`, `ranks`, `moral-entities`, `roles`, `domains`, `factoid-types`) sont lus **en interne** depuis le dépôt (pas via HTTP), avec un cache mémoire indexé par `(metamodelId, listId, revision)` invalidé dès qu’une écriture de référentiel a lieu.
- Index par référentiel : `id`, `label`, `aliases` normalisés (accents/casse), en ignorant les nœuds de regroupement (`metadata.grouping === true`) ; les parents ne sont pas des valeurs résolues.
- Les gros référentiels (`places` ~6 331, `moral-entities` ~6 227) ne sont jamais renvoyés au navigateur par la vue Migration ; seuls les nœuds du graphe les référençant le sont.

## 5. Modèle de graphe et traçabilité

### 5.1 Types de nœuds DAPHNE

Les nœuds utilisent les identifiants exacts du méta-modèle `daphne.json` (phase 1), notamment :

`Physical_person`, `Name`, `Document`, `DocumentType`, `Edition`, `Exemplaire`, `Incipit`, `Factoid`, `FactoidType`, `Role`, `Rank`, `Place`, `Zone`, `Domain`, `Moral_entity`, `Person`, `Object`, `Object_type`, `PropertyName`, `Time`, `Instant`, `TimeInterval`, `CompositeTime`, `MultiInterval`, `MultiInstant`, `GroupP`.

Chaque nœud porte :

```json
{
  "id": "place:paris",
  "type": "Place",
  "labels": ["Place"],
  "label": "Paris",
  "properties": {
    "referenceListId": "places",
    "referenceItemId": "paris",
    "referenceLabel": "Paris"
  },
  "sourcePaths": ["/origin/diocese/0/meta/institutions/0"]
}
```

### 5.2 Identifiants stables

| Type | Motif d’id | Exemple |
|---|---|---|
| Personne physique | `physical_person:<reference>` | `physical_person:23693` |
| Fiche document | `document:fiche:<reference>` | `document:fiche:23693` |
| Type de document | `document_type:<slug>` | `document_type:fiche` |
| Fait | `factoid:<reference>:<section>:<field>:<hash>` | `factoid:23693:curriculum:grades:ab12…` |
| Fait canonique naissance | `factoid:<reference>:naissance` | `factoid:23693:naissance` |
| Document source | `source:<clé normalisée>` | `source:cup iv 81 n 1796` |
| Document cité | `document:citation:<clé>` | `document:citation:…` |
| Nom | `name:<reference>:<kind>:<hash>` | `name:23693:identity:name:ab12…` |
| Place | `place:<referenceItemId>` | `place:paris` |
| Zone | `zone:<clé>` | `zone:normandie` |
| Institution | `moral_entity:<referenceItemId>` | `moral_entity:universite-de-paris` |
| Domaine | `domain:<referenceItemId>` | `domain:arts` |
| Rôle | `role:<referenceItemId>` | `role:enseignant` |
| Grade | `rank:<referenceItemId>` | `rank:maitre-es-arts` |
| Type de fait | `factoid_type:<referenceItemId>` | `factoid_type:diplomation` |
| Temps | `instant:<année>`, `interval:<début>:<fin>` | `instant:1403`, `interval:1402:1403` |

### 5.3 Traçabilité

- Chaque nœud et arête expose `sourcePaths` (JSON Pointer vers `source.fiche`), avec au moins un chemin pour tout élément issu de la fiche.
- Les nœuds d’un référentiel (ex. `Place`, `Role`) peuvent avoir `sourcePaths` vide ou pointer vers le champ qui les mentionne ; dans ce cas ils portent `properties.referenceListId/referenceItemId`.
- `diagnostics.unmapped` liste les feuilles source non converties avec une raison normalisée :
  - `section_hors_perimetre` ;
  - `champ_ignore` (ex. `identity.status`, `curriculum.university`) ;
  - `valeur_vide` / `placeholder` ;
  - `date_ambigue` ;
  - `reference_non_resolue` ;
  - `raw_ignore` (champ `raw` non mappé).
- Un champ source peut être mappé vers plusieurs nœuds/arêtes ; inversement une arête hérite des `sourcePaths` de l’entrée source et de son fait.

### 5.4 Diagnostics

```ts
interface MigrationDiagnostic {
  code: string;                 // ex. missing_identity, ambiguous_date, unknown_role, unresolved_reference...
  severity: 'warning' | 'error';
  message: string;
  section?: string;
  field?: string;
  sourcePath?: string;
  context?: Record<string, unknown>;
}
```

Codes minimaux attendus : `missing_identity`, `missing_main_name`, `ambiguous_date`, `unknown_field`, `unknown_role`, `unknown_rank`, `taxonomy_reject`, `unresolved_reference`, `duplicate_reference`, `unsupported_section`.

## 6. Règles de migration DAPHNE

Le moteur reprend les règles du prototype `graph-explorer` (branche `graph_spec`) en les alignant strictement sur le méta-modèle et les référentiels de l’éditeur.

### 6.1 Principes

1. **Types canoniques** : utiliser les ids de `daphne.json` (`Physical_person`, `Moral_entity`, `OccuredAt`…) et non les libellés camelCase du prototype (`PhysicalPerson`, `MoralEntity`).
2. **Relations canoniques** : ne pas émettre dans le graphe cible de types inventés (`Participate` en tant que nœud, `HAS_PARTICIPATION`, `PARTICIPATES_IN`, `WITH_ROLE`, `WITH_RANK`, `locatedIn`) ; utiliser les relations du méta-modèle :
   - personne → fait : `Participate` (`Physical_person` → `Factoid`) ;
   - rôle/grade → fait : `Participate` (`Role`/`Rank` → `Factoid`) ;
   - fait → type de fait : `HasType` (`Factoid` → `FactoidType`) ;
   - fait → rôle : `hasRoleIn` (`Physical_person`/`Moral_entity` → `Role`) pour le rattachement d’acteur, et `Participate` pour le rôle participant au fait ;
   - fait → temps : `OccuredAt` (`Factoid` → `Instant`/`TimeInterval`) ;
   - fait → lieu : `TookPlaceAt` (`Factoid` → `Place`), `TookPlaceIn` (`Factoid` → `Place`/`Zone`) ;
   - fait → document : `ReferTo` (`Factoid` → `Document`/`Edition`) ;
   - nom principal : `Main_name` (`Name` → `Physical_person`), variante : `Named` (`Name` → `Physical_person`/`Person`/`Moral_entity`/`Place`/`Object`/`Document`) ;
   - fiche/document : `AttachedTo` (`Document`/`Factoid` → `DocumentType`/`Document`) ;
   - institution → lieu : `Address` (`Moral_entity`/`Physical_person`/`GroupP` → `Place`/`Zone`/`Domain`) ;
   - lieu → lieu : `IsLocated` (`Place`/`Zone`/`Object` → `Place`/`Zone`) ;
   - personne citée dans un fait : `Participate` avec `properties.link_type` (ex. `discipline`, `mandataire`, `client`) plutôt que `LinkedTo` (réservé à `Factoid` → `Factoid`) ;
   - document émis par une personne : `IssuedBy` (`Document`/`Edition`/`Factoid` → `Physical_person`/`Person`/`GroupP`/`Moral_entity`).

   > Les orientations ci-dessus sont celles de `daphne.json`. La table exacte prototype → canonique est un point de validation (§12).

3. **Référentiels** : résoudre les entités vers les items actifs des référentiels de l’éditeur :
   - `roles` → nœuds `Role` (`role:<item.id>`) : chercher par `label`, `aliases` normalisés ; exclure les groupes ;
   - `ranks` → nœuds `Rank` (`rank:<item.id>`) ;
   - `places` → `Place` ; `moral-entities` → `Moral_entity` ; `domains` → `Domain` ; `factoid-types` → `FactoidType`.
   - Si aucune correspondance : conserver l’entité avec un id de repli déterministe et émettre `unresolved_reference` (warning), sans faire échouer la conversion.
   - Une valeur trouvée dans le référentiel `moral-entities` ou `places` doit être classée selon son `metadata.institutionType` (diocèse, collège, abbaye, paroisse, etc.) avant d’être reliée au fait.
4. **Dates** : conserver le modèle DAPHNE T10 existant :
   - `SIMPLE` → `Instant` ; `INTERVAL` → `TimeInterval` ; `NEAR`/`BEFORE`/`AFTER` → qualificatifs portés par l’arête `OccuredAt` (`datingType`, `beginDatingType`, `finishDatingType`) ;
   - intervalles ouverts (`open_start`/`open_end`), granularité/précision `year` ;
   - date incompréhensible → warning `ambiguous_date`, pas de nœud `Time`.
5. **Fait canonique `Naissance`** : un seul fait par fiche, fusionnant `identity.datesOfLife` (naissance) et `origin.birthPlace` (règle D23 du prototype) ; le décès reste un fait distinct.
6. **Provenance** : chaque nœud/arête créé par un mapper reçoit les `sourcePaths` de l’entrée source ; les diagnostics sont émis avec `section`, `field`, `sourcePath`.

### 6.2 Périmètre de conversion par section

| Section source | Phase 2.0 | Règles principales |
|---|---|---|
| `reference`, `title`, `link`, `_id` | Oui | `Physical_person`, `Document` fiche, `DocumentType` `fiche`, relations `AttachedTo`, `Main_name`/`Named`, `IssuedBy`. |
| `identity` | Oui | noms + variantes, `shortDescription`, genre, période d’activité, médiane, dates de vie ; `status` ignoré (règle existante). |
| `origin` | Oui | naissance (fusion avec dates de vie), diocèse d’origine (`Moral_entity` de type diocèse ou `Place`), mobilité. |
| `curriculum` | Oui | `preUniversity`, `grades` (grade `Rank` ou rôle T3), `universityCollege` (collège), `collegeFundations` ; `university` ignoré comme dans le prototype (doublon avec `grades`). |
| `professionalCareer` | Oui | tous les champs du catalogue : `Factoid`, rôle T3, type de fait T5/T3, lieux, institutions, dates, personnes citées, références. |
| `ecclesiasticalCareer` | Oui | statut ecclésiastique, bénéfices, fonctions séculières/régulières, ordre régulier ; mêmes mécanismes lieu/institution/temps/role. |
| `relationalInsertion` | P1 | relations de personne à personne (`IsLinkedTo`, `Participate`), groupes, rôles ; progressive. |
| `politicalCareer` | P1 | charges politiques, justice, exil, emprisonnement ; `Factoid` + lieux + temps. |
| `travels`, `assets`, `commissions` | P1 | mobilité, biens, commissions ; règles similaires. |
| `textualProduction` | P2 | documents, éditions, manuscrits, dédicaces ; `Document`/`Edition`/`Exemplaire`/`Incipit` + `ReferTo`/`HasType`/`OccuredAt`. |
| `bibliography` | P2 | documents sources (`Document` `SOURCE`) et `ReferTo` ; les références sont déjà utilisées par les faits des sections mappées. |
| `extras`, `raw` | Non mappé | Exclus du calcul ; listés dans `unmapped` avec `raw_ignore`/`section_hors_perimetre`. |

> Un mapper par section est enregistré dans un registre ordonné (`sectionMappers`). Une section absente ou non supportée produit un diagnostic `unsupported_section` et n’empêche pas le rendu des autres sections.

### 6.3 Règles de qualité (alignées sur l’extraction des référentiels)

- Nettoyage FJPG (`$`, `%`, `*`, `&`, `£`, `=`) avant recherche de motif, mais `original_text` conserve la valeur brute.
- Aucune création d’entité `Place`/`Moral_entity`/`Role` à partir d’une valeur qui n’est ni dans un référentiel ni explicitement typée par le contexte.
- Une valeur de `meta.institutions` qui correspond à un lieu connu du référentiel `places` est reclassée en `Place` (warning `institution_reclassified_as_place`) ; une valeur de `places` correspondant à une institution connue suit le type de `moral-entities`.
- Les valeurs numériques, dates, identifiants (`17`, `1272-1275%`, `A313`) ne deviennent jamais un nœud.
- `role`/`rank` sont résolus par alias ; une correspondance ambiguë produit un avertissement et choisit l’item le plus spécifique (id exact, label exact, puis alias unique).
- `confidence`/`certainty` est portée dans les propriétés des nœuds/arêtes concernés (`certain`, `probable`, `uncertain`).

## 7. Spécification IHM

### 7.1 Navigation et routes

- Nouvelle entrée de barre latérale **Migration** (toujours accessible, hors sélection d’onglet de méta-modèle).
- Routes hash :
  - `#/migration` : formulaire vide + état d’aide ;
  - `#/migration/:reference` : charge automatiquement la fiche et lance la conversion (deep-link partageable).
- Mise à jour de l’URL après soumission via `history.replaceState`/hash ; le bouton précédent/suivant fonctionne.
- La vue reprend le header existant (logo, sélecteur de thème, sélecteur de méta-modèle) et n’ajoute aucun framework UI.

### 7.2 Disposition desktop

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ DAPHNE   [Migration]       Méta-modèle : DAPHNE (daphne)   [Thème auto ▾]   │
├──────────────────────────────────────────────────────────────────────────────┤
│ Référence de fiche [23693          ] [Visualiser la migration]  [Recharger] │
│ Source : API Studium · 50 ms   Méta-modèle rév. 13 · Référentiels rév. …    │
├──────────────────┬────────────────────────────────────┬──────────────────────┤
│ Fiche source     │ Graphe DAPHNE                      │ Détails / Diagnostic │
│ [rechercher…]    │ [−][+][Ajuster][Disposition][⛶]   │ Onglets : Détails    │
│ ▾ /identity      │                                    │  | Avertissements    │
│   ▾ name[0]      │        (graphe Cytoscape)          │  | Non mappés        │
│     value: …     │                                    │                      │
│ ▾ /origin        │                                    │ Nœud sélectionné :   │
│   …              │ Légende : [■ Physical_person] …    │  type / label / id   │
│                  │                                    │  propriétés          │
│                  │                                    │  chemins source →    │
└──────────────────┴────────────────────────────────────┴──────────────────────┘
```

- **Panneau source** (gauche, 320–360 px) :
  - arborescence repliable du JSON, avec chemins JSON Pointer ;
  - `raw` masqué par défaut (toggle « Afficher raw ») ;
  - recherche instantanée sur clés/valeurs (surlignage) ;
  - boutons « Tout déplier » / « Tout replier » ;
  - clic sur un chemin : surligne les nœuds/arêtes qui le référencent.
- **Panneau graphe** (centre, flexible) :
  - Cytoscape bundlé localement (pas de CDN) ; disposition `cose` puis ajustement auto ;
  - couleur des nœuds = `nodeTypes[].color` du méta-modèle (fallback palette accessible), forme/icône par groupe, libellé lisible ;
  - arêtes orientées, étiquette = libellé de la relation du méta-modèle (ou `type`), info-bulle propriétés ;
  - contrôles : zoom +/−, ajuster, relayout, plein écran (`Échap` pour quitter), export JSON du payload, export PNG (optionnel) ;
  - légende par type de nœud avec cases à cocher pour masquer/afficher un type (les arêtes dont une extrémité est masquée sont masquées) ;
  - panneau détails : clic nœud/arête → id, type, label, propriétés, `sourcePaths` cliquables (ouvre et met en évidence le chemin dans l’arbre) ;
  - sélection dans l’arbre → met en évidence les nœuds/arêtes liés et atténue le reste.
- **Panneau diagnostics** (droite, 320–360 px, repliable) :
  - compteurs : nœuds, arêtes, par type, champs non mappés, avertissements ;
  - onglets/listes filtrables :
    - **Détails** : propriétés du nœud/arête sélectionné et traçabilité ;
    - **Avertissements** : code, section, champ, message, chemin source cliquable ;
    - **Non mappés** : chemin source + raison ;
  - si le graphe est vide : message explicite avec les diagnostics.
- **Barre d’état** : Année/référence, source API, durée, révision méta-modèle/référentiels, `inputsHash` (tronqué, copiable).

### 7.3 États et comportements

| État | Comportement |
|---|---|
| Initial | Panneau source et graphe vides avec consigne ; focus sur le champ référence. |
| Chargement | Bouton désactivé, indicateur « Chargement de la fiche et conversion… », requête annulable (AbortController) si nouvelle soumission. |
| Succès | Rendu arbre + graphe + diagnostics + mise à jour du hash. |
| Fiche introuvable | Message clair « Aucune fiche 12345 dans l’API Studium », pas de graphe, bouton réessayer. |
| API indisponible/timeout | Message « API Studium injoignable (… ) », code diagnostic affiché, bouton réessayer. |
| Conversion partielle | Graphe affiché + bandeau d’avertissements ; les erreurs bloquantes empêchent le rendu. |
| Erreur de validation du graphe | Message d’erreur interne avec code, pas de rendu d’un graphe non conforme. |

- Validation de formulaire : `required`, `maxlength=64`, `pattern` identique au serveur ; message d’erreur accessible (`aria-describedby`, `role=alert`).
- Clavier : `Entrée` soumet ; `Tab` traverse arbre/graphe/diagnostics ; `Échap` ferme plein écran ; focus visible.
- Responsive : < 1100 px, panneaux empilés verticalement (source puis graphe puis diagnostics) ; graphe min-height 480 px ; pas de débordement horizontal.
- Thème : toutes les couleurs de l’interface utilisent les variables CSS existantes ; en thème sombre, fond du canvas et labels sont adaptés (contraste AA). Le changement de thème met à jour le rendu Cytoscape.
- Accessibilité : libellés/aria, info-bulles non indispensables (détails aussi dans le panneau), légende avec texte, pas d’information portée par la seule couleur (libellé/type affiché dans les détails), `prefers-reduced-motion` respecté (pas d’animation de layout).

### 7.4 Export

- « Exporter JSON » télécharge le payload complet (`migration-<reference>.json`).
- « Exporter PNG » (optionnel P1) exporte le canvas Cytoscape courant avec fond adapté au thème.
- Aucun export n’envoie de données au serveur.

## 8. Sécurité, exploitation et journalisation

- Aucune écriture : l’API migration ne fait que `GET` sur l’API racine et lecture des fichiers locaux.
- `STUDIUM_API_URL` est une variable d’environnement serveur, jamais un paramètre client ; valider qu’elle commence par `http://` ou `https://` au démarrage. Interdire les redirections amont non maîtrisées (limiter à 2) ou suivre uniquement même origine ? Recommandation : `fetch` avec timeout et suivi de redirection limité.
- `reference` validée et encodée avant insertion dans l’URL amont ; aucune traversée de chemin.
- Réponse JSON limitée côté client : rendu textuel (`textContent`), pas d’injection HTML des valeurs de fiche.
- CSP existante compatible : Cytoscape bundlé par Vite, aucun script inline ajouté, aucun CDN.
- Journalisation Fastify structurée existante : méthode, route, `metamodelId`, `reference`, statut, durée ; ne pas journaliser toute la fiche (données potentiellement volumineuses) ; redacter l’URL amont si elle contient des identifiants.
- Pas de nouvelle authentification ; rappeler dans l’IHM que l’outil est en lecture seule et interne.
- Santé : `/health` existant ne dépend pas de l’API racine ; l’indisponibilité de l’API racine n’empêche pas l’éditeur de fonctionner.

## 9. Performance et limites

- Chargement du méta-modèle et des référentiels en mémoire avec cache par révision ; aucune copie complète des référentiels dans la réponse migration.
- Index de résolution construits une seule fois par révision ; recherche par label/alias normalisés en O(1).
- Conversion en flux mémoire uniquement, pas de fichiers temporaires.
- Limite de taille de fiche amont : 5 Mo ; au-delà, erreur `LEGACY_API_INVALID_RESPONSE`/`413` contrôlée.
- Limite indicative de nœuds rendus : 2 000 nœuds / 5 000 arêtes ; au-delà, afficher un avertissement de performance et proposer le filtrage par type (pas de blocage).
- Le rendu Cytoscape est désactivé pendant le calcul de layout ; les interactions restent réactives après `fit`.

## 10. Tests et critères d’acceptation

### 10.1 Tests unitaires mapping

- Fixtures JSON versionnées dans `graph/metamodel-editor/tests/fixtures/migration/` (références `23693`, `487`, `385`, `1533`, `50875`, `58754`, `12000`).
- Vérifier pour chaque fixture :
  - graphe déterministe (deux appels → même JSON, même `inputsHash`) ;
  - tous les types de nœuds/relations existent dans `daphne.json` et respectent les domaines source/cible ;
  - ids uniques et stables ;
  - chaque nœud/arête a des `sourcePaths` valides pointant dans la fiche ;
  - aucun type/relation prototype non DAPHNE (`PhysicalPerson`, `Participate` nœud, `WITH_ROLE`, `WITH_RANK`, `locatedIn`, etc.) ;
  - résolution des référentiels (`Role`, `Rank`, `Place`, `Moral_entity`, `Domain`, `FactoidType`), y compris alias et non-résolution ;
  - dates (`SIMPLE`, `INTERVAL`, `NEAR`, `BEFORE`, `AFTER`, intervalles ouverts, dates ambiguës) ;
  - règles de fusion `Naissance`, `grades`/`Rank`, reclassement lieu/institution ;
  - diagnostic `unmapped` et `warnings`.
- Tests de régression reprenant les cas clés du prototype `graph-explorer` (rôles, grades, lieux, sources).

### 10.2 Tests API

- Stub HTTP local simulant l’API racine :
  - `200` fiche valide → `200` payload complet ;
  - `404` → `404 FICHE_NOT_FOUND` ;
  - `500`/down → `502 LEGACY_API_NOT_AVAILABLE` ;
  - timeout → `504 LEGACY_API_TIMEOUT` ;
  - réponse non JSON → `502 LEGACY_API_INVALID_RESPONSE` ;
  - référence invalide (`../`, vide, >64, caractères hors motif) → `400 INVALID_REFERENCE` sans appel amont ;
  - `metamodelId` inconnu → `404`.
- Vérifier qu’aucune requête d’écriture n’est émise et qu’aucun fichier de référence n’est modifié.
- Test de cache : mise à jour d’un référentiel (révision +1) → conversion suivante utilise la nouvelle version.

### 10.3 Tests IHM

- Tests de routage : `#/migration`, `#/migration/23693`, conservation des routes existantes.
- Tests de logique DOM simulé : soumission formulaire, validation, états chargement/erreur/succès, rendu arbre, diagnostics, sélection/traçabilité (helper d’index `sourcePaths` → nœuds/arêtes), export JSON.
- Test manuel/automatisé optionnel Playwright : parcours complet sur fixtures + thème sombre + plein écran + responsive.

### 10.4 Critères d’acceptation

1. Depuis `#/migration`, saisir `23693` charge la fiche via l’API racine et affiche le graphe DAPHNE sans accès direct à MongoDB.
2. `#/migration/23693` est directement partageable et recharge le même graphe.
3. Tous les nœuds/arêtes du graphe sont valides vis-à-vis du méta-modèle DAPHNE courant et des référentiels actifs.
4. Cliquer un nœud/arête montre ses propriétés et les chemins JSON source ; cliquer un chemin source met en évidence les éléments liés.
5. Les avertissements et champs non mappés sont listés et cliquables.
6. Les cas d’erreur (référence inconnue, API amont indisponible, référence invalide) sont explicites.
7. Le thème clair/sombre/auto, le plein écran et le responsive fonctionnent.
8. Aucune écriture n’est effectuée ; `npm test`, `npm run typecheck`, `npm run build` passent.

## 11. Lots de réalisation

| Lot | Contenu | Sortie |
|---|---|---|
| P2-L0 | Schémas/types partagés, client API racine, route `GET /migration/fiches/:reference`, config, tests API | Contrat API stable |
| P2-L1 | Graph builder canonique + provenance + validation méta-modèle + résolution référentiels + mappers `reference`, `identity`, `origin`, `curriculum`, `professionalCareer` | Conversion testée sur fixtures |
| P2-L2 | IHM Migration : route, formulaire, arbre source, rendu Cytoscape, légende, plein écran, thème, erreurs | Première vue exploitable |
| P2-L3 | Traçabilité bidirectionnelle, panneau détails/diagnostics/non mappés, exports JSON/PNG | Visualisation complète |
| P2-L4 | Mappers `ecclesiasticalCareer` puis `relationalInsertion`, `politicalCareer`, `travels`, `assets`, `commissions` | Couverture élargie |
| P2-L5 | Mappers `textualProduction`, `bibliography`, finitions, tests E2E, documentation, déploiement | Phase 2 livrée |

## 12. Points à valider avant implémentation

1. **Intégration** : vue dans `graph/metamodel-editor` (recommandée) plutôt qu’évolution du service `graph-explorer` séparé. Le prototype `graph-explorer` reste-t-il en service pendant la phase 2 ?
2. **Identifiant** : « ID » = `reference` Studium (`23693`) acceptée par `GET /prosopography/:reference`. Souhaite-t-on aussi supporter l’`_id` MongoDB (nécessiterait une route supplémentaire dans `api/` ou une résolution dédiée) ?
3. **Alignement canonique DAPHNE** : valider la table de correspondance des relations prototype → relations de `daphne.json` (§6.1), en particulier le rattachement des rôles/grades (`Role`/`Rank` ↔ `Factoid` via `Participate`, `hasRoleIn`) et l’orientation `Main_name`/`Named`.
4. **Périmètre initial** : sections couvertes en P2.0 (`reference`, `identity`, `origin`, `curriculum`, `professionalCareer`, `ecclesiasticalCareer`) vs toutes les sections dès la première livraison.
5. **Rendu graphique** : Cytoscape bundlé localement (réutilisé du prototype) vs SVG maison ; Cytoscape est recommandé pour le zoom/layout/légende.
6. **Nom du référentiel DAPHNE cible** : `daphne` par défaut ; faut-il permettre de choisir un autre méta-modèle compatible ?
