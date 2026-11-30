CREATE TABLE IF NOT EXISTS professional_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  profession VARCHAR(80) NOT NULL,
  registration_number VARCHAR(120),
  specialty VARCHAR(120),
  facility_name VARCHAR(180),
  city VARCHAR(100) NOT NULL,
  country VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PENDING', 'INFORMATION_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  documents_consent BOOLEAN NOT NULL DEFAULT FALSE,
  documents_consent_at TIMESTAMPTZ,
  review_note VARCHAR(1000),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS professional_applications_status_date_idx
  ON professional_applications (status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS professional_verification_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES professional_applications(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(32) NOT NULL CHECK (action IN ('SUBMITTED', 'PROFILE_UPDATED', 'VERIFIED', 'REJECTED', 'INFORMATION_REQUESTED', 'SUSPENDED')),
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  note VARCHAR(1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS professional_verification_history_application_idx
  ON professional_verification_history (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS professional_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES professional_applications(id) ON DELETE CASCADE,
  document_type VARCHAR(30) NOT NULL CHECK (document_type IN ('IDENTITY', 'LICENSE', 'DIPLOMA')),
  mime_type VARCHAR(40) NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  storage_key UUID NOT NULL UNIQUE,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  sha256 CHAR(64) NOT NULL,
  scan_status VARCHAR(20) NOT NULL CHECK (scan_status IN ('CLEAN', 'NOT_SCANNED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS professional_documents_application_idx
  ON professional_documents (application_id, created_at);
