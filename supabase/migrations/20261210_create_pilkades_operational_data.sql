-- Penyimpanan pusat operasional Pilkades.
-- Data lama tidak dihapus atau dipindahkan oleh migrasi ini.
create table if not exists public.pilkades_operational_data (
  dataset_key text not null,
  record_key text not null,
  data jsonb not null,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (dataset_key, record_key),
  constraint pilkades_operational_data_dataset_check check (
    dataset_key in (
      'dps',
      'hasil_pendataan',
      'dpt_aktif',
      'dpt_arsip',
      'dpt_riwayat',
      'dpt_jurnal',
      'daftar_tps',
      'penugasan_petugas',
      'data_calon',
      'quick_count'
    )
  ),
  constraint pilkades_operational_data_json_object check (jsonb_typeof(data) = 'object')
);

create index if not exists pilkades_operational_data_updated_at_idx
  on public.pilkades_operational_data (dataset_key, updated_at desc);

alter table public.pilkades_operational_data enable row level security;
alter table public.pilkades_operational_data force row level security;

-- Akses hanya melalui Edge Function server-side yang memvalidasi sesi petugas.
revoke all on table public.pilkades_operational_data from anon, authenticated;
grant all on table public.pilkades_operational_data to service_role;
