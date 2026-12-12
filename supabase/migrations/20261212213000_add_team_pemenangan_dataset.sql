-- Dataset khusus aplikasi Team Pemenangan. Isi record hanya untuk data simulasi.
alter table public.pilkades_operational_data
  drop constraint if exists pilkades_operational_data_dataset_check;
alter table public.pilkades_operational_data
  add constraint pilkades_operational_data_dataset_check check (
    dataset_key = any (array[
      'dps','hasil_pendataan','dpt_aktif','dptb','dpt_arsip','dpt_riwayat',
      'dpt_jurnal','daftar_tps','penugasan_petugas','data_calon','quick_count',
      'app_config','dpt_koreksi','dptb_pengajuan','team_pemenangan_data'
    ]::text[])
  );

create or replace function public.pilkades_sync_write(
  p_dataset text, p_actor text, p_records jsonb, p_action text default 'upsert'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item jsonb; v_key text; v_expected bigint; v_data jsonb;
  v_existing public.pilkades_operational_data%rowtype;
  v_new_version bigint; v_saved jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb; v_count integer := 0;
begin
  if p_dataset not in (
    'dps','hasil_pendataan','dpt_aktif','dpt_arsip','dpt_riwayat','dpt_jurnal',
    'daftar_tps','penugasan_petugas','data_calon','quick_count','dptb',
    'app_config','dpt_koreksi','dptb_pengajuan','team_pemenangan_data'
  ) then raise exception 'Dataset tidak diizinkan'; end if;
  if p_actor is null or btrim(p_actor) = '' then raise exception 'Aktor wajib diisi'; end if;
  if p_action not in ('upsert','delete') then raise exception 'Aksi tidak diizinkan'; end if;
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records)<1 or jsonb_array_length(p_records)>200 then
    raise exception 'Batch harus berisi 1 sampai 200 record';
  end if;
  for v_item in select value from jsonb_array_elements(p_records) loop
    v_count:=v_count+1; v_key:=v_item->>'record_key';
    if v_key is null or btrim(v_key)='' or length(v_key)>300 then raise exception 'record_key tidak valid'; end if;
    if coalesce(v_item->>'expected_version','') !~ '^[0-9]+$' then raise exception 'expected_version tidak valid'; end if;
    v_expected:=(v_item->>'expected_version')::bigint; v_data:=v_item->'data';
    if p_dataset='team_pemenangan_data' then
      if p_action<>'upsert' or v_key !~ '^[A-Za-z0-9_-]{1,200}$'
        or jsonb_typeof(v_data)<>'object'
        or (select count(*) from jsonb_object_keys(v_data))<>3
        or not (v_data ? 'calon') or not (v_data ? 'simulasi') or not (v_data ? 'tpsId')
        or v_data->>'calon' not in ('01','02','03','04','05')
        or v_data->>'simulasi'<>'true'
        or coalesce(btrim(v_data->>'tpsId'),'')='' then
        raise exception 'Record Team Pemenangan harus berupa pilihan simulasi Calon 01-05';
      end if;
    end if;
    select * into v_existing from public.pilkades_operational_data
      where dataset_key=p_dataset and record_key=v_key for update;
    if not found then
      if p_action='delete' or v_expected<>0 then
        v_conflicts:=v_conflicts||jsonb_build_array(jsonb_build_object('record_key',v_key,'expected_version',v_expected,'current_version',null,'reason','record_missing')); continue;
      end if;
      if jsonb_typeof(v_data)<>'object' then raise exception 'data harus berupa object'; end if;
      insert into public.pilkades_operational_data(dataset_key,record_key,data,updated_by,version,is_deleted)
        values(p_dataset,v_key,v_data,p_actor,1,false) on conflict(dataset_key,record_key) do nothing returning version into v_new_version;
      if v_new_version is null then
        select * into v_existing from public.pilkades_operational_data where dataset_key=p_dataset and record_key=v_key for update;
        v_conflicts:=v_conflicts||jsonb_build_array(jsonb_build_object('record_key',v_key,'expected_version',v_expected,'current_version',v_existing.version,'reason','concurrent_insert')); continue;
      end if;
      insert into public.pilkades_operational_data_audit(dataset_key,record_key,action,new_data,new_version,changed_by)
        values(p_dataset,v_key,'insert',v_data,1,p_actor);
      v_saved:=v_saved||jsonb_build_array(jsonb_build_object('record_key',v_key,'version',1,'is_deleted',false)); continue;
    end if;
    if v_existing.version<>v_expected then
      v_conflicts:=v_conflicts||jsonb_build_array(jsonb_build_object('record_key',v_key,'expected_version',v_expected,'current_version',v_existing.version,'reason','version_conflict')); continue;
    end if;
    if p_action='delete' then
      if v_existing.is_deleted then
        v_conflicts:=v_conflicts||jsonb_build_array(jsonb_build_object('record_key',v_key,'expected_version',v_expected,'current_version',v_existing.version,'reason','already_deleted')); continue;
      end if;
      update public.pilkades_operational_data set is_deleted=true,version=version+1,updated_by=p_actor,updated_at=now()
        where dataset_key=p_dataset and record_key=v_key returning version into v_new_version;
      insert into public.pilkades_operational_data_audit(dataset_key,record_key,action,old_data,new_data,old_version,new_version,changed_by)
        values(p_dataset,v_key,'delete',v_existing.data,v_existing.data,v_existing.version,v_new_version,p_actor);
      v_saved:=v_saved||jsonb_build_array(jsonb_build_object('record_key',v_key,'version',v_new_version,'is_deleted',true));
    else
      if jsonb_typeof(v_data)<>'object' then raise exception 'data harus berupa object'; end if;
      update public.pilkades_operational_data set data=v_data,is_deleted=false,version=version+1,updated_by=p_actor,updated_at=now()
        where dataset_key=p_dataset and record_key=v_key returning version into v_new_version;
      insert into public.pilkades_operational_data_audit(dataset_key,record_key,action,old_data,new_data,old_version,new_version,changed_by)
        values(p_dataset,v_key,'update',v_existing.data,v_data,v_existing.version,v_new_version,p_actor);
      v_saved:=v_saved||jsonb_build_array(jsonb_build_object('record_key',v_key,'version',v_new_version,'is_deleted',false));
    end if;
  end loop;
  return jsonb_build_object('saved',v_saved,'conflicts',v_conflicts,'saved_count',jsonb_array_length(v_saved),'conflict_count',jsonb_array_length(v_conflicts));
end; $$;
revoke all on function public.pilkades_sync_write(text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.pilkades_sync_write(text,text,jsonb,text) to service_role;
