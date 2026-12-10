-- Indeks GIN mempercepat filter JSONB per TPS pada dataset DPT/DPTb.
-- Indeks B-tree dataset/record dan audit sudah dibuat oleh migrasi fondasi.
-- Tidak mengubah atau menghapus data operasional maupun akun.
create index if not exists pilkades_operational_data_data_gin_idx
  on public.pilkades_operational_data using gin (data jsonb_path_ops)
  where is_deleted = false;
