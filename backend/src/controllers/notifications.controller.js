import { getPool } from '../config/database.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_WITH_TIMEZONE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const CHANNELS = new Set(['platform', 'sms', 'whatsapp']);
const PREF_FIELDS = new Set(['platformEnabled', 'smsEnabled', 'smsConsent', 'whatsappEnabled', 'whatsappConsent']);

function fail(res, status, message) {
  res.status(status).json({ error: message });
}

function ensurePatient(req, res) {
  if (!req.session?.userId) return fail(res, 401, 'Connexion requise.'), false;
  if (req.session.role !== 'PATIENT') return fail(res, 403, 'Cette opération est réservée aux patients.'), false;
  return true;
}

function validTimezone(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function validFutureInstant(value) {
  return typeof value === 'string' && ISO_WITH_TIMEZONE_RE.test(value) &&
    !Number.isNaN(Date.parse(value)) && Date.parse(value) > Date.now();
}

function parseChannels(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3 ||
      value.some((channel) => !CHANNELS.has(channel))) return null;
  return [...new Set(value)];
}

function mapPreferences(row) {
  return {
    platformEnabled: row.platform_enabled,
    smsEnabled: row.sms_enabled,
    smsConsent: row.sms_consent,
    smsConsentAt: row.sms_consent_at,
    whatsappEnabled: row.whatsapp_enabled,
    whatsappConsent: row.whatsapp_consent,
    whatsappConsentAt: row.whatsapp_consent_at,
    phoneNumber: row.phone,
    phoneVerified: Boolean(row.phone_verified_at),
    updatedAt: row.updated_at
  };
}

export async function getNotificationPreferences(req, res, next) {
  if (!ensurePatient(req, res)) return;
  try {
    const result = await getPool().query(
      `SELECT u.phone, u.phone_verified_at, p.platform_enabled, p.sms_enabled,
              p.sms_consent, p.sms_consent_at, p.whatsapp_enabled,
              p.whatsapp_consent, p.whatsapp_consent_at, p.updated_at
       FROM users u LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'ACTIVE'`,
      [req.session.userId]
    );
    if (!result.rowCount) return fail(res, 401, 'Connexion requise.');
    const row = result.rows[0];
    return res.json({ preferences: mapPreferences({
      ...row,
      platform_enabled: row.platform_enabled ?? true,
      sms_enabled: row.sms_enabled ?? false,
      sms_consent: row.sms_consent ?? false,
      whatsapp_enabled: row.whatsapp_enabled ?? false,
      whatsapp_consent: row.whatsapp_consent ?? false
    }) });
  } catch (error) {
    return next(error);
  }
}

export async function updateNotificationPreferences(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const keys = Object.keys(body);
  if (!keys.length || keys.some((key) => !PREF_FIELDS.has(key)) ||
      keys.some((key) => typeof body[key] !== 'boolean')) {
    return fail(res, 400, 'Les préférences doivent contenir uniquement des valeurs booléennes reconnues.');
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT u.phone, u.phone_verified_at, p.*
       FROM users u LEFT JOIN notification_preferences p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'ACTIVE' FOR UPDATE OF u`,
      [req.session.userId]
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return fail(res, 401, 'Connexion requise.');
    }
    const old = result.rows[0];
    const current = {
      platformEnabled: old.platform_enabled ?? true,
      smsEnabled: old.sms_enabled ?? false,
      smsConsent: old.sms_consent ?? false,
      smsConsentAt: old.sms_consent_at ?? null,
      whatsappEnabled: old.whatsapp_enabled ?? false,
      whatsappConsent: old.whatsapp_consent ?? false,
      whatsappConsentAt: old.whatsapp_consent_at ?? null
    };
    const nextState = { ...current };
    if (Object.hasOwn(body, 'platformEnabled')) nextState.platformEnabled = body.platformEnabled;
    if (Object.hasOwn(body, 'smsConsent')) nextState.smsConsent = body.smsConsent;
    if (Object.hasOwn(body, 'whatsappConsent')) nextState.whatsappConsent = body.whatsappConsent;
    if (Object.hasOwn(body, 'smsEnabled')) nextState.smsEnabled = body.smsEnabled;
    if (Object.hasOwn(body, 'whatsappEnabled')) nextState.whatsappEnabled = body.whatsappEnabled;
    if (!nextState.smsConsent) nextState.smsEnabled = false;
    if (!nextState.whatsappConsent) nextState.whatsappEnabled = false;
    if ((nextState.smsEnabled || nextState.whatsappEnabled) && !old.phone_verified_at) {
      await client.query('ROLLBACK');
      return fail(res, 409, 'Vérifie d’abord le numéro de téléphone associé au compte.');
    }
    if (body.smsEnabled === true && body.smsConsent === false) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'Le consentement SMS doit être actif pour activer ce canal.');
    }
    if (body.whatsappEnabled === true && body.whatsappConsent === false) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'Le consentement WhatsApp doit être actif pour activer ce canal.');
    }

    const smsConsentChanged = nextState.smsConsent !== current.smsConsent;
    const whatsappConsentChanged = nextState.whatsappConsent !== current.whatsappConsent;
    const smsConsentAt = smsConsentChanged ? (nextState.smsConsent ? new Date() : null) : current.smsConsentAt;
    const whatsappConsentAt = whatsappConsentChanged ? (nextState.whatsappConsent ? new Date() : null) : current.whatsappConsentAt;
    const saved = await client.query(
      `INSERT INTO notification_preferences (
         user_id, platform_enabled, sms_enabled, sms_consent, sms_consent_at,
         whatsapp_enabled, whatsapp_consent, whatsapp_consent_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         platform_enabled = EXCLUDED.platform_enabled,
         sms_enabled = EXCLUDED.sms_enabled,
         sms_consent = EXCLUDED.sms_consent,
         sms_consent_at = EXCLUDED.sms_consent_at,
         whatsapp_enabled = EXCLUDED.whatsapp_enabled,
         whatsapp_consent = EXCLUDED.whatsapp_consent,
         whatsapp_consent_at = EXCLUDED.whatsapp_consent_at,
         updated_at = NOW()
       RETURNING *`,
      [req.session.userId, nextState.platformEnabled, nextState.smsEnabled,
        nextState.smsConsent, smsConsentAt, nextState.whatsappEnabled,
        nextState.whatsappConsent, whatsappConsentAt]
    );
    if (smsConsentChanged) {
      await client.query(
        `INSERT INTO notification_consent_audit (user_id, channel, consented) VALUES ($1, 'sms', $2)`,
        [req.session.userId, nextState.smsConsent]
      );
    }
    if (whatsappConsentChanged) {
      await client.query(
        `INSERT INTO notification_consent_audit (user_id, channel, consented) VALUES ($1, 'whatsapp', $2)`,
        [req.session.userId, nextState.whatsappConsent]
      );
    }
    await client.query('COMMIT');
    return res.json({ preferences: mapPreferences({ ...saved.rows[0], phone: old.phone, phone_verified_at: old.phone_verified_at }) });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}

async function ensureReminderChannels(userId, channels) {
  if (!channels.some((channel) => channel !== 'platform')) return null;
  const result = await getPool().query(
    `SELECT u.phone_verified_at, p.sms_enabled, p.sms_consent,
            p.whatsapp_enabled, p.whatsapp_consent
     FROM users u LEFT JOIN notification_preferences p ON p.user_id = u.id
     WHERE u.id = $1 AND u.status = 'ACTIVE'`,
    [userId]
  );
  const row = result.rows[0];
  if (!row?.phone_verified_at) return 'Vérifie ton numéro de téléphone avant d’utiliser SMS ou WhatsApp.';
  if (channels.includes('sms') && (!row.sms_enabled || !row.sms_consent)) return 'Le canal SMS doit être activé avec consentement.';
  if (channels.includes('whatsapp') && (!row.whatsapp_enabled || !row.whatsapp_consent)) return 'Le canal WhatsApp doit être activé avec consentement.';
  return null;
}

function validateReminder(input, { partial = false } = {}) {
  const result = {};
  if (!partial || Object.hasOwn(input, 'type')) {
    if (!['medication', 'appointment', 'custom'].includes(input.type)) return { error: 'Type de rappel invalide.' };
    result.type = input.type;
  }
  if (!partial || Object.hasOwn(input, 'referenceId')) {
    if (input.referenceId !== undefined && input.referenceId !== null && !UUID_RE.test(input.referenceId)) return { error: 'Référence invalide.' };
    result.referenceId = input.referenceId ?? null;
  }
  const type = result.type ?? input.currentType;
  const referenceId = Object.hasOwn(result, 'referenceId') ? result.referenceId : input.currentReferenceId;
  if (type === 'custom' && referenceId) return { error: 'Un rappel personnalisé ne doit pas avoir de référence.' };
  if (type !== 'custom' && !referenceId) return { error: 'Un médicament ou rendez-vous doit être associé à son identifiant.' };

  if (!partial || Object.hasOwn(input, 'label')) {
    const label = typeof input.label === 'string' ? input.label.trim() : '';
    if (!label || label.length > 120) return { error: 'Le libellé est requis (120 caractères maximum).' };
    result.label = label;
  }
  if (!partial || Object.hasOwn(input, 'scheduledAt')) {
    if (!validFutureInstant(input.scheduledAt)) return { error: 'La date doit être future et au format ISO 8601 avec fuseau.' };
    result.scheduledAt = new Date(input.scheduledAt).toISOString();
  }
  if (!partial || Object.hasOwn(input, 'timezone')) {
    if (!validTimezone(input.timezone)) return { error: 'Fuseau horaire IANA invalide.' };
    result.timezone = input.timezone;
  }
  if (!partial || Object.hasOwn(input, 'channels')) {
    const channels = parseChannels(input.channels);
    if (!channels) return { error: 'Choisis au moins un canal valide parmi platform, sms et whatsapp.' };
    result.channels = channels;
  }
  return { values: result };
}

async function referenceBelongsToPatient(userId, type, referenceId) {
  if (type === 'custom') return true;
  const table = type === 'medication' ? 'patient_medications' : 'patient_appointments';
  const result = await getPool().query(
    `SELECT 1 FROM ${table} WHERE id = $1 AND user_id = $2`,
    [referenceId, userId]
  );
  return result.rowCount > 0;
}

export async function listReminders(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  try {
    const result = await getPool().query(
      `SELECT id, reminder_type, reference_id, label, scheduled_at, timezone, channels, status, created_at, updated_at
       FROM patient_reminders WHERE user_id = $1
       ORDER BY scheduled_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [req.session.userId, limit, (page - 1) * limit]
    );
    return res.json({ reminders: result.rows.map(mapReminder), page, limit });
  } catch (error) {
    return next(error);
  }
}

function mapReminder(row) {
  return {
    id: row.id, type: row.reminder_type, referenceId: row.reference_id,
    label: row.label, scheduledAt: row.scheduled_at, timezone: row.timezone,
    channels: row.channels, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at
  };
}

export async function createReminder(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const { values, error } = validateReminder(req.body || {});
  if (error) return fail(res, 400, error);
  try {
    if (!(await referenceBelongsToPatient(req.session.userId, values.type, values.referenceId))) {
      return fail(res, 404, 'Référence de rappel introuvable.');
    }
    const channelError = await ensureReminderChannels(req.session.userId, values.channels);
    if (channelError) return fail(res, 409, channelError);
    const result = await getPool().query(
      `INSERT INTO patient_reminders (user_id, reminder_type, reference_id, label, scheduled_at, timezone, channels)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, reminder_type, reference_id, label, scheduled_at, timezone, channels, status, created_at, updated_at`,
      [req.session.userId, values.type, values.referenceId, values.label,
        values.scheduledAt, values.timezone, values.channels]
    );
    return res.status(201).json({ reminder: mapReminder(result.rows[0]), deliveryMode: 'DEMONSTRATION' });
  } catch (error) {
    return next(error);
  }
}

export async function updateReminder(req, res, next) {
  if (!ensurePatient(req, res)) return;
  if (!UUID_RE.test(req.params.id)) return fail(res, 404, 'Rappel introuvable.');
  try {
    const currentResult = await getPool().query(
      `SELECT id, reminder_type, reference_id, status FROM patient_reminders
       WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.session.userId]
    );
    if (!currentResult.rowCount) return fail(res, 404, 'Rappel introuvable.');
    const current = currentResult.rows[0];
    if (current.status !== 'SCHEDULED') return fail(res, 409, 'Seul un rappel planifié peut être modifié.');
    const input = { ...(req.body || {}), currentType: current.reminder_type, currentReferenceId: current.reference_id };
    const { values, error } = validateReminder(input, { partial: true });
    if (error) return fail(res, 400, error);
    if (Object.hasOwn(req.body || {}, 'referenceId') &&
        !(await referenceBelongsToPatient(req.session.userId, current.reminder_type, values.referenceId))) {
      return fail(res, 404, 'Référence de rappel introuvable.');
    }
    if (values.channels) {
      const channelError = await ensureReminderChannels(req.session.userId, values.channels);
      if (channelError) return fail(res, 409, channelError);
    }
    if (!Object.keys(values).length) return fail(res, 400, 'Aucun champ à modifier.');
    const columns = { label: 'label', scheduledAt: 'scheduled_at', timezone: 'timezone', channels: 'channels' };
    const entries = Object.entries(values).filter(([key]) => columns[key]);
    if (!entries.length) return fail(res, 400, 'Aucun champ modifiable fourni.');
    const assignments = entries.map(([key], index) => `${columns[key]} = $${index + 3}`);
    assignments.push('updated_at = NOW()');
    const result = await getPool().query(
      `UPDATE patient_reminders SET ${assignments.join(', ')}
       WHERE id = $1 AND user_id = $2 AND status = 'SCHEDULED'
       RETURNING id, reminder_type, reference_id, label, scheduled_at, timezone, channels, status, created_at, updated_at`,
      [req.params.id, req.session.userId, ...entries.map(([, value]) => value)]
    );
    if (!result.rowCount) return fail(res, 409, 'Le rappel a changé d’état et ne peut plus être modifié.');
    return res.json({ reminder: mapReminder(result.rows[0]) });
  } catch (error) {
    return next(error);
  }
}

export async function deleteReminder(req, res, next) {
  if (!ensurePatient(req, res)) return;
  if (!UUID_RE.test(req.params.id)) return fail(res, 404, 'Rappel introuvable.');
  try {
    const result = await getPool().query(
      `UPDATE patient_reminders SET status = 'CANCELLED', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status = 'SCHEDULED' RETURNING id`,
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) return fail(res, 404, 'Rappel planifié introuvable.');
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

export async function listNotifications(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  try {
    const result = await getPool().query(
      `SELECT id, reminder_id, channel, message, status, scheduled_at, read_at, created_at
       FROM notifications WHERE user_id = $1
       ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [req.session.userId, limit, (page - 1) * limit]
    );
    return res.json({ notifications: result.rows.map((row) => ({
      id: row.id, reminderId: row.reminder_id, channel: row.channel,
      message: row.message, status: row.status, scheduledAt: row.scheduled_at,
      readAt: row.read_at, createdAt: row.created_at
    })), page, limit });
  } catch (error) {
    return next(error);
  }
}

export async function markNotificationRead(req, res, next) {
  if (!ensurePatient(req, res)) return;
  if (!UUID_RE.test(req.params.id)) return fail(res, 404, 'Notification introuvable.');
  try {
    const result = await getPool().query(
      `UPDATE notifications SET status = 'READ', read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2 AND status IN ('SENT', 'SIMULATED', 'FAILED', 'READ')
       RETURNING id, read_at`,
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) return fail(res, 404, 'Notification introuvable.');
    return res.json({ notification: { id: result.rows[0].id, readAt: result.rows[0].read_at } });
  } catch (error) {
    return next(error);
  }
}
