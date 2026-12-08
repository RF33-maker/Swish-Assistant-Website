-- Push: one row per phone that has allowed notifications, so the sender knows
-- where to deliver a user's alerts (which alerts: public.notification_settings).
--
-- token        the APNs device token, as hex. One phone, one token, so it is
--              the key: when someone else signs in on that phone the row moves
--              to them, and the last person stops getting alerts there.
-- platform     'ios' today; 'android' when that app exists.
-- environment  'development' for builds run from Xcode, 'production' for
--              TestFlight and the App Store. Apple keeps two push services and
--              a token only works on its own one.
--
-- The app writes through the two functions below, not the table, so a token
-- can change hands between accounts. Signing out removes the phone's row
-- (unregister works without a session: holding the token is proof enough).
-- Users can read their own rows; only the sender's service key reads them all.

create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default 'ios' check (platform in ('ios', 'android')),
  environment text not null default 'production' check (environment in ('development', 'production')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

create policy "Users read their own push tokens" on public.push_tokens
  for select using (auth.uid() = user_id);

create or replace function public.register_push_token(p_token text, p_platform text default 'ios', p_environment text default 'production')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to turn on notifications';
  end if;
  insert into public.push_tokens (token, user_id, platform, environment)
  values (p_token, auth.uid(), p_platform, p_environment)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        environment = excluded.environment,
        last_seen_at = now();
end;
$$;

create or replace function public.unregister_push_token(p_token text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_tokens where token = p_token;
$$;

revoke all on function public.register_push_token(text, text, text) from public;
-- Supabase also grants new functions to anon directly; signed-out callers have no account to tie a phone to.
revoke execute on function public.register_push_token(text, text, text) from anon;
revoke all on function public.unregister_push_token(text) from public;
grant execute on function public.register_push_token(text, text, text) to authenticated;
grant execute on function public.unregister_push_token(text) to anon, authenticated;

comment on table public.push_tokens is 'Phones that allowed notifications, one row per APNs token. Written via register_push_token / unregister_push_token; read by the alert sender.';

-- What the alert sender has already sent, one row per person per moment, so a
-- moment never reaches someone twice: not when the sender runs again a minute
-- later, not when a game is re-parsed, not when they qualify through both a
-- follow and a league. event_key names the moment, e.g. "final:2953307" or
-- "points_30:2953307:<player_id>". Only the sender's service key touches it.
create table if not exists public.push_alert_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_key text not null,
  alert_key text not null,
  game_key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, event_key)
);

create index if not exists push_alert_log_sent_at_idx on public.push_alert_log (sent_at);

alter table public.push_alert_log enable row level security;

comment on table public.push_alert_log is 'Alerts already sent, one row per user per moment; written by the alert sender (server/pushAlerts.ts) before it delivers.';
