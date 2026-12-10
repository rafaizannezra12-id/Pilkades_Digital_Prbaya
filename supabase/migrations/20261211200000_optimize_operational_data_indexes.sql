-- Indeks untuk mempercepat pembacaan dataset dan filter TPS pada JSONB.
-- Tidak mengubah atau menghapus data operasional maupun akun.
create index if not exists pilkades_operational_data_dataset_record_active_idx
  on public.pilkades_operational_data (dataset_key, record_key)
  where is_deleted = false;

create index if not exists pilkades_operational_data_dataset_updated_idx
  on public.pilkades_operational_data (dataset_key, updated_at desc);

create index if not exists pilkades_operational_data_data_gin_idx
  on public.pilkades_operational_data using gin (data jsonb_path_ops)
  where is_deleted = false;

create index if not exists pilkades_operational_data_audit_record_time_idx
  on public.pilkades_operational_data_audit (dataset_key, record_key, changed_at desc);
