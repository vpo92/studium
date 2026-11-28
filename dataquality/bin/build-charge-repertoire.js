/**
 * Répertoire des charges — dérivation depuis l'inventaire.
 *
 * Le type cible `charge` ({ intituléNormalisé, employeur?, période?, lieu?, uri? })
 * suppose un répertoire fermé d'intitulés normalisés (« avocat », « maître-régent »,
 * « chanoine »…). Ce binaire le construit : il parcourt les valeurs distinctes des
 * 25 feuilles typées `charge` (profils output/values/) et applique à chacune la
 * transformation valeur → { fonction, employeur?, lieu?, discipline?, période? }.
 *
 *   node bin/build-charge-repertoire.js
 *
 * Sorties :
 *   output/charge-repertoire.json        — intitulés normalisés + employeurs + exemples
 *   output/charge-transformations.json   — une entrée par valeur distincte (par fiche)
 *
 * Les formes non résolues (récits, actes, lieux seuls) sont comptabilisées et
 * échantillonnées : elles alimentent les propositions d'extension du répertoire,
 * jamais des valeurs libres (cf. docs/mode-operatoire-modele-cible.md).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIEU_REF } from '../src/mapping.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const VALUES_DIR = path.join(ROOT, 'output', 'values');

/* ——— entrée : feuilles typées charge du modèle cible ——— */

const model = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'target-model.json'), 'utf8'));
const chargePaths = new Map(
  Object.entries(model.fields)
    .filter(([, f]) => f.type === 'charge' && /^R1/.test(f.rule || ''))
    .map(([p]) => [p, p.split('.')[1].replace('[].value', '')])
);

/* ——— référentiels approximatifs (lieux, institutions) ———
 * L'extraction simplifiée ne produit plus les index `meta.places` /
 * `meta.institutions`. Si d'anciennes tables sont encore sur disque on les
 * utilise ; sinon on se rabat sur le référentiel de lieux de `src/mapping.js`
 * (villes/régions/pays éditorialisés) et sur les feuilles `value` typées
 * `institution` du modèle cible. */

const norm = (s) => String(s)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[$£&=]/g, ' ')
  .trim().toLowerCase().replace(/\s+/g, ' ')
  .replace(/[()[\].,;:!?«»"'’]+/g, '');

const places = new Set();
const placeOcc = new Map();
const institutions = new Set();
let legacyMetaIndexes = 0;
for (const f of fs.readdirSync(VALUES_DIR)) {
  if (!/_meta_(places|institutions)__/.test(f)) continue;
  legacyMetaIndexes += 1;
  const bag = /places/.test(f) ? places : institutions;
  for (const [v, n] of JSON.parse(fs.readFileSync(path.join(VALUES_DIR, f), 'utf8')).values) {
    const x = norm(v);
    if (!x) continue;
    bag.add(x);
    if (/places/.test(f)) placeOcc.set(x, (placeOcc.get(x) || 0) + n);
  }
}

/* Villes avérées : toponymes fréquents des index (un titre rare comme « Prêtre »
   indexé par erreur dans meta.places ne devient pas un critère d'élimination). */
const CITIES = new Set();
if (legacyMetaIndexes > 0) {
  for (const [k, n] of placeOcc) if (n >= 150) CITIES.add(k);
} else {
  console.warn(
    '⚠ Index meta.places/meta.institutions absents (extraction simplifiée) : ' +
      'référentiels de repli = LIEU_REF (mapping.js) + feuilles typées institution.'
  );
  for (const e of LIEU_REF) {
    for (const label of [e.l, ...(e.v || [])]) {
      const k = norm(label);
      if (!k) continue;
      places.add(k);
      if (e.t === 'ville') CITIES.add(k);
    }
  }
  const institutionPaths = new Set(
    Object.entries(model.fields)
      .filter(([, f]) => f.type === 'institution' && /^R1/.test(f.rule || ''))
      .map(([p]) => p)
  );
  for (const f of fs.readdirSync(VALUES_DIR)) {
    if (!/_value__/.test(f)) continue;
    const j = JSON.parse(fs.readFileSync(path.join(VALUES_DIR, f), 'utf8'));
    if (!institutionPaths.has(j.path)) continue;
    for (const [v] of j.values) {
      const k = norm(v);
      // formes courtes et non narratives seulement (« Parlement de Paris »,
      // jamais une phrase datée « Paris %1464%. »)
      if (k && k.length >= 4 && k.length <= 48 && !/[%\d]/.test(k)) institutions.add(k);
    }
  }
}

/* ——— lexiques de la transformation ——— */

const INST_KEYWORDS = new Set(['parlement', 'chatelet', 'chatellet', 'cour', 'curie', 'universite', 'college',
  'couvent', 'chapitre', 'dioece', 'abbaye', 'monastere', 'prieure', 'hopital', 'hotel-dieu', 'faculte',
  'conseil', 'officialite', 'bailliage', 'senechaussee', 'prevote', 'collegiale', 'cathedrale', 'eglise',
  'ordre', 'religion', 'confrerie', 'chambre', 'auditoire', 'roi', 'reine', 'dauphin', 'pape', 'empereur',
  'duc', 'duche', 'comte', 'comtesse', 'cardinal', 'archeveque', 'eveque', 'seigneur', 'ville', 'commune',
  'cite', 'nation', 'concile', 'tribunal', 'hospice', 'chartreuse', 'ecole', 'patriarche', 'chapelle',
  'doyenne', 'archipretre', 'collegiale', 'mense', 'fabrique']);

const DISCIPLINES = new Set(['theologie', 'decret', 'decrets', 'droit', 'arts', 'medecine', 'philosophie',
  'canon', 'civil', 'grammaire', 'logique', 'arithmetique', 'musique', 'astronomie']);

/* Têtes qui sont des noms de titre personnel (évêque, duc…) : ce sont d'abord
   des fonctions ou des employeurs-personnes, jamais rejetées comme « institution ». */
const PERSON_TITLES = new Set(['roi', 'reine', 'dauphin', 'pape', 'empereur', 'duc', 'duche', 'comte',
  'comtesse', 'cardinal', 'archeveque', 'eveque', 'seigneur', 'patriarche']);
const INSTITUTION_HEAD_STOP = new Set([...INST_KEYWORDS].filter((k) => !PERSON_TITLES.has(k)));
const PERSON_TITLE_RE = /\b(roi|reine|dauphin|pape|empereur|duc|comtesse|comte|cardinal|archeveque|archevêque|eveque|évêque|patriarche)\s+de\s+([\p{L}'’\- ]{2,25}?)(?=[,.;:)\s]|$)/iu;

const STOP_HEADS = new Set(['il', 'elle', 'on', 'le', 'la', 'les', 'un', 'une', 'son', 'sa', 'ces', 'cet',
  'apres', 'avant', 'pendant', 'durant', 'lors', 'lorsque', 'vers', 'environ', 'depuis', 'peut', 'deux',
  'trois', 'quatre', 'quinze', 'vingt', 'cent', 'mille', 'premiere', 'premier', 'derniere', 'grand',
  'plusieurs', 'tout', 'tous', 'toute', 'autre', 'autres', 'comme', 'ensuite', 'encore', 'aussi', 'car',
  'mais', 'ou', 'et', 'qui', 'que', 'si', 'par', 'pour', 'sur', 'sous', 'chez', 'sans', 'avec', 'entre',
  'selon', 'malgre', 'ainsi', 'alors', 'ici', 'dans', 'quant', 'quand', 'dont', 'devant', 'derriere',
  'outre', 'parmi', 'tant', 'participe', 'assiste', 'fait', 'fit', 'recoit', 'regoit', 'obtient',
  'sollicite', 'enseigne', 'represente', 'designe', 'prend', 'paie', 'paye', 'adresse', 'presente',
  'preche', 'resigne', 'renonce', 'reside', 'voyage', 'recite', 'detient', 'elabore', 'redige',
  'approuve', 'condamne', 'devient', 'devint', 'demeure', 'figure', 'seant', 'siégeant', 'siegeant',
  'lors', 'aux', 'du', 'des', 'd', 'au']);

const ACTION_WORDS = new Set(['provision', 'expectative', 'supplique', 'demande', 'rescrit', 'reponse',
  'sentence', 'confirmation', 'installation', 'resignation', 'permutation', 'contestation', 'appellation',
  'don', 'present', 'presentation', 'collation', 'trespas']);
const OBJET_WORDS = new Set(['benefice', 'prebende', 'dignite', 'canonicat', 'office', 'charge', 'cure']);

const QUALIFIERS = new Set(['régent', 'clerc', 'lai', 'général', 'générale', 'apostolique', 'impérial',
  'publique', 'public', 'ordinaire', 'majeur', 'particulier', 'titulaire', 'coadjuteur']);

/* Orthographes et langues : formes canoniques du répertoire. */
const ALIAS = {
  maitre: 'maître', maitresse: 'maîtresse', maistre: 'maître',
  eveque: 'évêque', evesque: 'évêque', archevesque: 'archevêque',
  theologien: 'théologien', depute: 'député', envoy: 'envoyé',
  nuntius: 'nonce', magister: 'maître', lector: 'lecteur',
  archdeacon: 'archidiacre', dean: 'doyen', abbes: 'abbé',
  senechal: 'sénéchal',
};

const MONTHS_RE = /\b(?:1er|premier|second|deuxi[èe]me|troisi[èe]me|quatri[èe]me|cinqui[èe]me|[0-3]?\d{1,2}(?:er|eme|ème)?)?\s*(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre)\b/gi;

/* ——— nettoyage d'une valeur ——— */

const ART_RE = /^(de|du|des|la|le|les|l|a|au|aux|en|et|ou|sur|par|pour|sans|avec|donc|or|ni|que|qui|dont|est|fut)$/;

function cleanValue(v) {
  let s = String(v);
  const dates = [...s.matchAll(/%([^%]*)%/g)].map((m) => m[1].trim()).filter((d) => /\d/.test(d));
  s = s.replace(/%[^%]*%/g, ' ');
  s = s.replace(/[$£&]/g, ' ');
  s = s.replace(/=/g, ' ');
  s = s.replace(/\t/g, ' ');
  s = s.replace(/[’‘`]/g, "'");
  s = s.replace(MONTHS_RE, ' ');
  s = s.replace(/^[\s/•·;.,:?¡]+/, '');
  s = s.replace(/[\s;.,:?)]+$/, '');
  s = s.replace(/\(\s*\)+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return { s, dates };
}

/* ——— tête nominale → intitulé normalisé ——— */

function headNominal(np) {
  if (!np) return null;
  const words = np.trim().split(/\s+/).filter((w) => w && !STOP_HEADS.has(norm(w)));
  if (!words.length) return null;
  let raw = words[0].replace(/^[«»"'().,;:!?-]+/g, '').replace(/[«»"'().,;:!?-]+$/g, '');
  if (!raw || raw.length < 3 || /^\d/.test(raw) || /^[a-z]+\./.test(raw)) return null;
  if (/(^|[^-])['’][a-z]/.test(raw) && raw.length < 8) return null; // « king's » etc.
  if (!/[-–]/.test(raw) && words[1] && QUALIFIERS.has(norm(words[1]))) raw += '-' + words[1].toLowerCase();
  let k = raw.toLowerCase().normalize('NFC');
  if (ALIAS[k] !== undefined) k = ALIAS[k];
  if (!k || STOP_HEADS.has(norm(k)) || INSTITUTION_HEAD_STOP.has(norm(k)) || /^(saint|sainte|st)[ -]/.test(k)) return null;
  return k;
}

/* ——— extraction des compléments (au/à/de + institution ou toponyme) ——— */

function extractComplements(s, from = 0) {
  const out = { employeur: null, employeurRaw: null, lieu: null, discipline: null };
  const re = /\b(au|aux|aupr[èe]s\s+de|dans|en|[èe]s|[àa])\s+(?:le\s+|la\s+|les\s+|l['']\s*)?([\p{L}][\p{L}'’\-]*(?:\s+(?:de|d['']|du|des|à|aux|en|et)\s+[\p{L}][\p{L}'’\-]*){0,3})/giu;
  re.lastIndex = from;
  let m;
  while ((m = re.exec(s))) {
    const phrase = m[2].replace(/[«»"'().,;:]+$/, '');
    const key = norm(phrase);
    const kw = key.split(/\s+/)[0];
    if (!kw || STOP_HEADS.has(kw) || ART_RE.test(kw)) continue;
    if (DISCIPLINES.has(kw)) { out.discipline = out.discipline || kw; continue; }
    if (/^(saint|sainte|st)([ -]|$)/.test(kw + (key[kw.length] || '')) || /^(saint|sainte)-/.test(key)) {
      out.employeur = key; out.employeurRaw = phrase; break;
    }
    if (CITIES.has(key) && !key.includes(' ')) { if (!out.lieu) out.lieu = key; continue; }
    if (INST_KEYWORDS.has(kw) || institutions.has(key) || institutions.has(kw)) { out.employeur = key; out.employeurRaw = phrase; break; }
    if (!out.lieu && (places.has(key) || (places.has(kw) && kw.length > 3))) out.lieu = key;
  }
  if (!out.employeur) {
    const du = s.match(/\b(?:de|du|des|d[''])\s+([\p{L}][\p{L}'’\-]*(?:\s+(?:de|d['']|du|des|à|aux)\s+[\p{L}][\p{L}'’\-]*){0,2})/iu);
    if (du) {
      const phrase = du[1].replace(/[«»"'().,;:]+$/, '');
      const key = norm(phrase);
      const kw = key.split(/\s+/)[0];
      if (kw && !STOP_HEADS.has(kw) && !ART_RE.test(kw)) {
        if (/^(saint|sainte|st)([ -]|$)/.test(kw + (key[kw.length] || ''))) { out.employeur = key; out.employeurRaw = phrase; }
        else if (CITIES.has(key) || CITIES.has(kw) || places.has(key) || places.has(kw)) out.lieu = out.lieu || key;
        else if (INST_KEYWORDS.has(kw) || institutions.has(key)) { out.employeur = key; out.employeurRaw = phrase; }
      }
    }
  }
  if (!out.employeur) {
    const t = s.match(PERSON_TITLE_RE);
    if (t) {
      out.employeur = norm(t[1] + ' de ' + t[2]);
      out.employeurRaw = t[1][0].toUpperCase() + t[1].slice(1).toLowerCase() + ' de ' + t[2].trim();
    }
  }
  return out;
}

const TRIG = /(?:^|\s)(?:au|aux|aupr[èe]s|[àa]|dans|en|[èe]s|de|du|des|sur|pour|comme|vers|parmi|devant|quant|quand|qui|que|dont|lorsque|est|fut)(?:\s|$)/i;

function parseNominalHead(s) {
  const comp = s.match(/^ma[îi]tre des requ[êe]tes/i);
  if (comp) return { fonction: 'maître-des-requêtes', at: comp[0].length };
  const clean = s.replace(/^(?:[ée]lu[e]?|nomm[ée]e?|cr[ée][ée]?|institu[ée]|consacr[ée]|promu)[e]?\s+/i, '');
  const m = clean.match(TRIG);
  const cut = m && m.index !== undefined ? m.index + (m[0].startsWith(' ') ? 1 : 0) : -1;
  const np = (cut > 0 ? clean.slice(0, cut) : clean.slice(0, 45)).replace(/\(.*/, '');
  return { fonction: headNominal(np), at: cut > 0 ? cut : Math.min(clean.length, 45) };
}

/* ——— transformation complète d'une valeur ——— */

function parseValue(v) {
  const { s, dates } = cleanValue(v);
  if (!s || s.length < 3) return { s, statut: 'vide' };
  let fonction = null, employeur = null, employeurRaw = null, lieu = null, discipline = null, from = 0;

  const paren = s.match(/^\s*([\p{L} '’\-]{2,30}?)\s*\(\s*([^:()]{2,60}?)\s*:\s*(.{2,})$/u);
  if (paren) {
    // « Lieu (institution : fonction …) » — motif très fréquent (nations, facultés).
    const g1 = norm(paren[1]);
    if (places.has(g1) || INST_KEYWORDS.has(g1.split(/\s+/)[0])) lieu = lieu || g1.split(' ')[0];
    else fonction = headNominal(paren[1]);
    const inst = norm(paren[2]);
    const kw = inst.split(/\s+/)[0];
    if (INST_KEYWORDS.has(kw) || institutions.has(inst) || /^(saint|sainte|st)[ -]/.test(inst)) {
      employeur = inst; employeurRaw = paren[2].trim();
    } else if (places.has(inst)) lieu = lieu || inst;
    const r = parseValue(paren[3]);
    fonction = fonction || r.fonction;
    employeur = employeur || r.employeur;
    employeurRaw = employeurRaw || r.employeurRaw;
    lieu = lieu || r.lieu;
    discipline = discipline || r.discipline;
  } else {
    const h = parseNominalHead(s);
    fonction = h.fonction;
    from = h.at;
    if (!fonction) {
      const lund = s.match(/\b(?:l['’]un|un|l['’]une)\s+des?\s+(?:[\p{L}'’\-]+\s+){0,4}?(ma[îi]tres?|docteurs?|[ée]tudiants?|chanoines?|procureurs?|envoy[ée]s?|repr[ée]sentants?|membres?|d[ée]put[ée]s?|arbitres?|religieux|th[ée]ologiens?|fr[èe]res|licenci[ée]s?|bacheliers?|notaires?|avocats?|[ée]v[êe]ques?|m[ao]gistri)\b/iu);
      if (lund) fonction = headNominal(lund[1]);
      if (!fonction) {
        const n = s.match(/\b(?:comme|en tant que|fait fonction de|exerce la charge de|charg[ée]e? de la fonction de|remplit la fonction de)\s+([\p{L} '’\-]{3,40}?)(?=\s+(?:au|aux|[àa]|aupr[èe]s|de|du|des|en|pour|dans|[.,;:]|$))/iu);
        if (n) fonction = headNominal(n[1]);
        from = n ? (n.index || 0) + n[0].length : 0;
      }
    }
    const c = extractComplements(s, from);
    employeur = employeur || c.employeur;
    employeurRaw = employeurRaw || c.employeurRaw;
    lieu = lieu || c.lieu;
    discipline = discipline || c.discipline;
    if (fonction && CITIES.has(norm(fonction))) {
      // la « tête » est une ville (« Paris … », « Cologne, … ») : lieu, pas fonction.
      lieu = lieu || norm(fonction);
      fonction = null;
    }
  }

  let statut;
  if (employeur && fonction && employeur.startsWith(norm(fonction) + ' de ')) {
    // « Archevêque de Sens » : le complément duplique l'intitulé → siège = lieu.
    const x = employeur.slice(norm(fonction).length + 4);
    employeur = null;
    lieu = lieu || x;
  }
  if (fonction && (ACTION_WORDS.has(fonction) || OBJET_WORDS.has(fonction))) statut = 'acte';
  else if (fonction) statut = employeur || lieu || discipline ? 'ok' : 'fonction_seule';
  else if (lieu || employeur) statut = 'sans_fonction';
  else statut = 'recit';
  return { s, fonction, employeur, employeurRaw, lieu, discipline, periode: dates[0] || null, statut };
}

/* ——— passe sur toutes les valeurs distinctes ——— */

const rep = new Map();
const surfaces = new Map();
const stats = { n: 0, ok: 0, fonctionSeule: 0, acte: 0, sansFonction: 0, recit: 0, vide: 0 };
const transformations = [];

for (const f of fs.readdirSync(VALUES_DIR).filter((x) => /_value__/.test(x))) {
  const j = JSON.parse(fs.readFileSync(path.join(VALUES_DIR, f), 'utf8'));
  if (!chargePaths.has(j.path)) continue;
  const champ = chargePaths.get(j.path);
  for (const [v, count] of j.values) {
    stats.n += count;
    const r = parseValue(v);
    transformations.push({ valeur: String(v), champ, ...r, count });
    if (!r.fonction) {
      if (r.statut === 'vide') stats.vide += count;
      else if (r.statut === 'recit') stats.recit += count;
      else stats.sansFonction += count;
      continue;
    }
    if (r.statut === 'acte') stats.acte += count;
    else if (r.statut === 'fonction_seule') stats.fonctionSeule += count;
    else stats.ok += count;
    if (!rep.has(r.fonction)) rep.set(r.fonction, { occ: 0, valeurs: 0, employeurs: new Map(), lieux: new Map(), disciplines: new Map(), exemples: [], acte: r.statut === 'acte' });
    const e = rep.get(r.fonction);
    e.occ += count;
    e.valeurs += 1;
    if (r.employeur) {
      e.employeurs.set(r.employeur, (e.employeurs.get(r.employeur) || 0) + count);
      if (r.employeurRaw) {
        if (!surfaces.has(r.employeur)) surfaces.set(r.employeur, new Map());
        const sf = surfaces.get(r.employeur);
        sf.set(r.employeurRaw.trim(), (sf.get(r.employeurRaw.trim()) || 0) + count);
      }
    }
    if (r.lieu) e.lieux.set(r.lieu, (e.lieux.get(r.lieu) || 0) + count);
    if (r.discipline) e.disciplines.set(r.discipline, (e.disciplines.get(r.discipline) || 0) + count);
    if (e.exemples.length < 6 && count >= 2) e.exemples.push({ valeur: String(v).replace(/\s+/g, ' ').trim().slice(0, 140), count, fonction: r.fonction, employeur: r.employeurRaw || r.employeur, lieu: r.lieu, discipline: r.discipline, periode: r.periode });
  }
}

/* fusion pluriel → singulier attesté (« maîtres » → « maître ») */
for (const k of [...rep.keys()]) {
  if (!/[^aeiouèêë]s$/.test(k)) continue;
  const base = k.replace(/s$/, '');
  if (!rep.has(base)) continue;
  const from = rep.get(k);
  const to = rep.get(base);
  to.occ += from.occ;
  to.valeurs += from.valeurs;
  for (const [key, n] of from.employeurs) to.employeurs.set(key, (to.employeurs.get(key) || 0) + n);
  for (const [key, n] of from.lieux) to.lieux.set(key, (to.lieux.get(key) || 0) + n);
  for (const [key, n] of from.disciplines) to.disciplines.set(key, (to.disciplines.get(key) || 0) + n);
  to.acte = to.acte && from.acte;
  to.exemples = [...to.exemples, ...from.exemples].slice(0, 6);
  rep.delete(k);
}

const topMap = (m, n = 8) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, occ]) => ({ nom: key, occ }));
const now = new Date().toISOString();

const repertoire = {
  meta: {
    generatedAt: now,
    tool: 'studium-dataquality/bin/build-charge-repertoire.js',
    source: 'output/values/*_value__*.json (profils des feuilles charge)',
    modele: 'output/target-model.json (règles v' + (model.meta?.rulesVersion || '?') + ')',
    valeurStatut: {
      ok: 'intitulé + complément résolus',
      fonction_seule: 'intitulé seul, pas de complément détecté',
      acte: "forme d'acte (provision, expectative…) plutôt que charge : à requalifier",
      sans_fonction: 'lieu/employeur seuls, intitulé absent : à requalifier vers lieu ou institution',
      recit: 'narration non résolue par la règle : extraction manuelle ou enrichissement du répertoire',
    },
    stats: {
      occurrences: stats.n,
      fonctionResolue: stats.ok + stats.fonctionSeule,
      tauxResolution: Math.round((100 * (stats.ok + stats.fonctionSeule + stats.acte)) / stats.n) / 100,
      acte: stats.acte,
      sansFonction: stats.sansFonction,
      recit: stats.recit,
      vide: stats.vide,
      intitulés: rep.size,
    },
  },
  intitules: [...rep.entries()]
    .sort((a, b) => b[1].occ - a[1].occ)
    .map(([intitulé, e]) => ({
      intituléNormalisé: intitulé,
      statut: e.acte ? 'acte — à requalifier' : e.occ < 5 ? 'proposition d\'extension (rare)' : 'répertoire',
      occurrences: e.occ,
      valeursDistinctes: e.valeurs,
      employeurs: topMap(e.employeurs).map((x) => ({ ...x, surface: (surfaces.get(x.nom) && [...surfaces.get(x.nom).entries()].sort((a, b) => b[1] - a[1])[0] || [x.nom])[0] })),
      lieux: topMap(e.lieux, 5),
      disciplines: topMap(e.disciplines, 5),
      exemples: e.exemples,
    })),
};

const recitExemples = transformations
  .filter((t) => t.statut === 'recit' || t.statut === 'sans_fonction')
  .sort((a, b) => b.count - a.count)
  .slice(0, 60)
  .map(({ valeur, champ, statut, lieu, employeur }) => ({ valeur: valeur.replace(/\s+/g, ' ').slice(0, 160), champ, statut, lieu, employeur }));
repertoire.meta.exemplesNonResolus = recitExemples;

fs.writeFileSync(path.join(ROOT, 'output', 'charge-repertoire.json'), JSON.stringify(repertoire, null, 1) + '\n');
// volumineux et régénérables : sortis du versionnement (cf. .gitignore)
fs.writeFileSync(path.join(ROOT, 'output', 'charge-transformations.json'), JSON.stringify({
  meta: { generatedAt: now, tool: 'studium-dataquality/bin/build-charge-repertoire.js', valeurs: transformations.length, occurrences: stats.n },
  transformations: transformations.map(({ s, ...t }) => t),
}) + '\n');

const fmt = (n) => Number(n).toLocaleString('fr-FR');
console.log(`Répertoire écrit : output/charge-repertoire.json (${fmt(repertoire.intitules.length)} intitulés normalisés)`);
console.log(`Transformations  : output/charge-transformations.json (${fmt(transformations.length)} valeurs, ${fmt(stats.n)} occurrences)`);
console.log(`  résolues ${fmt(stats.ok + stats.fonctionSeule)} (${Math.round((100 * (stats.ok + stats.fonctionSeule)) / stats.n)} %) · actes ${fmt(stats.acte)} · sans fonction ${fmt(stats.sansFonction)} · récits ${fmt(stats.recit)} · vides ${fmt(stats.vide)}`);
console.log('  top intitulés :');
for (const i of repertoire.intitules.slice(0, 25)) {
  console.log(`    ${fmt(i.occurrences).padStart(7)}  ${i.intituléNormalisé}`);
}
