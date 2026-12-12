-- REVIEW-ONLY proposal. Do not apply until reviewed and explicitly approved.
-- Production activation additionally requires the protected dispatcher endpoint and its manual deployment workflow.
-- Adds a private transactional outbox to the parent account database.
-- No password, password_hash, password_secret_id, or Vault value is ever copied.

begin;

create schema if not exists pemenangan_private;

create table if not exists pemenangan_private.pemenangan_identity_outbox (
  event_id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in
    ('account.upsert','account.password_changed','account.revoke','account.delete')),
  petugas_id text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  delivered_at timestamptz,
  last_error text
);

create index if not exists pemenangan_identity_outbox_pending
  on pemenangan_private.pemenangan_identity_outbox (available_at, created_at)
  where delivered_at is null;

alter table pemenangan_private.pemenangan_identity_outbox enable row level security;
revoke all on schema pemenangan_private from public, anon, authenticated;
revoke all on pemenangan_private.pemenangan_identity_outbox from public, anon, authenticated;

create or replace function pemenangan_private.enqueue_pemenangan_account_upsert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  insert into pemenangan_private.pemenangan_identity_outbox(event_type, petugas_id, payload)
  values (
    'account.upsert',
    new.id,
    jsonb_build_object(
      'petugas_id', new.id,
      'nama', coalesce(new.nama, ''),
      'username', coalesce(new.username, ''),
      'peran', coalesce(new.peran, ''),
      'mode', new.mode,
      'wilayah', new.wilayah,
      'status', coalesce(new.status, 'Nonaktif')
    )
  );
  return new;
end;
$$;

drop trigger if exists trg_pemenangan_identity_petugas_upsert on public.petugas;
create trigger trg_pemenangan_identity_petugas_upsert
after insert or update of nama, username, peran, mode, wilayah, status
on public.petugas
for each row execute function pemenangan_private.enqueue_pemenangan_account_upsert();

create or replace function pemenangan_private.enqueue_pemenangan_password_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if tg_op = 'INSERT' then
    insert into pemenangan_private.pemenangan_identity_outbox(event_type, petugas_id, payload)
    values (
      'account.password_changed',
      new.petugas_id,
      jsonb_build_object('petugas_id', new.petugas_id)
    );
  elsif new.password_hash is distinct from old.password_hash then
    insert into pemenangan_private.pemenangan_identity_outbox(event_type, petugas_id, payload)
    values (
      'account.password_changed',
      new.petugas_id,
      jsonb_build_object('petugas_id', new.petugas_id)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pemenangan_identity_password_change on public.petugas_kredensial;
create trigger trg_pemenangan_identity_password_change
after insert or update of password_hash
on public.petugas_kredensial
for each row execute function pemenangan_private.enqueue_pemenangan_password_change();


create or replace function pemenangan_private.enqueue_pemenangan_account_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  insert into pemenangan_private.pemenangan_identity_outbox(event_type, petugas_id, payload)
  values (
    'account.delete',
    old.id,
    jsonb_build_object('petugas_id', old.id)
  );
  return old;
end;
$$;

drop trigger if exists trg_pemenangan_identity_petugas_delete on public.petugas;
create trigger trg_pemenangan_identity_petugas_delete
after delete on public.petugas
for each row execute function pemenangan_private.enqueue_pemenangan_account_delete();

create or replace function public.pemenangan_identity_claim_events(p_limit integer default 25)
returns table(event_id uuid, event_type text, payload jsonb, attempts integer)
language plpgsql
security definer
set search_path = pg_catalog, pemenangan_private
as $$
begin
  return query
  with picked as (
    select o.event_id
    from pemenangan_private.pemenangan_identity_outbox o
    where o.delivered_at is null
      and o.available_at <= now()
      and (o.locked_until is null or o.locked_until < now())
    order by o.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit,25),100))
  )
  update pemenangan_private.pemenangan_identity_outbox o
     set locked_until = now() + interval '2 minutes',
         attempts = o.attempts + 1
    from picked
   where o.event_id = picked.event_id
  returning o.event_id, o.event_type, o.payload, o.attempts;
end;
$$;

create or replace function public.pemenangan_identity_ack_event(p_event_id uuid, p_error text default null)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pemenangan_private
as $$
begin
  if p_error is null then
    update pemenangan_private.pemenangan_identity_outbox
       set delivered_at = now(), locked_until = null, last_error = null
     where event_id = p_event_id and delivered_at is null;
  else
    update pemenangan_private.pemenangan_identity_outbox
       set locked_until = null,
           available_at = now() + make_interval(secs => least(3600, greatest(30, attempts * 30))),
           last_error = left(p_error, 500)
     where event_id = p_event_id and delivered_at is null;
  end if;
  return found;
end;
$$;

revoke all on function public.pemenangan_identity_claim_events(integer) from public, anon, authenticated;
revoke all on function public.pemenangan_identity_ack_event(uuid,text) from public, anon, authenticated;
grant execute on function public.pemenangan_identity_claim_events(integer) to service_role;
grant execute on function public.pemenangan_identity_ack_event(uuid,text) to service_role;

commit;
