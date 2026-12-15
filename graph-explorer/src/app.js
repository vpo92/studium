import express from 'express';
import { config } from './config.js';
import { loadFiche, listFixtures } from './ficheRepository.js';
import { logger } from './logger.js';
import { buildGraph, GraphError } from './mapper/graph.js';
import { pickReferenceSection } from './mapper/reference.js';
import {
  listTaxonomies,
  refreshTaxonomies,
  saveTaxonomy,
} from './mapper/taxonomyStore.js';
import { buildTaxonomyGraph } from './mapper/taxonomyGraph.js';

function ficheSections(fiche) {
  return [
    {
      key: 'reference',
      label: 'Référence',
      description: 'Métadonnées de niveau fiche',
      value: pickReferenceSection(fiche),
    },
    {
      key: 'identity',
      label: 'Identité',
      description: 'Nom, description, genre, dates, statut',
      value: fiche?.identity ?? null,
    },
    {
      key: 'curriculum',
      label: 'Cursus',
      description: 'Formation, études, grades, collèges',
      value: fiche?.curriculum ?? null,
    },
    {
      key: 'origin',
      label: 'Origine',
      description: 'Naissance, diocèse, mobilité',
      value: fiche?.origin ?? null,
    },
    {
      key: 'professionalCareer',
      label: 'Carrière professionnelle',
      description: 'Fonctions, métiers, missions',
      value: fiche?.professionalCareer ?? null,
    },
  ];
}

function responsePayload(loaded) {
  const fiche = loaded.fiche;
  return {
    reference: String(fiche.reference ?? ''),
    title: fiche.title || '',
    mongoId: fiche._id ? String(fiche._id) : null,
    source: loaded.source,
    sourceLabel: loaded.sourceLabel,
    sections: ficheSections(fiche),
    warnings: loaded.warnings || [],
    scope: ['reference', 'identity', 'curriculum', 'origin', 'professionalCareer'],
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Journal d'accès HTTP sur stdout : indispensable pour diagnostiquer via
  // Dozzle ou `docker logs`, sans polluer avec les assets statiques ni le
  // healthcheck Docker (/api/health, visible seulement en LOG_LEVEL=debug).
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const startedAt = Date.now();
    res.on('finish', () => {
      const meta = {
        method: req.method,
        path: req.originalUrl || req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      };
      if (res.statusCode >= 500) {
        logger.error('Requête API terminée en erreur serveur', meta);
      } else if (req.path === '/api/health') {
        logger.debug('Requête API', meta);
      } else {
        logger.info('Requête API', meta);
      }
    });
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      node: process.version,
      source: config.source,
      mongoConfigured: Boolean(config.mongoUrl),
      scope: ['reference', 'identity', 'curriculum', 'origin', 'professionalCareer'],
    });
  });

  app.get('/api/fixtures', async (req, res, next) => {
    try {
      res.json({ fixtures: await listFixtures(), directory: config.fixturesDir });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/references/:reference', async (req, res, next) => {
    try {
      const loaded = await loadFiche(req.params.reference);
      res.json(responsePayload(loaded));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/convert', async (req, res, next) => {
    try {
      const startedAt = Date.now();
      const reference = req.body?.reference;
      const loaded = await loadFiche(reference);
      const graph = buildGraph(loaded.fiche);
      const warnings = [...(loaded.warnings || []), ...(graph.warnings || [])];
      logger.info('Conversion en graphe terminée', {
        reference: graph.reference,
        source: loaded.source,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        warningCount: warnings.length,
        warningCodes: warnings.map(warning => warning.code),
        durationMs: Date.now() - startedAt,
      });
      res.json({
        reference: graph.reference,
        source: loaded.source,
        sourceLabel: loaded.sourceLabel,
        warnings,
        graph,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/taxonomies', (req, res, next) => {
    try {
      res.json(listTaxonomies());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/taxonomies/:key/graph', (req, res, next) => {
    try {
      const graph = buildTaxonomyGraph(req.params.key);
      if (!graph) {
        res.status(404).json({ message: `Taxonomie sans graphe : ${req.params.key}.` });
        return;
      }
      res.json(graph);
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/taxonomies/:key', (req, res, next) => {
    try {
      const saved = saveTaxonomy(req.params.key, req.body);
      res.json({
        updated: req.params.key,
        saved,
        ...listTaxonomies(),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/taxonomies/reload', (req, res, next) => {
    try {
      refreshTaxonomies();
      res.json(listTaxonomies());
    } catch (error) {
      next(error);
    }
  });

  app.get('/vendor/cytoscape.min.js', (req, res, next) => {
    res.sendFile(config.cytoscapeFile, error => {
      if (error) {
        next(error);
      }
    });
  });

  app.use(express.static(config.publicDir, { extensions: ['html'] }));

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ message: 'Route API inconnue.' });
      return;
    }
    res.status(404).send('Page introuvable.');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    const status = error?.status
      || (error instanceof GraphError ? error.status : 500);
    const message = error?.message || 'Erreur interne du serveur.';
    const code = error?.code || (error instanceof GraphError ? 'graph_error' : 'server_error');
    const meta = {
      method: req.method,
      path: req.originalUrl || req.path,
      status,
      code,
      message,
    };
    if (status >= 500) {
      logger.error('Erreur serveur', { ...meta, error });
    } else if (status >= 400) {
      logger.warn('Requête refusée', meta);
    }
    res.status(status).json({ message, code });
  });

  return app;
}
