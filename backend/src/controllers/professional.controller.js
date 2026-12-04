import { createHash, randomUUID } from 'node:crypto';
import multer from 'multer';
import { getPool } from '../config/database.js';
import { deleteEncryptedDocument, isDocumentStorageAvailable, readEncryptedDocument, scanDocument, storeEncryptedDocument } from '../services/privateDocuments.js';
import { cleanupQueuedDocument } from '../services/privateDocumentCleanup.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(['IDENTITY', 'LICENSE', 'DIPLOMA']);
const EXTENSIONS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const PUBLIC_STATUS = { DRAFT: 'DRAFT', PENDING: 'PENDING_VERIFICATION', INFORMATION_REQUESTED: 'INFORMATION_REQUESTED', APPROVED: 'VERIFIED', REJECTED: 'REJECTED', SUSPENDED: 'SUSPENDED' };

function hasValidSignature(buffer, mimeType) {
  if (mimeType === 'application/pdf') return buffer.subarray(0, 5).toString() === '%PDF-';
  if (mimeType === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer.at(-2) === 0xff && buffer.at(-1) === 0xd9;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return false;
}

export const professionalDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1 },
  fileFilter(req, file, callback) {
    if (Object.hasOwn(EXTENSIONS, file.mimetype)) return callback(null, true);
    const error = new Error('Formats acceptés : PDF, JPEG ou PNG.');
    error.status = 400;
    return callback(error);
  }
});

export const registrationRequestUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 8, fields: 2 },
  fileFilter(req, file, callback) {
    if (Object.hasOwn(EXTENSIONS, file.mimetype)) return callback(null, true);
    const error = new Error('Formats acceptés : PDF, JPEG ou PNG.');
    error.status = 400;
    return callback(error);
  }
}).fields([
  { name: 'identityDocuments', maxCount: 2 },
  { name: 'diplomas', maxCount: 5 },
  { name: 'licenseDocuments', maxCount: 1 }
]);

function mapApplication(row, documents = []) {
  return {
    id: row.id,
    profession: row.profession,
    registrationNumber: row.registration_number,
    specialty: row.specialty,
    facilityName: row.facility_name,
    documentsConsent: Boolean(row.documents_consent),
    city: row.city,
    country: row.country,
    status: PUBLIC_STATUS[row.status] || row.status,
    reviewNote: row.review_note,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    documents
  };
}

const APPLICATION_FIELDS = {
  profession: { column: 'profession', max: 80, required: true },
  registrationNumber: { column: 'registration_number', max: 120 },
  specialty: { column: 'specialty', max: 120 },
  facilityName: { column: 'facility_name', max: 180 },
  city: { column: 'city', max: 100, required: true },
  country: { column: 'country', max: 100, required: true }
};

function validateApplication(body, partial) {
  const values = {};
  for (const [key, spec] of Object.entries(APPLICATION_FIELDS)) {
    if (partial && !Object.hasOwn(body, key)) continue;
    const raw = body[key];
    const value = typeof raw === 'string' ? raw.trim() : '';
    if ((spec.required || raw != null) && !value) return { error: `${key} est obligatoire.` };
    if (value.length > spec.max) return { error: `${key} dépasse ${spec.max} caractères.` };
    values[key] = value || null;
  }
  return { values };
}

async function applicationForUser(userId) {
  return getPool().query('SELECT * FROM professional_applications WHERE user_id = $1', [userId]);
}

export async function getMyApplication(req, res, next) {
  try {
    const result = await applicationForUser(req.session.userId);
    if (!result.rowCount) return res.json({ application: null });
    const docs = await getPool().query(
      'SELECT id, document_type, mime_type, byte_size, created_at FROM professional_documents WHERE application_id = $1 ORDER BY created_at',
      [result.rows[0].id]
    );
    return res.json({ application: mapApplication(result.rows[0], docs.rows.map((doc) => ({
      id: doc.id, type: doc.document_type, mimeType: doc.mime_type, size: doc.byte_size, createdAt: doc.created_at
    }))) });
  } catch (error) { return next(error); }
}

export async function saveMyApplication(req, res, next) {
  const { values, error } = validateApplication(req.body || {}, true);
  if (error) return res.status(400).json({ error });
  if (!Object.keys(values).length) return res.status(400).json({ error: 'Aucun champ à modifier.' });
  const columns = Object.entries(values);
  const updates = columns.map(([key], index) => `${APPLICATION_FIELDS[key].column} = $${index + 2}`);
  updates.push("status = CASE WHEN professional_applications.status = 'APPROVED' THEN 'PENDING' WHEN professional_applications.status IN ('REJECTED', 'INFORMATION_REQUESTED') THEN 'DRAFT' ELSE professional_applications.status END", 'updated_at = NOW()');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const previous = await client.query('SELECT id, status FROM professional_applications WHERE user_id = $1 FOR UPDATE', [req.session.userId]);
    const result = await client.query(
      `INSERT INTO professional_applications (user_id, ${columns.map(([key]) => APPLICATION_FIELDS[key].column).join(', ')})
       VALUES ($1, ${columns.map((_, index) => `$${index + 2}`).join(', ')})
       ON CONFLICT (user_id) DO UPDATE SET ${updates.join(', ')},
         submitted_at = CASE WHEN professional_applications.status = 'APPROVED' THEN NOW() ELSE professional_applications.submitted_at END,
         review_note = CASE WHEN professional_applications.status IN ('APPROVED', 'REJECTED', 'INFORMATION_REQUESTED') THEN NULL ELSE professional_applications.review_note END,
         reviewed_by = CASE WHEN professional_applications.status IN ('APPROVED', 'REJECTED', 'INFORMATION_REQUESTED') THEN NULL ELSE professional_applications.reviewed_by END,
         reviewed_at = CASE WHEN professional_applications.status IN ('APPROVED', 'REJECTED', 'INFORMATION_REQUESTED') THEN NULL ELSE professional_applications.reviewed_at END
       WHERE professional_applications.status IN ('DRAFT', 'REJECTED', 'INFORMATION_REQUESTED', 'APPROVED')
       RETURNING *`,
      [req.session.userId, ...columns.map(([, value]) => value)]
    );
    if (!result.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Cette candidature ne peut pas être modifiée dans son état actuel.' }); }
    const row = result.rows[0];
    await client.query(
      `INSERT INTO professional_verification_history (application_id, actor_id, action, from_status, to_status)
       VALUES ($1, $2, 'PROFILE_UPDATED', $3, $4)`,
      [row.id, req.session.userId, previous.rows[0]?.status || null, row.status]
    );
    await client.query('COMMIT');
    return res.json({ application: mapApplication(row) });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); return next(e); }
  finally { client.release(); }
}

export async function submitMyApplication(req, res, next) {
  try {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query('SELECT status FROM professional_applications WHERE user_id = $1 FOR UPDATE', [req.session.userId]);
      const result = await client.query(
      `UPDATE professional_applications a SET status = 'PENDING', submitted_at = NOW(), updated_at = NOW()
       WHERE user_id = $1 AND status IN ('DRAFT', 'REJECTED', 'INFORMATION_REQUESTED')
         AND profession IS NOT NULL AND city IS NOT NULL AND country IS NOT NULL
         AND documents_consent = TRUE
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = a.user_id AND u.email_verified_at IS NOT NULL AND u.phone_verified_at IS NOT NULL)
         AND EXISTS (SELECT 1 FROM professional_documents d WHERE d.application_id = a.id AND d.document_type = 'IDENTITY')
         AND (EXISTS (SELECT 1 FROM professional_documents d WHERE d.application_id = a.id AND d.document_type = 'LICENSE')
              OR EXISTS (SELECT 1 FROM professional_documents d WHERE d.application_id = a.id AND d.document_type = 'DIPLOMA'))
       RETURNING *`,
      [req.session.userId]
      );
      if (!result.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Vérifiez votre e-mail et téléphone, complétez les informations et ajoutez une pièce d’identité et une autorisation professionnelle avant l’envoi.' }); }
      await client.query(
        `INSERT INTO professional_verification_history (application_id, actor_id, action, from_status, to_status)
         VALUES ($1, $2, 'SUBMITTED', $3, 'PENDING')`,
        [result.rows[0].id, req.session.userId, previous.rows[0]?.status || null]
      );
      await client.query('COMMIT');
      return res.json({ application: mapApplication(result.rows[0]) });
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); return next(error); }
    finally { client.release(); }
  } catch (error) { return next(error); }
}

export async function createRegistrationRequest(req, res, next) {
  if (!isDocumentStorageAvailable()) return res.status(503).json({ error: 'Stockage privé chiffré non configuré ou non persistant.' });
  if (req.body?.consent !== 'true') return res.status(400).json({ error: 'Le consentement au traitement sécurisé des justificatifs est obligatoire.' });
  let profile;
  try { profile = JSON.parse(req.body?.profile || '{}'); }
  catch { return res.status(400).json({ error: 'Le champ profile doit contenir un objet JSON valide.' }); }
  const { values, error } = validateApplication(profile, false);
  if (error) return res.status(400).json({ error });
  const files = [
    ...(req.files?.identityDocuments || []).map((file) => ({ file, type: 'IDENTITY' })),
    ...(req.files?.diplomas || []).map((file) => ({ file, type: 'DIPLOMA' })),
    ...(req.files?.licenseDocuments || []).map((file) => ({ file, type: 'LICENSE' }))
  ];
  if (!files.some((item) => item.type === 'IDENTITY') || !files.some((item) => item.type === 'DIPLOMA')) {
    return res.status(400).json({ error: 'Ajoutez au moins une pièce d’identité et un diplôme.' });
  }
  if (files.some(({ file }) => !hasValidSignature(file.buffer, file.mimetype))) {
    return res.status(400).json({ error: 'Le contenu de chaque fichier doit correspondre à un PDF, JPEG ou PNG valide.' });
  }
  const scanStatuses = [];
  try {
    for (const { file } of files) scanStatuses.push(await scanDocument(file.buffer));
  } catch (scanError) { return next(scanError); }

  const client = await getPool().connect();
  const storedKeys = [];
  let replacedKeys = [];
  try {
    await client.query('BEGIN');
    const verified = await client.query('SELECT email_verified_at, phone_verified_at FROM users WHERE id = $1 AND status = \'ACTIVE\' FOR UPDATE', [req.session.userId]);
    if (!verified.rowCount || !verified.rows[0].email_verified_at || !verified.rows[0].phone_verified_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Vérifiez votre e-mail et votre téléphone avant de soumettre votre dossier.' });
    }
    const previous = await client.query('SELECT id, status FROM professional_applications WHERE user_id = $1 FOR UPDATE', [req.session.userId]);
    const fields = Object.entries(values);
    const updates = fields.map(([key], index) => `${APPLICATION_FIELDS[key].column} = $${index + 2}`);
    updates.push("status = 'PENDING'", 'documents_consent = TRUE', 'documents_consent_at = NOW()', 'submitted_at = NOW()', 'review_note = NULL', 'reviewed_by = NULL', 'reviewed_at = NULL', 'updated_at = NOW()');
    const application = await client.query(
      `INSERT INTO professional_applications (user_id, ${fields.map(([key]) => APPLICATION_FIELDS[key].column).join(', ')}, status, documents_consent, documents_consent_at, submitted_at)
       VALUES ($1, ${fields.map((_, index) => `$${index + 2}`).join(', ')}, 'PENDING', TRUE, NOW(), NOW())
       ON CONFLICT (user_id) DO UPDATE SET ${updates.join(', ')}
       WHERE professional_applications.status IN ('DRAFT', 'REJECTED', 'INFORMATION_REQUESTED', 'APPROVED') RETURNING *`,
      [req.session.userId, ...fields.map(([, value]) => value)]
    );
    if (!application.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Votre dossier est déjà en cours de vérification.' });
    }
    const applicationId = application.rows[0].id;
    const documentTypes = [...new Set(files.map((item) => item.type))];
    const oldDocs = await client.query(
      'DELETE FROM professional_documents WHERE application_id = $1 AND document_type = ANY($2::varchar[]) RETURNING storage_key',
      [applicationId, documentTypes]
    );
    replacedKeys = oldDocs.rows.map((row) => row.storage_key);
    if (replacedKeys.length) {
      await client.query(
        'INSERT INTO private_document_cleanup (storage_key) SELECT unnest($1::uuid[]) ON CONFLICT DO NOTHING',
        [replacedKeys]
      );
    }
    for (const [{ file, type }, scanStatus] of files.map((item, index) => [item, scanStatuses[index]])) {
      const storageKey = randomUUID();
      await storeEncryptedDocument(storageKey, file.buffer);
      storedKeys.push(storageKey);
      await client.query(
        `INSERT INTO professional_documents (application_id, document_type, mime_type, storage_key, byte_size, sha256, scan_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [applicationId, type, file.mimetype, storageKey, file.size, createHash('sha256').update(file.buffer).digest('hex'), scanStatus]
      );
    }
    await client.query(
      `INSERT INTO professional_verification_history (application_id, actor_id, action, from_status, to_status)
       VALUES ($1, $2, 'SUBMITTED', $3, 'PENDING')`,
      [applicationId, req.session.userId, previous.rows[0]?.status || null]
    );
    await client.query('COMMIT');
    await Promise.all(replacedKeys.map((key) => cleanupQueuedDocument(key)));
    return res.status(201).json({ requestId: applicationId, status: 'PENDING_VERIFICATION' });
  } catch (caught) {
    await client.query('ROLLBACK').catch(() => {});
    // Rollback restores replaced document rows, so only discard newly written files.
    await Promise.all(storedKeys.map((key) => deleteEncryptedDocument(key).catch(() => {})));
    return next(caught);
  } finally { client.release(); }
}

export async function uploadMyDocument(req, res, next) {
  if (!isDocumentStorageAvailable()) return res.status(503).json({ error: 'Stockage privé chiffré non configuré ou non persistant.' });
  if (req.body?.consent !== 'true') return res.status(400).json({ error: 'Confirmez le consentement au traitement sécurisé des justificatifs.' });
  const documentType = typeof req.params.type === 'string' ? req.params.type.toUpperCase() : '';
  if (!ALLOWED_TYPES.has(documentType)) return res.status(400).json({ error: 'Type accepté : IDENTITY, LICENSE ou DIPLOMA.' });
  if (!req.file || !hasValidSignature(req.file.buffer, req.file.mimetype)) return res.status(400).json({ error: 'Le contenu du fichier ne correspond pas à un PDF, JPEG ou PNG valide.' });
  let scanStatus;
  try { scanStatus = await scanDocument(req.file.buffer); }
  catch (scanError) { return next(scanError); }

  const pool = getPool();
  const client = await pool.connect();
  const storageKey = randomUUID();
  let stored = false;
  try {
    await client.query('BEGIN');
    const application = await client.query(
      `SELECT id FROM professional_applications WHERE user_id = $1 AND status IN ('DRAFT', 'REJECTED', 'INFORMATION_REQUESTED') FOR UPDATE`,
      [req.session.userId]
    );
    if (!application.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Créez une candidature modifiable avant d’ajouter une pièce.' });
    }
    await client.query('UPDATE professional_applications SET documents_consent = TRUE, documents_consent_at = NOW(), updated_at = NOW() WHERE id = $1', [application.rows[0].id]);
    await storeEncryptedDocument(storageKey, req.file.buffer);
    stored = true;
    const doc = await client.query(
      `INSERT INTO professional_documents (application_id, document_type, mime_type, storage_key, byte_size, sha256, scan_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, document_type, mime_type, byte_size, created_at`,
      [application.rows[0].id, documentType, req.file.mimetype, storageKey, req.file.size, createHash('sha256').update(req.file.buffer).digest('hex'), scanStatus]
    );
    await client.query('COMMIT');
    const row = doc.rows[0];
    return res.status(201).json({ document: { id: row.id, type: row.document_type, mimeType: row.mime_type, size: row.byte_size, createdAt: row.created_at } });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (stored) await deleteEncryptedDocument(storageKey).catch(() => {});
    return next(error);
  } finally { client.release(); }
}

export async function listPendingApplications(req, res, next) {
  try {
    const result = await getPool().query(
      `SELECT a.*, u.first_name, u.last_name, u.email, u.phone
       FROM professional_applications a JOIN users u ON u.id = a.user_id
       WHERE a.status = 'PENDING' ORDER BY a.submitted_at, a.id LIMIT 100`
    );
    const ids = result.rows.map((row) => row.id);
    const documents = ids.length
      ? await getPool().query(
        'SELECT id, application_id, document_type, mime_type, byte_size, created_at FROM professional_documents WHERE application_id = ANY($1::uuid[]) ORDER BY created_at',
        [ids]
      )
      : { rows: [] };
    const documentsByApplication = new Map();
    for (const document of documents.rows) {
      const list = documentsByApplication.get(document.application_id) || [];
      list.push({ id: document.id, type: document.document_type, mimeType: document.mime_type, size: document.byte_size, createdAt: document.created_at });
      documentsByApplication.set(document.application_id, list);
    }
    return res.json({ applications: result.rows.map((row) => ({
      ...mapApplication(row, documentsByApplication.get(row.id) || []),
      user: { id: row.user_id, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone }
    })) });
  } catch (error) { return next(error); }
}

export async function reviewApplication(req, res, next) {
  const action = req.body?.decision === 'APPROVED' ? 'verify' : req.body?.decision === 'REJECTED' ? 'reject' : '';
  req.params.action = action;
  return actOnVerification(req, res, next);
}

const REVIEW_ACTIONS = {
  verify: { from: ['PENDING', 'INFORMATION_REQUESTED', 'SUSPENDED'], to: 'APPROVED', audit: 'VERIFIED' },
  reject: { from: ['PENDING', 'INFORMATION_REQUESTED'], to: 'REJECTED', audit: 'REJECTED' },
  'request-information': { from: ['PENDING', 'INFORMATION_REQUESTED'], to: 'INFORMATION_REQUESTED', audit: 'INFORMATION_REQUESTED' },
  suspend: { from: ['APPROVED'], to: 'SUSPENDED', audit: 'SUSPENDED' }
};

export async function listVerificationRequests(req, res, next) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
  const statusAliases = {
    all: null, draft: 'DRAFT', pending_verification: 'PENDING', pending: 'PENDING',
    information_requested: 'INFORMATION_REQUESTED', verified: 'APPROVED', approved: 'APPROVED',
    rejected: 'REJECTED', suspended: 'SUSPENDED'
  };
  const statusProvided = typeof req.query.status === 'string';
  const status = statusProvided ? statusAliases[req.query.status.toLowerCase()] : 'PENDING';
  if (statusProvided && !Object.hasOwn(statusAliases, req.query.status.toLowerCase())) return res.status(400).json({ error: 'Statut de vérification invalide.' });
  try {
    const values = status ? [status] : [];
    const where = status ? 'WHERE a.status = $1' : '';
    const result = await getPool().query(
      `SELECT a.*, u.first_name, u.last_name, u.email, u.phone FROM professional_applications a
       JOIN users u ON u.id = a.user_id ${where}
       ORDER BY a.updated_at DESC, a.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, (page - 1) * limit]
    );
    const totalResult = await getPool().query(`SELECT count(*)::int AS total FROM professional_applications a ${where}`, values);
    const ids = result.rows.map((row) => row.id);
    const historyResult = ids.length ? await getPool().query(
      `SELECT application_id, action, from_status, to_status, note, created_at, actor_id
       FROM professional_verification_history WHERE application_id = ANY($1::uuid[]) ORDER BY created_at`,
      [ids]
    ) : { rows: [] };
    const documentsResult = ids.length ? await getPool().query(
      'SELECT id, application_id, document_type, mime_type, byte_size, created_at FROM professional_documents WHERE application_id = ANY($1::uuid[]) ORDER BY created_at',
      [ids]
    ) : { rows: [] };
    const historyById = new Map();
    for (const action of historyResult.rows) {
      const list = historyById.get(action.application_id) || [];
      list.push({ action: action.action, fromStatus: PUBLIC_STATUS[action.from_status] || action.from_status, toStatus: PUBLIC_STATUS[action.to_status] || action.to_status, note: action.note, actorId: action.actor_id, createdAt: action.created_at });
      historyById.set(action.application_id, list);
    }
    const docsById = new Map();
    for (const doc of documentsResult.rows) {
      const list = docsById.get(doc.application_id) || [];
      list.push({ id: doc.id, type: doc.document_type, mimeType: doc.mime_type, size: doc.byte_size, createdAt: doc.created_at });
      docsById.set(doc.application_id, list);
    }
    return res.json({
      requests: result.rows.map((row) => ({
        ...mapApplication(row, docsById.get(row.id) || []),
        history: historyById.get(row.id) || [],
        user: { id: row.user_id, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone }
      })),
      pagination: { page, limit, total: totalResult.rows[0].total, totalPages: Math.ceil(totalResult.rows[0].total / limit) }
    });
  } catch (error) { return next(error); }
}

export async function actOnVerification(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Candidature introuvable.' });
  const action = REVIEW_ACTIONS[req.params.action];
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (!action) return res.status(404).json({ error: 'Action de vérification introuvable.' });
  if (note.length > 1000 || (['reject', 'request-information', 'suspend'].includes(req.params.action) && !note)) {
    return res.status(400).json({ error: 'Un motif de moins de 1 000 caractères est requis pour cette action.' });
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT status FROM professional_applications WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount || !action.from.includes(current.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'La candidature n’est pas dans un état compatible avec cette action.' });
    }
    const result = await client.query(
      `UPDATE professional_applications SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = ANY($5::varchar[]) RETURNING user_id, status`,
      [req.params.id, action.to, note || null, req.session.userId, action.from]
    );
    if (!result.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'La candidature n’est pas dans un état compatible avec cette action.' }); }
    const to = result.rows[0].status;
    const from = current.rows[0].status;
    await client.query(
      `INSERT INTO professional_verification_history (application_id, actor_id, action, from_status, to_status, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [req.params.id, req.session.userId, action.audit, from, to, note || null]
    );
    if (action.to === 'APPROVED') await client.query("UPDATE users SET role = 'PROFESSIONAL', updated_at = NOW() WHERE id = $1 AND role = 'PATIENT'", [result.rows[0].user_id]);
    await client.query(
      `INSERT INTO notifications (user_id, channel, message, status, scheduled_at)
       VALUES ($1, 'platform', 'Votre dossier professionnel a été mis à jour.', 'SENT', NOW())`,
      [result.rows[0].user_id]
    );
    await client.query('COMMIT');
    return res.json({ requestId: req.params.id, status: PUBLIC_STATUS[to] });
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); return next(error); }
  finally { client.release(); }
}

export async function getMyProfessionalProfile(req, res, next) {
  try {
    const result = await applicationForUser(req.session.userId);
    if (!result.rowCount) return res.json({ request: null });
    const history = await getPool().query(
      'SELECT action, from_status, to_status, note, created_at FROM professional_verification_history WHERE application_id = $1 ORDER BY created_at',
      [result.rows[0].id]
    );
    return res.json({ request: { ...mapApplication(result.rows[0]), history: history.rows.map((event) => ({ action: event.action, fromStatus: PUBLIC_STATUS[event.from_status] || event.from_status, toStatus: PUBLIC_STATUS[event.to_status] || event.to_status, note: event.note, createdAt: event.created_at })) } });
  } catch (error) { return next(error); }
}

export async function searchVerifiedProfessionals(req, res, next) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const specialty = typeof req.query.specialty === 'string' ? req.query.specialty.trim().slice(0, 120) : '';
  const city = typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 100) : '';
  if (req.query.verified !== undefined && req.query.verified !== 'true') return res.status(400).json({ error: 'L’annuaire ne retourne que les professionnels vérifiés.' });
  try {
    const values = [];
    const filters = ["status = 'APPROVED'"];
    if (specialty) { values.push(`%${specialty}%`); filters.push(`specialty ILIKE $${values.length}`); }
    if (city) { values.push(`%${city}%`); filters.push(`city ILIKE $${values.length}`); }
    const where = filters.join(' AND ');
    const count = await getPool().query(`SELECT count(*)::int AS total FROM professional_applications WHERE ${where}`, values);
    values.push(limit, (page - 1) * limit);
    const result = await getPool().query(
      `SELECT user_id, profession, specialty, facility_name, city, country, reviewed_at
       FROM professional_applications WHERE ${where} ORDER BY city, specialty NULLS LAST, user_id
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return res.json({ professionals: result.rows.map((row) => ({
      id: row.user_id, profession: row.profession, specialty: row.specialty,
      facilityName: row.facility_name, city: row.city, country: row.country,
      verified: true, verifiedAt: row.reviewed_at
    })), pagination: { page, limit, total: count.rows[0].total, totalPages: Math.ceil(count.rows[0].total / limit) } });
  } catch (error) { return next(error); }
}

export async function getVerifiedProfessional(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Professionnel introuvable.' });
  try {
    const result = await getPool().query(
      `SELECT user_id, profession, specialty, facility_name, city, country, reviewed_at
       FROM professional_applications WHERE user_id = $1 AND status = 'APPROVED'`,
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Professionnel vérifié introuvable.' });
    const row = result.rows[0];
    return res.json({ professional: { id: row.user_id, profession: row.profession, specialty: row.specialty, facilityName: row.facility_name, city: row.city, country: row.country, verified: true, verifiedAt: row.reviewed_at } });
  } catch (error) { return next(error); }
}

export async function downloadApplicationDocument(req, res, next) {
  if (!UUID_RE.test(req.params.id) || !isDocumentStorageAvailable()) return res.status(404).json({ error: 'Document introuvable.' });
  try {
    const result = await getPool().query(
      `SELECT d.*, a.id AS application_id FROM professional_documents d
       JOIN professional_applications a ON a.id = d.application_id WHERE d.id = $1`,
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Document introuvable.' });
    const row = result.rows[0];
    const file = await readEncryptedDocument(row.storage_key);
    res.set({ 'Content-Type': row.mime_type, 'Content-Length': String(file.length), 'Content-Disposition': `attachment; filename="document-${row.document_type.toLowerCase()}.${EXTENSIONS[row.mime_type]}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.send(file);
  } catch (error) { return next(error); }
}

export async function downloadMyApplicationDocument(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Document introuvable.' });
  if (!isDocumentStorageAvailable()) return res.status(503).json({ error: 'Stockage privé chiffré non configuré ou non persistant.' });
  try {
    const result = await getPool().query(
      `SELECT d.mime_type, d.storage_key, d.document_type FROM professional_documents d
       JOIN professional_applications a ON a.id = d.application_id
       WHERE d.id = $1 AND a.user_id = $2`,
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Document introuvable.' });
    const row = result.rows[0];
    const bytes = await readEncryptedDocument(row.storage_key);
    res.set({ 'Content-Type': row.mime_type, 'Content-Length': String(bytes.length), 'Content-Disposition': `attachment; filename="document-${row.document_type.toLowerCase()}.${EXTENSIONS[row.mime_type]}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.send(bytes);
  } catch (error) { return next(error); }
}

export async function deleteMyApplicationDocument(req, res, next) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Document introuvable.' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `DELETE FROM professional_documents d USING professional_applications a
       WHERE d.application_id = a.id AND a.user_id = $2 AND a.status IN ('DRAFT', 'REJECTED', 'INFORMATION_REQUESTED')
         AND d.id = $1 RETURNING d.storage_key`,
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Document introuvable ou dossier en cours de vérification.' }); }
    const storageKey = result.rows[0].storage_key;
    await client.query('INSERT INTO private_document_cleanup (storage_key) VALUES ($1) ON CONFLICT DO NOTHING', [storageKey]);
    await client.query('COMMIT');
    await cleanupQueuedDocument(storageKey);
    return res.status(204).end();
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); return next(error); }
  finally { client.release(); }
}
