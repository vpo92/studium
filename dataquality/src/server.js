/**
 * Micro-serveur du dashboard (livérable 3) : sert l'inventaire JSON et l'UI
 * statique. Bind par défaut sur 127.0.0.1 (HOST=0.0.0.0 pour le conteneur
 * Docker). Seules écritures : les fichiers d'édition locale du modèle cible
 * (`target-overrides.json`, `target-types.json`) — jamais la base MongoDB.
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { readValues } from './values.js';
import { groupValues, aggregateValues } from './analysis.js';
import { mapToTarget } from './mapping.js';
import { categoryFor } from './classifiers.js';
import {
  sanitizeTargetPatch,
  withOverrides,
  sanitizeTypeKey,
  sanitizeTypeDef,
  withTypes,
  containersUsingType,
  SEMANTIC_TYPES,
  TYPE_FIELDS,
} from './target.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';
const INVENTORY_FILE = process.env.INVENTORY_FILE || path.join(ROOT, 'output', 'inventory.json');
const VALUES_DIR = process.env.VALUES_DIR || path.join(path.dirname(INVENTORY_FILE), 'values');
const TARGET_FILE = process.env.TARGET_FILE || path.join(path.dirname(INVENTORY_FILE), 'target-model.json');
const TARGET_OVERRIDES_FILE =
  process.env.TARGET_OVERRIDES_FILE || path.join(path.dirname(INVENTORY_FILE), 'target-overrides.json');
const TARGET_TYPES_FILE =
  process.env.TARGET_TYPES_FILE || path.join(path.dirname(INVENTORY_FILE), 'target-types.json');
const valuesCache = new Map();
const analysisCache = new Map();
const targetValuesCache = new Map(); // type → { sig, payload } — valeurs agrégées par type cible

let cache = { mtimeMs: -1, data: null };
let targetCache = { sig: null, model: null, modelMtime: -1, ovr: {}, ovrMtime: -1, merged: null };
let typesCache = { mtimeMs: -2, store: null }; // -2 = « jamais lu » ; -1 = fichier absent

function clampInt(raw, fallback, min, max) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function readInventory() {
  const stat = fs.statSync(INVENTORY_FILE);
  if (cache.mtimeMs !== stat.mtimeMs) {
    cache = { mtimeMs: stat.mtimeMs, data: JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8')) };
  }
  return cache.data;
}

function readTargetModel() {
  const mtime = fs.statSync(TARGET_FILE).mtimeMs;
  if (targetCache.modelMtime !== mtime) {
    targetCache.model = JSON.parse(fs.readFileSync(TARGET_FILE, 'utf8'));
    targetCache.modelMtime = mtime;
    targetCache.sig = null;
  }
  return targetCache.model;
}

function readTargetOvr() {
  let mtime;
  try {
    mtime = fs.statSync(TARGET_OVERRIDES_FILE).mtimeMs;
  } catch {
    mtime = -2; // fichier absent : aucune édition
  }
  if (targetCache.ovrMtime !== mtime) {
    targetCache.ovr = mtime === -2 ? {} : JSON.parse(fs.readFileSync(TARGET_OVERRIDES_FILE, 'utf8')).overrides || {};
    targetCache.ovrMtime = mtime;
    targetCache.sig = null;
  }
  return targetCache.ovr;
}

/** Registre local des types cibles (`target-types.json`), absent = code seul. */
function readTypesStore() {
  let mtimeMs = -1;
  try {
    mtimeMs = fs.statSync(TARGET_TYPES_FILE).mtimeMs;
  } catch {
    /* fichier absent : aucun type créé/édité/supprimé */
  }
  if (typesCache.mtimeMs !== mtimeMs) {
    const store = mtimeMs === -1 ? {} : JSON.parse(fs.readFileSync(TARGET_TYPES_FILE, 'utf8'));
    typesCache.store = { types: store.types || {}, removed: store.removed || [] };
    typesCache.mtimeMs = mtimeMs;
  }
  return typesCache.store;
}

function writeTypesStore(store) {
  const payload = {
    updatedAt: new Date().toISOString(),
    tool: 'dashboard dataquality — registre des types cibles',
    doc: 'types = définitions complètes (créations et éditions) ; removed = types du code supprimés. Retirer une entrée = retour à la définition du code.',
    types: store.types,
    removed: store.removed,
  };
  const tmp = TARGET_TYPES_FILE + '.tmp';
  fs.mkdirSync(path.dirname(TARGET_TYPES_FILE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 1) + '\n');
  fs.renameSync(tmp, TARGET_TYPES_FILE);
  typesCache.mtimeMs = -1;
  targetCache.sig = null; // le modèle servi change (types fusionnés)
  targetValuesCache.clear(); // les agrégats par type dépendent des libellés/existence
  analysisCache.clear(); // l'analyse d'un champ affiche le libellé du type
}

/** Copie du store, prête à muter puis à réécrire. */
function cloneTypesStore() {
  const store = readTypesStore();
  return { types: { ...store.types }, removed: [...store.removed] };
}

/**
 * Modèle cible servi = base (règles) + overrides fusionnés à la volée +
 * registre local des types (page « Types cibles »).
 * La base pure est reconstruite depuis le fichier (l'artefact peut avoir été
 * régénéré avec des overrides déjà appliqués : `base` contient alors les
 * fiches d'origine), puis les overrides courants sont replaqués — un chemin
 * retiré du fichier d'overrides revient donc à sa règle sans re-build.
 */
function readTarget() {
  const file = readTargetModel();
  const ovr = readTargetOvr();
  readTypesStore(); // recharge le registre ; son mtime participe à la signature du cache
  const sig = `${targetCache.modelMtime}|${targetCache.ovrMtime}|${typesCache.mtimeMs}`;
  if (targetCache.sig !== sig) {
    const pure = { ...file, fields: { ...file.fields } };
    for (const [p, fiche] of Object.entries(file.base || {})) pure.fields[p] = fiche;
    // Les types effectifs (code + registre) sont fusionnés AVANT les overrides :
    // un override peut légitimement mapper un champ sur un type créé localement.
    pure.types = withTypes(pure.types, readTypesStore());
    targetCache.merged = withOverrides(pure, ovr);
    targetCache.sig = sig;
  }
  return targetCache.merged;
}

function writeOverrides(overrides) {
  const payload = {
    updatedAt: new Date().toISOString(),
    tool: 'dashboard dataquality — éditions manuelles des fiches cibles',
    doc: 'fusionnées par-dessus output/target-model.json ; supprimer une clé = retour à la règle',
    overrides,
  };
  const tmp = TARGET_OVERRIDES_FILE + '.tmp';
  fs.mkdirSync(path.dirname(TARGET_OVERRIDES_FILE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 1) + '\n');
  fs.renameSync(tmp, TARGET_OVERRIDES_FILE);
  targetCache.ovrMtime = -1;
  targetCache.sig = null;
}

function targetMissing(res) {
  res.status(404).json({
    error: 'modèle cible introuvable',
    detail: "générer d'abord « npm run target » (lit output/inventory.json, écrit output/target-model.json)",
  });
  return true;
}

function findNode(inventory, fieldPath) {
  const stack = inventory.categories.flatMap((c) => c.fields);
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.path === fieldPath) return node;
    stack.push(...node.children);
  }
  return null;
}

function readValuesCached(fieldPath) {
  const found = readValues(VALUES_DIR, fieldPath);
  if (!found) return null;
  const prev = valuesCache.get(fieldPath);
  if (prev && prev.mtimeMs === found.mtimeMs) return prev;
  valuesCache.set(fieldPath, found);
  return found;
}

/**
 * Agrégat COMPLET des valeurs d'un type cible : fusion des tables de
 * fréquences de tous les champs mappés sur ce type (nettoyage + ordre des
 * mots ignorés). Mis en cache par type, invalidé quand le modèle cible ou
 * les valeurs exportées changent. Sert à l'onglet « Valeurs cibles » comme
 * aux exports téléchargeables. Retourne null si le type est inconnu.
 */
function typeValuesAggregate(model, type, { refresh = false } = {}) {
  if (!model.types[type]) return null;
  let invMtime = -1;
  try {
    invMtime = fs.statSync(INVENTORY_FILE).mtimeMs; // proxy : `npm run extract` réécrit inventaire + valeurs ensemble
  } catch {
    /* inventaire absent — readValuesCached répond */
  }
  const sig = `${targetCache.sig}|${invMtime}`;
  let entry = targetValuesCache.get(type);
  if (!entry || entry.sig !== sig || refresh) {
    const paths = Object.keys(model.fields).filter(
      (p) => model.fields[p].type === type && model.fields[p].rule !== 'AGG'
    );
    const tables = [];
    let missing = 0;
    for (const p of paths) {
      const found = readValuesCached(p);
      if (!found) {
        missing += 1;
        continue;
      }
      tables.push([p, found.data.values]);
    }
    const { summary, groups } = aggregateValues(tables);
    entry = {
      sig,
      payload: { type, label: model.types[type].label || type, fieldsWithoutValues: missing, summary, groups },
      csv: null, // sérialisations d'export, construites à la demande puis gardées avec l'agrégat
      json: null,
    };
    targetValuesCache.set(type, entry);
  }
  return entry;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Export CSV des valeurs agrégées d'un type : une ligne par variante brute
 * (toutes les valeurs distinctes du type), compteurs cumulés, séparateur
 * « ; » + BOM UTF-8 (Excel français).
 */
export function typeValuesCsv(payload) {
  const header = 'valeur_cible;occurrences_valeur_cible;nb_variantes;variante_brute;occurrences_variante;champs';
  const lines = [header];
  for (const g of payload.groups) {
    for (const v of g.variants) {
      lines.push(
        [
          csvCell(g.canonical),
          String(g.total),
          String(g.variantCount),
          csvCell(v.value),
          String(v.count),
          csvCell(v.fields.join('|')),
        ].join(';')
      );
    }
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/**
 * Export CSV de la table de fréquences d'un champ : une ligne par valeur
 * distincte telle qu'elle est en base (aucun nettoyage), triée par occurrences
 * décroissantes. Séparateur « ; » + BOM UTF-8 (Excel français).
 */
export function fieldValuesCsv(data) {
  const total = data.occurrences || data.values.reduce((acc, [, count]) => acc + count, 0);
  const lines = ['valeur;occurrences;part_%'];
  for (const [value, count] of data.values) {
    const part = total ? ((count / total) * 100).toFixed(2).replace('.', ',') : '';
    lines.push(`${csvCell(value)};${count};${part}`);
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Nom de fichier d'export lisible et sûr pour un chemin de champ. */
function exportBaseName(fieldPath) {
  const clean = String(fieldPath)
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return clean || 'champ';
}

export function createApp() {
  const app = express();

  // Compat proxy en préfixe de chemin (ex. dev : /proxy/3100/types.html).
  // Si le proxy transmet l'URL telle quelle (sans dériver le préfixe), on le
  // retire ici : statique et API répondent sous les deux formes. Les liens et
  // fetchs du front sont relatifs, ils restent cohérents dans les deux cas.
  const PROXY_PREFIX_RE = /^\/proxy\/\d+(?=\/|$)/;
  app.use((req, res, next) => {
    if (PROXY_PREFIX_RE.test(req.url)) req.url = req.url.replace(PROXY_PREFIX_RE, '') || '/';
    next();
  });

  app.get('/api/health', (req, res) => {
    let generatedAt = null;
    let targetAt = null;
    try {
      generatedAt = readInventory().meta.generatedAt;
    } catch {
      /* inventaire pas encore généré */
    }
    try {
      targetAt = readTarget().meta.generatedAt;
    } catch {
      /* modèle cible pas encore généré */
    }
    res.json({ ok: true, inventoryFile: INVENTORY_FILE, generatedAt, targetFile: TARGET_FILE, targetGeneratedAt: targetAt });
  });

  app.get('/api/inventory', (req, res) => {
    try {
      res.json(readInventory());
    } catch (err) {
      res
        .status(404)
        .json({ error: "inventaire introuvable — lancer d'abord « npm run extract »", detail: err.message });
    }
  });

  app.get('/api/field', (req, res) => {
    const fieldPath = req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    try {
      const node = findNode(readInventory(), fieldPath);
      if (!node) return res.status(404).json({ error: `chemin inconnu : ${fieldPath}` });
      res.json(node);
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  // Table de fréquences complète des valeurs distinctes d'un champ (exportée par
  // l'extraction). Pagination par `limit` (défaut 500) + `offset`.
  // `?format=csv` (ou `json`) : export téléchargeable INTÉGRAL, sans pagination.
  app.get('/api/field/values', (req, res) => {
    const fieldPath = req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    const found = readValuesCached(fieldPath);
    if (!found) {
      return res.status(404).json({
        error: `aucune valeur exportée pour « ${fieldPath} »`,
        detail: "relancer « npm run extract » (l'export des valeurs a été ajouté au scanner)",
      });
    }
    const { data } = found;

    const format = (req.query.format || '').toString().toLowerCase();
    if (format === 'csv' || format === 'json') {
      const stamp = new Date().toISOString().slice(0, 10);
      const base = `valeurs-${exportBaseName(fieldPath)}-${stamp}`;
      if (format === 'json') {
        // sérialisations gardées avec l'entrée de cache : invalidées au prochain scan
        if (!found.json) {
          found.json = JSON.stringify(
            { ...data, exportedAt: new Date().toISOString(), values: data.values.map(([value, count]) => ({ value, count })) },
            null,
            2
          );
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${base}.json"`);
        return res.send(found.json);
      }
      if (!found.csv) found.csv = fieldValuesCsv(data);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
      return res.send(found.csv);
    }

    const limit = clampInt(req.query.limit, 500, 1, 20000);
    const offset = clampInt(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const q = (req.query.q || '').toString().trim().toLowerCase();
    const filtered = q ? data.values.filter(([v]) => v.toLowerCase().includes(q)) : data.values;
    res.json({
      path: data.path,
      generatedAt: data.generatedAt,
      approximate: data.approximate,
      distinct: data.distinct,
      occurrences: data.occurrences,
      total: filtered.length,
      slice: filtered.slice(offset, offset + limit).map(([value, count]) => ({ value, count })),
    });
  });

  // Analyse : listing + proposition de regroupement des valeurs similaires
  // (nettoyage ponctuation/casse/accents puis rapprochement par mots triés).
  app.get('/api/field/analysis', (req, res) => {
    const fieldPath = req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    const found = readValuesCached(fieldPath);
    if (!found) {
      return res.status(404).json({
        error: `aucune valeur exportée pour « ${fieldPath} »`,
        detail: "relancer « npm run extract » (l'export des valeurs a été ajouté au scanner)",
      });
    }
    const { data } = found;
    const maxGroups = clampInt(req.query.groups, 60, 1, 5000);

    // Type cible du champ (si modèle cible généré) → permet le rendu « modèle
    // proposé » des regroupements (ex. lieu → « Pays / Région / Ville »).
    let targetType = null;
    try {
      const fiche = readTarget().fields[fieldPath];
      if (fiche && fiche.type && fiche.rule !== 'AGG') targetType = fiche.type;
    } catch {
      /* modèle cible absent : rendu brut uniquement */
    }

    let entry = analysisCache.get(fieldPath);
    if (!entry || entry.mtimeMs !== found.mtimeMs || entry.targetType !== targetType) {
      const { summary, groups } = groupValues(data.values);
      const enriched = groups.map((g) => {
        const cible = mapToTarget(targetType, g.canonical);
        return cible ? { ...g, cible } : g;
      });
      const rendered = enriched.filter((g) => g.cible).length;
      const withEcart = enriched.filter((g) => g.cible && g.cible.ecarts.length).length;
      entry = {
        mtimeMs: found.mtimeMs,
        targetType,
        payload: {
          path: data.path,
          generatedAt: data.generatedAt,
          approximate: data.approximate,
          summary,
          target: targetType
            ? {
                type: targetType,
                label: readTarget().types[targetType]?.label || targetType,
                rendered,
                withEcart,
              }
            : null,
          groups: enriched,
          topValues: data.values.slice(0, 200).map(([value, count]) => ({ value, count })),
        },
      };
      analysisCache.set(fieldPath, entry);
    }
    res.json({ ...entry.payload, groups: entry.payload.groups.slice(0, maxGroups) });
  });

  // Modèle cible complet (version compacte) : typologie, stats, fiche par chemin.
  app.get('/api/target', (req, res) => {
    try {
      res.json(readTarget());
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      res.status(500).json({ error: err.message });
    }
  });

  // Toutes les valeurs identifiées en cible pour un type : agrège les tables de
  // fréquences de TOUS les champs portant ce type (nettoyage + ordre des mots
  // ignoré + fusion entre champs) — alimente la modale de l'onglet « Valeurs
  // cibles ». Pagination par `limit` (défaut 100), recherche `q`, filtre
  // `onlyVariants=1` (valeurs ayant ≥ 2 variantes). L'agrégat complet est mis
  // en cache par type, invalidé quand le modèle cible ou l'inventaire change.
  app.get('/api/target/values', (req, res) => {
    const type = (req.query.type || '').toString();
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    if (!type) return res.status(400).json({ error: 'paramètre « type » requis' });
    if (!model.types[type]) {
      return res
        .status(400)
        .json({ error: `type cible inconnu : ${type}`, detail: 'types disponibles : ' + Object.keys(model.types).join(', ') });
    }

    const entry = typeValuesAggregate(model, type, { refresh: req.query.refresh === '1' });
    const { payload } = entry;

    const q = (req.query.q || '').toString().trim().toLowerCase();
    let groups = payload.groups;
    if (req.query.onlyVariants === '1') groups = groups.filter((g) => g.variantCount > 1);
    if (q) {
      groups = groups.filter(
        (g) => g.canonical.toLowerCase().includes(q) || g.variants.some((v) => v.value.toLowerCase().includes(q))
      );
    }
    const limit = clampInt(req.query.limit, 100, 1, 500);
    const offset = clampInt(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const slice = groups.slice(offset, offset + limit).map((g) => {
      const cible = mapToTarget(type, g.canonical); // rendu « Pays / Région / Ville » pour lieu
      return {
        canonical: g.canonical,
        canonicalEmpty: g.canonicalEmpty,
        source: g.source,
        normalized: g.normalized,
        normalizedForms: g.normalizedForms.slice(0, 4),
        reordered: g.reordered,
        total: g.total,
        variantCount: g.variantCount,
        variantsTruncated: g.variantCount > 30,
        variants: g.variants.slice(0, 30).map((v) => ({ value: v.value, count: v.count, fieldCount: v.fields.length })),
        fieldCount: g.fieldCount,
        fields: g.fields.slice(0, 8),
        cible: cible || undefined,
      };
    });
    res.json({
      type: payload.type,
      label: payload.label,
      fieldsWithoutValues: payload.fieldsWithoutValues,
      summary: payload.summary,
      total: groups.length,
      totalAll: payload.groups.length,
      offset,
      limit,
      slice,
    });
  });

  // Fiche de modélisation cible d'un champ : règle appliquée + gabarit du type.
  app.get('/api/field/target', (req, res) => {
    const fieldPath = req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const fiche = model.fields[fieldPath];
    if (!fiche) {
      return res.status(404).json({
        error: `aucune fiche cible pour « ${fieldPath} »`,
        detail: 'champ non profilé (objet/tableau sans feuille scalaire) ou modèle cible à régénérer',
      });
    }
    res.json({ path: fieldPath, ...fiche, template: model.types[fiche.type] || null, types: undefined, meta: model.meta });
  });

  // Édition de la fiche cible d'un champ (page Analyse → ⚙ Paramétrer).
  // Écriture limitée au fichier d'overrides local ; aucune écriture en base.
  app.put('/api/field/target', express.json({ limit: '16kb' }), (req, res) => {
    const fieldPath = (req.body && req.body.path) || req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    if (!model.fields[fieldPath]) {
      return res.status(404).json({ error: `chemin inconnu du modèle cible : ${fieldPath}` });
    }
    const clean = sanitizeTargetPatch(req.body || {}, model.types);
    if (!clean.ok) return res.status(400).json({ error: clean.error });

    const ovr = { ...readTargetOvr() };
    const now = new Date().toISOString();
    // On n'édite que les rubriques autorisées ; le reste vient de la règle.
    ovr[fieldPath] = { ...clean.patch, editedAt: now };
    writeOverrides(ovr);
    const merged = readTarget();
    res.json({ ok: true, path: fieldPath, fiche: merged.fields[fieldPath], stats: merged.stats, overrideCount: Object.keys(ovr).length });
  });

  // Rétablir la fiche issue des règles (supprime l'override de ce champ).
  app.delete('/api/field/target', (req, res) => {
    const fieldPath = req.query.path;
    if (!fieldPath) return res.status(400).json({ error: 'paramètre « path » requis' });
    const ovr = { ...readTargetOvr() };
    if (!(fieldPath in ovr)) return res.status(404).json({ error: `aucune édition manuelle pour « ${fieldPath} »` });
    delete ovr[fieldPath];
    writeOverrides(ovr);
    const merged = readTarget();
    res.json({ ok: true, path: fieldPath, fiche: merged.fields[fieldPath] || null, stats: merged.stats, overrideCount: Object.keys(ovr).length });
  });

  /* ——— Types cibles (page types.html) : registre + analyse des mappings ——— */

  // Liste des types effectifs, avec origine (code | edited | custom) et usage.
  app.get('/api/types', (req, res) => {
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const store = readTypesStore();
    const fieldCount = new Map();
    for (const f of Object.values(model.fields)) {
      if (f.rule === 'AGG') continue;
      fieldCount.set(f.type, (fieldCount.get(f.type) || 0) + 1);
    }
    const types = Object.entries(model.types).map(([key, def]) => ({
      key,
      ...def,
      origin: store.types[key] ? (SEMANTIC_TYPES[key] ? 'edited' : 'custom') : 'code',
      usage: { fields: fieldCount.get(key) || 0, containers: containersUsingType(key).length },
    }));
    types.sort((a, b) => b.usage.fields - a.usage.fields || a.key.localeCompare(b.key, 'fr'));
    const removed = (store.removed || [])
      .filter((k) => SEMANTIC_TYPES[k])
      .map((k) => ({ key: k, label: SEMANTIC_TYPES[k].label, origin: 'removed', usage: { fields: 0, containers: 0 } }));
    res.json({ generatedAt: model.meta.generatedAt, scalarLeaves: model.stats.scalar, types, removed });
  });

  // Analyse : la liste des champs mappés en cible sur ce type (triée par occurrences).
  app.get('/api/types/:key/fields', (req, res) => {
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const key = req.params.key;
    const def = model.types[key];
    if (!def) return res.status(404).json({ error: `type cible inconnu : ${key}` });
    const fields = Object.entries(model.fields)
      .filter(([, f]) => f.type === key && f.rule !== 'AGG')
      .map(([path, f]) => ({
        path,
        category: categoryFor(path.split('.')[0]).label,
        rule: f.rule,
        sort: f.sort,
        status: f.status,
        cardinalite: f.cardinalite,
        edited: Boolean(f.edited),
        occurrences: f.signals ? f.signals.occurrences : null,
        distinct: f.signals ? f.signals.distinct : null,
        valuesApproximate: f.signals ? Boolean(f.signals.valuesApproximate) : false,
        note: f.note,
      }))
      .sort((a, b) => (b.occurrences || 0) - (a.occurrences || 0) || a.path.localeCompare(b.path, 'fr'));
    const summary = { fields: fields.length, occurrences: 0, distinct: 0, parSort: {}, parStatut: {} };
    for (const f of fields) {
      summary.occurrences += f.occurrences || 0;
      summary.distinct += f.distinct || 0;
      summary.parSort[f.sort] = (summary.parSort[f.sort] || 0) + 1;
      summary.parStatut[f.status] = (summary.parStatut[f.status] || 0) + 1;
    }
    res.json({ type: key, label: def.label || key, definition: def, fields, containers: containersUsingType(key), summary });
  });

  // Export téléchargeable (bouton « ⬇ Télécharger les valeurs » de la page
  // Types cibles) : TOUTES les valeurs agrégées du type — CSV par défaut
  // (une ligne par variante brute), `?format=json` pour l'agrégat complet
  // (groupes, variantes, champs). Aucune pagination : fichier intégral.
  app.get('/api/types/:key/values', (req, res) => {
    const keyClean = sanitizeTypeKey(req.params.key);
    if (!keyClean.ok) return res.status(400).json({ error: keyClean.error });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const entry = typeValuesAggregate(model, keyClean.key, { refresh: req.query.refresh === '1' });
    if (!entry) return res.status(404).json({ error: `type cible inconnu : ${keyClean.key}` });
    const stamp = new Date().toISOString().slice(0, 10);
    if (req.query.format === 'json') {
      if (!entry.json) entry.json = JSON.stringify({ ...entry.payload, exportedAt: new Date().toISOString() });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="valeurs-${keyClean.key}-${stamp}.json"`);
      return res.send(entry.json);
    }
    if (!entry.csv) entry.csv = typeValuesCsv(entry.payload);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="valeurs-${keyClean.key}-${stamp}.csv"`);
    res.send(entry.csv);
  });

  // Créer un type cible (écrit dans target-types.json, jamais dans le code).
  app.post('/api/types', express.json({ limit: '16kb' }), (req, res) => {
    const cleanKey = sanitizeTypeKey(req.body && req.body.key);
    if (!cleanKey.ok) return res.status(400).json({ error: cleanKey.error });
    const clean = sanitizeTypeDef(req.body || {});
    if (!clean.ok) return res.status(400).json({ error: clean.error });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const key = cleanKey.key;
    if (model.types[key]) return res.status(409).json({ error: `type déjà existant : ${key}` });
    const def = {};
    for (const field of Object.keys(TYPE_FIELDS)) def[field] = clean.def[field] || '';
    const store = cloneTypesStore();
    store.types[key] = def;
    store.removed = store.removed.filter((k) => k !== key); // réécriture d'un type supprimé
    writeTypesStore(store);
    const merged = readTarget();
    res.status(201).json({ ok: true, type: merged.types[key], origin: SEMANTIC_TYPES[key] ? 'edited' : 'custom' });
  });

  // Éditer un type cible (patch : seules les rubriques fournies changent).
  app.put('/api/types/:key', express.json({ limit: '16kb' }), (req, res) => {
    const keyClean = sanitizeTypeKey(req.params.key);
    if (!keyClean.ok) return res.status(400).json({ error: keyClean.error });
    const clean = sanitizeTypeDef(req.body || {}, { partial: true });
    if (!clean.ok) return res.status(400).json({ error: clean.error });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const key = keyClean.key;
    const base = model.types[key];
    if (!base) return res.status(404).json({ error: `type cible inconnu : ${key}` });
    const next = { ...base };
    delete next.key;
    for (const [field, v] of Object.entries(clean.def)) next[field] = v;
    const store = cloneTypesStore();
    store.types[key] = next;
    writeTypesStore(store);
    const merged = readTarget();
    res.json({ ok: true, type: merged.types[key], origin: SEMANTIC_TYPES[key] ? 'edited' : 'custom' });
  });

  // Supprimer un type cible — bloqué tant que des champs ou conteneurs l'utilisent.
  app.delete('/api/types/:key', (req, res) => {
    const keyClean = sanitizeTypeKey(req.params.key);
    if (!keyClean.ok) return res.status(400).json({ error: keyClean.error });
    let model;
    try {
      model = readTarget();
    } catch (err) {
      if (err.code === 'ENOENT') return targetMissing(res);
      return res.status(500).json({ error: err.message });
    }
    const key = keyClean.key;
    if (!model.types[key]) return res.status(404).json({ error: `type cible inconnu : ${key}` });
    const usedFields = Object.keys(model.fields).filter((p) => model.fields[p].type === key && model.fields[p].rule !== 'AGG');
    const containers = containersUsingType(key);
    if (usedFields.length > 0 || containers.length > 0) {
      return res.status(409).json({
        error:
          `impossible de supprimer « ${key} » : encore utilisé par ${usedFields.length} champ(s) mappé(s)` +
          (containers.length ? ` et ${containers.length} conteneur(s) du dictionnaire R1` : ''),
        detail: 'remapper les champs (⚙ Paramétrer) et adapter src/target.js avant suppression',
        fields: usedFields.slice(0, 20),
        containers: containers.map((c) => c.name),
      });
    }
    const store = cloneTypesStore();
    delete store.types[key];
    if (SEMANTIC_TYPES[key]) store.removed.push(key); // entrée bouchon : « rétablir » ramène le code
    writeTypesStore(store);
    res.json({ ok: true, key, builtIn: Boolean(SEMANTIC_TYPES[key]) });
  });

  // Rétablir la définition du code : retire l'édition (ou la suppression) locale.
  app.post('/api/types/:key/restore', (req, res) => {
    const keyClean = sanitizeTypeKey(req.params.key);
    if (!keyClean.ok) return res.status(400).json({ error: keyClean.error });
    const key = keyClean.key;
    if (!SEMANTIC_TYPES[key]) {
      return res.status(400).json({ error: `« ${key} » n'est pas un type issu du code`, detail: 'un type créé localement se supprime définitivement' });
    }
    const store = cloneTypesStore();
    if (!store.removed.includes(key) && !store.types[key]) {
      return res.status(404).json({ error: `« ${key} » n'est pas personnalisé localement` });
    }
    store.removed = store.removed.filter((k) => k !== key);
    delete store.types[key];
    writeTypesStore(store);
    const merged = readTarget();
    res.json({ ok: true, type: merged.types[key], origin: 'code' });
  });

  // no-cache : le HTML/JS/CSS est revalidé à chaque navigation (évite d'afficher
  // une ancienne version d'app.js après un déploiement sans rebuild du navigateur).
  app.use(express.static(path.join(ROOT, 'public'), {
    setHeader: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp().listen(PORT, HOST, () => {
    console.log(`Dashboard DataQuality : http://${HOST}:${PORT} (inventaire : ${INVENTORY_FILE})`);
  });
}
