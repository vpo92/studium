# Hiérarchie à deux niveaux des taxonomies T3 (rôles) et T4 (grades)

> **Statut** : document d'analyse et d'aide à la lecture. Il ne modifie ni les termes
> canoniques ni l'appartenance d'un terme à T3 ou T4. Les listes normatives restent
> `spec/mapping_rules.md` §Q et, pour l'implémentation, `taxonomies.json`.
>
> **Implémentation** : les groupes et termes sont matérialisés en nœuds dans
> `graph-explorer` (`RoleGroup`/`RankGroup` → `Role`/`Rank` via `SUBCLASS_OF`),
> visualisables et éditables dans la vue **Hiérarchie** textuelle de
> `/taxonomies.html`.

**Date** : 2026-12-13 · **Sources** : `spec/mapping_rules.md` §Q, `spec/taxonomie_role_extraction.md`, `spec/tech_spec.md` §6, `graph-explorer/src/mapper/resources/taxonomies.json`.

## 1. Inventaire des taxonomies du dossier `spec/`

Le dossier décrit onze taxonomies (`T1`–`T11`). Une taxonomie y est définie comme
une liste de valeurs figées pour un type de donnée : une valeur hors liste est
refusée à l'import (`taxonomy_reject`) et n'est jamais créée comme nouveau terme.

| ID | Domaine | Cible | Cardinalité | Nature | Référence |
|---|---|---|---:|---|---|
| T1 | Parentés | `ConnectedBy.kinship` | 28 | fermée | `mapping_rules.md` §Q T1 |
| T2 | Types de lien | `LinkedTo.link_type` | 25 | fermée | §Q T2 |
| T3 | Rôles et fonctions | `Role.role_description` | 164 | fermée, verrouillée | §Q T3 + `taxonomie_role_extraction.md` |
| T4 | Grades universitaires | `Rank.rankname` | 30 | fermée, verrouillée | §Q T4 + rapport §3 |
| T5 | Types de fait | `FactoidType` | 49 | dérivée mécaniquement | §Q T5 |
| T6 | Types de document | `DocumentType` | 21 | fermée | §Q T6 |
| T7 | Genre | `genre` | 2 (`M`, `F`) | fermée | §Q T7 |
| T8 | Certitude | `certainty` | 3 | fermée | §Q T8 |
| T9 | Sous-types techniques | `Incipit.kind`, `Edition.edition_type`, `Language` | 3 / 2 / 20 | fermée | §Q T9 |
| T10 | Temporalité | `datingType`, `precision`, `granularity` | 4 + 6 | éditable et validée | §Q T10, tech_spec §6.1 |
| T11 | Universités | ville → libellé d'institution | liste ouverte contrôlée | versionnée, non éditable en UI | §Q T11, `universities.json` |

Les fichiers d'implémentation sont décrits dans `spec/tech_spec.md` §6.1
(`roles.json`, `ranks.json`, etc.). Dans l'explorateur, T3 et T4 sont
actuellement stockées à plat dans `taxonomies.json` (`terms` + `aliases`) ;
la hiérarchie proposée ci-dessous est une **vue de lecture** dérivée de ces
listes, pas une nouvelle source de vérité.

## 2. Modèle de hiérarchie

- **Niveau 1 — groupe** : sphère institutionnelle ou étape de grade, dotée d'un
  code stable (slug ASCII) et d'un libellé français.
- **Niveau 2 — terme canonique** : valeur exacte de T3 ou T4, en minuscules et au
  singulier, telle qu'importée dans `Role.role_description` ou `Rank.rankname`.
- La hiérarchie est une **partition** : chaque terme appartient à exactement un
  groupe. Les emplois seconds sont signalés en « renvois » (§5) et ne créent pas
  de doublon.
- Les alias (latinismes, sigles, variantes orthographiques) restent attachés à
  leur terme canonique : ils ne constituent pas un troisième niveau et ne
  deviennent jamais des nœuds.
- Aucun nœud `RoleGroup` / `RankGroup` n'est créé dans Neo4j : la hiérarchie sert
  à la documentation, à la navigation dans l'éditeur et au contrôle qualité.

## 3. T3 — Rôles et fonctions (13 groupes, 164 termes)

| Code | Groupe (niveau 1) | Termes |
|---|---|---:|
| `universite` | Université, écoles et enseignement | 22 |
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
| | **Total** | **164** |

### 3.1 Groupes et termes

#### `universite` — Université, écoles et enseignement (22 termes)

Grades exclus (T4) ; fonctions et statuts propres au monde universitaire et scolaire.

| Termes canoniques | | |
|---|---|---|
| lecteur | candidat | maître régent |
| recteur | procureur | écolâtre |
| écolier | professeur | auditeur |
| référendaire | régent | examinateur |
| coursier | maître d'école | précepteur |
| enseignant | fellow | socius |
| conservateur | chef de nation | boursier |
| pupille | | |

#### `clerge-seculier` — Clergé séculier et cura animarum (15 termes)

Ordres mineurs, prêtrise, offices paroissiaux et état clérical.

| Termes canoniques | | |
|---|---|---|
| clerc | prêtre | curé |
| chapelain | vicaire | vicaire général |
| sous-diacre | diacre | acolyte |
| tonsuré | confesseur | pénitencier |
| aumônier | prédicateur | bénéficier |

#### `cathedrale` — Dignités cathédrales et chapitres (16 termes)

Offices du chapitre cathédral ou collégial (dignités, chantre, fabrique).

| Termes canoniques | | |
|---|---|---|
| chanoine | chanoine prébendé | chanoine régulier |
| chanoine augustin | archidiacre | archiprêtre |
| doyen | doyen rural | chantre |
| sous-chantre | préchantre | trésorier |
| chevecier | camérier | sacriste |
| bedeau | | |

#### `episcopat-curie` — Épiscopat, papauté et curie (16 termes)

Dignités épiscopales, pontificales et offices de la curie romaine.

| Termes canoniques | | |
|---|---|---|
| évêque | archevêque | cardinal |
| cardinal-prêtre | cardinal-évêque | cardinal-diacre |
| légat | nonce | patriarche |
| pape | protonotaire | abréviateur |
| collecteur | sous-collecteur | familier |
| official | | |

#### `ordres-reguliers` — Ordres réguliers et vie monastique (27 termes)

Rôles conventuels, obédiences et charges des ordres religieux.

| Termes canoniques | | |
|---|---|---|
| frère | frère dominicain | frère franciscain |
| frère augustin | frère carme | moine |
| moine bénédictin | moine clunisien | moine cistercien |
| religieux | convers | abbé |
| abbesse | prieur | prieur provincial |
| prieur général | grand-prieur | sous-prieur |
| gardien | custode | questeur |
| définiteur | provincial | ministre |
| maître général | visiteur | inquisiteur |

#### `justice-droit` — Justice, droit et notariat (12 termes)

Offices judiciaires, praticiens du droit et auxiliaires de l'écrit juridique.

| Termes canoniques | | |
|---|---|---|
| avocat | juriste | juge |
| promoteur | lieutenant | assesseur |
| arbitre | conseiller-clerc | conseiller-lai |
| tabellion | notaire | témoin |

#### `administration-royale` — Administration et dignités royales ou princières (21 termes)

Offices de cour, finances, gouvernement et représentation du prince.

| Termes canoniques | | |
|---|---|---|
| roi | reine | duc |
| comte | conseiller | secrétaire |
| chancelier | vice-chancelier | chambellan |
| argentier | bailli | sénéchal |
| prévôt | receveur | sergent |
| garde | scelleur | administrateur |
| gouverneur | proviseur | mandataire |

#### `administration-urbaine` — Administration urbaine et locale (3 termes)

Institutions consulaires et municipales.

| Termes canoniques | | |
|---|---|---|
| consul | échevin | jurat |

#### `representation` — Représentation, diplomatie et commissions (11 termes)

Mandats, ambassades, commissions et relations d'influence ou de fondation.

| Termes canoniques | | |
|---|---|---|
| ambassadeur | envoyé | représentant |
| délégué | commissaire | membre |
| missionnaire | protecteur | protégé |
| fondateur | député | |

#### `medecine` — Médecine et santé (4 termes)

Practiciens et auxiliaires de santé.

| Termes canoniques | | |
|---|---|---|
| médecin | chirurgien | barbier |
| apothicaire | | |

#### `livre-ecrit` — Métiers du livre et de l'écrit (6 termes)

Production, diffusion et conservation de l'écrit.

| Termes canoniques | | |
|---|---|---|
| libraire | parcheminier | enlumineur |
| imprimeur | écrivain | scribe |

#### `commerce-artisanat` — Commerce, artisanat et production (8 termes)

Activités marchandes et métiers de transformation.

| Termes canoniques | | |
|---|---|---|
| marchand | changeur | drapier |
| orfèvre | boucher | tisserand |
| verrier | horloger | |

#### `etats-de-vie` — États de vie et vocations (3 termes)

Statuts personnels et vocations : laïcat, croisade, pèlerinage.

| Termes canoniques | | |
|---|---|---|
| laïc | croisé | pèlerin |

## 4. T4 — Grades universitaires (5 groupes, 30 termes)

Le regroupement principal suit la **progression du grade** : c'est le seul axe
qui donne une partition nette, car une même forme peut relever de plusieurs
facultés (notamment `in utroque iure`).

| Code | Groupe (niveau 1) | Termes |
|---|---|---:|
| `statuts-universitaires` | Statuts universitaires généraux | 3 |
| `bachelier` | Bachelier | 10 |
| `licencie` | Licencié | 6 |
| `maitre` | Maître | 3 |
| `docteur` | Docteur | 8 |
| | **Total** | **30** |

### 4.1 Groupes et termes

#### `statuts-universitaires` — Statuts universitaires généraux (3 termes)

Statuts qui ne désignent pas un grade précis.

| Termes canoniques | | |
|---|---|---|
| étudiant | suppôt | gradué |

#### `bachelier` — Bachelier (10 termes)

Premier grade et formes de cursus ou mentions de faculté associées.

| Termes canoniques | | |
|---|---|---|
| bachelier | bachelier ès arts | bachelier biblique |
| bachelier formé | bachelier sententiaire | bachelier curseur |
| bachelier en théologie | bachelier en décret | bachelier ès lois |
| bachelier in utroque iure | | |

#### `licencie` — Licencié (6 termes)

Grade de licence, toutes facultés.

| Termes canoniques | | |
|---|---|---|
| licencié | licencié ès arts | licencié en théologie |
| licencié décret | licencié ès lois | licencié in utroque iure |

#### `maitre` — Maître (3 termes)

Maîtrise, toutes facultés.

| Termes canoniques | | |
|---|---|---|
| maître | maître ès arts | maître en théologie |

#### `docteur` — Docteur (8 termes)

Doctorat, y compris doctorat régent et doctorat en médecine.

| Termes canoniques | | |
|---|---|---|
| docteur | docteur ès arts | docteur en théologie |
| docteur en décret | docteur régent | docteur en médecine |
| docteur ès lois | docteur in utroque iure | |

### 4.2 Axe secondaire faculté (index, non hiérarchie)

Pour la recherche et le contrôle, les mêmes termes peuvent être indexés par
faculté. Un terme peut apparaître dans plusieurs lignes de cet index ; ce n'est
**pas** une seconde hiérarchie et cela ne change pas son groupe principal.

| Faculté / mention | Termes |
|---|---|
| Sans faculté explicite | `étudiant` · `suppôt` · `gradué` · `bachelier` · `licencié` · `maître` · `docteur` |
| Arts | `bachelier ès arts` · `licencié ès arts` · `maître ès arts` · `docteur ès arts` |
| Théologie | `bachelier en théologie` · `bachelier biblique` · `bachelier formé` · `bachelier sententiaire` · `bachelier curseur` · `licencié en théologie` · `maître en théologie` · `docteur en théologie` |
| Décret / droit canon | `bachelier en décret` · `licencié décret` · `docteur en décret` |
| Lois / droit civil | `bachelier ès lois` · `licencié ès lois` · `docteur ès lois` |
| Droit canon et civil (`in utroque iure`) | `bachelier in utroque iure` · `licencié in utroque iure` · `docteur in utroque iure` |
| Médecine | `docteur en médecine` |
| Statut d'enseignement, toutes facultés | `docteur régent` |

Les positions de `bachelier curseur`, `bachelier sententiaire` et
`bachelier formé` dans le cursus théologique sont à confirmer sur le manuel ;
elles restent classées au niveau 1 `bachelier`.

### 4.3 Sigles et variantes (feuilles de T4)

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

## 5. Renvois des termes polysémiques

Ces termes ont un sens secondaire fréquent dans le corpus. Le groupe indiqué
reste leur **classement principal** ; le renvoi documente l'autre usage sans
dupliquer l'entrée.

| Groupe principal | Terme(s) | Renvoi / autre usage |
|---|---|---|
| `universite` | auditeur | episcopat-curie (auditeur de Rote), justice-droit |
| `universite` | candidat | bénéfices ecclésiastiques |
| `universite` | conservateur | livre-ecrit (bibliothèque) |
| `universite` | procureur | justice-droit (procureur) |
| `universite` | socius | ordres-reguliers (socius d'un général) |
| `etats-de-vie` | laïc | clerge-seculier (statut ecclésiastique) |
| `cathedrale` | doyen | universite (doyen de faculté) |
| `cathedrale` | trésorier | administration-royale (trésorier de France) |
| `episcopat-curie` | familier | service domestique / relations personnelles |
| `episcopat-curie` | official | justice-droit (officialité) |
| `ordres-reguliers` | ministre | administration-royale (ministre du roi) |
| `ordres-reguliers` | visiteur | administration-royale (visiteur royal) |
| `justice-droit` | conseiller-clerc / conseiller-lai | administration-royale (conseil du roi) |
| `justice-droit` | lieutenant | administration-royale (lieutenance) |
| `justice-droit` | notaire | universite (notaire de l'Université) |
| `justice-droit` | témoin | universite / representation (témoin d'acte) |
| `administration-royale` | chancelier | universite (chancelier) |
| `administration-royale` | conseiller | justice-droit (conseil judiciaire) |
| `administration-royale` | receveur | universite (receveur) |
| `representation` | député | universite (député de nation) |
| `representation` | fondateur | universite / ordres-reguliers (fondation de collège, d'ordre) |
| `representation` | protecteur / protégé | relations de service et de clientèle |

## 6. Forme JSON proposée (si la hiérarchie doit être outillée)

Le chargement actuel (`buildMap`) n'utilise que `terms` et `aliases` ; ajouter
`groups` est donc rétrocompatible pour le mapping, à condition que le store
d'édition conserve ce champ. Proposition :

```json
{
  "roles": {
    "label": "Rôles (T3)",
    "terms": ["…"],
    "aliases": {"…": "…"},
    "groups": [
      {"code": "universite", "label": "Université, écoles et enseignement", "terms": ["lecteur", "…"]}
    ]
  },
  "ranks": {
    "label": "Grades (T4)",
    "terms": ["…"],
    "aliases": {"…": "…"},
    "groups": [
      {"code": "bachelier", "label": "Bachelier", "terms": ["bachelier", "…"]}
    ]
  }
}
```

Contraintes de validation : `groups[*].terms` doit être une partition exacte de
`terms` (aucun terme manquant, aucun doublon), et les alias doivent pointer vers
un terme présent dans `terms`.

## 7. Contrôles de couverture et points d'attention

### 7.1 Couverture

- T3 : 164 termes classés / 164, 13 groupes, aucun doublon.
- T4 : 30 termes classés / 30, 5 groupes, aucun doublon.
- Les listes de référence utilisées sont celles de `taxonomies.json`, qui
  reprennent les termes canoniques de `mapping_rules.md` §Q.
- Les alias ne sont pas comptés comme termes ; ils restent des feuilles
  rattachées à un terme canonique.

### 7.2 Écarts et ambiguïtés relevés

1. **Cardinalité T3 annoncée vs réelle.** §Q T3 annonce « ~136 termes », mais la
   liste effectivement énumérée et le fichier `taxonomies.json` en contiennent
   164. La hiérarchie retient 164 ; l'annonce devrait être
   corrigée ou la liste réduite après revue.
2. **Variantes T4 non aliasées.** Le rapport §3 observe `licencié in utroque
   jure`, `docteur in utroque jure`, `bachelier in utroque`, `étudiant ès arts`,
   `étudiant ès lois`, `licence`, `maître (lat.)`, `é.cn.l`, `bachelier cn.l` ;
   ces formes ne figurent pas toutes dans les alias de `taxonomies.json`.
   Les ajouter comme alias (sans créer de nouveau terme) éviterait des rejets
   T4 injustifiés.
3. **Frontière T3/T4.** `étudiant`, `maître`, `bachelier`, `licencié`,
   `docteur` restent dans T4 ; `écolier`, `maître régent`, `maître d'école`,
   `maître général` restent dans T3. `docteur régent` est un statut de docteur
   enseignant : il reste une feuille de T4, groupe `docteur`.
4. **Polysémie.** `doyen`, `trésorier`, `chancelier`, `receveur`, `ministre`,
   `official`, `notaire` et `procureur` dépendent du contexte de la fiche. Le
   mapping les normalise déjà par lemme ; la hiérarchie ne doit pas servir à
   réaffecter automatiquement un terme, seulement à documenter le renvoi.
5. **Termes T3 sans occurrence chiffrée** (`abbesse`, `grand-prieur`,
   `tonsuré`, `bénéficier`, `convers`, `custode`, `questeur`, `pape`, `reine`,
   `comte`, etc.) : ils figurent dans la liste canonique sans poids corpus
   documenté dans §Q. Leur présence dans la hiérarchie ne vaut pas autorisation
   d'import tant que T3 reste verrouillée : toute évolution passe par une PR
   sur la liste canonique.
6. **Sens de la hiérarchie.** Elle ne crée pas de relation `subClassOf` ni de
   nœud intermédiaire dans le graphe. Le rôle et le grade importés restent les
   feuilles ; les groupes sont des métadonnées de documentation et d'édition.

## 8. Récapitulatif

| Taxonomie | Groupes | Termes |
|---|---:|---:|
| T3 — rôles | 13 | 164 |
| T4 — grades | 5 | 30 |

Les deux hiérarchies sont des partitions complètes des listes canoniques
actuelles. Toute modification d'un terme (ajout, retrait, renommage) doit
mettre à jour le groupe correspondant et revalider les contrôles du §7.1.
