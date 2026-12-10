-- Dataset konfigurasi aplikasi untuk pengaturan publikasi.
-- Tidak mengubah akun, sesi, maupun data pemilih.
alter table public.pilkades_operational_data
  drop constraint if exists pilkades_operational_data_dataset_check;

alter table public.pilkades_operational_data
  add constraint pilkades_operational_data_dataset_check check (
    dataset_key in (
      'dps','hasil_pendataan','dpt_aktif','dptb','dpt_arsip','dpt_riwayat',
      'dpt_jurnal','daftar_tps','penugasan_petugas','data_calon','quick_count',
      'app_config'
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
  if position('''app_config''' in v_definition) = 0 then
    v_updated := replace(v_definition, '''quick_count''', '''quick_count'',''app_config''');
    if v_updated = v_definition then
      raise exception 'Allowlist app_config pada RPC tidak dapat diperbarui; migrasi dihentikan.';
    end if;
    execute v_updated;
  end if;
end;
$$;
