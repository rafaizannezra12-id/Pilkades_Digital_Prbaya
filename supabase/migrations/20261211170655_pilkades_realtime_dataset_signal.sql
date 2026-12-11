create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres;

create or replace function private.broadcast_pilkades_dataset_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dataset text;
begin
  v_dataset := case when TG_OP = 'DELETE' then OLD.dataset_key else NEW.dataset_key end;
  perform realtime.send(
    jsonb_build_object('dataset', v_dataset, 'operation', TG_OP),
    'dataset_changed',
    'pilkades:updates',
    false
  );
  return null;
end;
$$;

revoke all on function private.broadcast_pilkades_dataset_change() from public, anon, authenticated;

drop trigger if exists pilkades_dataset_realtime_signal on public.pilkades_operational_data;
create trigger pilkades_dataset_realtime_signal
after insert or update or delete on public.pilkades_operational_data
for each row execute function private.broadcast_pilkades_dataset_change();
