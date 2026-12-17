-- Fix duplicate active assignment when editing/reusing scoped accounts.
CREATE OR REPLACE FUNCTION public.pilkades_admin_save_scoped_account(p_actor_id text, p_petugas_id text, p_nama text, p_role_key text, p_calon_id uuid, p_tps_id text, p_kontak text, p_password text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
 v_actor public.petugas%rowtype; v_account public.petugas%rowtype;
 v_username text; v_role text; v_mode text; v_wilayah text;
 v_tps_count integer; v_existing_count integer; v_candidate_name text; v_tps_label text;
begin
 select * into v_actor from public.petugas where id=p_actor_id and status='Aktif';
 if not found or lower(regexp_replace(btrim(v_actor.peran),'\s+',' ','g')) not in ('admin pusat','administrator panitia','admin panitia') then raise exception 'administrator_panitia_or_admin_pusat_required'; end if;
 if p_role_key not in ('saksi','pemantau_calon','koordinator_team_pemenangan') then raise exception 'invalid_account_role'; end if;
 if coalesce(length(btrim(p_nama)),0)<2 then raise exception 'name_required'; end if;
 if p_petugas_id is null and (p_password is null or length(p_password)<6) then raise exception 'password_minimum_6'; end if;
 if p_password is not null and length(p_password)<6 then raise exception 'password_minimum_6'; end if;
 select coalesce(data->>'nama','') into v_candidate_name from public.pilkades_operational_data where dataset_key='data_calon' and record_key=p_calon_id::text and is_deleted=false;
 if not found then raise exception 'candidate_not_found'; end if;
 select count(*) into v_tps_count from public.pilkades_operational_data where dataset_key='daftar_tps' and is_deleted=false and coalesce(data->>'nomor',data->>'label',data->>'nama','') ~* '^TPS\s*0*\d+$';
 if v_tps_count=0 then raise exception 'tps_master_not_imported'; end if;
 -- Serialize account creation per candidate so concurrent requests cannot exceed the limit.
 perform pg_advisory_xact_lock(hashtextextended(p_role_key || ':' || p_calon_id::text, 0));
 if p_role_key='saksi' then
  if p_tps_id is null then raise exception 'tps_required'; end if;
  select coalesce(data->>'nomor',data->>'label',data->>'nama','') into v_tps_label from public.pilkades_operational_data where dataset_key='daftar_tps' and record_key=p_tps_id and is_deleted=false;
  if v_tps_label is null then raise exception 'tps_not_found'; end if;
  select count(*) into v_existing_count from public.pilkades_petugas_penugasan_calon where calon_id=p_calon_id and tps_id=p_tps_id and jenis_penugasan='saksi' and status='Aktif' and (p_petugas_id is null or petugas_id<>p_petugas_id);
  if v_existing_count>0 then raise exception 'saksi_assignment_already_exists'; end if;
 else
  if p_tps_id is not null then raise exception 'monitor_accounts_are_all_tps_read_only'; end if;
  select count(distinct a.petugas_id) into v_existing_count
  from public.pilkades_petugas_penugasan_calon a
  join public.petugas p on p.id=a.petugas_id
  where a.calon_id=p_calon_id and a.jenis_penugasan=p_role_key
    and (p_role_key='koordinator_team_pemenangan' or a.status='Aktif')
    and (p_petugas_id is null or a.petugas_id<>p_petugas_id)
    and (p_role_key<>'pemantau_calon' or lower(p.peran)='pemantau calon');
  if v_existing_count>=5 then raise exception 'candidate_monitor_limit_reached'; end if;
 end if;
 v_role:=case p_role_key when 'saksi' then 'Saksi' when 'pemantau_calon' then 'Pemantau Calon' else 'Koordinator Team Pemenangan' end;
 v_mode:=case when p_role_key='saksi' then 'saksi' else 'pemantau-pemenangan' end;
 v_wilayah:=case when p_role_key='saksi' then v_tps_label else 'Seluruh TPS — Calon '||coalesce(v_candidate_name,'') end;
 if p_petugas_id is null then
  v_username:=public.pilkades_allocate_role_username(p_role_key,p_calon_id);
  v_account.id:='PTG-'||upper(substr(gen_random_uuid()::text,1,8));
  insert into public.petugas(id,nama,username,peran,mode,wilayah,kontak,status) values(v_account.id,btrim(p_nama),v_username,v_role,v_mode,v_wilayah,nullif(btrim(p_kontak),''),coalesce(p_status,'Aktif')) returning * into v_account;
  update public.pilkades_role_username_registry set petugas_id=v_account.id where username=v_username;
 else
  select * into v_account from public.petugas where id=p_petugas_id;
  if not found then raise exception 'account_not_found'; end if;
  if exists(select 1 from public.pilkades_petugas_penugasan_calon where petugas_id=p_petugas_id and jenis_penugasan=p_role_key and status='Aktif' and calon_id<>p_calon_id) then raise exception 'candidate_reassignment_requires_new_account'; end if;
  if exists(select 1 from public.pilkades_role_username_registry where petugas_id=p_petugas_id and calon_id<>p_calon_id) then raise exception 'candidate_reassignment_requires_new_account'; end if;
  update public.petugas set nama=btrim(p_nama),peran=v_role,mode=v_mode,wilayah=v_wilayah,kontak=nullif(btrim(p_kontak),''),status=coalesce(p_status,'Aktif'),diperbarui_pada=now() where id=p_petugas_id returning * into v_account;
  -- An account may have only one active assignment row. Retire any previous active scope before assigning its current scope.
  update public.pilkades_petugas_penugasan_calon set status='Nonaktif',berakhir_pada=now() where petugas_id=p_petugas_id and status='Aktif' and not (calon_id=p_calon_id and tps_id is not distinct from p_tps_id and jenis_penugasan=p_role_key);
 end if;
 if p_password is not null then perform public.atur_password_petugas(v_account.id,p_password); end if;
 if coalesce(p_status,'Aktif')='Nonaktif' then
  update public.pilkades_petugas_penugasan_calon set status='Nonaktif',berakhir_pada=now() where petugas_id=v_account.id and status='Aktif' and jenis_penugasan=p_role_key;
  if not exists(select 1 from public.pilkades_petugas_penugasan_calon where petugas_id=v_account.id and calon_id=p_calon_id and tps_id is not distinct from p_tps_id and jenis_penugasan=p_role_key) then
   insert into public.pilkades_petugas_penugasan_calon(petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh) values(v_account.id,p_calon_id,p_tps_id,p_role_key,'Nonaktif',p_actor_id);
  end if;
 elsif not exists(select 1 from public.pilkades_petugas_penugasan_calon where petugas_id=v_account.id and calon_id=p_calon_id and tps_id is not distinct from p_tps_id and jenis_penugasan=p_role_key and status='Aktif') then
  insert into public.pilkades_petugas_penugasan_calon(petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh) values(v_account.id,p_calon_id,p_tps_id,p_role_key,'Aktif',p_actor_id);
 end if;
 return jsonb_build_object('id',v_account.id,'nama',v_account.nama,'username',v_account.username,'peran',v_account.peran,'mode',v_account.mode,'wilayah',v_account.wilayah,'kontak',v_account.kontak,'status',v_account.status,'calon_id',p_calon_id,'tps_id',p_tps_id,'jenis_penugasan',p_role_key);
end $function$
;
