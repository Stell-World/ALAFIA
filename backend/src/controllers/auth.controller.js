import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { getPool } from '../config/database.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9().\s-]{8,24}$/;
const COOKIE_NAME = 'alafia.sid';
const GENERIC_RESET_MESSAGE = 'Si un compte correspond à cette adresse, les instructions de réinitialisation seront envoyées.';

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function issueToken(userId, purpose, token, lifetimeMinutes) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE auth_tokens SET consumed_at = NOW()
       WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL`,
      [userId, purpose]
    );
    await client.query(
      `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + ($4::integer * INTERVAL '1 minute'))`,
      [userId, purpose, hashToken(token), lifetimeMinutes]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  // Local-only delivery until an email/SMS provider is selected and configured.
  if (process.env.NODE_ENV === 'development') {
    console.info(`[développement] code ${purpose}: ${token}`);
  }
}

function cleanProfile(body) {
  const firstName = typeof body?.firstName === 'string' ? body.firstName.trim() : '';
  const lastName = typeof body?.lastName === 'string' ? body.lastName.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const phone = typeof body?.phone === 'string' ? body.phone.replace(/[().\s-]/g, '') : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!firstName || firstName.length > 80 || !lastName || lastName.length > 80) {
    return { error: 'Les prénoms et nom sont obligatoires (80 caractères maximum).' };
  }
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: 'Adresse e-mail invalide.' };
  if (!PHONE_RE.test(phone)) return { error: 'Numéro de téléphone invalide.' };
  if (password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    return { error: 'Le mot de passe doit contenir entre 12 et 72 caractères.' };
  }

  return { firstName, lastName, email, phone, password };
}

function publicUser(user) {
  return { id: user.id, role: user.role, firstName: user.first_name, lastName: user.last_name, email: user.email };
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
}

function saveSession(req) {
  return new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
}

async function startSession(req, user) {
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.role = user.role;
  await saveSession(req);
}

export async function register(req, res, next) {
  const profile = cleanProfile(req.body);
  if (profile.error) return res.status(400).json({ error: profile.error });

  try {
    const passwordHash = await bcrypt.hash(profile.password, 12);
    const result = await getPool().query(
      `INSERT INTO users (first_name, last_name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, $5, 'PATIENT')
       RETURNING id, role, first_name, last_name, email`,
      [profile.firstName, profile.lastName, profile.email, profile.phone, passwordHash]
    );
    const user = result.rows[0];
    await startSession(req, user);
    return res.status(201).json({ userId: user.id, role: user.role });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail ou ce téléphone.' });
    }
    return next(error);
  }
}

export async function login(req, res, next) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!EMAIL_RE.test(email) || password.length < 1 || password.length > 72) {
    return res.status(400).json({ error: 'E-mail ou mot de passe invalide.' });
  }

  try {
    const result = await getPool().query(
      `SELECT id, role, first_name, last_name, email, password_hash, status
       FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    const user = result.rows[0];
    const matches = user && user.status === 'ACTIVE' && await bcrypt.compare(password, user.password_hash);
    if (!matches) return res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });

    await startSession(req, user);
    return res.json({ user: { id: user.id, role: user.role } });
  } catch (error) {
    return next(error);
  }
}

export function logout(req, res, next) {
  req.session.destroy((error) => {
    if (error) return next(error);
    const sameSite = (process.env.SESSION_SAME_SITE || 'lax').toLowerCase();
    res.clearCookie(COOKIE_NAME, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
      sameSite
    });
    return res.status(204).end();
  });
}

export async function me(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Connexion requise.' });

  try {
    const result = await getPool().query(
      `SELECT id, role, first_name, last_name, email, email_verified_at, phone_verified_at FROM users
       WHERE id = $1 AND status = 'ACTIVE' LIMIT 1`,
      [req.session.userId]
    );
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Connexion requise.' });
    return res.json({ user: {
      ...publicUser(user),
      emailVerified: Boolean(user.email_verified_at),
      phoneVerified: Boolean(user.phone_verified_at)
    } });
  } catch (error) {
    return next(error);
  }
}

export async function forgotPassword(req, res, next) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Adresse e-mail invalide.' });
  }

  try {
    // No delivery provider has been selected yet. The token is available only
    // from the local development console until a provider is configured.
    if (process.env.NODE_ENV === 'development') {
      const result = await getPool().query(
        `SELECT id FROM users WHERE email = $1 AND status = 'ACTIVE' LIMIT 1`,
        [email]
      );
      if (result.rowCount) {
        const token = randomBytes(32).toString('base64url');
        await issueToken(result.rows[0].id, 'PASSWORD_RESET', token, 15);
      }
    }
    return res.status(202).json({ message: GENERIC_RESET_MESSAGE });
  } catch (error) {
    return next(error);
  }
}

export async function resetPassword(req, res, next) {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (token.length < 32 || token.length > 128 || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ error: 'Jeton invalide ou mot de passe hors limites.' });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const tokenResult = await client.query(
      `SELECT id, user_id FROM auth_tokens
       WHERE token_hash = $1 AND purpose = 'PASSWORD_RESET'
         AND consumed_at IS NULL AND expires_at > NOW() AND attempts < 5
       FOR UPDATE`,
      [hashToken(token)]
    );
    if (!tokenResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Jeton de réinitialisation invalide ou expiré.' });
    }

    const reset = tokenResult.rows[0];
    const updated = await client.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW()
       WHERE id = $2 AND status = 'ACTIVE' RETURNING id`,
      [passwordHash, reset.user_id]
    );
    if (!updated.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Jeton de réinitialisation invalide ou expiré.' });
    }
    await client.query('UPDATE auth_tokens SET consumed_at = NOW() WHERE id = $1', [reset.id]);

    const sessionsTable = await client.query(`SELECT to_regclass('public.session') AS table_name`);
    if (sessionsTable.rows[0].table_name) {
      await client.query(`DELETE FROM "session" WHERE sess->>'userId' = $1`, [reset.user_id]);
    }
    await client.query('COMMIT');
    return res.status(204).end();
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}

export async function verifyContact(req, res, next) {
  const channel = req.body?.channel;
  if (!['email', 'phone'].includes(channel)) {
    return res.status(400).json({ error: 'Le canal doit être email ou phone.' });
  }
  const purpose = channel === 'email' ? 'VERIFY_EMAIL' : 'VERIFY_PHONE';
  const code = typeof req.body?.code === 'string' ? req.body.code : '';

  try {
    if (!code) {
      if (process.env.NODE_ENV !== 'development') {
        return res.status(503).json({ error: 'La vérification de contact nécessite un fournisseur de notification configuré.' });
      }
      const token = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await issueToken(req.session.userId, purpose, token, 10);
      return res.status(202).json({ message: 'Code de vérification généré pour le mode local.' });
    }
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Code de vérification invalide.' });

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT id FROM auth_tokens
         WHERE user_id = $1 AND purpose = $2 AND token_hash = $3
           AND consumed_at IS NULL AND expires_at > NOW() AND attempts < 5
         FOR UPDATE`,
        [req.session.userId, purpose, hashToken(code)]
      );
      if (!result.rowCount) {
        await client.query(
          `UPDATE auth_tokens SET attempts = attempts + 1
           WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > NOW()`,
          [req.session.userId, purpose]
        );
        await client.query('COMMIT');
        return res.status(400).json({ error: 'Code invalide ou expiré.' });
      }
      await client.query('UPDATE auth_tokens SET consumed_at = NOW() WHERE id = $1', [result.rows[0].id]);
      const verifiedColumn = channel === 'email' ? 'email_verified_at' : 'phone_verified_at';
      await client.query(`UPDATE users SET ${verifiedColumn} = NOW(), updated_at = NOW() WHERE id = $1`, [req.session.userId]);
      await client.query('COMMIT');
      return res.json({ verified: true, channel });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    return next(error);
  }
}
