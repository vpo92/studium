import { createApp } from './src/app.js';
import { config } from './src/config.js';
import { closeMongo } from './src/ficheRepository.js';
import { logger, redactMongoUrl } from './src/logger.js';

function logStartupConfig() {
  logger.info('Configuration chargée', {
    node: process.version,
    port: config.port,
    source: config.source,
    requestedSource: config.requestedSource,
    logLevel: config.logLevel,
    mongoConfigured: Boolean(config.mongoUrl),
    mongoUrl: redactMongoUrl(config.mongoUrl),
    mongoUrlVar: config.mongoUrlVar,
    mongoUrlSource: config.mongoUrlSource,
    mongoDatabase: config.mongoDatabase,
    mongoCollection: config.mongoCollection,
    mongoTimeoutMs: config.mongoTimeoutMs,
    fixturesDir: config.fixturesDir,
    loadedEnvFiles: config.loadedEnvFiles,
    envSources: config.envSources,
  });

  if (config.misnamedEnvVars.length) {
    logger.warn('Variables d\'environnement probablement mal nommées (casse incorrecte)', {
      found: config.misnamedEnvVars,
      expected: config.misnamedEnvVars.map(key => key.toUpperCase()),
    });
  }
  if (config.requestedSource !== config.source) {
    logger.warn('Valeur FICHE_SOURCE inconnue, repli sur auto', {
      requestedSource: config.requestedSource,
      effectiveSource: config.source,
    });
  }
}

const app = createApp();
const server = app.listen(config.port, '0.0.0.0', error => {
  // Express 5 transmet l'erreur d'écoute (ex. EADDRINUSE) au callback :
  // sans ce test, le serveur affichait l'URL puis s'arrêtait en silence.
  if (error) {
    logger.error('Impossible d\'écouter sur le port', {
      port: config.port,
      code: error.code,
      message: error.message,
      error,
    });
    process.exit(1);
  }
  logger.info('Serveur Studium graph explorer démarré', {
    url: `http://localhost:${config.port}`,
    node: process.version,
    source: config.source,
    mongoConfigured: Boolean(config.mongoUrl),
  });
  logStartupConfig();
});

async function shutdown(signal) {
  logger.info('Arrêt du serveur demandé', { signal });
  server.close(async () => {
    await closeMongo();
    logger.info('Serveur arrêté');
    process.exit(0);
  });
  setTimeout(() => {
    logger.error('Arrêt forcé après expiration du délai');
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('uncaughtException', error => {
  logger.error('Exception non gérée', { error });
  process.exit(1);
});

process.on('unhandledRejection', reason => {
  logger.error('Promesse rejetée non gérée', { error: reason });
});
