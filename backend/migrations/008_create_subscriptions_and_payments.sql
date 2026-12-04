CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id VARCHAR(40) NOT NULL,
  plan_name VARCHAR(80) NOT NULL,
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'XOF',
  status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'EXPIRED', 'CANCELLED')),
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subscriptions_owner_status_idx
  ON subscriptions (user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL,
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('mobile_money', 'bank_card')),
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'XOF',
  status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED')),
  idempotency_key VARCHAR(120) NOT NULL,
  provider_reference VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, idempotency_key),
  UNIQUE (provider, provider_reference)
);

CREATE INDEX IF NOT EXISTS subscription_payments_owner_date_idx
  ON subscription_payments (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(40) NOT NULL,
  event_id VARCHAR(160) NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  payment_id UUID NOT NULL REFERENCES subscription_payments(id) ON DELETE CASCADE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);
