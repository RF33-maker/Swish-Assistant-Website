import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { ScoreGame } from "@/lib/scores";

/**
 * Any day's games, for the app's Scores calendar. /api/scores only covers
 * live, the next seven days and the last 24 hours; picking a date further
 * back or ahead reads the schedule directly. The rules mirror the server's
 * (server/routes.ts fetchScores): public competitions only, REBA left out,
 * game_schedule's status decides live and final, v_game_results carries the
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

/** The public competitions games are shown under, with a logo each (its own, else its league brand's). */
function useDisplayLeagues() {
  return useQuery({
    queryKey: ["scores-display-leagues"],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const [{ data: comps }, { data: brands }] = await Promise.all([
        supabase.from("competitions").select("league_id, name, slug, logo_url, trending_position, competition_id, is_public"),
        supabase.from("leagues").select("id, logo_url"),
      ]);
      const brandLogo = new Map((brands ?? []).map((b: { id: string; logo_url: string | null }) => [b.id, b.logo_url]));
      const out = new Map<string, DayLeague>();
      for (const c of comps ?? []) {
        if (!c.is_public || !c.name || !c.slug || /reba/i.test(c.name)) continue;
        out.set(c.league_id, {
          league_id: c.league_id,
          name: stripSeason(c.name),
          slug: c.slug,
          logoUrl: c.logo_url || (c.competition_id ? brandLogo.get(c.competition_id) ?? null : null),
          order: c.trending_position ?? Number.MAX_SAFE_INTEGER,
        });
      }
      return out;
    },
  });
}

export function useDayGames(date: string) {
  const { data: leagues } = useDisplayLeagues();
  const isToday = date === ukToday();
  const query = useQuery({
    queryKey: ["scores-day", date],
    enabled: !!leagues,
    staleTime: isToday ? 20 * 1000 : 5 * 60 * 1000,
    refetchInterval: isToday ? 30 * 1000 : false,
    queryFn: async (): Promise<DayGame[]> => {
      const ids = Array.from(leagues!.keys());
      const { data: sched } = await supabase
        .from("game_schedule")
        .select("game_key, league_id, matchtime, hometeam, awayteam, status")
        .in("league_id", ids)
        .gte("matchtime", `${date}T00:00:00Z`)
        .lt("matchtime", `${addDays(date, 1)}T00:00:00Z`)
        .order("matchtime", { ascending: true })
        .limit(300);
      const rows = (sched ?? []).filter((s) => s.game_key && s.hometeam && s.awayteam && s.matchtime);
      const keys = rows.map((s) => s.game_key);
      const scores = new Map<string, { home_score: number | null; away_score: number | null }>();
      if (keys.length) {
        const { data: res } = await supabase
          .from("v_game_results")
          .select("game_key, home_score, away_score")
          .in("game_key", keys);
        for (const r of res ?? []) scores.set(r.game_key, r);
      }
      const seen = new Set<string>();
      const out: DayGame[] = [];
      for (const s of rows) {
        if (seen.has(s.game_key)) continue;
        seen.add(s.game_key);
        const lg = leagues!.get(s.league_id)!;
        const sc = scores.get(s.game_key);
        const kind: DayKind = isCurrentLive(s.status, s.matchtime) ? "live" : isFinal(s.status) ? "result" : "upcoming";
        out.push({
          kind,
          game_key: s.game_key,
          league_id: s.league_id,
          league_name: lg.name,
          league_slug: lg.slug,
          match_time: s.matchtime,
          home_team: s.hometeam,
          away_team: s.awayteam,
          home_score: kind === "upcoming" ? null : sc?.home_score ?? null,
          away_score: kind === "upcoming" ? null : sc?.away_score ?? null,
          status: s.status,
        });
      }
      return out;
    },
  });
  return { ...query, leagues };
}

/** How many games each day of a week has, and which have one live, for the calendar's dots. */
export function useWeekCounts(start: string) {
  const { data: leagues } = useDisplayLeagues();
  return useQuery({
    queryKey: ["scores-week", start],
    enabled: !!leagues,
    staleTime: 2 * 60 * 1000,
    refetchInterval: 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase
        .from("game_schedule")
        .select("league_id, matchtime, status")
        .in("league_id", Array.from(leagues!.keys()))
        .gte("matchtime", `${start}T00:00:00Z`)
        .lt("matchtime", `${addDays(start, 7)}T00:00:00Z`)
        .limit(1000);
      const days: Record<string, { games: number; live: boolean }> = {};
      for (const g of data ?? []) {
        const key = String(g.matchtime).slice(0, 10);
        const d = (days[key] ??= { games: 0, live: false });
        d.games++;
        if (isCurrentLive(g.status, g.matchtime)) d.live = true;
      }
      return days;
    },
  });
}
