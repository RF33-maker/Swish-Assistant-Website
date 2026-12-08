-- The app's Scores calendar in one request (client/src/lib/dayScores.ts).
-- It used to list every public competition, then send all ~250 ids back to
-- read the schedule, then read the scores: three trips one after another.
-- This returns a span of days (the app asks for a week, at most ~70 games)
-- with each game's score and its competition's name, slug and logo, under
-- the same rules: public competitions only, REBA left out. Live and final are
-- still decided in the app from the schedule's status. Runs as the caller, so
-- the tables' own read rules still apply.
create or replace function public.scores_games(p_from date, p_to date)
returns table (
  game_key text,
  league_id uuid,
  matchtime timestamptz,
  hometeam text,
  awayteam text,
  status text,
  home_score integer,
  away_score integer,
  league_name text,
  league_slug text,
  logo_url text,
  league_order integer
)
language sql
stable
set search_path = public
as $$
  select gs.game_key, gs.league_id, gs.matchtime, gs.hometeam, gs.awayteam, gs.status,
         sc.home_score, sc.away_score,
         c.name, c.slug, coalesce(nullif(c.logo_url, ''), l.logo_url), c.trending_position::integer
  from game_schedule gs
  join competitions c
    on c.league_id = gs.league_id
   and c.is_public and c.name is not null and c.slug is not null and c.name !~* 'reba'
  left join leagues l on l.id = c.competition_id
  left join lateral (
    select max(ts.tot_spoints) filter (where ts.side = '1') as home_score,
           max(ts.tot_spoints) filter (where ts.side = '2') as away_score
    from team_stats ts
    where ts.game_key = gs.game_key
  ) sc on true
  where gs.matchtime >= (p_from::timestamp at time zone 'UTC')
    and gs.matchtime < (p_to::timestamp at time zone 'UTC')
    and p_to - p_from between 1 and 14
    and gs.game_key is not null and gs.hometeam is not null and gs.awayteam is not null
  order by gs.matchtime
  limit 600;
$$;

grant execute on function public.scores_games(date, date) to anon, authenticated;
