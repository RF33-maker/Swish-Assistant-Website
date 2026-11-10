import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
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
 * The app's Home starts with the people who opened it: a plain list of the
 * player's own latest game (when they've claimed a profile), then every team
 * and player they follow. Each row shows what matters now (a last stat line,
 * a live score, the next tip-off) and opens in place into a quick look, with
 * a way through to the full profile or team page.
 */

/** Rows shown before "Show all". */
const FIRST_ROWS = 5;

const fmt = (opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts });
  return (iso: string) => f.format(new Date(iso));
};
/** Match times are UK wall-clock stored as UTC, so they're formatted as UTC. */
const shortDate = fmt({ day: "numeric", month: "short" });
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
        .select("game_key, team_name, sminutes, spoints, sreboundstotal, sassists, sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted")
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
function useTeamLook(follow: Follow) {
  const client = useQueryClient();
  const leagueId = follow.league_id;
  return useQuery({
    queryKey: ["following-team-look", follow.key, leagueId],
    enabled: !!leagueId,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<TeamLook> => {
      const lid = leagueId!;
      const [results, { data: games }] = await Promise.all([
        // Shared by every followed team in the same competition.
        client.fetchQuery({ queryKey: ["league-results", lid], queryFn: () => loadLeagueResults([lid]), staleTime: 5 * 60 * 1000 }),
        supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").eq("league_id", lid).order("matchtime", { ascending: true }).limit(1000),
      ]);
      const ours = (team: string) => isOurs(follow, team);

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

/* ---------------------------------------------------------------- the rows */

const label = "text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-muted)]";
const primaryButton = "flex-1 h-11 rounded-full bg-[color:var(--ch-text)] text-[color:var(--ch-bg)] flex items-center justify-center text-[14px] font-semibold";
const secondaryButton = "flex-1 h-11 rounded-full border border-[color:var(--ch-border-strong)] text-[color:var(--ch-text)] flex items-center justify-center text-[14px] font-semibold";

const vsOrAt = (home: boolean | null) => (home === false ? "at" : "vs");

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

function lastLine(look: PlayerLook | null | undefined, loading: boolean): ReactNode {
  if (loading) return "Loading last game…";
  if (!look) return "No games yet this season";
  return (
    <>
      <ResultText result={look.result} home={look.home} opponent={look.opponent} />
      {look.date && ` · ${shortDate(look.date)}`}
    </>
  );
}

/** Points, rebounds and assists, numbers first. */
function MiniLine({ look }: { look: PlayerLook }) {
  return (
    <span className="shrink-0">
      <span className="sr-only">{look.pts} points, {look.reb} rebounds, {look.ast} assists</span>
      <span aria-hidden="true" className="grid grid-cols-3 w-[84px] gap-y-1 text-center">
        {[look.pts, look.reb, look.ast].map((n, i) => (
          <span key={i} className="tabular-nums text-[17px] font-semibold leading-none text-[color:var(--ch-text)]">{n}</span>
        ))}
        {["PTS", "REB", "AST"].map((l) => (
          <span key={l} className="text-[10px] font-semibold tracking-[0.06em] text-[color:var(--ch-muted)]">{l}</span>
        ))}
      </span>
    </span>
  );
}

/** One row: a button that opens its quick look underneath. */
function QuickRow({ id, open, onToggle, image, title, accent, detail, aside, children }: {
  id: string;
  open: boolean;
  onToggle: () => void;
  image: ReactNode;
  title: string;
  accent?: boolean;
  detail: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const panelId = `following-${id}`;
  return (
    <li className="border-b border-[color:var(--ch-border)] last:border-b-0">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle} className="w-full flex items-center gap-3 py-3.5 text-left">
        <span className="h-11 w-11 shrink-0 flex items-center justify-center">{image}</span>
        <span className="min-w-0 flex-1 flex flex-col gap-0.5">
          <span className={`text-[15px] font-bold leading-tight ${accent ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>{title}</span>
          <span className="text-[13px] leading-snug text-[color:var(--ch-text-2)]">{detail}</span>
        </span>
        {aside}
        <ChevronDown className={`h-4 w-4 shrink-0 text-[color:var(--ch-muted)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="following-open pb-4 pl-14">{children}</div>}
    </li>
  );
}

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

function Face({ url, name, ring }: { url: string | null | undefined; name: string; ring?: boolean }) {
  return (
    <span className={`h-11 w-11 overflow-hidden rounded-full bg-[color:var(--ch-surface-3)] flex items-center justify-center ${ring ? "ring-2 ring-[color:var(--ch-accent)] ring-offset-2 ring-offset-[color:var(--ch-bg)]" : ""}`}>
      {url
        ? <img src={url} alt="" className="h-full w-full object-cover object-top" />
        : <span className="text-sm font-bold text-[color:var(--ch-text-2)]">{initials(name)}</span>}
    </span>
  );
}

function Stat({ n, unit }: { n: ReactNode; unit: string }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="tabular-nums text-[20px] font-semibold leading-none text-[color:var(--ch-text)]">{n}</span>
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

/** A player's quick look: the rest of the last game's line (the row shows the result and points, rebounds, assists), the season so far, and the way to their profile. */
function PlayerPanel({ look, loading, profileHref, profileLabel, next }: { look: PlayerLook | null | undefined; loading: boolean; profileHref: string; profileLabel: string; next?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {look ? (
        <>
          <div className="grid grid-cols-4 gap-2">
            <Stat n={look.min} unit="MIN" />
            <Stat n={`${look.shooting.fg[0]}/${look.shooting.fg[1]}`} unit="FG" />
            <Stat n={`${look.shooting.three[0]}/${look.shooting.three[1]}`} unit="3PT" />
            <Stat n={`${look.shooting.ft[0]}/${look.shooting.ft[1]}`} unit="FT" />
          </div>
          {look.season.games > 1 && (
            <p className="text-[13px] text-[color:var(--ch-text-2)]">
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
    </div>
  );
}

interface RowProps { open: boolean; onToggle: () => void }

function YouRow({ playerId, name, team, scores, ...row }: RowProps & { playerId: string; name: string; team: string | null; scores: ScoresPayload | undefined }) {
  const { data: ids = [] } = usePlayerIdentity(playerId);
  const { data: look, isLoading } = usePlayerLook(ids);
  const { data: photo } = usePlayerPhoto(ids);
  const loading = isLoading || ids.length === 0;
  const found = team ? scoresGame((t) => isSameTeam(t, team), scores) : null;
  const next = found && (
    <NextGame
      date={found.game.match_time}
      home={isSameTeam(found.game.home_team, team!)}
      opponent={isSameTeam(found.game.home_team, team!) ? found.game.away_team : found.game.home_team}
      live={found.live ? liveLabel(found.game.status) : undefined}
    />
  );
  return (
    <QuickRow
      id="you"
      {...row}
      image={<Face url={photo} name={name} />}
      title="Your last game"
      accent
      detail={lastLine(look, loading)}
      aside={look ? <MiniLine look={look} /> : undefined}
    >
      <PlayerPanel look={look} loading={loading} profileHref={`/player/${playerId}`} profileLabel="Your profile" next={next} />
    </QuickRow>
  );
}

function PlayerRow({ follow, ...row }: RowProps & { follow: Follow }) {
  const { data: look, isLoading } = usePlayerLook(follow.player_ids);
  // Follows keep the photo the player had when followed; look one up if they had none.
  const { data: photo } = usePlayerPhoto(follow.image_url ? [] : follow.player_ids);
  return (
    <QuickRow
      id={follow.id}
      {...row}
      image={<Face url={follow.image_url ?? photo} name={follow.label} />}
      title={follow.label}
      detail={lastLine(look, isLoading)}
      aside={look ? <MiniLine look={look} /> : undefined}
    >
      <PlayerPanel look={look} loading={isLoading} profileHref={followHref(follow)} profileLabel="Open profile" />
    </QuickRow>
  );
}

function TeamRow({ follow, scores, ...row }: RowProps & { follow: Follow; scores: ScoresPayload | undefined }) {
  const { data: look, isLoading } = useTeamLook(follow);
  const ours = (t: string) => isOurs(follow, t);
  const found = scoresGame(ours, scores);
  const live = found?.live ? found.game : null;
  const liveHome = live ? ours(live.home_team) : false;
  // This week's scores know about cup games too; the competition's schedule covers later dates.
  const next = !live && found
    ? { gameKey: found.game.game_key, date: found.game.match_time, home: ours(found.game.home_team), opponent: ours(found.game.home_team) ? found.game.away_team : found.game.home_team }
    : look?.next ?? null;
  const facing = live ? { home: liveHome, opponent: liveHome ? live.away_team : live.home_team } : next;
  const standing = look?.standing;

  const detail = isLoading
    ? "Loading…"
    : [
        facing && `${vsOrAt(facing.home)} ${clubDisplayName(facing.opponent)}`,
        !facing && look?.last && `${vsOrAt(look.last.home)} ${clubDisplayName(look.last.opponent)}`,
        standing && `${ordinal(standing.rank)}${standing.pool ? ` in ${standing.pool}` : ""}, ${standing.w}–${standing.l}`,
      ].filter(Boolean).join(" · ") || (follow.subtitle ? withoutSeason(follow.subtitle) : "No games yet");

  const asideTop = "text-[11px] font-bold uppercase tracking-[0.1em]";
  const asideNumber = "tabular-nums text-[17px] font-semibold leading-none text-[color:var(--ch-text)]";
  const aside = live ? (
    <span className="shrink-0 flex flex-col items-end gap-1">
      <span className={`${asideTop} text-red-600 dark:text-red-400`}>{liveLabel(live.status)}</span>
      <span className={asideNumber}>{liveHome ? `${live.home_score ?? 0}–${live.away_score ?? 0}` : `${live.away_score ?? 0}–${live.home_score ?? 0}`}</span>
    </span>
  ) : next ? (
    <span className="shrink-0 flex flex-col items-end gap-1">
      <span className={`${asideTop} text-[color:var(--ch-accent)]`}>{tipDay(next.date)}</span>
      <span className={asideNumber}>{formatTipOff(next.date)}</span>
    </span>
  ) : look?.last ? (
    <span className="shrink-0 flex flex-col items-end gap-1">
      <span className={`${asideTop} ${look.last.result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}`}>{look.last.result.won ? "Won" : "Lost"}</span>
      <span className={asideNumber}>{look.last.result.ours}–{look.last.result.theirs}</span>
    </span>
  ) : undefined;

  const gameLink = live
    ? { href: `/game/${encodeURIComponent(live.game_key)}`, text: "Follow live" }
    : look?.last
      ? { href: `/game/${encodeURIComponent(look.last.gameKey)}`, text: "Last game" }
      : next
        ? { href: `/game/${encodeURIComponent(next.gameKey)}`, text: "Preview" }
        : null;

  return (
    <QuickRow
      id={follow.id}
      {...row}
      image={<TeamLogo teamName={follow.label} leagueId={follow.league_id ?? ""} size={44} />}
      title={clubDisplayName(follow.label)}
      detail={detail}
      aside={aside}
    >
      <div className="flex flex-col gap-3">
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
          <NextGame date={live.match_time} home={liveHome} opponent={liveHome ? live.away_team : live.home_team} live={liveLabel(live.status)} />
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
        {!isLoading && !look?.last && !next && !live && (
          <p className="text-[13px] text-[color:var(--ch-text-2)]">No games yet this season.</p>
        )}
        <div className="flex gap-2">
          <Link href={followHref(follow)} className={primaryButton}>Open team</Link>
          {gameLink && <Link href={gameLink.href} className={secondaryButton}>{gameLink.text}</Link>}
        </div>
      </div>
    </QuickRow>
  );
}

export default function FollowingSection() {
  const { user } = useAuth();
  const { data: follows = [], isLoading } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: scores } = useScores();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const approvedClaim = claim?.status === "approved" ? claim : null;

  const toggle = (id: string) => () => setOpenId((cur) => (cur === id ? null : id));
  const rows: Array<{ id: string; render: (row: RowProps) => ReactNode }> = [
    ...(approvedClaim
      ? [{ id: "you", render: (row: RowProps) => <YouRow key="you" {...row} playerId={approvedClaim.player_id} name={approvedClaim.player_name} team={approvedClaim.team_name} scores={scores} /> }]
      : []),
    ...follows.filter((f) => f.kind === "team").map((f) => ({ id: f.id, render: (row: RowProps) => <TeamRow key={f.id} {...row} follow={f} scores={scores} /> })),
    ...follows.filter((f) => f.kind === "player").map((f) => ({ id: f.id, render: (row: RowProps) => <PlayerRow key={f.id} {...row} follow={f} /> })),
  ];
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);

  return (
    // A solid background, so the list slides over the scroll story's hanging
    // hoop (drawn behind the page) the way cards do, rather than showing it
    // through the rows; the soft edge above lets it fade in behind.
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
          {rows.length > 0 && (
            <ul className="-mt-1">
              {shown.map((r) => r.render({ open: openId === r.id, onToggle: toggle(r.id) }))}
            </ul>
          )}
          {rows.length > FIRST_ROWS && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="h-11 text-sm font-semibold text-orange-600 dark:text-orange-400">
              {showAll ? "Show fewer" : `Show all ${rows.length}`}
            </button>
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
