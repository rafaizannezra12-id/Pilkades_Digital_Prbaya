-- Lengkapi dataset yang sudah dipakai adapter aplikasi.
-- Tidak menghapus atau memindahkan record; hanya memperluas allowlist.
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
  v_updated := replace(
    v_definition,
    '''quick_count'',''dptb''',
    '''quick_count'',''dptb'',''app_config'',''dpt_koreksi'''
  );
  if v_updated = v_definition then
    -- Izinkan deployment yang sebelumnya belum memasukkan dptb.
    v_updated := replace(
      v_definition,
      '''quick_count''',
      '''quick_count'',''dptb'',''app_config'',''dpt_koreksi'''
    );
  end if;
  if v_updated = v_definition then
    raise exception 'Allowlist dataset RPC tidak cocok; migrasi dihentikan agar fungsi tidak berubah secara tidak terduga.';
  end if;
  execute v_updated;
end;
$$;
