# Studium DataQuality — Extract & DataViz (ticket #21)

Module **totalement autonome** d'introspection du modèle MongoDB de Studium :
il scanne la collection cible, cartographie l'ensemble des chemins et types de
champs, les classe par entité fonctionnelle et expose un dashboard sombre pour
explorer cette cartographie.

## Quatre livrables

| Livrable | Où |
|---|---|
| 1. Service d'introspection (CLI) | `bin/extract.js` + `src/scanner.js` |
| 2. Inventaire JSON du modèle | `output/inventory.json` (généré, versionné) |
| 3. Dashboard d'exploration | `src/server.js` + `public/` (vanilla JS, zéro build) |
| 4. Modèle cible par champ | `src/target.js` + `bin/build-target.js` → `output/target-model.json` + [`docs/mode-operatoire-modele-cible.md`](docs/mode-operatoire-modele-cible.md) |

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
npm run target         # dérive output/target-model.json de l'inventaire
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
| `--values-dir d` | `output/values/` | répertoire des tables de fréquences par chemin |
| `--values-limit n` | 200000 | valeurs distinctes mémorisées par chemin (au-delà : compteur « approximatif ») |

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
  distinctes (jusqu'à 200 000 par chemin), top 10 dans l'inventaire et **table
  de fréquences complète** exportée par chemin vers `output/values/`.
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
`GET /api/health`, plus pour la page Analyse :

- `GET /api/field/values?path=&q=&offset=&limit=` — table de fréquences
  complète des valeurs distinctes d'un champ (paginée, filtrable par `q`) ;
- `GET /api/field/analysis?path=&groups=` — synthèse de qualité : valeurs
  distinctes **brutes → après nettoyage → après rapprochement** (pourcentage
  de réduction) et propositions de regroupement des valeurs similaires ;
- `GET /api/target` — modèle cible complet (typologie, stats, fiche par chemin) ;
- `GET /api/target/values?type=<cible>&q=&onlyVariants=&offset=&limit=` —
  toutes les valeurs identifiées en cible pour un type (agrégat des tables de
  fréquences de tous les champs portant ce type, fusionnées entre champs) ;
- `GET /api/field/target?path=` — fiche de modélisation cible d'un champ
  (type, sort, statut, règle appliquée, signals) + gabarit du type ;
- `PUT /api/field/target` / `DELETE /api/field/target?path=` — édition /
  rétablissement de la fiche cible d'un champ (voir « Page de paramétrage »).

L'UI (thème sombre) propose recherche transversale, filtres par structure/type,
arborescence dépliable et panneau d'analyse par champ incluant la section
**« Valeurs & rapprochements »** (liste complète filtrable + regroupements).

## Analyse des valeurs (page Analyse)

Pour tout champ porteur de valeurs scalaires (ex. `origin.birthPlace[].value`) :

1. **Nettoyage** : minuscules, accents supprimés, toute ponctuation/symbole
   remplacée par une espace, espaces réduites — « Normandie ? », « Normandie ; »
   et « Normandie. » rejoignent « normandie ».
2. **Rapprochement** : fusion supplémentaire quand deux formes nettoyées ont
   les mêmes mots dans un ordre différent — « Chartres, France » ≈ « France,
   Chartres ».
3. **Mesure** : distinctes brutes, distinctes après nettoyage, distinctes après
   rapprochement, taux de réduction, regroupements proposés. La **forme
   proposée** (canonique) est la variante la plus fréquente amputée de toute
   ponctuation (casse et accents conservés) — « Normandie ? » → « Normandie »,
   « Île-de-France (Paris) ; » → « Île de France Paris ».

Exemple réel sur 28 957 notices : `origin.birthPlace[].value` compte **3 674
valeurs distinctes brutes**, ramenées à **2 479 après nettoyage +
rapprochement (−32,5 %)**, avec **522 regroupements proposés** (ex. 9 variantes
de « Normandie » totalisant 2 013 occurrences).

Les tables de fréquences sont écrites par l'extraction dans `output/values/`
(non versionnées, régénérables) ; le serveur lit et met en cache ces fichiers.
Sans export, les endpoints répondent 404 avec la conduite à tenir.

### Restitution dans le modèle cible

Quand le champ est typé `lieu` dans le modèle cible (`npm run target` au
préalable), ** chaque regroupement est restitué dans la structure cible
« Pays / Région / Ville »** plutôt qu'en chaîne plate : la forme canonique est
décomposée via un **référentiel amorce** (`src/mapping.js`, ~250 entrées
pays/régions/villes calées sur les formes fréquentes du corpus) puis affichée
avec les niveaux colorés (`France / Normandie`, `Italie / Toscane / Florence`).

- **Pays implicite déduit** : une région seule (« Normandie ») est remontée à
  son pays (`France / Normandie`) ; une principauté (« Flandre ») n'invente pas
  de pays moderne (`comté de Flandre / Flandre`).
- **Écarts signalés, jamais effacés** : si la source rattache une ville à une
  région que le référentiel conteste (`Bourgogne Sens` — Sens est en
  Île-de-France), l'assertion de la source reste affichée et l'écart est
  signalé en ambre (nourrit la revue de l'étape 4).
- **File d'enrichissement visible** : un toponyme hors référentiel ressort en
  puce « + ? terme » (groupe partiellement cartographié) ou en badge « non
  cartographié » (aucune composante reconnue) — ce sont les entrées à ajouter
  à `src/mapping.js`.
- Les autres types cibles (`date`, `vocabulaire`…) restent pour l'instant en
  rendu brut ; seul `lieu` a une restitution structurée.

## Modèle cible (`npm run target`)

Pour chaque chemin, une fiche de modélisation cible est dérivée par règles
(document et procédure complets dans
[`docs/mode-operatoire-modele-cible.md`](docs/mode-operatoire-modele-cible.md)) :

- **typologie fermée** de 15 types sémantiques (`src/target.js`), chaque type
  portant un gabarit : structure, référentiel d'autorité, normalisation,
  validation. Ex. `origin.birthPlace[].value` → type `lieu` →
  `{ pays, région, ville, uri }` « Pays/Région/Ville », GeoNames ;
- **règles ordonnées** R1 (système) → R2 (satellites `.meta.*`) → R3
  (comment/reference/mainTitle…) → R4 (dictionnaire des ~90 conteneurs
  métier du `.value`) → R5 (repli « à arbitrer ») ; règle tracée dans chaque
  fiche, donc toute dérive est auditable et reproductible ;
- **sorts de migration** : conserver / transformer / restructurer (extraire
  les marqueurs inline `$personne$`, `%date%`, `&titre&` — signature des
  récits narratifs stockés dans des champs typés) / fusionner / abandonner ;
- sortie : 3 268 feuilles typées, 4 102 conteneurs agrégés, 80 fiches
  signalées **à arbitrer** (conteneurs ambigus, chemins hors modèle).

Dans le dashboard : badge `→ type` sur chaque nœud de l'arbre (avec ✎ si la
fiche est éditée à la main), filtre **Types cible** (dont « ⚠ à arbitrer ») et
fiche complète (structure, référentiel, normalisation, validation, signaux,
règle appliquée) dans le panneau d'analyse.

### Page de paramétrage d'un champ (⚙)

Chaque fiche cible est **éditable** depuis le panneau d'analyse (bouton
« ⚙ Paramétrer ») : type cible, sort de migration, statut
(proposé / à arbitrer / **validé**), cardinalité et note de modélisation.

- Les éditions sont stockées dans **`output/target-overrides.json`** (un dictionnaire
  `chemin → patch`), **jamais** dans `target-model.json` : la dérivation par règles
  reste intacte et rejouable. Le modèle servi fusionne base + overrides à la volée.
- Une fiche éditée porte `edited: true` (badge ✎, puce compteur dans l'en-tête).
- **« Rétablir la règle »** supprime l'override du champ : on revient exactement à la
  fiche dérivée, même après régénération.
- `npm run target` réapplique les overrides à l'export (l'artefact écrit contient
  `fields` fusionnés + `base` pur, d'où un `git diff` lisible des deux fichiers).
- Deux façons de corriger, selon la portée : **l'UI** pour un champ isolé (override),
  **`src/target.js`** quand la décision vaut pour toute une famille de champs
  (dictionnaire des conteneurs) — le `git diff` de l'un ou l'autre fait office de
  revue.

Endpoints : `PUT /api/field/target` (corps `{path, type?, sort?, status?,
cardinalite?, note?}`), `DELETE /api/field/target?path=` (rétablir la règle).

## Onglet « Valeurs cibles »

Un onglet **→ Valeurs cibles** ouvre une modale qui répond à la question
« qu'est-ce que le modèle cible retient comme valeurs pour tel type ? » :

- **sélecteur de type cible** (lieu, personne, œuvre…) trié par nombre de champs,
  pré-rempli par `output/target-model.json` ;
- pour le type choisi, le serveur **agrège les tables de fréquences de tous les
  champs portant ce type** (`aggregateValues` dans `src/analysis.js`) : une même
  valeur vue dans plusieurs champs ne ressort qu'**une fois**, compteurs cumulés ;
- chaque **valeur cible** est affichée avec ses **variantes** (nettoyage
  ponctuation/casse/accents + ordre des mots ignoré, exactement comme la modale
  d'analyse), la forme brute retenue, les écarts source/référentiel et les
  **champs d'origine** (cliquables → ouvrent l'analyse du champ) ;
- le type `lieu` bénéficie de la **restitution « Pays / Région / Ville »** ;
  les autres types restent en rendu brut ;
- recherche plein texte (`q`), filtre « avec variantes uniquement », pagination.

L'agrégat complet par type est **mis en cache** côté serveur (invalidé quand
`inventory.json` ou le modèle cible change) ; `?refresh=1` force le recalcul.

## Sécurité

- Aucun endpoint de requête arbitraire (leçon de l'audit, point S3).
- Bind `127.0.0.1` hors conteneur ; pas d'auth nécessaire localement, à placer
  derrière un reverse-proxy authentifié si exposition réseau.
- **Aucune écriture en base MongoDB** : le seul fichier écrit par le serveur est
  `output/target-overrides.json` (éditions des fiches cibles), borné et atomique
  (`PUT` validé par `sanitizeTargetPatch`, payload ≤ 16 ko).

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
