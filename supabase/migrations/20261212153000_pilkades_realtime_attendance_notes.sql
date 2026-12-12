create or replace function private.broadcast_pilkades_aux_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dataset text;
begin
  v_dataset := case
    when TG_TABLE_NAME = 'pilkades_kehadiran_pemilih' then 'kehadiran_pemilih'
    when TG_TABLE_NAME = 'pilkades_catatan_pemilih' then 'catatan_pemilih'
    else TG_TABLE_NAME
  end;

  perform realtime.send(
    jsonb_build_object(
      'dataset', v_dataset,
      'operation', TG_OP
    ),
    'dataset_changed',
    'pilkades:updates',
    false
  );

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke all on function private.broadcast_pilkades_aux_change() from public, anon, authenticated;

drop trigger if exists pilkades_kehadiran_realtime_signal on public.pilkades_kehadiran_pemilih;
create trigger pilkades_kehadiran_realtime_signal
after insert or update or delete on public.pilkades_kehadiran_pemilih
for each row execute function private.broadcast_pilkades_aux_change();

drop trigger if exists pilkades_catatan_realtime_signal on public.pilkades_catatan_pemilih;
create trigger pilkades_catatan_realtime_signal
after insert or update or delete on public.pilkades_catatan_pemilih
for each row execute function private.broadcast_pilkades_aux_change();
