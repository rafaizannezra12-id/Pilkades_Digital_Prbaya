CREATE TABLE IF NOT EXISTS identity_login_attempts (
  bucket_key TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS identity_login_attempts_blocked ON identity_login_attempts(blocked_until);
