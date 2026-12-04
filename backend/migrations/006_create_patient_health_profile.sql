CREATE TABLE IF NOT EXISTS patient_health_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  date_of_birth DATE,
  city VARCHAR(100),
  country VARCHAR(100),
  preferred_language VARCHAR(10) NOT NULL DEFAULT 'fr',
  allergies TEXT[] NOT NULL DEFAULT '{}',
  medical_history TEXT[] NOT NULL DEFAULT '{}',
  health_data_consent BOOLEAN NOT NULL DEFAULT FALSE,
  consent_updated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    health_data_consent OR
    (cardinality(allergies) = 0 AND cardinality(medical_history) = 0)
  )
);

CREATE TABLE IF NOT EXISTS patient_health_profile_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS patient_health_profile_audit_owner_date_idx
  ON patient_health_profile_audit (user_id, created_at DESC);
