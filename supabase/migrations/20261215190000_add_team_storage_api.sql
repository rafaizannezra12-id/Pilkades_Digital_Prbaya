-- Atomic, assignment-scoped write path for the new Supabase Team Pemenangan store.
-- This migration is branch-only until explicitly approved for production.

create or replace function public.pilkades_team_upsert_choice(
  p_petugas_id text,
  p_voter_record_key text,
  p_candidate_code text,
  p_expected_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assignment public.pilkades_petugas_penugasan_calon%rowtype;
  v_caller public.petugas%rowtype;
  v_voter jsonb;
  v_record public.pilkades_team_pemenangan_records%rowtype;
  v_new_version bigint;
  v_old_data jsonb;
  v_action text;
begin
  if p_petugas_id is null or btrim(p_petugas_id) = '' then
    raise exception 'unauthorized';
  end if;
  if p_voter_record_key is null or length(p_voter_record_key) > 300
     or p_candidate_code not in ('01','02','03','04','05')
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid_payload';
  end if;

  select * into v_caller from public.petugas
   where id = p_petugas_id and lower(status) = 'aktif';
  if not found or lower(regexp_replace(btrim(v_caller.peran), '\s+', ' ', 'g')) <> 'tim pemenangan' then
    raise exception 'team_account_required';
  end if;

  select * into v_assignment from public.pilkades_petugas_penugasan_calon
   where petugas_id = p_petugas_id
     and jenis_penugasan = 'team_pemenangan'
     and status = 'Aktif'
   order by dibuat_pada desc
   limit 1;
  if not found or v_assignment.tps_id is null then
    raise exception 'active_team_assignment_required';
  end if;

  select data into v_voter
    from public.pilkades_operational_data
   where dataset_key = 'dpt_aktif'
     and record_key = p_voter_record_key
     and is_deleted = false
     and data->>'tpsId' = v_assignment.tps_id;
  if not found then
    raise exception 'voter_outside_assigned_tps';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_assignment.calon_id::text || ':' || p_voter_record_key, 0));

  select * into v_record
    from public.pilkades_team_pemenangan_records
   where calon_id = v_assignment.calon_id
     and voter_record_key = p_voter_record_key
   for update;

  if not found then
    if p_expected_version <> 0 then
      raise exception 'version_conflict';
    end if;
    insert into public.pilkades_team_pemenangan_records
      (calon_id,tps_id,voter_record_key,data,dibuat_oleh,diperbarui_oleh,versi,is_deleted)
    values
      (v_assignment.calon_id,v_assignment.tps_id,p_voter_record_key,
       jsonb_build_object('calon',p_candidate_code,'simulasi',true),
       p_petugas_id,p_petugas_id,1,false)
    returning * into v_record;
    v_action := 'insert';
  else
    v_old_data := v_record.data;
    if v_record.tps_id <> v_assignment.tps_id or v_record.is_deleted then
      raise exception 'record_outside_active_assignment';
    end if;
    if v_record.versi <> p_expected_version then
      raise exception 'version_conflict';
    end if;
    update public.pilkades_team_pemenangan_records
       set data = jsonb_build_object('calon',p_candidate_code,'simulasi',true),
           diperbarui_oleh = p_petugas_id,
           diperbarui_pada = now(),
           versi = versi + 1
     where id = v_record.id
     returning * into v_record;
    v_action := 'update';
  end if;

  insert into public.pilkades_team_pemenangan_audit
    (record_id,calon_id,tps_id,voter_record_key,aksi,data_lama,data_baru,diubah_oleh)
  values
    (v_record.id,v_record.calon_id,v_record.tps_id,v_record.voter_record_key,
     v_action,v_old_data,
     v_record.data,p_petugas_id);

  return jsonb_build_object(
    'record_key',v_record.voter_record_key,
    'version',v_record.versi,
    'calon_id',v_record.calon_id,
    'tps_id',v_record.tps_id,
    'data',v_record.data
  );
end;
$$;

revoke all on function public.pilkades_team_upsert_choice(text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.pilkades_team_upsert_choice(text,text,text,bigint) to service_role;
