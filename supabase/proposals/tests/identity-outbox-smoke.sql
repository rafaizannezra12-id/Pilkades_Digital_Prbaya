-- Disposable PostgreSQL smoke test for the review-only account outbox proposal.
-- Run from repository root with psql -v ON_ERROR_STOP=1.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END
$$;

CREATE TABLE public.petugas (
  id text PRIMARY KEY,
  nama text,
  username text,
  peran text,
  mode text,
  wilayah text,
  status text
);

CREATE TABLE public.petugas_kredensial (
  petugas_id text PRIMARY KEY REFERENCES public.petugas(id) ON DELETE CASCADE,
  password_hash text
);

\ir ../pemenangan-identity-outbox.sql

-- Account creation and initial password creation each enqueue a minimal event.
INSERT INTO public.petugas(id,nama,username,peran,mode,wilayah,status)
VALUES ('PTG-TEST-01','Akun Uji','uji01','Tim Pemenangan','team-pemenangan','TPS 001','Aktif');
INSERT INTO public.petugas_kredensial(petugas_id,password_hash)
VALUES ('PTG-TEST-01','bcrypt-hash-must-not-leave-parent');

-- Profile changes and password changes are propagated without credential material.
UPDATE public.petugas SET wilayah='TPS 002' WHERE id='PTG-TEST-01';
UPDATE public.petugas_kredensial SET password_hash='new-bcrypt-hash-must-not-leave-parent'
WHERE petugas_id='PTG-TEST-01';

-- The production account-delete flow removes credentials before the profile.
DELETE FROM public.petugas_kredensial WHERE petugas_id='PTG-TEST-01';
DELETE FROM public.petugas WHERE id='PTG-TEST-01';

DO $$
DECLARE
  upserts integer;
  password_events integer;
  deletes integer;
BEGIN
  SELECT count(*) INTO upserts FROM pemenangan_private.pemenangan_identity_outbox WHERE event_type='account.upsert';
  SELECT count(*) INTO password_events FROM pemenangan_private.pemenangan_identity_outbox WHERE event_type='account.password_changed';
  SELECT count(*) INTO deletes FROM pemenangan_private.pemenangan_identity_outbox WHERE event_type='account.delete';

  IF upserts <> 2 THEN RAISE EXCEPTION 'Expected 2 account.upsert events, got %', upserts; END IF;
  IF password_events <> 2 THEN RAISE EXCEPTION 'Expected 2 password events, got %', password_events; END IF;
  IF deletes <> 1 THEN RAISE EXCEPTION 'Expected 1 account.delete event, got %', deletes; END IF;

  IF EXISTS (
    SELECT 1 FROM pemenangan_private.pemenangan_identity_outbox
    WHERE payload ?| ARRAY['password','password_hash','password_secret_id','password_plaintext']
  ) THEN
    RAISE EXCEPTION 'Credential material leaked into identity outbox payload';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pemenangan_private.pemenangan_identity_outbox
    WHERE event_type='account.delete' AND payload->>'petugas_id'='PTG-TEST-01'
  ) THEN
    RAISE EXCEPTION 'Account deletion event was not retained';
  END IF;
END
$$;

CREATE TEMP TABLE claimed_identity_events AS
SELECT * FROM public.pemenangan_identity_claim_events(25);

DO $$
DECLARE
  claimed integer;
  success_id uuid;
  retry_id uuid;
  delivered boolean;
BEGIN
  SELECT count(*) INTO claimed FROM claimed_identity_events;
  IF claimed <> 5 THEN RAISE EXCEPTION 'Expected 5 claimable events, got %', claimed; END IF;

  SELECT event_id INTO success_id FROM claimed_identity_events ORDER BY event_id LIMIT 1;
  SELECT event_id INTO retry_id FROM claimed_identity_events ORDER BY event_id OFFSET 1 LIMIT 1;

  SELECT public.pemenangan_identity_ack_event(success_id, NULL) INTO delivered;
  IF delivered IS DISTINCT FROM true THEN RAISE EXCEPTION 'Successful acknowledgement failed'; END IF;

  SELECT public.pemenangan_identity_ack_event(retry_id, 'simulated network failure') INTO delivered;
  IF delivered IS DISTINCT FROM true THEN RAISE EXCEPTION 'Retry acknowledgement failed'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pemenangan_private.pemenangan_identity_outbox
    WHERE event_id=success_id AND delivered_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Successful event was not marked delivered'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pemenangan_private.pemenangan_identity_outbox
    WHERE event_id=retry_id AND delivered_at IS NULL
      AND locked_until IS NULL AND attempts=1 AND last_error='simulated network failure'
  ) THEN RAISE EXCEPTION 'Failed event was not scheduled for retry'; END IF;
END
$$;

SELECT 'identity outbox PostgreSQL smoke test passed' AS result;
