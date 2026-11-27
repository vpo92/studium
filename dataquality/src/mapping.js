/**
 * Mapping vers le modèle cible — rendu des valeurs dans la structure voulue.
 *
 * Seul le type `lieu` est rendu pour l'instant : la valeur nettoyée est
 * décomposée en composantes (pays / région / ville) via un **référentiel
 * amorce** (LIEU_REF) calé sur les formes fréquentes du corpus, puis restituée
 * au format cible « Pays / Région / Ville ».
 *
 * Le référentiel est assumé incomplet : tout ce qui ne matche pas ressort en
 * composante « inconnue » (visible dans l'UI), ce qui alimente la file
 * d'enrichissement de l'étape 4 du mode opératoire. Un rattachement ville →
 * région qui contredit la région affirmée par la source produit un `écart`
 * (l'assertion de la source reste affichée, le doute est signalé, jamais
 * effacé).
 */

import { normalizeValue, stripPunctuation } from './analysis.js';

/* ——— Référentiel amorce ———
 * Entrées : { t: 'pays'|'region'|'ville', l: label, p?: pays, r?: région, v?: variantes }
 * Les clés de reconnaissance sont normalisées (minuscules, sans accents,
 * espaces), exactement comme les formes produites par `stripPunctuation`. */

const R = (t, l, p, r, v) => ({ t, l, p, r, v });

export const LIEU_REF = [
  // —— Pays
  R('pays', 'France'), R('pays', 'Italie'), R('pays', 'Angleterre', null, null, ['Angleterre']),
  R('pays', 'Écosse'), R('pays', 'Irlande'), R('pays', 'Danemark'), R('pays', 'Norvège'),
  R('pays', 'Suède'), R('pays', 'Finlande'), R('pays', 'Portugal'), R('pays', 'Castille'),
  R('pays', 'Aragon'), R('pays', 'Navarre'), R('pays', 'Majorque'), R('pays', 'Hongrie'),
  R('pays', 'Bohême'), R('pays', 'Moravie'), R('pays', 'Pologne'), R('pays', 'Livonie'),
  R('pays', 'Saint-Empire', null, null, ['Empire', 'Germanie', 'Allemagne']),
  R('pays', 'Pays-Bas', null, null, ['Pays Bas', 'Hollande et Frise']),
  R('pays', 'Espagne', null, null, ['Couronne de Castille', 'Couronne d’Aragon', 'Couronne de Aragon']),
  R('pays', 'Autriche'), R('pays', 'Islande'), R('pays', 'Grèce'), R('pays', 'Croatie'),
  R('pays', 'Savoie (ducché)', null, null, ['Savoie']),
  R('pays', 'comté de Namur', null, null, ['Namur']),

  // —— Régions (rattachées à un pays)
  // France
  R('region', 'Normandie', 'France'), R('region', 'Perche', 'France'),
  R('region', 'Picardie', 'France'), R('region', 'Artois', 'France'),
  R('region', 'Soissonnais', 'France'), R('region', 'Beauvaisis', 'France'),
  R('region', 'Champagne', 'France'), R('region', 'Tardenois', 'France'),
  R('region', 'Île-de-France', 'France', null, ['Île de France']),
  R('region', 'Bretagne', 'France'), R('region', 'Bourgogne (duché)', 'France', null, ['Bourgogne']),
  R('region', 'Comté de Bourgogne', 'France', null, ['Franche Comté', 'Franche-Comté']),
  R('region', 'Anjou', 'France'), R('region', 'Maine', 'France'),
  R('region', 'Anjou-Maine', 'France', null, ['Anjou Maine']),
  R('region', 'Touraine', 'France'), R('region', 'Orléanais', 'France'),
  R('region', 'Berry', 'France'), R('region', 'Bourbonnais', 'France'),
  R('region', 'Auvergne', 'France'), R('region', 'Limousin', 'France'),
  R('region', 'Marche (comté)', 'France', null, ['La Marche', 'Marche']),
  R('region', 'Poitou', 'France'), R('region', 'Saintonge', 'France'),
  R('region', 'Angoumois', 'France'), R('region', 'Lyonnais', 'France'),
  R('region', 'Beaujolais', 'France'), R('region', 'Forez', 'France'),
  R('region', 'Dauphiné', 'France'), R('region', 'Provence', 'France'),
  R('region', 'Languedoc', 'France'), R('region', 'Rouergue', 'France'),
  R('region', 'Vivarais', 'France'), R('region', 'Cévennes', 'France'),
  R('region', 'Guyenne', 'France'), R('region', 'Aquitaine', 'France', null, ['Aquitaine']),
  R('region', 'Gascogne', 'France'), R('region', 'Quercy', 'France'),
  R('region', 'Auvergne-Rhône-Alpes', 'France'),
  // Principautés bourguignonnes / voisins
  R('region', 'Flandre', 'comté de Flandre', null, ['Flandres']),
  R('region', 'Hainaut', 'comté de Hainaut'),
  R('region', 'Brabant', 'duché de Brabant'),
  R('region', 'Liège (principauté)', 'Saint-Empire', null, ['Liège', 'Pays de Liège']),
  R('region', 'Luxembourg', 'Saint-Empire'),
  // Pays-Bas
  R('region', 'Hollande', 'Pays-Bas'), R('region', 'Gueldre', 'Pays-Bas', null, ['Gueldres', 'Gueldre']),
  R('region', 'Overijssel', 'Pays-Bas'), R('region', 'Frise', 'Pays-Bas'),
  R('region', 'Zélande', 'Pays-Bas'), R('region', 'Utrecht (seigneurie)', 'Pays-Bas'),
  // Italie
  R('region', 'Toscane', 'Italie'), R('region', 'Lombardie', 'Italie'),
  R('region', 'Latium', 'Italie', null, ['Campagne de Rome']),
  R('region', 'Émilie-Romagne', 'Italie', null, ['Émilie Romagne', 'Romagne']),
  R('region', 'Ligurie', 'Italie'), R('region', 'Vénétie', 'Italie', null, ['Venétie', 'Vénitie']),
  R('region', 'Piémont', 'Italie'), R('region', 'Ombrie', 'Italie'),
  R('region', 'Campanie', 'Italie'), R('region', 'Marches', 'Italie'),
  R('region', 'Sicile', 'Italie'), R('region', 'Sardaigne', 'Italie'),
  R('region', 'Rome (États de)', 'Italie', null, ['Patrimoine de Saint-Pierre']),
  // Saint-Empire / monde germanique
  R('region', 'Alsace', 'Saint-Empire'), R('region', 'Lorraine', 'Saint-Empire'),
  R('region', 'Alémanie', 'Saint-Empire'), R('region', 'Souabe', 'Saint-Empire', null, ['Souabe']),
  R('region', 'Franconie', 'Saint-Empire'), R('region', 'Bavière', 'Saint-Empire'),
  R('region', 'Saxe', 'Saint-Empire'), R('region', 'Rhénanie', 'Saint-Empire'),
  R('region', 'Westphalie', 'Saint-Empire'), R('region', 'Prusse', 'Saint-Empire'),
  R('region', 'Hesse', 'Saint-Empire'), R('region', 'Clèves', 'Saint-Empire', null, ['Clèves et Mark']),
  R('region', 'Allemagne du Nord', 'Saint-Empire', null, ['Basse Allemagne']),
  R('region', 'Poméranie', 'Pologne'),
  // Couronnes ibériques / britanniques / scandinaves
  R('region', 'Catalogne', 'Aragon'),
  R('region', 'Yorkshire', 'Angleterre'), R('region', 'Kent', 'Angleterre'),
  R('region', 'Cornouaille', 'Angleterre', null, ['Cornouailles']),
  R('region', 'Pays de Galles', 'Angleterre'),
  R('region', 'Uppland', 'Suède'), R('region', 'Västergötland', 'Suède', null, ['Gothie de l’Ouest']),

  R('region', 'Bresse', 'Savoie (ducché)'),
  R('region', 'Viennois', 'France', null, ['Viennois et Comtat']),
  R('region', 'Valence (royaume)', 'Espagne', null, ['Valencia']),
  // —— Villes (avec pays + région de rattachement)
  // France — Normandie
  R('ville', 'Rouen', 'France', 'Normandie'), R('ville', 'Caen', 'France', 'Normandie'),
  R('ville', 'Évreux', 'France', 'Normandie'), R('ville', 'Louviers', 'France', 'Normandie'),
  R('ville', 'Coutances', 'France', 'Normandie'), R('ville', 'Bayeux', 'France', 'Normandie'),
  R('ville', 'Falaise', 'France', 'Normandie'), R('ville', 'Fécamp', 'France', 'Normandie'),
  R('ville', 'Harfleur', 'France', 'Normandie'), R('ville', 'Pont-de-l’Arche', 'France', 'Normandie', ['Pont de l Arche']),
  R('ville', 'Pays de Caux', 'France', 'Normandie'),
  // France — Île-de-France
  R('ville', 'Paris', 'France', 'Île-de-France'), R('ville', 'Meaux', 'France', 'Île-de-France'),
  R('ville', 'Senlis', 'France', 'Île-de-France'), R('ville', 'Étampes', 'France', 'Île-de-France'),
  R('ville', 'Saint-Cloud', 'France', 'Île-de-France'),
  // France — Picardie / Artois
  R('ville', 'Amiens', 'France', 'Picardie'), R('ville', 'Abbeville', 'France', 'Picardie'),
  R('ville', 'Laon', 'France', 'Picardie'), R('ville', 'Soissons', 'France', 'Picardie'),
  R('ville', 'Beauvais', 'France', 'Picardie'), R('ville', 'Noyon', 'France', 'Picardie'),
  R('ville', 'Saint-Quentin', 'France', 'Picardie'), R('ville', 'Péronne', 'France', 'Picardie'),
  R('ville', 'Compiègne', 'France', 'Picardie'), R('ville', 'Coucy', 'France', 'Picardie'),
  R('ville', 'Arras', 'France', 'Artois'), R('ville', 'Hesdin', 'France', 'Artois'),
  R('ville', 'Saint-Omer', 'France', 'Artois'), R('ville', 'Étaples', 'France', 'Artois'),
  R('ville', 'Thérouanne', 'France', 'Artois'),
  // France — Champagne
  R('ville', 'Reims', 'France', 'Champagne'), R('ville', 'Châlons-en-Champagne', 'France', 'Champagne', ['Châlons en Champagne', 'Chalons']),
  R('ville', 'Troyes', 'France', 'Champagne'), R('ville', 'Chaumont', 'France', 'Champagne'),
  R('ville', 'Langres', 'France', 'Champagne'), R('ville', 'Château-Thierry', 'France', 'Champagne', ['Château Thierry']),
  R('ville', 'Épernay', 'France', 'Champagne'), R('ville', 'Provins', 'France', 'Champagne'),
  R('ville', 'Bar-sur-Seine', 'France', 'Champagne', ['Bar sur Seine']),
  R('ville', 'Bar-sur-Aube', 'France', 'Champagne', ['Bar sur Aube']),
  R('ville', 'Montmirail', 'France', 'Champagne'), R('ville', 'Vitry-le-François', 'France', 'Champagne'),
  R('ville', 'Vitry-en-Perthois', 'France', 'Champagne', ['Vitry en Perthois']),
  // France — Bourgogne / Franche-Comté
  R('ville', 'Dijon', 'France', 'Bourgogne (duché)'), R('ville', 'Beaune', 'France', 'Bourgogne (duché)'),
  R('ville', 'Auxerre', 'France', 'Bourgogne (duché)'), R('ville', 'Avallon', 'France', 'Bourgogne (duché)'),
  R('ville', 'Sens', 'France', 'Île-de-France'),
  R('ville', 'Nevers', 'France', 'Bourgogne (duché)'),
  R('ville', 'Semur-en-Auxois', 'France', 'Bourgogne (duché)', ['Semur en Auxois']),
  R('ville', 'Corbigny', 'France', 'Bourgogne (duché)'),
  R('ville', 'Chalon-sur-Saône', 'France', 'Bourgogne (duché)', ['Chalon sur Saône']),
  R('ville', 'Seignelay', 'France', 'Bourgogne (duché)'),
  R('ville', 'Besançon', 'France', 'Comté de Bourgogne'),
  R('ville', 'Poligny', 'France', 'Comté de Bourgogne'),
  R('ville', 'Arbois', 'France', 'Comté de Bourgogne'),
  // France — Centre / Ouest
  R('ville', 'Orléans', 'France', 'Orléanais'), R('ville', 'Chartres', 'France', 'Orléanais'),
  R('ville', 'Blois', 'France', 'Orléanais'), R('ville', 'Vendôme', 'France', 'Orléanais'),
  R('ville', 'Bourges', 'France', 'Berry'), R('ville', 'Tours', 'France', 'Touraine'),
  R('ville', 'Le Mans', 'France', 'Maine'), R('ville', 'Laval', 'France', 'Maine'),
  R('ville', 'Angers', 'France', 'Anjou'), R('ville', 'Saumur', 'France', 'Anjou'),
  R('ville', 'Nantes', 'France', 'Anjou'), R('ville', 'Rennes', 'France', 'Bretagne'),
  R('ville', 'Vannes', 'France', 'Bretagne'), R('ville', 'Ploërmel', 'France', 'Bretagne'),
  R('ville', 'Quimper', 'France', 'Bretagne'), R('ville', 'Dol', 'France', 'Bretagne'),
  R('ville', 'Poitiers', 'France', 'Poitou'), R('ville', 'Limoges', 'France', 'Limousin'),
  R('ville', 'Chalus', 'France', 'Limousin'), R('ville', 'Angoulême', 'France', 'Angoumois'),
  R('ville', 'Clermont', 'France', 'Auvergne'), R('ville', 'Aurillac', 'France', 'Auvergne'),
  R('ville', 'Riom', 'France', 'Auvergne'), R('ville', 'Lyon', 'France', 'Lyonnais'),
  R('ville', 'Villefranche', 'France', 'Beaujolais'), R('ville', 'Grenoble', 'France', 'Dauphiné'),
  R('ville', 'Valence', 'France', 'Dauphiné'),
  // France — Sud
  R('ville', 'Toulouse', 'France', 'Languedoc'), R('ville', 'Rodez', 'France', 'Rouergue'),
  R('ville', 'Montauban', 'France', 'Quercy'), R('ville', 'Cahors', 'France', 'Quercy'),
  R('ville', 'Figeac', 'France', 'Quercy'), R('ville', 'Albi', 'France', 'Languedoc'),
  R('ville', 'Narbonne', 'France', 'Languedoc'), R('ville', 'Montpellier', 'France', 'Languedoc'),
  R('ville', 'Béziers', 'France', 'Languedoc'), R('ville', 'Privat', 'France', 'Vivarais'),
  R('ville', 'Bordeaux', 'France', 'Guyenne'), R('ville', 'Bayonne', 'France', 'Gascogne'),
  R('ville', 'Auch', 'France', 'Gascogne'), R('ville', 'Agen', 'France', 'Guyenne'),
  R('ville', 'Avignon', 'France', 'Provence'), R('ville', 'Aix', 'France', 'Provence'),
  R('ville', 'Arles', 'France', 'Provence'), R('ville', 'Marseille', 'France', 'Provence'),
  R('ville', 'Toulon', 'France', 'Provence'), R('ville', 'Orange', 'France', 'Provence'),
  R('ville', 'Carpentras', 'France', 'Comtat Venaissin'),
  // Flandre / Hainaut / Brabant / Pays-Bas
  R('ville', 'Bruges', 'comté de Flandre', 'Flandre'), R('ville', 'Gand', 'comté de Flandre', 'Flandre'),
  R('ville', 'Lille', 'comté de Flandre', 'Flandre'), R('ville', 'Douai', 'comté de Flandre', 'Flandre'),
  R('ville', 'Courtrai', 'comté de Flandre', 'Flandre'), R('ville', 'Audenarde', 'comté de Flandre', 'Flandre'),
  R('ville', 'Dixmude', 'comté de Flandre', 'Flandre'), R('ville', 'Ostende', 'comté de Flandre', 'Flandre'),
  R('ville', 'Saint-Amand', 'comté de Flandre', 'Flandre', ['Saint Amand']),
  R('ville', 'Tournai', 'comté de Flandre', 'Tournaisis'),
  R('ville', 'Mons', 'comté de Hainaut', 'Hainaut'),
  R('ville', 'Valenciennes', 'comté de Hainaut', 'Hainaut'),
  R('ville', 'Avesnes', 'comté de Hainaut', 'Hainaut'),
  R('ville', 'Cambrai', 'France', 'Hainaut'),
  R('ville', 'Louvain', 'duché de Brabant', 'Brabant'),
  R('ville', 'Bruxelles', 'duché de Brabant', 'Brabant'),
  R('ville', 'Malines', 'duché de Brabant', 'Brabant'),
  R('ville', 'Anvers', 'duché de Brabant', 'Brabant'),
  R('ville', 'Diest', 'duché de Brabant', 'Brabant'),
  R('ville', 'Breda', 'duché de Brabant', 'Brabant'),
  R('ville', 'Heusden', 'duché de Brabant', 'Brabant'),
  R('ville', 'Maastricht', 'Liège (principauté)', 'Liège'),
  R('ville', 'Dinant', 'Liège (principauté)', 'Liège'),
  R('ville', 'Liège', 'Liège (principauté)', 'Liège'),
  R('ville', 'Delft', 'Pays-Bas', 'Hollande'), R('ville', 'Gouda', 'Pays-Bas', 'Hollande'),
  R('ville', 'Leyde', 'Pays-Bas', 'Hollande'), R('ville', 'Haarlem', 'Pays-Bas', 'Hollande'),
  R('ville', 'Amsterdam', 'Pays-Bas', 'Hollande'), R('ville', 'Dordrecht', 'Pays-Bas', 'Hollande'),
  R('ville', 'La Haye', 'Pays-Bas', 'Hollande'), R('ville', 'Alkmaar', 'Pays-Bas', 'Hollande'),
  R('ville', 'Schoonhoven', 'Pays-Bas', 'Hollande'), R('ville', 'Gorinchem', 'Pays-Bas', 'Hollande'),
  R('ville', 'Monikendam', 'Pays-Bas', 'Hollande'),
  R('ville', 'Nimègue', 'Pays-Bas', 'Gueldre'), R('ville', 'Arnhem', 'Pays-Bas', 'Gueldre'),
  R('ville', 'Lochem', 'Pays-Bas', 'Gueldre'), R('ville', 'Asperen', 'Pays-Bas', 'Gueldre'),
  R('ville', 'Hoekem', 'Pays-Bas', 'Gueldre', ['Hoekelem']),
  R('ville', 'Utrecht', 'Pays-Bas', 'Utrecht (seigneurie)'),
  R('ville', 'Kampen', 'Pays-Bas', 'Overijssel'),
  R('ville', 'Groningue', 'Pays-Bas', 'Frise', ['Groningen']),
  R('ville', 'Middelbourg', 'Pays-Bas', 'Zélande', ['Middelburg']),
  // Italie
  R('ville', 'Florence', 'Italie', 'Toscane'), R('ville', 'Sienne', 'Italie', 'Toscane'),
  R('ville', 'Pise', 'Italie', 'Toscane'), R('ville', 'Lucques', 'Italie', 'Toscane'),
  R('ville', 'Arezzo', 'Italie', 'Toscane'),
  R('ville', 'Milan', 'Italie', 'Lombardie'), R('ville', 'Brescia', 'Italie', 'Lombardie'),
  R('ville', 'Crémone', 'Italie', 'Lombardie'), R('ville', 'Piacenza', 'Italie', 'Lombardie'),
  R('ville', 'Plaisance', 'Italie', 'Lombardie'), R('ville', 'Vérone', 'Italie', 'Lombardie'),
  R('ville', 'Bologne', 'Italie', 'Émilie-Romagne'), R('ville', 'Parme', 'Italie', 'Émilie-Romagne'),
  R('ville', 'Modène', 'Italie', 'Émilie-Romagne'), R('ville', 'Ferrare', 'Italie', 'Émilie-Romagne'),
  R('ville', 'Rome', 'Italie', 'Latium'), R('ville', 'Anagni', 'Italie', 'Latium'),
  R('ville', 'Viterbe', 'Italie', 'Latium'), R('ville', 'Orvieto', 'Italie', 'Ombrie'),
  R('ville', 'Pérouse', 'Italie', 'Ombrie'), R('ville', 'Gênes', 'Italie', 'Ligurie'),
  R('ville', 'Savone', 'Italie', 'Ligurie'),
  R('ville', 'Padoue', 'Italie', 'Vénétie'), R('ville', 'Venise', 'Italie', 'Vénétie'),
  R('ville', 'Vercelli', 'Italie', 'Piémont'), R('ville', 'Turin', 'Italie', 'Piémont'),
  R('ville', 'Asti', 'Italie', 'Piémont'),
  R('ville', 'Naples', 'Italie', 'Campanie'), R('ville', 'Bénévent', 'Italie', 'Campanie', ['Benevento']),
  R('ville', 'Capoue', 'Italie', 'Campanie'),
  // Saint-Empire
  R('ville', 'Strasbourg', 'Saint-Empire', 'Alsace'), R('ville', 'Colmar', 'Saint-Empire', 'Alsace'),
  R('ville', 'Bâle', 'Saint-Empire', 'Alémanie'), R('ville', 'Constance', 'Saint-Empire', 'Alémanie'),
  R('ville', 'Ulm', 'Saint-Empire', 'Alémanie'), R('ville', 'Esslingen', 'Saint-Empire', 'Alémanie'),
  R('ville', 'Reutlingen', 'Saint-Empire', 'Alémanie'), R('ville', 'Berne', 'Saint-Empire', 'Alémanie'),
  R('ville', 'Cologne', 'Saint-Empire', 'Rhénanie'), R('ville', 'Mayence', 'Saint-Empire', 'Rhénanie'),
  R('ville', 'Trèves', 'Saint-Empire', 'Rhénanie'), R('ville', 'Spire', 'Saint-Empire', 'Rhénanie'),
  R('ville', 'Worms', 'Saint-Empire', 'Rhénanie'), R('ville', 'Dortmund', 'Saint-Empire', 'Westphalie'),
  R('ville', 'Essen', 'Saint-Empire', 'Westphalie'), R('ville', 'Münster', 'Saint-Empire', 'Westphalie', ['Munster']),
  R('ville', 'Kempen', 'Saint-Empire', 'Westphalie'), R('ville', 'Clèves', 'Saint-Empire', 'Rhénanie'),
  R('ville', 'Aix-la-Chapelle', 'Saint-Empire', 'Rhénanie', ['Aix la Chapelle']),
  R('ville', 'Pforzheim', 'Saint-Empire', 'Souabe'),
  R('ville', 'Nuremberg', 'Saint-Empire', 'Franconie'), R('ville', 'Ratisbonne', 'Saint-Empire', 'Bavière'),
  R('ville', 'Lübeck', 'Saint-Empire', 'Allemagne du Nord'), R('ville', 'Hambourg', 'Saint-Empire', 'Allemagne du Nord'),
  R('ville', 'Prague', 'Bohême', 'Bohême'),
  // France — Lorraine (frontière Empire/Royaume, rattachement affiché à titre d’amorce)
  R('ville', 'Metz', 'Lorraine', 'Lorraine'), R('ville', 'Toul', 'Lorraine', 'Lorraine'),
  R('ville', 'Verdun', 'Lorraine', 'Lorraine'), R('ville', 'Épinal', 'Lorraine', 'Lorraine'),
  R('ville', 'Neufchâteau', 'Lorraine', 'Lorraine'),
  // Angleterre / péninsule ibérique / Baltique
  R('ville', 'Londres', 'Angleterre'), R('ville', 'Oxford', 'Angleterre'),
  R('ville', 'Cambridge', 'Angleterre'), R('ville', 'Exeter', 'Angleterre'),
  R('ville', 'York', 'Angleterre', 'Yorkshire'), R('ville', 'Canterbury', 'Angleterre', 'Kent'),
  R('ville', 'Dorchester', 'Angleterre'), R('ville', 'Reading', 'Angleterre'),
  R('ville', 'Valladolid', 'Castille'), R('ville', 'Salamanque', 'Castille'),
  R('ville', 'Lisbonne', 'Portugal'), R('ville', 'Coïmbre', 'Portugal'),
  R('ville', 'Cracovie', 'Pologne'), R('ville', 'Stendal', 'Saint-Empire', 'Saxe'),
];

/* ——— Index de reconnaissance ——— */

const INDEX = new Map(); // clé normalisée (mots joints) -> entrée
for (const e of LIEU_REF) {
  for (const label of [e.l, ...(e.v || [])]) {
    const key = normalizeValue(label);
    if (!INDEX.has(key)) INDEX.set(key, e);
  }
}

const CONNECTORS = new Set(['de', 'du', 'des', 'd', 'en', 'le', 'la', 'les', 'et', 'sur', 'sous', 'au', 'aux', 'a', 'à']);
const MAX_GRAM = 4;

/**
 * Décompose une valeur de lieu (forme nettoyée type « Île de France Paris »)
 * en composantes et la restitue au format cible « Pays / Région / Ville ».
 *
 * Retourne { rendu, parts, composantes, inconnues, ecarts, complet }.
 */
export function mapLieu(raw) {
  let cleaned = stripPunctuation(String(raw || '')).trim();
  if (!cleaned) return null;

  // Forme « Diocèse de X » : la mention est un niveau ecclésial, pas un toponyme.
  let mention = null;
  const dm = cleaned.match(/^Dioc[èe]se\s+de\s+(.+)$/i);
  if (dm) {
    mention = 'diocèse';
    cleaned = dm[1].trim();
  }

  const words = cleaned.split(/\s+/);
  const norm = words.map((w) => normalizeValue(w));

  const parts = []; // { mot, entree }
  const inconnues = [];
  let i = 0;
  while (i < words.length) {
    let matched = false;
    for (let n = Math.min(MAX_GRAM, words.length - i); n >= 1; n--) {
      const key = norm.slice(i, i + n).join(' ');
      const e = INDEX.get(key);
      if (e) {
        parts.push({ mot: words.slice(i, i + n).join(' '), entree: e });
        i += n;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const w = norm[i];
      if (CONNECTORS.has(w)) i += 1; // connecteur entre deux composantes
      else {
        inconnues.push(words[i]);
        i += 1;
      }
    }
  }
  if (parts.length === 0) return null;

  const paysE = parts.find((p) => p.entree.t === 'pays');
  const regionE = parts.find((p) => p.entree.t === 'region');
  const villeE = parts.find((p) => p.entree.t === 'ville');

  const pays = paysE ? paysE.entree.l : regionE ? regionE.entree.p : villeE ? villeE.entree.p : null;
  const region = regionE ? regionE.entree.l : villeE ? villeE.entree.r : null;
  const ville = villeE ? villeE.entree.l : null;

  const ecarts = [];
  if (villeE && regionE && villeE.entree.r && villeE.entree.r !== regionE.entree.l) {
    ecarts.push(`« ${villeE.entree.l} » est rattaché à « ${villeE.entree.r} » dans le référentiel — la source affirme « ${regionE.entree.l} »`);
  }
  const secondVilles = parts.filter((p) => p.entree.t === 'ville' && p !== villeE).map((p) => p.entree.l);
  if (secondVilles.length) ecarts.push(`autre(s) toponyme(s) détecté(s) : ${secondVilles.join(', ')}`);

  const composantes = [pays, region, ville].filter(Boolean);
  if (!composantes.length) return null;
  const ecarts2 = [...ecarts];
  if (mention) ecarts2.unshift(`mention « ${mention} » conservée comme attribut du lieu (le lieu est bien « ${cleaned} »)`);
  return {
    rendu: composantes.join(' / '),
    parts: [
      pays ? { niveau: 'pays', label: pays } : null,
      region ? { niveau: 'région', label: region } : null,
      ville ? { niveau: 'ville', label: ville } : null,
    ].filter(Boolean),
    composantes,
    inconnues,
    ecarts: ecarts2,
    complet: inconnues.length === 0,
  };
}

/** Rendu cible pour un type sémantique donné (null = pas de rendu applicable). */
export function mapToTarget(type, value) {
  if (type === 'lieu') return mapLieu(value);
  return null;
}
