/**
 * Micro-serveur du dashboard (livérable 3) : sert l'inventaire JSON et l'UI
 * statique. Lecture seule ; binds par défaut sur 127.0.0.1 (HOST=0.0.0.0 pour
 * le conteneur Docker).
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';
const INVENTORY_FILE = process.env.INVENTORY_FILE || path.join(ROOT, 'output', 'inventory.json');

let cache = { mtimeMs: -1, data: null };

function readInventory() {
  const stat = fs.statSync(INVENTORY_FILE);
  if (cache.mtimeMs !== stat.mtimeMs) {
    cache = { mtimeMs: stat.mtimeMs, data: JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8')) };
  }
  return cache.data;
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

export function createApp() {
  const app = express();

  app.get('/api/health', (req, res) => {
    let generatedAt = null;
    try {
      generatedAt = readInventory().meta.generatedAt;
    } catch {
      /* inventaire pas encore généré */
    }
    res.json({ ok: true, inventoryFile: INVENTORY_FILE, generatedAt });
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

  app.use(express.static(path.join(ROOT, 'public')));
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp().listen(PORT, HOST, () => {
    console.log(`Dashboard DataQuality : http://${HOST}:${PORT} (inventaire : ${INVENTORY_FILE})`);
  });
}
