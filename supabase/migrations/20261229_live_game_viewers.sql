-- How many people are watching a live game right now ("128 watching" in the app).
--
-- Every open live game, in the app and on the website, calls watch_game every
-- 30 seconds. A viewer counts while their last call is under 75 seconds old,
-- so one missed call doesn't drop them and leaving clears them within about a
-- minute (client/src/lib/gameViewers.ts).
--
-- viewer_id is a random id made afresh each time the app or page is opened. It
-- isn't linked to an account or kept on the device, and rows last about an hour.
--
-- Safe to run again.

create table if not exists public.live_game_viewers (
  game_key text not null,
  viewer_id uuid not null,
  seen_at timestamptz not null default now(),
  primary key (game_key, viewer_id)
);

-- No policies: only the functions below touch the table.
alter table public.live_game_viewers enable row level security;
revoke all on table public.live_game_viewers from anon, authenticated;

-- "I'm watching this game": records the viewer and returns how many there are.
-- Only games around now are recorded, so made-up keys can't fill the table.
create or replace function public.watch_game(p_game_key text, p_viewer_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_viewer_id is not null and exists (
    select 1 from public.game_schedule s
    where s.game_key = p_game_key
      and s.matchtime between now() - interval '1 day' and now() + interval '1 day'
  ) then
    insert into public.live_game_viewers as v (game_key, viewer_id)
    values (p_game_key, p_viewer_id)
    on conflict (game_key, viewer_id) do update set seen_at = now();
  end if;

  return (
    select count(*)::integer from public.live_game_viewers v
    where v.game_key = p_game_key and v.seen_at > now() - interval '75 seconds'
  );
end;
$$;

-- The counts for a list of games, without joining any of them (the Scores tab).
create or replace function public.game_viewer_counts(p_game_keys text[])
returns table (game_key text, viewers integer)
language sql
stable
security definer
set search_path = ''
as $$
  select v.game_key, count(*)::integer
  from public.live_game_viewers v
  where v.game_key = any (p_game_keys[1:100])
    and v.seen_at > now() - interval '75 seconds'
  group by v.game_key;
$$;

revoke all on function public.watch_game(text, uuid) from public;
revoke all on function public.game_viewer_counts(text[]) from public;
grant execute on function public.watch_game(text, uuid) to anon, authenticated;
grant execute on function public.game_viewer_counts(text[]) to anon, authenticated;

select cron.schedule(
  'live-game-viewers-cleanup',
  '50 * * * *',
  $$delete from public.live_game_viewers where seen_at < now() - interval '1 hour'$$
);

comment on table public.live_game_viewers is
  'Who has a live game open right now, by random per-visit id (no account). Written via watch_game, read via game_viewer_counts; rows over an hour old are deleted hourly.';
