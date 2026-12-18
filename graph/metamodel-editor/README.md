# DAPHNE — Éditeur de méta-modèles

Application locale pour créer, modifier et consulter plusieurs méta-modèles DAPHNE (types de nœuds et types de relations).

- **IHM** : TypeScript + Vite, DOM natif, application monopage, thème clair/sombre (auto par défaut, choix dans l’en-tête).
- **API** : Node.js 26 LTS + Fastify 5, validation JSON Schema + règles métier.
- **Stockage** : un fichier JSON par méta-modèle dans `data/metamodels/<id>.json` (écriture atomique sur disque, sauvegardes avant suppression/remplacement, contrôle de concurrence par `ETag`/`If-Match`).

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

Le méta-modèle DAPHNE initial est fourni dans `data/seed/daphne.json`. Au premier démarrage, si `data/metamodels/` est vide, il est copié sur disque dans `data/metamodels/daphne.json` (27 types de nœuds et 42 types de relations, sans cardinalités).

## Développement

```bash
npm run dev        # API (http://127.0.0.1:3009) + Vite (http://127.0.0.1:5173, proxy /api)
npm test           # tests Vitest (domaine, stockage, API, routing IHM)
npm run typecheck  # vérification TypeScript
npm run build      # build de l'IHM dans web/dist
```

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3009` | Port HTTP. |
| `HOST` | `127.0.0.1` | Interface d'écoute (`0.0.0.0` en conteneur). |
| `METAMODEL_DATA_DIR` | `./data/metamodels` | Répertoire des fichiers JSON (1 méta-modèle = 1 fichier `<id>.json`). |
| `METAMODEL_SEED_FILE` | `./data/seed/daphne.json` | Seed copié si le répertoire de données est vide. |
| `METAMODEL_BACKUP_DIR` | `./data/backups` | Sauvegardes horodatées par méta-modèle. |
| `METAMODEL_BACKUP_KEEP` | `20` | Nombre de sauvegardes conservées par méta-modèle. |
| `LOG_LEVEL` | `info` | Niveau de logs Fastify/pino. |
| `WEB_DIST_DIR` | `./web/dist` | Build statique de l'IHM. |
| `SERVE_STATIC` | `true` | Mettre `false` pour ne servir que l'API. |
| `BASE_PATH` | *(vide)* | Préfixe public d'un reverse proxy (ex. `/proxy/3009`). L'IHM utilise des URLs relatives et fonctionne avec ou sans retrait du préfixe par le proxy. |

## Docker

```bash
docker build -t daphne-metamodel-editor .
docker run --rm -p 3009:3009 \
  -v "$(pwd)/data/metamodels:/app/data/metamodels" \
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
├── shared/          # JSON Schema et types partagés
├── data/
│   ├── seed/        # seed versionné daphne.json
│   ├── metamodels/  # 1 méta-modèle = 1 fichier JSON sur disque
│   └── backups/     # sauvegardes par méta-modèle
├── api/             # Fastify : routes, domaine, stockage fichiers
├── web/             # IHM Vite/TypeScript (src, dist)
└── tests/           # tests Vitest
```
