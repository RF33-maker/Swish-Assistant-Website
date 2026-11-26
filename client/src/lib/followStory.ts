import { useMemo } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { loadLeagueResults, type LeagueResults, type TableRow } from "@/lib/leagueTables";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { isYouthCompetition } from "@shared/youth";
import { computeSwishScore } from "@shared/swishScore";
import { PHOTO_COLUMNS, creditLine, photoSrcSet, photoUrl, type Photo } from "@/lib/mediaSpotlight";
import type { Follow } from "@/lib/follows";
import type { ShotData } from "@/components/ShotChart";
import type { ScoreGame, ScoresPayload } from "@/lib/scores";
import { clubSlug, isSameTeam } from "@shared/teamIdentity";

/**
 * What a Following story shows for one face on the app Home: a player's (or
 * your own) latest game, shot chart, scoring run and tagged photos, or a
 * team's latest result, table, run of results, shot chart and photos. Each
 * loader reads public data only, and everything is shaped here so the story
 * viewer only has to draw it.
 */

/** Who's on the Following rail: your own profile, then leagues, teams and players. */
export type FollowItem =
  | { id: string; kind: "you"; playerId: string; name: string; team: string | null }
  | { id: string; kind: "league"; follow: Follow }
  | { id: string; kind: "team"; follow: Follow }
  | { id: string; kind: "player"; follow: Follow };

export interface Result { won: boolean; ours: number; theirs: number }

/** Whether a schedule's team name is this followed team ("X" and "X Senior Men I" are the same club). */
export const isOurs = (follow: Pick<Follow, "label" | "key">, team: string) =>
  team === follow.label || clubSlug(team) === follow.key || isSameTeam(team, follow.label);

/** "16:47" → 1007 seconds; a bare number is minutes. */
export function secondsOf(raw: unknown): number {
  const m = String(raw ?? "").match(/^(\d+)(?::(\d+))?/);
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : 0;
}

/** Seasons run from August, so a season's games are those since the 1st of August before its latest one. */
export function seasonStart(iso: string): string {
  const y = Number(iso.slice(0, 4));
  return `${Number(iso.slice(5, 7)) >= 8 ? y : y - 1}-08-01`;
}

/** "Now" as UK wall-clock in the same UTC-stored form as match times. */
export function ukNowMs(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}

/** Some feeds send surnames in capitals. */
export const nameCase = (s: string) =>
  s === s.toUpperCase()
    ? s.toLowerCase().split(/([\s'-])/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("")
    : s;

/** A team's live game, else its next tip-off this week, from the scores the Home page already loads. */
export function scoresGame(matches: (team: string) => boolean, scores: ScoresPayload | undefined): { game: ScoreGame; live: boolean } | null {
  if (!scores) return null;
  const plays = (g: ScoreGame) => matches(g.home_team) || matches(g.away_team);
  const live = scores.live.find(plays);
  if (live) return { game: live, live: true };
  const next = scores.upcoming.games.find(plays);
  return next ? { game: next, live: false } : null;
}

/* ------------------------------------------------------------ the people */

/** The ids a profile groups together, the same way the player page does. */
export function usePlayerIdentity(playerId: string | undefined) {
  return useQuery({
    queryKey: ["player-identity", playerId],
    enabled: !!playerId,
    staleTime: 60 * 60 * 1000,
    queryFn: async (): Promise<string[]> => {
      const res = await fetch(`/api/player-identities/for-player/${playerId}`);
      const ids: string[] = res.ok ? ((await res.json()).identity?.playerIds ?? []) : [];
      return Array.from(new Set([playerId!, ...ids]));
    },
  });
}

/** A headshot from any of these player rows, the cut-out first. */
export function usePlayerPhoto(playerIds: string[]) {
  return useQuery({
    queryKey: ["player-photo", [...playerIds].sort().join(",")],
    enabled: playerIds.length > 0,
    staleTime: 60 * 60 * 1000,
    queryFn: async (): Promise<string | null> => {
      const { data } = await supabase.from("players").select("photo_path, photo_path_bg_removed").in("id", playerIds);
      const row = (data ?? []).find((p) => p.photo_path_bg_removed || p.photo_path);
      const path = row ? (row.photo_path_bg_removed || row.photo_path) as string : null;
      return path ? supabase.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;
    },
  });
}

/* ------------------------------------------------------------ photos */

export interface StoryPhoto {
  id: string;
  src: string;
  srcSet: string;
  color: string | null;
  event: string | null;
  date: string | null;
  credit: string;
  photographerSlug: string;
}

/** A player's photos get slides of their own; a team's also sit behind its stat cards. */
const STORY_PHOTOS = { player: 3, team: 10 } as const;

/**
 * Creators' photos of this player or team, newest first. Only photos their
 * creator cleared for use with credit, and the credit always goes with them.
 * A team also gets the untagged photos of creators who list it as their team
 * (the way the Feed credits them), unless a photo is tagged with another team.
 */
async function loadStoryPhotos(kind: "player" | "team", name: string): Promise<StoryPhoto[]> {
  const sameName = (a: string) => (kind === "team" ? isSameTeam(a, name) : a.trim().toLowerCase() === name.trim().toLowerCase());
  const [{ data: tags }, { data: creators }] = await Promise.all([
    supabase.from("photo_tags").select("photo_id, tag_type, tag_value").in("tag_type", ["player", "team"]).limit(5000),
    supabase.from("photographers").select("id, slug, display_name, handle, credit_line, teams, status").neq("status", "hidden"),
  ]);
  const tagged = new Set((tags ?? []).filter((t) => t.tag_type === kind && sameName(String(t.tag_value ?? ""))).map((t) => t.photo_id as string));
  const teamTags = new Map<string, string[]>();
  for (const t of tags ?? []) {
    if (t.tag_type === "team") (teamTags.get(t.photo_id) ?? teamTags.set(t.photo_id, []).get(t.photo_id)!).push(String(t.tag_value ?? ""));
  }
  const linked = kind === "team"
    ? (creators ?? []).filter((c) => ((c.teams ?? []) as string[]).some((t) => isSameTeam(t, name))).map((c) => c.id as string)
    : [];
  if (!tagged.size && !linked.length) return [];

  const photosQuery = () => supabase.from("photos").select(PHOTO_COLUMNS);
  const usable = (q: ReturnType<typeof photosQuery>) => q.eq("is_public", true).eq("permission", "use_with_credit");
  const [byTag, byCreator] = await Promise.all([
    tagged.size ? usable(photosQuery()).in("id", Array.from(tagged)).limit(60) : Promise.resolve({ data: [] }),
    linked.length ? usable(photosQuery()).in("photographer_id", linked).order("created_at", { ascending: false }).limit(120) : Promise.resolve({ data: [] }),
  ]);
  const seen = new Set<string>();
  const photos = [...((byTag.data ?? []) as Photo[]), ...((byCreator.data ?? []) as Photo[])].filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    // A creator's own team photo that's tagged with somebody else belongs to them.
    const others = teamTags.get(p.id);
    return tagged.has(p.id) || !others?.length || others.some((t) => isSameTeam(t, name));
  });
  // Newest taken first. A photo with no capture date can't say how recent it
  // is (its upload date can be months after the game), so it goes after.
  photos.sort((a, b) => (b.taken_at ? 1 : 0) - (a.taken_at ? 1 : 0) || (b.taken_at ?? b.created_at).localeCompare(a.taken_at ?? a.created_at));

  const byId = new Map((creators ?? []).map((c) => [c.id as string, c]));
  return photos.slice(0, STORY_PHOTOS[kind]).flatMap((p) => {
    const c = byId.get(p.photographer_id);
    if (!c) return [];
    return [{
      id: p.id,
      src: photoUrl(p, "medium"),
      srcSet: photoSrcSet(p),
      color: p.dominant_color,
      event: p.event_name?.trim() || null,
      date: p.taken_at,
      credit: creditLine(c as never),
      photographerSlug: String(c.slug),
    }];
  });
}

/* ------------------------------------------------------------ players */

export interface PlayerGameLine {
  gameKey: string;
  leagueId: string | null;
  date: string | null;
  team: string | null;
  opponent: string | null;
  home: boolean | null;
  result: Result | null;
  min: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  fg: [number, number];
  three: [number, number];
  ft: [number, number];
}

export interface PlayerStory {
  /** This season's games, newest first. */
  games: PlayerGameLine[];
  position: string | null;
  /** Shots from the latest game. */
  shots: ShotData[];
  photos: StoryPhoto[];
}

async function loadPlayerStory(playerIds: string[], name: string): Promise<PlayerStory> {
  const [{ data: rows }, photos] = await Promise.all([
    supabase
      .from("player_stats")
      .select("game_key, league_id, team_name, sminutes, spoints, sreboundstotal, sassists, ssteals, sblocks, sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted, playingposition")
      .in("player_id", playerIds)
      .order("created_at", { ascending: false })
      .limit(80),
    loadStoryPhotos("player", name).catch(() => [] as StoryPhoto[]),
  ]);
  const seen = new Set<string>();
  const played = (rows ?? []).filter((r) => {
    if (!r.game_key || secondsOf(r.sminutes) === 0 || seen.has(r.game_key)) return false;
    seen.add(r.game_key);
    return true;
  });
  if (!played.length) return { games: [], position: null, shots: [], photos };

  const keys = played.map((r) => r.game_key as string);
  const [{ data: schedule }, { data: sides }] = await Promise.all([
    supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").in("game_key", keys),
    supabase.from("team_stats").select("game_key, name, tot_spoints").in("game_key", keys),
  ]);
  const when = new Map((schedule ?? []).map((g) => [g.game_key, g]));
  const scores = new Map<string, Array<{ name: string; pts: number | null }>>();
  for (const s of sides ?? []) (scores.get(s.game_key) ?? scores.set(s.game_key, []).get(s.game_key)!).push({ name: s.name, pts: s.tot_spoints });

  const lines: PlayerGameLine[] = played.map((r) => {
    const game = when.get(r.game_key);
    const own = String(r.team_name ?? "");
    const home = game ? game.hometeam === own || (game.awayteam !== own && isSameTeam(game.hometeam, own)) : null;
    const pair = scores.get(r.game_key) ?? [];
    const us = pair.find((t) => t.name === own) ?? pair.find((t) => isSameTeam(t.name, own));
    const them = pair.find((t) => t !== us);
    return {
      gameKey: r.game_key as string,
      leagueId: r.league_id ?? null,
      date: game?.matchtime ?? null,
      team: own || null,
      opponent: game ? (home ? game.awayteam : game.hometeam) : null,
      home,
      result: us?.pts != null && them?.pts != null && us.pts !== them.pts ? { won: us.pts > them.pts, ours: us.pts, theirs: them.pts } : null,
      min: Math.round(secondsOf(r.sminutes) / 60),
      pts: r.spoints ?? 0,
      reb: r.sreboundstotal ?? 0,
      ast: r.sassists ?? 0,
      stl: r.ssteals ?? 0,
      blk: r.sblocks ?? 0,
      fg: [r.sfieldgoalsmade ?? 0, r.sfieldgoalsattempted ?? 0],
      three: [r.sthreepointersmade ?? 0, r.sthreepointersattempted ?? 0],
      ft: [r.sfreethrowsmade ?? 0, r.sfreethrowsattempted ?? 0],
    };
  });
  // created_at is the order rows arrived, not the order games were played.
  lines.sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const latest = lines[0];
  const from = latest.date ? seasonStart(latest.date) : "";
  const games = latest.date ? lines.filter((g) => String(g.date ?? "") >= from) : [latest];

  const { data: shots } = await supabase
    .from("shot_chart")
    .select("x, y, success, shot_type")
    .eq("game_key", latest.gameKey)
    .in("player_id", playerIds);

  const position = played.find((r) => r.playingposition)?.playingposition ?? null;
  return { games, position: position ? String(position) : null, shots: (shots ?? []) as ShotData[], photos };
}

/* ------------------------------------------------------------ teams */

export interface TeamGame {
  gameKey: string;
  date: string;
  opponent: string;
  home: boolean;
  result: Result;
}

export interface TeamStory {
  leagueId: string;
  /** Results in the competition it was followed from, newest first. */
  games: TeamGame[];
  table: { pool: string | null; rows: TableRow[]; at: number } | null;
  /** The latest game's top scorers for this team. */
  leaders: Array<{ name: string; pts: number; reb: number; ast: number }>;
  /** Shots from the latest game. */
  shots: ShotData[];
  next: { gameKey: string; date: string; opponent: string; home: boolean } | null;
  /** Newest first: tagged with the team, or by a creator who lists it as their team. */
  photos: StoryPhoto[];
}

/** One competition's results, shared with the rail and the Home tables. */
export const leagueResults = (client: QueryClient, leagueId: string): Promise<LeagueResults> =>
  client.fetchQuery({ queryKey: ["league-results", leagueId], queryFn: () => loadLeagueResults([leagueId]), staleTime: 5 * 60 * 1000 });

async function loadTeamStory(client: QueryClient, follow: Follow): Promise<TeamStory | null> {
  const lid = follow.league_id;
  const photos = loadStoryPhotos("team", follow.label).catch(() => [] as StoryPhoto[]);
  if (!lid) return null;
  const ours = (team: string) => isOurs(follow, team);
  const [results, { data: schedule }] = await Promise.all([
    leagueResults(client, lid),
    supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").eq("league_id", lid).order("matchtime", { ascending: true }).limit(1000),
  ]);

  const tableOf = results.tables.find((t) => t.rows.some((r) => ours(r.team)));
  const table = tableOf ? { pool: tableOf.pool, rows: tableOf.rows, at: tableOf.rows.findIndex((r) => ours(r.team)) } : null;

  const finals = new Map<string, Array<{ name: string; pts: number }>>();
  for (const s of results.scores) (finals.get(s.game_key) ?? finals.set(s.game_key, []).get(s.game_key)!).push(s);
  const mine = (schedule ?? []).filter((g) => ours(g.hometeam) || ours(g.awayteam));
  const games: TeamGame[] = mine
    .flatMap((g) => {
      const pair = finals.get(g.game_key) ?? [];
      const us = pair.find((s) => ours(s.name));
      const them = pair.find((s) => s !== us);
      if (!us || !them || us.pts === them.pts) return [];
      const home = ours(g.hometeam);
      return [{ gameKey: g.game_key, date: g.matchtime, opponent: home ? g.awayteam : g.hometeam, home, result: { won: us.pts > them.pts, ours: us.pts, theirs: them.pts } }];
    })
    .reverse();
  const now = ukNowMs();
  const upcoming = mine.find((g) => !finals.has(g.game_key) && Date.parse(g.matchtime) > now - 3 * 3_600_000);

  let leaders: TeamStory["leaders"] = [];
  let shots: ShotData[] = [];
  if (games[0]) {
    const key = games[0].gameKey;
    const [{ data: box }, { data: shotRows }] = await Promise.all([
      supabase.from("player_stats").select("player_id, familyname, firstname, full_name, team_name, spoints, sreboundstotal, sassists").eq("game_key", key).limit(40),
      supabase.from("shot_chart").select("x, y, success, shot_type, player_id").eq("game_key", key),
    ]);
    const ourBox = (box ?? []).filter((p) => p.team_name && ours(p.team_name));
    leaders = [...ourBox]
      .sort((a, b) => (b.spoints ?? 0) - (a.spoints ?? 0))
      .slice(0, 3)
      .map((p) => ({ name: nameCase(String(p.full_name || [p.firstname, p.familyname].filter(Boolean).join(" ") || "")), pts: p.spoints ?? 0, reb: p.sreboundstotal ?? 0, ast: p.sassists ?? 0 }));
    // Shots carry the shooter, and the box score says which side they played for.
    const ourIds = new Set(ourBox.map((p) => p.player_id).filter(Boolean));
    shots = ((shotRows ?? []) as Array<ShotData & { player_id: string | null }>).filter((s) => s.player_id && ourIds.has(s.player_id));
  }

  return {
    leagueId: lid,
    games,
    table,
    leaders,
    shots,
    next: upcoming ? { gameKey: upcoming.game_key, date: upcoming.matchtime, opponent: ours(upcoming.hometeam) ? upcoming.awayteam : upcoming.hometeam, home: ours(upcoming.hometeam) } : null,
    photos: await photos,
  };
}

/* ------------------------------------------------------------ leagues */

/**
 * A followed league is a key ("league:<brand>", "competition:<slug>"), and
 * the competitions behind it change every season. Every public competition
 * and brand, once, to sort out which ones a key covers.
 */
interface KeyComps { comps: LeagueCompRow[]; brands: LeagueBrandRow[] }
const KEY_COMPS = ["league-key-comps"] as const;
async function loadKeyComps(): Promise<KeyComps> {
  const [{ data: comps }, { data: brands }] = await Promise.all([
    supabase.from("competitions").select(COMP_COLUMNS).eq("is_public", true),
    supabase.from("leagues").select(BRAND_COLUMNS),
  ]);
  return { comps: (comps ?? []) as LeagueCompRow[], brands: (brands ?? []) as LeagueBrandRow[] };
}

/**
 * A league's name short enough for the 76px under its face, never cut:
 * "NBL Division One" → "NBL D1", "British Championship Basketball" → "BCB".
 */
export function shortLeagueName(label: string): string {
  const nums: Record<string, string> = { one: "1", two: "2", three: "3", four: "4" };
  const s = label.replace(/\bDivision\s+(One|Two|Three|Four|\d)\b/gi, (_, n: string) => `D${nums[n.toLowerCase()] ?? n}`).trim();
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length < 2 || (words.length === 2 && words.every((w) => w.length <= 9))) return s;
  // Acronyms stay as they are; the other words give their first letter.
  return words
    .map((w, i) => (/^[A-Z0-9]{2,}$/.test(w) ? `${i ? " " : ""}${w} ` : w.charAt(0).toUpperCase()))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cups and play-offs sit beside a league's season; its table and leaders come from the season itself. */
export const isCupName = (name: string) => /\b(cup|trophy|shield|plate|play-?offs?|finals?)\b/i.test(name);

/** Every competition a league key covers, past seasons and cups included, without youth sides. */
function keyCompetitions(all: KeyComps, key: string): LeagueCompRow[] {
  const lk = leagueKeys(all.comps, all.brands);
  return all.comps.filter((c) => lk.keyOf(c) === key && !isYouthCompetition(c));
}

/** The competition ids behind a followed league, for its face on the rail. */
export function useLeagueIds(follow: Follow | null): string[] {
  const { data } = useQuery({ queryKey: KEY_COMPS, queryFn: loadKeyComps, staleTime: 30 * 60 * 1000, enabled: !!follow });
  return useMemo(() => (follow && data ? keyCompetitions(data, follow.key).map((c) => c.league_id) : []), [follow, data]);
}

/** When a followed league last finished a game, so its face can say there's something new. */
export function useLeagueLatestFinal(key: string | undefined, leagueIds: string[]) {
  return useQuery({
    queryKey: ["following-league-latest", key, leagueIds.length],
    enabled: !!key && leagueIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<string | null> => {
      const { data } = await supabase
        .from("game_schedule")
        .select("matchtime")
        .eq("status", "final")
        .in("league_id", leagueIds)
        .lte("matchtime", new Date(ukNowMs() + 3 * 3_600_000).toISOString())
        .order("matchtime", { ascending: false })
        .limit(1);
      return data?.[0]?.matchtime ? String(data[0].matchtime) : null;
    },
  });
}

export interface LeagueGame {
  gameKey: string;
  leagueId: string;
  date: string;
  home: string;
  away: string;
  homePts: number | null;
  awayPts: number | null;
}

export interface LeagueTopLine {
  name: string;
  team: string;
  leagueId: string;
  photo: string | null;
  gameKey: string;
  date: string;
  opponent: string | null;
  home: boolean | null;
  result: Result | null;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  score: number;
}

export interface LeagueStory {
  /** Every competition the follow covers, to pick its games out of the live scores. */
  leagueIds: string[];
  /** When it last finished a game (the face's "new" ring goes once this is seen). */
  latestFinal: string | null;
  /** The season competition the table and leaders come from; "Open league" goes here. */
  comp: { leagueId: string; slug: string; name: string } | null;
  /** The latest round's results (a weekend's worth), newest first, cups included. */
  results: LeagueGame[];
  /** The latest round's best line by Swish Score. */
  top: LeagueTopLine | null;
  tables: Array<{ pool: string | null; rows: TableRow[] }>;
  /** Points a game this season, the league page's way (40% of the leader's games to count). */
  leaders: Array<{ name: string; team: string; ppg: number; games: number }>;
  /** The next round's fixtures, cups included. */
  next: LeagueGame[];
}

const DAY_MS = 86_400_000;
const dayOf = (iso: string) => Date.parse(iso.slice(0, 10));
/** A round is a weekend's games: the latest (or next) day and the two before (or after) it. */
const ROUND_DAYS = 2;

/** All of a query's rows, a thousand at a time. */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>, max = 8000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data } = await page(from, from + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function loadLeagueStory(client: QueryClient, follow: Follow): Promise<LeagueStory> {
  const empty: LeagueStory = { leagueIds: [], latestFinal: null, comp: null, results: [], top: null, tables: [], leaders: [], next: [] };
  const all = await client.fetchQuery({ queryKey: KEY_COMPS, queryFn: loadKeyComps, staleTime: 30 * 60 * 1000 });
  const comps = keyCompetitions(all, follow.key);
  if (!comps.length) return empty;
  const ids = comps.map((c) => c.league_id);
  const now = ukNowMs();
  const { data: schedule } = await supabase
    .from("game_schedule")
    .select("game_key, league_id, matchtime, hometeam, awayteam, status")
    .in("league_id", ids)
    .gte("matchtime", new Date(now - 300 * DAY_MS).toISOString())
    .lte("matchtime", new Date(now + 90 * DAY_MS).toISOString())
    .order("matchtime", { ascending: true })
    .limit(3000);
  const games = (schedule ?? []).filter((g) => g.game_key && g.matchtime);
  const finals = games.filter((g) => g.status === "final" && Date.parse(g.matchtime) <= now + 3 * 3_600_000);
  const lastFinal = finals[finals.length - 1];
  const from = seasonStart(lastFinal?.matchtime ?? new Date(now).toISOString());
  const season = games.filter((g) => String(g.matchtime) >= from);

  // This season's competition: the league's own (not a cup) with the latest result.
  const latestBy = new Map<string, string>();
  for (const g of finals) latestBy.set(g.league_id, g.matchtime);
  const byLatest = (list: LeagueCompRow[]) =>
    list.filter((c) => latestBy.has(c.league_id)).sort((a, b) => latestBy.get(b.league_id)!.localeCompare(latestBy.get(a.league_id)!))[0];
  const seasonComps = comps.filter((c) => !isCupName(c.name));
  const main = byLatest(seasonComps) ?? seasonComps.find((c) => season.some((g) => g.league_id === c.league_id)) ?? byLatest(comps) ?? comps[0];

  // The latest round's results.
  const seasonFinals = finals.filter((g) => String(g.matchtime) >= from);
  const lastDay = lastFinal ? dayOf(lastFinal.matchtime) : 0;
  const round = lastFinal ? seasonFinals.filter((g) => dayOf(g.matchtime) >= lastDay - ROUND_DAYS * DAY_MS).reverse() : [];
  const roundKeys = round.map((g) => g.game_key as string);

  const [sides, box, tables, seasonRows] = await Promise.all([
    roundKeys.length ? supabase.from("team_stats").select("game_key, name, tot_spoints").in("game_key", roundKeys).then((r) => r.data ?? []) : Promise.resolve([]),
    roundKeys.length
      ? supabase
          .from("player_stats")
          .select("player_id, full_name, firstname, familyname, team_name, game_key, league_id, sminutes, spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sfieldgoalsattempted, sfreethrowsattempted")
          .in("game_key", roundKeys)
          .limit(1000)
          .then((r) => r.data ?? [])
      : Promise.resolve([]),
    leagueResults(client, main.league_id).then((r) => r.tables.filter((t) => t.leagueId === main.league_id)).catch(() => []),
    allRows((a, b) => supabase.from("player_stats").select("player_id, full_name, firstname, familyname, team_name, game_key, sminutes, spoints").eq("league_id", main.league_id).range(a, b)),
  ]);

  const pointsOf = (gameKey: string, team: string) => {
    const pair = sides.filter((s) => s.game_key === gameKey);
    return (pair.find((s) => s.name === team) ?? pair.find((s) => isSameTeam(s.name, team)))?.tot_spoints ?? null;
  };
  const results: LeagueGame[] = round.map((g) => ({
    gameKey: g.game_key,
    leagueId: g.league_id,
    date: g.matchtime,
    home: g.hometeam,
    away: g.awayteam,
    homePts: pointsOf(g.game_key, g.hometeam),
    awayPts: pointsOf(g.game_key, g.awayteam),
  })).filter((g) => g.homePts != null && g.awayPts != null);

  // The round's best line.
  const gameByKey = new Map(results.map((g) => [g.gameKey, g]));
  const fullName = (p: { full_name?: string | null; firstname?: string | null; familyname?: string | null }) =>
    nameCase(String(p.full_name || [p.firstname, p.familyname].filter(Boolean).join(" ") || ""));
  let top: LeagueTopLine | null = null;
  let topId: string | null = null;
  for (const p of box) {
    const g = gameByKey.get(p.game_key);
    if (!g || secondsOf(p.sminutes) === 0 || !p.team_name) continue;
    const home = g.home === p.team_name || (g.away !== p.team_name && isSameTeam(g.home, p.team_name));
    const ours = home ? g.homePts : g.awayPts;
    const theirs = home ? g.awayPts : g.homePts;
    const result = ours != null && theirs != null && ours !== theirs ? { won: ours > theirs, ours, theirs } : null;
    const score = computeSwishScore({
      pts: p.spoints, reb: p.sreboundstotal, ast: p.sassists, stl: p.ssteals, blk: p.sblocks, tov: p.sturnovers,
      fga: p.sfieldgoalsattempted, fta: p.sfreethrowsattempted, won: result?.won ?? null,
    });
    if (top && top.score >= score) continue;
    topId = p.player_id ?? null;
    top = {
      name: fullName(p), team: p.team_name, leagueId: p.league_id ?? g.leagueId, photo: null, gameKey: g.gameKey, date: g.date,
      opponent: home ? g.away : g.home, home, result,
      pts: p.spoints ?? 0, reb: p.sreboundstotal ?? 0, ast: p.sassists ?? 0, stl: p.ssteals ?? 0, blk: p.sblocks ?? 0, score,
    };
  }
  if (top && topId) {
    const { data } = await supabase.from("players").select("photo_path, photo_path_bg_removed").eq("id", topId).maybeSingle();
    const path = data ? ((data.photo_path_bg_removed || data.photo_path) as string | null) : null;
    top.photo = path ? supabase.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;
  }

  // Points a game this season. One person can have a row per id, so they're grouped by name and club.
  const people = new Map<string, { name: string; team: string; pts: number; games: Set<string> }>();
  for (const r of seasonRows) {
    if (!r.game_key || secondsOf(r.sminutes) === 0) continue;
    const name = fullName(r);
    const team = String(r.team_name ?? "");
    const id = `${name.toLowerCase()}|${clubSlug(team)}`;
    const p = people.get(id) ?? people.set(id, { name, team, pts: 0, games: new Set() }).get(id)!;
    if (p.games.has(r.game_key)) continue;
    p.games.add(r.game_key);
    p.pts += r.spoints ?? 0;
  }
  const pool = Array.from(people.values());
  const most = Math.max(0, ...pool.map((p) => p.games.size));
  const minGames = most < 3 ? 1 : Math.max(1, Math.ceil(most * 0.4));
  const leaders = pool
    .filter((p) => p.games.size >= minGames)
    .map((p) => ({ name: p.name, team: p.team, ppg: p.pts / p.games.size, games: p.games.size }))
    .sort((a, b) => b.ppg - a.ppg)
    .slice(0, 5);

  // The next round.
  const upcoming = season.filter((g) => g.status !== "final" && Date.parse(g.matchtime) > now - 3 * 3_600_000);
  const firstDay = upcoming[0] ? dayOf(upcoming[0].matchtime) : 0;
  const next: LeagueGame[] = upcoming
    .filter((g) => dayOf(g.matchtime) <= firstDay + ROUND_DAYS * DAY_MS)
    .map((g) => ({ gameKey: g.game_key, leagueId: g.league_id, date: g.matchtime, home: g.hometeam, away: g.awayteam, homePts: null, awayPts: null }));

  return {
    leagueIds: ids,
    latestFinal: lastFinal?.matchtime ? String(lastFinal.matchtime) : null,
    comp: { leagueId: main.league_id, slug: main.slug, name: main.name },
    results,
    top,
    tables: tables.map((t) => ({ pool: t.pool, rows: t.rows })),
    leaders,
    next,
  };
}

/* ------------------------------------------------------------ the hook */

export type StoryData =
  | { kind: "player"; data: PlayerStory }
  | { kind: "team"; data: TeamStory | null }
  | { kind: "league"; data: LeagueStory };

/** The ids behind a rail face: your own profile's grouped ids, or the follow's. */
export function useItemPlayerIds(item: FollowItem | null): string[] {
  const you = usePlayerIdentity(item?.kind === "you" ? item.playerId : undefined).data ?? [];
  if (!item) return [];
  return item.kind === "you" ? you : item.kind === "player" ? item.follow.player_ids : [];
}

/** Everything one face's story shows. Cached, so swiping back is instant and the next face can load ahead. */
export function useFollowStory(item: FollowItem | null) {
  const client = useQueryClient();
  const playerIds = useItemPlayerIds(item);
  const isClub = item?.kind === "team" || item?.kind === "league";
  const name = !item ? "" : item.kind === "you" ? item.name : item.follow.label;
  const id = !item ? "" : item.kind === "team" ? `team:${item.follow.key}:${item.follow.league_id}` : item.kind === "league" ? `league:${item.follow.key}` : `player:${[...playerIds].sort().join(",")}`;
  return useQuery({
    queryKey: ["follow-story", id],
    enabled: !!item && (isClub || playerIds.length > 0),
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<StoryData> =>
      item!.kind === "team"
        ? { kind: "team", data: await loadTeamStory(client, item!.follow) }
        : item!.kind === "league"
          ? { kind: "league", data: await loadLeagueStory(client, item!.follow) }
          : { kind: "player", data: await loadPlayerStory(playerIds, name) },
  });
}
