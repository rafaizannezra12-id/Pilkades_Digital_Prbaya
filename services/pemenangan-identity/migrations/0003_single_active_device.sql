-- One active device/session per Pemenangan account.
-- Preserve the newest still-valid session if legacy data contains duplicates.
UPDATE identity_sessions
SET revoked_at = unixepoch()
WHERE revoked_at IS NULL AND expires_at <= unixepoch();

WITH ranked AS (
  SELECT token_hash,
         ROW_NUMBER() OVER (PARTITION BY petugas_id ORDER BY expires_at DESC, rowid DESC) AS rn
  FROM identity_sessions
  WHERE revoked_at IS NULL
)
UPDATE identity_sessions
SET revoked_at = unixepoch()
WHERE token_hash IN (SELECT token_hash FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS identity_sessions_one_active_device
ON identity_sessions(petugas_id)
WHERE revoked_at IS NULL;
