-- Keep the primary account and its existing password hash.
-- The owner explicitly requested removal of all other current petugas accounts.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.petugas WHERE id = 'PTG-001' AND lower(username) = 'rafaizan') THEN
    RAISE EXCEPTION 'Akun utama PTG-001 / rafaizan tidak ditemukan; migrasi dibatalkan.';
  END IF;
END;
$$;

-- Existing browser sessions are intentionally revoked so the primary account
-- starts with a clean single-device session after this migration.
DELETE FROM public.petugas_sesi;

DELETE FROM public.petugas
WHERE id <> 'PTG-001';

-- Preserve the current password_hash; only change the primary account role.
UPDATE public.petugas
SET peran = 'Admin Pusat',
    mode = 'office',
    wilayah = 'Kantor Panitia Desa',
    diperbarui_pada = now()
WHERE id = 'PTG-001';

-- There may only ever be one session row per account.
CREATE UNIQUE INDEX IF NOT EXISTS petugas_sesi_one_row_per_petugas
  ON public.petugas_sesi (petugas_id);

CREATE OR REPLACE FUNCTION public.buat_sesi_petugas_tunggal(
  p_petugas_id text,
  p_token_hash text,
  p_berlaku_sampai timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_petugas_id IS NULL OR btrim(p_petugas_id) = '' OR
     p_token_hash IS NULL OR btrim(p_token_hash) = '' OR
     p_berlaku_sampai IS NULL OR p_berlaku_sampai <= now() THEN
    RAISE EXCEPTION 'Parameter sesi tidak valid';
  END IF;

  -- Serialize concurrent login attempts for this account.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_petugas_id, 0));

  DELETE FROM public.petugas_sesi
  WHERE petugas_id = p_petugas_id
    AND berlaku_sampai <= now();

  IF EXISTS (
    SELECT 1 FROM public.petugas_sesi
    WHERE petugas_id = p_petugas_id
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.petugas_sesi (petugas_id, token_hash, berlaku_sampai)
  VALUES (p_petugas_id, p_token_hash, p_berlaku_sampai);

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.buat_sesi_petugas_tunggal(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.buat_sesi_petugas_tunggal(text, text, timestamptz) TO service_role;

-- Generated passwords are six characters; existing password hashes remain untouched.
CREATE OR REPLACE FUNCTION public.atur_password_petugas(
  p_petugas_id text,
  p_password text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_petugas_id IS NULL OR btrim(p_petugas_id) = '' THEN
    RAISE EXCEPTION 'ID petugas wajib diisi';
  END IF;

  IF p_password IS NULL OR char_length(p_password) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.petugas WHERE id = p_petugas_id) THEN
    RAISE EXCEPTION 'Petugas tidak ditemukan';
  END IF;

  INSERT INTO public.petugas_kredensial (petugas_id, password_hash, diperbarui_pada)
  VALUES (
    p_petugas_id,
    extensions.crypt(p_password, extensions.gen_salt('bf', 12)),
    now()
  )
  ON CONFLICT (petugas_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        diperbarui_pada = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.atur_password_petugas(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.atur_password_petugas(text, text) TO service_role;
