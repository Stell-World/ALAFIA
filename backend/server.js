import 'dotenv/config';
import app from './src/app.js';
import { startReminderWorker, stopReminderWorker } from './src/services/reminderWorker.js';
import { startPrivateDocumentCleanupWorker, stopPrivateDocumentCleanupWorker } from './src/services/privateDocumentCleanup.js';
import { closePool } from './src/config/database.js';

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`SANTÉ+ backend lancé sur le port ${PORT}`);
  startReminderWorker();
  startPrivateDocumentCleanupWorker();
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceClose = setTimeout(() => server.closeAllConnections(), 10_000);
  forceClose.unref();
  server.close(async () => {
    try {
      await stopReminderWorker();
      await stopPrivateDocumentCleanupWorker();
      await closePool();
    } catch {
      console.error('Échec de fermeture propre du backend Alafia.');
    } finally {
      clearTimeout(forceClose);
    }
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
