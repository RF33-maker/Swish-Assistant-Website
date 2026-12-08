-- Notifications: what each signed-in user wants to hear about, chosen on the
-- app's Notifications screen (/notifications). One row per user, so it follows
-- them across devices. No row means the defaults below.
--
-- Each alert (full time, half time, 20 points, close finish...) can be on for
-- two scopes, kept as separate lists of alert keys:
--
--   following    the teams and players they follow (public.user_follows);
--                a team covers everyone on it
--   leagues      every game in the leagues listed in league_keys
--   league_keys  which leagues get that whole-league coverage, by the same
--                keys league follows use ('league:<brand>',
--                'league:<brand>:women', 'competition:<slug>')
--   enabled      false pauses everything without losing the picks
--
-- The alert keys, and which are free or Swish+, live in
-- shared/notificationAlerts.ts. Whoever sends notifications checks Swish+
-- (user_entitlements, or an admin or coach role) at send time and skips
-- Swish+ alerts for anyone without it, so a lapsed plan needs no change here
-- and the picks come back if they rejoin.
--
-- Users read and write their own row with their own key, like user_follows.

create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  following text[] not null default '{final,halftime,top_performer,double_double}',
  leagues text[] not null default '{final}',
  league_keys text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.notification_settings enable row level security;

create policy "Users read their own notification settings" on public.notification_settings
  for select using (auth.uid() = user_id);

create policy "Users add their own notification settings" on public.notification_settings
  for insert with check (auth.uid() = user_id);

create policy "Users change their own notification settings" on public.notification_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

comment on table public.notification_settings is 'Which alerts each user wants, for who they follow and for whole leagues. Keys and tiers in shared/notificationAlerts.ts; Swish+ is checked when sending.';
