-- Applied to the live database on 2026-12-22.
--
-- 1. The views in `public` run with their owner's rights, and visitors and signed-in
--    users held write rights on them, so anyone with the public key could change
--    fixtures, REBA stats and competitions through them. Reading is unchanged.
-- 2. Any signed-in user could add player_stats rows to any competition. Now only an
--    admin or someone who manages the competition can.
--
-- The importer uses the service key, so neither change applies to it.
--
-- A view created later gets write rights again by default: revoke them when adding one.
--
-- Undo (reopens both holes):
--   grant insert, update, delete, truncate on public.<view> to anon, authenticated;
--   alter policy "League owner can insert player stats" on public.player_stats
--     with check (user_id = auth.uid());

do $$
declare v record;
begin
  for v in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v','m') loop
    execute format('revoke insert, update, delete, truncate on public.%I from public, anon, authenticated', v.relname);
  end loop;
end $$;

alter policy "League owner can insert player stats" on public.player_stats
  with check (
    user_id = (select auth.uid())
    and public.can_manage_competition(league_id)
    and (parent_league_id is null or public.can_manage_competition(parent_league_id))
  );
