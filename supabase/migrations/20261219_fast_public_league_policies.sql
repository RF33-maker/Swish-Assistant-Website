-- NOT YET APPLIED.
--
-- Player name search took about half a second for every visitor, because the
-- read policy on `players` called is_league_publicly_visible() once per player
-- (about 26,000 calls). These policies apply the same rule, but work out the
-- list of public leagues once per query. A read-only check on 2026-12-14 gave
-- the same answer as the old function for all 276 leagues (249 public).
--
-- Who can see what does not change.

begin;
set local lock_timeout = '5s';

-- A league is public when it, or any league above it, is marked public.
create or replace function public.publicly_visible_league_ids()
returns setof uuid
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with recursive visible as (
    select league_id, 1 as depth
    from competitions
    where is_public = true
    union
    select c.league_id, visible.depth + 1
    from competitions c
    join visible on c.parent_league_id = visible.league_id
    where visible.depth < 10
  )
  select distinct league_id from visible where league_id is not null;
$$;

revoke all on function public.publicly_visible_league_ids() from public;
grant execute on function public.publicly_visible_league_ids() to anon, authenticated, service_role;

alter policy players_public_select on public.players
  using (league_id in (select public.publicly_visible_league_ids()));

alter policy shot_chart_public_select on public.shot_chart
  using (
    league_id in (select public.publicly_visible_league_ids())
    or exists (
      select 1
      from public.game_schedule gs
      where gs.game_key = shot_chart.game_key
        and gs.league_id in (select public.publicly_visible_league_ids())
    )
  );

create index if not exists idx_players_league_id on public.players (league_id);
create index if not exists idx_players_slug on public.players (slug);

commit;

-- To undo:
--   alter policy players_public_select on public.players
--     using (is_league_publicly_visible(league_id));
--   alter policy shot_chart_public_select on public.shot_chart
--     using ((league_id is not null and is_league_publicly_visible(league_id))
--       or (game_key is not null and exists (select 1 from game_schedule gs
--         where gs.game_key = shot_chart.game_key and is_league_publicly_visible(gs.league_id))));
