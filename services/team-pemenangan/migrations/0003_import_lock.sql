CREATE TABLE IF NOT EXISTS import_lock (
  dataset_key TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL DEFAULT '',
  lease_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO import_lock(dataset_key,batch_id,lease_until)
VALUES('dpt_aktif','',0);
