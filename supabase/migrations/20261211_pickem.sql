-- Pick'em: each week you pick the winner of every game in the leagues you
-- follow (client/src/pages/PickemPage.tsx). A pick can be made, changed or
-- taken back until that game's tip-off, and the database enforces the lock,
-- so it can't be dodged from the app. Free, no prizes, no stakes.
--
-- Everyone sees only their own picks. Other people's picks appear only as
-- totals (pickem_split), and only once you've picked that game or it has
-- started, so the crowd can't sway you. The table (pickem_table) gives ranks
-- and scores with no names or user ids.

create table public.pickem_picks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_key text not null references public.game_schedule(game_key) on delete cascade,
  -- Set from the schedule by the trigger below, whatever the app sends.
  league_id uuid,
  pick text not null check (pick in ('home', 'away')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game_key)
);

create index pickem_picks_game_idx on public.pickem_picks (game_key);
create index pickem_picks_league_idx on public.pickem_picks (league_id);

alter table public.pickem_picks enable row level security;

create policy "pickem: read own" on public.pickem_picks
  for select to authenticated using (user_id = auth.uid());
create policy "pickem: add own" on public.pickem_picks
  for insert to authenticated with check (user_id = auth.uid());
create policy "pickem: change own" on public.pickem_picks
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "pickem: remove own" on public.pickem_picks
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.pickem_picks to authenticated;

-- The lock: no pick, change or removal once the game has tipped off, and only
-- for games in public competitions.
create or replace function public.pickem_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  key text := case when tg_op = 'DELETE' then old.game_key else new.game_key end;
begin
  -- The lock is for people. Backend work (no signed-in user) and a game being
  -- removed from the schedule, whose picks go with it, pass through.
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from game_schedule s where s.game_key = old.game_key) then
    return old;
  end if;

  if tg_op = 'UPDATE' and (new.game_key <> old.game_key or new.user_id <> old.user_id) then
    raise exception 'A pick can only change sides' using errcode = 'P0001';
  end if;

  select gs.matchtime, gs.league_id, gs.status into g
  from game_schedule gs
  join competitions c on c.league_id = gs.league_id and c.is_public
  where gs.game_key = key;

  -- matchtime holds the UK wall-clock time (see scores), so read it as London time.
  if not found or g.matchtime is null
     or ((g.matchtime at time zone 'UTC') at time zone 'Europe/London') <= now()
     or g.status in ('live', 'final') then
    raise exception 'Picks for this game are locked' using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  new.league_id := g.league_id;
  new.updated_at := now();
  return new;
end;
$$;

create trigger pickem_lock
  before insert or update or delete on public.pickem_picks
  for each row execute function public.pickem_lock();

-- How many picked each side, for games you've picked or that have started.
create or replace function public.pickem_split(p_game_keys text[])
returns table (game_key text, home integer, away integer)
language sql
stable
security definer
set search_path = public
as $$
  select p.game_key,
         (count(*) filter (where p.pick = 'home'))::integer,
         (count(*) filter (where p.pick = 'away'))::integer
  from pickem_picks p
  join game_schedule gs on gs.game_key = p.game_key
  where p.game_key = any(p_game_keys)
    and cardinality(p_game_keys) <= 200
    and (
      ((gs.matchtime at time zone 'UTC') at time zone 'Europe/London') <= now()
      or exists (select 1 from pickem_picks m where m.game_key = p.game_key and m.user_id = auth.uid())
    )
  group by p.game_key;
$$;

-- The table for a set of competitions, optionally within a span of time (a
-- week): the top ten and you, with no names. A game counts once it's final
-- with a winner; forfeits are left out. fewer = how many pickers got fewer
-- right than that row, for "better than N%".
create or replace function public.pickem_table(
  p_league_ids uuid[],
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (rank integer, correct integer, settled integer, fewer integer, pickers integer, is_me boolean)
language sql
stable
security definer
set search_path = public
as $$
  with games as (
    select gs.game_key,
           max(ts.tot_spoints) filter (where ts.side = '1') as h,
           max(ts.tot_spoints) filter (where ts.side = '2') as a
    from game_schedule gs
    join team_stats ts on ts.game_key = gs.game_key
    where gs.league_id = any(p_league_ids)
      and cardinality(p_league_ids) <= 20
      and gs.status = 'final'
      and (p_from is null or gs.matchtime >= p_from)
      and (p_to is null or gs.matchtime < p_to)
      and not exists (select 1 from team_stats f where f.game_key = gs.game_key and f.source_type = 'forfeit')
    group by gs.game_key
  ),
  results as (
    select game_key, case when h > a then 'home' when a > h then 'away' end as winner
    from games
    where h is not null and a is not null and h <> a
  ),
  per_user as (
    select p.user_id,
           (count(*) filter (where p.pick = r.winner))::integer as correct,
           count(*)::integer as settled
    from pickem_picks p
    join results r on r.game_key = p.game_key
    group by p.user_id
  ),
  ranked as (
    select user_id, correct, settled,
           (rank() over (order by correct desc))::integer as rank,
           (count(*) over ())::integer as pickers,
           (count(*) over (order by correct desc range between unbounded preceding and current row))::integer as at_least
    from per_user
  )
  select rank, correct, settled, pickers - at_least, pickers, user_id = auth.uid()
  from ranked
  where rank <= 10 or user_id = auth.uid()
  order by rank, (user_id = auth.uid()) desc
  limit 20;
$$;

revoke all on function public.pickem_split(text[]) from public;
revoke all on function public.pickem_table(uuid[], timestamptz, timestamptz) from public;
grant execute on function public.pickem_split(text[]) to anon, authenticated;
grant execute on function public.pickem_table(uuid[], timestamptz, timestamptz) to anon, authenticated;
