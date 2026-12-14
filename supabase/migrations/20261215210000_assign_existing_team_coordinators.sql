-- Apply the candidate mapping explicitly confirmed by the project owner:
-- koord01 -> Candidate 01; koord02 -> Candidate 02.
-- This migration assigns existing accounts only; it does not rename accounts,
-- change passwords, create new users, or touch Team/Saksi operational records.

do $$
declare
  v_admin_id text;
  v_coord record;
  v_expected_candidate uuid;
  v_existing public.pilkades_petugas_penugasan_calon%rowtype;
begin
  select id into v_admin_id
  from public.petugas
  where lower(status) = 'aktif'
    and lower(regexp_replace(btrim(peran), '\s+', ' ', 'g')) = 'admin pusat'
  order by dibuat_pada asc
  limit 1;

  if v_admin_id is null then
    raise exception 'active_admin_pusat_required_for_coordinator_assignment';
  end if;

  for v_coord in
    select id, username, peran, status
    from public.petugas
    where lower(username) in ('koord01', 'koord02')
  loop
    if lower(regexp_replace(btrim(v_coord.peran), '\s+', ' ', 'g')) <> 'koordinator team pemenangan' then
      raise exception 'coordinator_role_mismatch_for_%', v_coord.username;
    end if;

    v_expected_candidate := case lower(v_coord.username)
      when 'koord01' then '53c65692-4b7c-41f0-b1c9-9610110adf73'::uuid
      when 'koord02' then '665ba219-39ae-4f97-b5b7-88f0ca2aa2d4'::uuid
    end;

    if not exists (
      select 1 from public.pilkades_team_candidate_counters
      where calon_id = v_expected_candidate
    ) then
      raise exception 'candidate_mapping_not_found_for_%', v_coord.username;
    end if;

    select * into v_existing
    from public.pilkades_petugas_penugasan_calon
    where petugas_id = v_coord.id
    order by dibuat_pada desc, id desc
    limit 1;

    if found then
      if v_existing.status = 'Aktif'
         and (v_existing.jenis_penugasan <> 'koordinator_team_pemenangan'
              or v_existing.calon_id <> v_expected_candidate
              or v_existing.tps_id is not null) then
        raise exception 'conflicting_active_assignment_for_%', v_coord.username;
      end if;
      if v_existing.status = 'Aktif' then
        continue;
      end if;
    end if;

    insert into public.pilkades_petugas_penugasan_calon
      (petugas_id, calon_id, tps_id, jenis_penugasan, status, dibuat_oleh, dibuat_pada, berakhir_pada, catatan)
    values
      (v_coord.id, v_expected_candidate, null, 'koordinator_team_pemenangan',
       case when lower(v_coord.status) = 'aktif' then 'Aktif' else 'Nonaktif' end,
       v_admin_id, clock_timestamp(),
       case when lower(v_coord.status) = 'aktif' then null else clock_timestamp() end,
       'Pemetaan koordinator dikonfirmasi pemilik proyek: ' || lower(v_coord.username));
  end loop;

  if not exists (select 1 from public.petugas where lower(username) = 'koord01')
     or not exists (select 1 from public.petugas where lower(username) = 'koord02') then
    raise exception 'both_koord01_and_koord02_accounts_must_exist';
  end if;
end;
$$;
