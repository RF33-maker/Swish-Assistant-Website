-- The app's Feed. Its posts are built from the data as it's read (final
-- scores, big performances, news), so each has a stable text key such as
-- "final:<game_key>" or "perf:<game_key>:<player_id>" instead of a row.
-- Likes hang off that key. Users also follow whole leagues now, which is
-- how the Feed knows whose games come first.

alter table public.user_follows drop constraint if exists user_follows_kind_check;
alter table public.user_follows add constraint user_follows_kind_check check (kind in ('player', 'team', 'league'));

create table if not exists public.feed_likes (
  post_key text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_key, user_id)
);

create index if not exists feed_likes_user on public.feed_likes (user_id);

alter table public.feed_likes enable row level security;

-- Who liked what stays private; everyone sees the counts through
-- feed_like_counts below.
create policy "Users read their own likes" on public.feed_likes
  for select using (auth.uid() = user_id);

create policy "Users like as themselves" on public.feed_likes
  for insert with check (auth.uid() = user_id);

create policy "Users remove their own likes" on public.feed_likes
  for delete using (auth.uid() = user_id);

create or replace function public.feed_like_counts(keys text[])
returns table (post_key text, likes bigint)
language sql
stable
security definer
set search_path = public
as $$
  select l.post_key, count(*)
  from public.feed_likes l
  where l.post_key = any (keys)
  group by l.post_key;
$$;

grant execute on function public.feed_like_counts(text[]) to anon, authenticated;

comment on table public.feed_likes is 'Likes on Feed posts, keyed by the post''s text key (posts are built from the data, not stored).';
