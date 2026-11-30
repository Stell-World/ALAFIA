CREATE TABLE IF NOT EXISTS private_document_cleanup (
  storage_key UUID PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS private_document_cleanup_created_idx
  ON private_document_cleanup (created_at, storage_key);
