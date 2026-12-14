-- Candidate-scoped Team Pemenangan storage.
-- This migration is intentionally prepared on a feature branch only.
-- It does not copy, update, or delete any legacy team_pemenangan_data rows.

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
  calon_id uuid not null,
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
security invoker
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
    raise exception 'Calon tidak terdaftar untuk penomoran Team Pemenangan';
  end if;

  return 'team' || lpad(v_nomor::text, 2, '0') || '-' || v_urutan::text;
end;
$$;


-- Atomic write path. The caller identity and scope are revalidated against
-- the current Admin-managed assignment; the client cannot choose its scope.
create or replace function public.pilkades_team_pemenangan_save_record(
  p_petugas_id text,
  p_calon_id uuid,
  p_tps_id text,
  p_voter_record_key text,
  p_data jsonb,
  p_expected_version bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $
declare
  v_current public.pilkades_team_pemenangan_records%rowtype;
  v_saved public.pilkades_team_pemenangan_records%rowtype;
  v_data jsonb;
begin
  if p_petugas_id is null or p_calon_id is null or p_tps_id is null
     or p_voter_record_key is null or length(p_voter_record_key) > 300
     or p_expected_version is null or p_expected_version < 0
     or jsonb_typeof(p_data) <> 'object'
     or p_data->>'simulasi' <> 'true'
     or coalesce(p_data->>'calon','') !~ '^0[1-5] from public, anon, authenticated;
revoke all on public.pilkades_petugas_penugasan_calon from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_records from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_audit from public, anon, authenticated;
revoke all on function public.pilkades_allocate_team_username(uuid) from public, anon, authenticated;
revoke all on function public.pilkades_team_pemenangan_save_record(text, uuid, text, text, jsonb, bigint) from public, anon, authenticated;

grant select, insert, update on public.pilkades_petugas_penugasan_calon to service_role;
grant select, insert, update on public.pilkades_team_pemenangan_records to service_role;
grant select, insert on public.pilkades_team_pemenangan_audit to service_role;
grant select, update on public.pilkades_team_candidate_counters to service_role;
grant execute on function public.pilkades_allocate_team_username(uuid) to service_role;
grant execute on function public.pilkades_team_pemenangan_save_record(text, uuid, text, text, jsonb, bigint) to service_role;

alter table public.pilkades_team_candidate_counters enable row level security;
alter table public.pilkades_team_candidate_counters force row level security;
alter table public.pilkades_petugas_penugasan_calon enable row level security;
alter table public.pilkades_petugas_penugasan_calon force row level security;
alter table public.pilkades_team_pemenangan_records enable row level security;
alter table public.pilkades_team_pemenangan_records force row level security;
alter table public.pilkades_team_pemenangan_audit enable row level security;
alter table public.pilkades_team_pemenangan_audit force row level security;
 then
    raise exception 'invalid_team_record';
  end if;

  if not exists (
    select 1 from public.pilkades_petugas_penugasan_calon a
    where a.petugas_id = p_petugas_id
      and a.calon_id = p_calon_id
      and a.tps_id = p_tps_id
      and a.jenis_penugasan = 'team_pemenangan'
      and a.status = 'Aktif'
  ) then
    raise exception 'active_candidate_tps_assignment_required';
  end if;

  if not exists (
    select 1 from public.pilkades_operational_data d
    where d.dataset_key = 'dpt_aktif'
      and d.record_key = p_voter_record_key
      and d.is_deleted = false
      and d.data->>'tpsId' = p_tps_id
  ) then
    raise exception 'voter_outside_assigned_tps';
  end if;

  v_data := jsonb_build_object('calon', p_data->>'calon', 'simulasi', true);
  perform pg_advisory_xact_lock(hashtextextended(p_calon_id::text || ':' || p_voter_record_key, 0));

  select * into v_current
  from public.pilkades_team_pemenangan_records
  where calon_id = p_calon_id and voter_record_key = p_voter_record_key
  for update;

  if found then
    if v_current.versi <> p_expected_version or v_current.is_deleted then
      return jsonb_build_object('conflict', true, 'current_version', v_current.versi);
    end if;
    update public.pilkades_team_pemenangan_records
      set data = v_data, diperbarui_oleh = p_petugas_id,
          diperbarui_pada = now(), versi = versi + 1, is_deleted = false
      where id = v_current.id
      returning * into v_saved;
    insert into public.pilkades_team_pemenangan_audit
      (record_id, calon_id, tps_id, voter_record_key, aksi, data_lama, data_baru, diubah_oleh)
    values
      (v_saved.id, p_calon_id, p_tps_id, p_voter_record_key, 'update',
       v_current.data, v_data, p_petugas_id);
  else
    if p_expected_version <> 0 then
      return jsonb_build_object('conflict', true, 'current_version', 0);
    end if;
    insert into public.pilkades_team_pemenangan_records
      (calon_id, tps_id, voter_record_key, data, dibuat_oleh, diperbarui_oleh)
    values
      (p_calon_id, p_tps_id, p_voter_record_key, v_data, p_petugas_id, p_petugas_id)
    returning * into v_saved;
    insert into public.pilkades_team_pemenangan_audit
      (record_id, calon_id, tps_id, voter_record_key, aksi, data_baru, diubah_oleh)
    values
      (v_saved.id, p_calon_id, p_tps_id, p_voter_record_key, 'insert', v_data, p_petugas_id);
  end if;

  return jsonb_build_object('saved', true, 'version', v_saved.versi, 'record_id', v_saved.id);
end;
$;

revoke all on public.pilkades_team_candidate_counters from public, anon, authenticated;
revoke all on public.pilkades_petugas_penugasan_calon from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_records from public, anon, authenticated;
revoke all on public.pilkades_team_pemenangan_audit from public, anon, authenticated;
revoke all on function public.pilkades_allocate_team_username(uuid) from public, anon, authenticated;

grant select, insert, update on public.pilkades_petugas_penugasan_calon to service_role;
grant select, insert, update on public.pilkades_team_pemenangan_records to service_role;
grant select, insert on public.pilkades_team_pemenangan_audit to service_role;
grant select, update on public.pilkades_team_candidate_counters to service_role;
grant execute on function public.pilkades_allocate_team_username(uuid) to service_role;

alter table public.pilkades_team_candidate_counters enable row level security;
alter table public.pilkades_team_candidate_counters force row level security;
alter table public.pilkades_petugas_penugasan_calon enable row level security;
alter table public.pilkades_petugas_penugasan_calon force row level security;
alter table public.pilkades_team_pemenangan_records enable row level security;
alter table public.pilkades_team_pemenangan_records force row level security;
alter table public.pilkades_team_pemenangan_audit enable row level security;
alter table public.pilkades_team_pemenangan_audit force row level security;
