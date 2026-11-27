/**
 * Micro-serveur du dashboard (livérable 3) : sert l'inventaire JSON et l'UI
 * statique. Lecture seule ; binds par défaut sur 127.0.0.1 (HOST=0.0.0.0 pour
 * le conteneur Docker).
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { readValues } from './values.js';
import { groupValues, aggregateValues } from './analysis.js';
import { mapToTarget } from './mapping.js';
import { sanitizeTargetPatch, withOverrides } from './target.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';
const INVENTORY_FILE = process.env.INVENTORY_FILE || path.join(ROOT, 'output', 'inventory.json');
const VALUES_DIR = process.env.VALUES_DIR || path.join(path.dirname(INVENTORY_FILE), 'values');
const TARGET_FILE = process.env.TARGET_FILE || path.join(path.dirname(INVENTORY_FILE), 'target-model.json');
const TARGET_OVERRIDES_FILE =
  process.env.TARGET_OVERRIDES_FILE || path.join(path.dirname(INVENTORY_FILE), 'target-overrides.json');
const valuesCache = new Map();
const analysisCache = new Map();
const targetValuesCache = new Map(); // type → { sig, payload } — valeurs agrégées par type cible

let cache = { mtimeMs: -1, data: null };
let targetCache = { sig: null, model: null, modelMtime: -1, ovr: {}, ovrMtime: -1, merged: null };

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

/**
 * Modèle cible servi = base (règles) + overrides fusionnés à la volée.
 * La base pure est reconstruite depuis le fichier (l'artefact peut avoir été
 * régénéré avec des overrides déjà appliqués : `base` contient alors les
 * fiches d'origine), puis les overrides courants sont replaqués — un chemin
 * retiré du fichier d'overrides revient donc à sa règle sans re-build.
 */
function readTarget() {
  const file = readTargetModel();
  const ovr = readTargetOvr();
  const sig = `${targetCache.modelMtime}|${targetCache.ovrMtime}`;
  if (targetCache.sig !== sig) {
    const pure = { ...file, fields: { ...file.fields } };
    for (const [p, fiche] of Object.entries(file.base || {})) pure.fields[p] = fiche;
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

export function createApp() {
  const app = express();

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

    let invMtime = -1;
    try {
      invMtime = fs.statSync(INVENTORY_FILE).mtimeMs; // proxy : `npm run extract` réécrit inventaire + valeurs ensemble
    } catch {
      /* inventaire absent — readValuesCached répond */
    }
    const sig = `${targetCache.sig}|${invMtime}`;
    let entry = targetValuesCache.get(type);
    if (!entry || entry.sig !== sig || req.query.refresh === '1') {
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
      };
      targetValuesCache.set(type, entry);
    }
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
    const clean = sanitizeTargetPatch(req.body || {});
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
