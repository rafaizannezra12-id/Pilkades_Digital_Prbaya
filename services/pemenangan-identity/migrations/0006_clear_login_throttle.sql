-- Clear all historical login block records; login throttling is disabled.
DELETE FROM identity_login_attempts;
