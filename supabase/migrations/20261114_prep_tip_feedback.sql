-- Swish+ Pro for players: what players make of the "What you can do" cues in
-- their Wednesday prep. One vote per person, prep item, player (or the team)
-- and cue: Useful (1) or Not for me (-1); taking a vote back deletes the row.
--
-- The cue's text, its key (what it answers: 's:threePct', 'w:tovPg', 'topZone',
-- 'team:orebPct') and who wrote it are copied from the inbox item when the vote
-- is cast, so the record stays readable if the item's wording ever changes.
-- Votes on test items are kept apart (is_test) so they never count.
--
-- Only the server reads and writes it (service role, through /api/prep/feedback),
-- so row level security is on with no policies.

create table if not exists public.prep_tip_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null references public.inbox_items(id) on delete cascade,
  game_key text not null,
  league_id text,
  opponent text not null,
  -- The opponent's player the cue is about, as named in the prep, or 'team'.
  subject text not null,
  tip_key text not null,
  tip_text text not null,
  tips_by text not null check (tips_by in ('phrasebook', 'ai')),
  vote smallint not null check (vote in (-1, 1)),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists prep_tip_feedback_one_vote
  on public.prep_tip_feedback (user_id, item_id, subject, tip_key);
create index if not exists prep_tip_feedback_by_key
  on public.prep_tip_feedback (tip_key) where not is_test;
create index if not exists prep_tip_feedback_by_user
  on public.prep_tip_feedback (user_id, created_at desc);

alter table public.prep_tip_feedback enable row level security;
revoke all on public.prep_tip_feedback from anon, authenticated;
