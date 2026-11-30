import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getPool } from '../config/database.js';

const STANDARD_PLAN = Object.freeze({ id: 'standard', name: 'Standard', amountXof: 15000, currency: 'XOF' });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

function ensurePatient(req, res) {
  if (!req.session?.userId) {
    res.status(401).json({ error: 'Connexion requise.' });
    return false;
  }
  if (req.session.role !== 'PATIENT') {
    res.status(403).json({ error: 'Cette opération est réservée aux patients.' });
    return false;
  }
  return true;
}

function paymentView(row) {
  return {
    id: row.id,
    subscriptionId: row.subscription_id,
    provider: row.provider,
    paymentMethod: row.payment_method,
    amount: row.amount_xof,
    currency: row.currency,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function getMySubscription(req, res, next) {
  if (!ensurePatient(req, res)) return;
  try {
    const result = await getPool().query(
      `SELECT id, plan_id, plan_name, amount_xof, currency, status,
              started_at, expires_at, cancel_at_period_end
       FROM subscriptions WHERE user_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [req.session.userId]
    );
    if (!result.rowCount) {
      return res.json({ subscription: {
        status: 'FREE', planId: null, planName: 'Free', amount: 0,
        currency: 'XOF', startedAt: null, expiresAt: null
      } });
    }
    const row = result.rows[0];
    const status = row.status === 'ACTIVE' && row.expires_at && new Date(row.expires_at) <= new Date()
      ? 'EXPIRED'
      : row.status;
    if (status === 'EXPIRED' && row.status !== 'EXPIRED') {
      await getPool().query(
        `UPDATE subscriptions SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1`,
        [row.id]
      );
    }
    return res.json({ subscription: {
      id: row.id,
      status,
      planId: row.plan_id,
      planName: row.plan_name,
      amount: row.amount_xof,
      currency: row.currency,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      cancelAtPeriodEnd: row.cancel_at_period_end
    } });
  } catch (error) {
    return next(error);
  }
}

export async function createCheckout(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const { planId, paymentMethod, phoneNumber } = req.body || {};
  if (planId !== STANDARD_PLAN.id || !['mobile_money', 'bank_card'].includes(paymentMethod)) {
    return res.status(400).json({ error: 'Formule ou moyen de paiement invalide.' });
  }
  if (paymentMethod === 'mobile_money' && (typeof phoneNumber !== 'string' || !PHONE_RE.test(phoneNumber))) {
    return res.status(400).json({ error: 'Un numéro Mobile Money au format international est requis.' });
  }
  const headerKey = req.get('Idempotency-Key');
  if (headerKey && (headerKey.length > 120 || !/^[A-Za-z0-9._:-]{8,120}$/.test(headerKey))) {
    return res.status(400).json({ error: 'Clé Idempotency-Key invalide.' });
  }
  const idempotencyKey = headerKey || randomUUID();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`${req.session.userId}:${idempotencyKey}`]
    );
    const existing = await client.query(
      `SELECT p.*, s.plan_id FROM subscription_payments p
       JOIN subscriptions s ON s.id = p.subscription_id
       WHERE p.user_id = $1 AND p.idempotency_key = $2 FOR UPDATE`,
      [req.session.userId, idempotencyKey]
    );
    if (existing.rowCount) {
      const payment = existing.rows[0];
      if (payment.plan_id !== planId || payment.payment_method !== paymentMethod) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Cette clé d’idempotence est déjà liée à un autre paiement.' });
      }
      await client.query('COMMIT');
      return res.status(200).json({
        payment: paymentView(payment),
        message: 'Parcours sandbox : aucun paiement réel n’a été lancé.'
      });
    }

    const subscriptionResult = await client.query(
      `INSERT INTO subscriptions (user_id, plan_id, plan_name, amount_xof, currency, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING') RETURNING id`,
      [req.session.userId, STANDARD_PLAN.id, STANDARD_PLAN.name, STANDARD_PLAN.amountXof, STANDARD_PLAN.currency]
    );
    const paymentResult = await client.query(
      `INSERT INTO subscription_payments (
         user_id, subscription_id, provider, payment_method, amount_xof, currency,
         status, idempotency_key
       ) VALUES ($1, $2, 'sandbox', $3, $4, $5, 'PENDING', $6)
       RETURNING *`,
      [req.session.userId, subscriptionResult.rows[0].id, paymentMethod, STANDARD_PLAN.amountXof, STANDARD_PLAN.currency, idempotencyKey]
    );
    await client.query('COMMIT');
    return res.status(201).json({
      payment: paymentView(paymentResult.rows[0]),
      message: 'Démonstration uniquement : aucun paiement réel n’a été lancé. La durée de 30 jours est provisoire.'
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}

export async function getPayment(req, res, next) {
  if (!ensurePatient(req, res)) return;
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Paiement introuvable.' });
  try {
    const result = await getPool().query(
      'SELECT * FROM subscription_payments WHERE id = $1 AND user_id = $2',
      [req.params.id, req.session.userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Paiement introuvable.' });
    return res.json({ payment: paymentView(result.rows[0]) });
  } catch (error) {
    return next(error);
  }
}

export async function cancelSubscription(req, res, next) {
  if (!ensurePatient(req, res)) return;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, status FROM subscriptions
       WHERE user_id = $1 AND status IN ('ACTIVE', 'PENDING')
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [req.session.userId]
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Aucun abonnement actif ou en attente.' });
    }
    const subscription = result.rows[0];
    if (subscription.status === 'PENDING') {
      await client.query(
        `UPDATE subscriptions SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`,
        [subscription.id]
      );
      await client.query(
        `UPDATE subscription_payments SET status = 'CANCELLED', updated_at = NOW()
         WHERE subscription_id = $1 AND status = 'PENDING'`,
        [subscription.id]
      );
    } else {
      await client.query(
        `UPDATE subscriptions SET cancel_at_period_end = TRUE, updated_at = NOW() WHERE id = $1`,
        [subscription.id]
      );
    }
    await client.query('COMMIT');
    return res.json({ cancelled: true, effective: subscription.status === 'PENDING' ? 'immediately' : 'at_period_end' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}

function validSignature(req) {
  const secret = process.env.PAYMENT_SANDBOX_WEBHOOK_SECRET ||
    (process.env.NODE_ENV === 'development' ? 'alafia-local-sandbox-only' : '');
  const timestamp = Number(req.get('x-alafia-timestamp'));
  const signature = (req.get('x-alafia-signature') || '').replace(/^sha256=/i, '');
  if (!secret || !req.rawBody || !Number.isInteger(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(req.rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function handleSandboxWebhook(req, res, next) {
  if (req.params.provider !== 'sandbox') return res.status(404).json({ error: 'Prestataire inconnu.' });
  if (!validSignature(req)) return res.status(401).json({ error: 'Signature ou horodatage invalide.' });
  const { eventId, paymentId, status, amount, currency } = req.body || {};
  if (typeof eventId !== 'string' || eventId.length < 1 || eventId.length > 160 ||
      typeof paymentId !== 'string' || !UUID_RE.test(paymentId) ||
      !['paid', 'failed', 'refunded'].includes(status) || !Number.isInteger(amount) || currency !== 'XOF') {
    return res.status(400).json({ error: 'Événement de paiement invalide.' });
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const paymentResult = await client.query(
      `SELECT p.id, p.user_id, p.subscription_id, p.amount_xof, p.currency, p.status
       FROM subscription_payments p WHERE p.id = $1 AND p.provider = 'sandbox' FOR UPDATE`,
      [paymentId]
    );
    if (!paymentResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Paiement introuvable.' });
    }
    const payment = paymentResult.rows[0];
    if (payment.amount_xof !== amount || payment.currency.trim() !== currency) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Montant ou devise non conforme au paiement.' });
    }
    if (status === 'refunded' && payment.status !== 'PAID') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Seul un paiement confirmé peut être remboursé.' });
    }
    const eventResult = await client.query(
      `INSERT INTO payment_webhook_events (provider, event_id, event_type, payment_id)
       VALUES ('sandbox', $1, $2, $3) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [eventId, status.toUpperCase(), paymentId]
    );
    if (!eventResult.rowCount) {
      await client.query('COMMIT');
      return res.json({ received: true, duplicate: true });
    }

    if (payment.status === 'PENDING') {
      const paymentStatus = status === 'paid' ? 'PAID' : status === 'failed' ? 'FAILED' : 'REFUNDED';
      await client.query(
        'UPDATE subscription_payments SET status = $1, updated_at = NOW() WHERE id = $2',
        [paymentStatus, paymentId]
      );
      if (status === 'paid') {
        await client.query(
          `UPDATE subscriptions
           SET status = 'ACTIVE', started_at = NOW(), expires_at = NOW() + INTERVAL '30 days', updated_at = NOW()
           WHERE id = $1 AND status = 'PENDING'`,
          [payment.subscription_id]
        );
      } else {
        await client.query(
          `UPDATE subscriptions SET status = 'CANCELLED', updated_at = NOW()
           WHERE id = $1 AND status = 'PENDING'`,
          [payment.subscription_id]
        );
      }
    } else if (status === 'refunded' && payment.status === 'PAID') {
      await client.query(
        `UPDATE subscription_payments SET status = 'REFUNDED', updated_at = NOW() WHERE id = $1`,
        [paymentId]
      );
      await client.query(
        `UPDATE subscriptions SET status = 'CANCELLED', updated_at = NOW()
         WHERE id = $1 AND status = 'ACTIVE'`,
        [payment.subscription_id]
      );
    }
    await client.query('COMMIT');
    return res.status(202).json({ received: true, duplicate: false });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}
