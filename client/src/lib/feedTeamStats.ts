/**
 * Team numbers for the Feed: a hot shooting game, and a team running above its
 * own season averages over its last two or three games. Only the maths and the
 * wording live here; the Feed loads the box scores and builds the posts.
 */

/** One team's box score totals for one game. */
export interface TeamGameLine {
  gameKey: string;
  /** Tip-off. */
  at: string;
  team: string;
  opponent: string;
  leagueId: string;
  pts: number;
  oppPts: number;
  fgm: number; fga: number;
  tpm: number; tpa: number;
  ftm: number; fta: number;
  reb: number;
  ast: number;
}

export type HeatStat = "fg" | "tp" | "ft" | "reb" | "ast";

/** A game's shooting against the team's usual, row by row. */
export interface TeamShootingVisual {
  type: "shooting";
  team: string;
  opponent: string;
  leagueId: string;
  won: boolean;
  score: string;
  rows: Array<{ key: "fg" | "tp" | "ft"; made: number; attempts: number; pct: number | null; usual: number | null; hot: boolean }>;
}

/** A team's last few games against its season before them: one stat game by game, then every stat side by side. */
export interface TeamHeatVisual {
  type: "teamheat";
  team: string;
  leagueId: string;
  stat: HeatStat;
  /** Games in the hot stretch. */
  n: number;
  /** The lead stat's average before the stretch. */
  before: number;
  /** Oldest first. */
  games: Array<{ value: number; label: string; opponent: string; leagueId: string; inRun: boolean }>;
  rows: Array<{ stat: HeatStat; recent: number; before: number; hot: boolean }>;
}

const pctOf = (made: number, attempts: number) => (attempts > 0 ? (100 * made) / attempts : null);
const sum = (xs: TeamGameLine[], f: (g: TeamGameLine) => number) => xs.reduce((s, g) => s + f(g), 0);
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const listJoin = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
const resultOf = (g: TeamGameLine) =>
  g.pts > g.oppPts ? `a ${g.pts}–${g.oppPts} win over ${g.opponent}` : g.pts < g.oppPts ? `a ${g.oppPts}–${g.pts} loss to ${g.opponent}` : `a ${g.pts}–${g.oppPts} game with ${g.opponent}`;

// ── A hot shooting game ────────────────────────────────────────────────────

/**
 * What counts: 55% from the field, 48% from three on a proper number of
 * attempts, or 15 threes made. Each is about one team's game in twenty.
 */
const SHOOTING = { fgPct: 55, fgAttempts: 40, tpPct: 48, tpAttempts: 18, tpMade: 15 };
/** Games before a "usual" or a "best of the season" means anything. */
const MIN_EARLIER = 3;
const MIN_LEAGUE_GAMES = 20;

export interface HotShooting {
  line: TeamGameLine;
  /** What the post leads on: field goal %, threes made, or three-point %. */
  lead: "fg" | "tpm" | "tp";
  fgPct: number;
  tpPct: number | null;
  ftPct: number | null;
  /** The team's shooting in its earlier games this season; null until there are a few. */
  usual: { fgPct: number | null; tpPct: number | null; ftPct: number | null; tpMade: number } | null;
  /** The team's best game of the season on the lead number. */
  teamBest: boolean;
  /** The best by any team in the competition this season. */
  leagueBest: "outright" | "joint" | null;
}

/**
 * Whether this game was a hot shooting night. `season` is the team's other
 * games in the competition and `league` every team's, this one left out of both.
 */
export function hotShooting(line: TeamGameLine, season: TeamGameLine[], league: TeamGameLine[]): HotShooting | null {
  const fgPct = pctOf(line.fgm, line.fga);
  if (fgPct == null) return null;
  const tpPct = pctOf(line.tpm, line.tpa);
  const fgHot = line.fga >= SHOOTING.fgAttempts && fgPct >= SHOOTING.fgPct;
  const manyThrees = line.tpm >= SHOOTING.tpMade;
  const tpHot = tpPct != null && line.tpa >= SHOOTING.tpAttempts && tpPct >= SHOOTING.tpPct;
  if (!fgHot && !manyThrees && !tpHot) return null;
  const lead: HotShooting["lead"] = fgHot ? "fg" : manyThrees ? "tpm" : "tp";

  // The lead number for any game, with thin-attempt games out of the running.
  const measure = (g: TeamGameLine): number =>
    lead === "fg" ? (g.fga >= SHOOTING.fgAttempts ? pctOf(g.fgm, g.fga) ?? -1 : -1)
    : lead === "tpm" ? g.tpm
    : g.tpa >= SHOOTING.tpAttempts ? pctOf(g.tpm, g.tpa) ?? -1 : -1;
  const mine = measure(line);
  const earlier = season.filter((g) => g.at < line.at);
  const others = league.filter((g) => g !== line);
  return {
    line, lead, fgPct, tpPct, ftPct: pctOf(line.ftm, line.fta),
    usual: earlier.length >= MIN_EARLIER
      ? {
          fgPct: pctOf(sum(earlier, (g) => g.fgm), sum(earlier, (g) => g.fga)),
          tpPct: pctOf(sum(earlier, (g) => g.tpm), sum(earlier, (g) => g.tpa)),
          ftPct: pctOf(sum(earlier, (g) => g.ftm), sum(earlier, (g) => g.fta)),
          tpMade: sum(earlier, (g) => g.tpm) / earlier.length,
        }
      : null,
    teamBest: season.length >= MIN_EARLIER && season.every((g) => measure(g) < mine),
    leagueBest: others.length >= MIN_LEAGUE_GAMES && others.every((g) => measure(g) <= mine)
      ? others.some((g) => measure(g) === mine) ? "joint" : "outright"
      : null,
  };
}

/** The post for a hot shooting game. `where` is the competition without its season. */
export function shootingPost(hot: HotShooting, where: string): { headline: string; body: string; weight: number; visual: TeamShootingVisual } {
  const g = hot.line;
  const u = hot.usual;
  const threes = `${g.tpm} of ${g.tpa} from three`;
  let headline: string;
  let body: string;
  if (hot.lead === "fg") {
    headline = `${g.team}: ${Math.round(hot.fgPct)}% from the field`;
    body = `${g.team} made ${g.fgm} of ${g.fga} shots (${f1(hot.fgPct)}%) in ${resultOf(g)}${g.tpm >= 10 ? `, with ${threes}` : ""}.`;
    if (u?.fgPct != null) body += ` They'd shot ${f1(u.fgPct)}% this season before it.`;
    if (hot.leagueBest) body += ` It's the ${hot.leagueBest === "joint" ? "joint best" : "best"} shooting game in ${where} this season.`;
    else if (hot.teamBest) body += " It's their best shooting game of the season.";
  } else if (hot.lead === "tpm") {
    headline = `${g.team}: ${g.tpm} threes`;
    body = `${g.team} made ${g.tpm} threes from ${g.tpa} attempts${hot.tpPct != null ? ` (${f1(hot.tpPct)}%)` : ""} in ${resultOf(g)}.`;
    if (u) body += ` They'd averaged ${f1(u.tpMade)} a game before it.`;
    if (hot.leagueBest) body += ` ${hot.leagueBest === "joint" ? "No team has made more" : "It's the most"} in a ${where} game this season.`;
    else if (hot.teamBest) body += " It's their most in a game this season.";
  } else {
    headline = `${g.team}: ${Math.round(hot.tpPct ?? 0)}% from three`;
    body = `${g.team} made ${g.tpm} of ${g.tpa} threes (${f1(hot.tpPct ?? 0)}%) in ${resultOf(g)}.`;
    if (u?.tpPct != null) body += ` They'd shot ${f1(u.tpPct)}% from three this season before it.`;
    if (hot.leagueBest) body += ` It's the ${hot.leagueBest === "joint" ? "joint best" : "best"} three-point shooting game in ${where} this season.`;
    else if (hot.teamBest) body += " It's their best three-point shooting game of the season.";
  }
  const above = (pct: number | null, usual: number | null | undefined) => pct != null && usual != null && pct > usual;
  return {
    headline,
    body,
    weight: hot.leagueBest ? 5 : hot.teamBest ? 4 : 3,
    visual: {
      type: "shooting", team: g.team, opponent: g.opponent, leagueId: g.leagueId, won: g.pts > g.oppPts, score: `${g.pts}–${g.oppPts}`,
      rows: [
        { key: "fg", made: g.fgm, attempts: g.fga, pct: hot.fgPct, usual: u?.fgPct ?? null, hot: hot.lead === "fg" || above(hot.fgPct, u?.fgPct) },
        { key: "tp", made: g.tpm, attempts: g.tpa, pct: hot.tpPct, usual: u?.tpPct ?? null, hot: hot.lead !== "fg" || above(hot.tpPct, u?.tpPct) },
        { key: "ft", made: g.ftm, attempts: g.fta, pct: hot.ftPct, usual: u?.ftPct ?? null, hot: above(hot.ftPct, u?.ftPct) },
      ],
    },
  };
}

// ── A team heating up ──────────────────────────────────────────────────────

const HEAT_STATS: HeatStat[] = ["fg", "tp", "ft", "reb", "ast"];

/**
 * How far above its earlier average a team has to run before it's worth
 * saying: percentage points for shooting, a game for the rest. Two games is a
 * smaller sample than three, so it has to clear a higher bar.
 */
const HEAT_BAR: Record<HeatStat, { three: number; two: number }> = {
  fg: { three: 6, two: 9 },
  tp: { three: 9, two: 13 },
  ft: { three: 5, two: 7 },
  reb: { three: 7, two: 10 },
  ast: { three: 5, two: 7 },
};
/** Three-point % only counts on a real number of attempts a game. */
const HEAT_MIN_THREES = 15;

/** One game's number: a percentage for shooting, a count for the rest. */
const gameValue = (stat: HeatStat, g: TeamGameLine): number | null =>
  stat === "fg" ? pctOf(g.fgm, g.fga) : stat === "tp" ? pctOf(g.tpm, g.tpa) : stat === "ft" ? g.ftm : stat === "reb" ? g.reb : g.ast;

/** The same number over several games: shots pooled, counts averaged. */
const spanValue = (stat: HeatStat, gs: TeamGameLine[]): number | null =>
  !gs.length ? null
  : stat === "fg" ? pctOf(sum(gs, (g) => g.fgm), sum(gs, (g) => g.fga))
  : stat === "tp" ? pctOf(sum(gs, (g) => g.tpm), sum(gs, (g) => g.tpa))
  : sum(gs, (g) => (stat === "ft" ? g.ftm : stat === "reb" ? g.reb : g.ast)) / gs.length;

export interface TeamHeat {
  /** Games in the stretch, newest first, and the season before them. */
  n: 2 | 3;
  run: TeamGameLine[];
  won: number;
  lost: number;
  /** What's up, strongest first. */
  signals: Array<{ stat: HeatStat; recent: number; before: number }>;
  /** How far past its bar the strongest one is: 1 just clears it, 2 doubles it. */
  strength: number;
  /** Every stat, hot or not, for the side-by-side. */
  all: Array<{ stat: HeatStat; recent: number; before: number; hot: boolean }>;
}

/**
 * Whether a team is running hot: over its last three games (or failing that,
 * its last two), a stat well above its average in the games before, with every
 * game of the stretch above that average. It also has to be above what the
 * competition's teams average, so a poor side getting less poor isn't called
 * hot. `games` is the team's season, newest first; `league` is every team's.
 */
export function teamHeat(games: TeamGameLine[], league: TeamGameLine[]): TeamHeat | null {
  for (const n of [3, 2] as const) {
    if (games.length < n + MIN_EARLIER) continue;
    const run = games.slice(0, n);
    const rest = games.slice(n);
    const all: TeamHeat["all"] = [];
    const signals: Array<{ stat: HeatStat; recent: number; before: number; strength: number }> = [];
    for (const stat of HEAT_STATS) {
      const recent = spanValue(stat, run);
      const before = spanValue(stat, rest);
      if (recent == null || before == null) continue;
      const bar = HEAT_BAR[stat][n === 3 ? "three" : "two"];
      const norm = spanValue(stat, league);
      const hot =
        recent - before >= bar &&
        (norm == null || recent > norm) &&
        run.every((g) => (gameValue(stat, g) ?? -1) > before) &&
        (stat !== "tp" || sum(run, (g) => g.tpa) / n >= HEAT_MIN_THREES);
      all.push({ stat, recent, before, hot });
      if (hot) signals.push({ stat, recent, before, strength: (recent - before) / bar });
    }
    if (!signals.length) continue;
    signals.sort((a, b) => b.strength - a.strength);
    return {
      n, run,
      won: run.filter((g) => g.pts > g.oppPts).length,
      lost: run.filter((g) => g.pts < g.oppPts).length,
      signals: signals.map(({ stat, recent, before }) => ({ stat, recent, before })),
      strength: signals[0].strength,
      all,
    };
  }
  return null;
}

const HEAT_HEADLINE: Record<HeatStat, (v: string, n: number) => string> = {
  fg: (v, n) => `${v}% shooting over their last ${n}`,
  tp: (v, n) => `${v}% from three over their last ${n}`,
  ft: (v, n) => `${v} free throws made a game over their last ${n}`,
  reb: (v, n) => `${v} rebounds a game over their last ${n}`,
  ast: (v, n) => `${v} assists a game over their last ${n}`,
};
const HEAT_LEAD: Record<HeatStat, (recent: string, before: string, span: string) => string> = {
  fg: (r, b, s) => `have made ${r}% of their shots ${s}, up from ${b}% before that`,
  tp: (r, b, s) => `have made ${r}% of their threes ${s}, up from ${b}% before that`,
  ft: (r, b, s) => `have made ${r} free throws a game ${s}, up from ${b} before that`,
  reb: (r, b, s) => `have averaged ${r} rebounds ${s}, up from ${b} before that`,
  ast: (r, b, s) => `have averaged ${r} assists ${s}, up from ${b} before that`,
};
const HEAT_ALSO: Record<HeatStat, (recent: string, before: string) => string> = {
  fg: (r, b) => `shooting (${r}% from ${b}%)`,
  tp: (r, b) => `three-point shooting (${r}% from ${b}%)`,
  ft: (r, b) => `free throws made (${r} a game from ${b})`,
  reb: (r, b) => `rebounds (${r} a game from ${b})`,
  ast: (r, b) => `assists (${r} a game from ${b})`,
};

/** The post for a team running hot. `games` is the team's season, newest first. */
export function heatPost(heat: TeamHeat, games: TeamGameLine[], where: string): { headline: string; body: string; badge: string; weight: number; visual: TeamHeatVisual } {
  const [lead, ...others] = heat.signals;
  const team = heat.run[0].team;
  const span = `over their last ${heat.n} games in ${where}`;
  let body = `${team} ${HEAT_LEAD[lead.stat](f1(lead.recent), f1(lead.before), span)}.`;
  if (others.length) body += ` Also up: ${listJoin(others.map((s) => HEAT_ALSO[s.stat](f1(s.recent), f1(s.before))))}.`;
  body += heat.won === heat.n ? ` They've won ${heat.n === 2 ? "both" : `all ${heat.n}`}.`
    : heat.lost === heat.n ? ` They've lost ${heat.n === 2 ? "both" : `all ${heat.n}`} all the same.`
    : ` They're ${heat.won}–${heat.lost} in that stretch.`;
  const shown = games.slice(0, Math.min(games.length, heat.n + 4)).reverse();
  return {
    headline: `${team}: ${HEAT_HEADLINE[lead.stat](f1(lead.recent), heat.n)}`,
    body,
    // "Heating up" is for shooting; more rebounds, assists or free throws is a team on the up.
    badge: lead.stat === "fg" || lead.stat === "tp" ? "Heating up" : "Trending up",
    // Several stats up at once, or one far past its bar, is the stronger story.
    weight: heat.signals.length >= 2 || heat.strength >= 1.5 ? 4 : 3,
    visual: {
      type: "teamheat", team, leagueId: heat.run[0].leagueId, stat: lead.stat, n: heat.n, before: lead.before,
      games: shown.map((g, i) => {
        const value = gameValue(lead.stat, g) ?? 0;
        return {
          value,
          label: lead.stat === "fg" || lead.stat === "tp" ? `${Math.round(value)}%` : String(value),
          opponent: g.opponent,
          leagueId: g.leagueId,
          inRun: i >= shown.length - heat.n,
        };
      }),
      rows: heat.all,
    },
  };
}
