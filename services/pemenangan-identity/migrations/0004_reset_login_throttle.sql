-- Clear stale login throttling counters so legitimate users can sign in again.
-- This table contains only hashed username/IP buckets and temporary failure counters.
DELETE FROM identity_login_attempts;
