CREATE TABLE IF NOT EXISTS patient_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_type VARCHAR(30) NOT NULL CHECK (document_type IN ('MEDICAL_REPORT', 'PRESCRIPTION', 'EXAM_RESULT', 'OTHER')),
  mime_type VARCHAR(40) NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  storage_key UUID NOT NULL UNIQUE,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  sha256 CHAR(64) NOT NULL,
  scan_status VARCHAR(20) NOT NULL CHECK (scan_status IN ('CLEAN', 'NOT_SCANNED')),
  consented_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS patient_documents_owner_created_idx
  ON patient_documents (user_id, created_at DESC, id);
