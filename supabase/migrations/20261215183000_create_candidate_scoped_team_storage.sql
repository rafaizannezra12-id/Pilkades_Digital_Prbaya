-- Candidate-scoped Team Pemenangan storage.
-- Branch-only migration. Does not copy, update, or delete legacy rows.

create table if not exists public.pilkades_team_candidate_counters (
  calon_id uuid primary key,
  nomor_urut_calon smallint not null unique check (nomor_urut_calon between 1 and 5),
  nomor_berikutnya bigint not null default 1 check (nomor_berikutnya >= 1),
  diperbarui_pada timestamptz not null default now()
);

insert into public.pilkades_team_candidate_counters (calon_id, nomor_urut_calon)
values
  ('53c65692-4b7c-41f0-b1c9-9610110adf73', 1),
  ('665ba219-39ae-4f97-b5b7-88f0ca2aa2d4', 2),
  ('5be541cf-d088-4253-b624-ab47c5be017b', 3),
  ('ce94311f-fccd-4aef-867b-a4aebc592ea5', 4),
  ('6322e8c2-929e-4ffc-977d-2424825ef6ff', 5)
on conflict (calon_id) do nothing;

create table if not exists public.pilkades_petugas_penugasan_calon (
  id uuid primary key default gen_random_uuid(),
  petugas_id text not null,
  calon_id uuid not null references public.pilkades_team_candidate_counters(calon_id),
  tps_id text,
  jenis_penugasan text not null check (jenis_penugasan in ('team_pemenangan', 'koordinator_team_pemenangan', 'saksi', 'pemantau_calon')),
  status text not null default 'Aktif' check (status in ('Aktif', 'Nonaktif')),
  constraint pilkades_penugasan_scope_check check (
    (jenis_penugasan = 'koordinator_team_pemenangan' and tps_id is null)
    or (jenis_penugasan in ('team_pemenangan', 'saksi') and tps_id is not null)
    or (jenis_penugasan = 'pemantau_calon' and tps_id is null)
  ),
  dibuat_oleh text not null,
  dibuat_pada timestamptz not null default now(),
  berakhir_pada timestamptz,
  catatan text
);

create unique index if not exists pilkades_petugas_penugasan_calon_aktif_uq
  on public.pilkades_petugas_penugasan_calon (petugas_id)
  where status = 'Aktif';

create index if not exists pilkades_petugas_penugasan_calon_scope_idx
  on public.pilkades_petugas_penugasan_calon (calon_id, tps_id, status);

create table if not exists public.pilkades_team_pemenangan_records (
  id uuid primary key default gen_random_uuid(),
  calon_id uuid not null references public.pilkades_team_candidate_counters(calon_id),
  tps_id text not null,
  voter_record_key text not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  dibuat_oleh text not null,
  diperbarui_oleh text not null,
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now(),
  versi bigint not null default 1 check (versi >= 1),
  is_deleted boolean not null default false,
  unique (calon_id, voter_record_key)
);

create index if not exists pilkades_team_pemenangan_records_scope_idx
  on public.pilkades_team_pemenangan_records (calon_id, tps_id, is_deleted);

create table if not exists public.pilkades_team_pemenangan_audit (
  id bigint generated always as identity primary key,
  record_id uuid not null,
  calon_id uuid not null references public.pilkades_team_candidate_counters(calon_id),
  tps_id text not null,
  voter_record_key text not null,
  aksi text not null check (aksi in ('insert', 'update', 'soft_delete')),
  data_lama jsonb,
  data_baru jsonb,
  diubah_oleh text not null,
  diubah_pada timestamptz not null default now()
);

create index if not exists pilkades_team_pemenangan_audit_scope_idx
  on public.pilkades_team_pemenangan_audit (calon_id, diubah_pada desc);

create or replace function public.pilkades_allocate_team_username(p_calon_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_nomor smallint;
  v_urutan bigint;
begin
  update public.pilkades_team_candidate_counters
     set nomor_berikutnya = nomor_berikutnya + 1,
         diperbarui_pada = now()
   where calon_id = p_calon_id
   returning nomor_urut_calon, nomor_berikutnya - 1
        into v_nomor, v_urutan;

  if not found then
    raise exception 'candidate_not_registered_for_team_username';
  end if;

  return 'team' || lpad(v_nomor::text, 2, '0') || '-' || v_urutan::text;
end;
$$;

revoke all on public.pilkades_team_candidate_counters from public, anon, authenticated;
revoke all on public.pilkades_petugas_penugasan_calon from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_records from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_audit from public, anon, authenticated;
revoke all on function public.pilkades_allocate_team_username(uuid) from public, anon, authenticated;

grant select, update on public.pilkades_team_candidate_counters to service_role;
grant select, insert, update on public.pilkades_petugas_penugasan_calon to service_role;
grant select, insert, update on public.pilkades_team_pemenangan_records to service_role;
grant select, insert on public.pilkades_team_pemenangan_audit to service_role;
grant execute on function public.pilkades_allocate_team_username(uuid) to service_role;

alter table public.pilkades_team_candidate_counters enable row level security;
alter table public.pilkades_team_candidate_counters force row level security;
alter table public.pilkades_petugas_penugasan_calon enable row level security;
alter table public.pilkades_petugas_penugasan_calon force row level security;
alter table public.pilkades_team_pemenangan_records enable row level security;
alter table public.pilkades_team_pemenangan_records force row level security;
alter table public.pilkades_team_pemenangan_audit enable row level security;
alter table public.pilkades_team_pemenangan_audit force row level security;
