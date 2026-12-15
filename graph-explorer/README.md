# Studium — explorateur de conversion

Petite application web Node.js qui :

1. charge une fiche prosopographique par sa référence ;
2. affiche ses champs sous forme d'arborescence ;
3. convertit la fiche en graphe DAPHNE et l'affiche avec Cytoscape ;
4. permet de visualiser et modifier les taxonomies de conversion (rôles et grades,
   temporalité, zones, villes et diocèses), y compris leur hiérarchie sous
   forme de nœuds et de relations `SUBCLASS_OF`.

**Itération 3** : les sections `reference`, `identity`, `curriculum`, `origin`
et `professionalCareer` sont chargées, affichées et converties. Les autres
sections seront ajoutées itérativement.

Le projet utilise **Node.js 26 LTS** et n'est pas intégré à l'API historique
(`api/`, Node 8) afin de ne pas perturber l'existant. Il peut être déplacé ou
branché sur l'API plus tard.

> Outil de travail interne : il n'embarque pas d'authentification. En cas de
> déploiement partagé, le placer derrière l'authentification de l'admin ou du
> reverse proxy, et restreindre l'accès MongoDB.

## Démarrage

```bash
cd graph-explorer
npm install
npm start
```

Ouvrir <http://localhost:3010/?reference=487>.

L'application utilise des chemins **relatifs** pour ses ressources et son API :
elle fonctionne donc derrière un préfixe nginx du type
`https://dev.vincentpoupet.fr/proxy/3010/?reference=487`, à condition que le
proxy forwarde `/proxy/3010/` vers `http://127.0.0.1:3010/` (préfixe retiré).

Exemples disponibles sans MongoDB grâce aux fixtures de `graph-explorer/fixtures/` :
`487`, `385`, `1533`, `50875`. Pour une démonstration strictement locale,
mettre `FICHE_SOURCE=fixtures` afin de ne pas attendre une tentative MongoDB.

### Variables d'environnement

Créer `graph-explorer/.env` ou utiliser les variables du shell :

```dotenv
PORT=3010

# Source des fiches : auto | mongo | fixtures
FICHE_SOURCE=auto

# MongoDB (facultatif : en mode auto, les fixtures prennent le relais)
MONGODB_CONNECTION_STRING=mongodb://localhost:27017/studium
MONGODB_DB=studium
MONGODB_COLLECTION=prosopography
MONGO_TIMEOUT_MS=2500

# Répertoire des fixtures JSON (défaut : graph-explorer/fixtures)
# FIXTURES_DIR=./fixtures

# Répertoire alternatif des taxonomies éditables (défaut : src/mapper/resources)
# TAXONOMY_DATA_DIR=./src/mapper/resources
```

Le serveur lit aussi, sans écraser les variables existantes, `graph-explorer/.env`,
`.env` à la racine du dépôt et `api/.env`.

### Journalisation (Docker / Dozzle)

Toutes les traces sont écrites sur la console standard : `debug`/`info` sur
stdout, `warn`/`error` sur stderr. Elles sont donc visibles dans `docker logs`
et Dozzle sans configuration supplémentaire. Format :

```text
2026-12-15T22:46:56.190Z INFO [graph-explorer] Fiche chargée {"reference":"487",...}
```

Le niveau se règle avec `LOG_LEVEL` (`debug`, `info`, `warn`, `error`,
`silent`, défaut `info`). Au démarrage, le serveur journalise la configuration
effective : source des fiches, URL MongoDB masquée, base, collection, fichiers
`.env` lus, origine de `MONGODB_CONNECTION_STRING`/`MONGO_URL` et éventuelles
variables mal nommées (casse incorrecte). Chaque requête API est journalisée
avec son statut et sa durée ; `/api/health` n'apparaît qu'en `debug`.

Pour une fiche introuvable ou une connexion MongoDB en échec, les journaux
précisent la référence, la base/collection interrogée, l'erreur éventuelle et
le repli sur les fixtures. Les mots de passe MongoDB sont masqués.

## Pages et API

| Route | Rôle |
|---|---|
| `GET /` | page de l'explorateur |
| `GET /taxonomies.html` | page de visualisation et d'édition des taxonomies |
| `GET /api/health` | état du serveur, version Node, source |
| `GET /api/fixtures` | liste des fixtures disponibles |
| `GET /api/references/:reference` | charge la fiche et renvoie `reference`, `identity`, `curriculum`, `origin`, `professionalCareer` |
| `POST /api/convert` | convertit `{ "reference": "487" }` en graphe |
| `GET /api/taxonomies` | renvoie les rôles et grades (T3), la temporalité (T10), les zones et les villes, avec leurs nœuds de hiérarchie |
| `GET /api/taxonomies/:key/graph` | renvoie le graphe de hiérarchie d'une taxonomie (`nodes` + `edges` Cytoscape) |
| `PUT /api/taxonomies/:key` | enregistre `roles`, `datingTypes`, `precisions`, `granularities`, `zones` ou `cities` ; `nodes` n'est accepté que pour la hiérarchie T3 |
| `POST /api/taxonomies/reload` | relit les fichiers JSON de taxonomies |

La page Taxonomies est accessible depuis le bouton **Gérer les taxonomies** de
la page principale, ou directement à l'adresse
`https://dev.vincentpoupet.fr/proxy/3010/taxonomies.html`.

Le graphe peut être affiché en plein écran depuis le bouton **Plein écran** du
panneau « Graphe DAPHNE » ; `Échap` (ou un second clic) revient à la page.
Les cases à cocher de la légende, sous le graphe, affichent ou masquent chaque
type de nœud (les relations dont une extrémité est masquée le sont aussi).

Réponse de conversion :

```json
{
  "reference": "487",
  "source": "fixture",
  "graph": {
    "nodes": [{ "data": { "id": "...", "type": "...", "label": "...", "properties": {} } }],
    "edges": [{ "data": { "id": "...", "source": "...", "target": "...", "type": "..." } }],
    "summary": { "nodes": 0, "edges": 0, "by_type": {} },
    "warnings": []
  }
}
```

## Conversion réalisée

### Section `reference`

- `PhysicalPerson` avec `reference`, `mongo_ids`, nom de repli ;
- `Document` « Fiche » (`doc_type: FICHE`) avec `name`, `link`, `source_id` ;
- `DocumentType` `fiche` ;
- `(Document fiche)-[:LinkedTo {link_type: 'fiche de'}]->(PhysicalPerson)` ;
- `(Document fiche)-[:AttachedTo]->(DocumentType fiche)`.

### Section `identity`

- `Name` principal + variantes avec `Main_name` / `Named` ;
- `shortdesc`, `genre` (`M`/`F`), `activityPeriod`, `activityMediane` sur
  `PhysicalPerson` ;
- `datesOfLife` → date de naissance rattachée au `Factoid` canonique unique
  `Naissance` (`factoid:<reference>:naissance`, fusionné avec
  `origin.birthPlace`, D23) et `Factoid` `Décès`, deux `Instant` et
  relations `OccuredAt` / `HasType` ; chaque `OccuredAt` porte son `datingType`
  T10 (`exact`, `approximatif`, `ante`, `post`) ;
- `status` → **non mappé** (ignoré : doublon avec les faits de cursus et de
  carrière), aucun `Factoid` ni `Role` ;
- réification `Participate` : `HAS_PARTICIPATION` / `PARTICIPATES_IN` relient la
  personne au `Factoid` ; le `Role` éventuel est relié directement au `Factoid`
  par `WITH_ROLE`, jamais au nœud `Participate`. Pour `curriculum.grades`, le
  grade (un `Role` T3 du sous-ensemble `grades`) est relié directement au
  `Factoid` par `WITH_RANK`, sans `Role` générique ; aucun type de nœud
  `Grade` distinct n’est créé.

### Section `curriculum` (Cursus)

- `preUniversity` → `Factoid` `Formation préscolaire/universitaire`, `Role`
  T3 `écolier`, lieu et/ou institution (`TookPlaceAt` / `hasRoleIn` / `locatedIn`) ;
- `university` → **non mappé** (ignoré : doublon avec `grades`), aucun
  `Factoid`, `Role`, `Participate`, `MoralEntity`, `Place`, `Time` ni
  avertissement ;
- `grades` → `Factoid` relié directement par `WITH_RANK` au grade (`Role` T3
  extrait du sous-ensemble `roles.grades`), sans `Role` générique ni
  `WITH_ROLE`, `Participate` et lieu d'obtention (`meta.places` ou parenthèses
  telles que « (Paris) ») via `TookPlaceAt` ; aucun `FactoidType` « Grade » ni
  relation `HasType` n'est créé ;
- `universityCollege` → `Factoid` `Collège` + `belongedTo` vers la
  `MoralEntity` du collège ;
- `collegeFundations` → `Factoid` `Fondation de collège`, `Role` `fondateur`
  et `hasRoleIn` vers l'institution fondée ;
- les institutions de cursus (collège, couvent, abbaye) sont localisées par
  `locatedIn` vers le `Place` de la même EI ; le `Factoid` garde son éventuel
  `TookPlaceAt` ;
- comme pour les autres sections, les dates deviennent `OccuredAt` /
  `Time` (T10), les références des `Document` `SOURCE` + `ReferTo`, les
  personnes citées des `Person` + `LinkedTo`, et l'incertitude est portée par
  `certainty` / `problem`.

### Section `origin`

- `birthPlace` → alimente le `Factoid` canonique unique `Naissance` (partagé
  avec `identity.datesOfLife`, D23) : libellé `Naissance`, `description`,
  `original_text`, `certainty`, `notes`/`problem` fusionnés, un seul
  `Participate` et un seul `HasType` ; `Place`/`Zone`, `TookPlaceAt` /
  `TookPlaceIn` et `isLocated` ;
- `diocese` → `Factoid` `Diocèse d'origine`, `Zone` et `TookPlaceIn` ; les lieux
  de naissance sont rattachés au diocèse par `isLocated` ;
- `movesInOutParis` → `Factoid` `Mobilité` ;
- les références bibliographiques produisent des `Document` `SOURCE` et des
  relations `ReferTo`.

### Section `professionalCareer`

- un `Factoid` par entrée et par champ (`professorOrPerceptor`,
  `universityFunction`, `representation`, `kingdowChurchFunction`, etc.) ;
- `Role` T3 extrait en tête de valeur (`maître d'école`, `lecteur`,
  `maître régent`, `précepteur`…) et relié au `Factoid` par `WITH_ROLE` ;
- lieux/zones, institutions (`hasRoleIn` / `hasFunctionIn`), dates (`OccuredAt`),
  personnes citées (`LinkedTo` `discipline` / `mandataire` / `client` /
  `professionnelle`) ;
- désambiguïsation : une valeur de `meta.institutions` qui est en réalité une ville
  connue (`Lyon` dans « Concile de Lyon ») est reclassée en `Place` avec
  `TookPlaceAt`, et signalée par `institution_reclassified_as_place` ;
- sources bibliographiques (`ReferTo`) et `meta.titles` (`LinkedTo`
  `œuvre citée`).

### Temps

- une date `SIMPLE` produit un `Instant` ; une date `INTERVAL` produit un
  `TimeInterval` (`begin`, `finish`) et **un seul** `OccuredAt` ;
- `NEAR`, `BEFORE`, `AFTER` sont résolus par T10 vers `approximatif`, `ante`,
  `post` et portés par `OccuredAt.datingType` ;
- les bornes d’un intervalle conservent leur qualificatif dans
  `beginDatingType` / `finishDatingType` ;
- `granularity` et `precision` valent `year` ;
- un intervalle ouvert donne `open_start` / `open_end` et une clé
  `interval:1252:open` ou `interval:open:1300` ;
- une date non interprétable produit un avertissement `ambiguous_date` sans
  nœud `Time` ;
- `datesOfLife` reste composé de deux `Instant` (D5) et la naissance est un
  seul `Factoid` canonique (D23) ; `datesOfActivity` et `activityMediane`
  restent des attributs du `PhysicalPerson` (D6).

Les nœuds partagés (`DocumentType`, `FactoidType`, `Role`, `Instant`,
`TimeInterval`, `Place`, `Zone`, `MoralEntity`, `Person`, `Document` source)
sont fusionnés dans le payload par leur identifiant stable.

Lorsqu'une fiche utilise un rôle rattaché à une hiérarchie, le graphe inclut
aussi le nœud groupe (`RoleGroup`, …) et l'arc `SUBCLASS_OF` entre la feuille
et son parent. Les groupes sont partagés entre toutes les conversions.

## Page Taxonomies

`/taxonomies.html` permet de visualiser et modifier les listes qui pilotent la
conversion :

- **Rôles et grades (T3)** : ajout, renommage, suppression de termes et gestion
  des alias. Les grades universitaires (ex-T4) sont des termes de T3, rattachés
  au groupe « Université, enseignement et grades », et listés dans le
  sous-ensemble `roles.grades` qui alimente les nœuds `Role` (grade) de la
  conversion.
  Un alias renvoie vers son terme canonique lors de l'extraction d'un rôle ou
  d'un grade. La vue **Hiérarchie** affiche une arborescence textuelle : un
  groupe par section, puis ses termes. Elle permet d'ajouter, renommer,
  réordonner et supprimer des groupes, et de déplacer un terme vers un autre
  groupe via le sélecteur de parent ;
- **Temporalité (T10)** : types de datation, précisions et granularités. Les
  types source `SIMPLE`, `NEAR`, `BEFORE` et `AFTER` doivent toujours rester
  résolubles, directement ou par alias ; `year` doit rester présent dans les
  précisions et granularités ;
- **Zones géographiques** : pays et régions reconnus comme `Zone` ;
- **Villes et diocèses** : noms reconnus comme `Place`, utilisés notamment pour
  reclasser les valeurs de `meta.institutions` qui sont en réalité des lieux.

Fonctionnement :

- recherche instantanée sur les termes et les alias ;
- ajout/suppression de lignes, édition en place ;
- bouton **Annuler** pour revenir au dernier état enregistré ;
- enregistrement par onglet (`Ctrl`/`Cmd` + `S`), avec validation des doublons,
  des collisions d'alias et des chevauchements zone/ville ;
- avertissement avant de quitter la page si des modifications ne sont pas
  enregistrées ;
- **Recharger** relit les fichiers après une édition manuelle sur le disque.

Les données sont stockées dans :

- `src/mapper/resources/taxonomies.json` pour les rôles et grades (T3), la
  temporalité (T10) et les alias ;
- `src/mapper/resources/geo-classification.json` pour les zones, villes et
  diocèses.

Les écritures sont atomiques (fichier temporaire puis renommage) et prennent
effet immédiatement dans le serveur, sans redémarrage.

## Structure

```text
graph-explorer/
├── server.js                 # démarrage HTTP
├── src/
│   ├── app.js                # routes Express
│   ├── config.js             # .env, port, source, Mongo
│   ├── ficheRepository.js    # MongoDB / fixtures
│   └── mapper/
│       ├── graph.js          # point d'entrée de conversion
│       ├── graph-builder.js  # nœuds, relations, avertissements
│       ├── ids.js            # identifiants stables
│       ├── normalize.js      # nettoyage, dates, clés
│       ├── dates.js          # dates structurées et qualificatifs T10
│       ├── taxonomies.js     # résolution T3/T10 depuis les listes éditables
│       ├── taxonomyGraph.js  # nœuds/arcs de hiérarchie (groupes → termes)
│       ├── taxonomyStore.js  # lecture/écriture et validation des taxonomies
│       ├── resources/
│       │   ├── taxonomies.json        # rôles et grades (T3), T10, alias
│       │   ├── universities.json      # T11 : ville → université (non utilisé par le mapping)
│       │   └── geo-classification.json # zones, villes, diocèses
│       ├── factoid.js        # fabrique Factoid / Participate / Time
│       ├── geo.js            # Place, Zone, MoralEntity, locatedIn
│       ├── universities.js   # résolution T11 (conservée, non utilisée par le mapping)
│       ├── persons.js        # Person citée
│       ├── sources.js        # Document source, ReferTo, titres cités
│       ├── reference.js      # section reference
│       ├── identity.js       # section identity
│       ├── curriculum.js     # section curriculum (cursus)
│       ├── origin.js         # section origin
│       └── professional.js   # section professionalCareer
├── public/                   # pages, CSS, JS, Cytoscape
└── test/                     # tests node:test
```

## Tests

```bash
cd graph-explorer
npm test
```

Les tests couvrent les fixtures 487, 385, 1533, 50875, 58754, 12000 et 4925,
les sections `curriculum`, `origin` et `professionalCareer`, les grades et
lieux d'obtention, la relation directe `Factoid → Role(grade)` par
`WITH_RANK` sans nœud `Rank` ni `FactoidType` « Grade », le rattachement direct
des `Role` aux `Factoid`, les
liens `locatedIn`, les qualificatifs T10, les intervalles ouverts, les dates
non interprétables, l'absence de mapping de `identity.status` et de
`curriculum.university`, le déterminisme de la conversion, l'intégrité des arcs
et les routes API en mode fixtures. La page
et l'API des taxonomies sont testées dans un répertoire temporaire
(`TAXONOMY_DATA_DIR`), afin de ne pas modifier les fichiers réels.

## Limites de cette itération

- Seules `reference`, `identity`, `curriculum`, `origin` et
  `professionalCareer` sont affichées et converties.
- Les taxonomies éditables couvrent pour l'instant T3 (rôles et grades), T10
  (temporalité) et la classification géographique. T11
  (`universities.json`) est une liste contrôlée statique, non éditable depuis
  la page Taxonomies et non utilisée par le mapping tant que
  `curriculum.university` est ignoré ; les autres fichiers de la spécification
  (T1, T2, T5–T9) restent à externaliser.
- Les précisions et granularités restent limitées à `year` : les dates jour/mois
  ne sont pas décomposées dans cette itération.
- La classification `Place`/`Zone` repose sur
  `src/mapper/resources/geo-classification.json`, généré depuis `birthplace.json`,
  `dioceses-studium-points.json` et des compléments manuels. Les cas ambigus sont
  signalés au rapport.
- Aucune écriture en base : le graphe est calculé à la volée.
- La source `auto` privilégie MongoDB puis les fixtures ; elle ne signale pas
  d'erreur si MongoDB n'est pas configuré.
- La page Taxonomies n'a pas d'authentification propre : la placer derrière
  l'authentification du reverse proxy et restreindre l'accès en écriture.
