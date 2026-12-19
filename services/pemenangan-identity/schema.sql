CREATE TABLE IF NOT EXISTS identity_accounts (
  petugas_id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  username TEXT NOT NULL,
  peran TEXT NOT NULL,
  mode TEXT,
  wilayah TEXT,
  status TEXT NOT NULL,
  candidate_code TEXT,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS identity_accounts_username_ci ON identity_accounts(lower(username));

CREATE TABLE IF NOT EXISTS identity_sessions (
  token_hash TEXT PRIMARY KEY,
  petugas_id TEXT NOT NULL REFERENCES identity_accounts(petugas_id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app IN ('team','monitor')),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS identity_sessions_petugas_active ON identity_sessions(petugas_id,revoked_at);
CREATE INDEX IF NOT EXISTS identity_sessions_expiry ON identity_sessions(expires_at);

CREATE TABLE IF NOT EXISTS identity_events (
  event_id TEXT PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS identity_login_attempts (
  bucket_key TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS identity_login_attempts_blocked ON identity_login_attempts(blocked_until);
