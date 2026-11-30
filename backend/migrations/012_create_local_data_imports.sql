CREATE TABLE IF NOT EXISTS patient_data_import_batches (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  import_id UUID NOT NULL,
  schema_version SMALLINT NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  summary JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, import_id)
);

CREATE TABLE IF NOT EXISTS patient_data_import_items (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain VARCHAR(24) NOT NULL CHECK (domain IN ('measurement', 'medication', 'appointment')),
  fingerprint CHAR(64) NOT NULL,
  record_id UUID NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, domain, fingerprint)
);

CREATE INDEX IF NOT EXISTS patient_data_import_batches_owner_date_idx
  ON patient_data_import_batches (user_id, created_at DESC);
