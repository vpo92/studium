import { createApp } from './src/app.js';
import { config } from './src/config.js';
import { closeMongo } from './src/ficheRepository.js';

const app = createApp();
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`Studium graph explorer : http://localhost:${config.port}`);
  console.log(`Node ${process.version} · source ${config.source} · Mongo ${config.mongoUrl ? 'configuré' : 'non configuré'}`);
});

async function shutdown(signal) {
  console.log(`\n${signal} reçu, arrêt du serveur…`);
  server.close(async () => {
    await closeMongo();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
