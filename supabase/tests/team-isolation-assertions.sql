-- Integration assertions for the candidate-scoped Team migrations.
do $test$
declare
  v_calon_1 constant uuid := '53c65692-4b7c-41f0-b1c9-9610110adf73';
  v_calon_2 constant uuid := '665ba219-39ae-4f97-b5b7-88f0ca2aa2d4';
  v_created jsonb;
  v_updated jsonb;
  v_saved jsonb;
  v_conflict jsonb;
  v_id text;
  v_second_id text;
  v_count integer;
  v_next_username text;
begin
  insert into public.petugas(id,nama,username,peran,status)
  values('ADMIN-TEST','Admin Uji','admin-test','Admin Pusat','Aktif')
on conflict (id) do nothing;

  if not exists (
    select 1 from public.pilkades_petugas_penugasan_calon
    where petugas_id='CALON-01' and calon_id=v_calon_1
      and jenis_penugasan='pemantau_calon' and tps_id is null and status='Aktif'
  ) then raise exception 'calon01 harus terpetakan ke Calon 01 secara read-only seluruh TPS'; end if;
  if not exists (
    select 1 from public.pilkades_petugas_penugasan_calon
    where petugas_id='COORD-01' and calon_id=v_calon_1
      and jenis_penugasan='koordinator_team_pemenangan' and tps_id is null and status='Aktif'
  ) then raise exception 'koord01 harus terpetakan ke Calon 01 secara read-only seluruh TPS'; end if;
  if not exists (
    select 1 from public.pilkades_petugas_penugasan_calon
    where petugas_id='COORD-02' and calon_id=v_calon_2
      and jenis_penugasan='koordinator_team_pemenangan' and tps_id is null and status='Aktif'
  ) then raise exception 'koord02 harus terpetakan ke Calon 02 secara read-only seluruh TPS'; end if;

  insert into public.pilkades_operational_data(dataset_key,record_key,data)
  values
    ('data_calon',v_calon_1::text,'{"nama":"Calon 01"}'::jsonb),
    ('data_calon',v_calon_2::text,'{"nama":"Calon 02"}'::jsonb),
    ('daftar_tps','TPS-001','{"nomor":"TPS 001"}'::jsonb),
    ('daftar_tps','TPS-002','{"nomor":"TPS 002"}'::jsonb),
    ('dpt_aktif','VOTER-001','{"tpsId":"TPS-001"}'::jsonb),
    ('dpt_aktif','VOTER-002','{"tpsId":"TPS-002"}'::jsonb);

  v_created := public.pilkades_admin_create_team_account(
    'ADMIN-PANITIA-TEST','Team Uji 01',v_calon_1,'TPS-001',null,'password-uji','Aktif'
  );
  v_id := v_created->>'id';
  if v_created->>'username' <> 'team01-1' then
    raise exception 'username awal tidak sesuai: %', v_created->>'username';
  end if;
  if v_created->>'calon_id' <> v_calon_1::text or v_created->>'tps_id' <> 'TPS-001' then
    raise exception 'assignment awal tidak tersimpan';
  end if;

  v_saved := public.pilkades_team_pemenangan_save_record(
    v_id,v_calon_1,'TPS-001','VOTER-001',
    jsonb_build_object('calon','02','simulasi',true),0
  );
  if v_saved->>'saved' <> 'true' or (v_saved->>'version')::integer <> 1 then
    raise exception 'insert record pertama gagal: %',v_saved;
  end if;

  v_conflict := public.pilkades_team_pemenangan_save_record(
    v_id,v_calon_1,'TPS-001','VOTER-001',
    jsonb_build_object('calon','03','simulasi',true),0
  );
  if v_conflict->>'conflict' <> 'true' or (v_conflict->>'current_version')::integer <> 1 then
    raise exception 'optimistic version conflict tidak terdeteksi: %',v_conflict;
  end if;

  v_saved := public.pilkades_team_pemenangan_save_record(
    v_id,v_calon_1,'TPS-001','VOTER-001',
    jsonb_build_object('calon','03','simulasi',true),1
  );
  if (v_saved->>'version')::integer <> 2 then raise exception 'versi update tidak naik'; end if;

  select count(*) into v_count from public.pilkades_team_pemenangan_audit
   where calon_id=v_calon_1 and voter_record_key='VOTER-001';
  if v_count <> 2 then raise exception 'audit harus berisi 2 perubahan, ditemukan %',v_count; end if;

  v_updated := public.pilkades_admin_update_team_assignment(
    'ADMIN-PANITIA-TEST',v_id,'Team Uji 01',v_calon_2,'TPS-002',null,null,'Aktif'
  );
  if v_updated->>'username' <> 'team02-1' then
    raise exception 'pergantian calon tidak menghasilkan username baru: %',v_updated->>'username';
  end if;

  select count(*) into v_count from public.pilkades_team_pemenangan_records
   where calon_id=v_calon_1 and voter_record_key='VOTER-001' and tps_id='TPS-001';
  if v_count <> 1 then raise exception 'histori calon/TPS lama berubah atau hilang'; end if;

  begin
    perform public.pilkades_team_pemenangan_save_record(
      v_id,v_calon_1,'TPS-001','VOTER-001',
      jsonb_build_object('calon','04','simulasi',true),2
    );
    raise exception 'expected assignment scope rejection';
  exception when others then
    if sqlerrm not like '%active_candidate_tps_assignment_required%' then raise; end if;
  end;

  v_updated := public.pilkades_admin_update_team_assignment(
    'ADMIN-PANITIA-TEST',v_id,'Team Uji 01',v_calon_1,'TPS-001',null,null,'Aktif'
  );
  if v_updated->>'username' <> 'team01-2' then
    raise exception 'nomor username lama digunakan ulang: %',v_updated->>'username';
  end if;

  v_updated := public.pilkades_admin_update_team_assignment(
    'ADMIN-PANITIA-TEST',v_id,'Team Uji 01',v_calon_1,'TPS-001',null,null,'Nonaktif'
  );
  if v_updated->>'status' <> 'Nonaktif' then raise exception 'status nonaktif gagal'; end if;

  v_updated := public.pilkades_admin_update_team_assignment(
    'ADMIN-PANITIA-TEST',v_id,'Team Uji 01',v_calon_1,'TPS-001',null,null,'Aktif'
  );
  if v_updated->>'status' <> 'Aktif' then raise exception 'reaktivasi assignment gagal'; end if;

  begin
    perform public.pilkades_team_pemenangan_save_record(
      v_id,v_calon_1,'TPS-001','VOTER-002',
      jsonb_build_object('calon','01','simulasi',true),0
    );
    raise exception 'expected voter TPS rejection';
  exception when others then
    if sqlerrm not like '%voter_outside_assigned_tps%' then raise; end if;
  end;

  v_created := public.pilkades_admin_create_team_account(
    'ADMIN-TEST','Team Uji 02',v_calon_1,'TPS-001',null,'password-uji','Aktif'
  );
  v_second_id := v_created->>'id';
  if v_created->>'username' <> 'team01-3' then
    raise exception 'counter calon tidak berurutan atau username dipakai ulang: %',v_created->>'username';
  end if;

  delete from public.petugas where id=v_id;
  v_next_username := public.pilkades_allocate_team_username(v_calon_1);
  if v_next_username <> 'team01-4' then
    raise exception 'username akun terhapus dipakai ulang: %',v_next_username;
  end if;

  if not exists (select 1 from public.pilkades_team_username_registry where username='team01-1') then
    raise exception 'username lama tidak dipertahankan di registry';
  end if;
  if has_table_privilege('anon','public.pilkades_team_pemenangan_records','SELECT') then
    raise exception 'anon tidak boleh membaca data Team';
  end if;
  if has_table_privilege('authenticated','public.pilkades_team_pemenangan_records','SELECT') then
    raise exception 'authenticated tidak boleh membaca data Team langsung';
  end if;
  if not has_table_privilege('service_role','public.pilkades_team_pemenangan_records','SELECT') then
    raise exception 'service_role harus dapat membaca data Team';
  end if;
  if has_function_privilege('authenticated','public.pilkades_team_pemenangan_save_record(text,uuid,text,text,jsonb,bigint)','EXECUTE') then
    raise exception 'authenticated tidak boleh memanggil RPC penulisan langsung';
  end if;
end;
$test$;
