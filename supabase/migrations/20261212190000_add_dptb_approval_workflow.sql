-- Alur pengajuan DPTb KPPS dan persetujuan Admin dalam satu transaksi.
alter table public.pilkades_operational_data drop constraint if exists pilkades_operational_data_dataset_check;
alter table public.pilkades_operational_data add constraint pilkades_operational_data_dataset_check check (dataset_key in ('dps','hasil_pendataan','dpt_aktif','dptb','dpt_arsip','dpt_riwayat','dpt_jurnal','daftar_tps','penugasan_petugas','data_calon','quick_count','app_config','dpt_koreksi','dptb_pengajuan'));
do $$ declare v_definition text; v_updated text; begin
 v_definition := pg_get_functiondef('public.pilkades_sync_write(text,text,jsonb,text)'::regprocedure);
 if position('''dptb_pengajuan''' in v_definition) = 0 then
  v_updated := replace(v_definition, '''app_config'',''dpt_koreksi''', '''app_config'',''dpt_koreksi'',''dptb_pengajuan''');
  if v_updated = v_definition then raise exception 'Allowlist RPC pilkades_sync_write tidak cocok; migrasi dihentikan.'; end if;
  execute v_updated;
 end if;
end $$;
create unique index if not exists pilkades_dptb_pending_nik_unique_idx on public.pilkades_operational_data ((data->>'nik')) where dataset_key='dptb_pengajuan' and is_deleted=false and data->>'statusPersetujuan'='Menunggu Persetujuan';

create or replace function public.pilkades_dptb_review(p_request_key text, p_actor text, p_approved boolean, p_note text default '') returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_request public.pilkades_operational_data%rowtype; v_official_data jsonb; v_next_status text; v_decided jsonb;
begin
 if coalesce(btrim(p_request_key),'') = '' or coalesce(btrim(p_actor),'') = '' then raise exception 'ID pengajuan dan Admin wajib tersedia'; end if;
 select * into v_request from public.pilkades_operational_data where dataset_key='dptb_pengajuan' and record_key=p_request_key for update;
 if not found or v_request.is_deleted then raise exception 'Pengajuan DPTb tidak ditemukan'; end if;
 if coalesce(v_request.data->>'statusPersetujuan','') <> 'Menunggu Persetujuan' then raise exception 'Pengajuan DPTb sudah diproses'; end if;
 v_next_status := case when p_approved then 'Disetujui' else 'Ditolak' end;
 perform pg_advisory_xact_lock(hashtext(v_request.data->>'nik'));
 if p_approved then
  if exists(select 1 from public.pilkades_operational_data where dataset_key in ('dpt_aktif','dptb') and is_deleted=false and data->>'nik'=v_request.data->>'nik') then raise exception 'NIK sudah tercatat pada DPT atau DPTb resmi'; end if;
  v_official_data := v_request.data || jsonb_build_object('statusPersetujuan','Disetujui','waktuDisetujui',now(),'disetujuiOleh',p_actor);
  insert into public.pilkades_operational_data(dataset_key,record_key,data,updated_by,version,is_deleted) values('dptb',p_request_key,v_official_data,p_actor,1,false);
  insert into public.pilkades_operational_data_audit(dataset_key,record_key,action,new_data,new_version,changed_by) values('dptb',p_request_key,'insert',v_official_data,1,p_actor);
 end if;
 v_decided := v_request.data || jsonb_build_object('statusPersetujuan',v_next_status,'waktuDiproses',now(),'diprosesOleh',p_actor,'catatanAdmin',coalesce(p_note,''));
 update public.pilkades_operational_data set data=v_decided,version=version+1,updated_by=p_actor,updated_at=now() where dataset_key='dptb_pengajuan' and record_key=p_request_key;
 insert into public.pilkades_operational_data_audit(dataset_key,record_key,action,old_data,new_data,old_version,new_version,changed_by) values('dptb_pengajuan',p_request_key,'update',v_request.data,v_decided,v_request.version,v_request.version+1,p_actor);
 return jsonb_build_object('processed',true,'approved',p_approved,'status',v_next_status,'record_key',p_request_key);
end $$;
revoke all on function public.pilkades_dptb_review(text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.pilkades_dptb_review(text,text,boolean,text) to service_role;