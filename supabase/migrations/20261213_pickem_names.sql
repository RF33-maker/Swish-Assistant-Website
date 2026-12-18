-- Pick'em leaderboard names: each row shows the picker's name as "First L."
-- from their profile name, else the name given at sign-up, else nothing (the
-- app shows "Picker"). Never an email or a user id.
drop function if exists public.pickem_table(uuid[], timestamptz, timestamptz);

create function public.pickem_table(
  p_league_ids uuid[],
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (rank integer, correct integer, settled integer, fewer integer, pickers integer, is_me boolean, name text)
language sql
stable
security definer
set search_path = public
as $$
  with games as (
    select gs.game_key,
           max(ts.tot_spoints) filter (where ts.side = '1') as h,
           max(ts.tot_spoints) filter (where ts.side = '2') as a
    from game_schedule gs
    join team_stats ts on ts.game_key = gs.game_key
    where gs.league_id = any(p_league_ids)
      and cardinality(p_league_ids) <= 20
      and gs.status = 'final'
      and (p_from is null or gs.matchtime >= p_from)
      and (p_to is null or gs.matchtime < p_to)
      and not exists (select 1 from team_stats f where f.game_key = gs.game_key and f.source_type = 'forfeit')
    group by gs.game_key
  ),
  results as (
    select game_key, case when h > a then 'home' when a > h then 'away' end as winner
    from games
    where h is not null and a is not null and h <> a
  ),
  per_user as (
    select p.user_id,
           (count(*) filter (where p.pick = r.winner))::integer as correct,
           count(*)::integer as settled
    from pickem_picks p
    join results r on r.game_key = p.game_key
    group by p.user_id
  ),
  ranked as (
    select user_id, correct, settled,
           (rank() over (order by correct desc))::integer as rank,
           (count(*) over ())::integer as pickers,
           (count(*) over (order by correct desc range between unbounded preceding and current row))::integer as at_least
    from per_user
  ),
  shown as (
    select * from ranked where rank <= 10 or user_id = auth.uid()
  ),
  named as (
    select s.*,
           nullif(regexp_replace(trim(coalesce(nullif(trim(pr.name), ''), u.raw_user_meta_data->>'full_name', '')), '\s+', ' ', 'g'), '') as full_name
    from shown s
    left join profiles pr on pr.id = s.user_id
    left join auth.users u on u.id = s.user_id
  )
  select rank, correct, settled, pickers - at_least, pickers, user_id = auth.uid(),
         case
           when full_name is null or full_name like '%@%' then null
           when position(' ' in full_name) = 0 then full_name
           else split_part(full_name, ' ', 1) || ' ' || upper(left(regexp_replace(full_name, '^.* ', ''), 1)) || '.'
         end
  from named
  order by rank, (user_id = auth.uid()) desc
  limit 20;
$$;

revoke all on function public.pickem_table(uuid[], timestamptz, timestamptz) from public;
grant execute on function public.pickem_table(uuid[], timestamptz, timestamptz) to anon, authenticated;
