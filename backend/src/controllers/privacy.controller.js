import bcrypt from 'bcryptjs';
import { getPool } from '../config/database.js';
import { processPrivateDocumentCleanup } from '../services/privateDocumentCleanup.js';

const COOKIE_NAME = 'alafia.sid';

function clearSessionCookie(res) {
  const sameSite = (process.env.SESSION_SAME_SITE || 'lax').toLowerCase();
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
    sameSite
  });
}

export async function exportAccountData(req, res, next) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const userId = req.session.userId;
    const user = await client.query(
      `SELECT id, role, first_name, last_name, email, phone, email_verified_at, phone_verified_at, created_at
       FROM users WHERE id = $1 AND status = 'ACTIVE'`,
      [userId]
    );
    if (!user.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: 'Compte introuvable.' } }); }
    const conversationSize = await client.query(
      `SELECT count(m.id)::int AS message_count, COALESCE(sum(octet_length(m.content)), 0)::bigint AS bytes
       FROM conversations c LEFT JOIN conversation_messages m ON m.conversation_id = c.id
       WHERE c.user_id = $1`,
      [userId]
    );
    if (conversationSize.rows[0].message_count > 10000 || Number(conversationSize.rows[0].bytes) > 25 * 1024 * 1024) {
      await client.query('ROLLBACK');
      return res.status(413).json({ error: { code: 'EXPORT_TOO_LARGE', message: 'Export trop volumineux pour une seule réponse. Contactez le support.' } });
    }

    const queries = {
      healthProfile: `SELECT date_of_birth, city, country, preferred_language, allergies, medical_history, health_data_consent, consent_updated_at, updated_at FROM patient_health_profiles WHERE user_id = $1`,
      healthProfileAudit: `SELECT event_type, created_at FROM patient_health_profile_audit WHERE user_id = $1 ORDER BY created_at`,
      measurements: `SELECT id, type, value, unit, measured_at, note, created_at, updated_at FROM patient_measurements WHERE user_id = $1 ORDER BY measured_at, id`,
      medications: `SELECT id, name, reminder_times, note, created_at, updated_at FROM patient_medications WHERE user_id = $1 ORDER BY created_at, id`,
      pregnancy: `SELECT discovery_date, last_consultation_date, follow_up_notes, created_at, updated_at FROM pregnancy_records WHERE user_id = $1`,
      appointments: `SELECT id, starts_at, timezone, location, reason, reminder_channels, created_at, updated_at FROM patient_appointments WHERE user_id = $1 ORDER BY starts_at, id`,
      patientDocuments: `SELECT id, document_type, mime_type, byte_size, sha256, scan_status, consented_at, created_at FROM patient_documents WHERE user_id = $1 ORDER BY created_at, id`,
      conversations: `SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = $1 ORDER BY created_at, id`,
      conversationMessages: `SELECT m.id, m.conversation_id, m.role, m.content, m.created_at FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1 ORDER BY m.id`,
      notificationPreferences: `SELECT platform_enabled, sms_enabled, sms_consent, sms_consent_at, whatsapp_enabled, whatsapp_consent, whatsapp_consent_at, updated_at FROM notification_preferences WHERE user_id = $1`,
      notificationConsentAudit: `SELECT channel, consented, created_at FROM notification_consent_audit WHERE user_id = $1 ORDER BY created_at`,
      reminders: `SELECT id, reminder_type, reference_id, label, scheduled_at, timezone, channels, status, created_at, updated_at FROM patient_reminders WHERE user_id = $1 ORDER BY scheduled_at, id`,
      notifications: `SELECT id, reminder_id, channel, message, status, scheduled_at, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at, id`,
      subscriptions: `SELECT id, plan_id, plan_name, amount_xof, currency, status, started_at, expires_at, cancel_at_period_end, created_at, updated_at FROM subscriptions WHERE user_id = $1 ORDER BY created_at, id`,
      payments: `SELECT id, subscription_id, provider, payment_method, amount_xof, currency, status, provider_reference, created_at, updated_at FROM subscription_payments WHERE user_id = $1 ORDER BY created_at, id`,
      professionalApplication: `SELECT id, profession, registration_number, specialty, facility_name, city, country, status, documents_consent, documents_consent_at, review_note, submitted_at, reviewed_at, created_at, updated_at FROM professional_applications WHERE user_id = $1`,
      professionalDocuments: `SELECT d.id, d.document_type, d.mime_type, d.byte_size, d.sha256, d.scan_status, d.created_at FROM professional_documents d JOIN professional_applications a ON a.id = d.application_id WHERE a.user_id = $1 ORDER BY d.created_at, d.id`,
      professionalVerificationHistory: `SELECT h.action, h.from_status, h.to_status, h.note, h.created_at FROM professional_verification_history h JOIN professional_applications a ON a.id = h.application_id WHERE a.user_id = $1 ORDER BY h.created_at`
    };
    const data = { user: user.rows[0] };
    for (const [key, sql] of Object.entries(queries)) {
      const result = await client.query(sql, [userId]);
      data[key] = ['healthProfile', 'pregnancy', 'notificationPreferences', 'professionalApplication'].includes(key)
        ? (result.rows[0] || null)
        : result.rows;
    }
    await client.query('COMMIT');
    res.setHeader('Content-Disposition', 'attachment; filename="alafia-data-export.json"');
    return res.json({ schemaVersion: 1, exportedAt: new Date().toISOString(), data });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally { client.release(); }
}

export async function deleteAccount(req, res, next) {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || password.length > 72) return res.status(400).json({ error: { code: 'PASSWORD_REQUIRED', message: 'Confirmez la suppression avec votre mot de passe.' } });
  const client = await getPool().connect();
  let documentKeys = [];
  try {
    await client.query('BEGIN');
    const user = await client.query('SELECT password_hash FROM users WHERE id = $1 AND status = \'ACTIVE\' FOR UPDATE', [req.session.userId]);
    if (!user.rowCount || !(await bcrypt.compare(password, user.rows[0].password_hash))) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: { code: 'INVALID_PASSWORD', message: 'Mot de passe incorrect.' } });
    }
    const keys = await client.query(
      `SELECT storage_key FROM patient_documents WHERE user_id = $1
       UNION ALL
       SELECT d.storage_key FROM professional_documents d JOIN professional_applications a ON a.id = d.application_id WHERE a.user_id = $1`,
      [req.session.userId]
    );
    documentKeys = keys.rows.map((row) => row.storage_key);
    if (documentKeys.length) {
      await client.query(
        'INSERT INTO private_document_cleanup (storage_key) SELECT unnest($1::uuid[]) ON CONFLICT DO NOTHING',
        [documentKeys]
      );
    }
    await client.query('DELETE FROM users WHERE id = $1', [req.session.userId]);
    await client.query('COMMIT');
    await processPrivateDocumentCleanup();
    req.session.destroy((sessionError) => {
      if (sessionError) console.error('Session non supprimée après effacement du compte.');
      clearSessionCookie(res);
      return res.status(204).end();
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally { client.release(); }
}
