-- Simpan salinan password akun petugas dalam Supabase Vault.
-- Password hash tetap menjadi satu-satunya sumber verifikasi login.
ALTER TABLE public.petugas_kredensial
  ADD COLUMN IF NOT EXISTS password_secret_id uuid
  REFERENCES vault.secrets(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.atur_password_petugas(
  p_petugas_id text,
  p_password text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, vault
AS $$
DECLARE
  v_secret_id uuid;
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

  SELECT password_secret_id
    INTO v_secret_id
    FROM public.petugas_kredensial
   WHERE petugas_id = p_petugas_id
   FOR UPDATE;

  IF v_secret_id IS NULL THEN
    SELECT vault.create_secret(
      p_password,
      'petugas-' || p_petugas_id,
      'Password login akun petugas'
    ) INTO v_secret_id;
  ELSE
    PERFORM vault.update_secret(
      v_secret_id,
      p_password,
      'petugas-' || p_petugas_id,
      'Password login akun petugas'
    );
  END IF;

  INSERT INTO public.petugas_kredensial
    (petugas_id, password_hash, password_secret_id, diperbarui_pada)
  VALUES
    (p_petugas_id, extensions.crypt(p_password, extensions.gen_salt('bf', 12)), v_secret_id, now())
  ON CONFLICT (petugas_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        password_secret_id = EXCLUDED.password_secret_id,
        diperbarui_pada = now();

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.ambil_password_petugas_terenkripsi(
  p_petugas_id text
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, vault
AS $$
  SELECT ds.decrypted_secret
    FROM public.petugas_kredensial AS k
    JOIN vault.decrypted_secrets AS ds
      ON ds.id = k.password_secret_id
   WHERE k.petugas_id = p_petugas_id
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.atur_password_petugas(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atur_password_petugas(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.ambil_password_petugas_terenkripsi(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ambil_password_petugas_terenkripsi(text) TO service_role;

COMMENT ON COLUMN public.petugas_kredensial.password_secret_id IS
  'Referensi Supabase Vault untuk password terenkripsi; hanya dapat dibaca melalui Edge Function Admin Pusat.';
