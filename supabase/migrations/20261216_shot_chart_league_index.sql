-- Ask Swish reads a competition's shots with "league_id = x order by id",
-- paged 1,000 at a time. shot_chart (1.2M rows) had no league index, so each
-- page was a full table scan (~0.7s; 13s for one SLB season).
-- Applied live on 2026-12-16 with CREATE INDEX CONCURRENTLY; this file keeps
-- other environments in step and is a no-op where the index exists.
create index if not exists idx_shot_chart_league_id_id on public.shot_chart using btree (league_id, id);
