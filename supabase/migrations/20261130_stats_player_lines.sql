-- The app's Stats tab: one row per player in a set of competitions, totalled
-- in the database instead of sending every box-score row to the phone.
-- Counts a game the way the league leaders do: once per player and game, and
-- only if they got on the court (minutes) or on the stat sheet (any stat but
-- plus-minus). Sorting, filters and "Show more" stay on the device.
create or replace function public.stats_player_lines(p_league_ids uuid[])
returns table (
  player_id uuid,
  slug text,
  name text,
  team text,
  gp integer,
  min numeric,
  pts bigint, fgm bigint, fga bigint, tpm bigint, tpa bigint, ftm bigint, fta bigint,
  oreb bigint, dreb bigint, reb bigint, ast bigint, stl bigint, blk bigint, tov bigint, pf bigint, pm bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with one_per_game as (
    select distinct on (ps.player_id, ps.game_key)
      ps.id, ps.player_id, ps.full_name, ps.team_name,
      coalesce((regexp_match(ps.sminutes, '^(\d+):(\d+)'))[1]::numeric
        + (regexp_match(ps.sminutes, '^(\d+):(\d+)'))[2]::numeric / 60, 0) as mins,
      coalesce(ps.spoints, 0) as pts, coalesce(ps.sfieldgoalsmade, 0) as fgm,
      coalesce(ps.sfieldgoalsattempted, 0) as fga, coalesce(ps.sthreepointersmade, 0) as tpm,
      coalesce(ps.sthreepointersattempted, 0) as tpa, coalesce(ps.sfreethrowsmade, 0) as ftm,
      coalesce(ps.sfreethrowsattempted, 0) as fta, coalesce(ps.sreboundsoffensive, 0) as oreb,
      coalesce(ps.sreboundsdefensive, 0) as dreb, coalesce(ps.sreboundstotal, 0) as reb,
      coalesce(ps.sassists, 0) as ast, coalesce(ps.ssteals, 0) as stl, coalesce(ps.sblocks, 0) as blk,
      coalesce(ps.sturnovers, 0) as tov, coalesce(ps.sfoulspersonal, 0) as pf,
      coalesce(ps.splusminuspoints, 0) as pm
    from player_stats ps
    where ps.league_id = any(p_league_ids) and ps.player_id is not null
    order by ps.player_id, ps.game_key, ps.id
  ),
  played as (
    select * from one_per_game g
    where g.mins > 0
       or greatest(g.pts, g.fgm, g.fga, g.tpm, g.tpa, g.ftm, g.fta, g.oreb, g.dreb, g.reb,
                   g.ast, g.stl, g.blk, g.tov, g.pf) > 0
  )
  select
    g.player_id,
    p.slug,
    coalesce(p.full_name, max(g.full_name), 'Unknown') as name,
    coalesce((array_agg(nullif(g.team_name, '') order by g.id desc) filter (where nullif(g.team_name, '') is not null))[1], '') as team,
    count(*)::int as gp,
    sum(g.mins) as min,
    sum(g.pts), sum(g.fgm), sum(g.fga), sum(g.tpm), sum(g.tpa), sum(g.ftm), sum(g.fta),
    sum(g.oreb), sum(g.dreb), sum(g.reb), sum(g.ast), sum(g.stl), sum(g.blk), sum(g.tov), sum(g.pf), sum(g.pm)
  from played g
  left join players p on p.id = g.player_id
  group by g.player_id, p.slug, p.full_name;
$$;

grant execute on function public.stats_player_lines(uuid[]) to anon, authenticated;
