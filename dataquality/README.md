# Studium · Data Quality — Extracteur, Explorateur & Atomiseur de champs `*.value`

Extraction des valeurs métier de la base MongoDB `studium` vers une base
analytique locale **DuckDB** (la source n'est jamais modifiée), exploration
des champs via **Streamlit**, puis atomisation des valeurs en entités
typées (`Fait`, `Lieu`, `Moment`, `PersonnePhysique`, `PersonneMorale`,
`Document`) via un pipeline en entonnoir piloté depuis l'interface web.

## Installation

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

> `pymongo==3.13.0` est requis : le serveur MongoDB de Studium est en 4.2
> (wire version 8), non supporté par pymongo ≥ 4.

## 1. Extraction (CLI)

```bash
.venv/bin/python extract.py                  # corpus complet → data/fields.duckdb
.venv/bin/python extract.py --limit 1000     # test sur 1000 fiches
.venv/bin/python extract.py --append         # ajoute aux tables existantes
.venv/bin/python extract.py \
    --mongo-uri mongodb://studium_mongo:27017 --db studium --collection prosopography
```

Comportement :

- **Filtrage** : seules les clés `value` sont conservées (notation
  `identity.status[].value` pour les blocs tableaux) ; les blocs
  `meta.*` / `metadata.*` et le champ `raw` sont ignorés.
- **Agrégation** : chaque occurrence est liée à la `reference` de sa fiche
  (table `occurrences`) ; la table `field_values` dédoublonne les valeurs
  par champ avec nombre d'occurrences et liste complète des `references` ;
  la table `fields` synthétise volume / valeurs uniques / individus liés.
- **Streaming** : curseur Mongo par lots de 500 et écriture par buffers de
  50 000 occurrences (empreinte mémoire faible ; corpus complet ≈ 8 s).
- **Relançable** : par défaut la base est reconstruite (`--append` pour
  consolider sans écraser).

Contenu de `data/fields.duckdb` :

| table            | description                                              |
|------------------|----------------------------------------------------------|
| `occurrences`    | 1 ligne par occurrence : `field`, `value`, `reference`   |
| `field_values`   | valeurs dédoublonnées : `field`, `value`, `occurrences`, `refs` |
| `fields`         | synthèse par champ : volume, valeurs uniques, individus  |
| `extraction_meta`| horodatage et paramètres du dernier run                  |

## 2. Exploration (Streamlit)

```bash
.venv/bin/streamlit run app.py
```

- **Liste des champs** triée par volume décroissant, recherche par
  sous-chaîne, occurrences / valeurs uniques / individus liés.
- **Analyse d'un champ** : KPI (occurrences, valeurs uniques, taux de
  répétition `1 − uniques/occurrences`, individus liés), graphique de
  **Pareto** (barres + courbe de couverture cumulée), tableau **paginé et
  filtrable** des valeurs uniques triées par fréquence ; la sélection
  d'une ligne affiche les `reference` des individus liés (échantillon +
  export CSV complet).

## 3. Atomisation en entités typées

Le découpage des valeurs brutes en entités atomiques suit un **pipeline en
entonnoir**, exécuté par un **worker détaché** (sous-processus, non bloquant
pour l'interface) et piloté depuis l'onglet « 🧩 Atomisation ».

### Étapes

| Passe | Rôle | Résultat |
|-------|------|----------|
| **1 · Règles déterministes** | Découpe d'abord la valeur en **segments d'information** (le manuel §2.5 : « ; » sépare chaque changement d'information), puis par segment : balises natives `%…%`→Moment, `$…$`→PersonnePhysique, `&…&`→Document, `*…`→Lieu, `£…`→PersonneMorale ; chaînage `=` ; incertitude `?` ; nettoyage ponctuation/tabulations ; motifs structurels (`MS. ville, coll. cote, f.…`, `Diocèse de X`, siècles) ; lieux entre parenthèses ou en résidu validés par le **gazetier** de lieux dérivé des valeurs du corpus (`birthPlace`/`diocese`/`university`, statuts et dates exclus — jamais `metadata.*`). Chaque segment produit au moins une entité : **Fait autonome** si atomique (≤ 90 car., ex. « Maître »), **type du champ** si déclaré (identity.name → PersonnePhysique, birthPlace → Lieu), et un **Fait « complément »** porte le texte résiduel des valeurs à marqueurs. Seuls restent sans entité (donc direction clustering/LLM) les segments longs sans structure. Couverture mesurée sur le corpus : **97,0 %** des 384 263 valeurs. | `status='regle'` |
| **2 · Clustering du résidu** | Regroupement des valeurs sans entité par similarité (rapidfuzz + n-grammes hachés), centroïde = valeur la plus fréquente. Le centroïde est alors inscrit dans chaque membre comme **entité extraite de type `Fait`** (`source='cluster'`, libellé = centroïde **nettoyé de sa ponctuation** (« Magister ? » → `Fait · Magister`, le doute restant porté par l'attribut `uncertain` ; le représentant brut identifie toujours le groupe dans `clusters.representative`), fait atomique canonique filtrable/éditable comme Lieu ou Moment. La passe LLM pourra préciser ou remplacer ce Fait. | `status='residu'` + entité `Fait` |
| **3 · LLM (Ollama)** | **Hors périmètre actuel** : seuls les centroïdes sont marqués `llm_status='ready'`, prêts à être envoyés au modèle local, puis propagés aux membres. | — |

### Pilotage depuis l'interface (Streamlit)
- **Déclenchement en un clic** : boutons « Échantillon (200) » ou « Champ
  complet » sur la fiche du champ sélectionné.
- **Asynchrone & non bloquant** : le worker tourne en arrière-plan ; une
  barre de progression (auto-raîchie via `st.fragment`) affiche lignes
  traitées, ratio règles/résidu, nombre de centroïdes et ETA. Boutons
  **Arrêt / Reprendre / Réinitialiser** ; la reprise reprend là où le
  traitement s'est arrêté (idempotent par valeur).

### Tableau avant / après & correction
- Affichage paginé et filtrable (**statut** : règle / résidu / manuel,
  **type d'entité**, recherche plein texte) montrant chaîne brute et badges
  d'entités typées colorés. Le centroïde de chaque résidu est rendu comme
  une pastille **Fait** ordinaire (bordure pointillée = `source='cluster'`),
  donc filtrable via « Type d'entité → Fait » et éditable comme les autres.
- **Édition manuelle** : changer le type ou le libellé, ajouter ou supprimer
  une entité ; l'enregistrement passe la valeur en `status='manuel'`,
  journalise dans `atom_audit`, et — la déduplication étant par
  `(champ, valeur)` — la correction s'applique à **toutes les occurrences**
  et donc à tous les individus liés.

### CLI équivalente (sans l'UI)
```bash
.venv/bin/python atomize.py --field "curriculum.grades[].value" --scope sample
.venv/bin/python atomize.py --field "identity.nameVariant[].value" --scope full
.venv/bin/python atomize.py --job-id 5 --foreground   # (re)exécute un job créé
```

### Persistance (`data/atomisation.sqlite`, mode WAL)
SQLite est utilisé côté atomisation car le worker écrit en arrière-plan
pendant que l'interface lit/édite (DuckDB est mono-écrivain). Tables :
`atom_jobs` (file & progression), `atoms` (une ligne par champ+valeur,
entités & drapeaux en JSON), `clusters` (centroïdes + `llm_status`),
`atom_audit` (historique des corrections manuelles), `gaz_places`
(gazetier des lieux dérivé du corpus, utilisé par la passe 1).
## 4. Transformation par fiche (onglet « 🔀 Transformation »)

Un troisième onglet raisonne **par individu** : on saisit un numéro de
fiche (`reference`) et l'interface affiche, **champ par champ**, la valeur
brute `*.value` et son découpage proposé en entités typées.

- Les valeurs déjà passées par un job d'atomisation affichent le résultat
  **mémorisé** (`atoms`), avec son origine : règles (passe 1), Fait de
  cluster (passe 2) ou **correction manuelle**.
- Les valeurs non encore traitées (champ jamais atomisé, ou absent d'un
  échantillon) sont **pré-calculées à la volée** par le même moteur de
  règles + gazetier : la proposition est donc identique à celle qu'un job
  produirait, sans avoir rien à lancer.
- Une pastille d'origine (📥 job / ⚡ pré-calcul / ✏️ manuel) distingue
  explicitement les deux. Le **filtre de champs** est un sélecteur avec
  auto-complete (`st.multiselect`) sur les champs présents dans la fiche :
  taper quelques caractères propose les noms correspondants, selections
  multiples combinées en OU, sous-chaîne libre acceptée (ex. `identity`),
  vide = tout afficher.

Cet onglet donne ainsi une vue « avant / après » centrée sur une fiche,
complémentaire de la vue statistique par champ des deux premiers onglets.
