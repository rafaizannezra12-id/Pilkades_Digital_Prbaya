-- Rebuild custom username/password credential functions.
-- Safe to run repeatedly. Does not alter petugas rows or reset any password.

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

  IF p_password IS NULL OR char_length(p_password) < 8 THEN
    RAISE EXCEPTION 'Password minimal 8 karakter';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.petugas WHERE id = p_petugas_id
  ) THEN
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

CREATE OR REPLACE FUNCTION public.verifikasi_password_petugas(
  p_petugas_id text,
  p_password text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT COALESCE(
    (
      SELECT extensions.crypt(p_password, k.password_hash) = k.password_hash
      FROM public.petugas_kredensial AS k
      INNER JOIN public.petugas AS p ON p.id = k.petugas_id
      WHERE k.petugas_id = p_petugas_id
        AND p_password IS NOT NULL
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.atur_password_petugas(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verifikasi_password_petugas(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.atur_password_petugas(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.verifikasi_password_petugas(text, text) TO service_role;

-- Confirm the functions exist with the intended definitions and return types.
SELECT
  p.proname AS nama_fungsi,
  pg_get_function_result(p.oid) AS hasil,
  p.prosecdef AS security_definer,
  p.proconfig AS konfigurasi
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('atur_password_petugas', 'verifikasi_password_petugas')
ORDER BY p.proname;
