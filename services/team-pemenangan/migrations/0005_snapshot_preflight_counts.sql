ALTER TABLE import_batches ADD COLUMN expected_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_batches ADD COLUMN expected_tps_count INTEGER NOT NULL DEFAULT 0;
