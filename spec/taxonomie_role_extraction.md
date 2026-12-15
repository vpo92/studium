# Extraction corpus — rôles et grades (T3, ex-T4)

Script : `spec/extract_roles.py` · Source : `dataquality/data/fields.duckdb` (corpus complet, 28990 fiches) · exécution : 2026-12-06.

## 1. Coverage des champs porteurs de rôle

| champ | occurrences | lemmes extraits |
|---|---:|---:|
| `identity.status[].value` | 29000 | 22355 |
| `ecclesiasticalCareer.ecclesiasticalStatus[].value` | 5932 | 5926 |
| `ecclesiasticalCareer.secularPosition[].value` | 27921 | 27016 |
| `ecclesiasticalCareer.benefits[].value` | 136 | 130 |
| `ecclesiasticalCareer.regularOrder[].value` | 3940 | 3771 |
| `ecclesiasticalCareer.regularFunctions[].value` | 3316 | 3155 |
| `ecclesiasticalCareer.popFunctions[].value` | 1278 | 1263 |
| `ecclesiasticalCareer.otherFunctions[].value` | 1310 | 1298 |
| `ecclesiasticalCareer.communityFundations[].value` | 31 | 28 |
| `professionalCareer.professorOrPerceptor[].value` | 716 | 696 |
| `professionalCareer.universityFunction[].value` | 13889 | 11278 |
| `professionalCareer.lawFunction[].value` | 853 | 842 |
| `professionalCareer.propertiesAdministrator[].value` | 17 | 17 |
| `professionalCareer.townAdministrator[].value` | 92 | 92 |
| `professionalCareer.culturalFunction[].value` | 375 | 367 |
| `professionalCareer.kingdowChurchFunction[].value` | 222 | 216 |
| `professionalCareer.kingdomCulturalFunction[].value` | 54 | 51 |
| `professionalCareer.kingdomVariousFunction[].value` | 81 | 76 |
| `professionalCareer.royalAdministration[].value` | 1703 | 1658 |
| `professionalCareer.localAdministrationFunction[].value` | 126 | 125 |
| `professionalCareer.representation[].value` | 2032 | 1411 |
| `professionalCareer.business[].value` | 173 | 170 |
| `professionalCareer.medicine[].value` | 815 | 808 |
| `professionalCareer.otherJob[].value` | 4 | 4 |
| `politicalCareer.importantPosition[].value` | 440 | 435 |
| `commissions.universityCommission[].value` | 224 | 127 |
| `commissions.otherCommission[].value` | 128 | 97 |
| `relationalInsertion.personalServicesRelationship[].value` | 1412 | 1351 |
| `otherActivities.otherActivities[].value` | 113 | 84 |

Rebut : {'non-lemme': 11406, 'vide': 80}.

## 2. Lemmes de rôle observés (1733 formes, 203 avec ≥ 20 occurrences)

| lemme | occurrences | principaux champs source |
|---|---:|---|
| chanoine | 11341 | secularPosition, regularOrder, regularFunctions |
| maître | 11306 | status, royalAdministration, universityFunction |
| étudiant | 6267 | status, secularPosition |
| lecteur | 4217 | universityFunction, professorOrPerceptor, regularFunctions |
| gradué | 4161 | status |
| candidat | 3998 | secularPosition, regularFunctions, universityFunction |
| clerc | 3255 | ecclesiasticalStatus, royalAdministration, secularPosition |
| prêtre | 2677 | ecclesiasticalStatus, secularPosition, regularFunctions |
| maître régent | 2187 | universityFunction, lawFunction, secularPosition |
| recteur | 1650 | secularPosition, universityFunction, professorOrPerceptor |
| archidiacre | 1505 | secularPosition, otherFunctions, regularOrder |
| chapelain | 1487 | secularPosition, popFunctions, personalServicesRelationship |
| curé | 1375 | secularPosition, ecclesiasticalStatus, benefits |
| évêque | 1268 | secularPosition, benefits, otherFunctions |
| procureur | 1234 | universityFunction, lawFunction, popFunctions |
| doyen | 1117 | secularPosition, universityFunction, otherFunctions |
| suppôt | 844 | status, universityFunction |
| abbé | 759 | regularFunctions, secularPosition, regularOrder |
| frère dominicain | 702 | regularOrder, secularPosition, benefits |
| prieur | 699 | regularFunctions, secularPosition, regularOrder |
| médecin | 574 | medicine, universityFunction, personalServicesRelationship |
| conseiller | 571 | royalAdministration, importantPosition, personalServicesRelationship |
| official | 552 | otherFunctions, secularPosition, popFunctions |
| moine bénédictin | 547 | regularOrder, secularPosition, regularFunctions |
| mandat | 544 | secularPosition, regularFunctions |
| prévôt | 541 | secularPosition, regularFunctions, localAdministrationFunction |
| frère franciscain | 539 | regularOrder, secularPosition, regularFunctions |
| vicaire | 497 | otherFunctions, secularPosition, regularFunctions |
| notaire | 478 | lawFunction, popFunctions, royalAdministration |
| familier | 430 | personalServicesRelationship, popFunctions, royalAdministration |
| chancelier | 424 | secularPosition, importantPosition, universityFunction |
| chantre | 417 | secularPosition, regularFunctions, culturalFunction |
| sous-diacre | 414 | ecclesiasticalStatus, secularPosition, popFunctions |
| membre | 356 | representation, importantPosition, universityCommission |
| trésorier | 338 | secularPosition, royalAdministration, regularFunctions |
| nonce | 305 | universityFunction, representation, popFunctions |
| secrétaire | 299 | royalAdministration, personalServicesRelationship, popFunctions |
| archevêque | 288 | secularPosition, benefits, representation |
| chanoine prébendé | 279 | secularPosition, benefits, kingdowChurchFunction |
| avocat | 274 | lawFunction, royalAdministration, universityFunction |
| ambassadeur | 270 | representation, universityFunction |
| service | 269 | personalServicesRelationship, royalAdministration, popFunctions |
| écolâtre | 256 | secularPosition, professorOrPerceptor, universityFunction |
| frère augustin | 255 | regularOrder |
| diacre | 251 | ecclesiasticalStatus, secularPosition, benefits |
| envoyé | 250 | representation, universityFunction, otherFunctions |
| frère | 237 | regularOrder, regularFunctions, secularPosition |
| chanoine régulier | 227 | regularOrder, regularFunctions, secularPosition |
| légat | 220 | representation, popFunctions, localAdministrationFunction |
| professeur | 220 | universityFunction, professorOrPerceptor |
| receveur | 201 | universityFunction, royalAdministration, localAdministrationFunction |
| du | 193 | secularPosition, universityFunction, representation |
| libraire | 174 | culturalFunction, universityFunction, kingdomCulturalFunction |
| provincial | 160 | regularFunctions, regularOrder |
| conseiller-clerc | 154 | royalAdministration, lawFunction |
| témoin | 153 | universityFunction, representation, regularFunctions |
| représentant | 148 | representation, universityFunction, otherFunctions |
| confesseur | 146 | kingdowChurchFunction, personalServicesRelationship, regularFunctions |
| définiteur | 137 | regularFunctions, otherFunctions, regularOrder |
| o.carm | 132 | regularOrder |
| o.cist | 130 | regularOrder, regularFunctions |
| maître d'école | 126 | professorOrPerceptor |
| auditeur | 124 | popFunctions, royalAdministration, otherFunctions |
| archiprêtre | 120 | secularPosition, popFunctions |
| laïc | 113 | ecclesiasticalStatus |
| cardinal-prêtre | 111 | secularPosition, benefits, regularFunctions |
| délégué | 111 | representation, townAdministrator, universityFunction |
| roi | 110 | representation, universityFunction, universityCommission |
| moine | 109 | regularOrder, regularFunctions, secularPosition |
| protégé | 109 | personalServicesRelationship |
| examinateur | 101 | universityFunction, lawFunction, royalAdministration |
| ministre | 98 | regularFunctions, secularPosition, regularOrder |
| pénitencier | 97 | secularPosition, popFunctions, otherFunctions |
| scribe | 96 | popFunctions, universityFunction, culturalFunction |
| o.clun | 93 | regularOrder |
| président | 91 | royalAdministration, regularFunctions, importantPosition |
| protonotaire | 89 | popFunctions, royalAdministration, secularPosition |
| aumônier | 87 | kingdowChurchFunction, regularFunctions, secularPosition |
| régulier | 86 | regularOrder, secularPosition |
| élu | 85 | universityFunction, secularPosition, regularFunctions |
| bedeau | 85 | universityFunction, regularOrder, lawFunction |
| régent | 79 | universityFunction, professorOrPerceptor, importantPosition |
| collecteur | 78 | popFunctions, otherFunctions, regularFunctions |
| intrans | 78 | universityFunction |
| examinateur (lat.) | 76 | universityFunction |
| sous-chantre | 72 | secularPosition, representation |
| précepteur | 69 | professorOrPerceptor, kingdomCulturalFunction, regularFunctions |
| inquisiteur | 68 | regularFunctions, popFunctions, otherFunctions |
| prieur dominicain | 67 | regularFunctions, universityFunction |
| commissaire | 67 | royalAdministration, popFunctions, otherFunctions |
| chirurgien | 66 | medicine, kingdomVariousFunction, business |
| visiteur | 64 | regularFunctions, otherFunctions, secularPosition |
| chanoine augustin | 62 | regularOrder |
| gardien | 61 | regularFunctions, importantPosition, secularPosition |
| cardinal-évêque | 60 | secularPosition, benefits, regularFunctions |
| barbier | 59 | medicine, business |
| prieur bénédictin | 58 | regularFunctions, regularOrder |
| moine cistercien | 55 | regularOrder |
| fellow | 55 | universityFunction |
| désigné | 52 | universityFunction, secularPosition, regularOrder |
| bénédictin | 51 | regularOrder |
| administrateur | 50 | secularPosition, otherFunctions, popFunctions |
| maîtresse | 50 | professorOrPerceptor |
| préchantre | 48 | secularPosition, regularFunctions |
| juge | 48 | lawFunction, popFunctions, otherFunctions |
| conseiller-lai | 48 | royalAdministration |
| dominicain | 47 | regularOrder, representation |
| prieur provincial | 46 | regularFunctions, secularPosition |
| cardinal-diacre | 45 | secularPosition |
| vicaire général | 44 | otherFunctions, secularPosition, regularFunctions |
| moine clunisien | 43 | regularOrder, regularFunctions |
| abréviateur | 43 | popFunctions |
| député | 43 | universityFunction, representation, importantPosition |
| vice-chancelier | 42 | universityFunction, popFunctions, secularPosition |
| socius | 42 | regularFunctions, personalServicesRelationship, otherFunctions |
| duc | 41 | representation, universityFunction, secularPosition |
| cistercien | 41 | regularOrder, regularFunctions |
| king's | 40 | royalAdministration, kingdomVariousFunction, kingdowChurchFunction |
| cardinal | 39 | secularPosition, benefits, otherFunctions |
| sacriste | 38 | secularPosition, regularFunctions, regularOrder |
| préside | 38 | regularFunctions, universityFunction |
| pour | 37 | universityFunction, secularPosition, representation |
| fondateur | 37 | communityFundations, regularFunctions, otherActivities |
| marchand | 37 | business, culturalFunction, personalServicesRelationship |
| prédicateur | 35 | regularFunctions, kingdowChurchFunction, popFunctions |
| chanoine avec | 35 | secularPosition |
| patriarche | 34 | secularPosition, representation |
| proviseur | 34 | otherFunctions, universityFunction, secularPosition |
| sous-prieur | 34 | regularFunctions, universityFunction |
| lieutenant | 34 | royalAdministration, localAdministrationFunction, universityFunction |
| ecolâtre | 31 | secularPosition, professorOrPerceptor |
| camérier | 31 | popFunctions, personalServicesRelationship, regularFunctions |
| o.p | 31 | universityFunction, universityCommission, regularOrder |
| prieur général | 30 | regularFunctions |
| sous-collecteur | 30 | popFunctions, otherFunctions, kingdomVariousFunction |
| examinator | 30 | universityFunction |
| clunisien | 29 | regularOrder, secularPosition |
| acolyte | 28 | ecclesiasticalStatus, popFunctions, secularPosition |
| bailli | 28 | localAdministrationFunction, royalAdministration, otherFunctions |
| religieux | 28 | regularOrder |
| référendaire | 27 | popFunctions, secularPosition, regularFunctions |
| maître général | 27 | regularFunctions, royalAdministration, otherCommission |
| enseignant | 27 | universityFunction, professorOrPerceptor |
| sous-doyen | 26 | secularPosition |
| et | 26 | universityFunction, representation, secularPosition |
| carme | 26 | regularOrder |
| chambellan | 26 | royalAdministration, kingdomVariousFunction, popFunctions |
| serviteur | 26 | personalServicesRelationship, universityFunction, popFunctions |
| boucher | 26 | business |
| de | 25 | universityFunction, otherCommission, secularPosition |
| sergent | 25 | royalAdministration, lawFunction, secularPosition |
| province | 25 | regularOrder, universityFunction |
| maître (lat.) | 25 | universityFunction, professorOrPerceptor, regularFunctions |
| conservateur | 25 | universityFunction, otherFunctions, localAdministrationFunction |
| parcheminier | 25 | culturalFunction |
| garde | 24 | royalAdministration, importantPosition, localAdministrationFunction |
| franciscain | 24 | regularOrder |
| scelleur | 24 | otherFunctions, royalAdministration |
| détenteur | 23 | secularPosition, regularFunctions, universityFunction |
| doyen rural | 23 | secularPosition, otherFunctions |
| tabellion | 23 | lawFunction, popFunctions, otherFunctions |
| o.praem | 22 | regularOrder, regularFunctions, secularPosition |
| o.f.m | 22 | universityFunction, regularFunctions, otherFunctions |
| officier | 21 | otherFunctions, popFunctions, secularPosition |
| chevecier | 20 | secularPosition |
| cursor | 20 | universityFunction, popFunctions |
| sous bedeau | 20 | universityFunction |
| enlumineur | 20 | culturalFunction, propertiesAdministrator |

_Longue traîne : 1565 lemmes < 20 occ. (métiers rares, latin, tournures)._ Exemples : dean, frère carme, mandats, grand prieur, prieur clunisien, a, juriste, pape, alors, maître la, gouverneur, promoteur, sénéchal, commensal, auquel, jean, paie, troisième, johannes, écrivain, reine, nation, comte, maître grammaire, substitut.

## 3. Grades universitaires observés (intégrés à T3, ex-T4)

| lemme canonique | occurrences |
|---|---:|
| maître ès arts | 7893 |
| étudiant | 7731 |
| maître | 4920 |
| bachelier | 4829 |
| bachelier ès arts | 4457 |
| licencié | 3104 |
| licencié ès arts | 2851 |
| docteur | 1231 |
| maître (lat.) | 910 |
| étudiant ès arts | 752 |
| licencié in utroque jure | 285 |
| licencié ès lois | 166 |
| docteur in utroque jure | 114 |
| bachelier décret | 90 |
| bachelier in utroque jure | 70 |
| licencié in utroque iure | 69 |
| docteur in utroque iure | 69 |
| bachelier ès lois | 68 |
| bachelier in utroque | 55 |
| bachelier biblique | 45 |
| ètudiant ès arts | 32 |
| maître ès arts avant | 31 |
| é | 29 |
| licence | 27 |
| bachelier sententiaire | 21 |
| licencié décret | 21 |
| bachelier formé | 19 |
| maitre ès arts | 19 |
| é.cn.l | 18 |
| étudiant ès lois | 18 |
| docteur ès lois | 17 |
| bachelier cn.l | 17 |
| bachelier curseur | 16 |
