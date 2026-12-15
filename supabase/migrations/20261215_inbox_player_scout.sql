-- The individual scouting report (Swish+ Pro for players) lands in the inbox
-- the day before each game, as kind 'player_scout' (server/prep/playerReportRoutes.ts).
-- Until this is applied, delivering one fails on the kind check; nothing else changes.
--
-- The push that goes with it uses push_alert_log as it is: event_key
-- 'player_scout:<game_key>', alert_key 'player_scout'. No new table.
--
-- Applied to the live database on 2026-12-15 (with the user's OK).

alter table public.inbox_items drop constraint if exists inbox_items_kind_check;
alter table public.inbox_items add constraint inbox_items_kind_check check (kind in ('prep', 'player_scout'));
