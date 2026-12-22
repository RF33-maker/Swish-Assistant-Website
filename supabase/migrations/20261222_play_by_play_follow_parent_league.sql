-- NOT YET APPLIED.
--
-- Play-by-play (live_events) is readable when its competition is marked public.
-- Shot charts and players also count a competition as public when any league
-- above it is public. This gives play-by-play the same rule, so a hidden feed
-- competition under a public parent no longer shows a box score and shot chart
-- with no play-by-play.
--
-- Preventive: on 2026-12-22 no hidden competition had a parent, and both rules
-- gave the same 249 public competitions, so nothing changes for visitors today.
-- It matters the next time the live feed creates a hidden child competition.
--
-- Uses publicly_visible_league_ids() from 20261219_fast_public_league_policies.sql.
-- The owner policy on live_events is not touched.

begin;
set local lock_timeout = '5s';

alter policy live_events_public_select on public.live_events
  using (
    league_id in (select public.publicly_visible_league_ids())
    or exists (
      select 1
      from public.game_schedule gs
      where gs.game_key = live_events.game_key
        and gs.league_id in (select public.publicly_visible_league_ids())
    )
  );

commit;

-- To undo:
--   alter policy live_events_public_select on public.live_events
--     using (
--       (league_id is not null and exists (select 1 from public.competitions l
--         where l.league_id = live_events.league_id and l.is_public = true))
--       or (game_key is not null and exists (select 1 from public.game_schedule gs
--         join public.competitions l on l.league_id = gs.league_id
--         where gs.game_key = live_events.game_key and l.is_public = true)));
