-- Assigning league admins. The creator of a competition (competitions.user_id /
-- created_by) is its first admin; more are rows in competition_managers
-- (20261029_competition_managers.sql). Accounts can't be looked up by email from
-- the browser, so these two functions do it for someone who already runs the
-- competition. Removing an admin is a plain delete, covered by that table's policy.
-- The creator has no row there, so can't be removed.

create or replace function public.competition_admins(p_league_id uuid)
returns table (user_id uuid, email text, role text, added_at timestamptz)
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public.can_manage_competition(p_league_id) then
    raise exception 'You are not an admin of this league' using errcode = '42501';
  end if;

  return query
  with recursive up as (
    select c.league_id, c.parent_league_id, c.user_id, c.created_by, 0 as depth
    from public.competitions c
    where c.league_id = p_league_id
    union
    select c.league_id, c.parent_league_id, c.user_id, c.created_by, up.depth + 1
    from public.competitions c
    join up on c.league_id = up.parent_league_id
    where up.depth < 5
  ),
  people as (
    -- rank: 1 creator, 2 added here, 3 from the season this one sits under.
    select o.uid, case when up.depth = 0 then 1 else 3 end as rank, null::timestamptz as added
    from up cross join lateral (values (up.user_id), (up.created_by)) as o(uid)
    where o.uid is not null
    union all
    select m.user_id, case when up.depth = 0 then 2 else 3 end, m.created_at
    from up join public.competition_managers m on m.league_id = up.league_id
  ),
  best as (
    select distinct on (p.uid) p.uid, p.rank, p.added from people p order by p.uid, p.rank
  )
  select b.uid,
         u.email::text,
         case b.rank when 1 then 'creator' when 2 then 'admin' else 'season' end,
         b.added
  from best b
  join auth.users u on u.id = b.uid
  order by b.rank, b.added nulls first, u.email;
end;
$$;

create or replace function public.add_competition_admin(p_league_id uuid, p_email text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user uuid;
begin
  if not public.can_manage_competition(p_league_id) then
    raise exception 'You are not an admin of this league' using errcode = '42501';
  end if;

  -- Confirmed addresses only: anyone can sign up with an address that isn't theirs.
  select u.id into v_user
  from auth.users u
  where lower(u.email) = lower(btrim(p_email)) and u.email_confirmed_at is not null
  limit 1;

  if v_user is null then
    return 'no_account';
  end if;

  if exists (
    select 1 from public.competitions c
    where c.league_id = p_league_id and (c.user_id = v_user or c.created_by = v_user)
  ) then
    return 'already';
  end if;

  insert into public.competition_managers (league_id, user_id, added_by)
  values (p_league_id, v_user, auth.uid())
  on conflict do nothing;

  return case when found then 'added' else 'already' end;
end;
$$;

revoke all on function public.competition_admins(uuid) from public, anon;
revoke all on function public.add_competition_admin(uuid, text) from public, anon;
grant execute on function public.competition_admins(uuid) to authenticated;
grant execute on function public.add_competition_admin(uuid, text) to authenticated;
