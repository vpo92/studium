# Studium · Data Quality — Extracteur & Explorateur de champs `*.value`

Extraction des valeurs métier de la base MongoDB `studium` vers une base
analytique locale **DuckDB** (la source n'est jamais modifiée), puis
exploration des champs et de la distribution de leurs valeurs brutes via
une interface **Streamlit**.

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
