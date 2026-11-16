import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { loadLeagueResults, type LeagueResults, type TableRow } from "@/lib/leagueTables";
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

/** Who's on the Following rail: your own profile, then teams, then players. */
export type FollowItem =
  | { id: string; kind: "you"; playerId: string; name: string; team: string | null }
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

/* ------------------------------------------------------------ the hook */

export type StoryData =
  | { kind: "player"; data: PlayerStory }
  | { kind: "team"; data: TeamStory | null };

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
  const isTeam = item?.kind === "team";
  const name = !item ? "" : item.kind === "you" ? item.name : item.follow.label;
  return useQuery({
    queryKey: ["follow-story", item?.kind === "team" ? `team:${item.follow.key}:${item.follow.league_id}` : `player:${[...playerIds].sort().join(",")}`],
    enabled: !!item && (isTeam || playerIds.length > 0),
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<StoryData> =>
      item!.kind === "team"
        ? { kind: "team", data: await loadTeamStory(client, item!.follow) }
        : { kind: "player", data: await loadPlayerStory(playerIds, name) },
  });
}
