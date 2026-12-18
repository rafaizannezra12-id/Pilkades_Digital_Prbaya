create table if not exists public.pilkades_petugas_sessions (
  petugas_id text primary key references public.petugas(id) on delete cascade,
  session_id uuid not null,
  updated_at timestamptz not null default now()
);
create index if not exists pilkades_petugas_sessions_updated_at_idx on public.pilkades_petugas_sessions(updated_at);
alter table public.pilkades_petugas_sessions enable row level security;
revoke all on table public.pilkades_petugas_sessions from anon, authenticated;
grant all on table public.pilkades_petugas_sessions to service_role;