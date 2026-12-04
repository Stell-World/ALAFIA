import { createHash, randomUUID } from 'node:crypto';
import multer from 'multer';
import { getPool } from '../config/database.js';
import { deleteEncryptedDocument, isDocumentStorageAvailable, readEncryptedDocument, scanDocument, storeEncryptedDocument } from '../services/privateDocuments.js';
import { cleanupQueuedDocument } from '../services/privateDocumentCleanup.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const FILE_EXTENSIONS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const DOCUMENT_TYPES = new Set(['MEDICAL_REPORT', 'PRESCRIPTION', 'EXAM_RESULT', 'OTHER']);

export const patientDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 2 },
  fileFilter(req, file, callback) {
    if (MIME_TYPES.has(file.mimetype)) return callback(null, true);
    const error = new Error('Formats acceptés : PDF, JPEG ou PNG.');
    error.status = 400;
    return callback(error);
  }
});

function hasValidSignature(buffer, mimeType) {
  if (mimeType === 'application/pdf') return buffer.subarray(0, 5).toString() === '%PDF-';
  if (mimeType === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer.at(-2) === 0xff && buffer.at(-1) === 0xd9;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return false;
}

function mapDocument(row) {
  return { id: row.id, type: row.document_type, mimeType: row.mime_type, size: row.byte_size, createdAt: row.created_at };
}

export async function listPatientDocuments(req, res, next) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
  try {
    const [list, count] = await Promise.all([
      getPool().query(
        `SELECT id, document_type, mime_type, byte_size, created_at FROM patient_documents
         WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
        [req.session.userId, limit, (page - 1) * limit]
      ),
      getPool().query('SELECT count(*)::int AS total FROM patient_documents WHERE user_id = $1', [req.session.userId])
    ]);
    const total = count.rows[0].total;
    return res.json({ documents: list.rows.map(mapDocument), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
}

export async function createPatientDocument(req, res, next) {
  if (!isDocumentStorageAvailable()) return res.status(503).json({ error: 'Stockage privé chiffré non configuré ou non persistant.' });
  if (req.body?.consent !== 'true') return res.status(400).json({ error: 'Confirmez le consentement au stockage sécurisé du document.' });
  const type = typeof req.body?.type === 'string' ? req.body.type.toUpperCase() : '';
  if (!DOCUMENT_TYPES.has(type)) return res.status(400).json({ error: 'Type attendu : MEDICAL_REPORT, PRESCRIPTION, EXAM_RESULT ou OTHER.' });
  if (!req.file || !hasValidSignature(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: 'Le contenu ne correspond pas à un PDF, JPEG ou PNG valide.' });
  let scanStatus;
  try { scanStatus = await scanDocument(req.file.buffer); }
  catch (scanError) { return next(scanError); }

  const storageKey = randomUUID();
  let stored = false;
  try {
    await storeEncryptedDocument(storageKey, req.file.buffer);
    stored = true;
    const result = await getPool().query(
      `INSERT INTO patient_documents (user_id, document_type, mime_type, storage_key, byte_size, sha256, scan_status, consented_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       RETURNING id, document_type, mime_type, byte_size, created_at`,
      [req.session.userId, type, req.file.mimetype, storageKey, req.file.size, createHash('sha256').update(req.file.buffer).digest('hex'), scanStatus]
    );
    return res.status(201).json({ document: mapDocument(result.rows[0]) });
  } catch (error) {
    if (stored) await deleteEncryptedDocument(storageKey).catch(() => {});
    return next(error);
  }
}

export async function downloadPatientDocument(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Document introuvable.' });
  if (!isDocumentStorageAvailable()) return res.status(503).json({ error: 'Stockage privé chiffré non configuré ou non persistant.' });
  try {
    const result = await getPool().query(
      'SELECT id, mime_type, storage_key, document_type FROM patient_documents WHERE id = $1 AND user_id = $2',
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Document introuvable.' });
    const row = result.rows[0];
    const bytes = await readEncryptedDocument(row.storage_key);
    res.set({ 'Content-Type': row.mime_type, 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="document-${row.document_type.toLowerCase()}.${FILE_EXTENSIONS[row.mime_type]}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.send(bytes);
  } catch (error) { return next(error); }
}

export async function deletePatientDocument(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Document introuvable.' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'DELETE FROM patient_documents WHERE id = $1 AND user_id = $2 RETURNING storage_key',
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Document introuvable.' }); }
    const storageKey = result.rows[0].storage_key;
    await client.query('INSERT INTO private_document_cleanup (storage_key) VALUES ($1) ON CONFLICT DO NOTHING', [storageKey]);
    await client.query('COMMIT');
    await cleanupQueuedDocument(storageKey);
    return res.status(204).end();
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); return next(error); }
  finally { client.release(); }
}
