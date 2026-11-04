-- How many accounts follow a player, team or league. Who follows whom stays
-- private (user_follows is readable only by its owner); this hands out the
-- count alone, for the profile pages and for measuring interest.

create or replace function public.follower_counts(p_kind text, p_keys text[])
returns table (key text, followers bigint)
language sql
stable
security definer
set search_path = public
as $$
  select f.key, count(distinct f.user_id)
  from public.user_follows f
  where f.kind = p_kind and f.key = any (p_keys)
  group by f.key;
$$;

grant execute on function public.follower_counts(text, text[]) to anon, authenticated;

create index if not exists user_follows_kind_key on public.user_follows (kind, key);
