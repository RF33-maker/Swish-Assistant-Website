/**
 * League news from outside sources.
 *
 * Reads the RSS feeds listed in shared/leagueNews.ts and keeps each story's
 * headline, a short summary and its link in public.league_news. Stories go
 * live by themselves; admins can hide one, or turn a whole source off, on
 * /admin/league-news. A site that refuses us is left alone until the next
 * run and shown as failing there: no retries, no other way in.
 */

import { timingSafeEqual } from "crypto";
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";
import { parseNewsFeed, tagStory, type NewsTeam, type TaggedStory } from "./leagueNewsFeed";
import { LEAGUE_NEWS_SOURCES, NEWS_LEAGUES, type NewsSource } from "../shared/leagueNews";

const USER_AGENT = "rss-news-reader/1.0";
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_FEED_BYTES = 4 * 1024 * 1024;
/** How far behind a league's newest game a club can last have played and still be one of its clubs. */
const SEASON_MS = 150 * 24 * 60 * 60 * 1000;

type Deps = { requireAdmin: (req: Request, res: Response) => Promise<string | null> };

export type NewsRefreshResult = { source: string; stories: number; error?: string };

/** The clubs in each league we have news for, from its latest games. */
async function loadTeams(): Promise<NewsTeam[]> {
  const [{ data: brands, error: brandError }, { data: comps, error: compError }] = await Promise.all([
    supabaseAdmin.from("leagues").select("id, slug"),
    supabaseAdmin.from("competitions").select("league_id, competition_id, gender").eq("is_public", true).not("competition_id", "is", null),
  ]);
  if (brandError || compError) throw new Error((brandError ?? compError)!.message);

  const perLeague = await Promise.all(Object.values(NEWS_LEAGUES).map(async (league) => {
    const brandId = brands?.find((b) => b.slug === league.brand)?.id;
    const ids = (comps ?? [])
      .filter((c) => c.competition_id === brandId && /^women/i.test(c.gender ?? "") === (league.gender === "Women"))
      .map((c) => c.league_id);
    if (!brandId || !ids.length) return [];
    const { data: games, error } = await supabaseAdmin
      .from("game_schedule")
      .select("league_id, hometeam, awayteam, matchtime")
      .in("league_id", ids)
      .not("matchtime", "is", null)
      .order("matchtime", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const oldest = Date.parse(games?.[0]?.matchtime ?? "") - SEASON_MS;
    const teams = new Map<string, NewsTeam>();
    for (const g of games ?? []) {
      if (Date.parse(g.matchtime) < oldest) break;
      for (const name of [g.hometeam, g.awayteam]) {
        if (name && !teams.has(name) && !/\b(tbc|tbd|winner|loser)\b/i.test(name)) teams.set(name, { name, leagueKey: league.key, leagueId: g.league_id });
      }
    }
    return Array.from(teams.values());
  }));
  return perLeague.flat();
}

async function readFeed(source: NewsSource): Promise<string> {
  const res = await fetch(source.feedUrl, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, text/xml" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The site answered ${res.status}.`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_FEED_BYTES) throw new Error("The feed is too big.");
  const xml = await res.text();
  if (xml.length > MAX_FEED_BYTES) throw new Error("The feed is too big.");
  return xml;
}

export async function storiesFrom(source: NewsSource, teams: NewsTeam[]): Promise<TaggedStory[]> {
  const items = parseNewsFeed(await readFeed(source), source);
  const byGuid = new Map<string, TaggedStory>();
  for (const item of items) {
    const story = tagStory(item, source, teams);
    if (story && !byGuid.has(story.guid)) byGuid.set(story.guid, story);
  }
  return Array.from(byGuid.values());
}

async function refreshSource(source: NewsSource, teams: NewsTeam[]): Promise<NewsRefreshResult> {
  const checked = new Date().toISOString();
  try {
    const stories = await storiesFrom(source, teams);
    if (stories.length) {
      // `hidden` isn't sent, so a story an admin hid stays hidden.
      const { error } = await supabaseAdmin.from("league_news").upsert(stories, { onConflict: "source,guid" });
      if (error) throw new Error(error.message);
    }
    await supabaseAdmin.from("league_news_sources").update({ last_checked_at: checked, last_ok_at: checked, last_error: null }).eq("source", source.key);
    return { source: source.key, stories: stories.length };
  } catch (err: any) {
    const message = err?.name === "TimeoutError" ? "The site took too long to answer." : String(err?.message ?? err).slice(0, 300);
    await supabaseAdmin.from("league_news_sources").update({ last_checked_at: checked, last_error: message }).eq("source", source.key);
    return { source: source.key, stories: 0, error: message };
  }
}

export async function refreshLeagueNews(): Promise<NewsRefreshResult[]> {
  // A source added in the code gets its row, switched on, the first time round.
  const { error: seedError } = await supabaseAdmin
    .from("league_news_sources")
    .upsert(LEAGUE_NEWS_SOURCES.map((s) => ({ source: s.key })), { onConflict: "source", ignoreDuplicates: true });
  if (seedError) throw new Error(seedError.message);
  const { data: states, error } = await supabaseAdmin.from("league_news_sources").select("source, enabled");
  if (error) throw new Error(error.message);
  const on = new Set((states ?? []).filter((s) => s.enabled).map((s) => s.source));
  const teams = await loadTeams();
  return Promise.all(LEAGUE_NEWS_SOURCES.filter((s) => on.has(s.key)).map((s) => refreshSource(s, teams)));
}

function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const fail = (res: Response, err: any, what: string) => {
  console.error(`[LeagueNews] ${what} failed`, err?.message);
  res.status(500).json({ error: err?.message || "Something went wrong with the league news." });
};

export function registerLeagueNewsRoutes(app: Express, { requireAdmin }: Deps) {
  // GET /api/cron/league-news — every half hour. Vercel sends CRON_SECRET as a bearer token.
  app.get("/api/cron/league-news", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const results = await refreshLeagueNews();
      console.log("[LeagueNews] cron", JSON.stringify(results));
      const allFailed = results.length > 0 && results.every((r) => r.error);
      res.status(allFailed ? 502 : 200).json({ results });
    } catch (err) {
      fail(res, err, "cron");
    }
  });

  // GET /api/admin/league-news — each source's state, and the latest stories, hidden ones included
  app.get("/api/admin/league-news", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const [sources, stories] = await Promise.all([
        supabaseAdmin.from("league_news_sources").select("source, enabled, last_checked_at, last_ok_at, last_error"),
        supabaseAdmin
          .from("league_news")
          .select("id, source, url, title, summary, published_at, league_key, league_id, teams, lead_team, hidden")
          .order("published_at", { ascending: false })
          .limit(100),
      ]);
      const error = sources.error ?? stories.error;
      if (error) throw new Error(error.message);
      res.json({ sources: sources.data, stories: stories.data });
    } catch (err) {
      fail(res, err, "admin list");
    }
  });

  // POST /api/admin/league-news/refresh — read every source now
  app.post("/api/admin/league-news/refresh", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      res.json({ results: await refreshLeagueNews() });
    } catch (err) {
      fail(res, err, "admin refresh");
    }
  });

  // PATCH /api/admin/league-news/sources/:source { enabled }
  app.patch("/api/admin/league-news/sources/:source", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be true or false." });
      const { data, error } = await supabaseAdmin.from("league_news_sources").update({ enabled: req.body.enabled }).eq("source", req.params.source).select("source");
      if (error) throw new Error(error.message);
      if (!data?.length) return res.status(404).json({ error: "That source doesn't exist." });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "source update");
    }
  });

  // PATCH /api/admin/league-news/stories/:id { hidden }
  app.patch("/api/admin/league-news/stories/:id", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      if (typeof req.body?.hidden !== "boolean") return res.status(400).json({ error: "hidden must be true or false." });
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: "That story doesn't exist." });
      const { data, error } = await supabaseAdmin.from("league_news").update({ hidden: req.body.hidden }).eq("id", req.params.id).select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) return res.status(404).json({ error: "That story doesn't exist." });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "story update");
    }
  });
}
