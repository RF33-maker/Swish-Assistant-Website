import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { followHref, useFollows, type Follow } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { formatTipOff, liveLabel, useScores, type ScoreGame, type ScoresPayload } from "@/lib/scores";
import { loadLeagueResults, type FinalScore } from "@/lib/leagueTables";
import { TeamLogo } from "@/components/TeamLogo";
import SectionHeader from "@/components/home/SectionHeader";
import { clubDisplayName, clubSlug, isSameTeam } from "@shared/teamIdentity";
import { withoutSeason } from "@/lib/leagueKeys";

/**
 * The app's Home starts with the people who opened it: a row of faces, your
 * own profile first (when you've claimed one), then every team and player you
 * follow, each with the one number that matters now (last game's points, a
 * live score, the next tip-off). A red ring means live, an orange one a game
 * you haven't looked at yet. Tap a face and its quick look opens underneath,
 * with a way through to the full profile or team page.
 */

const fmt = (opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts });
  return (iso: string) => f.format(new Date(iso));
};
/** Match times are UK wall-clock stored as UTC, so they're formatted as UTC. */
const dayDate = fmt({ weekday: "short", day: "numeric", month: "short" });
const weekday = fmt({ weekday: "short" });

/** "Now" as UK wall-clock in the same UTC-stored form as match times. */
function ukNowMs(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}

function tipDay(iso: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const d = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : weekday(iso);
}

/** "16:47" → 1007 seconds; a bare number is minutes. */
function secondsOf(raw: unknown): number {
  const m = String(raw ?? "").match(/^(\d+)(?::(\d+))?/);
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : 0;
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** Seasons run from August, so a season's games are those since the 1st of August before its latest one. */
function seasonStart(iso: string): string {
  const y = Number(iso.slice(0, 4));
  return `${Number(iso.slice(5, 7)) >= 8 ? y : y - 1}-08-01`;
}

/** Some feeds send surnames in capitals. */
const nameCase = (s: string) =>
  s === s.toUpperCase()
    ? s.toLowerCase().split(/([\s'-])/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("")
    : s;

interface Result { won: boolean; ours: number; theirs: number }

/* ------------------------------------------------------------------ players */

interface PlayerLook {
  gameKey: string;
  date: string | null;
  opponent: string | null;
  home: boolean | null;
  result: Result | null;
  pts: number;
  reb: number;
  ast: number;
  min: number;
  team: string | null;
  position: string | null;
  /** Made and attempted: field goals, threes, free throws. */
  shooting: { fg: [number, number]; three: [number, number]; ft: [number, number] };
  season: { games: number; pts: number; reb: number; ast: number };
}

/** A player's latest game and this season's averages, read from the box scores of all their rows. */
function usePlayerLook(playerIds: string[]) {
  return useQuery({
    queryKey: ["following-player-look", [...playerIds].sort().join(",")],
    enabled: playerIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<PlayerLook | null> => {
      const { data: rows } = await supabase
        .from("player_stats")
        .select("game_key, team_name, sminutes, spoints, sreboundstotal, sassists, sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted, playingposition")
        .in("player_id", playerIds)
        .order("created_at", { ascending: false })
        .limit(60);
      const seen = new Set<string>();
      const played = (rows ?? []).filter((r) => {
        if (!r.game_key || secondsOf(r.sminutes) === 0 || seen.has(r.game_key)) return false;
        seen.add(r.game_key);
        return true;
      });
      if (played.length === 0) return null;

      const keys = played.map((r) => r.game_key as string);
      const [{ data: games }, { data: sides }] = await Promise.all([
        supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").in("game_key", keys),
        supabase.from("team_stats").select("game_key, name, tot_spoints").in("game_key", keys),
      ]);
      const when = new Map((games ?? []).map((g) => [g.game_key, g]));
      const at = (key: string) => String(when.get(key)?.matchtime ?? "");
      // created_at is the order rows arrived, not the order games were played.
      const byDate = [...played].sort((a, b) => at(b.game_key).localeCompare(at(a.game_key)));
      const latest = byDate[0];
      const game = when.get(latest.game_key);
      const own = String(latest.team_name ?? "");
      const home = game ? game.hometeam === own || (game.awayteam !== own && isSameTeam(game.hometeam, own)) : null;

      const pair = (sides ?? []).filter((t) => t.game_key === latest.game_key);
      const us = pair.find((t) => t.name === own) ?? pair.find((t) => isSameTeam(t.name, own));
      const them = pair.find((t) => t !== us);
      const result = us?.tot_spoints != null && them?.tot_spoints != null
        ? { won: us.tot_spoints > them.tot_spoints, ours: us.tot_spoints, theirs: them.tot_spoints }
        : null;

      const date = game?.matchtime ?? null;
      const from = date ? seasonStart(date) : "";
      const season = date ? byDate.filter((r) => at(r.game_key) >= from) : [latest];
      const avg = (pick: (r: (typeof played)[number]) => number | null) =>
        season.reduce((sum, r) => sum + (pick(r) ?? 0), 0) / season.length;

      return {
        gameKey: latest.game_key as string,
        date,
        opponent: game ? (home ? game.awayteam : game.hometeam) : null,
        home,
        result,
        pts: latest.spoints ?? 0,
        reb: latest.sreboundstotal ?? 0,
        ast: latest.sassists ?? 0,
        min: Math.round(secondsOf(latest.sminutes) / 60),
        team: own || null,
        position: latest.playingposition ? String(latest.playingposition) : null,
        shooting: {
          fg: [latest.sfieldgoalsmade ?? 0, latest.sfieldgoalsattempted ?? 0],
          three: [latest.sthreepointersmade ?? 0, latest.sthreepointersattempted ?? 0],
          ft: [latest.sfreethrowsmade ?? 0, latest.sfreethrowsattempted ?? 0],
        },
        season: { games: season.length, pts: avg((r) => r.spoints), reb: avg((r) => r.sreboundstotal), ast: avg((r) => r.sassists) },
      };
    },
  });
}

/** The ids a profile groups together, the same way the player page does. */
function usePlayerIdentity(playerId: string | undefined) {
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
function usePlayerPhoto(playerIds: string[]) {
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

/* -------------------------------------------------------------------- teams */

interface TeamLook {
  standing: { rank: number; w: number; l: number; pool: string | null } | null;
  /** Latest first, up to five. */
  form: boolean[];
  last: { gameKey: string; date: string; opponent: string; home: boolean; result: Result; leaders: Array<{ name: string; pts: number; reb: number }> } | null;
  next: { gameKey: string; date: string; opponent: string; home: boolean } | null;
}

/** Whether a schedule's team name is this followed team ("X" and "X Senior Men I" are the same club). */
const isOurs = (follow: Follow, team: string) => team === follow.label || clubSlug(team) === follow.key || isSameTeam(team, follow.label);

/** A followed team's table spot, form, last result with its top scorers, and next game, in the competition it was followed in. */
function useTeamLook(follow: Follow | null) {
  const client = useQueryClient();
  const leagueId = follow?.league_id ?? null;
  return useQuery({
    queryKey: ["following-team-look", follow?.key, leagueId],
    enabled: !!follow && !!leagueId,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<TeamLook> => {
      const lid = leagueId!;
      const [results, { data: games }] = await Promise.all([
        // Shared by every followed team in the same competition.
        client.fetchQuery({ queryKey: ["league-results", lid], queryFn: () => loadLeagueResults([lid]), staleTime: 5 * 60 * 1000 }),
        supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").eq("league_id", lid).order("matchtime", { ascending: true }).limit(1000),
      ]);
      const ours = (team: string) => isOurs(follow!, team);

      const table = results.tables.find((t) => t.rows.some((r) => ours(r.team)));
      const at = table ? table.rows.findIndex((r) => ours(r.team)) : -1;
      const standing = table && at >= 0 ? { rank: at + 1, w: table.rows[at].w, l: table.rows[at].l, pool: table.pool } : null;

      const scores = new Map<string, FinalScore[]>();
      for (const s of results.scores) (scores.get(s.game_key) ?? scores.set(s.game_key, []).get(s.game_key)!).push(s);
      const mine = (games ?? []).filter((g) => ours(g.hometeam) || ours(g.awayteam));
      const played = mine
        .flatMap((g) => {
          const pair = scores.get(g.game_key) ?? [];
          const us = pair.find((s) => ours(s.name));
          const them = pair.find((s) => s !== us);
          if (!us || !them || us.pts === them.pts) return [];
          return [{ g, result: { won: us.pts > them.pts, ours: us.pts, theirs: them.pts } }];
        })
        .reverse();
      const now = ukNowMs();
      const upcoming = mine.find((g) => !scores.has(g.game_key) && Date.parse(g.matchtime) > now - 3 * 3_600_000);

      let last: TeamLook["last"] = null;
      if (played[0]) {
        const { g, result } = played[0];
        const { data: box } = await supabase
          .from("player_stats")
          .select("familyname, full_name, team_name, spoints, sreboundstotal")
          .eq("game_key", g.game_key)
          .order("spoints", { ascending: false, nullsFirst: false })
          .limit(40);
        const leaders = (box ?? [])
          .filter((p) => p.team_name && ours(p.team_name))
          .slice(0, 2)
          .map((p) => ({ name: nameCase(String(p.familyname || p.full_name || "")), pts: p.spoints ?? 0, reb: p.sreboundstotal ?? 0 }));
        const home = ours(g.hometeam);
        last = { gameKey: g.game_key, date: g.matchtime, opponent: home ? g.awayteam : g.hometeam, home, result, leaders };
      }

      return {
        standing,
        form: played.slice(0, 5).map((p) => p.result.won),
        last,
        next: upcoming ? { gameKey: upcoming.game_key, date: upcoming.matchtime, opponent: ours(upcoming.hometeam) ? upcoming.awayteam : upcoming.hometeam, home: ours(upcoming.hometeam) } : null,
      };
    },
  });
}

/** A team's live game, else its next tip-off this week, from the scores the home page already loads. */
function scoresGame(matches: (team: string) => boolean, scores: ScoresPayload | undefined): { game: ScoreGame; live: boolean } | null {
  if (!scores) return null;
  const plays = (g: ScoreGame) => matches(g.home_team) || matches(g.away_team);
  const live = scores.live.find(plays);
  if (live) return { game: live, live: true };
  const next = scores.upcoming.games.find(plays);
  return next ? { game: next, live: false } : null;
}

/* ----------------------------------------------------------- shared pieces */

const label = "text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-muted)]";
const primaryButton = "flex-1 h-11 rounded-full bg-[color:var(--ch-text)] text-[color:var(--ch-bg)] flex items-center justify-center text-[14px] font-semibold";
const secondaryButton = "flex-1 h-11 rounded-full border border-[color:var(--ch-border-strong)] text-[color:var(--ch-text)] flex items-center justify-center text-[14px] font-semibold";

const vsOrAt = (home: boolean | null) => (home === false ? "at" : "vs");

const POSITIONS: Record<string, string> = {
  G: "Guard", F: "Forward", C: "Centre", PG: "Point guard", SG: "Shooting guard",
  SF: "Small forward", PF: "Power forward", "G/F": "Guard/forward", "F/C": "Forward/centre",
};

function ResultText({ result, home, opponent }: { result: Result | null; home: boolean | null; opponent: string | null }) {
  return (
    <>
      {result && (
        <>
          <span className={`font-semibold ${result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}`}>{result.won ? "W" : "L"}</span>{" "}
          <span className="tabular-nums">{result.ours}–{result.theirs}</span>{" "}
        </>
      )}
      {opponent && `${vsOrAt(home)} ${clubDisplayName(opponent)}`}
    </>
  );
}

function Stat({ n, unit }: { n: ReactNode; unit: string }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="tabular-nums text-[24px] font-semibold leading-none text-[color:var(--ch-text)]">{n}</span>
      <span className="text-[11px] font-semibold tracking-[0.08em] text-[color:var(--ch-muted)]">{unit}</span>
    </span>
  );
}

function NextGame({ date, opponent, home, live }: { date: string; opponent: string; home: boolean; live?: string }) {
  return (
    <div>
      <div className={`text-[11px] font-bold uppercase tracking-[0.12em] ${live ? "text-red-600 dark:text-red-400" : "text-[color:var(--ch-accent)]"}`}>
        {live ? `Live · ${live}` : `Next · ${dayDate(date)}`}
      </div>
      <div className="mt-1 text-[15px] font-semibold text-[color:var(--ch-text)]">
        {vsOrAt(home)} {clubDisplayName(opponent)}{" "}
        {!live && <span className="tabular-nums text-[13px] font-medium text-[color:var(--ch-text-2)]">{formatTipOff(date)}</span>}
      </div>
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

/* --------------------------------------------------------------- the items */

/** Who's on the rail: your own profile, then teams, then players. */
type Item =
  | { id: string; kind: "you"; playerId: string; name: string; team: string | null }
  | { id: string; kind: "team"; follow: Follow }
  | { id: string; kind: "player"; follow: Follow };

/** The latest game we've seen in each face's quick look, so a new one can be marked. */
const SEEN_KEY = "swish-following-seen";
function readSeen(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** A game counts as new for a week after it's played, until its quick look has been opened. */
const NEW_FOR_MS = 7 * 86_400_000;
const isFresh = (date: string | null | undefined) => !!date && ukNowMs() - Date.parse(date) < NEW_FOR_MS;

/** Everything one face needs, from the same cached queries its quick look uses. */
function useItemData(item: Item, scores: ScoresPayload | undefined) {
  const youIds = usePlayerIdentity(item.kind === "you" ? item.playerId : undefined).data ?? [];
  const playerIds = item.kind === "you" ? youIds : item.kind === "player" ? item.follow.player_ids : [];
  const player = usePlayerLook(playerIds);
  const photo = usePlayerPhoto(item.kind === "you" || (item.kind === "player" && !item.follow.image_url) ? playerIds : []).data;
  const team = useTeamLook(item.kind === "team" ? item.follow : null);

  let live: ScoreGame | null = null;
  let next: { gameKey: string; date: string; opponent: string; home: boolean } | null = null;
  const teamName = item.kind === "you" ? item.team : null;
  const matches = item.kind === "team" ? (t: string) => isOurs(item.follow, t) : teamName ? (t: string) => isSameTeam(t, teamName) : null;
  if (matches) {
    const found = scoresGame(matches, scores);
    if (found?.live) live = found.game;
    else if (found) {
      const home = matches(found.game.home_team);
      next = { gameKey: found.game.game_key, date: found.game.match_time, home, opponent: home ? found.game.away_team : found.game.home_team };
    }
    // This week's scores know about cup games too; the competition's schedule covers later dates.
    if (!live && !next && item.kind === "team") next = team.data?.next ?? null;
  }

  const latest = item.kind === "team"
    ? team.data?.last ? { key: team.data.last.gameKey, date: team.data.last.date } : null
    : player.data ? { key: player.data.gameKey, date: player.data.date } : null;

  return {
    player: player.data,
    team: team.data,
    loading: item.kind === "team" ? team.isLoading : player.isLoading || (item.kind === "you" && youIds.length === 0),
    photo: item.kind === "player" ? item.follow.image_url ?? photo : photo,
    live,
    next,
    latest,
  };
}

type ItemData = ReturnType<typeof useItemData>;

const itemName = (item: Item) => (item.kind === "you" ? "You" : item.kind === "team" ? clubDisplayName(item.follow.label) : item.follow.label);

/** One face on the rail: photo or crest, name, and the one number that matters now. */
function RailFace({ item, data, selected, isNew, onSelect, buttonRef }: {
  item: Item;
  data: ItemData;
  selected: boolean;
  isNew: boolean;
  onSelect: () => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}) {
  const { player, team, live, next } = data;
  // Live beats everything; then the one you have open; then something new.
  const ring = live
    ? "ring-2 ring-red-500 ring-offset-2 ring-offset-[color:var(--ch-bg)]"
    : selected
      ? "ring-2 ring-[color:var(--ch-text)] ring-offset-2 ring-offset-[color:var(--ch-bg)]"
      : isNew
        ? "ring-2 ring-[color:var(--ch-accent)] ring-offset-2 ring-offset-[color:var(--ch-bg)]"
        : "ring-1 ring-[color:var(--ch-border-strong)]";

  let caption: ReactNode = null;
  if (live) {
    const home = item.kind === "team" ? isOurs(item.follow, live.home_team) : item.kind === "you" && !!item.team && isSameTeam(live.home_team, item.team);
    caption = (
      <span className="text-red-600 dark:text-red-400">
        {home ? `${live.home_score ?? 0}–${live.away_score ?? 0}` : `${live.away_score ?? 0}–${live.home_score ?? 0}`}
      </span>
    );
  } else if (item.kind === "team") {
    caption = next
      ? `${tipDay(next.date)} ${formatTipOff(next.date)}`
      : team?.last
        ? <span className={team.last.result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}>{team.last.result.won ? "W" : "L"} {team.last.result.ours}–{team.last.result.theirs}</span>
        : null;
  } else if (player) {
    caption = `${player.pts} pts`;
  }

  const name = itemName(item);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-expanded={selected}
      aria-controls="following-quick-look"
      onClick={onSelect}
      className="w-[76px] shrink-0 snap-start flex flex-col items-center gap-2 pt-1"
    >
      <span className={`h-[60px] w-[60px] overflow-hidden rounded-full flex items-center justify-center ${item.kind === "team" ? "bg-white" : "bg-[color:var(--ch-surface-3)]"} ${ring}`}>
        {item.kind === "team" ? (
          <TeamLogo teamName={item.follow.label} leagueId={item.follow.league_id ?? ""} size={40} />
        ) : data.photo ? (
          <img src={data.photo} alt="" className="h-full w-full object-cover object-top" />
        ) : (
          <span className="text-base font-bold text-[color:var(--ch-text-2)]">{initials(item.kind === "you" ? item.name : item.follow.label)}</span>
        )}
      </span>
      <span className="flex flex-col items-center gap-0.5 text-center">
        <span className={`text-[12px] leading-tight ${selected ? "font-bold text-[color:var(--ch-text)]" : "font-semibold text-[color:var(--ch-text-2)]"}`}>{name}</span>
        {caption && (
          <span className={`tabular-nums text-[11px] leading-tight ${isNew && !selected && !live ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text-2)]"}`}>{caption}</span>
        )}
      </span>
    </button>
  );
}

/** A player's quick look: the last game in full, the season so far, and the way to their profile. */
function PlayerBody({ look, loading, profileHref, profileLabel, next }: { look: PlayerLook | null | undefined; loading: boolean; profileHref: string; profileLabel: string; next?: ReactNode }) {
  return (
    <>
      {look ? (
        <>
          <div>
            <div className={label}>Last game{look.date ? ` · ${dayDate(look.date)}` : ""}</div>
            <div className="mt-1 text-[15px] font-semibold text-[color:var(--ch-text)]">
              <ResultText result={look.result} home={look.home} opponent={look.opponent} />
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <Stat n={look.pts} unit="PTS" />
            <Stat n={look.reb} unit="REB" />
            <Stat n={look.ast} unit="AST" />
            <Stat n={look.min} unit="MIN" />
          </div>
          <p className="text-[13px] text-[color:var(--ch-text-2)]">
            FG <span className="tabular-nums text-[color:var(--ch-text)]">{look.shooting.fg[0]}/{look.shooting.fg[1]}</span> ·{" "}
            3PT <span className="tabular-nums text-[color:var(--ch-text)]">{look.shooting.three[0]}/{look.shooting.three[1]}</span> ·{" "}
            FT <span className="tabular-nums text-[color:var(--ch-text)]">{look.shooting.ft[0]}/{look.shooting.ft[1]}</span>
          </p>
          {look.season.games > 1 && (
            <p className="-mt-1.5 text-[13px] text-[color:var(--ch-text-2)]">
              Season <span className="tabular-nums text-[color:var(--ch-text)]">{look.season.pts.toFixed(1)}</span> pts ·{" "}
              <span className="tabular-nums text-[color:var(--ch-text)]">{look.season.reb.toFixed(1)}</span> reb ·{" "}
              <span className="tabular-nums text-[color:var(--ch-text)]">{look.season.ast.toFixed(1)}</span> ast in {look.season.games} games
            </p>
          )}
        </>
      ) : (
        <p className="text-[13px] text-[color:var(--ch-text-2)]">{loading ? "Loading last game…" : "No games yet this season."}</p>
      )}
      {next}
      <div className="flex gap-2">
        <Link href={profileHref} className={primaryButton}>{profileLabel}</Link>
        {look && <Link href={`/game/${encodeURIComponent(look.gameKey)}`} className={secondaryButton}>Box score</Link>}
      </div>
    </>
  );
}

/** A team's quick look: form, a live game, the last result with its top scorers, the next game. */
function TeamBody({ follow, data }: { follow: Follow; data: ItemData }) {
  const { team: look, live, next, loading } = data;
  const liveHome = live ? isOurs(follow, live.home_team) : false;
  const gameLink = live
    ? { href: `/game/${encodeURIComponent(live.game_key)}`, text: "Follow live" }
    : look?.last
      ? { href: `/game/${encodeURIComponent(look.last.gameKey)}`, text: "Last game" }
      : next
        ? { href: `/game/${encodeURIComponent(next.gameKey)}`, text: "Preview" }
        : null;
  return (
    <>
      {look && look.form.length > 0 && (
        <div className="flex items-center gap-1">
          <span className="sr-only">Form, latest first:</span>
          {look.form.map((won, i) => (
            <span
              key={i}
              className="h-5 w-5 rounded-md flex items-center justify-center tabular-nums text-[11px] font-bold"
              style={{
                color: won ? "var(--ch-win)" : "var(--ch-loss)",
                background: `color-mix(in srgb, ${won ? "var(--ch-win)" : "var(--ch-loss)"} 14%, transparent)`,
              }}
            >
              {won ? "W" : "L"}
            </span>
          ))}
          <span className="ml-1.5 text-[12px] text-[color:var(--ch-muted)]">last {look.form.length}</span>
        </div>
      )}
      {live && (
        <div>
          <NextGame date={live.match_time} home={liveHome} opponent={liveHome ? live.away_team : live.home_team} live={liveLabel(live.status)} />
          <div className="mt-1 tabular-nums text-[24px] font-semibold leading-none text-[color:var(--ch-text)]">
            {liveHome ? `${live.home_score ?? 0}–${live.away_score ?? 0}` : `${live.away_score ?? 0}–${live.home_score ?? 0}`}
          </div>
        </div>
      )}
      {look?.last && (
        <div>
          <div className={label}>Last · {dayDate(look.last.date)}</div>
          <div className="mt-1 text-[15px] font-semibold text-[color:var(--ch-text)]">
            <ResultText result={look.last.result} home={look.last.home} opponent={look.last.opponent} />
          </div>
          {look.last.leaders.length > 0 && (
            <div className="mt-1 text-[13px] text-[color:var(--ch-text-2)]">
              {look.last.leaders.map((p, i) => (
                <span key={p.name}>
                  {i > 0 && " · "}
                  {p.name} <span className="tabular-nums text-[color:var(--ch-text)]">{p.pts}</span> pts
                  {p.reb >= 10 && <> <span className="tabular-nums text-[color:var(--ch-text)]">{p.reb}</span> reb</>}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {!live && next && <NextGame date={next.date} home={next.home} opponent={next.opponent} />}
      {!loading && !look?.last && !next && !live && (
        <p className="text-[13px] text-[color:var(--ch-text-2)]">No games yet this season.</p>
      )}
      <div className="flex gap-2">
        <Link href={followHref(follow)} className={primaryButton}>Open team</Link>
        {gameLink && <Link href={gameLink.href} className={secondaryButton}>{gameLink.text}</Link>}
      </div>
    </>
  );
}

/** The open face's quick look, under the rail, with a notch pointing up at its face. */
function QuickLook({ item, data, caretLeft, onClose }: { item: Item; data: ItemData; caretLeft: number | null; onClose: () => void }) {
  let title = itemName(item);
  let sub: string | null = null;
  if (item.kind === "you") {
    title = item.name;
    sub = item.team ? `You · ${clubDisplayName(item.team)}` : "You";
  } else if (item.kind === "player") {
    const p = data.player;
    sub = [p?.team && clubDisplayName(p.team), p?.position && (POSITIONS[p.position.toUpperCase()] ?? p.position)].filter(Boolean).join(" · ") || null;
  } else {
    const s = data.team?.standing;
    sub = s ? `${ordinal(s.rank)}${s.pool ? ` in ${s.pool}` : ""} · ${s.w}–${s.l}` : item.follow.subtitle ? withoutSeason(item.follow.subtitle) : null;
  }

  const youNext = item.kind === "you" && (data.live || data.next)
    ? data.live
      ? <NextGame date={data.live.match_time} home={!!item.team && isSameTeam(data.live.home_team, item.team)} opponent={item.team && isSameTeam(data.live.home_team, item.team) ? data.live.away_team : data.live.home_team} live={liveLabel(data.live.status)} />
      : <NextGame date={data.next!.date} home={data.next!.home} opponent={data.next!.opponent} />
    : undefined;

  return (
    <div
      id="following-quick-look"
      role="region"
      aria-label={`${title} quick look`}
      className="following-open relative mt-4 rounded-2xl border border-[color:var(--ch-border-strong)] bg-[color:var(--ch-bg)] p-4"
    >
      {caretLeft != null && (
        <span
          aria-hidden="true"
          className="absolute -top-[7px] h-3 w-3 rotate-45 border-l border-t border-[color:var(--ch-border-strong)] bg-[color:var(--ch-bg)]"
          style={{ left: caretLeft - 6 }}
        />
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[17px] font-bold leading-tight text-[color:var(--ch-text)]">{title}</div>
          {sub && <div className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">{sub}</div>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close quick look" className="-mr-2.5 -mt-2.5 h-11 w-11 shrink-0 flex items-center justify-center text-[color:var(--ch-text-2)]">
          <X className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 flex flex-col gap-3">
        {item.kind === "team" ? (
          <TeamBody follow={item.follow} data={data} />
        ) : (
          <PlayerBody
            look={data.player}
            loading={data.loading}
            profileHref={item.kind === "you" ? `/player/${item.playerId}` : followHref(item.follow)}
            profileLabel={item.kind === "you" ? "Your profile" : "Open profile"}
            next={youNext}
          />
        )}
      </div>
    </div>
  );
}

/** A face plus, when it's the open one, its quick look rendered into the slot under the rail. */
function RailItem({ item, scores, selected, seenKey, onSelect, onSeen, buttonRef }: {
  item: Item;
  scores: ScoresPayload | undefined;
  selected: boolean;
  seenKey: string | undefined;
  onSelect: () => void;
  onSeen: (gameKey: string) => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}) {
  const data = useItemData(item, scores);
  const isNew = !!data.latest && data.latest.key !== seenKey && isFresh(data.latest.date);
  const latestKey = data.latest?.key;
  useEffect(() => {
    if (selected && latestKey && latestKey !== seenKey) onSeen(latestKey);
  }, [selected, latestKey, seenKey, onSeen]);
  return <RailFace item={item} data={data} selected={selected} isNew={isNew} onSelect={onSelect} buttonRef={buttonRef} />;
}

/** The open face's quick look, reading the same cached data its face does. */
function OpenLook({ item, scores, caretLeft, onClose }: { item: Item; scores: ScoresPayload | undefined; caretLeft: number | null; onClose: () => void }) {
  const data = useItemData(item, scores);
  return <QuickLook item={item} data={data} caretLeft={caretLeft} onClose={onClose} />;
}

export default function FollowingSection() {
  const { user } = useAuth();
  const { data: follows = [], isLoading } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: scores } = useScores();
  const [openId, setOpenId] = useState<string | null>(null);
  const [seen, setSeen] = useState<Record<string, string>>(readSeen);
  const [caretLeft, setCaretLeft] = useState<number | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const lookSlot = useRef<HTMLDivElement>(null);
  const approvedClaim = claim?.status === "approved" ? claim : null;

  const items: Item[] = [
    ...(approvedClaim ? [{ id: "you", kind: "you" as const, playerId: approvedClaim.player_id, name: approvedClaim.player_name, team: approvedClaim.team_name }] : []),
    ...follows.filter((f) => f.kind === "team").map((f) => ({ id: f.id, kind: "team" as const, follow: f })),
    ...follows.filter((f) => f.kind === "player").map((f) => ({ id: f.id, kind: "player" as const, follow: f })),
  ];
  const open = items.find((i) => i.id === openId) ?? null;

  const markSeen = useCallback((id: string, gameKey: string) => {
    setSeen((cur) => {
      const nextSeen = { ...cur, [id]: gameKey };
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(nextSeen));
      } catch {
        /* private mode: the rings just come back next time */
      }
      return nextSeen;
    });
  }, []);

  // Keep the quick look's notch under its face as the rail scrolls or the screen turns.
  const placeCaret = useCallback(() => {
    const btn = openId ? buttons.current.get(openId) : null;
    const slot = lookSlot.current;
    if (!btn || !slot) return setCaretLeft(null);
    const b = btn.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    setCaretLeft(Math.min(Math.max(b.left + b.width / 2 - s.left, 22), s.width - 22));
  }, [openId]);
  useLayoutEffect(placeCaret, [placeCaret, items.length]);
  useEffect(() => {
    window.addEventListener("resize", placeCaret);
    return () => window.removeEventListener("resize", placeCaret);
  }, [placeCaret]);

  return (
    // A solid background, so the rail and its quick look slide over the
    // scroll story's hanging hoop (drawn behind the page) the way cards do,
    // rather than showing it through; the soft edge above lets it fade in behind.
    <section className="relative bg-[color:var(--ch-bg)] before:pointer-events-none before:absolute before:inset-x-0 before:-top-10 before:h-10 before:bg-gradient-to-b before:from-transparent before:to-[color:var(--ch-bg)] max-w-7xl mx-auto w-full px-5 md:px-8 pt-6 pb-2" aria-labelledby="following-heading">
      <SectionHeader
        id="following-heading"
        title="Following"
        action={user ? <Link href="/preferences" className="text-sm font-semibold text-orange-600 dark:text-orange-400">Edit</Link> : undefined}
      />

      {!user ? (
        <div>
          <p className="text-sm text-[color:var(--ch-text-2)]">
            Follow players and teams to see their live scores, next games and latest stat lines here.
          </p>
          <div className="mt-4 flex gap-2">
            <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
            <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
          </div>
        </div>
      ) : (
        <>
          {items.length > 0 && (
            <>
              <div onScroll={placeCaret} className="-mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto scrollbar-hide snap-x scroll-px-5">
                <div className="flex gap-2 w-max pb-1">
                  {items.map((item) => (
                    <RailItem
                      key={item.id}
                      item={item}
                      scores={scores}
                      selected={openId === item.id}
                      seenKey={seen[item.id]}
                      onSelect={() => setOpenId((cur) => (cur === item.id ? null : item.id))}
                      onSeen={(gameKey) => markSeen(item.id, gameKey)}
                      buttonRef={(el) => (el ? buttons.current.set(item.id, el) : buttons.current.delete(item.id))}
                    />
                  ))}
                  <Link href="/preferences" className="w-[76px] shrink-0 snap-start flex flex-col items-center gap-2 pt-1">
                    <span className="h-[60px] w-[60px] rounded-full border-[1.5px] border-dashed border-[color:var(--ch-border-strong)] flex items-center justify-center text-[color:var(--ch-text-2)]">
                      <Plus className="h-[22px] w-[22px]" aria-hidden="true" />
                    </span>
                    <span className="text-[12px] font-semibold leading-tight text-[color:var(--ch-text-2)]">Follow</span>
                  </Link>
                </div>
              </div>
              <div ref={lookSlot}>
                {open && <OpenLook key={open.id} item={open} scores={scores} caretLeft={caretLeft} onClose={() => setOpenId(null)} />}
              </div>
            </>
          )}
          {!isLoading && follows.length === 0 && (
            <div className="py-3">
              <p className="text-sm text-[color:var(--ch-text-2)]">
                Pick the leagues, teams and players you care about. They'll show here and come first in your Feed.
              </p>
              <Link href="/preferences" className="mt-3 inline-block rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">
                Pick your favourites
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
