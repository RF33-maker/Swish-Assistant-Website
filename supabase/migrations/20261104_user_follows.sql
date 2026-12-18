-- Following: the players and teams a signed-in user has chosen to follow.
-- They make up the app's home page now, and later decide which
-- notifications each user gets.
--
-- A player is followed by the page they were followed from: `key` is the
-- /player/<key> URL segment, and `player_ids` holds every players row the
-- profile grouped together then (one per competition), so their latest game
-- can be found without repeating the profile's matching. A team is followed
-- by its club slug, the key /team/<slug> uses, which covers every competition
-- the club plays in. `league_id` is the competition it was followed from, for
-- its logo.

create table if not exists public.user_follows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('player', 'team')),
  key text not null,
  label text not null,
  subtitle text,
  image_url text,
  league_id uuid,
  player_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (user_id, kind, key)
);

create index if not exists user_follows_user on public.user_follows (user_id, created_at);

alter table public.user_follows enable row level security;

create policy "Users read their own follows" on public.user_follows
  for select using (auth.uid() = user_id);

create policy "Users add their own follows" on public.user_follows
  for insert with check (auth.uid() = user_id);

create policy "Users remove their own follows" on public.user_follows
  for delete using (auth.uid() = user_id);

comment on table public.user_follows is 'Players and teams each user follows: the app home page, and later notifications.';
