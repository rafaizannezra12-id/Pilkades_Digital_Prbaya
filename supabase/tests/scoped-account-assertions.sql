-- Runtime assertions for Saksi and candidate monitor account generation/limits.
do $test$
declare
 v_calon_1 constant uuid := '53c65692-4b7c-41f0-b1c9-9610110adf73';
 v_result jsonb; i integer; v_failed boolean; v_saksi_id text;
begin
 v_result:=public.pilkades_admin_save_scoped_account(
  'ADMIN-PANITIA-TEST',null,'Saksi Uji','saksi',v_calon_1,'TPS-001','', 'password-uji','Aktif'
 );
 v_saksi_id:=v_result->>'id';
 if v_result->>'username'<>'saksi01-1' then raise exception 'username Saksi tidak sesuai: %',v_result->>'username'; end if;
 if v_result->>'tps_id'<>'TPS-001' then raise exception 'Saksi tidak terikat ke satu TPS'; end if;
 v_failed:=false;
 begin
  perform public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST',null,'Saksi Duplikat','saksi',v_calon_1,'TPS-001','', 'password-uji','Aktif'
  );
 exception when others then
  if sqlerrm='saksi_assignment_already_exists' then v_failed:=true; else raise; end if;
 end;
 if not v_failed then raise exception 'duplikasi Saksi per calon/TPS tidak dicegah'; end if;

 for i in 1..5 loop
  v_result:=public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST',null,'Pemantau Calon '||i,'pemantau_calon',v_calon_1,null,'','password-uji','Aktif'
  );
  if v_result->>'username'<>'pcalon01-'||i::text then raise exception 'username pemantau tidak sesuai: %',v_result->>'username'; end if;
  if v_result->>'tps_id' is not null then raise exception 'Pemantau Calon harus read-only seluruh TPS'; end if;
 end loop;
 v_failed:=false;
 begin
  perform public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST',null,'Pemantau Calon 6','pemantau_calon',v_calon_1,null,'','password-uji','Aktif'
  );
 exception when others then
  if sqlerrm='candidate_monitor_limit_reached' then v_failed:=true; else raise; end if;
 end;
 if not v_failed then raise exception 'batas lima Pemantau Calon tidak ditegakkan'; end if;

 -- koord01 legacy account already occupies one of the five candidate slots.
 for i in 1..4 loop
  v_result:=public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST',null,'Koordinator Team '||i,'koordinator_team_pemenangan',v_calon_1,null,'','password-uji','Aktif'
  );
  if v_result->>'username'<>'koord01-'||i::text then raise exception 'username koordinator tidak sesuai: %',v_result->>'username'; end if;
  if v_result->>'tps_id' is not null then raise exception 'Koordinator harus read-only seluruh TPS'; end if;
 end loop;
 v_failed:=false;
 begin
  perform public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST',null,'Koordinator Team 6','koordinator_team_pemenangan',v_calon_1,null,'','password-uji','Aktif'
  );
 exception when others then
  if sqlerrm='candidate_monitor_limit_reached' then v_failed:=true; else raise; end if;
 end;
 if not v_failed then raise exception 'batas lima Koordinator Team tidak ditegakkan'; end if;

 v_result:=public.pilkades_admin_save_scoped_account(
  'ADMIN-PANITIA-TEST',v_saksi_id,'Saksi Uji Diperbarui','saksi',v_calon_1,'TPS-001','',null,'Aktif'
 );
 if v_result->>'username'<>'saksi01-1' then raise exception 'username Saksi berubah saat edit'; end if;
 v_failed:=false;
 begin
  perform public.pilkades_admin_save_scoped_account(
   'ADMIN-PANITIA-TEST','COORD-01','Koordinator Legacy','koordinator_team_pemenangan',
   '665ba219-39ae-4f97-b5b7-88f0ca2aa2d4',null,'',null,'Aktif'
  );
 exception when others then
  if sqlerrm='candidate_reassignment_requires_new_account' then v_failed:=true; else raise; end if;
 end;
 if not v_failed then raise exception 'legacy coordinator candidate mapping must remain fixed'; end if;
 v_result:=public.pilkades_admin_save_scoped_account(
  'ADMIN-PANITIA-TEST',null,'Saksi Nonaktif','saksi',v_calon_1,'TPS-002','', 'password-uji','Nonaktif'
 );
 if v_result->>'username'<>'saksi01-2' or v_result->>'status'<>'Nonaktif' then
  raise exception 'akun Saksi nonaktif tidak tersimpan dengan benar: %',v_result;
 end if;
 if not exists(select 1 from public.pilkades_petugas_penugasan_calon where petugas_id=v_result->>'id' and status='Nonaktif' and jenis_penugasan='saksi') then
  raise exception 'assignment akun Saksi nonaktif tidak tersimpan';
 end if;
 v_result:=public.pilkades_admin_save_scoped_account(
  'ADMIN-PANITIA-TEST',v_result->>'id','Saksi Nonaktif','saksi',v_calon_1,'TPS-002','',null,'Aktif'
 );
 if v_result->>'status'<>'Aktif' then raise exception 'reaktivasi akun Saksi gagal'; end if;
end;
$test$;
