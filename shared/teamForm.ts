/**
 * Per-game team form maths shared by the site, the app and Ask Swish: one side of a
 * game as a stat line, a window of games summed into rates, and the metric catalogue.
 *
 * Rates are built from summed totals across a window, never by averaging per-game
 * percentages — a 2-for-2 night would otherwise weigh the same as 30-for-60.
 */

/** One side of one game, as read from team_stats. */
export interface TeamStatLine {
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  oreb: number;
  dreb: number;
  ast: number;
  tov: number;
  stl: number;
  blk: number;
  paint: number;
  fastbreak: number;
  secondChance: number;
  offTurnovers: number;
  bench: number;
}

export interface FormGame {
  gameKey: string;
  date: string;
  opponent: string;
  side: 1 | 2;
  own: TeamStatLine;
  opp: TeamStatLine;
}

const n = (v: unknown) => Number(v) || 0;

/** Map a raw team_stats row onto a stat line. */
export function toStatLine(row: any): TeamStatLine {
  return {
    pts: n(row.tot_spoints),
    fgm: n(row.tot_sfieldgoalsmade),
    fga: n(row.tot_sfieldgoalsattempted),
    tpm: n(row.tot_sthreepointersmade),
    tpa: n(row.tot_sthreepointersattempted),
    ftm: n(row.tot_sfreethrowsmade),
    fta: n(row.tot_sfreethrowsattempted),
    oreb: n(row.tot_sreboundsoffensive),
    dreb: n(row.tot_sreboundsdefensive),
    ast: n(row.tot_sassists),
    tov: n(row.tot_sturnovers),
    stl: n(row.tot_ssteals),
    blk: n(row.tot_sblocks),
    paint: n(row.tot_spointsinthepaint),
    fastbreak: n(row.tot_spointsfastbreak),
    secondChance: n(row.tot_spointssecondchance),
    offTurnovers: n(row.tot_spointsfromturnovers),
    bench: n(row.tot_sbenchpoints),
  };
}

export const TEAM_STAT_SELECT =
  "game_key, league_id, team_id, name, side, created_at, tot_spoints, tot_sfieldgoalsmade, tot_sfieldgoalsattempted, " +
  "tot_sthreepointersmade, tot_sthreepointersattempted, tot_sfreethrowsmade, tot_sfreethrowsattempted, " +
  "tot_sreboundsoffensive, tot_sreboundsdefensive, tot_sassists, tot_sturnovers, tot_ssteals, tot_sblocks, " +
  "tot_spointsinthepaint, tot_spointsfastbreak, tot_spointssecondchance, tot_spointsfromturnovers, tot_sbenchpoints";

// ── Window aggregates ──────────────────────────────────────────────────────

export type MetricKey =
  | "ppg" | "oppPpg" | "margin" | "ortg" | "drtg" | "net" | "pace"
  | "efg" | "oppEfg" | "tovPct" | "forcedTovPct" | "orebPct" | "drebPct"
  | "ftRate" | "oppFtRate" | "threeRate" | "threePct" | "astRate"
  | "paintPpg" | "fastbreakPpg" | "secondChancePpg" | "offTovPpg" | "benchPpg";

export interface FormWindow {
  games: number;
  wins: number;
  losses: number;
  metrics: Record<MetricKey, number | null>;
}

const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);

function sum(lines: TeamStatLine[]): TeamStatLine {
  const total = toStatLine({});
  lines.forEach((l) => {
    (Object.keys(total) as (keyof TeamStatLine)[]).forEach((k) => { total[k] += l[k]; });
  });
  return total;
}

const possessions = (t: TeamStatLine) => t.fga + 0.44 * t.fta - t.oreb + t.tov;

/** Aggregate the most recent `size` games (games must be newest first). */
export function buildWindow(games: FormGame[], size: number): FormWindow {
  return windowOf(games.slice(0, size));
}

/** Aggregate exactly the games given, in any order. */
export function windowOf(slice: FormGame[]): FormWindow {
  const own = sum(slice.map((g) => g.own));
  const opp = sum(slice.map((g) => g.opp));
  const g = slice.length;
  // Both teams' possession estimates averaged — they differ only by noise
  // in a single game, and averaging steadies small windows.
  const poss = (possessions(own) + possessions(opp)) / 2;
  const perGame = (v: number) => (g > 0 ? v / g : null);
  const ortg = poss > 0 ? (own.pts / poss) * 100 : null;
  const drtg = poss > 0 ? (opp.pts / poss) * 100 : null;

  return {
    games: g,
    wins: slice.filter((x) => x.own.pts > x.opp.pts).length,
    losses: slice.filter((x) => x.own.pts < x.opp.pts).length,
    metrics: {
      ppg: perGame(own.pts),
      oppPpg: perGame(opp.pts),
      margin: perGame(own.pts - opp.pts),
      ortg,
      drtg,
      net: ortg != null && drtg != null ? ortg - drtg : null,
      pace: perGame(poss),
      efg: pct(own.fgm + 0.5 * own.tpm, own.fga),
      oppEfg: pct(opp.fgm + 0.5 * opp.tpm, opp.fga),
      tovPct: pct(own.tov, own.fga + 0.44 * own.fta + own.tov),
      forcedTovPct: pct(opp.tov, opp.fga + 0.44 * opp.fta + opp.tov),
      orebPct: pct(own.oreb, own.oreb + opp.dreb),
      drebPct: pct(own.dreb, own.dreb + opp.oreb),
      ftRate: pct(own.fta, own.fga),
      oppFtRate: pct(opp.fta, opp.fga),
      threeRate: pct(own.tpa, own.fga),
      threePct: pct(own.tpm, own.tpa),
      astRate: pct(own.ast, own.fgm),
      paintPpg: perGame(own.paint),
      fastbreakPpg: perGame(own.fastbreak),
      secondChancePpg: perGame(own.secondChance),
      offTovPpg: perGame(own.offTurnovers),
      benchPpg: perGame(own.bench),
    },
  };
}

// ── Metric catalogue ───────────────────────────────────────────────────────

export interface MetricDef {
  key: MetricKey;
  label: string;
  group: "Results" | "Shooting" | "Possessions" | "Scoring sources";
  unit?: string;
  decimals: number;
  lowerIsBetter?: boolean;
  /** Smallest gap that is worth talking about, in the metric's own units. */
  threshold: number;
  /** Style stats describe how a team plays, not whether it is better. */
  neutral?: boolean;
  /** Why this number matters — the second sentence of a gap write-up. */
  why: string;
}

export const METRICS: MetricDef[] = [
  { key: "ppg", label: "Points scored", group: "Results", decimals: 1, threshold: 6,
    why: "Raw scoring is shaped by pace, so read it alongside offensive rating below." },
  { key: "oppPpg", label: "Points allowed", group: "Results", decimals: 1, lowerIsBetter: true, threshold: 6,
    why: "Like points scored, this moves with pace — defensive rating is the fairer comparison." },
  { key: "margin", label: "Average margin", group: "Results", decimals: 1, threshold: 6,
    why: "Margin is the simplest single read of how comfortably a side has been winning or losing." },
  { key: "ortg", label: "Offensive rating", group: "Results", decimals: 1, threshold: 5,
    why: "Points per 100 possessions strips out pace, so it compares attacking quality directly." },
  { key: "drtg", label: "Defensive rating", group: "Results", decimals: 1, lowerIsBetter: true, threshold: 5,
    why: "Points conceded per 100 possessions — the pace-neutral measure of defence." },
  { key: "pace", label: "Possessions per game", group: "Possessions", decimals: 1, threshold: 4, neutral: true,
    why: "Tempo is style rather than quality: the side that controls it plays the game on its own terms." },
  { key: "efg", label: "Effective FG%", group: "Shooting", unit: "%", decimals: 1, threshold: 3,
    why: "eFG% counts a three as one and a half makes, so it is the best single measure of shot quality and shot-making combined." },
  { key: "oppEfg", label: "Opponent eFG%", group: "Shooting", unit: "%", decimals: 1, lowerIsBetter: true, threshold: 3,
    why: "What opponents shoot is the clearest sign of how hard a defence makes scoring." },
  { key: "threeRate", label: "3PA rate", group: "Shooting", unit: "%", decimals: 1, threshold: 6, neutral: true,
    why: "The share of shots taken from three describes a side's shot diet — how much it leans on the arc." },
  { key: "threePct", label: "3P%", group: "Shooting", unit: "%", decimals: 1, threshold: 4,
    why: "Over a few games three-point percentage swings a lot, so treat a gap here as form rather than a fixed trait." },
  { key: "ftRate", label: "Free-throw rate", group: "Shooting", unit: "%", decimals: 1, threshold: 6,
    why: "Free throws per shot attempt shows how often a side gets to the line — usually a sign it is attacking the paint." },
  { key: "oppFtRate", label: "Opponent FT rate", group: "Shooting", unit: "%", decimals: 1, lowerIsBetter: true, threshold: 6,
    why: "A high number means the defence is fouling — free points conceded and players in foul trouble." },
  { key: "tovPct", label: "Turnover rate", group: "Possessions", unit: "%", decimals: 1, lowerIsBetter: true, threshold: 2,
    why: "Turnovers per possession: every one is a possession that ends without a shot." },
  { key: "forcedTovPct", label: "Turnovers forced", group: "Possessions", unit: "%", decimals: 1, threshold: 2,
    why: "How often a defence ends an opponent's possession before a shot — the source of cheap transition points." },
  { key: "orebPct", label: "Offensive rebound %", group: "Possessions", unit: "%", decimals: 1, threshold: 4,
    why: "The share of its own misses a side gets back — each one is a second chance at a score." },
  { key: "drebPct", label: "Defensive rebound %", group: "Possessions", unit: "%", decimals: 1, threshold: 4,
    why: "Finishing a defensive possession with the rebound; a low number hands the opponent extra shots." },
  { key: "astRate", label: "Assisted baskets", group: "Scoring sources", unit: "%", decimals: 1, threshold: 8, neutral: true,
    why: "The share of made baskets that were assisted — ball movement against one-on-one creation." },
  { key: "paintPpg", label: "Points in the paint", group: "Scoring sources", decimals: 1, threshold: 6,
    why: "Paint points are the most efficient shots on the floor and the ones a set defence most wants to take away." },
  { key: "fastbreakPpg", label: "Fast-break points", group: "Scoring sources", decimals: 1, threshold: 4,
    why: "Points before the defence is set — usually coming off turnovers and long rebounds." },
  { key: "secondChancePpg", label: "Second-chance points", group: "Scoring sources", decimals: 1, threshold: 4,
    why: "What offensive rebounds turn into on the scoreboard." },
  { key: "offTovPpg", label: "Points off turnovers", group: "Scoring sources", decimals: 1, threshold: 4,
    why: "How much a side's defence is feeding its offence." },
  { key: "benchPpg", label: "Bench points", group: "Scoring sources", decimals: 1, threshold: 6,
    why: "Scoring depth beyond the starting five, which matters most in a tight fourth quarter." },
];

export const metricDef = (key: MetricKey) => METRICS.find((m) => m.key === key)!;
export const metricGroup = (key: string) => METRICS.find((m) => m.key === key)?.group;

export function formatMetric(def: MetricDef, value: number | null): string {
  if (value == null) return "—";
  const sign = def.key === "margin" || def.key === "net" ? (value > 0 ? "+" : "") : "";
  return `${sign}${value.toFixed(def.decimals)}${def.unit ?? ""}`;
}
