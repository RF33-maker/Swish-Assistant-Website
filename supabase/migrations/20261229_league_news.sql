-- League news from outside sources (RSS)
--
-- Headlines from the leagues' own sites and Hoopsfix, collected by
-- server/leagueNews.ts every half hour. Only the headline, a short summary
-- and the link are kept: readers go to the publisher for the story.
--
-- Kept apart from news_articles on purpose. Those are our own articles, with
-- a page each and a place in the sitemap; these are someone else's.
--
-- Written only by the site's server (service role). Everything here is new;
-- no existing table changes.

create table if not exists public.league_news_sources (
  -- A key from LEAGUE_NEWS_SOURCES in shared/leagueNews.ts.
  source text primary key check (char_length(source) between 1 and 40),
  -- Off: not collected, and its stories disappear from the site at once.
  enabled boolean not null default true,
  last_checked_at timestamptz,
  last_ok_at timestamptz,
  last_error text
);

create table if not exists public.league_news (
  id uuid primary key default gen_random_uuid(),
  source text not null references public.league_news_sources(source) on delete cascade,
  -- The publisher's own id for the story, so an edited headline updates its row.
  guid text not null check (char_length(guid) between 1 and 500),
  url text not null check (url ~* '^https?://' and char_length(url) <= 1000),
  title text not null check (char_length(title) between 1 and 300),
  summary text check (char_length(summary) <= 300),
  published_at timestamptz not null,
  -- The league as people follow it: "league:super-league-basketball:women". Null for general news.
  league_key text,
  -- The competition the clubs were matched in, for their logos.
  league_id uuid,
  -- The clubs it's about ("London Lions Women" for a women's side).
  teams text[] not null default '{}',
  -- The one club it's mainly about, when there is one.
  lead_team text,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (source, guid)
);

create index if not exists league_news_published on public.league_news (published_at desc) where not hidden;

insert into public.league_news_sources (source)
values ('slb-men'), ('slb-women'), ('enbl'), ('hoopsfix')
on conflict do nothing;

alter table public.league_news_sources enable row level security;
alter table public.league_news enable row level security;

revoke all on public.league_news_sources, public.league_news from anon, authenticated;
-- Whether a source is on is all the browser needs; the error text stays with the server.
grant select (source, enabled) on public.league_news_sources to anon, authenticated;
grant select on public.league_news to anon, authenticated;

drop policy if exists league_news_sources_read on public.league_news_sources;
create policy league_news_sources_read on public.league_news_sources
  for select to anon, authenticated using (true);

-- Everyone reads stories that aren't hidden, from sources that are on.
drop policy if exists league_news_read on public.league_news;
create policy league_news_read on public.league_news
  for select to anon, authenticated using (
    not hidden
    and source in (select s.source from public.league_news_sources s where s.enabled)
  );
