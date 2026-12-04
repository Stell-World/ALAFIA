import { getPool } from '../config/database.js';
import { deleteEncryptedDocument } from './privateDocuments.js';

let timer;
let activeRun;

export async function cleanupQueuedDocument(storageKey) {
  try {
    await deleteEncryptedDocument(storageKey);
    await getPool().query('DELETE FROM private_document_cleanup WHERE storage_key = $1', [storageKey]);
    return true;
  } catch {
    console.error('Échec du nettoyage différé d’un document privé.');
    return false;
  }
}

export async function processPrivateDocumentCleanup() {
  if (activeRun) return activeRun;
  activeRun = (async () => {
    try {
      const queued = await getPool().query(
        'SELECT storage_key FROM private_document_cleanup ORDER BY created_at, storage_key LIMIT 50'
      );
      await Promise.all(queued.rows.map((row) => cleanupQueuedDocument(row.storage_key)));
    } catch {
      console.error('Échec du traitement de la file de nettoyage des documents privés.');
    } finally {
      activeRun = undefined;
    }
  })();
  return activeRun;
}

export function startPrivateDocumentCleanupWorker() {
  if (timer) return;
  timer = setInterval(processPrivateDocumentCleanup, 30_000);
  timer.unref();
  void processPrivateDocumentCleanup();
}

export async function stopPrivateDocumentCleanupWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
  await activeRun;
}
