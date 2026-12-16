-- All-time leaders, built ahead of time (server/allTimeLeaders.ts).
-- Building one league's boards reads every box score in every season it has
-- (22-35 seconds for Super League Basketball), so the result is kept here and
-- served straight away; a cron rebuilds the oldest ones every half hour.
-- Only the server reads or writes it (service role), so there are no policies.
create table if not exists public.all_time_boards (
  cache_key text primary key,
  data jsonb not null,
  built_at timestamptz not null default now()
);

alter table public.all_time_boards enable row level security;
