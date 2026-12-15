-- Data kehadiran dan catatan pemilih disimpan terpusat.
-- Akses browser hanya melalui Edge Function yang memvalidasi sesi petugas.

create table if not exists public.pilkades_kehadiran_pemilih (
  dpt_record_key text primary key,
  tps_id text not null,
  hadir boolean not null default true,
  updated_by text not null references public.petugas(id),
  updated_at timestamptz not null default now()
);

create index if not exists pilkades_kehadiran_tps_updated_idx
  on public.pilkades_kehadiran_pemilih (tps_id, updated_at desc);

create table if not exists public.pilkades_catatan_pemilih (
  id uuid primary key default gen_random_uuid(),
  dpt_record_key text not null,
  catatan text not null,
  status text not null default 'Menunggu Tinjauan',
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now()
);

create index if not exists pilkades_catatan_pemilih_status_idx
  on public.pilkades_catatan_pemilih (status, dibuat_pada desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.pilkades_catatan_pemilih'::regclass
      and conname = 'pilkades_catatan_pemilih_catatan_length_check'
  ) then
    alter table public.pilkades_catatan_pemilih
      add constraint pilkades_catatan_pemilih_catatan_length_check
      check (char_length(btrim(catatan)) between 3 and 1000) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.pilkades_catatan_pemilih'::regclass
      and conname = 'pilkades_catatan_pemilih_status_check'
  ) then
    alter table public.pilkades_catatan_pemilih
      add constraint pilkades_catatan_pemilih_status_check
      check (status in ('Menunggu Tinjauan', 'Diproses', 'Selesai', 'Ditolak')) not valid;
  end if;
end;
$;

alter table public.pilkades_catatan_pemilih
  validate constraint pilkades_catatan_pemilih_catatan_length_check;
alter table public.pilkades_catatan_pemilih
  validate constraint pilkades_catatan_pemilih_status_check;

alter table public.pilkades_kehadiran_pemilih enable row level security;
alter table public.pilkades_catatan_pemilih enable row level security;

revoke all on table public.pilkades_kehadiran_pemilih from public, anon, authenticated;
revoke all on table public.pilkades_catatan_pemilih from public, anon, authenticated;
grant all on table public.pilkades_kehadiran_pemilih to service_role;
grant all on table public.pilkades_catatan_pemilih to service_role;
