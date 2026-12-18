-- Pick'em: a submitted pick is final. People can add picks until tip-off, but
-- can't change or take one back. Backend work (no signed-in user) and a game
-- removed from the schedule still pass through, as before.
create or replace function public.pickem_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
begin
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from game_schedule s where s.game_key = old.game_key) then
    return old;
  end if;

  if tg_op <> 'INSERT' then
    raise exception 'Submitted picks are final' using errcode = 'P0001';
  end if;

  select gs.matchtime, gs.league_id, gs.status into g
  from game_schedule gs
  join competitions c on c.league_id = gs.league_id and c.is_public
  where gs.game_key = new.game_key;

  -- matchtime holds the UK wall-clock time (see scores), so read it as London time.
  if not found or g.matchtime is null
     or ((g.matchtime at time zone 'UTC') at time zone 'Europe/London') <= now()
     or g.status in ('live', 'final') then
    raise exception 'Picks for this game are locked' using errcode = 'P0001';
  end if;

  new.league_id := g.league_id;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.pickem_lock() from public, anon, authenticated;
