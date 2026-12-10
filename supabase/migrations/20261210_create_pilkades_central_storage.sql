-- Fondasi penyimpanan pusat Pilkades Digital.
-- Migrasi ini hanya membuat struktur baru; tidak memindahkan, mengubah,
-- atau menghapus data lama dan tidak mengaktifkan akses browser langsung.

CREATE TABLE IF NOT EXISTS public.pilkades_data_pusat_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  koleksi text NOT NULL,
  record_key text NOT NULL,
  scope_type text NOT NULL DEFAULT 'global'
    CHECK (scope_type IN ('global', 'tps', 'dusun')),
  scope_key text NOT NULL DEFAULT '',
  payload jsonb NOT NULL,
  versi bigint NOT NULL DEFAULT 1 CHECK (versi > 0),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_pada timestamptz NOT NULL DEFAULT now(),
  diperbarui_oleh text,
  CONSTRAINT pilkades_data_pusat_v1_key_unique
    UNIQUE (koleksi, record_key),
  CONSTRAINT pilkades_data_pusat_v1_scope_check
    CHECK (
      (scope_type = 'global' AND scope_key = '') OR
      (scope_type IN ('tps', 'dusun') AND length(btrim(scope_key)) > 0)
    )
);

CREATE INDEX IF NOT EXISTS pilkades_data_pusat_v1_koleksi_idx
  ON public.pilkades_data_pusat_v1 (koleksi);
CREATE INDEX IF NOT EXISTS pilkades_data_pusat_v1_scope_idx
  ON public.pilkades_data_pusat_v1 (scope_type, scope_key);
CREATE INDEX IF NOT EXISTS pilkades_data_pusat_v1_updated_idx
  ON public.pilkades_data_pusat_v1 (diperbarui_pada DESC);

CREATE TABLE IF NOT EXISTS public.pilkades_data_pusat_riwayat_v1 (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  koleksi text NOT NULL,
  record_key text NOT NULL,
  operasi text NOT NULL CHECK (operasi IN ('insert', 'update', 'delete')),
  scope_type text NOT NULL CHECK (scope_type IN ('global', 'tps', 'dusun')),
  scope_key text NOT NULL DEFAULT '',
  data_sebelum jsonb,
  data_sesudah jsonb,
  pelaku_petugas_id text,
  waktu timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pilkades_data_pusat_riwayat_record_idx
  ON public.pilkades_data_pusat_riwayat_v1 (koleksi, record_key, waktu DESC);
CREATE INDEX IF NOT EXISTS pilkades_data_pusat_riwayat_actor_idx
  ON public.pilkades_data_pusat_riwayat_v1 (pelaku_petugas_id, waktu DESC);

ALTER TABLE public.pilkades_data_pusat_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pilkades_data_pusat_riwayat_v1 ENABLE ROW LEVEL SECURITY;

-- Seluruh akses browser ditolak. Akses hanya melalui Edge Function
-- yang memvalidasi token petugas dan ruang lingkup penugasannya.
REVOKE ALL ON TABLE public.pilkades_data_pusat_v1 FROM anon, authenticated;
REVOKE ALL ON TABLE public.pilkades_data_pusat_riwayat_v1 FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pilkades_data_pusat_v1 TO service_role;
GRANT SELECT, INSERT ON TABLE public.pilkades_data_pusat_riwayat_v1 TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.pilkades_data_pusat_riwayat_v1_id_seq TO service_role;

COMMENT ON TABLE public.pilkades_data_pusat_v1 IS
  'Penyimpanan pusat terstruktur per koleksi dan ruang lingkup; akses hanya melalui Edge Function terotorisasi.';
COMMENT ON TABLE public.pilkades_data_pusat_riwayat_v1 IS
  'Log perubahan append-only untuk penyimpanan pusat Pilkades Digital.';
