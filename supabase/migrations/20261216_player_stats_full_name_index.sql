-- The app's feed looks up a player's past games by name. Without this index each
-- lookup read the whole table, which stalled the site and logins on 2026-12-12.
-- Already live: built that evening with CREATE INDEX CONCURRENTLY, so this does
-- nothing there and only matters for a rebuilt database.
create index if not exists idx_player_stats_full_name
  on public.player_stats (full_name);
