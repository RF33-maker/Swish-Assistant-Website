-- Notifications: how much each signed-in user wants to hear about the teams
-- and players they follow (public.user_follows). One row per user, chosen on
-- the app's Notifications screen (/notifications), so it follows them across
-- devices. No row means the defaults below.
--
--   level      'off'       nothing
--              'scores'    final scores for who they follow (free)
--              'in_depth'  scores plus the Swish+ extras in `in_depth`
--   tip_off    also when a followed team's game starts (free)
--   leagues    also every final score in the leagues they follow, not just
--              their teams and players (free)
--   in_depth   which Swish+ extras they want, by key; the keys are fixed in
--              client/src/lib/notificationSettings.ts
--
-- Whoever sends notifications checks Swish+ (user_entitlements, or an admin or
-- coach role) at send time: a row saying 'in_depth' from someone without
-- Swish+ is sent as 'scores'. So a lapsed plan needs no change here, and the
-- choice comes back if they rejoin.
--
-- Users read and write their own row with their own key, like user_follows.

create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  level text not null default 'scores' check (level in ('off', 'scores', 'in_depth')),
  tip_off boolean not null default false,
  leagues boolean not null default false,
  in_depth text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.notification_settings enable row level security;

create policy "Users read their own notification settings" on public.notification_settings
  for select using (auth.uid() = user_id);

create policy "Users add their own notification settings" on public.notification_settings
  for insert with check (auth.uid() = user_id);

create policy "Users change their own notification settings" on public.notification_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

comment on table public.notification_settings is 'How much each user is notified about who they follow: off, scores (free) or in-depth (Swish+). Swish+ is checked when sending.';
