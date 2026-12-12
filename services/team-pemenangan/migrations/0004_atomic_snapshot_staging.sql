CREATE TABLE IF NOT EXISTS tps_import_staging (
  batch_id TEXT NOT NULL,
  tps_id TEXT NOT NULL,
  tps_number INTEGER NOT NULL,
  tps_label TEXT NOT NULL,
  PRIMARY KEY(batch_id,tps_id),
  UNIQUE(batch_id,tps_number)
);
CREATE TABLE IF NOT EXISTS voter_import_staging (
  batch_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  data_json TEXT NOT NULL,
  tps_id TEXT NOT NULL,
  PRIMARY KEY(batch_id,record_key)
);
CREATE INDEX IF NOT EXISTS voter_import_staging_batch ON voter_import_staging(batch_id);
