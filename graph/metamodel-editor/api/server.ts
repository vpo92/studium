import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();

try {
  const app = await createApp({ config });
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    {
      dataDir: config.dataDir,
      referencesDir: config.referencesDir,
      webDistDir: config.webDistDir,
    },
    'Éditeur de méta-modèles DAPHNE démarré'
  );

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Arrêt en cours');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
} catch (error) {
  console.error('Impossible de démarrer le serveur :', error);
  process.exit(1);
}
