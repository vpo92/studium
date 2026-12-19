# DAPHNE — Éditeur de méta-modèles

Application locale pour créer, modifier et consulter plusieurs méta-modèles DAPHNE (types de nœuds et types de relations) et gérer leurs valeurs de référence (lieux, grades/rangs, personnes morales, rôles, domaines, types de factoids).

- **IHM** : TypeScript + Vite, DOM natif, application monopage, thème clair/sombre (auto par défaut, choix dans l’en-tête), onglet **Référentiels**.
- **API** : Node.js 26 LTS + Fastify 5, validation JSON Schema + règles métier.
- **Stockage** : un fichier JSON par méta-modèle dans `data/metamodels/<id>.json` et un fichier JSON par référentiel dans `data/references/<metamodelId>/<listId>.json` (écriture atomique sur disque, sauvegardes, contrôle de concurrence par `ETag`/`If-Match`).

Spécification détaillée : [`../SPEC_TECHNIQUE.md`](../SPEC_TECHNIQUE.md).

## Démarrage

Prérequis : **Node.js 26 LTS** (et npm).

```bash
cd graph/metamodel-editor
npm install
npm run build
npm start
```

L'application est disponible sur <http://127.0.0.1:3009>.

Derrière un reverse proxy (ex. `https://dev.vincentpoupet.fr/proxy/3009/`), l'IHM résout automatiquement ses appels API et ses assets par rapport au préfixe public. Pour laisser l'API accepter également le préfixe non retiré par le proxy, définir `BASE_PATH` :

```bash
HOST=0.0.0.0 PORT=3009 BASE_PATH=/proxy/3009 npm start
```

Le méta-modèle DAPHNE initial est fourni dans `data/seed/daphne.json` (**schemaVersion 2**, 27 types de nœuds, 42 types de relations, 6 référentiels déclarés dans `referenceLists`). Au premier démarrage, s’il n’existe pas, il est copié sur disque dans `data/metamodels/daphne.json`. Les fichiers de référentiels amorces sont dans `data/seed/references/daphne/` et sont copiés dans `data/references/daphne/` (les référentiels déclarés sans fichier reçoivent un fichier vide). Les anciens fichiers de méta-modèle en `schemaVersion: 1` sont migrés automatiquement en `schemaVersion: 2` avec `referenceLists: []`.

Référentiels DAPHNE fournis : `places` (Place, hiérarchique), `ranks` (Rank, hiérarchique), `moral-entities` (Moral_entity, hiérarchique), `roles` (Role, hiérarchique), `domains` (Domain), `factoid-types` (FactoidType), `documents` (Document). Chaque valeur possède un `id` stable, un `label`, et des champs optionnels (`description`, `aliases`, `parentId`, `active`, `externalIds`, `validFrom`, `validTo`, `metadata` JSON libre).

## Développement

```bash
npm run dev        # API (http://127.0.0.1:3009) + Vite (http://127.0.0.1:5173, proxy /api)
npm test           # tests Vitest (domaine, stockage, API, routing IHM)
npm run typecheck  # vérification TypeScript
npm run build      # build de l'IHM dans web/dist
```

## Extraction des référentiels depuis MongoDB

Le script `scripts/extract-reference-lists.ts` parcourt la collection `prosopography` (lecture seule, projection sans `raw`), extrait les lieux (`places`), les personnes morales (`moral-entities`) et les documents (`documents`), normalise/dédoublonne les variantes, puis fusionne le résultat dans les référentiels DAPHNE **via l’API HTTP** (`PUT /api/v1/metamodels/daphne/reference-lists/:listId`) :

- lieux : `origin.birthPlace`, `origin.diocese` et tous les `*.meta.places` ;
- personnes morales : tous les `*.meta.institutions` (le nettoyage éditorial des candidats bruités se fait ensuite dans l’IHM) ;
- documents : tous les tableaux `reference` imbriqués dans les entrées de fiche (hors `reference` racine de fiche et `bibliography.*`), nettoyage des marqueurs FJPG, regroupement par forme normalisée, libellés > 120 caractères tronqués avec citation complète en `description`, identifiants `doc-<slug>-<hash>` stables, métadonnées compactes ;
- libellés d’affichage les plus fréquents, autres variantes en `aliases`, ids slugs ASCII stables ;
- nouveaux items à plat (`parentId: null`), items existants conservés, champs manuels (`label`, `description`, `active`, `parentId`, `externalIds`, `validFrom`, `validTo`) préservés ;
- aucun item supprimé si absent de MongoDB ; ré-exécution idempotente (le timestamp `extractedAt` n’entraîne pas de nouvelle révision si rien d’autre ne change) ;
- métadonnées d’extraction dans `metadata.extraction` (source, occurrences, champs, échantillon de références, date).

Le mode par défaut est un **dry-run** (aucun `PUT`) avec écriture d’un rapport JSON + Markdown dans `data/reports/` (ignoré par git). L’API doit être démarrée pour les deux modes (lecture des référentiels et écriture en mode `--apply`).

```bash
# Dry-run (rapport uniquement)
npm run refs:extract

# Application réelle via l'API (sauvegarde + incrément de révision)
npm run refs:extract:apply -- --metamodel daphne

# Options utiles
npm run refs:extract -- --lists places,moral-entities,documents --limit 100
npm run refs:extract -- --mongo-uri mongodb://studium_mongo:27017/studium --db studium --api-url http://127.0.0.1:3009
```

Variables d’environnement : `MONGODB_CONNECTION_STRING` (prioritaire, comme l’API), `MONGO_URL`, ou `MONGODB_URI` — lus dans l’environnement puis dans `api/.env` / `.env` à la racine / `.env` courant comme le fait l’API. Sans URL configurée, le script détecte automatiquement l’instance accessible parmi les URLs de la stack : `mongodb://studium_mongo:27017/studium` (racine `docker-compose.yml`), `mongodb://mongodb:27017/studium` (`api/docker-compose.yml`), puis `mongodb://localhost:27017/studium` (`api/.env.example` / batch). Autres variables : `MONGODB_DB` (défaut : base de l’URI ou `studium`), `DAPHNE_API_URL` (défaut : `http://127.0.0.1:${PORT:-3009}`), `PROSOPOGRAPHY_COLLECTION` (défaut `prosopography`), `REFERENCE_REPORT_DIR` (défaut `data/reports`). Voir `npm run refs:extract -- --help`. En cas de conflit de révision (`412`), le script relit le référentiel et retente la fusion jusqu’à 3 fois.

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3009` | Port HTTP. |
| `HOST` | `127.0.0.1` | Interface d'écoute (`0.0.0.0` en conteneur). |
| `METAMODEL_DATA_DIR` | `./data/metamodels` | Répertoire des fichiers JSON (1 méta-modèle = 1 fichier `<id>.json`). |
| `METAMODEL_REFERENCES_DIR` | `./data/references` | Répertoire des référentiels (1 référentiel = 1 fichier `<metamodelId>/<listId>.json`). |
| `METAMODEL_SEED_FILE` | `./data/seed/daphne.json` | Seed copié si le répertoire de données est vide. Les seeds de référentiels sont cherchés dans `references/<metamodelId>/` à côté. |
| `METAMODEL_BACKUP_DIR` | `./data/backups` | Sauvegardes horodatées par méta-modèle et par référentiel. |
| `METAMODEL_BACKUP_KEEP` | `20` | Nombre de sauvegardes conservées par méta-modèle. |
| `LOG_LEVEL` | `info` | Niveau de logs Fastify/pino. |
| `WEB_DIST_DIR` | `./web/dist` | Build statique de l'IHM. |
| `SERVE_STATIC` | `true` | Mettre `false` pour ne servir que l'API. |
| `BASE_PATH` | *(vide)* | Préfixe public d'un reverse proxy (ex. `/proxy/3009`). L'IHM utilise des URLs relatives et fonctionne avec ou sans retrait du préfixe par le proxy. |
| `STUDIUM_API_URL` | `http://127.0.0.1:3000` | Base de l'API racine `api/` pour la vue Migration (`{url}/prosopography/:reference`). En stack : `http://studium_api:3000`. |
| `STUDIUM_API_TIMEOUT_MS` | `8000` | Délai maximal de récupération d'une fiche via l'API racine. |

## Visualisation de migration (phase 2)

La vue `#/migration` (lien **Migration** dans la barre latérale) récupère une fiche Studium par sa référence via l’API racine `api/` (`GET {STUDIUM_API_URL}/prosopography/:reference`), la convertit en graphe conforme au méta-modèle DAPHNE courant et l’affiche avec sa fiche source, sa traçabilité et ses diagnostics :

- sections mappées : `reference`/racine, `identity`, `origin`, `curriculum` ;
- API : `GET /api/v1/migration/fiches/:reference?metamodelId=daphne` (lecture seule, aucune écriture en base) ;
- rendu graphique Cytoscape local, thème clair/sombre/auto, plein écran, légende par type, export JSON/PNG ;
- spécification : [`../SPEC_TECHNIQUE_PHASE2.md`](../SPEC_TECHNIQUE_PHASE2.md).

## Docker

### Compose (recommandé)

Images publiées par les actions CI : `ghcr.io/vpo92/studium/metamodel-editor:latest` (GitHub) et `ci.vincentpoupet.fr/vincent/studium/metamodel-editor:latest` (Gitea).

```bash
cd graph/metamodel-editor
docker compose up -d
```

Le service expose le port `3009` et monte les données du dépôt (`./data/metamodels`, `./data/references`, `./data/backups`). Variables utiles (fichier `.env` à côté du compose ou environnement) :

| Variable | Défaut | Rôle |
|---|---|---|
| `HOST_PORT` | `3009` | Port publié sur l'hôte. |
| `BASE_PATH` | `/proxy/3009` | Préfixe public du reverse proxy (vide pour servi à la racine). |
| `METAMODEL_EDITOR_IMAGE` | `ghcr.io/vpo92/studium/metamodel-editor:latest` | Image utilisée (ex. registre Gitea). |
| `METAMODEL_BACKUP_KEEP` | `20` | Nombre de sauvegardes conservées. |
| `LOG_LEVEL` | `info` | Niveau de logs. |

### Build local

```bash
docker build -t daphne-metamodel-editor .
docker run --rm -p 3009:3009 \
  -v "$(pwd)/data/metamodels:/app/data/metamodels" \
  -v "$(pwd)/data/references:/app/data/references" \
  -v "$(pwd)/data/backups:/app/data/backups" \
  daphne-metamodel-editor
```

## API REST

Base : `/api/v1`. Toutes les routes sont scopées par `:metamodelId` et écrivent immédiatement le fichier correspondant sur le disque. Les mutations exigent l'en-tête `If-Match: "<revision>"` (sauf création et import d'un nouveau méta-modèle).

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/health` | Santé de l'API et accès au répertoire de données |
| GET | `/metamodels` | Liste des méta-modèles |
| POST | `/metamodels` | Créer un méta-modèle vide (crée `<id>.json`) |
| GET | `/metamodels/:id` | Document complet (`ETag`) |
| PUT | `/metamodels/:id` | Remplacement complet validé |
| PATCH | `/metamodels/:id` | Modifier `name` / `description` |
| DELETE | `/metamodels/:id` | Sauvegarder puis supprimer le fichier |
| POST | `/metamodels/validate` | Valider un document sans écriture |
| GET | `/metamodels/:id/export` | Télécharger le fichier JSON |
| POST | `/metamodels/import` | Importer un document comme nouveau méta-modèle |
| GET/POST | `/metamodels/:id/node-types` | Lister / créer un type de nœud |
| GET/PATCH/DELETE | `/metamodels/:id/node-types/:typeId` | Lire / modifier / supprimer un type de nœud |
| GET/POST | `/metamodels/:id/relation-types` | Lister / créer un type de relation |
| GET/PATCH/DELETE | `/metamodels/:id/relation-types/:relationId` | Lire / modifier / supprimer un type de relation |
| GET | `/metamodels/:id/reference-lists` | Lister les référentiels déclarés (révision, compteurs) |
| GET | `/metamodels/:id/reference-lists/:listId` | Document complet d’un référentiel (`ETag`) |
| PUT | `/metamodels/:id/reference-lists/:listId` | Remplacer toutes les valeurs d’un référentiel (`If-Match` sur la révision du référentiel, corps jusqu’à 32 Mo) |
| GET | `/metamodels/:id/reference-lists/:listId/items` | Lister les valeurs (`ETag`) |
| POST | `/metamodels/:id/reference-lists/:listId/items` | Créer une valeur (`If-Match` sur la révision du référentiel) |
| GET/PATCH/DELETE | `/metamodels/:id/reference-lists/:listId/items/:itemId` | Lire / modifier / supprimer une valeur |

Un référentiel est déclaré dans le méta-modèle :

```json
"referenceLists": [
  { "id": "places", "label": "Lieux", "nodeTypeId": "Place", "hierarchical": true }
]
```

Le fichier `data/references/<metamodelId>/<listId>.json` contient `schemaVersion`, `id`, `metamodelId`, `nodeTypeId`, `revision`, `updatedAt` et `items`. Les mutations d’une valeur exigent `If-Match: "<revision>"` du référentiel (pas la révision du méta-modèle). Un type de nœud utilisé par un référentiel ne peut pas être supprimé (`NODE_TYPE_IN_USE`). La suppression d’une valeur parente est refusée tant qu’elle a des enfants (`REFERENCE_ITEM_IN_USE`).

Exemple :

```bash
curl http://127.0.0.1:3009/api/v1/metamodels
curl http://127.0.0.1:3009/api/v1/metamodels/daphne

curl -X PATCH http://127.0.0.1:3009/api/v1/metamodels/daphne/relation-types/Participate \
  -H 'Content-Type: application/json' \
  -H 'If-Match: "1"' \
  -d '{"label":"Participate"}'
```

## Arborescence

```text
metamodel-editor/
├── shared/          # JSON Schemas et types partagés
├── scripts/         # Extraction des référentiels depuis MongoDB (npm run refs:extract)
├── data/
│   ├── seed/        # seed versionné daphne.json + seed/references/daphne/*.json
│   ├── metamodels/  # 1 méta-modèle = 1 fichier JSON sur disque
│   ├── references/  # 1 référentiel = 1 fichier <metamodelId>/<listId>.json
│   ├── backups/     # sauvegardes par méta-modèle et par référentiel
│   └── reports/     # rapports d'extraction (ignorés par git)
├── api/             # Fastify : routes, domaine, stockage fichiers
├── web/             # IHM Vite/TypeScript (src, dist)
└── tests/           # tests Vitest
```
