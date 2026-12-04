import { createHash, randomUUID } from 'node:crypto';
import { getPool } from '../config/database.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const CHANNELS = new Set(['platform', 'sms', 'whatsapp']);
const MAX_ITEMS = 200;

function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function isIsoDateTime(value) {
  return typeof value === 'string'
    && ISO_RE.test(value)
    && isDate(value.slice(0, 10))
    && !Number.isNaN(Date.parse(value));
}

function isTimezone(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: value }); return true; }
  catch { return false; }
}

function isText(value, max, allowEmpty = false) {
  return typeof value === 'string' && value.trim().length <= max && (allowEmpty || value.trim().length > 0);
}

function validList(value, maxItems, maxLength) {
  return Array.isArray(value) && value.length <= maxItems && value.every((item) => isText(item, maxLength));
}

function validateImportItemArray(value, label, validate) {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return `${label} doit être une liste de ${MAX_ITEMS} éléments maximum.`;
  for (let i = 0; i < value.length; i += 1) {
    const error = validate(value[i]);
    if (error) return `${label}[${i}] : ${error}`;
  }
  return null;
}

function hasUnexpectedField(value, allowedFields) {
  return Object.keys(value).some((key) => !allowedFields.has(key));
}

export function validateLocalImportPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Le contenu doit être un objet JSON.' };
  if (body.schemaVersion !== 1) return { error: 'schemaVersion doit être égal à 1.' };
  if (!UUID_RE.test(body.importId || '')) return { error: 'importId doit être un UUID valide.' };
  const allowed = new Set(['schemaVersion', 'importId', 'healthProfile', 'measurements', 'medications', 'pregnancy', 'appointments']);
  if (Object.keys(body).some((key) => !allowed.has(key))) return { error: 'Le contenu contient un champ non reconnu.' };

  for (const [key, label] of [['measurements', 'measurements'], ['medications', 'medications'], ['appointments', 'appointments']]) {
    if (body[key] !== undefined && !Array.isArray(body[key])) return { error: `${label} doit être une liste.` };
  }
  const measurementError = validateImportItemArray(body.measurements ?? [], 'measurements', (item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return 'objet invalide.';
    if (hasUnexpectedField(item, new Set(['id', 'type', 'value', 'unit', 'measuredAt', 'note']))) return 'champ non reconnu.';
    if (item.id !== undefined && !isText(item.id, 128)) return 'identifiant local invalide.';
    if (!isText(item.type, 50) || typeof item.value !== 'number' || !Number.isFinite(item.value) || item.value < 0 || item.value > 1_000_000_000) return 'type ou valeur invalide.';
    if (!isText(item.unit, 24) || !isIsoDateTime(item.measuredAt)) return 'unité ou date ISO 8601 invalide.';
    if (item.note != null && !isText(item.note, 500, true)) return 'note invalide.';
    return null;
  });
  if (measurementError) return { error: measurementError };

  const medicationError = validateImportItemArray(body.medications ?? [], 'medications', (item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !isText(item.name, 120)) return 'nom invalide.';
    if (hasUnexpectedField(item, new Set(['id', 'name', 'reminderTimes', 'note']))) return 'champ non reconnu.';
    if (item.id !== undefined && !isText(item.id, 128)) return 'identifiant local invalide.';
    if (item.reminderTimes !== undefined && (!Array.isArray(item.reminderTimes) || item.reminderTimes.length > 12 || item.reminderTimes.some((time) => typeof time !== 'string' || !TIME_RE.test(time)))) return 'horaires HH:mm invalides.';
    if (item.note != null && !isText(item.note, 500, true)) return 'note invalide.';
    return null;
  });
  if (medicationError) return { error: medicationError };

  const appointmentError = validateImportItemArray(body.appointments ?? [], 'appointments', (item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !isText(item.reason, 300)) return 'motif invalide.';
    if (hasUnexpectedField(item, new Set(['id', 'startsAt', 'timezone', 'location', 'reason', 'reminderChannels']))) return 'champ non reconnu.';
    if (item.id !== undefined && !isText(item.id, 128)) return 'identifiant local invalide.';
    if (!isIsoDateTime(item.startsAt) || !isTimezone(item.timezone)) return 'date avec fuseau ou fuseau IANA invalide.';
    if (item.location != null && !isText(item.location, 180, true)) return 'lieu invalide.';
    if (item.reminderChannels !== undefined && (!Array.isArray(item.reminderChannels) || item.reminderChannels.length > CHANNELS.size || item.reminderChannels.some((channel) => !CHANNELS.has(channel)))) return 'canaux de rappel invalides.';
    return null;
  });
  if (appointmentError) return { error: appointmentError };

  if (body.healthProfile !== undefined) {
    const p = body.healthProfile;
    if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.healthDataConsent !== 'boolean' || !validList(p.allergies ?? [], 30, 160) || !validList(p.medicalHistory ?? [], 30, 160)) return { error: 'healthProfile invalide.' };
    if (!p.healthDataConsent && ((p.allergies?.length ?? 0) || (p.medicalHistory?.length ?? 0))) return { error: 'Le consentement santé est requis pour importer allergies et antécédents.' };
    if (Object.keys(p).some((key) => !['healthDataConsent', 'allergies', 'medicalHistory'].includes(key))) return { error: 'healthProfile contient un champ non reconnu.' };
  }

  if (body.pregnancy !== undefined && body.pregnancy !== null) {
    const p = body.pregnancy;
    if (typeof p !== 'object' || Array.isArray(p) || !isDate(p.discoveryDate) || (p.lastConsultationDate != null && !isDate(p.lastConsultationDate)) || (p.followUpNotes != null && !isText(p.followUpNotes, 1000, true))) return { error: 'pregnancy invalide.' };
    if (Object.keys(p).some((key) => !['discoveryDate', 'lastConsultationDate', 'followUpNotes'].includes(key))) return { error: 'pregnancy contient un champ non reconnu.' };
  }
  return { value: body };
}

function fingerprint(domain, value, sourceId) {
  const identity = isText(sourceId, 128) ? `source:${sourceId.trim()}` : `content:${JSON.stringify(value)}`;
  return createHash('sha256').update(`${domain}\0${identity}`).digest('hex');
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

async function insertImportedItem(client, userId, domain, value, sourceId, insertRecord) {
  const recordId = randomUUID();
  const result = await client.query(
    `INSERT INTO patient_data_import_items (user_id, domain, fingerprint, record_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, domain, fingerprint) DO NOTHING RETURNING record_id`,
    [userId, domain, fingerprint(domain, value, sourceId), recordId]
  );
  if (!result.rowCount) return false;
  await insertRecord(recordId);
  return true;
}

export async function importLocalPatientData(req, res, next) {
  if (!req.session?.userId) return res.status(401).json({ error: 'Connexion requise.' });
  if ((req.currentUserRole || req.session.role) !== 'PATIENT') return res.status(403).json({ error: 'Cette opération est réservée aux patients.' });
  const validation = validateLocalImportPayload(req.body);
  if (validation.error) return res.status(400).json({ error: validation.error });

  const { value: payload } = validation;
  const userId = req.session.userId;
  const payloadHash = createHash('sha256').update(stableJson(payload)).digest('hex');
  let client;
  try {
    client = await getPool().connect();
    await client.query('BEGIN');
    const batch = await client.query(
      `INSERT INTO patient_data_import_batches (user_id, import_id, schema_version, payload_hash, summary)
       VALUES ($1, $2, 1, $3, '{}'::jsonb) ON CONFLICT (user_id, import_id) DO NOTHING RETURNING import_id`,
      [userId, payload.importId, payloadHash]
    );
    if (!batch.rowCount) {
      const previous = await client.query('SELECT payload_hash, summary FROM patient_data_import_batches WHERE user_id = $1 AND import_id = $2', [userId, payload.importId]);
      if (previous.rows[0]?.payload_hash?.trim() !== payloadHash) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Cet importId a déjà été utilisé pour un autre contenu.' });
      }
      await client.query('COMMIT');
      return res.json({ alreadyImported: true, summary: previous.rows[0]?.summary || {} });
    }

    const summary = { created: { measurements: 0, medications: 0, appointments: 0, pregnancy: 0, healthProfile: 0 }, skipped: { measurements: 0, medications: 0, appointments: 0, pregnancy: 0, healthProfile: 0 } };
    for (const item of payload.measurements ?? []) {
      const normalized = { type: item.type.trim(), value: item.value, unit: item.unit.trim(), measuredAt: new Date(item.measuredAt).toISOString(), note: item.note?.trim() || null };
      const created = await insertImportedItem(client, userId, 'measurement', normalized, item.id, (id) => client.query(
        `INSERT INTO patient_measurements (id, user_id, type, value, unit, measured_at, note) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, userId, normalized.type, normalized.value, normalized.unit, normalized.measuredAt, normalized.note]
      ));
      summary[created ? 'created' : 'skipped'].measurements += 1;
    }
    for (const item of payload.medications ?? []) {
      const normalized = { name: item.name.trim(), reminderTimes: [...new Set(item.reminderTimes ?? [])].sort(), note: item.note?.trim() || null };
      const created = await insertImportedItem(client, userId, 'medication', normalized, item.id, (id) => client.query(
        `INSERT INTO patient_medications (id, user_id, name, reminder_times, note) VALUES ($1, $2, $3, $4::time[], $5)`,
        [id, userId, normalized.name, normalized.reminderTimes, normalized.note]
      ));
      summary[created ? 'created' : 'skipped'].medications += 1;
    }
    for (const item of payload.appointments ?? []) {
      const normalized = { startsAt: new Date(item.startsAt).toISOString(), timezone: item.timezone, location: item.location?.trim() || null, reason: item.reason.trim(), reminderChannels: [...new Set(item.reminderChannels ?? [])].sort() };
      const created = await insertImportedItem(client, userId, 'appointment', normalized, item.id, (id) => client.query(
        `INSERT INTO patient_appointments (id, user_id, starts_at, timezone, location, reason, reminder_channels) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, userId, normalized.startsAt, normalized.timezone, normalized.location, normalized.reason, normalized.reminderChannels]
      ));
      summary[created ? 'created' : 'skipped'].appointments += 1;
    }
    if (payload.pregnancy) {
      const p = payload.pregnancy;
      const inserted = await client.query(
        `INSERT INTO pregnancy_records (user_id, discovery_date, last_consultation_date, follow_up_notes)
         VALUES ($1, $2, $3, $4) ON CONFLICT (user_id) DO NOTHING RETURNING user_id`,
        [userId, p.discoveryDate, p.lastConsultationDate ?? null, p.followUpNotes?.trim() || null]
      );
      summary[inserted.rowCount ? 'created' : 'skipped'].pregnancy = 1;
    }
    if (payload.healthProfile?.healthDataConsent) {
      const p = payload.healthProfile;
      const existing = await client.query('SELECT health_data_consent, allergies, medical_history FROM patient_health_profiles WHERE user_id = $1 FOR UPDATE', [userId]);
      let imported = false;
      if (!existing.rowCount) {
        const profile = await client.query(
          `INSERT INTO patient_health_profiles (user_id, allergies, medical_history, health_data_consent, consent_updated_at)
           VALUES ($1, $2, $3, TRUE, NOW()) ON CONFLICT (user_id) DO NOTHING RETURNING user_id`,
          [userId, [...new Set(p.allergies ?? [])], [...new Set(p.medicalHistory ?? [])]]
        );
        imported = Boolean(profile.rowCount);
      } else if (!existing.rows[0].health_data_consent && !existing.rows[0].allergies?.length && !existing.rows[0].medical_history?.length) {
        const profile = await client.query(
          `UPDATE patient_health_profiles SET allergies = $2, medical_history = $3,
             health_data_consent = TRUE, consent_updated_at = NOW(), updated_at = NOW()
           WHERE user_id = $1 AND health_data_consent = FALSE
             AND cardinality(allergies) = 0 AND cardinality(medical_history) = 0 RETURNING user_id`,
          [userId, [...new Set(p.allergies ?? [])], [...new Set(p.medicalHistory ?? [])]]
        );
        imported = Boolean(profile.rowCount);
      }
      if (imported) {
        await client.query('INSERT INTO patient_health_profile_audit (user_id, event_type) VALUES ($1, $2)', [userId, 'health_data_imported']);
        summary.created.healthProfile = 1;
      } else summary.skipped.healthProfile = 1;
    }
    await client.query('UPDATE patient_data_import_batches SET summary = $3::jsonb WHERE user_id = $1 AND import_id = $2', [userId, payload.importId, JSON.stringify(summary)]);
    await client.query('COMMIT');
    return res.status(201).json({ alreadyImported: false, summary });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client?.release();
  }
}
