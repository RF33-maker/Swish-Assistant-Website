import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows, type Follow } from "@/lib/follows";
import { everyRow, RECORD_FETCH, recordLookups, type RecordLookup, type RecordRow } from "@/lib/recordLookups";
import { rememberFor } from "@/lib/rememberFor";
import { useMyClaim } from "@/lib/playerClaims";
import { gameRecap } from "@shared/recaps";
import { heatPost, hotShooting, shootingPost, teamHeat, type TeamGameLine, type TeamHeatVisual, type TeamShootingVisual } from "@/lib/feedTeamStats";
import { clubSlug, feedName, isSameTeam } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";
import { toStatLine, type FormGame } from "@shared/teamForm";
import { compareSpells, shiftSentence } from "@shared/teamSpells";
import { playerFormStorylines, storylineSentence, teamFormStorylines, type TeamResult } from "@/lib/formStorylines";
import type { RecentGame } from "@/lib/recentStandouts";
import type { Storyline, StorylineVisual } from "@/lib/gameStorylines";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, withoutSeason, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { fetchLeagueNews } from "@/lib/leagueNews";
import { cappedPerDay, newsLeague, newsSourceName } from "@shared/leagueNews";
import { fetchTags, PHOTO_COLUMNS, PHOTOGRAPHER_COLUMNS, weekStart, type Photo, type Photographer, type Spotlight } from "@/lib/mediaSpotlight";
import { track } from "@/lib/usage";

/**
 * Team names as fans say them, inside running text: "Gloucester City Kings
 * Senior Men I" → "Gloucester City Kings", "London Lions Senior Men II" →
 * "London Lions II". Display only; matching keeps the raw names.
 */
export function tidyTeamNames(text: string): string {
  return text
    .replace(/\s+Senior\s+Men(?:\s+(II|III|IV))?(?:\s+I\b)?/g, (_m, roman?: string) => (roman ? ` ${roman}` : ""))
    .replace(/\s+Senior\s+Women(?:\s+(II|III|IV))?(?:\s+I\b)?/g, (_m, roman?: string) => ` Women${roman ? ` ${roman}` : ""}`);
}

/**
 * The app's Feed. Posts aren't stored: each is built from the data when the
 * Feed loads, written from the stats by template (like the game recaps), and
 * carries a stable key ("final:<game_key>", "perf:<game_key>:<player_id>",
 * "news:<id>", "leaguenews:<id>") that likes hang off. Youth competitions are left out.
 *
 * Order: posts about players and teams you follow (or yourself, for a
 * claimed player), then your leagues, then everything else; newest first
 * within each.
 */

const WINDOW_DAYS = 10;

export type FeedPostKind = "final" | "performance" | "streak" | "hot" | "preview" | "onoff" | "landscape" | "leaders" | "news" | "photos" | "spotlight";

/** Each kind's label in a post's header, unless the post has its own badge. */
export const FEED_KIND_LABEL: Record<FeedPostKind, string> = {
  final: "Final", performance: "Big game", streak: "Win streak", hot: "On a run", preview: "Preview",
  onoff: "On/off", landscape: "League landscape", leaders: "Leaders", news: "News",
  photos: "New photos", spotlight: "Photographer of the week",
};

/** The stat a leaders post ranks, rotating round by round. */
export type LeaderStat = "pts" | "reb" | "ast" | "tpm" | "stl";

/** Keys of the "team heating up" posts; the milder ones only show to people who follow the team or its league. */
const TEAM_HEAT_KEY = "teamhot:";

/** How many days ahead upcoming games are loaded for previews (each goes up two days before). */
const PREVIEW_DAYS = 3;

const MINUTE = 60_000;
const later = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * MINUTE).toISOString();

/**
 * When a game finished: the worker's own final time when it's believable
 * (an hour to four after tip-off; re-parses and uploads land days later),
 * otherwise a typical game's length after tip-off.
 */
function finishedAt(g: { matchtime: string; final_detected_at?: string | null }): string {
  const tip = Date.parse(g.matchtime);
  const fin = g.final_detected_at ? Date.parse(g.final_detected_at) : NaN;
  return new Date(fin >= tip + 60 * MINUTE && fin <= tip + 240 * MINUTE ? fin : tip + 110 * MINUTE).toISOString();
}

/** A UK clock time, `days` after the UK date of `iso`, so scheduled posts go up at sensible hours all year. */
function ukClock(iso: string, days: number, hour: number, minute = 0): string {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso)).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d + days, hour, minute);
  const shown = Number(new Date(guess).toLocaleString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }));
  return new Date(guess - (((shown - hour + 24) % 24) * 60 * MINUTE)).toISOString();
}

/** A steady few minutes (0 to 47) per post, so scheduled posts don't all land on the hour together. */
function spread(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 48;
}

/** A preview's badge from its lead storyline. */
function previewBadge(s: Storyline): string {
  if (s.id === "form-collision") return "Something has to give";
  if (s.id.startsWith("form-unbeaten")) return "Unbeaten on the line";
  if (s.id.startsWith("form-streak")) return "Streak on the line";
  if (s.id.startsWith("form-skid")) return "Cold spell";
  if (s.id.startsWith("form-snapped")) return s.eyebrow;
  if (s.id.startsWith("form-five")) return s.eyebrow;
  if (s.id.startsWith("hot-up")) return "Heating up";
  return "On a roll";
}

/** One side of an upcoming game: its season so far and the player to watch. */
export interface PreviewSide {
  team: string;
  wins: number;
  losses: number;
  /** Place in the league on win rate, then points difference; null before a game. */
  rank: number | null;
  /** Oldest first, up to five. */
  form: boolean[];
  ppg: number | null;
  oppg: number | null;
  star: { name: string; playerId: string | null; pts: number; reb: number; ast: number; games: number } | null;
}

/** Box score line for a big game, enough to draw the performance card. */
export interface FeedStatLine {
  minutes: string | null;
  pts: number; reb: number; ast: number; stl: number; blk: number; tov: number;
  fgm: number; fga: number; tpm: number; tpa: number; ftm: number; fta: number;
  plusMinus: number | null;
  teamScore: number | null;
  oppScore: number | null;
  opponent: string;
}

/** Where a big game sits on its league's all-time single-game list (every season we hold). */
export interface RecordLadder {
  stat: "pts" | "reb" | "ast";
  /** "WNBL Division One". */
  league: string;
  /** The first season on record, "2017-18". */
  since: string | null;
  rank: number;
  /** Other games level with this one. */
  tied: number;
  /** Everyone above, then this game, then the games level with it (a player's ties folded into one row). */
  rows: Array<{ rank: number; name: string; value: number; season: string | null; times: number; current: boolean }>;
}

/** What the post draws under its text. Shots, on/off and photos load when the post is shown. */
export type FeedVisual =
  | { type: "final"; gameKey: string; leagueId: string; home: string; away: string; homeScore: number; awayScore: number; quarters: Array<{ home: number; away: number }>; topHome: { name: string; pts: number } | null; topAway: { name: string; pts: number } | null }
  | { type: "performance"; gameKey: string; playerId: string; playerName: string; team: string; leagueId: string; line: FeedStatLine; records?: RecordLadder }
  | { type: "form"; team: string; leagueId: string; results: Array<{ won: boolean; opponent: string; score: string; leagueId: string; inStreak?: boolean }>; spells?: StreakSpells }
  | { type: "hot"; stat: "pts" | "dd"; threshold: number; games: Array<{ value: number; label: string; opponent: string; leagueId: string; inStreak: boolean }> }
  | TeamShootingVisual
  | TeamHeatVisual
  | { type: "preview"; leagueId: string; at: string; home: PreviewSide; away: PreviewSide; lastMeeting: string | null; story?: { eyebrow: string; headline: string; side: "home" | "away" | "both"; visual: StorylineVisual } }
  | { type: "onoff"; leagueId: string; players: Array<{ playerId: string; name: string; team: string; on: number; off: number; minutes: number }> }
  | { type: "landscape"; leagueId: string; teams: Array<{ team: string; ppg: number; oppg: number; games: number }> }
  | { type: "leaders"; leagueId: string; stat: LeaderStat; rows: Array<{ name: string; team: string; value: number; games: number; playerId: string | null }> }
  | { type: "photos"; photographer: FeedAuthor; photos: FeedPhoto[] };

/** A win streak against the same number of games before it: the records and the stats that moved most. */
export interface StreakSpells {
  before: { games: number; record: string };
  during: { games: number; record: string };
  /** `up`: the number rose; `improved`: that was for the better (null for style stats). */
  rows: Array<{ label: string; before: string; during: string; up: boolean | null; improved: boolean | null }>;
}

/** A photographer, for the posts that show their work. */
export type FeedAuthor = Pick<Photographer, "slug" | "display_name" | "handle" | "avatar_path">;
export type FeedPhoto = Pick<Photo, "id" | "web_path" | "variant_ext" | "dominant_color" | "caption" | "event_name">;

export interface FeedPost {
  key: string;
  kind: FeedPostKind;
  at: string;
  /** The followable league this belongs to, as a nav key ("league:<slug>" / "competition:<slug>"). */
  leagueKey: string | null;
  leagueId: string | null;
  competition: string | null;
  teams: string[];
  playerIds: string[];
  /** Big text: "Final", "34 PTS", or the article's headline. */
  headline: string;
  body: string;
  /** Replaces the kind's label, e.g. "Triple-double". */
  badge?: string;
  href: string;
  /** Set on a story from another site: who published it. `href` is then their page. */
  from?: string;
  /** Who the post is about, for its avatar. */
  team: string | null;
  /** The league's logo, for a post about a league rather than one team. */
  leagueLogo?: string | null;
  /** The photographer behind a photos or spotlight post; their avatar replaces the team's logo. */
  author?: FeedAuthor;
  imageUrl: string | null;
  visual?: FeedVisual;
  /** How much the post deserves a look, 0 (routine) up; orders posts within a day. */
  weight: number;
}

interface TeamRow {
  game_key: string;
  name: string;
  tot_spoints: number | null;
  p1_score: number | null;
  p2_score: number | null;
  p3_score: number | null;
  p4_score: number | null;
  game_leaders_json: { sPoints?: Record<string, { tot?: number; firstName?: string; familyName?: string; name?: string }> } | null;
}

/** A team's totals for one game of the season, for results and the team-stat posts. */
interface SeasonTeamRow {
  game_key: string;
  name: string;
  source_type: string | null;
  tot_spoints: number | null;
  tot_sfieldgoalsmade: number | null;
  tot_sfieldgoalsattempted: number | null;
  tot_sthreepointersmade: number | null;
  tot_sthreepointersattempted: number | null;
  tot_sfreethrowsmade: number | null;
  tot_sfreethrowsattempted: number | null;
  tot_sreboundstotal: number | null;
  tot_sassists: number | null;
  // The rest of the box, for a streak's before-and-after.
  tot_sreboundsoffensive?: number | null;
  tot_sreboundsdefensive?: number | null;
  tot_sturnovers?: number | null;
  tot_ssteals?: number | null;
  tot_sblocks?: number | null;
  tot_spointsinthepaint?: number | null;
  tot_spointsfastbreak?: number | null;
  tot_spointssecondchance?: number | null;
  tot_spointsfromturnovers?: number | null;
  tot_sbenchpoints?: number | null;
}
const SEASON_TEAM_COLUMNS =
  "game_key, name, source_type, tot_spoints, tot_sfieldgoalsmade, tot_sfieldgoalsattempted, tot_sthreepointersmade, tot_sthreepointersattempted, tot_sfreethrowsmade, tot_sfreethrowsattempted, tot_sreboundstotal, tot_sassists, tot_sreboundsoffensive, tot_sreboundsdefensive, tot_sturnovers, tot_ssteals, tot_sblocks, tot_spointsinthepaint, tot_spointsfastbreak, tot_spointssecondchance, tot_spointsfromturnovers, tot_sbenchpoints";

const fullName = (p: { firstName?: string; familyName?: string; name?: string }) =>
  [p.firstName?.trim(), p.familyName?.trim()].filter(Boolean).join(" ") || p.name || "";

/** "a, b and c" */
/** "1st", "2nd", "23rd". */
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
/** "WNBL Division One 2019-20" → "2019-20"; "Cup 26-27" → "2026-27". */
const seasonLabel = (name: string): string | null => {
  const long = name.match(/(\d{4})\s*[-/–]\s*(\d{2,4})/);
  if (long) return `${long[1]}-${long[2].slice(-2)}`;
  const short = name.match(/\b(\d{2})\s*[-/–]\s*(\d{2})\s*$/);
  return short ? `20${short[1]}-${short[2]}` : null;
};
const KNOCKOUT_NAME = /\b(cup|trophy|shield|play-?offs?|finals?)\b/i;
/** A big night is checked against the record books from these numbers up. */
const RECORD_BARS = { pts: 30, reb: 16, ast: 12 } as const;
const STAT_COLUMN = { pts: "spoints", reb: "sreboundstotal", ast: "sassists" } as const;
const STAT_WORD = { pts: "points", reb: "rebounds", ast: "assists" } as const;
const STAT_MORE = { pts: "scored more", reb: "had more rebounds", ast: "had more assists" } as const;
/** All-time places worth a mention, and rows drawn on the list. */
const RECORD_LIST_MAX = 10;
const RECORD_ROWS = 7;

/** A finished game's place in the record books barely moves, so the Feed's 5-minute refresh reuses it for an hour. */
const rememberRecord = rememberFor<RecordLookup>(60 * 60 * 1000);
const lookUpRecord = recordLookups(supabase);

const listJoin = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

const topScorer = (row: TeamRow | undefined) => {
  const p = row?.game_leaders_json?.sPoints?.["1"];
  return p?.tot != null ? { name: fullName(p), pts: p.tot } : null;
};

export interface FeedLeague {
  /** Nav key, as followed: "league:<slug>" or "competition:<slug>". */
  key: string;
  label: string;
  leagueId: string | null;
  posts: number;
}

/** Every row of a query, a page at a time (the API caps each at 1,000). */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>, maxPages = 6): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data } = await page(i * 1000, i * 1000 + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const asAuthor = (p: Photographer): FeedAuthor => ({ slug: p.slug, display_name: p.display_name, handle: p.handle, avatar_path: p.avatar_path });
const asFeedPhoto = (p: Photo): FeedPhoto => ({ id: p.id, web_path: p.web_path, variant_ext: p.variant_ext, dominant_color: p.dominant_color, caption: p.caption, event_name: p.event_name });

/** How many photos a post shows; the rest wait on the profile. */
const PHOTOS_PER_POST = 6;

/**
 * Media Spotlight in the Feed: this week's Photographer of the Week, and a
 * post for each batch of photos a photographer has added lately (one per
 * event, or per day when the photos have no event). The teams tagged on the
 * photos, or the ones the photographer covers, put the post in front of
 * their followers.
 */
async function loadMediaPosts(since: string): Promise<FeedPost[]> {
  const [{ data: spotlights }, { data: photoRows }] = await Promise.all([
    supabase
      .from("spotlights")
      .select("id, photographer_id, week_start, blurb, highlight_photo_ids, created_at")
      .lte("week_start", weekStart())
      .gte("week_start", since.slice(0, 10))
      .order("week_start", { ascending: false })
      .limit(3),
    supabase.from("photos").select(PHOTO_COLUMNS).eq("is_public", true).gte("created_at", since).order("created_at").limit(300),
  ]);
  const spots = (spotlights ?? []) as Spotlight[];
  const photos = (photoRows ?? []) as Photo[];
  const ids = Array.from(new Set([...spots.map((s) => s.photographer_id), ...photos.map((p) => p.photographer_id)]));
  if (!ids.length) return [];

  const highlightIds = spots.flatMap((s) => s.highlight_photo_ids).filter((id) => !photos.some((p) => p.id === id));
  const [{ data: people }, { data: highlightRows }, tags] = await Promise.all([
    supabase.from("photographers").select(PHOTOGRAPHER_COLUMNS).in("id", ids).neq("status", "hidden"),
    highlightIds.length ? supabase.from("photos").select(PHOTO_COLUMNS).in("id", highlightIds).eq("is_public", true) : Promise.resolve({ data: [] as Photo[] }),
    fetchTags(photos.map((p) => p.id)),
  ]);
  const byId = new Map(((people ?? []) as Photographer[]).map((p) => [p.id, p]));
  const photoById = new Map([...photos, ...((highlightRows ?? []) as Photo[])].map((p) => [p.id, p]));
  const teamsOf = (who: Photographer, batch: Photo[]) => {
    const tagged = batch.flatMap((p) => (tags.get(p.id) ?? []).filter((t) => t.tag_type === "team").map((t) => t.tag_value));
    return Array.from(new Set(tagged.length ? tagged : who.teams));
  };
  const posts: FeedPost[] = [];

  for (const s of spots) {
    const who = byId.get(s.photographer_id);
    if (!who) continue;
    const picks = s.highlight_photo_ids.map((id) => photoById.get(id)).filter((p): p is Photo => !!p);
    const weekIso = `${s.week_start}T08:00:00.000Z`;
    posts.push({
      key: `spotlight:${s.id}`,
      kind: "spotlight",
      at: s.created_at > weekIso ? s.created_at : weekIso,
      leagueKey: null,
      leagueId: null,
      competition: null,
      teams: teamsOf(who, picks),
      playerIds: [],
      headline: who.display_name,
      body: s.blurb || who.bio || `${firstName(who.display_name)}'s pictures are this week's pick.`,
      href: `/media/photographers/${who.slug}`,
      weight: 4,
      team: null,
      author: asAuthor(who),
      imageUrl: null,
      visual: picks.length ? { type: "photos", photographer: asAuthor(who), photos: picks.slice(0, PHOTOS_PER_POST).map(asFeedPhoto) } : undefined,
    });
  }

  // Oldest first, so a batch's key (its first photo) holds as more are added.
  const batches = new Map<string, Photo[]>();
  for (const p of photos) {
    const k = `${p.photographer_id}|${p.event_name?.trim().toLowerCase() || p.created_at.slice(0, 10)}`;
    batches.set(k, [...(batches.get(k) ?? []), p]);
  }
  for (const batch of Array.from(batches.values())) {
    const who = byId.get(batch[0].photographer_id);
    if (!who) continue;
    const n = batch.length;
    const event = batch[0].event_name?.trim() || null;
    const count = `${n} new ${n === 1 ? "photo" : "photos"}`;
    const newest = batch[n - 1];
    posts.push({
      key: `photos:${batch[0].id}`,
      kind: "photos",
      at: newest.created_at,
      leagueKey: null,
      leagueId: null,
      competition: null,
      teams: teamsOf(who, batch),
      playerIds: [],
      headline: event ?? count,
      body: event ? `${count} by ${who.display_name}.` : `By ${who.display_name}.`,
      href: `/media/photographers/${who.slug}?photo=${newest.id}`,
      weight: 3,
      team: null,
      author: asAuthor(who),
      imageUrl: null,
      visual: { type: "photos", photographer: asAuthor(who), photos: batch.slice(-PHOTOS_PER_POST).reverse().map(asFeedPhoto) },
    });
  }
  return posts;
}

async function loadFeed(): Promise<{ posts: FeedPost[]; leagues: FeedLeague[] }> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: comps }, { data: brands }, { data: games }, { data: articles }, { data: upcoming }, mediaPosts, leagueNews] = await Promise.all([
    supabase.from("competitions").select(COMP_COLUMNS).eq("is_public", true),
    supabase.from("leagues").select(BRAND_COLUMNS),
    supabase
      .from("game_schedule")
      .select("game_key, matchtime, final_detected_at, hometeam, awayteam, league_id")
      .eq("status", "final")
      .gte("matchtime", since)
      .order("matchtime", { ascending: false })
      .limit(150),
    supabase
      .from("news_articles")
      .select("id, slug, title, summary, image_url, published_at, news_article_tags(kind, key, label)")
      .eq("is_published", true)
      .gte("published_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .order("published_at", { ascending: false })
      .limit(15),
    supabase
      .from("game_schedule")
      .select("game_key, matchtime, hometeam, awayteam, league_id, home_team_id, away_team_id")
      .eq("status", "scheduled")
      .gte("matchtime", new Date().toISOString())
      .lte("matchtime", new Date(Date.now() + PREVIEW_DAYS * 24 * 60 * 60 * 1000).toISOString())
      .order("matchtime")
      .limit(120),
    loadMediaPosts(since),
    fetchLeagueNews(WINDOW_DAYS),
  ]);

  const lk = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);
  const compById = lk.compById;
  const compBySlug = new Map((comps ?? []).map((c) => [c.slug, c as LeagueCompRow]));
  const leagueKeyOf = (c: LeagueCompRow | undefined) => lk.keyOf(c);

  // Public, senior games only.
  const senior = (games ?? []).filter((g) => {
    const c = compById.get(g.league_id);
    return c && !isYouthCompetition(c);
  });
  const gameKeys = senior.map((g) => g.game_key);
  const coming = (upcoming ?? []).filter((g) => {
    const c = compById.get(g.league_id);
    return c && !isYouthCompetition(c) && g.hometeam && g.awayteam;
  });

  // Everything below that needs only the list of games is asked for now, side by
  // side, and awaited where it's used: in a queue these took several seconds.
  const comingLeagues = Array.from(new Set(coming.map((g) => g.league_id)));
  const played = Array.from(new Set(senior.map((g) => g.league_id)));
  type AvgRow = { player_name: string; team_name: string; league_id: string; games_played: number; avg_pts: number | null; avg_reb: number | null; avg_ast: number | null };
  type OnOffRow = { league_id: string; player_id: string; player_name: string; games: number; on_secs: number; on_nrtg: number; off_nrtg: number; nrtg_diff: number };
  type LeaderRow = { player_name: string; team_name: string; league_id: string; games_played: number; avg_pts: number | null; avg_reb: number | null; avg_ast: number | null; avg_tpm: number | null; avg_stl: number | null };
  const averagesSoon = !comingLeagues.length ? Promise.resolve([]) : allRows<AvgRow>((a, b) =>
    supabase
      .from("v_player_season_averages")
      .select("player_name, team_name, league_id, games_played, avg_pts, avg_reb, avg_ast")
      .in("league_id", comingLeagues)
      .gte("games_played", 2)
      .order("avg_pts", { ascending: false })
      .range(a, b), 4);
  // Both sides' players, game by game, for who's on a roll going in.
  type GameRow = { player_id: string | null; full_name: string | null; team_id: string | null; game_key: string; league_id: string; spoints: number | null; sreboundstotal: number | null; sassists: number | null; ssteals: number | null; sblocks: number | null };
  const comingTeamIds = Array.from(new Set(coming.flatMap((g) => [g.home_team_id, g.away_team_id]).filter(Boolean))) as string[];
  const playerGamesSoon: Promise<GameRow[]> = !comingTeamIds.length || !comingLeagues.length ? Promise.resolve([]) : allRows<GameRow>((a, b) =>
    supabase
      .from("player_stats")
      .select("player_id, full_name, team_id, game_key, league_id, spoints, sreboundstotal, sassists, ssteals, sblocks")
      .in("team_id", comingTeamIds)
      .in("league_id", comingLeagues)
      .order("id")
      .range(a, b), 10);
  const readOnOff = async () => {
    const onOffRows = !played.length ? [] : await allRows<OnOffRow>((a, b) =>
      supabase
        .from("player_on_off_season")
        .select("league_id, player_id, player_name, games, on_secs, on_nrtg, off_nrtg, nrtg_diff")
        .in("league_id", played)
        .eq("qualified", true)
        .order("on_secs", { ascending: false })
        .range(a, b), 2);
    // On/off: of each league's ten busiest players, the five whose team is most better with them on court.
    const onOffPick = new Map<string, OnOffRow[]>();
    for (const leagueId of played) {
      const busiest = onOffRows.filter((r) => r.league_id === leagueId && r.games >= 3).slice(0, 10);
      const best = [...busiest].sort((a, b) => Number(b.nrtg_diff) - Number(a.nrtg_diff)).slice(0, 5);
      if (best.length >= 3 && Number(best[0].nrtg_diff) > 0) onOffPick.set(leagueId, best);
    }
    const onOffIds = Array.from(onOffPick.values()).flat().map((r) => r.player_id);
    const { data: onOffTeams } = onOffIds.length
      ? await supabase.from("player_stats").select("player_id, team_name, league_id").in("player_id", onOffIds).in("league_id", played).limit(2000)
      : { data: [] as Array<{ player_id: string; team_name: string; league_id: string }> };
    return { onOffPick, onOffTeams };
  };
  const boardsSoon = Promise.all([
    readOnOff(),
    !played.length ? Promise.resolve([]) : allRows<LeaderRow>((a, b) =>
      supabase
        .from("v_player_season_averages")
        .select("player_name, team_name, league_id, games_played, avg_pts, avg_reb, avg_ast, avg_tpm, avg_stl")
        .in("league_id", played)
        .gte("games_played", 3)
        .order("avg_pts", { ascending: false })
        .range(a, b), 5),
  ]);

  const activeLeagues = Array.from(new Set([...senior, ...coming].map((g) => g.league_id)));
  const seasonGamesSoon = !activeLeagues.length ? Promise.resolve([]) : allRows<{ game_key: string; matchtime: string; hometeam: string; awayteam: string; league_id: string }>((a, b) =>
    supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam, league_id").eq("status", "final").in("league_id", activeLeagues).order("matchtime").order("game_key").range(a, b));
  const seasonTeamsSoon = !activeLeagues.length ? Promise.resolve([]) : allRows<SeasonTeamRow>((a, b) =>
    supabase.from("team_stats").select(SEASON_TEAM_COLUMNS).in("league_id", activeLeagues).order("id").range(a, b));

  /** The number a big night is checked on, and every season and cup of its league. */
  type Night = { playerId: string; name: string; gameKey: string; leagueId: string; pts: number; reb: number; ast: number };
  const recordQuestion = (n: Night) => {
    const stat: RecordLadder["stat"] | null = n.pts >= RECORD_BARS.pts ? "pts" : n.reb >= RECORD_BARS.reb ? "reb" : n.ast >= RECORD_BARS.ast ? "ast" : null;
    const comp = compById.get(n.leagueId);
    const key = leagueKeyOf(comp);
    if (!stat || !comp || !key) return null;
    const family = (comps ?? []).filter((c) => !isYouthCompetition(c) && leagueKeyOf(c as LeagueCompRow) === key) as LeagueCompRow[];
    return { stat, value: n[stat], column: STAT_COLUMN[stat], comp, family, familyIds: family.map((c) => c.league_id) };
  };
  const readRecord = (n: Night, { column, value, familyIds }: NonNullable<ReturnType<typeof recordQuestion>>) =>
    rememberRecord([n.gameKey, n.playerId, n.name, column, value, ...familyIds].join("|"), () =>
      lookUpRecord({ gameKey: n.gameKey, playerId: n.playerId, name: n.name, column, value, familyIds }));

  const [{ data: teamRows }, { data: big }, { data: windowScorers }] = gameKeys.length
    ? await Promise.all([
        supabase
          .from("team_stats")
          .select("game_key, name, tot_spoints, p1_score, p2_score, p3_score, p4_score, game_leaders_json")
          .in("game_key", gameKeys),
        supabase
          .from("player_stats")
          .select("game_key, player_id, full_name, team_name, sminutes, spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted, splusminuspoints")
          .in("game_key", gameKeys)
          .or("spoints.gte.25,sreboundstotal.gte.14,sassists.gte.10,and(spoints.gte.20,sreboundstotal.gte.10),and(spoints.gte.20,sassists.gte.10),and(spoints.gte.10,sreboundstotal.gte.10,sassists.gte.10)")
          .limit(400),
        supabase.from("player_stats").select("player_id").in("game_key", gameKeys).gte("spoints", 20).limit(1000),
      ])
    : [{ data: [] }, { data: [] }, { data: [] as Array<{ player_id: string | null }> }];

  const teamsByGame = new Map<string, TeamRow[]>();
  for (const t of (teamRows ?? []) as TeamRow[]) {
    (teamsByGame.get(t.game_key) ?? teamsByGame.set(t.game_key, []).get(t.game_key)!).push(t);
  }

  const posts: FeedPost[] = [];
  const gameByKey = new Map(senior.map((g) => [g.game_key, g]));
  const gameHref = (leagueId: string, gameKey: string) => {
    const comp = compById.get(leagueId);
    return comp ? `/competition/${comp.slug}/game/${encodeURIComponent(gameKey)}` : `/game/${encodeURIComponent(gameKey)}`;
  };

  // The season so far in every league with a recent game, for streaks and season highs.
  const candidateIds = Array.from(new Set([...(windowScorers ?? []), ...(big ?? [])].map((r) => r.player_id).filter(Boolean))) as string[];
  type HistoryRow = { player_id: string; game_key: string; full_name: string; team_name: string; spoints: number | null; sreboundstotal: number | null; sassists: number | null };
  const historySoon: Promise<HistoryRow[]> = activeLeagues.length && candidateIds.length
    ? everyRow((a, b, counted) =>
        supabase.from("player_stats").select("player_id, game_key, full_name, team_name, spoints, sreboundstotal, sassists", counted ? { count: "exact" } : undefined)
          .in("player_id", candidateIds).in("league_id", activeLeagues).order("id").range(a, b)).catch(() => [])
    : Promise.resolve([]);
  // The record books take longest, so they start here too; rankBigNight picks up the answers.
  for (const p of big ?? []) {
    const g = gameByKey.get(p.game_key);
    if (!g || !p.player_id) continue;
    const n = { playerId: p.player_id, name: p.full_name, gameKey: p.game_key, leagueId: g.league_id, pts: p.spoints ?? 0, reb: p.sreboundstotal ?? 0, ast: p.sassists ?? 0 };
    const q = recordQuestion(n);
    if (q) readRecord(n, q).catch(() => undefined);
  }
  const [seasonGames, seasonTeams, history] = await Promise.all([seasonGamesSoon, seasonTeamsSoon, historySoon]);
  const seasonGameByKey = new Map(seasonGames.map((g) => [g.game_key, g]));
  const seasonSides = new Map<string, Array<{ name: string; pts: number }>>();
  const seasonBoxes = new Map<string, SeasonTeamRow[]>();
  for (const t of seasonTeams) {
    (seasonBoxes.get(t.game_key) ?? seasonBoxes.set(t.game_key, []).get(t.game_key)!).push(t);
    if (t.tot_spoints == null) continue;
    (seasonSides.get(t.game_key) ?? seasonSides.set(t.game_key, []).get(t.game_key)!).push({ name: t.name, pts: t.tot_spoints });
  }
  const opponentIn = (gameKey: string, team: string) => {
    const g = seasonGameByKey.get(gameKey);
    if (!g) return "";
    return isSameTeam(g.hometeam, team) ? g.awayteam : g.hometeam;
  };

  for (const g of senior) {
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const side = (name: string) => sides.find((t) => t.name === name) ?? sides.find((t) => isSameTeam(t.name, name));
    const home = side(g.hometeam);
    const away = side(g.awayteam);
    if (home?.tot_spoints == null || away?.tot_spoints == null) continue;
    const quarters = ([1, 2, 3, 4] as const).map((q) => ({
      home: Number(home[`p${q}_score`] ?? 0),
      away: Number(away[`p${q}_score`] ?? 0),
    }));
    const recap = gameRecap({
      home: g.hometeam,
      away: g.awayteam,
      homeScore: home.tot_spoints,
      awayScore: away.tot_spoints,
      competition: comp?.name,
      quarters,
      topHome: topScorer(home),
      topAway: topScorer(away),
    });
    posts.push({
      key: `final:${g.game_key}`,
      kind: "final",
      at: finishedAt(g),
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [g.hometeam, g.awayteam],
      playerIds: [],
      headline: `${g.hometeam} ${home.tot_spoints}–${away.tot_spoints} ${g.awayteam}`,
      body: recap.slice(0, 3).join(" "),
      href: gameHref(g.league_id, g.game_key),
      team: home.tot_spoints >= away.tot_spoints ? g.hometeam : g.awayteam,
      imageUrl: null,
      weight: Math.abs(home.tot_spoints - away.tot_spoints) <= 3 || recap.some((l) => l.includes("before coming back")) ? 2 : 0,
      visual: {
        type: "final", gameKey: g.game_key, leagueId: g.league_id, home: g.hometeam, away: g.awayteam,
        homeScore: home.tot_spoints, awayScore: away.tot_spoints, quarters,
        topHome: topScorer(home), topAway: topScorer(away),
      },
    });
  }

  type BigNight = Night & { post: FeedPost; seasonHigh: boolean; label: string | null };
  const bigNights: BigNight[] = [];

  /**
   * One big night against the record books: every game in the same followable
   * league (all its seasons and cups, the way the History boards count), the
   * player's own games anywhere, and this competition this season.
   */
  const rankBigNight = async (n: BigNight) => {
    const question = recordQuestion(n);
    if (!question) return null;
    const { stat, value, column, comp, family } = question;
    const seasonOf = (c: LeagueCompRow | undefined) => (c ? seasonLabel(c.name) : null);
    // The league's name without its season, from a league competition rather than a cup.
    const league = withoutSeason((family.find((c) => !KNOCKOUT_NAME.test(c.name) && c.league_id === comp.league_id) ?? family.find((c) => !KNOCKOUT_NAME.test(c.name)) ?? comp).name);

    const { top, matchedBefore, careerGames } = await readRecord(n, question);

    // A game can carry the same player twice (an initial-only stub beside the full name); count it once.
    const seen = new Set<string>();
    const rows = top.filter((r) => {
      const surname = String(r.full_name ?? "").trim().split(/\s+/).pop()!.replace(/\W/g, "").toLowerCase();
      const k = `${r.game_key}|${r[column]}|${surname}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const above = rows.filter((r) => Number(r[column]) > value);
    const level = rows.filter((r) => Number(r[column]) === value && r.game_key !== n.gameKey);
    // Sorted high to low, so once a game level with this one is in, everything above it is too.
    const complete = top.length < RECORD_FETCH || rows.some((r) => Number(r[column]) === value);

    const thisSeasonGames = seasonGames.filter((sg) => sg.league_id === n.leagueId).length;
    const seasonAbove = rows.filter((r) => r.league_id === n.leagueId && Number(r[column]) > value).length;
    const seasonLevel = level.filter((r) => r.league_id === n.leagueId).length;
    const seasonBest = complete && thisSeasonGames >= 10 && seasonAbove === 0 ? { tied: seasonLevel } : null;
    const careerHigh = !matchedBefore && careerGames >= 8;

    let ladder: RecordLadder | null = null;
    // Only a list worth the name: several seasons on record.
    const seasons = Array.from(new Set(family.map(seasonOf).filter(Boolean))).sort() as string[];
    if (complete && seasons.length >= 3) {
      const rank = above.length + 1;
      const fold = (list: typeof rows, at: number) => {
        const out: RecordLadder["rows"] = [];
        for (const r of list) {
          const name = String(r.full_name);
          const prev = out.find((o) => o.name === name && o.value === Number(r[column]));
          if (prev) { prev.times += 1; prev.season = null; continue; }
          out.push({ rank: at, name, value: Number(r[column]), season: seasonOf(compById.get(r.league_id)), times: 1, current: false });
        }
        return out;
      };
      const aboveRows = above.map((r): RecordRow & { _rank: number } => ({ ...r, _rank: 1 + above.filter((x) => Number(x[column]) > Number(r[column])).length }));
      ladder = {
        stat, league, since: seasons[0] ?? null, rank, tied: level.length,
        rows: [
          ...aboveRows.map((r) => ({ rank: r._rank, name: String(r.full_name), value: Number(r[column]), season: seasonOf(compById.get(r.league_id)), times: 1, current: false })),
          { rank, name: n.name, value, season: seasonOf(comp), times: 1, current: true },
          ...fold(level, rank),
        ].slice(0, RECORD_ROWS),
      };
    }
    return { stat, league, careerHigh, seasonBest, ladder };
  };

  for (const p of big ?? []) {
    const g = gameByKey.get(p.game_key);
    if (!g || !p.player_id) continue;
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const own = sides.find((t) => t.name === p.team_name)?.tot_spoints;
    const opp = sides.find((t) => t.name !== p.team_name);
    const pts = p.spoints ?? 0, reb = p.sreboundstotal ?? 0, ast = p.sassists ?? 0, threes = p.sthreepointersmade ?? 0;
    const doubles = [pts, reb, ast].filter((n) => n >= 10).length;
    const extras = [
      reb >= 5 ? `${reb} rebounds` : null,
      ast >= 5 ? `${ast} assists` : null,
      threes >= 5 ? `${threes} threes` : null,
    ].filter(Boolean) as string[];
    const result = own != null && opp?.tot_spoints != null
      ? own > opp.tot_spoints ? `a ${own}–${opp.tot_spoints} win over ${opp.name}` : `a ${opp.tot_spoints}–${own} loss to ${opp.name}`
      : opp ? `the game against ${opp.name}` : "their latest game";
    const label = doubles >= 3 ? "Triple-double" : doubles === 2 ? "Double-double" : null;
    // A season high: more points than in any earlier game this season (with a few to compare against).
    const earlier = history.filter((h) => h.player_id === p.player_id && h.game_key !== p.game_key && (seasonGameByKey.get(h.game_key)?.matchtime ?? "") < g.matchtime);
    const seasonHigh = earlier.length >= 3 && earlier.every((h) => (h.spoints ?? 0) < pts);
    posts.push({
      key: `perf:${p.game_key}:${p.player_id}`,
      kind: "performance",
      // The box score's standouts follow the result.
      at: later(finishedAt(g), 12 + spread(p.player_id) % 12),
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [p.team_name].filter(Boolean),
      playerIds: [p.player_id],
      headline: `${p.full_name}: ${[`${pts} PTS`, reb >= 5 ? `${reb} REB` : null, ast >= 5 ? `${ast} AST` : null].filter(Boolean).join(" · ")}`,
      body: `${label ? `${label === "Triple-double" ? "A triple-double" : "A double-double"} for ${p.full_name}: ` : `${p.full_name} had `}${listJoin([`${pts} points`, ...extras])} for ${p.team_name} in ${result}.`,
      badge: label ?? (seasonHigh ? "Season high" : undefined),
      weight: label === "Triple-double" ? 5 : seasonHigh || pts >= 35 ? 4 : label ? 3 : 2,
      href: `/player/${p.player_id}`,
      team: p.team_name,
      imageUrl: null,
      visual: {
        type: "performance", gameKey: p.game_key, playerId: p.player_id, playerName: p.full_name, team: p.team_name, leagueId: g.league_id,
        line: {
          minutes: p.sminutes ?? null, pts, reb, ast, stl: p.ssteals ?? 0, blk: p.sblocks ?? 0, tov: p.sturnovers ?? 0,
          fgm: p.sfieldgoalsmade ?? 0, fga: p.sfieldgoalsattempted ?? 0, tpm: threes, tpa: p.sthreepointersattempted ?? 0,
          ftm: p.sfreethrowsmade ?? 0, fta: p.sfreethrowsattempted ?? 0, plusMinus: p.splusminuspoints ?? null,
          teamScore: own ?? null, oppScore: opp?.tot_spoints ?? null, opponent: opp?.name ?? "",
        },
      },
    });
    bigNights.push({ post: posts[posts.length - 1], playerId: p.player_id, name: p.full_name, gameKey: p.game_key, leagueId: g.league_id, pts, reb, ast, seasonHigh, label });
  }

  // Where the biggest nights rank: the league this season, the player's career and the league's history.
  const ranked = await Promise.all(bigNights.map((n) => rankBigNight(n).catch(() => null)));
  bigNights.forEach((n, i) => {
    const r = ranked[i];
    const post = n.post;
    const facts: string[] = [];
    if (r?.careerHigh) facts.push("a career high");
    if (r?.seasonBest) facts.push(`${r.seasonBest.tied ? "the joint most" : "the most"} in a ${r.league} game this season`);
    const ladder = r?.ladder && r.ladder.rank <= RECORD_LIST_MAX ? r.ladder : null;
    if (ladder) facts.push(`${ladder.tied ? "joint " : ""}${ordinal(ladder.rank)} on the ${r!.league} all-time list${ladder.since ? ` (records back to ${ladder.since})` : ""}`);
    if (r && facts.length) {
      const value = n[r.stat];
      post.body += ` ${value} ${STAT_WORD[r.stat]} is ${listJoin(facts)}.`;
      const above = ladder ? ladder.rows.filter((x) => x.value > value) : [];
      if (ladder && above.length && above.length <= 3) {
        post.body += ` Only ${listJoin(above.map((x) => `${x.name} (${x.value}${x.season ? ` in ${x.season}` : ""})`))} ${above.length === 1 ? "has" : "have"} ${STAT_MORE[r.stat]}.`;
      } else if (ladder && ladder.rank === 1) {
        post.body += ladder.tied ? ` Nobody has ${STAT_MORE[r.stat]}.` : " It's the record.";
      }
      if (ladder) {
        post.badge = ladder.rank === 1 ? (ladder.tied ? "Joint record" : "League record") : `${ladder.tied ? "Joint " : ""}${ordinal(ladder.rank)} all-time`;
        post.weight = Math.max(post.weight, ladder.rank <= 3 ? 7 : 5);
        if (post.visual?.type === "performance") post.visual.records = ladder;
      } else if (r.careerHigh && !n.label) {
        post.badge = "Career high";
        post.weight = Math.max(post.weight, 4);
      }
      return;
    }
    if (n.seasonHigh && n.label) post.body += ` ${n.pts} points is a season high.`;
    else if (n.seasonHigh) post.body += " It's a season high.";
  });

  // Win streaks: three or more in a row, still alive after a game in the window. When there are
  // games before the streak, the post sets it against the same number of games before it.
  const windowStart = since;
  for (const leagueId of activeLeagues) {
    const comp = compById.get(leagueId);
    const leagueGames = seasonGames.filter((g) => g.league_id === leagueId).sort((a, b) => b.matchtime.localeCompare(a.matchtime));
    const teams = new Map<string, string>();
    for (const g of leagueGames) for (const t of [g.hometeam, g.awayteam]) if (!Array.from(teams.keys()).some((k) => isSameTeam(k, t))) teams.set(t, t);
    for (const team of Array.from(teams.keys())) {
      const played = leagueGames.filter((g) => isSameTeam(g.hometeam, team) || isSameTeam(g.awayteam, team));
      if (!played.length || played[0].matchtime < windowStart) continue;
      const results: Array<{ won: boolean; opponent: string; score: string; leagueId: string; gameKey: string; at: string; margin: number } | null> = played.map((g) => {
        const sides = seasonSides.get(g.game_key) ?? [];
        const mine = sides.find((x) => isSameTeam(x.name, team));
        const theirs = sides.find((x) => x !== mine);
        if (!mine || !theirs || mine.pts === theirs.pts) return null;
        return { won: mine.pts > theirs.pts, opponent: isSameTeam(g.hometeam, team) ? g.awayteam : g.hometeam, score: `${mine.pts}–${theirs.pts}`, leagueId: g.league_id, gameKey: g.game_key, at: g.matchtime, margin: mine.pts - theirs.pts };
      });
      // An unknown result ends the run: better to miss a streak than claim a false one.
      let n = 0;
      while (n < results.length && results[n]?.won) n++;
      if (n < 3) continue;
      const run = results.slice(0, n) as NonNullable<(typeof results)[number]>[];
      const latest = run[0];
      const lastLoss = results[n];
      const avgMargin = run.reduce((s, r) => s + r.margin, 0) / n;
      const unbeaten = n === results.length;

      // The streak against the same number of games before it (as many as there are), from the box scores.
      let spells: StreakSpells | undefined;
      let changed = "";
      if (!unbeaten) {
        const asGame = (g: (typeof played)[number]): FormGame | null => {
          const boxes = seasonBoxes.get(g.game_key) ?? [];
          const own = boxes.find((x) => isSameTeam(x.name, team));
          const opp = boxes.find((x) => x !== own && !isSameTeam(x.name, team));
          return own && opp ? { gameKey: g.game_key, date: g.matchtime, opponent: opp.name, side: 1, own: toStatLine(own), opp: toStatLine(opp) } : null;
        };
        const during = played.slice(0, n).map(asGame);
        const before = played.slice(n, n * 2).map(asGame);
        // Only with every game's box score: a gap would quietly change the numbers.
        if (during.every(Boolean) && before.length > 0 && before.every(Boolean)) {
          const cmp = compareSpells(before as FormGame[], during as FormGame[]);
          // Shooting needs field goals recorded; a feed with scores only has nothing to say here.
          if (cmp.during.metrics.efg != null && cmp.before.metrics.efg != null) {
            const top = cmp.shifts.filter((r) => r.improved !== false && !r.neutral).slice(0, 2);
            const show = [...top, ...cmp.rows.filter((r) => ["ortg", "drtg", "efg", "oppEfg", "tovPct"].includes(r.key) && !top.includes(r))].slice(0, 5);
            spells = {
              before: { games: cmp.before.games, record: `${cmp.before.wins}–${cmp.before.losses}` },
              during: { games: cmp.during.games, record: `${cmp.during.wins}–${cmp.during.losses}` },
              rows: show.map((r) => ({ label: r.label, before: r.beforeText, during: r.duringText, up: r.change == null || r.change === 0 ? null : r.change > 0, improved: r.improved })),
            };
            const k = cmp.before.games;
            changed = top.length
              ? ` Against the ${k === 1 ? "game" : `${k} games`} before it (${spells.before.record}): ${top.map((r) => shiftSentence(r).replace(/^./, (c) => c.toLowerCase())).join("; ")}.`
              : ` The numbers are close to the ${k === 1 ? "game" : `${k} games`} before it (${spells.before.record}): the results have turned more than the stats.`;
          }
        }
      }

      posts.push({
        key: `streak:${leagueId}:${clubSlug(team)}:${latest.gameKey}`,
        kind: "streak",
        at: later(finishedAt(gameByKey.get(latest.gameKey) ?? { matchtime: latest.at }), 35),
        leagueKey: leagueKeyOf(comp),
        leagueId,
        competition: comp?.name ?? null,
        teams: [team],
        playerIds: [],
        headline: unbeaten ? `${team} are ${n}–0` : `${team} have won ${n} straight`,
        body:
          `${unbeaten ? `Still unbeaten in ${comp?.name ?? "the league"}` : `${n} wins in a row in ${comp?.name ?? "the league"}`}, by an average of ${n1(avgMargin)} points. ` +
          `Latest: ${latest.score} against ${latest.opponent}.` +
          (lastLoss ? ` The last loss was to ${lastLoss.opponent} on ${dayMonth(lastLoss.at)}.` : "") +
          changed,
        badge: unbeaten ? "Unbeaten" : "Win streak",
        weight: n >= 4 ? 4 : 3,
        href: gameHref(leagueId, latest.gameKey),
        team,
        imageUrl: null,
        visual: {
          type: "form", team, leagueId,
          results: results
            .slice(0, Math.min(results.length, spells ? Math.min(n + spells.before.games, 10) : Math.max(n + 1, 5)))
            .map((r, i) => (r ? { ...r, inStreak: i < n } : null))
            .filter(Boolean)
            .reverse() as Array<{ won: boolean; opponent: string; score: string; leagueId: string; inStreak: boolean }>,
          spells,
        },
      });
    }
  }

  // Hot streaks: three or more straight games at 20+ (or 25+, 30+), or straight double-doubles.
  const byPlayer = new Map<string, typeof history>();
  for (const h of history) (byPlayer.get(h.player_id) ?? byPlayer.set(h.player_id, []).get(h.player_id)!).push(h);
  for (const [playerId, rows] of Array.from(byPlayer.entries())) {
    const games = rows
      .filter((r) => seasonGameByKey.has(r.game_key))
      .sort((a, b) => seasonGameByKey.get(b.game_key)!.matchtime.localeCompare(seasonGameByKey.get(a.game_key)!.matchtime));
    const latest = games[0];
    const latestGame = latest && seasonGameByKey.get(latest.game_key);
    if (!latest || !latestGame || latestGame.matchtime < windowStart) continue;
    const comp = compById.get(latestGame.league_id);
    if (!comp || isYouthCompetition(comp)) continue;
    const runOf = (ok: (r: (typeof games)[number]) => boolean) => { let n = 0; while (n < games.length && ok(games[n])) n++; return n; };
    const isDD = (r: (typeof games)[number]) => [r.spoints ?? 0, r.sreboundstotal ?? 0, r.sassists ?? 0].filter((v) => v >= 10).length >= 2;
    const dd = runOf(isDD);
    const pick = dd >= 3
      ? { stat: "dd" as const, threshold: 10, n: dd }
      : ([30, 25, 20].map((t) => ({ stat: "pts" as const, threshold: t, n: runOf((r) => (r.spoints ?? 0) >= t) })).find((x) => x.n >= 3) ?? null);
    if (!pick) continue;
    const run = games.slice(0, pick.n);
    const avg = (f: (r: (typeof games)[number]) => number) => n1(run.reduce((s, r) => s + f(r), 0) / pick.n);
    const name = latest.full_name;
    const whole = pick.n === games.length && games.length >= 3;
    posts.push({
      key: `hot:${playerId}:${latest.game_key}:${pick.stat}`,
      kind: "hot",
      at: later(finishedAt(gameByKey.get(latest.game_key) ?? latestGame), 45),
      leagueKey: leagueKeyOf(comp),
      leagueId: latestGame.league_id,
      competition: comp.name,
      teams: [latest.team_name],
      playerIds: [playerId],
      headline: pick.stat === "dd"
        ? `${name}: ${pick.n} straight double-doubles`
        : `${name}: ${pick.threshold}+ in ${pick.n} straight`,
      body: pick.stat === "dd"
        ? `${name} has a double-double in ${whole ? `every game this season (${pick.n})` : `${pick.n} games running`}, averaging ${avg((r) => r.spoints ?? 0)} points, ${avg((r) => r.sreboundstotal ?? 0)} rebounds and ${avg((r) => r.sassists ?? 0)} assists over the run.`
        : `${name} has scored ${pick.threshold} or more in ${whole ? `every game this season (${pick.n})` : `${pick.n} straight games`} for ${latest.team_name}, averaging ${avg((r) => r.spoints ?? 0)} points over the run.`,
      badge: "On a run",
      weight: 4,
      href: `/player/${playerId}`,
      team: latest.team_name,
      imageUrl: null,
      visual: {
        type: "hot",
        stat: pick.stat,
        threshold: pick.threshold,
        games: games.slice(0, Math.min(games.length, pick.n + 3)).reverse().map((r, i, arr) => ({
          value: r.spoints ?? 0,
          label: pick.stat === "dd" ? `${r.spoints ?? 0}/${r.sreboundstotal ?? 0}/${r.sassists ?? 0}` : String(r.spoints ?? 0),
          opponent: opponentIn(r.game_key, r.team_name),
          leagueId: seasonGameByKey.get(r.game_key)?.league_id ?? latestGame.league_id,
          inStreak: i >= arr.length - pick.n,
        })),
      },
    });
  }

  // Team numbers: a hot shooting game, and teams running above their own averages over their last two or three.
  const boxByGame = new Map<string, SeasonTeamRow[]>();
  for (const t of seasonTeams) (boxByGame.get(t.game_key) ?? boxByGame.set(t.game_key, []).get(t.game_key)!).push(t);
  for (const leagueId of activeLeagues) {
    const comp = compById.get(leagueId);
    if (!comp) continue;
    const where = withoutSeason(comp.name);
    const byTeam = new Map<string, TeamGameLine[]>();
    for (const g of seasonGames) {
      if (g.league_id !== leagueId) continue;
      const pair = boxByGame.get(g.game_key) ?? [];
      // Forfeits have a score and nothing else.
      if (pair.length !== 2 || pair.some((r) => r.source_type === "forfeit")) continue;
      for (const [team, opponent] of [[g.hometeam, g.awayteam], [g.awayteam, g.hometeam]]) {
        const mine = pair.find((r) => isSameTeam(r.name, team));
        const theirs = pair.find((r) => r !== mine);
        if (!mine || !theirs || mine.tot_spoints == null || theirs.tot_spoints == null || !mine.tot_sfieldgoalsattempted) continue;
        const key = Array.from(byTeam.keys()).find((k) => isSameTeam(k, team)) ?? team;
        (byTeam.get(key) ?? byTeam.set(key, []).get(key)!).push({
          gameKey: g.game_key, at: g.matchtime, team: key, opponent, leagueId, pts: mine.tot_spoints, oppPts: theirs.tot_spoints,
          fgm: mine.tot_sfieldgoalsmade ?? 0, fga: mine.tot_sfieldgoalsattempted,
          tpm: mine.tot_sthreepointersmade ?? 0, tpa: mine.tot_sthreepointersattempted ?? 0,
          ftm: mine.tot_sfreethrowsmade ?? 0, fta: mine.tot_sfreethrowsattempted ?? 0,
          reb: mine.tot_sreboundstotal ?? 0, ast: mine.tot_sassists ?? 0,
        });
      }
    }
    const leagueLines = Array.from(byTeam.values()).flat();
    for (const [team, lines] of Array.from(byTeam.entries())) {
      lines.sort((a, b) => b.at.localeCompare(a.at));
      if (lines[0].at < windowStart) continue;
      const base = {
        leagueKey: leagueKeyOf(comp), leagueId, competition: comp.name, teams: [team], playerIds: [], kind: "hot" as const, team, imageUrl: null,
      };
      const endOf = (line: TeamGameLine) => finishedAt(gameByKey.get(line.gameKey) ?? { matchtime: line.at });
      for (const line of lines) {
        if (line.at < windowStart) break;
        const shot = hotShooting(line, lines.filter((l) => l !== line), leagueLines.filter((l) => l !== line));
        if (!shot) continue;
        const key = `shooting:${line.gameKey}:${clubSlug(team)}`;
        // With the night's standouts, a little after the result.
        posts.push({ ...base, ...shootingPost(shot, where), key, at: later(endOf(line), 18 + (spread(key) % 12)), badge: "Hot shooting", href: gameHref(leagueId, line.gameKey) });
      }
      const heat = teamHeat(lines, leagueLines);
      if (heat) {
        posts.push({ ...base, ...heatPost(heat, lines, where), key: `${TEAM_HEAT_KEY}${leagueId}:${clubSlug(team)}:${lines[0].gameKey}`, at: later(endOf(lines[0]), 50), href: gameHref(leagueId, lines[0].gameKey) });
      }
    }
  }

  // Upcoming games: each side's season so far, the player to watch, and whatever makes it worth a look.
  if (coming.length) {
    const averages = await averagesSoon;
    const playerGames = await playerGamesSoon;
    const gamesOfTeam = new Map<string, GameRow[]>();
    for (const r of playerGames) if (r.team_id) (gamesOfTeam.get(r.team_id) ?? gamesOfTeam.set(r.team_id, []).get(r.team_id)!).push(r);

    // Every team's results in each league, newest first, for records, form and the table.
    type Result = { won: boolean; for: number; against: number; opponent: string; at: string };
    const resultsOf = new Map<string, Map<string, Result[]>>();
    for (const g of seasonGames) {
      const sides = seasonSides.get(g.game_key) ?? [];
      for (const [team, opp] of [[g.hometeam, g.awayteam], [g.awayteam, g.hometeam]]) {
        const mine = sides.find((x) => isSameTeam(x.name, team));
        const theirs = sides.find((x) => x !== mine);
        if (!mine || !theirs || mine.pts === theirs.pts) continue;
        const league = resultsOf.get(g.league_id) ?? resultsOf.set(g.league_id, new Map()).get(g.league_id)!;
        const key = Array.from(league.keys()).find((k) => isSameTeam(k, team)) ?? team;
        (league.get(key) ?? league.set(key, []).get(key)!).push({ won: mine.pts > theirs.pts, for: mine.pts, against: theirs.pts, opponent: opp, at: g.matchtime });
      }
    }
    resultsOf.forEach((league) => league.forEach((rows) => rows.sort((a, b) => b.at.localeCompare(a.at))));
    const tableOf = (leagueId: string) => {
      const league = resultsOf.get(leagueId) ?? new Map<string, Result[]>();
      return Array.from(league.entries())
        .map(([team, rows]) => ({ team, pct: rows.filter((r) => r.won).length / rows.length, diff: rows.reduce((s, r) => s + r.for - r.against, 0) }))
        .sort((a, b) => b.pct - a.pct || b.diff - a.diff);
    };
    const tables = new Map(comingLeagues.map((id) => [id, tableOf(id)]));

    const sideOf = (leagueId: string, team: string): PreviewSide => {
      const league = resultsOf.get(leagueId);
      const key = league && Array.from(league.keys()).find((k) => isSameTeam(k, team));
      const rows = (key && league?.get(key)) || [];
      const table = tables.get(leagueId) ?? [];
      const at = table.findIndex((t) => isSameTeam(t.team, team));
      const star = averages
        .filter((r) => r.league_id === leagueId && isSameTeam(r.team_name, team) && r.avg_pts != null)
        .sort((a, b) => Number(b.avg_pts) - Number(a.avg_pts))[0];
      return {
        team,
        wins: rows.filter((r) => r.won).length,
        losses: rows.filter((r) => !r.won).length,
        rank: rows.length && at >= 0 ? at + 1 : null,
        form: rows.slice(0, 5).map((r) => r.won).reverse(),
        ppg: rows.length ? rows.reduce((s, r) => s + r.for, 0) / rows.length : null,
        oppg: rows.length ? rows.reduce((s, r) => s + r.against, 0) / rows.length : null,
        star: star ? { name: star.player_name, playerId: null, pts: Number(star.avg_pts), reb: Number(star.avg_reb ?? 0), ast: Number(star.avg_ast ?? 0), games: star.games_played } : null,
      };
    };
    const record = (s: PreviewSide) => `${s.wins}–${s.losses}`;

    const previews = coming.map((g) => {
      const comp = compById.get(g.league_id);
      const home = sideOf(g.league_id, g.hometeam);
      const away = sideOf(g.league_id, g.awayteam);
      const lines: string[] = [];
      let badge: string | undefined;
      let weight = 1;

      const played = (s: PreviewSide) => s.wins + s.losses;
      const where = comp ? withoutSeason(comp.name) : "the league";
      if (!played(home) && !played(away)) {
        lines.push(`${g.hometeam} host ${g.awayteam} in ${where}.`);
      } else {
        lines.push(`${g.hometeam} (${record(home)}) host ${g.awayteam} (${record(away)}) in ${where}.`);
      }
      // Top of the table: both in the top three with a few games played.
      if (home.rank && away.rank && home.rank <= 3 && away.rank <= 3 && played(home) >= 3 && played(away) >= 3) {
        const [hi, lo] = home.rank < away.rank ? [home, away] : [away, home];
        lines.push(`It's ${ordinal(hi.rank!)} v ${ordinal(lo.rank!)} in the table.`);
        badge = "Top of the table";
        weight += 3;
      }
      // Who's hot: the same streak and on-a-roll storylines as the website's preview.
      const resultsFor = (team: string): TeamResult[] => {
        const league = resultsOf.get(g.league_id);
        const key = league && Array.from(league.keys()).find((k) => isSameTeam(k, team));
        return ((key && league?.get(key)) || [])
          .filter((r) => r.at < g.matchtime)
          .map((r) => ({ date: r.at, won: r.won, pts: r.for, opp: r.against, opponent: r.opponent }));
      };
      const gamesFor = (side: "home" | "away", teamId: string | null): RecentGame[] =>
        (teamId ? gamesOfTeam.get(teamId) ?? [] : []).flatMap((r) => {
          const when = seasonGameByKey.get(r.game_key)?.matchtime;
          if (!when || !r.player_id || !r.full_name) return [];
          return [{
            playerId: r.player_id, name: r.full_name, side, leagueId: r.league_id, competition: comp?.name ?? "", date: when,
            pts: r.spoints ?? 0, reb: r.sreboundstotal ?? 0, ast: r.sassists ?? 0, stl: r.ssteals ?? 0, blk: r.sblocks ?? 0,
          }];
        });
      const seasonFor = (team: string) => averages
        .filter((r) => r.league_id === g.league_id && isSameTeam(r.team_name, team))
        .map((r) => ({ name: r.player_name, games: r.games_played, pts: Number(r.avg_pts ?? 0), reb: Number(r.avg_reb ?? 0), ast: Number(r.avg_ast ?? 0) }));
      const form: Storyline[] = [
        ...teamFormStorylines({ home: { team: g.hometeam, results: resultsFor(g.hometeam) }, away: { team: g.awayteam, results: resultsFor(g.awayteam) }, competitionName: comp?.name, leagueId: g.league_id }),
        ...playerFormStorylines([...gamesFor("home", g.home_team_id), ...gamesFor("away", g.away_team_id)], {
          gameTime: new Date(g.matchtime), currentLeagueId: g.league_id,
          seasonAverages: { home: seasonFor(g.hometeam), away: seasonFor(g.awayteam) },
          teams: { home: g.hometeam, away: g.awayteam },
        }),
      ].sort((a, b) => b.priority - a.priority).slice(0, 2);
      for (const story of form) {
        lines.push(storylineSentence(story));
        badge ??= previewBadge(story);
        weight += story.priority >= 90 ? 3 : story.priority >= 80 ? 2 : story.priority >= 64 ? 1 : 0;
      }
      // A rematch of a game earlier this season.
      const met = seasonGames
        .filter((x) => x.league_id === g.league_id && ((isSameTeam(x.hometeam, g.hometeam) && isSameTeam(x.awayteam, g.awayteam)) || (isSameTeam(x.hometeam, g.awayteam) && isSameTeam(x.awayteam, g.hometeam))))
        .sort((a, b) => b.matchtime.localeCompare(a.matchtime))[0];
      let lastMeeting: string | null = null;
      if (met) {
        const sides = seasonSides.get(met.game_key) ?? [];
        const [a, b] = [...sides].sort((x, y) => y.pts - x.pts);
        if (a && b && a.pts !== b.pts) {
          const winner = isSameTeam(a.name, g.hometeam) ? g.hometeam : g.awayteam;
          lastMeeting = `${winner} won ${a.pts}–${b.pts} on ${dayMonth(met.matchtime)}`;
          lines.push(`Rematch: ${lastMeeting}.`);
          badge ??= "Rematch";
          weight += 1;
        }
      }
      // The two teams' top scorers, and a duel when both are scoring big.
      if (home.star && away.star) {
        const duel = home.star.pts >= 18 && away.star.pts >= 18;
        lines.push(`${duel ? "Scoring duel" : "Players to watch"}: ${home.star.name} (${home.star.pts.toFixed(1)} PPG) v ${away.star.name} (${away.star.pts.toFixed(1)} PPG).`);
        if (duel) {
          badge ??= "Scoring duel";
          weight += 2;
        }
      }

      const post: FeedPost = {
        key: `preview:${g.game_key}`,
        kind: "preview",
        at: g.matchtime,
        leagueKey: leagueKeyOf(comp),
        leagueId: g.league_id,
        competition: comp?.name ?? null,
        teams: [g.hometeam, g.awayteam],
        playerIds: [],
        headline: `${g.hometeam} v ${g.awayteam}`,
        body: lines.join(" "),
        badge,
        weight,
        href: gameHref(g.league_id, g.game_key),
        team: g.hometeam,
        imageUrl: null,
        visual: {
          type: "preview", leagueId: g.league_id, at: g.matchtime, home, away, lastMeeting,
          // The lead storyline's chart, when it has one, as the first slide.
          story: form[0]?.visual ? { eyebrow: form[0].eyebrow, headline: form[0].headline, side: form[0].side, visual: form[0].visual } : undefined,
        },
      };
      return post;
    });

    // Player ids for the players to watch, so their photos and profiles can load.
    const names = Array.from(new Set(previews.flatMap((p) => p.visual?.type === "preview" ? [p.visual.home.star?.name, p.visual.away.star?.name] : []).filter(Boolean))) as string[];
    if (names.length) {
      const { data: ids } = await supabase
        .from("player_stats")
        .select("player_id, full_name, team_name, league_id")
        .in("league_id", comingLeagues)
        .in("full_name", names)
        .not("player_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000);
      for (const p of previews) {
        if (p.visual?.type !== "preview") continue;
        for (const side of [p.visual.home, p.visual.away]) {
          if (!side.star) continue;
          const hit = (ids ?? []).find((r) => r.league_id === p.leagueId && r.full_name === side.star!.name && isSameTeam(r.team_name, side.team));
          if (hit?.player_id) {
            side.star.playerId = hit.player_id;
            p.playerIds.push(hit.player_id);
          }
        }
      }
    }
    posts.push(...previews);
  }

  // Season boards, one of each per league per round: on/off for its busiest
  // players, the league landscape, and a category's leaders.
  if (played.length) {
    // Each league's boards go up the morning after a round, spread through the
    // day (leaders 9am, landscape 1pm, on/off 6pm), so they don't land on top
    // of the night's results. A league's round is its latest game day whose
    // boards have started going up.
    const roundTip = new Map<string, string>();
    for (const g of [...senior].sort((a, b) => b.matchtime.localeCompare(a.matchtime))) {
      if (roundTip.has(g.league_id)) continue;
      if (Date.parse(ukClock(g.matchtime, 1, 9, spread(g.league_id))) <= Date.now()) roundTip.set(g.league_id, g.matchtime);
    }
    const signedN = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${n1(Math.abs(v))}`;
    const [{ onOffPick, onOffTeams }, leaderRows] = await boardsSoon;

    const teamOf = (playerId: string, leagueId: string) => (onOffTeams ?? []).find((r) => r.player_id === playerId && r.league_id === leagueId)?.team_name ?? "";

    const STATS: Array<{ stat: LeaderStat; label: string; unit: string; col: keyof LeaderRow }> = [
      { stat: "pts", label: "scoring", unit: "points", col: "avg_pts" },
      { stat: "reb", label: "rebounding", unit: "rebounds", col: "avg_reb" },
      { stat: "ast", label: "assists", unit: "assists", col: "avg_ast" },
      { stat: "tpm", label: "threes", unit: "threes", col: "avg_tpm" },
      { stat: "stl", label: "steals", unit: "steals", col: "avg_stl" },
    ];

    played.forEach((leagueId, li) => {
      const comp = compById.get(leagueId);
      const tip = roundTip.get(leagueId);
      if (!tip) return;
      const round = tip.slice(0, 10);
      const boardAt = (hour: number) => ukClock(tip, 1, hour, spread(leagueId));
      const where = comp ? withoutSeason(comp.name) : "the league";
      const base = {
        leagueKey: leagueKeyOf(comp),
        leagueId,
        competition: comp?.name ?? null,
        imageUrl: null,
        href: comp ? `/competition/${comp.slug}` : "/feed",
      };

      const onOff = onOffPick.get(leagueId);
      if (onOff) {
        const top = onOff[0];
        const team = teamOf(top.player_id, leagueId);
        const minutes = Math.round(Number(top.on_secs) / 60);
        posts.push({
          ...base,
          at: boardAt(18),
          key: `onoff:${leagueId}:${round}`,
          kind: "onoff",
          teams: team ? [team] : [],
          playerIds: [top.player_id],
          headline: `${top.player_name}: ${signedN(Number(top.nrtg_diff))} on/off`,
          body:
            `${team || "Their team"} are ${n1(Number(top.nrtg_diff))} points per 100 possessions better with ${top.player_name} on the court this season: ` +
            `${signedN(Number(top.on_nrtg))} with, ${signedN(Number(top.off_nrtg))} without, over ${minutes} minutes. The biggest swing among ${where}'s ten busiest players.`,
          badge: "On/off",
          weight: 3,
          href: `/player/${top.player_id}`,
          team: team || null,
          visual: {
            type: "onoff",
            leagueId,
            players: onOff.map((r) => ({ playerId: r.player_id, name: r.player_name, team: teamOf(r.player_id, leagueId), on: Number(r.on_nrtg), off: Number(r.off_nrtg), minutes: Math.round(Number(r.on_secs) / 60) })),
          },
        });
      }

      // Landscape: every team's points scored against points allowed, three games or more.
      const sideRows = new Map<string, { for: number; against: number; games: number }>();
      for (const g of seasonGames) {
        if (g.league_id !== leagueId) continue;
        const pair = seasonSides.get(g.game_key) ?? [];
        if (pair.length !== 2) continue;
        for (const [me, them] of [[pair[0], pair[1]], [pair[1], pair[0]]]) {
          const key = Array.from(sideRows.keys()).find((k) => isSameTeam(k, me.name)) ?? me.name;
          const row = sideRows.get(key) ?? { for: 0, against: 0, games: 0 };
          row.for += me.pts; row.against += them.pts; row.games += 1;
          sideRows.set(key, row);
        }
      }
      const land = Array.from(sideRows.entries())
        .filter(([, r]) => r.games >= 3)
        .map(([team, r]) => ({ team, ppg: r.for / r.games, oppg: r.against / r.games, games: r.games }));
      if (land.length >= 6) {
        const attack = [...land].sort((a, b) => b.ppg - a.ppg)[0];
        const defence = [...land].sort((a, b) => a.oppg - b.oppg)[0];
        const margin = [...land].sort((a, b) => b.ppg - b.oppg - (a.ppg - a.oppg))[0];
        posts.push({
          ...base,
          at: boardAt(13),
          key: `landscape:${leagueId}:${round}`,
          kind: "landscape",
          teams: [],
          playerIds: [],
          headline: `${where}: the landscape`,
          body:
            `Best attack: ${attack.team} (${n1(attack.ppg)} a game). Best defence: ${defence.team} (${n1(defence.oppg)} allowed). ` +
            `Biggest margin: ${margin.team} (${signedN(margin.ppg - margin.oppg)}). Top right is where you want to be.`,
          badge: "League landscape",
          weight: 3,
          team: null,
          visual: { type: "landscape", leagueId, teams: land },
        });
      }

      // Leaders: one category per round, rotating, for players with three games or more.
      const day = Math.floor(Date.parse(round) / 86_400_000);
      const pick = STATS[(day + li) % STATS.length];
      const rows = leaderRows
        .filter((r) => r.league_id === leagueId && r[pick.col] != null)
        .sort((a, b) => Number(b[pick.col]) - Number(a[pick.col]))
        .slice(0, 5);
      if (rows.length >= 3 && Number(rows[0][pick.col]) > 0) {
        const v = (r: LeaderRow) => Number(r[pick.col]);
        posts.push({
          ...base,
          at: boardAt(9),
          key: `leaders:${leagueId}:${pick.stat}:${round}`,
          kind: "leaders",
          teams: [rows[0].team_name],
          playerIds: [],
          headline: `${where} leaders: ${pick.label}`,
          body: `${rows[0].player_name} leads with ${n1(v(rows[0]))} ${pick.unit} a game, ahead of ${rows[1].player_name} (${n1(v(rows[1]))}) and ${rows[2].player_name} (${n1(v(rows[2]))}).`,
          badge: "Leaders",
          weight: 3,
          team: rows[0].team_name,
          visual: { type: "leaders", leagueId, stat: pick.stat, rows: rows.map((r) => ({ name: r.player_name, team: r.team_name, value: v(r), games: r.games_played, playerId: null })) },
        });
      }
    });
  }

  for (const a of articles ?? []) {
    const tags = (a.news_article_tags ?? []) as Array<{ kind: string; key: string; label: string }>;
    const leagueTag = tags.find((t) => t.kind === "league");
    const compTag = tags.find((t) => t.kind === "competition");
    posts.push({
      key: `news:${a.id}`,
      kind: "news",
      at: a.published_at,
      leagueKey: leagueTag ? `league:${leagueTag.key}` : compTag ? leagueKeyOf(compBySlug.get(compTag.key)) : null,
      leagueId: null,
      competition: leagueTag?.label ?? compTag?.label ?? null,
      teams: tags.filter((t) => t.kind === "team").map((t) => t.label),
      playerIds: [],
      headline: a.title,
      body: a.summary ?? "",
      href: `/news/${a.slug || a.id}`,
      weight: 3,
      team: null,
      imageUrl: a.image_url,
    });
  }

  // Headlines from the leagues' own sites. A couple a day from each, and lighter than our own posts.
  for (const s of cappedPerDay(leagueNews)) {
    const league = newsLeague(s.league_key);
    posts.push({
      key: `leaguenews:${s.id}`,
      kind: "news",
      at: s.published_at,
      leagueKey: s.league_key,
      leagueId: s.league_id,
      competition: league?.label ?? null,
      teams: s.teams,
      playerIds: [],
      headline: s.title,
      body: s.summary ?? "",
      href: s.url,
      from: newsSourceName(s.source),
      weight: 1,
      // The clubs' logos are filed under the name the feed uses, without "Women".
      team: s.lead_team ? feedName(s.lead_team) : null,
      leagueLogo: league ? ((brands ?? []) as LeagueBrandRow[]).find((b) => b.slug === league.brand)?.logo_url : null,
      imageUrl: null,
    });
  }

  posts.push(...mediaPosts);

  // The leagues in the Feed, busiest first, for the pick-your-leagues chips.
  const leagues = new Map<string, FeedLeague>();
  const optionByKey = new Map(lk.options(Array.from(compById.values())).map((o) => [o.key, o]));
  for (const p of posts) {
    if (!p.leagueKey) continue;
    const label = optionByKey.get(p.leagueKey)?.label ?? p.competition ?? p.leagueKey;
    const l = leagues.get(p.leagueKey) ?? { key: p.leagueKey, label, leagueId: p.leagueId, posts: 0 };
    l.posts += 1;
    l.leagueId ??= p.leagueId;
    leagues.set(p.leagueKey, l);
  }

  return { posts, leagues: Array.from(leagues.values()).sort((a, b) => b.posts - a.posts) };
}

/** Lower comes first: 0 is about who you follow, 1 your leagues, 2 everything else. */
function tierOf(post: FeedPost, follows: Follow[], myPlayerId: string | null): number {
  const players = new Set(follows.filter((f) => f.kind === "player").flatMap((f) => f.player_ids));
  if (myPlayerId) players.add(myPlayerId);
  const teams = follows.filter((f) => f.kind === "team");
  if (post.playerIds.some((id) => players.has(id))) return 0;
  if (post.teams.some((t) => teams.some((f) => f.label === t || clubSlug(t) === f.key))) return 0;
  if (post.leagueKey && follows.some((f) => f.kind === "league" && f.key === post.leagueKey)) return 1;
  return 2;
}

export type FeedMode = "following" | "latest" | "popular";

/**
 * When a post went up: when its game finished (or a little after, for the
 * night's standouts), an article's publish time, a board's slot the next day,
 * or for a preview mid-morning two days before tip-off. Posts whose time
 * hasn't come yet stay hidden until it does, so the Feed fills through the week.
 */
export const postedAt = (p: FeedPost) => (p.kind === "preview" ? ukClock(p.at, -2, 10, spread(p.key)) : p.at);

/** Every post's like count, for ranking Popular. */
function useAllLikeCounts(keys: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["feed-like-counts-all", keys.length, keys[0] ?? ""],
    enabled: enabled && keys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, number>> => {
      const { data } = await supabase.rpc("feed_like_counts", { keys });
      const out: Record<string, number> = {};
      for (const row of (data ?? []) as Array<{ post_key: string; likes: number }>) out[row.post_key] = Number(row.likes);
      return out;
    },
  });
}

/**
 * The Feed in one of three orders, like X's tabs:
 * - following: only the players, teams and leagues you follow, newest first;
 * - latest: everything, newest first;
 * - popular: likes and how much a post deserves a look, fading with age.
 * Previews of other leagues' games only appear when they have a hook (a weight of 3 or more),
 * and other leagues' teams heating up only when it's a strong one (4 or more).
 */
export function useFeed(mode: FeedMode, enabled = true) {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const query = useQuery({ queryKey: ["feed"], queryFn: loadFeed, enabled, staleTime: 2 * 60 * 1000, refetchInterval: 5 * 60 * 1000 });
  // A minute's tick, so scheduled posts appear when their time comes.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / MINUTE));
  useEffect(() => {
    const id = window.setInterval(() => setMinute(Math.floor(Date.now() / MINUTE)), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const myPlayerId = claim?.status === "approved" ? claim.player_id : null;
  const allKeys = useMemo(() => (query.data?.posts ?? []).map((p) => p.key), [query.data]);
  const { data: likeCounts } = useAllLikeCounts(allKeys, mode === "popular");

  const posts = useMemo(() => {
    const now = minute * MINUTE + MINUTE;
    const all = (query.data?.posts ?? [])
      .filter((p) => Date.parse(postedAt(p)) <= now)
      .map((p) => ({ ...p, tier: tierOf(p, follows, myPlayerId) }));
    const newest = (a: FeedPost, b: FeedPost) => postedAt(b).localeCompare(postedAt(a)) || b.weight - a.weight;
    if (mode === "following") return all.filter((p) => p.tier <= 1).sort(newest);
    const shown = all.filter((p) =>
      p.kind === "preview" ? p.tier <= 1 || p.weight >= 3
      : p.key.startsWith(TEAM_HEAT_KEY) ? p.tier <= 1 || p.weight >= 4
      : true);
    if (mode === "latest") return shown.sort(newest);
    const score = (p: FeedPost) => {
      const hours = Math.max(0, (now - new Date(postedAt(p)).getTime()) / 3_600_000);
      return (1 + p.weight + 4 * (likeCounts?.[p.key] ?? 0)) / Math.pow(hours + 6, 0.7);
    };
    return shown.map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s).map((x) => x.p);
  }, [query.data, follows, myPlayerId, mode, likeCounts, minute]);

  return { ...query, posts, leagues: query.data?.leagues ?? [] };
}

const likesKey = (userId: string | undefined, keys: string[]) => ["feed-likes", userId ?? null, keys.join("|")] as const;

export interface LikeState { count: number; mine: boolean }

/** Like counts for these posts, and which of them the signed-in user liked. */
export function useFeedLikes(postKeys: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: likesKey(user?.id, postKeys),
    enabled: postKeys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, LikeState>> => {
      const [{ data: counts }, mineRes] = await Promise.all([
        supabase.rpc("feed_like_counts", { keys: postKeys }),
        user
          ? supabase.from("feed_likes").select("post_key").in("post_key", postKeys)
          : Promise.resolve({ data: [] as { post_key: string }[] }),
      ]);
      const mine = new Set((mineRes.data ?? []).map((r) => r.post_key));
      const out: Record<string, LikeState> = {};
      for (const k of postKeys) out[k] = { count: 0, mine: mine.has(k) };
      for (const row of (counts ?? []) as Array<{ post_key: string; likes: number }>) {
        out[row.post_key] = { count: Number(row.likes), mine: mine.has(row.post_key) };
      }
      return out;
    },
  });
}

export function useToggleLike(postKeys: string[]) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = likesKey(user?.id, postKeys);
  return useMutation({
    mutationFn: async ({ postKey, liked }: { postKey: string; liked: boolean }) => {
      if (!user) throw new Error("Sign in to like posts");
      const { error } = liked
        ? await supabase.from("feed_likes").delete().match({ post_key: postKey, user_id: user.id })
        : await supabase.from("feed_likes").insert({ post_key: postKey, user_id: user.id });
      if (error) throw error;
    },
    onMutate: async ({ postKey, liked }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Record<string, LikeState>>(key);
      queryClient.setQueryData<Record<string, LikeState>>(key, (all = {}) => {
        const cur = all[postKey] ?? { count: 0, mine: false };
        return { ...all, [postKey]: { count: Math.max(0, cur.count + (liked ? -1 : 1)), mine: !liked } };
      });
      return { previous };
    },
    onSuccess: (_data, { liked }) => {
      if (!liked) track("post_liked");
    },
    onError: (_e, _v, context) => queryClient.setQueryData(key, context?.previous),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}

// ── Pick the winner (public.feed_picks, supabase/migrations/20261107_feed_picks.sql) ──

export type PickSide = "home" | "away";
export interface PickState { home: number; away: number; mine: PickSide | null }

const picksKey = (userId: string | undefined, keys: string[]) => ["feed-picks", userId ?? null, keys.join("|")] as const;

/** The home/away split for these previews, and the signed-in user's own pick. */
export function useFeedPicks(postKeys: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: picksKey(user?.id, postKeys),
    enabled: postKeys.length > 0,
    staleTime: 30 * 1000,
    queryFn: async (): Promise<Record<string, PickState>> => {
      const [{ data: counts }, mineRes] = await Promise.all([
        supabase.rpc("feed_pick_counts", { keys: postKeys }),
        user
          ? supabase.from("feed_picks").select("post_key, pick").in("post_key", postKeys)
          : Promise.resolve({ data: [] as Array<{ post_key: string; pick: PickSide }> }),
      ]);
      const mine = new Map((mineRes.data ?? []).map((r) => [r.post_key, r.pick as PickSide]));
      const out: Record<string, PickState> = {};
      for (const k of postKeys) out[k] = { home: 0, away: 0, mine: mine.get(k) ?? null };
      for (const row of (counts ?? []) as Array<{ post_key: string; home: number; away: number }>) {
        out[row.post_key] = { home: Number(row.home), away: Number(row.away), mine: mine.get(row.post_key) ?? null };
      }
      return out;
    },
  });
}

/** Makes or changes a pick, showing it straight away and undoing that if the save fails. */
export function useSetPick(postKeys: string[]) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = picksKey(user?.id, postKeys);
  return useMutation({
    mutationFn: async ({ postKey, pick }: { postKey: string; pick: PickSide }) => {
      if (!user) throw new Error("Sign in to pick a winner");
      const { error } = await supabase
        .from("feed_picks")
        .upsert({ post_key: postKey, user_id: user.id, pick, updated_at: new Date().toISOString() }, { onConflict: "post_key,user_id" });
      if (error) throw error;
    },
    onMutate: async ({ postKey, pick }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Record<string, PickState>>(key);
      queryClient.setQueryData<Record<string, PickState>>(key, (all = {}) => {
        const cur = all[postKey] ?? { home: 0, away: 0, mine: null };
        const next = { ...cur, mine: pick };
        if (cur.mine) next[cur.mine] = Math.max(0, next[cur.mine] - 1);
        next[pick] += 1;
        return { ...all, [postKey]: next };
      });
      return { previous };
    },
    onSuccess: () => track("picks_made", { where: "feed", count: 1 }),
    onError: (_e, _v, context) => queryClient.setQueryData(key, context?.previous),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}

// ── Unread badge ───────────────────────────────────────────────────────────

const SEEN_KEY = "feed-seen-at";
const readSeen = (): string | null => {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
};

/** Opening the Feed clears its badge: posts up to now count as seen. */
export function markFeedSeen() {
  try {
    localStorage.setItem(SEEN_KEY, new Date().toISOString());
  } catch {
    /* private mode: the badge just won't remember */
  }
  window.dispatchEvent(new Event("feed-seen"));
}

/**
 * How many posts in your Following feed went up since you last opened the
 * Feed, for the tab bar's badge. Signed-in only. The very first time it starts
 * counting from now rather than badging the whole backlog.
 */
export function useFeedUnread(): number {
  const { user } = useAuth();
  const { posts, data } = useFeed("following", !!user);
  const [seen, setSeen] = useState(readSeen);
  useEffect(() => {
    const onSeen = () => setSeen(readSeen());
    window.addEventListener("feed-seen", onSeen);
    return () => window.removeEventListener("feed-seen", onSeen);
  }, []);
  useEffect(() => {
    if (user && data && !seen) markFeedSeen();
  }, [user, data, seen]);

  if (!user || !seen) return 0;
  const since = Date.parse(seen);
  const now = Date.now();
  return posts.filter((p) => {
    const t = Date.parse(postedAt(p));
    return t > since && t <= now;
  }).length;
}
