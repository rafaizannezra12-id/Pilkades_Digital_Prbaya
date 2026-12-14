-- Rate limit custom username/password logins for the Supabase-backed Team APK.
create table if not exists public.pilkades_login_attempts (
  bucket_key text primary key,
  window_started_at timestamptz not null default now(),
  failures integer not null default 0 check (failures >= 0),
  blocked_until timestamptz
);

alter table public.pilkades_login_attempts enable row level security;
alter table public.pilkades_login_attempts force row level security;
revoke all on public.pilkades_login_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.pilkades_login_attempts to service_role;

create or replace function public.pilkades_login_attempt_status(p_bucket_key text)
returns integer
language sql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
  select coalesce(greatest(0,ceil(extract(epoch from (blocked_until - now())))::integer),0)
    from public.pilkades_login_attempts
   where bucket_key = p_bucket_key;
$$;

create or replace function public.pilkades_login_attempt_fail(p_bucket_key text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_retry integer;
begin
  insert into public.pilkades_login_attempts(bucket_key,window_started_at,failures,blocked_until)
  values(p_bucket_key,now(),1,null)
  on conflict(bucket_key) do update set
    failures = case
      when public.pilkades_login_attempts.window_started_at <= now() - interval '15 minutes' then 1
      else public.pilkades_login_attempts.failures + 1
    end,
    window_started_at = case
      when public.pilkades_login_attempts.window_started_at <= now() - interval '15 minutes' then now()
      else public.pilkades_login_attempts.window_started_at
    end,
    blocked_until = case
      when (case
        when public.pilkades_login_attempts.window_started_at <= now() - interval '15 minutes' then 1
        else public.pilkades_login_attempts.failures + 1
      end) >= 8 then now() + interval '15 minutes'
      else public.pilkades_login_attempts.blocked_until
    end;

  select coalesce(greatest(0,ceil(extract(epoch from (blocked_until - now())))::integer),0)
    into v_retry
    from public.pilkades_login_attempts
   where bucket_key = p_bucket_key;
  return coalesce(v_retry,0);
end;
$$;

create or replace function public.pilkades_login_attempt_clear(p_bucket_key text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
begin
  delete from public.pilkades_login_attempts where bucket_key = p_bucket_key;
  return true;
end;
$$;

revoke all on function public.pilkades_login_attempt_status(text) from public, anon, authenticated;
revoke all on function public.pilkades_login_attempt_fail(text) from public, anon, authenticated;
revoke all on function public.pilkades_login_attempt_clear(text) from public, anon, authenticated;
grant execute on function public.pilkades_login_attempt_status(text) to service_role;
grant execute on function public.pilkades_login_attempt_fail(text) to service_role;
grant execute on function public.pilkades_login_attempt_clear(text) to service_role;
