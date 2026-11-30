# Mode opératoire — Modélisation cible par champ

> Objectif : pour **chaque champ** (feuille `value` de l'inventaire — le scan
> ne retient que ces feuilles), disposer d'une **fiche de modélisation cible**
> décrivant ce que la donnée *devrait être* (type sémantique, structure,
> référentiel, normalisation, validation), indépendamment de ce qu'elle est
> aujourd'hui. Exemple de référence :
> `origin.birthPlace[].value` → lieu « Pays/Région/Ville » + uri GeoNames.

Ce mode opératoire est **implémenté** dans ce module :

| Pièce | Rôle |
|---|---|
| `src/target.js` | Typologie fermée (`SEMANTIC_TYPES`), dictionnaire des conteneurs (`CONTAINERS`) et moteur de règles R1→R3 — **source de vérité, versionnée** |
| `bin/build-target.js` (`npm run target`) | Dérive `output/target-model.json` de `output/inventory.json` (+ réapplique les overrides à l'export) |
| `bin/build-charge-repertoire.js` (`npm run repertoire`) | Dérive `output/charge-repertoire.json` — le répertoire des intitulés de charge normalisés et la transposition valeur → `{fonction, employeur, lieu, période}` par champ `charge` |
| `output/target-model.json` | Livrable machine des **règles**, versionné (comme l'inventaire), régénérable |
| `output/target-overrides.json` | **Corrections humaines** champ par champ (`chemin → patch`), versionnées et diffables ; fusionnées à la volée, jamais écrasées dans le modèle de règles |
| `output/target-types.json` | **Répertoire local des types cibles** (créations, éditions, suppressions), fusionné par-dessus `SEMANTIC_TYPES` au service comme à l'export ; retirer une entrée = retour à la définition du code |
| Serveur | `GET /api/target`, `GET /api/field/target?path=…` (fiche + gabarit), `PUT`/`DELETE /api/field/target` (édition / rétablissement) ; `GET /api/field/values?path=…&format=csv\|json` (export de toutes les valeurs distinctes d'un champ) ; `GET /api/types`, `GET /api/types/<clé>/fields`, `GET /api/types/<clé>/values` (export CSV/JSON des valeurs agrégées), `POST`/`PUT`/`DELETE /api/types` (référentiel des types) |
| Dashboard | Badge « → Type » (✎ si édité) sur chaque nœud, filtre **Types cible** (dont « ⚠ à arbitrer »), fiche **Modélisation cible** éditable (⚙ Paramétrer) dans le panneau d'analyse, téléchargement de toutes les valeurs d'un champ (⬇ dans « Valeurs & rapprochements »), page **◆ Types cibles** (détail, CRUD du type, analyse des champs mappés, téléchargement de toutes les valeurs du type) |

---

## Principe directeur

1. Une **feuille `value`** (ex. `…birthPlace[].value`) reçoit une fiche de
   modélisation cible ; un **nœud conteneur** (ex. `…birthPlace[]`) reçoit une
   vue agrégée (type dominant de ses feuilles descendantes). Les satellites
   (`meta`, `comment`, `reference`…) ne sont plus extraits, donc plus modélisés.
2. L'automatisme **pré-remplit**, l'humain **valide**. Aucune fiche n'est
   produite à la main de zéro ; aucune fiche n'est validée sans relecture
   humaine.
3. La fiche décrit le **cible**, jamais le présent : l'écart avec l'existant
   est consigné dans le champ `sort` (sort appliqué à la migration).

## Étape 0 — Geler la base de travail

```sh
npm run extract -- --uri mongodb://…   # ou --input dump.bson
npm run target                          # régénère output/target-model.json
```

Le modèle cible est toujours rattaché à un inventaire précis
(`meta.sourceInventory.generatedAt`). Toute évolution du schéma ⇒ re-extract +
re-target + revue des chemins nouveaux ou disparus (`git diff` du JSON).

## Étape 1 — Typologie fermée (gabarits réutilisables)

Un champ ne reçoit qu'**un seul** type parmi la liste de `SEMANTIC_TYPES`.
Chaque type porte un gabarit : structure cible, restitution, référentiel
d'autorité, règle de normalisation, contrainte de validation.

| Type | Structure cible | Référentiel | Exemple de champ |
|---|---|---|---|
| `lieu` | `{pays, région, ville, uri}` → « Pays/Région/Ville » | GeoNames / RGRH | `origin.birthPlace[].value` |
| `personne` | `{forme, rôle?, uriNotice}` | notices Studium, VIAF | `relationalInsertion.friends[].value` |
| `institution` | `{nom, sigle?, uri}` | interne, ROR/ISNI | `curriculum.university[].value` |
| `oeuvre` | `{titre, variante?, uri}` | interne, BnF/VIAF | `…opus[].title[].value` |
| `evenement` | `{type, date?, lieu?, acteurs[], récit}` | dérivés des 3 types ci-dessus | `politicalCareer.exil[].value` |
| `charge` | `{intituléNormalisé, employeur?, période?, lieu?, uri?}` | répertoire des charges : `output/charge-repertoire.json` ; employeur = notice institution (ou personne-mandant) | `professionalCareer.lawFunction[].value` |
| `vocabulaire` | `{code, label}` | liste fermée publiée | `identity.gender[].value`, `…language[].value` |
| `date` | `{valeur ISO 8601, précision, type?, bornes?}` | ISO 8601-2 | `identity.datesOfActivity[].value` |
| `texte` | `{contenu, langue}` | ISO 639-2 | `…incipits[].value` |
| `source` | `{citation, base?, auteur?, année?, uri?}` | répertoire des bases dépouillées, ISTC/GW | `bibliography.workReferences[].value` |
| `identifiant` | `string` + regex | issuer | `…opus[].ISTC[].value` |
| `url` | `string` normalisée | convention interne | — (plus de feuille `value` de ce type) |
| `booleen` | `true/false` | — | — (attributs `meta.*`, hors périmètre d'extraction) |
| `systeme` / `abandon` | conservé technique / non migré | — | — (`_id`, `raw` ne sont plus extraits) |

**Règle d'or** : dès qu'un champ est typé `lieu`, `personne`, `institution` ou
`oeuvre`, l'**uri d'autorité est obligatoire** dans la cible — sinon la fiche
est refusée en validation.

### Note — le type `charge` : répertoire d'intitulés et transposition par fiche

Réanalyse des 25 feuilles `charge` (56 072 occurrences, 49 974 valeurs distinctes,
100 % profilées). Le type ne se réduit pas à un intitulé + une période : la
cible est une **transposition** de chaque valeur en fiche structurée, adossée à
un **répertoire fermé d'intitulés normalisés**.

**Le répertoire** — `npm run repertoire` dérive `output/charge-repertoire.json` :
**1 346 intitulés normalisés** (tête nominale seule, singulier, accents
modernisés, alias latin/français : *nuntius* → nonce, *magister* → maître),
classés par fréquence. Haut du tableau : chanoine (11 621 occ.), lecteur
(4 341), candidat (3 992), recteur (1 635), archidiacre (1 511),
maître-régent (1 392), curé (1 370), chapelain (1 275), procureur (1 227),
maître (1 200), doyen (1 171), évêque (1 065), prieur (989), abbé (738),
médecin (577), official (553), prévôt (535), clerc (526), vicaire (498),
conseiller (493), avocat (267)… Les intitulés rares (< 5 occ.) portent le
statut « proposition d'extension », jamais valeur libre.

**La transposition** — pour chaque fiche, la valeur se décompose en
`{ fonction, employeur?, lieu?, discipline?, période? }` (journal complet dans
`output/charge-transformations.json`, non versionné) :

| Valeur source | Fiche cible |
|---|---|
| « Avocat au Parlement de Paris ; » | `{ fonction: avocat, employeur: Parlement de Paris }` |
| « Conseiller-clerc au Parlement de Paris » | `{ fonction: conseiller-clerc, employeur: Parlement de Paris }` |
| « Recteur de l'Université de Paris en %1445% » | `{ fonction: recteur, employeur: Université de Paris, période: 1445 }` |
| « Paris (Nation Anglo-allemande : procureur en %1448%) » | `{ fonction: procureur, employeur: Nation Anglo-allemande, lieu: Paris, période: 1448 }` |
| « Prieur du couvent de Paris en %1472% » | `{ fonction: prieur, employeur: couvent, lieu: Paris, période: 1472 }` |
| « Chapelain du pape $URBAIN IV$ » | `{ fonction: chapelain, employeur: pape (→ notice personne) }` |

**Couverture mesurée** : 90 % des occurrences reçoivent un intitulé du
répertoire (+4 % d'« actes » — provision, expectative, supplique — à requalifier
hors `charge`), 6 % restent sans fonction résolue (lieu ou institution seuls) et
1 % sont des récits à extraire manuellement ; les formes non résolues les plus
fréquentes sont échantillonnées dans le JSON pour arbitrage.

**Enseignements pour le mapping** : les marqueurs `£institution£` sont quasi
absents des valeurs `charge` (13 / 56 072) — l'employeur s'extrait de la
formulation (`au/à/en/des + institution`), la tête nominale précédant le premier
complément ; le motif « Lieu (institution : fonction) » des carrières
universitaires est très productif ; les index `meta.institutions`, désormais
hors périmètre d'extraction, sont remplacés comme référentiel employeur par le
dictionnaire `LIEU_REF` (`src/mapping.js`) et les feuilles typées `institution`
(`bin/build-charge-repertoire.js`). Une ville seule (« Évêque de Meaux »)
relève de `lieu`, pas d'`employeur` ; un souverain ou un pape relève d'une
**notice personne**.

## Étape 2 — Dérivation automatique (règles ordonnées)

`deriveFiche()` applique, dans l'ordre, la première règle qui matche ; la règle
utilisée est tracée dans chaque fiche (`rule:`), ce qui rend toute fiche
**auditable et reproductible** :

| Rang | Règle | Couvre | Exemple |
|---|---|---|---|
| **R1** | Dictionnaire des conteneurs | sémantique métier du `.value` (~90 conteneurs typés explicitement, alias tracés) | `R1:birthPlace` → `lieu`, `R1:française→versionLangue` |
| **R2** | Conteneurs de langue sous `versions[]` | dénormalisation du modèle (langue encodée dans le nom du champ) | `R2:espagnole→versionLangue` → `oeuvre` **à arbitrer** |
| **R3** | Repli | tout chemin non couvert → `texte`, statut **à arbitrer** | champs apparus hors modèle |

Les cas ambigus assumés (peuvent être typés mais exigent un arbitrage) :

- `curriculum.preUniversity` : école (institution) ou précepteur (personne) → **à arbitrer** ;
- `opus[].undefined` : conteneur né du bricolage d'import → **à arbitrer** ;
- `versions[].<langue>[]` : la langue est encodée dans le **nom du champ** (française,
  espagnole…) → type `oeuvre`, **à arbitrer**, dénormalisation à corriger à la migration ;
- clé source fautive `kingdowChurchFunction` → typée `charge`, renommage à prévoir.

Signaux dataquality calculés par fiche (depuis l'inventaire) : `inlineMarkers`
(valeurs contenant `$personne$`, `%date%`, `&titre&` ⇒ le `.value` est un
**récit narratif** à restructurer, pas une valeur atomique),
`punctuationNoise` (« Normandie ; », « Normandie ? »), ratio
distinctes/occurrences, approximations de comptage.

## Étape 3 — Fiche (gabarit des rubriques)

Une entrée de `target-model.json` par chemin :

```jsonc
"origin.birthPlace[].value": {
  "type": "lieu",                  // typologie fermée (étape 1)
  "sort": "transformer",           // conserver | transformer | restructurer | fusionner | abandonner
  "status": "proposé",             // proposé → validé (à terme) ; ou « à arbitrer »
  "rule": "R1:birthPlace",         // règle appliquée → audit
  "cardinalite": "plusieurs par conteneur",
  "note": "Lieu de naissance « Pays/Région/Ville » : « Normandie ? » → France/Normandie + uri GeoNames",
  "signals": { "occurrences": 15202, "distinct": 3674, "punctuationNoise": true, "inlineMarkers": false }
}
```

Le gabarit complet du type (structure, référentiel, normalisation, validation)
est résolu à l'affichage depuis `types` du modèle (pas de duplication).

**Sorts** (décision de migration) :

- `conserver` — la forme actuelle est la cible (texte libre, booléens) ;
- `transformer` — même chemin, valeur normalisée (ponctuation, casse, uri) ;
- `restructurer` — le récit est décomposé en champs typés (marqueurs `$…%…&`),
  texte d'origine conservé ;
- `fusionner` — le champ rejoint un autre (doublons, `extras`) ;
- `abandonner` — non migré (réservé aux arbitrages manuels : le dump d'import
  `raw` n'est plus extrait du tout).

## Étape 4 — Revue humaine par lots

Ne pas relire 598 fiches une à une :

1. **Tri par coût de remédiation** : occurrences × distinctes × % de
   réduction de l'analyse des valeurs. Exemples concrets sur le corpus
   (28 957 notices) : `bibliography.workReferences[].value` (30 429 distinctes),
   `curriculum.university[].value` (30 127 occ., 8 781 distinctes, 5 057 × « ? »),
   `origin.birthPlace[].value` (3 674 distinctes → 2 479 après nettoyage, −32,5 %).
2. **Séances par catégorie fonctionnelle** (20–40 champs) dans le dashboard :
   badge cible + filtre « Types cible » ; le steward confirme/ajuste le type,
   l'historien tranche la granularité (ville vs diocèse vs province pour un
   corpus ecclésiastique).
3. Les **79 fiches « à arbitrer »** passent en priorité (file visible via le
   filtre ⚠).
4. Arbitrages enregistrés **dans l'outil**, selon la portée :
   - champ isolé → **⚙ Paramétrer** dans le panneau d'analyse (`status` passe à
     `validé`, note de décision) → override dans `output/target-overrides.json` ;
   - décision valant pour une famille de conteneurs → correction du
     dictionnaire dans `src/target.js` (plus pérenne : l'override ne survivrait
     pas à une refactorisation des chemins) ;
   - typologie insuffisante (nouvelle nature de donnée) → page **◆ Types
     cibles** : créer le type localement (`output/target-types.json`), puis
     mapper les champs concernés ; la suppression n'est possible qu'une fois
     le type devenu inutilisé ;
   - re-`npm run target` pour réappliquer les overrides à l'export ;
   - le `git diff` de `src/target.js` et `output/target-overrides.json` **est**
     la revue : chaque arbitrage est daté (`editedAt`), tracable et
     réversible (« Rétablir la règle »).
5. Une fiche validée en séance porte le statut `validé` (trois niveaux :
   `proposé` → `à arbitrer` → `validé`), comptabilisé dans la puce
   « ✎ éditée · ✔ validée » de l'en-tête du dashboard.

À chaque passage : l'outil **propose**, l'humain **dispose**. Aucun
regroupement de valeurs similaritaires (endpoint Analyse) ne devient cible sans
validation — « Normandie » ≠ « Haute-Normandie », « Tinos » ≠ « Mikonos »
sauf décision documentée.

## Étape 5 — Consommation du modèle cible

- **Dashboard** : la modélisation cible est visible champ par champ (badge
  d'arbre, filtre type cible, fiche détaillée avec structure/référentiel/
  normalisation/validation + signals + règle appliquée). Sur un champ typé
  `lieu`, les **regroupements de l'analyse sont restitués au format cible
  « Pays / Région / Ville »** (`src/mapping.js`, référentiel amorce) : pays
  implicite déduit, écarts source/référentiel signalés sans effacer
  l'assertion de la source, toponymes non cartographiés rendus visibles pour
  alimenter l'enrichissement du référentiel.
- **Migration (ticket suivant)** : `target-model.json` fournit l'ordre de
  migration (`sort`), les règles de parsing (extraction des marqueurs
  inline) et les points d'ancrage d'autorité (uri par type).
- **Recette DataQuality** : la contrainte `validation` de chaque type devient
  règle de contrôle post-migration (uri non null, code ∈ liste, ISO 8601, etc.).

## Étape 6 — Maintien en phase

- Re-extract + re-target après chaque évolution du modèle applicatif ;
- tout chemin **nouveau** retombant en `R3:fallback` ou en catégorie
  `Non catégorisé` ouvre d'office une séance d'arbitrage ;
- les référentiels (listes de charges, bases dépouillées, vocabulaires) sont
  publiés et versionnés avec le dictionnaire de données.

## Exemple complet — `origin.birthPlace[].value`

| Rubrique | Valeur |
|---|---|
| Chemin | `origin.birthPlace[].value` (catégorie Origines, structure Information) |
| Constat | 15 202 occ., 3 674 distinctes ; « Normandie ? » ×1 656, « Normandie ; » ×235 ; top 10 dominé par des **régions sans pays** |
| Type cible | `lieu` |
| Structure cible | `{ pays, région, ville, uri }`, restitution « France/Normandie » |
| Référentiel | GeoNames ; `uri` obligatoire |
| Normalisation | Ponctuation de saisie retirée ; région seule complétée avec son pays ; « Chartres, France » → `France/Centre-Val de Loire/Chartres` (l'ordre des mots ne doit pas créer deux valeurs) |
| Validation | uri non null ; au moins une composante géographique |
| Cardinalité | plusieurs lieux par notice (naissances douteuses, homogrames) |
| Sort | `transformer` |
| Règle | `R1:birthPlace` |
| Statut | `proposé` → à valider en séance « Origines » |
| Garde-fou | les 522 regroupements proposés par l'analyse (ex. 9 variantes de « Normandie ») sont des **hypothèses** : « Normandie » (province médiévale) ≠ « Normandie » (région 2016) — l'historien tranche la forme canonique, pas la fréquence seule |
