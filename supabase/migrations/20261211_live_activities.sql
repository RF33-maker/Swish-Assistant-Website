-- Live Activities: one game's score on an iPhone's lock screen and in the
-- Dynamic Island ("Follow live" on the app's game screen).
--
-- The app starts the activity and saves its push token here through
-- register_live_activity. The cron (server/liveActivities.ts) sends each
-- changed score to the game's tokens, then ends them at full time.
--
-- token        the activity's own APNs push token (hex); a new one per activity
-- game_key     the game it follows
-- user_id      who started it, when signed in (following live needs no account)
-- environment  'development' for Xcode builds, 'production' for TestFlight / App Store
-- last_state   the last state sent, so an unchanged minute sends nothing
-- ended_at     set at full time, or when Apple says the token is gone

create table if not exists public.live_activities (
  token text primary key,
  game_key text not null,
  user_id uuid references auth.users (id) on delete cascade,
  environment text not null default 'production' check (environment in ('development', 'production')),
  created_at timestamptz not null default now(),
  last_state text,
  last_sent_at timestamptz,
  ended_at timestamptz
);

create index if not exists live_activities_open_idx on public.live_activities (game_key) where ended_at is null;

-- No policies: only the server's service key reads or writes the table.
alter table public.live_activities enable row level security;

create or replace function public.register_live_activity(p_token text, p_game_key text, p_environment text default 'production')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_token, '') = '' or coalesce(p_game_key, '') = '' then
    raise exception 'A token and a game are needed';
  end if;
  insert into public.live_activities (token, game_key, user_id, environment)
  values (p_token, p_game_key, auth.uid(), coalesce(p_environment, 'production'))
  on conflict (token) do update
    set game_key = excluded.game_key,
        user_id = coalesce(excluded.user_id, live_activities.user_id),
        environment = excluded.environment,
        last_state = null,
        ended_at = null;
end;
$$;

revoke all on function public.register_live_activity(text, text, text) from public;
grant execute on function public.register_live_activity(text, text, text) to anon, authenticated;

comment on table public.live_activities is 'Game Live Activities on phones, one row per activity push token. Written via register_live_activity; read and updated by the Live Activity sender.';
