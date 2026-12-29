-- Differences between our fixtures and the leagues' official schedules, found by
-- the daily check (server/fixtureCheck.ts) and approved or ignored by an admin on
-- /admin/game-times.
--
-- finding_key   the same difference always gets the same key (shared/fixtureCheck.ts),
--               so a daily run doesn't raise it twice and an ignored one stays ignored
-- ours/official what each side said when it was found; times are UK wall-clock
-- status        open, applied, ignored, or resolved (the difference went away by itself)
--
-- Only the server reads or writes this: RLS is on with no policies, and clients
-- have no grants.
--
-- Applied to the live database on 2026-12-29.
create table if not exists public.fixture_findings (
  id uuid primary key default gen_random_uuid(),
  finding_key text not null unique check (length(finding_key) <= 400),
  competitionname text not null,
  kind text not null check (kind in ('moved', 'teams', 'missing', 'dropped')),
  game_key text not null,
  ours jsonb,
  official jsonb,
  status text not null default 'open' check (status in ('open', 'applied', 'ignored', 'resolved')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);

create index if not exists fixture_findings_status_idx on public.fixture_findings (status, last_seen_at desc);

alter table public.fixture_findings enable row level security;
revoke all on public.fixture_findings from anon, authenticated;
grant select, insert, update, delete on public.fixture_findings to service_role;
