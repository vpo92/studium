# Hiérarchie à deux niveaux de la taxonomie T3 (rôles et grades)

> **Statut** : document d’analyse et d’aide à la lecture. Il ne modifie ni les termes
> canoniques ni leur appartenance à T3. Les listes normatives restent
> `spec/mapping_rules.md` §Q et, pour l’implémentation, `taxonomies.json`.
>
> **Implémentation** : les groupes et termes sont matérialisés en nœuds dans
> `graph-explorer` (`RoleGroup` → `Role` via `SUBCLASS_OF`), visualisables et
> éditables dans la vue **Hiérarchie** textuelle de `/taxonomies.html`.

**Date** : 2026-12-15 · **Sources** : `spec/mapping_rules.md` §Q, `spec/taxonomie_role_extraction.md`, `spec/tech_spec.md` §6, `graph-explorer/src/mapper/resources/taxonomies.json`.

## 1. Inventaire des taxonomies du dossier `spec/`

Le dossier décrit onze taxonomies (`T1`–`T11`). Une taxonomie y est définie comme
une liste de valeurs figées pour un type de donnée : une valeur hors liste est
refusée à l’import (`taxonomy_reject`) et n’est jamais créée comme nouveau terme.

| ID | Domaine | Cible | Cardinalité | Nature | Référence |
|---|---|---|---:|---|---|
| T1 | Parentés | `ConnectedBy.kinship` | 28 | fermée | `mapping_rules.md` §Q T1 |
| T2 | Types de lien | `LinkedTo.link_type` | 25 | fermée | §Q T2 |
| T3 | Rôles, fonctions et grades | `Role.role_description` | 194 | fermée, verrouillée | §Q T3 + `taxonomie_role_extraction.md` |
| T4 | Grades universitaires (historique) | — | 30 | intégrée à T3 (D22) | §Q T3, sous-section « Grades » + rapport §3 |
| T5 | Types de fait | `FactoidType` | 49 | dérivée mécaniquement | §Q T5 |
| T6 | Types de document | `DocumentType` | 21 | fermée | §Q T6 |
| T7 | Genre | `genre` | 2 (`M`, `F`) | fermée | §Q T7 |
| T8 | Certitude | `certainty` | 3 | fermée | §Q T8 |
| T9 | Sous-types techniques | `Incipit.kind`, `Edition.edition_type`, `Language` | 3 / 2 / 20 | fermée | §Q T9 |
| T10 | Temporalité | `datingType`, `precision`, `granularity` | 4 + 6 | éditable et validée | §Q T10, tech_spec §6.1 |
| T11 | Universités | ville → libellé d’institution | liste ouverte contrôlée | versionnée, non éditable en UI | §Q T11, `universities.json` |

Les fichiers d’implémentation sont décrits dans `spec/tech_spec.md` §6.1
(`roles.json`, etc.). Dans l’explorateur, T3 est stockée à plat dans
`taxonomies.json` (`terms`, `aliases` et `nodes`). La hiérarchie ci-dessous est
une **vue de lecture** dérivée de ces listes, pas une nouvelle source de vérité.
La taxonomie T4 n’existe plus comme liste séparée : ses 30 grades sont des
termes de T3 (décision D22), également marqués dans le sous-ensemble
`roles.grades` de `taxonomies.json`. Ce sous-ensemble sert à matérialiser les
grades comme nœuds `Role` (grade) dans le graphe de conversion (`Factoid →
Role(grade)` directement par `WITH_RANK`).

## 2. Modèle de hiérarchie

- **Niveau 1 — groupe** : sphère institutionnelle ou famille de grades, dotée d’un
  code stable (slug ASCII) et d’un libellé français.
- **Niveau 2 — terme canonique** : valeur exacte de T3, en minuscules et au
  singulier, telle qu’importée dans `Role.role_description` (rôle ou grade).
- La hiérarchie est une **partition** : chaque terme appartient à exactement un
  groupe. Les emplois seconds sont signalés en « renvois » (§3.4) et ne créent
  pas de doublon.
- Les alias (latinismes, sigles, variantes orthographiques) restent attachés à
  leur terme canonique : ils ne constituent pas un troisième niveau et ne
  deviennent jamais des nœuds.
- Les sous-familles de grades (statuts généraux, bachelier, licencié, maître,
  docteur) sont **documentaires** : elles ne créent pas de niveau intermédiaire
  dans la hiérarchie. Tous les grades restent des termes du groupe `universite`.
- Aucun nœud `RoleGroup` n’est créé dans Neo4j : la hiérarchie sert à la
  documentation, à la navigation dans l’éditeur et au contrôle qualité.

## 3. T3 — Rôles, fonctions et grades (13 groupes, 194 termes)

| Code | Groupe (niveau 1) | Termes |
|---|---|---:|
| `universite` | Université, enseignement et grades | 52 |
| `clerge-seculier` | Clergé séculier et cura animarum | 15 |
| `cathedrale` | Dignités cathédrales et chapitres | 16 |
| `episcopat-curie` | Épiscopat, papauté et curie | 16 |
| `ordres-reguliers` | Ordres réguliers et vie monastique | 27 |
| `justice-droit` | Justice, droit et notariat | 12 |
| `administration-royale` | Administration et dignités royales ou princières | 21 |
| `administration-urbaine` | Administration urbaine et locale | 3 |
| `representation` | Représentation, diplomatie et commissions | 11 |
| `medecine` | Médecine et santé | 4 |
| `livre-ecrit` | Métiers du livre et de l'écrit | 6 |
| `commerce-artisanat` | Commerce, artisanat et production | 8 |
| `etats-de-vie` | États de vie et vocations | 3 |
| | **Total** | **194** |

### 3.1 Groupes et termes

#### `universite` — Université, enseignement et grades (52 termes)

Grades, fonctions et statuts propres au monde universitaire et scolaire.

**Fonctions et statuts universitaires (22 termes)**

| Termes canoniques | | |
|---|---|---|
| `lecteur` | `candidat` | `maître régent` |
| `recteur` | `procureur` | `écolâtre` |
| `écolier` | `professeur` | `auditeur` |
| `référendaire` | `régent` | `examinateur` |
| `coursier` | `maître d'école` | `précepteur` |
| `enseignant` | `fellow` | `socius` |
| `conservateur` | `chef de nation` | `boursier` |
| `pupille` |  |  |

**Grades universitaires (30 termes)**

| Termes canoniques | | |
|---|---|---|
| `étudiant` | `suppôt` | `gradué` |
| `bachelier` | `bachelier ès arts` | `bachelier biblique` |
| `bachelier formé` | `bachelier sententiaire` | `bachelier curseur` |
| `bachelier en théologie` | `bachelier en décret` | `bachelier ès lois` |
| `bachelier in utroque iure` | `licencié` | `licencié ès arts` |
| `licencié en théologie` | `licencié décret` | `licencié ès lois` |
| `licencié in utroque iure` | `maître` | `maître ès arts` |
| `maître en théologie` | `docteur` | `docteur ès arts` |
| `docteur en théologie` | `docteur en décret` | `docteur régent` |
| `docteur en médecine` | `docteur ès lois` | `docteur in utroque iure` |

Les grades se répartissent en cinq sous-familles documentaires, sans niveau
hiérarchique supplémentaire :

| Sous-famille | Termes |
|---|---:|
| Statuts universitaires généraux | 3 |
| Bachelier | 10 |
| Licencié | 6 |
| Maître | 3 |
| Docteur | 8 |

#### `clerge-seculier` — Clergé séculier et cura animarum (15 termes)

Ordres mineurs, prêtrise, offices paroissiaux et état clérical.

| Termes canoniques | | |
|---|---|---|
| `clerc` | `prêtre` | `curé` |
| `chapelain` | `vicaire` | `vicaire général` |
| `sous-diacre` | `diacre` | `acolyte` |
| `tonsuré` | `confesseur` | `pénitencier` |
| `aumônier` | `prédicateur` | `bénéficier` |

#### `cathedrale` — Dignités cathédrales et chapitres (16 termes)

Offices du chapitre cathédral ou collégial (dignités, chantre, fabrique).

| Termes canoniques | | |
|---|---|---|
| `chanoine` | `chanoine prébendé` | `chanoine régulier` |
| `chanoine augustin` | `archidiacre` | `archiprêtre` |
| `doyen` | `doyen rural` | `chantre` |
| `sous-chantre` | `préchantre` | `trésorier` |
| `chevecier` | `camérier` | `sacriste` |
| `bedeau` |  |  |

#### `episcopat-curie` — Épiscopat, papauté et curie (16 termes)

Dignités épiscopales, pontificales et offices de la curie romaine.

| Termes canoniques | | |
|---|---|---|
| `évêque` | `archevêque` | `cardinal` |
| `cardinal-prêtre` | `cardinal-évêque` | `cardinal-diacre` |
| `légat` | `nonce` | `patriarche` |
| `pape` | `protonotaire` | `abréviateur` |
| `collecteur` | `sous-collecteur` | `familier` |
| `official` |  |  |

#### `ordres-reguliers` — Ordres réguliers et vie monastique (27 termes)

Rôles conventuels, obédiences et charges des ordres religieux.

| Termes canoniques | | |
|---|---|---|
| `frère` | `frère dominicain` | `frère franciscain` |
| `frère augustin` | `frère carme` | `moine` |
| `moine bénédictin` | `moine clunisien` | `moine cistercien` |
| `religieux` | `convers` | `abbé` |
| `abbesse` | `prieur` | `prieur provincial` |
| `prieur général` | `grand-prieur` | `sous-prieur` |
| `gardien` | `custode` | `questeur` |
| `définiteur` | `provincial` | `ministre` |
| `maître général` | `visiteur` | `inquisiteur` |

#### `justice-droit` — Justice, droit et notariat (12 termes)

Offices judiciaires, praticiens du droit et auxiliaires de l'écrit juridique.

| Termes canoniques | | |
|---|---|---|
| `avocat` | `juriste` | `juge` |
| `promoteur` | `lieutenant` | `assesseur` |
| `arbitre` | `conseiller-clerc` | `conseiller-lai` |
| `tabellion` | `notaire` | `témoin` |

#### `administration-royale` — Administration et dignités royales ou princières (21 termes)

Offices de cour, finances, gouvernement et représentation du prince.

| Termes canoniques | | |
|---|---|---|
| `roi` | `reine` | `duc` |
| `comte` | `conseiller` | `secrétaire` |
| `chancelier` | `vice-chancelier` | `chambellan` |
| `argentier` | `bailli` | `sénéchal` |
| `prévôt` | `receveur` | `sergent` |
| `garde` | `scelleur` | `administrateur` |
| `gouverneur` | `proviseur` | `mandataire` |

#### `administration-urbaine` — Administration urbaine et locale (3 termes)

Institutions consulaires et municipales.

| Termes canoniques | | |
|---|---|---|
| `consul` | `échevin` | `jurat` |

#### `representation` — Représentation, diplomatie et commissions (11 termes)

Mandats, ambassades, commissions et relations d'influence ou de fondation.

| Termes canoniques | | |
|---|---|---|
| `ambassadeur` | `envoyé` | `représentant` |
| `délégué` | `commissaire` | `membre` |
| `missionnaire` | `protecteur` | `protégé` |
| `fondateur` | `député` |  |

#### `medecine` — Médecine et santé (4 termes)

Practiciens et auxiliaires de santé.

| Termes canoniques | | |
|---|---|---|
| `médecin` | `chirurgien` | `barbier` |
| `apothicaire` |  |  |

#### `livre-ecrit` — Métiers du livre et de l'écrit (6 termes)

Production, diffusion et conservation de l'écrit.

| Termes canoniques | | |
|---|---|---|
| `libraire` | `parcheminier` | `enlumineur` |
| `imprimeur` | `écrivain` | `scribe` |

#### `commerce-artisanat` — Commerce, artisanat et production (8 termes)

Activités marchandes et métiers de transformation.

| Termes canoniques | | |
|---|---|---|
| `marchand` | `changeur` | `drapier` |
| `orfèvre` | `boucher` | `tisserand` |
| `verrier` | `horloger` |  |

#### `etats-de-vie` — États de vie et vocations (3 termes)

Statuts personnels et vocations : laïcat, croisade, pèlerinage.

| Termes canoniques | | |
|---|---|---|
| `laïc` | `croisé` | `pèlerin` |

### 3.2 Axe secondaire faculté (index des grades, non hiérarchie)

Pour la recherche et le contrôle, les grades peuvent être indexés par faculté.
Un terme peut apparaître dans plusieurs lignes de cet index ; ce n’est **pas**
une seconde hiérarchie et cela ne change pas son groupe principal `universite`.

| Faculté / mention | Termes |
|---|---|
| Sans faculté explicite | `étudiant` · `suppôt` · `gradué` · `bachelier` · `licencié` · `maître` · `docteur` |
| Arts | `bachelier ès arts` · `licencié ès arts` · `maître ès arts` · `docteur ès arts` |
| Théologie | `bachelier en théologie` · `bachelier biblique` · `bachelier formé` · `bachelier sententiaire` · `bachelier curseur` · `licencié en théologie` · `maître en théologie` · `docteur en théologie` |
| Décret / droit canon | `bachelier en décret` · `licencié décret` · `docteur en décret` |
| Lois / droit civil | `bachelier ès lois` · `licencié ès lois` · `docteur ès lois` |
| Droit canon et civil (`in utroque iure`) | `bachelier in utroque iure` · `licencié in utroque iure` · `docteur in utroque iure` |
| Médecine | `docteur en médecine` |
| Statut d’enseignement, toutes facultés | `docteur régent` |

Les positions de `bachelier curseur`, `bachelier sententiaire` et
`bachelier formé` dans le cursus théologique sont à confirmer sur le manuel ;
elles restent classées dans la sous-famille documentaire `bachelier`.

### 3.3 Sigles et variantes (alias de T3)

| Forme source | Terme canonique (niveau 2) |
|---|---|
| `B.A` | `bachelier ès arts` |
| `M.A`, `MAG`, `magister` | `maître ès arts` |
| `L.A` | `licencié ès arts` |
| `B.T` | `bachelier en théologie` |
| `L.T` | `licencié en théologie` |
| `B.D` | `bachelier en décret` |
| `B.CN.L` | `bachelier` (droit canon) |
| `É.CN.L` | `licencié` (droit canon) |
| « Maître en arts », « maîtrise ès arts » | `maître ès arts` |
| « Docteur en sainte théologie » | `docteur en théologie` |
| « bachelier=biblique » | `bachelier biblique` |
| « bachelier-formé » | `bachelier formé` |

Les alias effectivement stockés dans `taxonomies.json` sont ceux de l’ancienne
T4 (14 entrées) : `maitre arts`, `maitre en arts`, `maitrise es arts`,
`maitrise arts`, `baccalaureat es arts`, `licence es arts`, `bachelier=biblique`,
`bachelier biblique en theologie`, `bachelier=forme`,
`bachelier forme en theologie`, `docteur en sainte theologie`, `docteur es arts`,
`docteur es lois`, `docteur en medecine`.

### 3.4 Renvois des termes polysémiques

Ces termes ont un sens secondaire fréquent dans le corpus. Le groupe indiqué
reste leur **classement principal** ; le renvoi documente l’autre usage sans
dupliquer l’entrée.

| Groupe principal | Terme(s) | Renvoi / autre usage |
|---|---|---|
| `universite` | auditeur | episcopat-curie (auditeur de Rote), justice-droit |
| `universite` | candidat | bénéfices ecclésiastiques |
| `universite` | conservateur | livre-ecrit (bibliothèque) |
| `universite` | procureur | justice-droit (procureur) |
| `universite` | socius | ordres-reguliers (socius d’un général) |
| `etats-de-vie` | laïc | clerge-seculier (statut ecclésiastique) |
| `cathedrale` | doyen | universite (doyen de faculté) |
| `cathedrale` | trésorier | administration-royale (trésorier de France) |
| `episcopat-curie` | familier | service domestique / relations personnelles |
| `episcopat-curie` | official | justice-droit (officialité) |
| `ordres-reguliers` | ministre | administration-royale (ministre du roi) |
| `ordres-reguliers` | visiteur | administration-royale (visiteur royal) |
| `justice-droit` | conseiller-clerc / conseiller-lai | administration-royale (conseil du roi) |
| `justice-droit` | lieutenant | administration-royale (lieutenance) |
| `justice-droit` | notaire | universite (notaire de l’Université) |
| `justice-droit` | témoin | universite / representation (témoin d’acte) |
| `administration-royale` | chancelier | universite (chancelier) |
| `administration-royale` | conseiller | justice-droit (conseil judiciaire) |
| `administration-royale` | receveur | universite (receveur) |
| `representation` | député | universite (député de nation) |
| `representation` | fondateur | universite / ordres-reguliers (fondation de collège, d’ordre) |
| `representation` | protecteur / protégé | relations de service et de clientèle |

## 4. Intégration des grades (décision D22)

Les 30 grades de l’ancienne T4 sont fusionnés dans T3 et rattachés au groupe
existant `universite`, renommé « Université, enseignement et grades »
(52 termes). Il n’existe plus :

- de taxonomie `ranks` ni de fichier `ranks.json` ;
- de nœuds `RankGroup` ni de taxonomie graphique `ranks` dans l’éditeur ;
- de résolveur T4 séparé dans l’éditeur.

Les grades restent des termes de T3, mais sont marqués dans le sous-ensemble
`roles.grades` de `taxonomies.json` et résolus par `resolveGradeFromText` pour
`curriculum.grades`. Dans le graphe de conversion, ce champ produit un
`Factoid` « Grade » relié directement au `Role` T3 (grade) par `WITH_RANK`.
Aucun type de nœud distinct « grade » n’est créé, aucun `Role` générique
`enseignant` n’est utilisé, et les autres champs continuent de produire des
`Role` reliés au `Factoid` par `WITH_ROLE`. Les
grades restent documentés ci-dessus en sous-familles de progression, mais ces
sous-familles ne sont pas des groupes de la hiérarchie et ne peuvent pas être
utilisées comme valeurs importables.

## 5. Forme JSON

Le chargement (`buildMap`) utilise `terms` et `aliases` ; la hiérarchie est
portée par `nodes` et `grades` marque le sous-ensemble des grades matérialisés
comme `Role` (grade) dans le graphe de conversion. Forme actuelle :

```json
{
  "roles": {
    "label": "Rôles et grades (T3)",
    "terms": ["…"],
    "grades": ["…"],
    "aliases": {"…": "…"},
    "nodes": [
      {
        "id": "group:universite",
        "label": "Université, enseignement et grades",
        "level": "group",
        "description": "Grades, fonctions et statuts propres au monde universitaire et scolaire.",
        "parent": null,
        "order": 1
      },
      {
        "id": "term:lecteur",
        "label": "lecteur",
        "level": "term",
        "parent": "group:universite",
        "order": 1
      }
    ]
  }
}
```

Contraintes de validation : `nodes` forme une partition exacte de `terms`
(aucun terme manquant, aucun doublon), chaque terme référence un groupe connu,
et les alias doivent pointer vers un terme présent dans `terms`.

## 6. Contrôles de couverture et points d’attention

### 6.1 Couverture

- T3 : 194 termes classés / 194, 13 groupes, aucun doublon.
- Groupe `universite` : 52 termes classés / 52, dont 22 fonctions et statuts
  universitaires et 30 grades.
- Sous-familles documentaires des grades : 3 + 10 + 6 + 3 + 8 = 30.
- Sous-ensemble `roles.grades` : 30 termes, tous présents dans `roles.terms`.
- Les listes de référence utilisées sont celles de `taxonomies.json`, qui
  reprennent les termes canoniques de `mapping_rules.md` §Q.
- Les 14 alias de grades ne sont pas comptés comme termes ; ils restent
  rattachés à un terme canonique de T3.

### 6.2 Écarts et ambiguïtés relevés

1. **Cardinalité T3.** §Q T3 annonce une liste d’environ 194 termes après
   réintégration des grades ; la liste énumérée et `taxonomies.json` en
   contiennent exactement 194. Toute évolution passe par une PR sur la liste
   canonique et sur la hiérarchie.
2. **Variantes de grades non aliasées.** Le rapport §3 observe `licencié in
   utroque jure`, `docteur in utroque jure`, `bachelier in utroque`,
   `étudiant ès arts`, `étudiant ès lois`, `licence`, `maître (lat.)`,
   `é.cn.l`, `bachelier cn.l` ; ces formes ne figurent pas toutes dans les
   alias de `taxonomies.json`. Les ajouter comme alias (sans créer de nouveau
   terme) éviterait des rejets injustifiés.
3. **Grades et rôles homonymes.** `maître`, `bachelier`, `licencié`, `docteur`
   sont des grades dans `curriculum.grades` ; `maître régent`, `maître d’école`,
   `écolier` et `maître général` restent des rôles distincts. `docteur régent`
   est un grade de la sous-famille `docteur`.
4. **Polysémie.** `doyen`, `trésorier`, `chancelier`, `receveur`, `ministre`,
   `official`, `notaire` et `procureur` dépendent du contexte de la fiche. Le
   mapping les normalise déjà par lemme ; la hiérarchie ne doit pas servir à
   réaffecter automatiquement un terme, seulement à documenter le renvoi.
5. **Termes T3 sans occurrence chiffrée** (`abbesse`, `grand-prieur`,
   `tonsuré`, `bénéficier`, `convers`, `custode`, `questeur`, `pape`, `reine`,
   `comte`, etc.) : ils figurent dans la liste canonique sans poids corpus
   documenté dans §Q. Leur présence dans la hiérarchie ne vaut pas autorisation
   d’import tant que T3 reste verrouillée : toute évolution passe par une PR
   sur la liste canonique.
6. **Sens de la hiérarchie.** Elle ne crée pas de relation `subClassOf` ni de
   nœud intermédiaire dans le graphe. Le rôle ou le grade importé reste la
   feuille ; les groupes sont des métadonnées de documentation et d’édition.
7. **Grades sans rôle générique.** Dans le graphe de conversion, chaque grade
   de `curriculum.grades` est matérialisé en `Role` (grade) relié directement au
   `Factoid` par `WITH_RANK` ; aucun `Role` générique `enseignant` n’est créé et
   aucun rapprochement automatique n’est fait avec un rôle plus spécifique
   (`lecteur`, `maître régent`, etc.).

## 7. Récapitulatif

| Taxonomie | Groupes | Termes |
|---|---:|---:|
| T3 — rôles, fonctions et grades | 13 | 194 |
| dont groupe `universite` | 1 | 52 (22 fonctions + 30 grades) |

La hiérarchie T3 est une partition complète de la liste canonique actuelle.
Toute modification d’un terme (ajout, retrait, renommage) doit mettre à jour le
groupe correspondant et revalider les contrôles du §6.1.
