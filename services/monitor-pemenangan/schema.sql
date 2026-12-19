CREATE TABLE IF NOT EXISTS monitor_snapshots (
  snapshot_id INTEGER PRIMARY KEY CHECK(snapshot_id=1),
  summary_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS monitor_activity (
  event_id TEXT PRIMARY KEY,
  actor_name TEXT NOT NULL,
  actor_region TEXT,
  action TEXT NOT NULL,
  tps_id TEXT,
  candidate_code TEXT,
  changed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS monitor_activity_changed ON monitor_activity(changed_at DESC);
