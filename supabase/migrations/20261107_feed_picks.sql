-- "Pick the winner" on the Feed's game previews. Like feed_likes, a pick
-- hangs off the post's text key ("preview:<game_key>"), one per user, and
-- can be changed until tip-off. Who picked what stays private; everyone sees
-- the split through feed_pick_counts.

create table if not exists public.feed_picks (
  post_key text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  pick text not null check (pick in ('home', 'away')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (post_key, user_id)
);

create index if not exists feed_picks_user on public.feed_picks (user_id);

alter table public.feed_picks enable row level security;

create policy "Users read their own picks" on public.feed_picks
  for select using (auth.uid() = user_id);

create policy "Users pick as themselves" on public.feed_picks
  for insert with check (auth.uid() = user_id);

create policy "Users change their own picks" on public.feed_picks
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users remove their own picks" on public.feed_picks
  for delete using (auth.uid() = user_id);

create or replace function public.feed_pick_counts(keys text[])
returns table (post_key text, home bigint, away bigint)
language sql
stable
security definer
set search_path = public
as $$
  select p.post_key,
         count(*) filter (where p.pick = 'home'),
         count(*) filter (where p.pick = 'away')
  from public.feed_picks p
  where p.post_key = any (keys)
  group by p.post_key;
$$;

grant execute on function public.feed_pick_counts(text[]) to anon, authenticated;

comment on table public.feed_picks is 'Pick-the-winner votes on Feed game previews, keyed by the post''s text key.';
