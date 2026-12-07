# Studium — explorateur de conversion

Petite application web Node.js qui :

1. charge une fiche prosopographique par sa référence ;
2. affiche ses champs sous forme d'arborescence ;
3. convertit la fiche en graphe DAPHNE et l'affiche avec Cytoscape.

**Itération 2** : les sections `reference`, `identity`, `origin` et
`professionalCareer` sont chargées, affichées et converties. Les autres sections
seront ajoutées itérativement.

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

Exemples disponibles sans MongoDB grâce aux fixtures de `neo4j/` :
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

# Répertoire des fixtures JSON (défaut : ../neo4j)
# FIXTURES_DIR=../neo4j
```

Le serveur lit aussi, sans écraser les variables existantes, `graph-explorer/.env`,
`.env` à la racine du dépôt et `api/.env`.

## Pages et API

| Route | Rôle |
|---|---|
| `GET /` | page de l'explorateur |
| `GET /api/health` | état du serveur, version Node, source |
| `GET /api/fixtures` | liste des fixtures disponibles |
| `GET /api/references/:reference` | charge la fiche et renvoie `reference`, `identity`, `origin`, `professionalCareer` |
| `POST /api/convert` | convertit `{ "reference": "487" }` en graphe |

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
- `datesOfLife` → deux `Factoid` (`Naissance`, `Décès`), deux `Instant` et
  relations `OccuredAt` / `HasType` ;
- `status` → `Factoid` `Statut`, `Participate`, puis `Rank` (T4) ou `Role` (T3)
  si la valeur est reconnue ;
- réification `Participate` :
  `HAS_PARTICIPATION`, `PARTICIPATES_IN`, `WITH_RANK` / `WITH_ROLE`.

### Section `origin`

- `birthPlace` → `Factoid` `Naissance`, `Place`/`Zone`, `TookPlaceAt` /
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
  `maître régent`, `précepteur`…) ;
- lieux/zones, institutions (`hasRoleIn` / `hasFunctionIn`), dates (`OccuredAt`),
  personnes citées (`LinkedTo` `discipline` / `mandataire` / `client` /
  `professionnelle`) ;
- désambiguïsation : une valeur de `meta.institutions` qui est en réalité une ville
  connue (`Lyon` dans « Concile de Lyon ») est reclassée en `Place` avec
  `TookPlaceAt`, et signalée par `institution_reclassified_as_place` ;
- sources bibliographiques (`ReferTo`) et `meta.titles` (`LinkedTo`
  `œuvre citée`).

Les nœuds partagés (`DocumentType`, `FactoidType`, `Rank`, `Role`, `Instant`,
`Place`, `Zone`, `MoralEntity`, `Person`, `Document` source) sont fusionnés dans
le payload par leur identifiant stable.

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
│       ├── taxonomies.js     # T3/T4 (sous-ensemble identity + carrières)
│       ├── factoid.js        # fabrique Factoid / Participate
│       ├── geo.js            # Place, Zone, MoralEntity
│       ├── persons.js        # Person citée
│       ├── sources.js        # Document source, ReferTo, titres cités
│       ├── reference.js      # section reference
│       ├── identity.js       # section identity
│       ├── origin.js         # section origin
│       └── professional.js   # section professionalCareer
├── public/                   # page, CSS, JS, Cytoscape
└── test/                     # tests node:test
```

## Tests

```bash
cd graph-explorer
npm test
```

Les tests couvrent les fixtures 487, 385, 1533 et 50875, les sections
`origin` et `professionalCareer`, le cas d'un statut inconnu, le déterminisme de
la conversion, l'intégrité des arcs et les routes API en mode fixtures.

## Limites de cette itération

- Seules `reference`, `identity`, `origin` et `professionalCareer` sont
  affichées et converties.
- Les taxonomies T3/T4 embarquées sont un sous-ensemble utile à ces sections.
  Elles seront remplacées par les fichiers JSON complets lors de l'extension aux
  autres sections.
- La classification `Place`/`Zone` repose sur
  `src/mapper/resources/geo-classification.json`, généré depuis `birthplace.json`,
  `dioceses-studium-points.json` et des compléments manuels. Les cas ambigus sont
  signalés au rapport.
- Aucune écriture Neo4j : le graphe est calculé à la volée.
- La source `auto` privilégie MongoDB puis les fixtures ; elle ne signale pas
  d'erreur si MongoDB n'est pas configuré.
