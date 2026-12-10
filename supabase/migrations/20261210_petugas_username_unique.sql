-- Menjamin username akun petugas unik tanpa membedakan huruf besar/kecil.
-- Jalankan di Supabase SQL Editor sebelum deploy Edge Function kelola-akun-petugas.

DO $$
BEGIN
  IF EXISTS (
    SELECT lower(username)
    FROM public.petugas
    GROUP BY lower(username)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Ada username ganda pada public.petugas. Rapikan username yang duplikat terlebih dahulu.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS petugas_username_lower_unique
ON public.petugas (lower(username));

CREATE INDEX IF NOT EXISTS petugas_auth_user_id_idx
ON public.petugas (auth_user_id);
