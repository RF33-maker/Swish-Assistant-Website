-- An inbox in the app. The first thing to land in it is Swish+ Pro for players'
-- Wednesday prep: the opponent's top five for the player's next game, kept as it
-- was that week. Other kinds can be added to the check later.
--
-- Only the server reads and writes it (service role, through /api/inbox), so row
-- level security is on with no policies: nothing is reachable with the anon or a
-- user's key directly.

create table if not exists public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('prep')),
  title text not null,
  summary text,
  body jsonb not null default '{}'::jsonb,
  -- One item per person per thing, e.g. 'prep:<game_key>', so a second run never repeats it.
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create unique index if not exists inbox_items_user_dedupe on public.inbox_items (user_id, dedupe_key);
create index if not exists inbox_items_user_created on public.inbox_items (user_id, created_at desc);
create index if not exists inbox_items_user_unread on public.inbox_items (user_id) where read_at is null;

alter table public.inbox_items enable row level security;
revoke all on public.inbox_items from anon, authenticated;
