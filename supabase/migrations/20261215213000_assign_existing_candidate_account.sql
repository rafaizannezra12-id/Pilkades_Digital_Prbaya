-- Assign the existing Calon Kepala Desa account to Candidate 01.
-- Confirmed by the project owner. This is a read-only, all-TPS assignment.
-- No credentials, existing operational records, or other accounts are changed.

do $$
declare
  v_admin_id text;
  v_candidate_id uuid := '53c65692-4b7c-41f0-b1c9-9610110adf73'::uuid;
  v_petugas public.petugas%rowtype;
  v_existing public.pilkades_petugas_penugasan_calon%rowtype;
begin
  select id into v_admin_id
  from public.petugas
  where lower(status) = 'aktif'
    and lower(regexp_replace(btrim(peran), '\s+', ' ', 'g')) = 'admin pusat'
  order by dibuat_pada asc
  limit 1;

  if v_admin_id is null then
    raise exception 'active_admin_pusat_required_for_candidate_assignment';
  end if;

  select * into v_petugas
  from public.petugas
  where lower(username) = 'calon01'
  limit 1;

  if not found then
    raise exception 'existing_calon01_account_not_found';
  end if;

  if lower(regexp_replace(btrim(v_petugas.peran), '\s+', ' ', 'g')) <> 'calon kepala desa' then
    raise exception 'calon01_role_mismatch';
  end if;

  if lower(v_petugas.status) <> 'aktif' then
    raise exception 'calon01_account_must_be_active';
  end if;

  if not exists (
    select 1 from public.pilkades_team_candidate_counters
    where calon_id = v_candidate_id
  ) then
    raise exception 'candidate_01_mapping_not_found';
  end if;

  select * into v_existing
  from public.pilkades_petugas_penugasan_calon
  where petugas_id = v_petugas.id
    and status = 'Aktif'
  order by dibuat_pada desc, id desc
  limit 1;

  if found then
    if v_existing.jenis_penugasan <> 'pemantau_calon'
       or v_existing.calon_id <> v_candidate_id
       or v_existing.tps_id is not null then
      raise exception 'conflicting_active_assignment_for_calon01';
    end if;
    return;
  end if;

  insert into public.pilkades_petugas_penugasan_calon
    (petugas_id, calon_id, tps_id, jenis_penugasan, status,
     dibuat_oleh, dibuat_pada, berakhir_pada, catatan)
  values
    (v_petugas.id, v_candidate_id, null, 'pemantau_calon', 'Aktif',
     v_admin_id, clock_timestamp(), null,
     'Pemetaan akun calon01 dikonfirmasi pemilik proyek: Calon 01, seluruh TPS, baca saja.');
end;
$$;
