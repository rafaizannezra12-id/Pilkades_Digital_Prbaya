PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tps_reference (
  tps_id TEXT PRIMARY KEY,
  tps_number INTEGER NOT NULL UNIQUE,
  tps_label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS voters (
  record_key TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  tps_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  import_batch_id TEXT
);
CREATE INDEX IF NOT EXISTS voters_tps ON voters(tps_id);
CREATE INDEX IF NOT EXISTS voters_import_batch ON voters(import_batch_id);
CREATE INDEX IF NOT EXISTS voters_name ON voters(json_extract(data_json,'$.nama'));

CREATE TABLE IF NOT EXISTS team_choices (
  record_key TEXT NOT NULL REFERENCES voters(record_key) ON DELETE CASCADE,
  owner_candidate TEXT NOT NULL CHECK(owner_candidate IN ('01','02','03','04','05')),
  candidate TEXT NOT NULL CHECK(candidate IN ('01','02','03','04','05')),
  tps_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(record_key, owner_candidate)
);
CREATE INDEX IF NOT EXISTS team_choices_tps_owner ON team_choices(tps_id,owner_candidate);
CREATE INDEX IF NOT EXISTS team_choices_owner ON team_choices(owner_candidate);
CREATE INDEX IF NOT EXISTS team_choices_candidate ON team_choices(candidate);
CREATE INDEX IF NOT EXISTS team_choices_actor_owner ON team_choices(actor_id,owner_candidate);

CREATE TABLE IF NOT EXISTS team_activity (
  event_id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_username TEXT NOT NULL,
  actor_region TEXT,
  action TEXT NOT NULL,
  record_key TEXT,
  tps_id TEXT,
  candidate TEXT,
  changed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS team_activity_changed ON team_activity(changed_at DESC);

CREATE TABLE IF NOT EXISTS dataset_state (
  dataset_key TEXT PRIMARY KEY,
  ready INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS team_summary (
  snapshot_id INTEGER PRIMARY KEY CHECK(snapshot_id=1),
  summary_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS import_batches (
  batch_id TEXT PRIMARY KEY,
  received_count INTEGER NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS monitor_outbox (
  event_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS monitor_outbox_pending ON monitor_outbox(available_at) WHERE delivered_at IS NULL;

CREATE TABLE IF NOT EXISTS import_lock (
  dataset_key TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL DEFAULT '',
  lease_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO import_lock(dataset_key,batch_id,lease_until)
VALUES('dpt_aktif','',0);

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

ALTER TABLE import_batches ADD COLUMN expected_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_batches ADD COLUMN expected_tps_count INTEGER NOT NULL DEFAULT 0;
