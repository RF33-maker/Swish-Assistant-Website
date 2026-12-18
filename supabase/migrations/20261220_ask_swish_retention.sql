-- Ask Swish retention (docs/ai/ask-swish-responsible-ai.md, action 7.2).
--
-- ask_swish_questions is the usage record: account id, time, tier, model and
-- token counts, never the question text. It serves quotas (up to a month) and
-- security or abuse investigation, for which the NCSC recommends keeping logs
-- at least 6 months. After 6 months a row has no purpose left, so it goes.
--
-- Runs nightly at 03:40 UTC, clear of the jobs on the hour and the
-- hourly search index refresh at twenty past. Safe to run again: the index
-- is "if not exists" and cron.schedule replaces a job with the same name.

-- Lets the nightly delete find old rows without reading the whole table.
create index if not exists ask_swish_questions_asked_at on public.ask_swish_questions (asked_at);

select cron.schedule(
  'ask-swish-questions-retention',
  '40 3 * * *',
  $$delete from public.ask_swish_questions where asked_at < now() - interval '6 months'$$
);

comment on table public.ask_swish_questions is
  'Ask Swish usage record: quota windows and token spend per answer, no question text. Server-only. Rows older than 6 months are deleted nightly by the ask-swish-questions-retention cron job.';
