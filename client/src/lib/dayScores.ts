import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { ScoreGame } from "@/lib/scores";

/**
 * Any day's games, for the app's Scores calendar. /api/scores only covers
 * live, the next seven days and the last 24 hours; the calendar reads a
 * week at a time straight from the database instead. The rules mirror the server's
 * (server/routes.ts fetchScores): public competitions only, REBA left out,
 * game_schedule's status decides live and final, team_stats carries the
 * scores. Tip-offs are UK wall-clock stored as UTC, so a game's day is its
 * UTC date.
 */

export type DayKind = "live" | "upcoming" | "result";
export interface DayGame extends ScoreGame { kind: DayKind }
export interface DayLeague { league_id: string; name: string; slug: string; logoUrl: string | null; order: number }

const FINAL = new Set(["final", "finished", "complete", "completed", "ft", "full time", "full-time"]);
const isFinal = (s: string | null) => !!s && FINAL.has(s.toLowerCase().trim());
function isLiveStatus(s: string | null): boolean {
  if (!s) return false;
  const n = s.toLowerCase().trim();
  if (FINAL.has(n)) return false;
  if (["live", "in_progress", "in progress", "playing"].some((k) => n.includes(k))) return true;
  return /^(q[1-4]|ot\d*|halftime|half time)(?:\b|$)/.test(n);
}
const isCurrentLive = (status: string | null, tip: string) => {
  if (!isLiveStatus(status)) return false;
  const t = Date.parse(tip);
  return Number.isFinite(t) && t >= Date.now() - 12 * 3_600_000 && t <= Date.now() + 6 * 3_600_000;
};

const stripSeason = (name: string) =>
  name.replace(/\s+(20\d{2}\s*[-/]\s*(20)?\d{2}|\d{2}\s*[-/]\s*\d{2}|20\d{2})\s*$/i, "").trim() || name;

/** YYYY-MM-DD for today in the UK. */
export const ukToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Shift a YYYY-MM-DD by whole days. */
export function addDays(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week a date falls in. */
export function weekStart(key: string): string {
  const dow = new Date(`${key}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(key, -((dow + 6) % 7));
}

interface WeekRow {
  game_key: string;
  league_id: string;
  matchtime: string;
  hometeam: string;
  awayteam: string;
  status: string | null;
  home_score: number | null;
  away_score: number | null;
  league_name: string;
  league_slug: string;
  logo_url: string | null;
  league_order: number | null;
}

interface WeekGames {
  games: DayGame[];
  leagues: Map<string, DayLeague>;
}

const weekKey = (start: string) => ["scores-week-games", start];

/**
 * A whole week (Monday on) in one request: the games with their scores and
 * their competition's name and logo, from the scores_games database function.
 * A week is at most ~70 games, so picking another day in it needs no request,
 * and the calendar's dots come from the same answer.
 */
async function loadWeek(start: string): Promise<WeekGames> {
  const { data, error } = await supabase.rpc("scores_games", { p_from: start, p_to: addDays(start, 7) });
  if (error) throw error;
  const leagues = new Map<string, DayLeague>();
  const games: DayGame[] = [];
  const seen = new Set<string>();
  for (const s of (data ?? []) as WeekRow[]) {
    if (seen.has(s.game_key)) continue;
    seen.add(s.game_key);
    let lg = leagues.get(s.league_id);
    if (!lg) {
      lg = { league_id: s.league_id, name: stripSeason(s.league_name), slug: s.league_slug, logoUrl: s.logo_url || null, order: s.league_order ?? Number.MAX_SAFE_INTEGER };
      leagues.set(s.league_id, lg);
    }
    const kind: DayKind = isCurrentLive(s.status, s.matchtime) ? "live" : isFinal(s.status) ? "result" : "upcoming";
    games.push({
      kind,
      game_key: s.game_key,
      league_id: s.league_id,
      league_name: lg.name,
      league_slug: lg.slug,
      match_time: s.matchtime,
      home_team: s.hometeam,
      away_team: s.awayteam,
      home_score: kind === "upcoming" ? null : s.home_score,
      away_score: kind === "upcoming" ? null : s.away_score,
      status: s.status,
    });
  }
  return { games, leagues };
}

const weekHasToday = (start: string) => {
  const today = ukToday();
  return today >= start && today < addDays(start, 7);
};

function weekOptions(start: string) {
  const current = weekHasToday(start);
  return {
    queryKey: weekKey(start),
    queryFn: () => loadWeek(start),
    // This week refreshes for live scores; other weeks rarely change.
    staleTime: current ? 20 * 1000 : 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  };
}

export function useWeekGames(start: string) {
  const current = weekHasToday(start);
  return useQuery({ ...weekOptions(start), refetchInterval: current ? 30 * 1000 : false });
}

/** Load the weeks either side ahead of a swipe, so they open at once. */
export function usePrefetchNeighbourWeeks(start: string) {
  const client = useQueryClient();
  useEffect(() => {
    void client.prefetchQuery(weekOptions(addDays(start, -7)));
    void client.prefetchQuery(weekOptions(addDays(start, 7)));
  }, [client, start]);
}

/** Tip-offs are UK wall-clock stored as UTC, so a game's day is its UTC date. */
const dayOf = (iso: string) => String(iso).slice(0, 10);

export function useDayGames(date: string) {
  const week = useWeekGames(weekStart(date));
  const games = useMemo(() => week.data?.games.filter((g) => dayOf(g.match_time) === date), [week.data, date]);
  return { data: games, isLoading: week.isLoading, isError: week.isError, leagues: week.data?.leagues };
}

/** How many games each day of a week has, and which have one live, for the calendar's dots. */
export function useWeekCounts(start: string) {
  const week = useWeekGames(start);
  const data = useMemo(() => {
    if (!week.data) return undefined;
    const days: Record<string, { games: number; live: boolean }> = {};
    for (const g of week.data.games) {
      const d = (days[dayOf(g.match_time)] ??= { games: 0, live: false });
      d.games++;
      if (g.kind === "live") d.live = true;
    }
    return days;
  }, [week.data]);
  return { data };
}
