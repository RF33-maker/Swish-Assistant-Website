-- The app's feed ranks a big game against every game on record: the highest
-- points, rebounds or assists at or above a bar. Without these indexes each
-- check read the whole table, and some timed out on 2026-12-12.
-- Already live: built that evening with CREATE INDEX CONCURRENTLY, so this does
-- nothing there and only matters for a rebuilt database.
create index if not exists idx_player_stats_spoints
  on public.player_stats (spoints);
create index if not exists idx_player_stats_sreboundstotal
  on public.player_stats (sreboundstotal);
create index if not exists idx_player_stats_sassists
  on public.player_stats (sassists);
