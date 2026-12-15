-- Permanent username counters for Saksi and candidate-scoped read-only monitors.
create table if not exists public.pilkades_role_candidate_counters (
  role_key text not null,
  calon_id uuid not null,
  candidate_code text not null,
  next_number bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key(role_key,calon_id)
);
create table if not exists public.pilkades_role_username_registry (
  username text primary key,
  role_key text not null,
  calon_id uuid not null,
  sequence_number bigint not null,
  petugas_id text,
  created_at timestamptz not null default now(),
  unique(role_key,calon_id,sequence_number)
);
alter table public.pilkades_role_candidate_counters enable row level security;
alter table public.pilkades_role_candidate_counters force row level security;
alter table public.pilkades_role_username_registry enable row level security;
alter table public.pilkades_role_username_registry force row level security;

create or replace function public.pilkades_allocate_role_username(p_role_key text,p_calon_id uuid)
returns text language plpgsql security definer set search_path=public,extensions as $$
declare v_code text; v_prefix text; v_next bigint; v_username text;
begin
 v_prefix:=case p_role_key when 'saksi' then 'saksi' when 'pemantau_calon' then 'pcalon' when 'koordinator_team_pemenangan' then 'koord' else null end;
 if v_prefix is null then raise exception 'invalid_account_role'; end if;
 select case record_key
  when '53c65692-4b7c-41f0-b1c9-9610110adf73' then '01'
  when '665ba219-39ae-4f97-b5b7-88f0ca2aa2d4' then '02'
  when '5be541cf-d088-4253-b624-ab47c5be017b' then '03'
  when 'ce94311f-fccd-4aef-867b-a4aebc592ea5' then '04'
  when '6322e8c2-929e-4ffc-977d-2424825ef6ff' then '05'
  else null end into v_code
 from public.pilkades_operational_data where dataset_key='data_calon' and record_key=p_calon_id::text and is_deleted=false;
 if v_code is null then raise exception 'candidate_not_found_or_unsupported'; end if;
 insert into public.pilkades_role_candidate_counters(role_key,calon_id,candidate_code,next_number)
 values(p_role_key,p_calon_id,v_code,1) on conflict(role_key,calon_id) do nothing;
 update public.pilkades_role_candidate_counters set next_number=next_number+1,updated_at=now()
 where role_key=p_role_key and calon_id=p_calon_id returning next_number-1 into v_next;
 v_username:=v_prefix||v_code||'-'||v_next::text;
 insert into public.pilkades_role_username_registry(username,role_key,calon_id,sequence_number)
 values(v_username,p_role_key,p_calon_id,v_next);
 return v_username;
end $$;
revoke all on function public.pilkades_allocate_role_username(text,uuid) from public,anon,authenticated;
grant execute on function public.pilkades_allocate_role_username(text,uuid) to service_role;
