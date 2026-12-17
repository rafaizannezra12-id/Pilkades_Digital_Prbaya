do $$
declare
  v_admin_id text;
  v_account_id text;
  v_candidate_id uuid := '665ba219-39ae-4f97-b5b7-88f0ca2aa2d4'::uuid;
begin
  select id into v_admin_id
  from public.petugas
  where lower(status)='aktif'
    and lower(regexp_replace(btrim(peran), '\s+', ' ', 'g'))='admin pusat'
  order by dibuat_pada asc
  limit 1;
  if v_admin_id is null then
    raise exception 'active_admin_pusat_required';
  end if;

  select id into v_account_id
  from public.petugas
  where lower(username)='koord02'
    and lower(regexp_replace(btrim(peran), '\s+', ' ', 'g'))='koordinator team pemenangan';
  if v_account_id is not null then
    if exists (
      select 1 from public.pilkades_petugas_penugasan_calon
      where petugas_id=v_account_id and status='Aktif'
        and (jenis_penugasan <> 'koordinator_team_pemenangan'
          or calon_id <> v_candidate_id or tps_id is not null)
    ) then
      raise exception 'conflicting_active_assignment_for_koord02';
    end if;
    if not exists (
      select 1 from public.pilkades_petugas_penugasan_calon
      where petugas_id=v_account_id and calon_id=v_candidate_id
        and tps_id is null and jenis_penugasan='koordinator_team_pemenangan'
    ) then
      insert into public.pilkades_petugas_penugasan_calon
        (petugas_id,calon_id,tps_id,jenis_penugasan,status,dibuat_oleh,catatan)
      values
        (v_account_id,v_candidate_id,null,'koordinator_team_pemenangan',
         case when exists(select 1 from public.petugas where id=v_account_id and lower(status)='aktif') then 'Aktif' else 'Nonaktif' end,
         v_admin_id,'Penugasan akun lama koord02 ke Calon 02 sesuai pemetaan proyek yang telah ditetapkan.');
    end if;
  end if;
end $$;