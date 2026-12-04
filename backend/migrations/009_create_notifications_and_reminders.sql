CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  platform_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  sms_consent BOOLEAN NOT NULL DEFAULT FALSE,
  sms_consent_at TIMESTAMPTZ,
  whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp_consent BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp_consent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT sms_enabled OR sms_consent),
  CHECK (NOT whatsapp_enabled OR whatsapp_consent)
);

CREATE TABLE IF NOT EXISTS notification_consent_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  consented BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notification_consent_audit_owner_date_idx
  ON notification_consent_audit (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS patient_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_type VARCHAR(20) NOT NULL CHECK (reminder_type IN ('medication', 'appointment', 'custom')),
  reference_id UUID,
  label VARCHAR(120) NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  timezone VARCHAR(64) NOT NULL,
  channels TEXT[] NOT NULL DEFAULT ARRAY['platform']::text[],
  status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'SENT', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (cardinality(channels) BETWEEN 1 AND 3),
  CHECK (channels <@ ARRAY['platform', 'sms', 'whatsapp']::text[])
);

CREATE INDEX IF NOT EXISTS patient_reminders_due_idx
  ON patient_reminders (scheduled_at, id)
  WHERE status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS patient_reminders_owner_date_idx
  ON patient_reminders (user_id, scheduled_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_id UUID REFERENCES patient_reminders(id) ON DELETE SET NULL,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('platform', 'sms', 'whatsapp')),
  message VARCHAR(160) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('SENT', 'SIMULATED', 'READ', 'FAILED', 'CANCELLED')),
  scheduled_at TIMESTAMPTZ NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reminder_id, channel)
);

CREATE INDEX IF NOT EXISTS notifications_owner_date_idx
  ON notifications (user_id, created_at DESC, id DESC);
