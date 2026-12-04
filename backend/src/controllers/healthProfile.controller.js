import { getPool } from '../config/database.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LANGUAGE_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
const ALLOWED_FIELDS = new Set([
  'dateOfBirth', 'city', 'country', 'preferredLanguage',
  'allergies', 'medicalHistory', 'healthDataConsent'
]);

function mapProfile(row) {
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    dateOfBirth: row.date_of_birth,
    city: row.city,
    country: row.country,
    preferredLanguage: row.preferred_language,
    allergies: row.allergies,
    medicalHistory: row.medical_history,
    healthDataConsent: row.health_data_consent,
    updatedAt: row.updated_at
  };
}

function validDate(value) {
  if (value === null) return true;
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value && date <= new Date();
}

function cleanText(value, max, label) {
  if (value === null) return { value: null };
  if (typeof value !== 'string' || value.trim().length > max) {
    return { error: `${label} doit contenir au maximum ${max} caractères.` };
  }
  return { value: value.trim() || null };
}

function cleanList(value, label) {
  if (!Array.isArray(value) || value.length > 30) {
    return { error: `${label} doit être une liste de 30 éléments maximum.` };
  }
  const items = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 160) {
      return { error: `Chaque élément de ${label} doit contenir entre 1 et 160 caractères.` };
    }
    items.push(item.trim());
  }
  return { value: [...new Set(items)] };
}

export async function getHealthProfile(req, res, next) {
  try {
    const result = await getPool().query(
      `SELECT u.first_name, u.last_name, p.date_of_birth, p.city, p.country,
              COALESCE(p.preferred_language, 'fr') AS preferred_language,
              COALESCE(p.allergies, '{}') AS allergies,
              COALESCE(p.medical_history, '{}') AS medical_history,
              COALESCE(p.health_data_consent, FALSE) AS health_data_consent,
              p.updated_at
       FROM users u
       LEFT JOIN patient_health_profiles p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'ACTIVE'`,
      [req.session.userId]
    );
    if (!result.rowCount) return res.status(401).json({ error: 'Connexion requise.' });
    return res.json({ healthProfile: mapProfile(result.rows[0]) });
  } catch (error) {
    return next(error);
  }
}

export async function updateHealthProfile(req, res, next) {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const fields = Object.keys(body);
  if (!fields.length || fields.some((field) => !ALLOWED_FIELDS.has(field))) {
    return res.status(400).json({ error: 'Champs de profil invalides ou absents.' });
  }
  if (Object.hasOwn(body, 'dateOfBirth') && !validDate(body.dateOfBirth)) {
    return res.status(400).json({ error: 'La date de naissance doit être une date valide, non future, au format AAAA-MM-JJ.' });
  }
  if (Object.hasOwn(body, 'preferredLanguage') &&
      (typeof body.preferredLanguage !== 'string' || !LANGUAGE_RE.test(body.preferredLanguage))) {
    return res.status(400).json({ error: 'Code de langue invalide.' });
  }
  const city = Object.hasOwn(body, 'city') ? cleanText(body.city, 100, 'La ville') : null;
  const country = Object.hasOwn(body, 'country') ? cleanText(body.country, 100, 'Le pays') : null;
  if (city?.error) return res.status(400).json({ error: city.error });
  if (country?.error) return res.status(400).json({ error: country.error });
  const allergies = Object.hasOwn(body, 'allergies') ? cleanList(body.allergies, 'Les allergies') : null;
  const medicalHistory = Object.hasOwn(body, 'medicalHistory') ? cleanList(body.medicalHistory, 'Les antécédents') : null;
  if (allergies?.error) return res.status(400).json({ error: allergies.error });
  if (medicalHistory?.error) return res.status(400).json({ error: medicalHistory.error });
  if (Object.hasOwn(body, 'healthDataConsent') && typeof body.healthDataConsent !== 'boolean') {
    return res.status(400).json({ error: 'healthDataConsent doit être un booléen.' });
  }
  if (body.healthDataConsent === false && ((allergies?.value?.length ?? 0) || (medicalHistory?.value?.length ?? 0))) {
    return res.status(400).json({ error: 'Les données de santé doivent être effacées lors du retrait du consentement.' });
  }

  const pool = getPool();
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const previousResult = await client.query(
      'SELECT health_data_consent FROM patient_health_profiles WHERE user_id = $1 FOR UPDATE',
      [req.session.userId]
    );
    const wasConsented = previousResult.rows[0]?.health_data_consent === true;
    const willConsent = Object.hasOwn(body, 'healthDataConsent') ? body.healthDataConsent : wasConsented;
    const containsHealthData = (allergies?.value?.length ?? 0) > 0 || (medicalHistory?.value?.length ?? 0) > 0;
    if (containsHealthData && !willConsent) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Le consentement explicite est requis pour enregistrer ces données de santé.' });
    }

    const result = await client.query(
      `INSERT INTO patient_health_profiles (
         user_id, date_of_birth, city, country, preferred_language, allergies,
         medical_history, health_data_consent, consent_updated_at, updated_at
       ) VALUES (
         $1,
         CASE WHEN $2 THEN $3::date ELSE NULL END,
         CASE WHEN $4 THEN $5 ELSE NULL END,
         CASE WHEN $6 THEN $7 ELSE NULL END,
         CASE WHEN $8 THEN $9 ELSE 'fr' END,
         CASE WHEN $10 THEN $11::text[] ELSE '{}' END,
         CASE WHEN $12 THEN $13::text[] ELSE '{}' END,
         $14,
         CASE WHEN $15 THEN NOW() ELSE NULL END,
         NOW()
       )
       ON CONFLICT (user_id) DO UPDATE SET
         date_of_birth = CASE WHEN $2 THEN $3::date ELSE patient_health_profiles.date_of_birth END,
         city = CASE WHEN $4 THEN $5 ELSE patient_health_profiles.city END,
         country = CASE WHEN $6 THEN $7 ELSE patient_health_profiles.country END,
         preferred_language = CASE WHEN $8 THEN $9 ELSE patient_health_profiles.preferred_language END,
         allergies = CASE WHEN $14 = FALSE THEN '{}'::text[] WHEN $10 THEN $11::text[] ELSE patient_health_profiles.allergies END,
         medical_history = CASE WHEN $14 = FALSE THEN '{}'::text[] WHEN $12 THEN $13::text[] ELSE patient_health_profiles.medical_history END,
         health_data_consent = $14,
         consent_updated_at = CASE WHEN $15 THEN NOW() ELSE patient_health_profiles.consent_updated_at END,
         updated_at = NOW()
       RETURNING user_id`,
      [
        req.session.userId,
        Object.hasOwn(body, 'dateOfBirth'), body.dateOfBirth ?? null,
        city !== null, city?.value ?? null,
        country !== null, country?.value ?? null,
        Object.hasOwn(body, 'preferredLanguage'), body.preferredLanguage ?? 'fr',
        allergies !== null, allergies?.value ?? [],
        medicalHistory !== null, medicalHistory?.value ?? [],
        willConsent,
        Object.hasOwn(body, 'healthDataConsent') && body.healthDataConsent !== wasConsented
      ]
    );

    const eventTypes = [];
    if (!wasConsented && willConsent) eventTypes.push('health_consent_granted');
    if (wasConsented && !willConsent) eventTypes.push('health_consent_revoked');
    if (containsHealthData) eventTypes.push('health_data_updated');
    if (!eventTypes.length) eventTypes.push('profile_updated');
    for (const eventType of eventTypes) {
      await client.query(
        'INSERT INTO patient_health_profile_audit (user_id, event_type) VALUES ($1, $2)',
        [req.session.userId, eventType]
      );
    }
    await client.query('COMMIT');

    const profileResult = await pool.query(
      `SELECT u.first_name, u.last_name, p.date_of_birth, p.city, p.country,
              p.preferred_language, p.allergies, p.medical_history,
              p.health_data_consent, p.updated_at
       FROM users u JOIN patient_health_profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [req.session.userId]
    );
    return res.json({ healthProfile: mapProfile(profileResult.rows[0]) });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client?.release();
  }
}
