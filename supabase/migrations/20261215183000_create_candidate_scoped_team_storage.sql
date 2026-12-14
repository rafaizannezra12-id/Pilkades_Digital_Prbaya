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


-- Admin-only account creation. The username counter and password credential
-- are updated in the same database transaction as the account and assignment.
create or replace function public.pilkades_admin_create_team_account(
  p_actor_id text,
  p_nama text,
  p_calon_id uuid,
  p_tps_id text,
  p_kontak text,
  p_password text,
  p_status text default 'Aktif'
)
returns jsonb
language plpgsql
security invoker
set search_path = public, extensions, pg_temp
as $function$
declare
  v_id text;
  v_username text;
  v_wilayah text;
  v_status text := case when p_status = 'Nonaktif' then 'Nonaktif' else 'Aktif' end;
  v_result jsonb;
begin
  if not exists (select 1 from public.petugas where id=p_actor_id and lower(peran)='admin pusat' and lower(status)='aktif') then
    raise exception 'admin_pusat_required';
  end if;
  if coalesce(btrim(p_nama),'')='' or p_password is null or char_length(p_password)<6 then
    raise exception 'invalid_team_account_fields';
  end if;
  if not exists (select 1 from public.pilkades_team_candidate_counters where calon_id=p_calon_id) then
    raise exception 'candidate_not_allowed';
  end if;
  select coalesce(data->>'nomor',data->>'label',data->>'nama')
    into v_wilayah
  from public.pilkades_operational_data
  where dataset_key='daftar_tps' and record_key=p_tps_id and is_deleted=false;
  if v_wilayah is null or v_wilayah !~* '^TPS\s*0*[0-9]+$' then
    raise exception 'tps_not_found';
  end if;

  v_username := public.pilkades_allocate_team_username(p_calon_id);
  v_id := 'PTG-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.petugas
    (id,nama,username,peran,mode,wilayah,kontak,status,dibuat_pada,diperbarui_pada)
  values
    (v_id,btrim(p_nama),v_username,'Tim Pemenangan','team-pemenangan',v_wilayah,
     nullif(btrim(coalesce(p_kontak,'')),''),v_status,now(),now());

  if public.atur_password_petugas(v_id,p_password) is distinct from true then
    raise exception 'team_password_setup_failed';
  end if;

  insert into public.pilkades_petugas_penugasan_calon
    (petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh,berakhir_pada)
  values
    (v_id,p_calon_id,p_tps_id,'team_pemenangan',v_status,p_actor_id,
     case when v_status='Nonaktif' then now() else null end);

  v_result := jsonb_build_object(
    'id',v_id,'nama',btrim(p_nama),'username',v_username,'peran','Tim Pemenangan',
    'mode','team-pemenangan','wilayah',v_wilayah,'kontak',nullif(btrim(coalesce(p_kontak,'')),''),
    'status',v_status,'calon_id',p_calon_id,'tps_id',p_tps_id,'jenis_penugasan','team_pemenangan'
  );
  return v_result;
end;
$function$;

create or replace function public.pilkades_admin_update_team_assignment(
  p_actor_id text,
  p_petugas_id text,
  p_nama text,
  p_calon_id uuid,
  p_tps_id text,
  p_kontak text,
  p_password text default null,
  p_status text default 'Aktif'
)
returns jsonb
language plpgsql
security invoker
set search_path = public, extensions, pg_temp
as $function$
declare
  v_existing public.petugas%rowtype;
  v_assignment public.pilkades_petugas_penugasan_calon%rowtype;
  v_wilayah text;
  v_status text := case when p_status = 'Nonaktif' then 'Nonaktif' else 'Aktif' end;
begin
  if not exists (select 1 from public.petugas where id=p_actor_id and lower(peran)='admin pusat' and lower(status)='aktif') then
    raise exception 'admin_pusat_required';
  end if;
  select * into v_existing from public.petugas where id=p_petugas_id for update;
  if not found or lower(v_existing.peran)<>'tim pemenangan' then
    raise exception 'team_account_not_found';
  end if;
  if lower(v_existing.username) in ('team01','team02') then
    raise exception 'legacy_team_account_is_read_only';
  end if;
  if coalesce(btrim(p_nama),'')='' then raise exception 'team_name_required'; end if;
  if p_password is not null and char_length(p_password)<6 then raise exception 'invalid_team_password'; end if;
  if not exists (select 1 from public.pilkades_team_candidate_counters where calon_id=p_calon_id) then
    raise exception 'candidate_not_allowed';
  end if;
  select coalesce(data->>'nomor',data->>'label',data->>'nama')
    into v_wilayah
  from public.pilkades_operational_data
  where dataset_key='daftar_tps' and record_key=p_tps_id and is_deleted=false;
  if v_wilayah is null or v_wilayah !~* '^TPS\s*0*[0-9]+$' then
    raise exception 'tps_not_found';
  end if;

  select * into v_assignment
  from public.pilkades_petugas_penugasan_calon
  where petugas_id=p_petugas_id and status='Aktif'
  for update;

  if found and v_assignment.calon_id=p_calon_id and v_assignment.tps_id=p_tps_id then
    update public.pilkades_petugas_penugasan_calon
      set status=v_status,berakhir_pada=case when v_status='Nonaktif' then now() else null end
      where id=v_assignment.id;
  else
    update public.pilkades_petugas_penugasan_calon
      set status='Nonaktif',berakhir_pada=now()
      where petugas_id=p_petugas_id and status='Aktif';
    insert into public.pilkades_petugas_penugasan_calon
      (petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh,berakhir_pada)
    values
      (p_petugas_id,p_calon_id,p_tps_id,'team_pemenangan',v_status,p_actor_id,
       case when v_status='Nonaktif' then now() else null end);
  end if;

  update public.petugas
    set nama=btrim(p_nama),peran='Tim Pemenangan',mode='team-pemenangan',
        wilayah=v_wilayah,kontak=nullif(btrim(coalesce(p_kontak,'')),''),
        status=v_status,diperbarui_pada=now()
  where id=p_petugas_id;

  if p_password is not null and public.atur_password_petugas(p_petugas_id,p_password) is distinct from true then
    raise exception 'team_password_setup_failed';
  end if;

  return jsonb_build_object(
    'id',p_petugas_id,'nama',btrim(p_nama),'username',v_existing.username,
    'peran','Tim Pemenangan','mode','team-pemenangan','wilayah',v_wilayah,
    'kontak',nullif(btrim(coalesce(p_kontak,'')),''),'status',v_status,
    'calon_id',p_calon_id,'tps_id',p_tps_id,'jenis_penugasan','team_pemenangan'
  );
end;
$function$;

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
