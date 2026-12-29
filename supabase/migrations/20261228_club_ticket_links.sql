-- One ticket page per club side, shown on the team schedule and the game
-- preview for that side's home games. `club_key` is teamClubKey() from
-- shared/teamIdentity.ts, so it holds across competitions and seasons and
-- keeps a club's men's and women's sides apart.
create table if not exists public.club_ticket_links (
  club_key text primary key check (length(club_key) between 3 and 200),
  club_name text not null check (length(club_name) between 2 and 200),
  url text not null check (url ~ '^https://[^\s]+$' and length(url) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

-- Who and when are stamped here, not sent by the page: the page has no read
-- right on them, which an upsert would need.
create or replace function public.stamp_club_ticket_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists stamp_club_ticket_link on public.club_ticket_links;
create trigger stamp_club_ticket_link before insert or update on public.club_ticket_links
  for each row execute function public.stamp_club_ticket_link();

alter table public.club_ticket_links enable row level security;

-- Ticket pages are public; who set them is not.
revoke all on public.club_ticket_links from anon, authenticated;
grant select (club_key, club_name, url) on public.club_ticket_links to anon, authenticated;
grant insert, update, delete on public.club_ticket_links to authenticated;

drop policy if exists club_ticket_links_public_select on public.club_ticket_links;
create policy club_ticket_links_public_select on public.club_ticket_links
  for select to anon, authenticated using (true);

drop policy if exists club_ticket_links_admin_insert on public.club_ticket_links;
create policy club_ticket_links_admin_insert on public.club_ticket_links
  for insert to authenticated with check ((select public.is_app_admin()));

drop policy if exists club_ticket_links_admin_update on public.club_ticket_links;
create policy club_ticket_links_admin_update on public.club_ticket_links
  for update to authenticated using ((select public.is_app_admin())) with check ((select public.is_app_admin()));

drop policy if exists club_ticket_links_admin_delete on public.club_ticket_links;
create policy club_ticket_links_admin_delete on public.club_ticket_links
  for delete to authenticated using ((select public.is_app_admin()));
