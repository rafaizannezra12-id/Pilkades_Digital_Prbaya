-- Stateless signed tokens replace database-backed petugas sessions.
-- The new Edge Functions no longer read or write this table.
DROP FUNCTION IF EXISTS public.buat_sesi_petugas_tunggal(text, text, timestamptz);
DROP TABLE IF EXISTS public.petugas_sesi;
