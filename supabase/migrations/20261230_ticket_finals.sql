-- Finals to remind league followers about (server/ticketReminders.ts), added by
-- admins on /admin/finals. The fixture feed doesn't mark which game is the
-- final, and finals are at neutral venues, so the home club's ticket page
-- (club_ticket_links) isn't where they are sold.
--
-- league_key  the league follow key (client/src/lib/leagueKeys.ts), e.g.
--             'league:super-league-basketball' or 'league:super-league-basketball:women'
-- matchtime   UK wall-clock time labelled +00, as in game_schedule
--
-- Not applied yet: needs the owner's OK. Until it is, team reminders work and
-- there are no finals.
create table if not exists public.ticket_finals (
  id uuid primary key default gen_random_uuid(),
  league_key text not null check (league_key ~ '^(league|competition):' and length(league_key) <= 200),
  name text not null check (length(name) between 3 and 40),
  matchtime timestamptz not null,
  venue text check (length(venue) between 2 and 80),
  url text not null check (url ~ '^https://[^\s]+$' and length(url) <= 1000),
  created_at timestamptz not null default now()
);

create index if not exists ticket_finals_matchtime_idx on public.ticket_finals (matchtime);

alter table public.ticket_finals enable row level security;

revoke all on public.ticket_finals from anon, authenticated;
grant select on public.ticket_finals to anon, authenticated;
grant insert, delete on public.ticket_finals to authenticated;

drop policy if exists ticket_finals_public_select on public.ticket_finals;
create policy ticket_finals_public_select on public.ticket_finals
  for select to anon, authenticated using (true);

drop policy if exists ticket_finals_admin_insert on public.ticket_finals;
create policy ticket_finals_admin_insert on public.ticket_finals
  for insert to authenticated with check ((select public.is_app_admin()));

drop policy if exists ticket_finals_admin_delete on public.ticket_finals;
create policy ticket_finals_admin_delete on public.ticket_finals
  for delete to authenticated using ((select public.is_app_admin()));
