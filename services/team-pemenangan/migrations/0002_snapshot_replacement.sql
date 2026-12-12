ALTER TABLE voters ADD COLUMN import_batch_id TEXT;
CREATE INDEX IF NOT EXISTS voters_import_batch ON voters(import_batch_id);
