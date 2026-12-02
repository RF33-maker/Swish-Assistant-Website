/**
 * Spells: a run of a team's games set against another run of its games, such as a
 * three-game win streak against the three games before it.
 *
 * Used by the league page's Compare tab (where the two spells can be picked by hand),
 * by Ask Swish (the compare_spells tool) and by the app's feed (a before-and-after
 * post when a streak reaches three). All three read the same numbers from here.
 *
 * Games are always oldest first in this file. Every write-up quotes the numbers it
 * rests on, and a change is only called out when it clears the metric's threshold
 * from the form catalogue, so a streak that changed little says so rather than
 * inventing a story.
 */

import { METRICS, formatMetric, windowOf, type FormGame, type FormWindow, type MetricDef, type MetricKey } from "./teamForm";

export type SpellResult = "W" | "L";

/** A run of straight wins or straight losses, by position in the oldest-first list. */
export interface Run {
  result: SpellResult;
  /** Index of the first game of the run. */
  start: number;
  /** Index of the last game of the run (inclusive). */
  end: number;
  length: number;
}

/** A stretch of games picked out of the season, by position (inclusive). */
export interface SpellRange {
  start: number;
  end: number;
}

export function resultOf(game: FormGame): SpellResult | null {
  if (game.own.pts > game.opp.pts) return "W";
  if (game.own.pts < game.opp.pts) return "L";
  return null;
}

/** Sorts games oldest first and drops repeats of one game. */
export function chronological(games: FormGame[]): FormGame[] {
  const seen = new Set<string>();
  return games
    .filter((g) => (seen.has(g.gameKey) ? false : (seen.add(g.gameKey), true)))
    .slice()
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/** Every run of two or more straight wins or losses, oldest first. */
export function runsOf(games: FormGame[], minLength = 2): Run[] {
  const runs: Run[] = [];
  let i = 0;
  while (i < games.length) {
    const result = resultOf(games[i]);
    let j = i;
    while (result && j + 1 < games.length && resultOf(games[j + 1]) === result) j++;
    if (result && j - i + 1 >= minLength) runs.push({ result, start: i, end: j, length: j - i + 1 });
    i = j + 1;
  }
  return runs;
}

/** The run the team is on now (ending with its latest game), if it is two games or more. */
export function currentRun(games: FormGame[], minLength = 2): Run | null {
  const runs = runsOf(games, minLength);
  const last = runs[runs.length - 1];
  return last && last.end === games.length - 1 ? last : null;
}

/** The same number of games straight before a range, as many as there are. */
export function spellBefore(range: SpellRange, length = range.end - range.start + 1): SpellRange | null {
  if (range.start <= 0) return null;
  return { start: Math.max(0, range.start - length), end: range.start - 1 };
}

export const sliceOf = (games: FormGame[], range: SpellRange) => games.slice(range.start, range.end + 1);

export function describeRun(run: Pick<Run, "result" | "length">): string {
  return `${run.length}-game ${run.result === "W" ? "winning" : "losing"} streak`;
}

/** The stats a spell comparison shows, in order. */
export const SPELL_METRICS: MetricKey[] = [
  "ppg", "oppPpg", "margin", "ortg", "drtg", "net", "pace",
  "efg", "oppEfg", "threePct", "threeRate", "ftRate",
  "tovPct", "forcedTovPct", "orebPct", "drebPct", "astRate",
  "paintPpg", "fastbreakPpg", "secondChancePpg", "offTovPpg", "benchPpg",
];

export interface SpellRow {
  key: MetricKey;
  label: string;
  group: MetricDef["group"];
  before: number | null;
  during: number | null;
  /** during − before. */
  change: number | null;
  /** True when the change is for the better, false for the worse, null for style stats or no number. */
  improved: boolean | null;
  /** The change measured in thresholds: 1 or more is worth talking about. */
  size: number;
  beforeText: string;
  duringText: string;
  lowerIsBetter?: boolean;
  neutral?: boolean;
}

export interface SpellComparison {
  before: FormWindow;
  during: FormWindow;
  rows: SpellRow[];
  /** The rows that moved at least one threshold, biggest first. */
  shifts: SpellRow[];
}

export function compareSpells(before: FormGame[], during: FormGame[]): SpellComparison {
  const b = windowOf(before);
  const d = windowOf(during);
  const rows: SpellRow[] = [];
  for (const key of SPELL_METRICS) {
    const def = METRICS.find((m) => m.key === key);
    if (!def) continue;
    const bv = b.metrics[key];
    const dv = d.metrics[key];
    // A feed that doesn't record a stat gives zeros on both sides; that says nothing.
    if ((bv == null || bv === 0) && (dv == null || dv === 0)) continue;
    const change = bv != null && dv != null ? dv - bv : null;
    const improved = change == null || def.neutral || change === 0 ? null : def.lowerIsBetter ? change < 0 : change > 0;
    rows.push({
      key,
      label: def.label,
      group: def.group,
      before: bv,
      during: dv,
      change,
      improved,
      size: change == null ? 0 : Math.abs(change) / def.threshold,
      beforeText: formatMetric(def, bv),
      duringText: formatMetric(def, dv),
      lowerIsBetter: def.lowerIsBetter,
      neutral: def.neutral,
    });
  }
  // Points scored and allowed move with pace; when the ratings are there, they tell the story better.
  const hasRatings = rows.some((r) => r.key === "ortg" && r.size > 0);
  const shifts = rows
    .filter((r) => r.size >= 1 && !(hasRatings && (r.key === "ppg" || r.key === "oppPpg" || r.key === "margin")))
    .sort((x, y) => y.size - x.size);
  return { before: b, during: d, rows, shifts };
}

const record = (w: FormWindow) => `${w.wins}-${w.losses}`;

/** "Allowing 8.4 fewer points per 100 (104.2 → 95.8)" — one changed stat in words, with its numbers. */
export function shiftSentence(row: SpellRow): string {
  const def = METRICS.find((m) => m.key === row.key)!;
  const amount = Math.abs(row.change ?? 0);
  const units = def.unit === "%" ? " points" : "";
  const dir = (row.change ?? 0) > 0 ? "up" : "down";
  return `${def.label} ${dir} ${amount.toFixed(def.decimals)}${units} (${row.beforeText} → ${row.duringText})`;
}

/**
 * A short, factual summary of a comparison: the records, then up to `max` of the
 * biggest changes. Says plainly when nothing moved past its threshold.
 */
export function spellSummary(
  cmp: SpellComparison,
  labels: { before: string; during: string } = { before: "before", during: "during" },
  max = 3,
): string {
  const head = `${labels.during}: ${record(cmp.during)} over ${cmp.during.games}; ${labels.before}: ${record(cmp.before)} over ${cmp.before.games}.`;
  const shifts = cmp.shifts.slice(0, max);
  if (shifts.length === 0) return `${head} No stat moved far enough to stand out.`;
  return `${head} ${shifts.map(shiftSentence).join("; ")}.`;
}

/** The default comparison for a team: its current run against the same number of games before it. */
export function currentSpells(games: FormGame[], minLength = 2):
  | { run: Run; during: SpellRange; before: SpellRange }
  | null {
  const run = currentRun(games, minLength);
  if (!run) return null;
  const during = { start: run.start, end: run.end };
  const before = spellBefore(during);
  return before ? { run, during, before } : null;
}

/**
 * Builds a team's games from rows that have already been turned into stat lines.
 * `rows` is every side of every game in the competition (so opponents can be found);
 * `isTeam` picks out the team's own side. Games with no opponent row are skipped.
 */
export function pairTeamGames<R>(
  rows: R[],
  get: { gameKey: (r: R) => string; name: (r: R) => string; date: (r: R) => string; side?: (r: R) => number; line: (r: R) => FormGame["own"] },
  isTeam: (r: R) => boolean,
): FormGame[] {
  const byGame = new Map<string, R[]>();
  rows.forEach((r) => {
    const k = get.gameKey(r);
    if (!k) return;
    const list = byGame.get(k);
    if (list) list.push(r);
    else byGame.set(k, [r]);
  });
  const games: FormGame[] = [];
  byGame.forEach((sides, gameKey) => {
    const own = sides.find(isTeam);
    if (!own) return;
    const opp = sides.find((s) => s !== own && !isTeam(s));
    if (!opp) return;
    const side = get.side ? (Number(get.side(own)) === 2 ? 2 : 1) : 1;
    games.push({ gameKey, date: get.date(own), opponent: get.name(opp), side, own: get.line(own), opp: get.line(opp) });
  });
  return chronological(games);
}
