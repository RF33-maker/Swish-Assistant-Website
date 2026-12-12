-- The search index summary reads every box score, so rebuild it hourly rather
-- than every fifteen minutes: each server keeps its copy for an hour anyway.
-- Twenty past keeps it clear of the jobs that start on the hour and half hour.
-- Already live since 2026-12-12; running this again changes nothing.
select cron.schedule('seo-index-snapshot', '20 * * * *', $$select public.refresh_seo_index_snapshot()$$);
