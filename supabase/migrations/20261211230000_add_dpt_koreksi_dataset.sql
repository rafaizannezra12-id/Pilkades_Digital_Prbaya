-- Dataset khusus pengajuan koreksi DPT agar akses KPPS dapat dibatasi per TPS.
alter table public.pilkades_operational_data
  drop constraint if exists pilkades_operational_data_dataset_check;

alter table public.pilkades_operational_data
  add constraint pilkades_operational_data_dataset_check check (
    dataset_key in (
      'dps','hasil_pendataan','dpt_aktif','dptb','dpt_arsip','dpt_riwayat',
      'dpt_jurnal','daftar_tps','penugasan_petugas','data_calon','quick_count',
      'app_config','dpt_koreksi'
    )
  );

do $$
declare
  v_definition text;
  v_updated text;
begin
  v_definition := pg_get_functiondef(
    'public.pilkades_sync_write(text,text,jsonb,text)'::regprocedure
  );
  if position('''dpt_koreksi''' in v_definition) = 0 then
    v_updated := replace(v_definition, '''app_config''', '''app_config'',''dpt_koreksi''');
    if v_updated = v_definition then
      raise exception 'Allowlist dpt_koreksi pada RPC tidak dapat diperbarui; migrasi dihentikan.';
    end if;
    execute v_updated;
  end if;
end;
$$;
