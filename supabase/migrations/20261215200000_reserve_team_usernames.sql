-- Keep every generated Team username permanently reserved, including after
-- account deactivation, deletion, or a later candidate reassignment.

create table if not exists public.pilkades_team_username_registry (
  username text primary key,
  calon_id uuid not null references public.pilkades_team_candidate_counters(calon_id),
  nomor_urut bigint not null check (nomor_urut >= 1),
  petugas_id text,
  dibuat_pada timestamptz not null default now(),
  unique (calon_id, nomor_urut)
);

alter table public.pilkades_team_username_registry enable row level security;
alter table public.pilkades_team_username_registry force row level security;
revoke all on public.pilkades_team_username_registry from public, anon, authenticated;
grant select, insert, update on public.pilkades_team_username_registry to service_role;

create or replace function public.pilkades_allocate_team_username(p_calon_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $function$
declare
  v_nomor smallint;
  v_urutan bigint;
  v_username text;
begin
  loop
    update public.pilkades_team_candidate_counters
       set nomor_berikutnya = nomor_berikutnya + 1,
           diperbarui_pada = now()
     where calon_id = p_calon_id
     returning nomor_urut_calon, nomor_berikutnya - 1 into v_nomor, v_urutan;

    if not found then
      raise exception 'Calon tidak terdaftar untuk penomoran Team Pemenangan';
    end if;

    v_username := 'team' || lpad(v_nomor::text, 2, '0') || '-' || v_urutan::text;
    if not exists (select 1 from public.petugas where lower(username) = lower(v_username))
       and not exists (select 1 from public.pilkades_team_username_registry where username = v_username) then
      insert into public.pilkades_team_username_registry(username,calon_id,nomor_urut)
      values(v_username,p_calon_id,v_urutan);
      return v_username;
    end if;
  end loop;
end;
$function$;

create or replace function public.pilkades_link_team_username()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
begin
  update public.pilkades_team_username_registry
     set petugas_id = new.id
   where username = new.username;
  return new;
end;
$$;

drop trigger if exists pilkades_link_team_username_after_write on public.petugas;
create trigger pilkades_link_team_username_after_write
after insert or update of username on public.petugas
for each row execute function public.pilkades_link_team_username();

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
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_actor public.petugas%rowtype;
  v_saved public.petugas%rowtype;
  v_current public.pilkades_petugas_penugasan_calon%rowtype;
  v_tps jsonb;
  v_new_username text;
  v_status text := case when p_status = 'Nonaktif' then 'Nonaktif' else 'Aktif' end;
begin
  select * into v_actor from public.petugas where id = p_actor_id and lower(status) = 'aktif';
  if not found or lower(regexp_replace(btrim(v_actor.peran), '\s+', ' ', 'g')) not in ('admin pusat', 'administrator panitia', 'admin panitia') then
    raise exception 'administrator_panitia_or_admin_pusat_required';
  end if;
  if nullif(btrim(p_nama), '') is null or nullif(btrim(p_petugas_id), '') is null then
    raise exception 'petugas_and_nama_required';
  end if;
  select * into v_saved from public.petugas
   where id=p_petugas_id and lower(regexp_replace(btrim(peran), '\s+', ' ', 'g'))='tim pemenangan';
  if not found or lower(v_saved.username) in ('team01','team02') then
    raise exception 'legacy_or_non_team_account';
  end if;
  select * into v_current from public.pilkades_petugas_penugasan_calon
   where petugas_id=p_petugas_id and jenis_penugasan='team_pemenangan'
   order by dibuat_pada desc, id desc limit 1 for update;
  if not found then raise exception 'team_assignment_history_required'; end if;
  if not exists (select 1 from public.pilkades_operational_data
    where dataset_key='data_calon' and record_key=p_calon_id::text and is_deleted=false) then
    raise exception 'candidate_not_found';
  end if;
  select data into v_tps from public.pilkades_operational_data
   where dataset_key='daftar_tps' and record_key=p_tps_id and is_deleted=false;
  if not found or coalesce(v_tps->>'nomor',v_tps->>'label','') !~* '^TPS\s*0*[0-9]+$' then
    raise exception 'tps_not_found';
  end if;

  if v_current.calon_id <> p_calon_id then
    v_new_username := public.pilkades_allocate_team_username(p_calon_id);
  end if;

  update public.petugas set nama=btrim(p_nama),mode='team-pemenangan',
    username=coalesce(v_new_username,username),
    wilayah=coalesce(v_tps->>'nomor',v_tps->>'label'),
    kontak=nullif(btrim(p_kontak),''),status=v_status,diperbarui_pada=now()
   where id=p_petugas_id returning * into v_saved;

  if v_current.calon_id <> p_calon_id or v_current.tps_id <> p_tps_id then
    update public.pilkades_petugas_penugasan_calon
       set status='Nonaktif',berakhir_pada=coalesce(berakhir_pada,now())
     where id=v_current.id and status='Aktif';
    insert into public.pilkades_petugas_penugasan_calon
      (petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh,dibuat_pada,berakhir_pada)
    values(p_petugas_id,p_calon_id,p_tps_id,'team_pemenangan',v_status,p_actor_id,clock_timestamp(),
      case when v_status='Nonaktif' then clock_timestamp() else null end);
  else
    update public.pilkades_petugas_penugasan_calon set status=v_status,
      berakhir_pada=case when v_status='Nonaktif' then now() else null end
     where id=v_current.id;
  end if;

  if p_password is not null and p_password <> '' then
    if public.atur_password_petugas(p_petugas_id,p_password) is distinct from true then
      raise exception 'team_account_password_update_failed';
    end if;
  end if;

  return jsonb_build_object(
    'id',v_saved.id,'nama',v_saved.nama,'username',v_saved.username,
    'peran',v_saved.peran,'mode',v_saved.mode,'wilayah',v_saved.wilayah,
    'kontak',v_saved.kontak,'status',v_saved.status,
    'calon_id',p_calon_id,'tps_id',p_tps_id,'jenis_penugasan','team_pemenangan'
  );
end;
$$;

revoke all on function public.pilkades_allocate_team_username(uuid) from public, anon, authenticated;
revoke all on function public.pilkades_link_team_username() from public, anon, authenticated;
revoke all on function public.pilkades_admin_update_team_assignment(text,text,text,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.pilkades_allocate_team_username(uuid) to service_role;
grant execute on function public.pilkades_admin_update_team_assignment(text,text,text,uuid,text,text,text,text) to service_role;
