-- Tambahkan dataset DPTb ke penyimpanan pusat tanpa mengubah akun atau sesi.
-- Migrasi ini tidak menghapus atau memindahkan data yang sudah ada.

alter table public.pilkades_operational_data
  drop constraint if exists pilkades_operational_data_dataset_check;

alter table public.pilkades_operational_data
  add constraint pilkades_operational_data_dataset_check check (
    dataset_key in (
      'dps','hasil_pendataan','dpt_aktif','dptb','dpt_arsip','dpt_riwayat',
      'dpt_jurnal','daftar_tps','penugasan_petugas','data_calon','quick_count'
    )
  );

-- Perluas allowlist RPC yang sudah terpasang tanpa mengganti logika transaksi,
-- pemeriksaan versi, atau audit trail yang telah berjalan.
do $$
declare
  v_definition text;
  v_updated text;
begin
  v_definition := pg_get_functiondef(
    'public.pilkades_sync_write(text,text,jsonb,text)'::regprocedure
  );
  if position('''dptb''' in v_definition) = 0 then
    v_updated := replace(
      v_definition,
      '''dpt_jurnal'',''daftar_tps'',''penugasan_petugas'',''data_calon'',''quick_count''',
      '''dpt_jurnal'',''daftar_tps'',''penugasan_petugas'',''data_calon'',''quick_count'',''dptb'''
    );
    if v_updated = v_definition then
      raise exception 'Allowlist dataset pada RPC tidak cocok dengan versi yang diharapkan; migrasi dihentikan.';
    end if;
    execute v_updated;
  end if;
end;
$$;
