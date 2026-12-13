import { clockSeconds, clockText, parseScore, shortName } from "./gameAlerts";

/**
 * A game's state for its Live Activity (lock screen + Dynamic Island), worked
 * out from the schedule status, the play-by-play and the box-score totals.
 * Pure, so it can be tested; server/liveActivities.ts loads and sends it.
 * The field names must match GameActivityAttributes.ContentState in
 * ios/App/Shared/GameActivityAttributes.swift.
 */

export interface ActivityState {
  homeScore: number;
  awayScore: number;
  /** "Q3", "OT", "Half time", "End of Q1", "Final", "Tip-off soon". */
  period: string;
  clock: string | null;
  status: "scheduled" | "live" | "break" | "final";
  lastPlay: string | null;
}

export interface ActivityEvent {
  action_number: number;
  period: number | null;
  period_type: string | null;
  clock: string | null;
  action_type: string | null;
  sub_type: string | null;
  score: string | null;
  scoring: boolean | null;
  success: boolean | null;
  player_name: string | null;
}

const periodName = (period: number | null, periodType: string | null) => {
  const ot = /^OVERTIME$/i.test(periodType ?? "") || (period ?? 0) > 4;
  if (!ot) return `Q${period ?? 1}`;
  const n = Math.max(1, (period ?? 5) - 4);
  return n === 1 ? "OT" : `OT${n}`;
};

const PLAY: Record<string, string> = { "3pt": "3PT", "2pt": "2PT", freethrow: "FT" };

/** One game's state for the Live Activity, from its schedule status, play-by-play and box-score totals. */
export function activityState(
  status: string,
  events: ActivityEvent[],
  totals: { home: number | null; away: number | null },
): ActivityState {
  const sorted = [...events].sort((a, b) => a.action_number - b.action_number);
  const last = sorted[sorted.length - 1];
  const lastScore = [...sorted].reverse().map((e) => parseScore(e.score)).find(Boolean) ?? null;
  const scoring = [...sorted].reverse().find((e) => e.scoring && e.success !== false && PLAY[(e.action_type ?? "").toLowerCase()] && e.player_name);
  const lastPlay = scoring ? `${shortName(scoring.player_name!)} ${PLAY[(scoring.action_type ?? "").toLowerCase()]}` : null;
  const s = (status || "").toLowerCase();
  const homeScore = (s === "final" ? totals.home : null) ?? lastScore?.[0] ?? totals.home ?? 0;
  const awayScore = (s === "final" ? totals.away : null) ?? lastScore?.[1] ?? totals.away ?? 0;

  if (s === "final") {
    const ot = sorted.some((e) => /^OVERTIME$/i.test(e.period_type ?? "") || (e.period ?? 0) > 4);
    return { homeScore, awayScore, period: ot ? "Final (OT)" : "Final", clock: null, status: "final", lastPlay };
  }
  if (!last || s === "scheduled") {
    return { homeScore: 0, awayScore: 0, period: "Tip-off soon", clock: null, status: "scheduled", lastPlay: null };
  }
  const type = (last.action_type ?? "").toLowerCase();
  const sub = (last.sub_type ?? "").toLowerCase();
  const name = periodName(last.period, last.period_type);
  if ((type === "period" || type === "game") && sub === "end") {
    const label = name === "Q2" ? "Half time" : name === "Q4" ? "End of the 4th" : `End of ${name}`;
    return { homeScore, awayScore, period: label, clock: null, status: "break", lastPlay };
  }
  const left = clockSeconds(last.clock);
  return { homeScore, awayScore, period: name, clock: left !== null ? clockText(left).replace(/s$/, "") : null, status: "live", lastPlay };
}

