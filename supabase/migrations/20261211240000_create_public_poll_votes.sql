create table if not exists public.pilkades_public_poll_votes (
  id uuid primary key default gen_random_uuid(),
  candidate_id text not null,
  vote_day date not null default current_date,
  voter_key text not null,
  created_at timestamptz not null default now(),
  constraint pilkades_public_poll_votes_one_per_day unique (vote_day, voter_key)
);
create index if not exists pilkades_public_poll_votes_candidate_day_idx
  on public.pilkades_public_poll_votes (vote_day, candidate_id);
alter table public.pilkades_public_poll_votes enable row level security;
alter table public.pilkades_public_poll_votes force row level security;
revoke all on public.pilkades_public_poll_votes from anon, authenticated;
grant select, insert on public.pilkades_public_poll_votes to service_role;
