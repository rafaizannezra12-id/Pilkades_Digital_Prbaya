-- Dataset terpisah untuk pilihan dukungan internal Team Pemenangan.
-- Data DPT asli tidak diubah; satu record disimpan per record_key pemilih.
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
