# Studium DataQuality — Extract & DataViz (ticket #21)

Module **totalement autonome** d'introspection du modèle MongoDB de Studium :
il scanne la collection cible, cartographie l'ensemble des chemins et types de
champs, les classe par entité fonctionnelle et expose un dashboard sombre pour
explorer cette cartographie.

## Trois livrables

| Livrable | Où |
|---|---|
| 1. Service d'introspection (CLI) | `bin/extract.js` + `src/scanner.js` |
| 2. Inventaire JSON du modèle | `output/inventory.json` (généré, versionné) |
| 3. Dashboard d'exploration | `src/server.js` + `public/` (vanilla JS, zéro build) |

## Principes

- Runtime **Node LTS** (conteneur `node:lts-alpine`), isolé du reste du
  projet : aucune dépendance aux images api/admin/worker.
- Driver MongoDB officiel `mongodb@6` — compatible serveurs 3.6 → 8.x, donc
  la prod actuelle (MongoDB 4.2) comme une future montée de version.
- Scan en **streaming au curseur** : mémoire bornée quel que soit le volume de
  la collection (_STATS bornées par chemin, valeurs distinctes plafonnées_).
- **Lecture seule** : le module ne fait que `find`/`aggregate($sample)` ; le
  serveur lie `127.0.0.1` par défaut (hormis dans le conteneur).

## Utilisation locale

```sh
npm install
npm run extract -- --uri mongodb://localhost:27017 --db studium
npm run serve          # http://localhost:3100
npm test               # tests unitaires (node:test, sans dépendance)
```

Options de `bin/extract.js` :

| Option | Défaut | Description |
|---|---|---|
| `--uri` | env `MONGODB_URI`/`MONGODB_CONNECTION_STRING` ou `mongodb://localhost:27017` | connexion MongoDB |
| `--db` | env `MONGODB_DB` ou `studium` | base |
| `--collection` | `prosopography` | collection à cartographier |
| `--sample N` | 0 (scan complet) | N documents tirés au hasard (`$sample`) |
| `--exclude a,b` | — | exclure des champs de premier niveau (ex. : `raw`) |
| `--input f` | — | scanner un fichier `.ndjson` ou un **dump BSON** (mongodump) au lieu de MongoDB |
| `--output` | `output/inventory.json` | destination de l'inventaire |
| `--max-depth n` | 15 | garde-fou de récursion |

## Utilisation Docker

```sh
docker build -t studium/dataquality:latest dataquality/

# générer l'inventaire depuis la base du stack studium
docker run --rm --network studium_default \
  -v "$PWD/dataquality/output:/app/output" studium/dataquality:latest \
  bin/extract.js --uri mongodb://studium_mongo:27017

# servir le dashboard
docker run -d --name dataquality --network studium_default \
  -p 127.0.0.1:3100:3100 \
  -v "$PWD/dataquality/output:/app/output" studium/dataquality:latest
```

Variante `docker-compose` (à coller dans le compose du projet si besoin) :

```yaml
  studium_dataquality:
    build: ./dataquality
    environment:
      - MONGODB_URI=mongodb://studium_mongo:27017
    volumes:
      - ./dataquality/output:/app/output
    ports:
      - "127.0.0.1:3100:3100"
    restart: unless-stopped
```

## Ce que cartographie le scanner

- **Chemins** : notation `a.b.c`, et `a.b[]` pour les éléments de tableaux
  (les tableaux d'objets — forme dominante du modèle Studium — sont déroulés
  en nœud `[]` portant les statistiques d'items).
- **Types** : `string`, `number`, `boolean`, `date`, `objectId`, `long`,
  `decimal128`, `binary`, `null`, `object`, `array` — avec distribution en %.
- **Statistiques par chemin** : occurrences, taux de présence (vs documents
  scannés), nuls, longueurs de tableaux (min/max/moyenne/vides), valeurs
  distinctes (bornées), top 10 des valeurs, échantillons.
- **Structures reconnues** (via `src/classifiers.js`) :
  - `ProsopographyInformation` — `{ value, meta?, reference?, comment? }` (forme réelle de la base),
  - `SimpleInformation` — `{ value, certain?, comment?, link?, source? }`,
  - `MetaInformation` — nœud `meta` (dates, names, places, titles, institutions…),
  - `DateInformation` — `{ type, startDate, endDate }`,
  - `RangeInformation` — `{ from, to }`.
- **Catégories fonctionnelles** (mapping dans `src/classifiers.js`, dérivé du
  modèle réel de la base) : `Identifiants & système`, `Identité`,
  `Origines & ancrage parisien`, `Curriculum`, `Carrière ecclésiastique`,
  `Bibliographie & sources`, `Insertion relationnelle`,
  `Carrière professionnelle`, `Carrière politique`, `Production textuelle`,
  `Voyages`, `Biens & patrimoine`, `Commissions`, `Autres activités`,
  `Signe distinctif`, `Oralité`, `Métadonnées de fiche`, `Extras`,
  `Données brutes (import)` — et surtout **`Non catégorisé`**, qui révèle les
  clés apparues hors du modèle documenté (signal DataQuality).
- **Taux de présence** : vs documents pour les champs de premier niveau, vs
  conteneur parent pour les champs imbriqués dans des tableaux (jamais > 100 %).

## Format de `inventory.json`

```jsonc
{
  "meta": { "database": "studium", "collection": "prosopography",
            "scanMode": "full", "documentsScanned": 28993,
            "documentsTotal": 28993, "fieldCount": 312,
            "generatedAt": "…", "durationMs": 18234, "errors": 0, "tool": "…" },
  "categories": [
    { "key": "identity", "label": "Identité", "documentsPresent": 28993,
      "fields": [ { "name": "identity", "path": "identity", "kind": "field",
                    "structure": null, "occurrences": 28993, "occurrenceRate": 100,
                    "types": [{ "type": "object", "count": 28993, "pct": 100 }],
                    "children": [ … "identity.name" → "identity.name[]" → "…[].value" … ] } ] }
  ]
}
```

API du serveur : `GET /api/inventory`, `GET /api/field?path=<chemin>`,
`GET /api/health`. L'UI (thème sombre) propose recherche transversale, filtres
par structure/type, arborescence dépliable et panneau d'analyse par champ.

## Sécurité

- Aucun endpoint de requête arbitraire (leçon de l'audit, point S3).
- Bind `127.0.0.1` hors conteneur ; pas d'auth nécessaire localement, à placer
  derrière un reverse-proxy authentifié si exposition réseau.
- Ne fait aucune écriture en base.

## Limite connue

Les clés MongoDB contenant un `.` littéral créeraient des chemins ambigus ;
aucune presente dans le modele Studium a ce jour (verifie par le scan : categorie
`Non catégorisé`).

## Note sur les volumes Docker

L'`inventory.json` courante est embarquee dans l'image (dashboard demo
immediat, sans base) ; pour suivre un fichier regenere sur l'hote, monter le
**dossier** `output/` en lecture seule (`-v ./dataquality/output:/app/output:ro`)
et non le fichier lui-meme (les mounts de fichiers uniques posent des problemes
d'inodes selon les configurations hote/daemon).
