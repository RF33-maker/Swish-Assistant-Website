-- Rotation-based lineup scouting (branch feature/rotation-scouting). NOT applied to the live project.
--
-- Additive only: one view and six read-only functions over tables that already exist. Nothing is
-- dropped, altered or backfilled.
--
-- The tables the scouting brief asked for already exist, built by the stats worker
-- (SAB app/utils/lineup_builder.py) from substitution events:
--   lineup_stints            one row per five-player unit on court: lineup_player_ids (text[] of
--                            player uuids) + lineup_key, start/end_game_secs (elapsed, 0-2400,
--                            to the second), start/end_action (live_events.action_number range),
--                            and that stint's box score for both sides (points, possessions, opp_*).
--   player_on_court_stints   one row per player per lineup stint (so a player's continuous spell is
--                            split every time a team-mate subs).
-- player_stints_v1 below merges those into one row per continuous spell, which is the "stints"
-- base table in the brief.
--
-- The site does the same maths in TypeScript (server/rotationScout.ts), which also handles what is
-- awkward in SQL (the "likely five", notes, matchups). These functions are for ad-hoc analysis, the
-- Ask assistant, and a later move of the heavy lifting into the database. Both were checked against
-- each other on Worcester Wolves (NBL D1 2026-27): see docs/rotation-scouting/README.md.

-- ---------------------------------------------------------------------------
-- Shot zone from court position (shot_chart.x/y: percent of a 28 m x 15 m FIBA court). The stats
-- worker stores every LiveStats shot there with its position; Scorers Table games too.
-- rim = restricted area (1.25 m), paint = rest of the lane, corner3 = a three within 3 m of the
-- baseline and out by the sideline. Shot type decides which side of the arc, as the scorer called
-- it. With no position, only a dunk, layup or tip-in gets a zone ('rim'). Same rules as shotZone()
-- in server/rotationScout.ts.
create or replace function public.rotation_shot_zone(p_shot_type text, p_sub_type text, p_x double precision, p_y double precision)
returns text
language sql
immutable
as $$
  with g as (
    select least(p_x, 100 - p_x) / 100 * 28 as from_baseline,
           abs(p_y - 50) / 100 * 15 as from_middle
  )
  select case
    when p_shot_type not in ('2pt', '3pt') then null
    when p_x is null or p_y is null then
      case when p_shot_type = '2pt'
            and lower(coalesce(p_sub_type, '')) in ('layup', 'drivinglayup', 'reverselayup', 'dunk', 'alleyoop', 'alleyoopdunk',
                                                    'tipindunk', 'tipinlayup', 'eurostep') then 'rim' end
    when p_shot_type = '3pt' then
      case when g.from_baseline <= 3.0 and g.from_middle >= 5.5 then 'corner3' else 'above3' end
    when sqrt(power(g.from_baseline - 1.575, 2) + power(g.from_middle, 2)) <= 1.25 then 'rim'
    when g.from_baseline <= 5.8 and g.from_middle <= 2.45 then 'paint'
    else 'mid'
  end
  from g
$$;

-- ---------------------------------------------------------------------------
-- One row per player per continuous spell on court (a spell ends at a quarter break).
create or replace view public.player_stints_v1
with (security_invoker = true)
as
with s as (
  select ls.game_key, ls.league_id, ls.team_id, x.player_id, x.player_name, ls.period,
         ls.start_game_secs, ls.end_game_secs
  from public.lineup_stints ls
  cross join lateral unnest(ls.lineup_player_ids, ls.lineup_names) as x(player_id, player_name)
  where ls.end_game_secs > ls.start_game_secs and x.player_id is not null
),
g as (
  select s.*,
         case when s.start_game_secs = lag(s.end_game_secs) over w and s.period = lag(s.period) over w then 0 else 1 end as brk
  from s
  window w as (partition by s.game_key, s.team_id, s.player_id order by s.start_game_secs, s.end_game_secs)
),
i as (
  select g.*, sum(g.brk) over (partition by g.game_key, g.team_id, g.player_id order by g.start_game_secs, g.end_game_secs) as grp
  from g
)
select game_key, league_id, team_id, player_id, max(player_name) as player_name,
       min(period) as quarter,
       min(start_game_secs) as time_on,
       max(end_game_secs) as time_off,
       max(end_game_secs) - min(start_game_secs) as seconds
from i
group by game_key, league_id, team_id, player_id, grp;

comment on view public.player_stints_v1 is
  'One row per player per continuous spell on court, merged from lineup_stints. time_on/time_off are elapsed game seconds (0-2400 regulation; overtime runs past 2400).';

-- ---------------------------------------------------------------------------
-- A team's last p_n games whose stints cover the full 40 minutes (within a minute), newest first.
create or replace function public.rotation_team_games(p_team_id uuid, p_league_ids uuid[], p_n int default 15)
returns table (game_key text, played_at timestamptz, regulation_secs int)
language sql
stable
as $$
  with t as (
    select ls.game_key,
           sum(greatest(0, least(ls.end_game_secs, 2400) - least(ls.start_game_secs, 2400)))::int as reg
    from public.lineup_stints ls
    where ls.team_id = p_team_id and ls.league_id = any(p_league_ids)
    group by ls.game_key
  )
  select t.game_key, gs.played_at, t.reg
  from t
  left join lateral (select max(s.matchtime) as played_at from public.game_schedule s where s.game_key = t.game_key) gs on true
  where abs(t.reg - 2400) <= 60
  order by gs.played_at desc nulls last, t.game_key desc
  limit greatest(1, p_n)
$$;

-- ---------------------------------------------------------------------------
-- Rotation profile: per player and 1-minute slot (0 = Q1 10:00-9:00 ... 39 = Q4 1:00-0:00), the
-- share of the slot on court over the team's last p_n games (on_share), and over the games the
-- player played only (on_share_when_playing). Overtime is left out.
create or replace function public.rotation_profile(p_team_id uuid, p_league_ids uuid[], p_n int default 15)
returns table (player_id text, player_name text, slot int, on_share numeric, on_share_when_playing numeric,
               games_played int, games_looked int)
language sql
stable
as $$
  with games as (select g.game_key from public.rotation_team_games(p_team_id, p_league_ids, p_n) g),
  looked as (select count(*)::int as n from games),
  s as (
    select ls.game_key, x.player_id, x.player_name,
           least(ls.start_game_secs, 2400) as st, least(ls.end_game_secs, 2400) as en
    from public.lineup_stints ls
    join games using (game_key)
    cross join lateral unnest(ls.lineup_player_ids, ls.lineup_names) as x(player_id, player_name)
    where ls.team_id = p_team_id and ls.end_game_secs > ls.start_game_secs and x.player_id is not null
  ),
  played as (
    select s.player_id, count(distinct s.game_key)::int as gp, mode() within group (order by s.player_name) as nm
    from s group by s.player_id
  ),
  slots as (select generate_series(0, 39) as slot),
  on_secs as (
    select s.player_id, sl.slot,
           sum(greatest(0, least(s.en, (sl.slot + 1) * 60) - greatest(s.st, sl.slot * 60))) as secs
    from s join slots sl on s.st < (sl.slot + 1) * 60 and s.en > sl.slot * 60
    group by s.player_id, sl.slot
  )
  select p.player_id, p.nm, sl.slot,
         round(coalesce(o.secs, 0) / 60.0 / greatest(1, (select n from looked)), 3),
         round(coalesce(o.secs, 0) / 60.0 / p.gp, 3),
         p.gp, (select n from looked)
  from played p
  cross join slots sl
  left join on_secs o on o.player_id = p.player_id and o.slot = sl.slot
  order by p.player_id, sl.slot
$$;

-- ---------------------------------------------------------------------------
-- Who is on court in a window [p_from_sec, p_to_sec) over a team's last p_n games: each player's
-- share of the window and of games (on 30s+).
create or replace function public.rotation_window_presence(p_team_id uuid, p_league_ids uuid[], p_from_sec int, p_to_sec int, p_n int default 15)
returns table (player_id text, player_name text, share numeric, game_share numeric, games_looked int)
language sql
stable
as $$
  with games as (select g.game_key from public.rotation_team_games(p_team_id, p_league_ids, p_n) g),
  looked as (select count(*)::int as n from games),
  s as (
    select ls.game_key, x.player_id, x.player_name,
           greatest(0, least(ls.end_game_secs, p_to_sec) - greatest(ls.start_game_secs, p_from_sec)) as secs
    from public.lineup_stints ls
    join games using (game_key)
    cross join lateral unnest(ls.lineup_player_ids, ls.lineup_names) as x(player_id, player_name)
    where ls.team_id = p_team_id and ls.end_game_secs > p_from_sec and ls.start_game_secs < p_to_sec
  ),
  per_game as (select s.player_id, s.game_key, sum(s.secs) as secs, max(s.player_name) as nm from s group by 1, 2)
  select pg.player_id, max(pg.nm),
         round(sum(pg.secs) / ((p_to_sec - p_from_sec)::numeric * greatest(1, (select n from looked))), 2),
         round(count(*) filter (where pg.secs >= 30)::numeric / greatest(1, (select n from looked)), 2),
         (select n from looked)
  from per_game pg
  group by pg.player_id
  order by 3 desc
$$;

-- ---------------------------------------------------------------------------
-- The exact five-player units on court in a window, most time first, with the games each was on
-- for 30s+ and the games it or a unit sharing four of its five was.
create or replace function public.rotation_window_lineups(p_team_id uuid, p_league_ids uuid[], p_from_sec int, p_to_sec int, p_n int default 15)
returns table (lineup_key text, player_ids text[], player_names text[], secs int, time_share numeric,
               games int, near_games int, games_looked int)
language sql
stable
as $$
  with games as (select g.game_key from public.rotation_team_games(p_team_id, p_league_ids, p_n) g),
  looked as (select count(*)::int as n from games),
  s as (
    select ls.game_key,
           (select array_agg(i order by i) from unnest(ls.lineup_player_ids) i) as ids,
           ls.lineup_player_ids, ls.lineup_names,
           greatest(0, least(ls.end_game_secs, p_to_sec) - greatest(ls.start_game_secs, p_from_sec)) as secs
    from public.lineup_stints ls
    join games using (game_key)
    where ls.team_id = p_team_id and ls.end_game_secs > p_from_sec and ls.start_game_secs < p_to_sec
      and cardinality(ls.lineup_player_ids) = 5
  ),
  per_game as (select s.game_key, s.ids, sum(s.secs) as secs from s group by 1, 2),
  units as (select s.ids, sum(s.secs)::int as secs from s group by s.ids),
  names as (
    select distinct on (k.id) k.id, k.nm
    from s cross join lateral unnest(s.lineup_player_ids, s.lineup_names) as k(id, nm)
  )
  select array_to_string(u.ids, '|'), u.ids,
         (select array_agg(n.nm order by n.id) from names n where n.id = any(u.ids)),
         u.secs,
         round(u.secs / ((p_to_sec - p_from_sec)::numeric * greatest(1, (select n from looked))), 3),
         (select count(*)::int from per_game pg where pg.ids = u.ids and pg.secs >= 30),
         (select count(*)::int from (
            select pg.game_key from per_game pg
            where (select count(*) from unnest(pg.ids) i where i = any(u.ids)) >= 4
            group by pg.game_key having sum(pg.secs) >= 30) ng),
         (select n from looked)
  from units u
  order by u.secs desc
$$;

-- ---------------------------------------------------------------------------
-- What a unit gives up over a team's last p_n games: every stint whose five shares at least
-- p_min_shared players with p_player_ids (5 = this exact five, 4 = it and near-identical units).
-- Shots (shot_chart) are matched to stints by action_number inside the stint's action range (the
-- TypeScript version also falls back to the clock for late scorer corrections).
create or replace function public.lineup_defense_profile(p_team_id uuid, p_league_ids uuid[], p_player_ids text[], p_n int default 15, p_min_shared int default 5)
returns table (stints int, games int, secs int, possessions int, points_allowed int, drtg numeric, opp_fga int,
               opp_efg numeric, opp_ft_rate numeric, opp_oreb_pct numeric, tov_pct numeric,
               rim_fga int, rim_fgm int, paint_fga int, paint_fgm int, mid_fga int, mid_fgm int,
               corner3_fga int, corner3_fgm int, above3_fga int, above3_fgm int)
language sql
stable
as $$
  with games as (select g.game_key from public.rotation_team_games(p_team_id, p_league_ids, p_n) g),
  st as (
    select ls.*
    from public.lineup_stints ls
    join games using (game_key)
    where ls.team_id = p_team_id
      and cardinality(ls.lineup_player_ids) = 5
      and (select count(*) from unnest(ls.lineup_player_ids) i where i = any(p_player_ids)) >= p_min_shared
  ),
  box as (
    select count(*)::int as stints, count(distinct st.game_key)::int as games,
           coalesce(sum(st.seconds_played), 0)::int as secs,
           coalesce(sum(st.possessions_against), 0)::int as poss,
           coalesce(sum(st.points_against), 0)::int as pts,
           coalesce(sum(st.opp_fg2_made), 0) as f2m, coalesce(sum(st.opp_fg2_attempted), 0) as f2a,
           coalesce(sum(st.opp_fg3_made), 0) as f3m, coalesce(sum(st.opp_fg3_attempted), 0) as f3a,
           coalesce(sum(st.opp_ft_attempted), 0) as fta, coalesce(sum(st.opp_oreb), 0) as oreb,
           coalesce(sum(st.dreb), 0) as dreb, coalesce(sum(st.opp_turnovers), 0) as tov
    from st
  ),
  shots as (
    select distinct on (c.id) public.rotation_shot_zone(c.shot_type, c.sub_type, c.x, c.y) as zone, c.success
    from st
    join public.shot_chart c
      on c.game_key = st.game_key
     and c.action_number between st.start_action and st.end_action
     and c.team_id is distinct from p_team_id
    order by c.id
  )
  select b.stints, b.games, b.secs, b.poss, b.pts,
         case when b.poss > 0 then round(100.0 * b.pts / b.poss, 1) end,
         (b.f2a + b.f3a)::int,
         case when b.f2a + b.f3a > 0 then round(100.0 * (b.f2m + 1.5 * b.f3m) / (b.f2a + b.f3a), 1) end,
         case when b.f2a + b.f3a > 0 then round(100.0 * b.fta / (b.f2a + b.f3a), 1) end,
         case when b.oreb + b.dreb > 0 then round(100.0 * b.oreb / (b.oreb + b.dreb), 1) end,
         case when b.poss > 0 then round(100.0 * b.tov / b.poss, 1) end,
         count(*) filter (where z.zone = 'rim')::int, count(*) filter (where z.zone = 'rim' and z.success)::int,
         count(*) filter (where z.zone = 'paint')::int, count(*) filter (where z.zone = 'paint' and z.success)::int,
         count(*) filter (where z.zone = 'mid')::int, count(*) filter (where z.zone = 'mid' and z.success)::int,
         count(*) filter (where z.zone = 'corner3')::int, count(*) filter (where z.zone = 'corner3' and z.success)::int,
         count(*) filter (where z.zone = 'above3')::int, count(*) filter (where z.zone = 'above3' and z.success)::int
  from box b
  left join shots z on true
  group by b.stints, b.games, b.secs, b.poss, b.pts, b.f2m, b.f2a, b.f3m, b.f3a, b.fta, b.oreb, b.dreb, b.tov
$$;

comment on function public.rotation_profile(uuid, uuid[], int) is 'Rotation scouting: per player, share of each minute on court over the team''s last N complete games.';
comment on function public.rotation_window_lineups(uuid, uuid[], int, int, int) is 'Rotation scouting: five-player units on court in a window of elapsed game seconds.';
comment on function public.lineup_defense_profile(uuid, uuid[], text[], int, int) is 'Rotation scouting: what a unit (or units sharing p_min_shared of its players) gives up.';
