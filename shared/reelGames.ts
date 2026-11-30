/**
 * Reels: short animated videos that each take one side of the game (comebacks, close games,
 * quarters, style, blown leads), show the whole league on one chart, single out a team and
 * then explain that team's numbers.
 *
 * Everything here works from the play-by-play: each game is read once into a running margin
 * and a list of timed events, and every topic is sums over those. Pure, so it can be tested
 * without a database. The server fetches the events (routes.ts) and the studio draws the
 * result (client/src/lib/generateReel.ts).
 */

// ── input ────────────────────────────────────────────────────────────────────

export type ReelEvent = {
  game_key: string;
  action_number: number;
  team_no: number | null;
  team_id: string | null;
  period: number | null;
  period_type: string | null;
  clock: string | null;
  action_type: string | null;
  sub_type: string | null;
  qualifiers: string[] | null;
  success: boolean | null;
  score: string | null;
  player_name: string | null;
};

export type ReelMeta = {
  /** Team id → name, from the box scores. */
  names: Record<string, string>;
  /** Team id → competition id (for logos, and pools within a competition). */
  leagues: Record<string, string>;
  /** Game key → tip-off, as stored. */
  dates: Record<string, string | null>;
};

// ── output ───────────────────────────────────────────────────────────────────

export type ReelTopic = "comebacks" | "blown" | "closing" | "quarters" | "style";

export type TalkingPoint = { id: string; text: string; teamId?: string };

export type ChartRef =
  /** A line from the corner at the league's rate, e.g. comebacks per game behind. */
  | { kind: "rate"; rate: number; label: string }
  /** Cross lines at the league's figure (or zero) on each axis. */
  | { kind: "cross"; x: number; y: number; xLabel: string; yLabel: string };

export type ReelChart = {
  title: string;
  xLabel: string;
  yLabel: string;
  /** Whole-number axes from zero (counts of games) rather than a fitted range. */
  counts: boolean;
  ref: ChartRef;
  /** Shade the top row of the chart (the leaders). */
  band: boolean;
  /** Corner words for a cross chart, top left / top right / bottom left / bottom right. */
  corners?: [string, string, string, string];
  footnote: string;
  /** How x and y read in the spotlight pill, e.g. "%" or "+". */
  xFormat: "count" | "pct" | "signed" | "num";
  yFormat: "count" | "pct" | "signed" | "num";
};

export type ReelTeam = {
  id: string;
  name: string;
  league_id: string;
  games: number;
  x: number;
  y: number;
  /** The numbers in the spotlight pill, e.g. "4 OF 5". */
  pill: string;
  /** Higher is more worth talking about: drives the default spotlight and the drop-in order. */
  interest: number;
};

export type ReelLeague = {
  topic: ReelTopic;
  deficit: number;
  gamesCounted: number;
  latestGameAt: string | null;
  chart: ReelChart;
  teams: ReelTeam[];
  facts: TalkingPoint[];
};

export type GameRow = {
  opponent: string;
  date: string | null;
  result: string;
  won: boolean;
  /** [game minute, margin] at each change. */
  flow: [number, number][];
  length: number;
  /** The stretch the scene is about, lit behind the line. */
  window: [number, number] | null;
  markers: { t: number; m: number; label: string; tone: "good" | "bad"; onZero?: boolean }[];
};

export type CompareBlock = {
  title: string;
  /** Percent values get a % sign. */
  unit?: "pct";
  rows: { label: string; value: number; highlight: boolean }[];
};

export type ReelScene =
  | { kind: "games"; id: string; banner: string; rows: GameRow[] }
  | { kind: "compare"; id: string; banner: string; blocks: CompareBlock[]; note?: string }
  | { kind: "mix"; id: string; banner: string; title: string; legend: [string, string]; rows: { label: string; a: number; b: number }[] }
  | { kind: "quarters"; id: string; banner: string; title: string; rows: { label: string; margin: number; won: number; played: number }[] }
  | { kind: "ranked"; id: string; banner: string; title: string; rows: { label: string; value: string; note: string }[] };

export type ReelDive = {
  topic: ReelTopic;
  team: { id: string; name: string };
  scenes: ReelScene[];
  facts: TalkingPoint[];
};

// ── reading a game ───────────────────────────────────────────────────────────

/** Counting stats for one side over a stretch of play. */
export type Line = {
  pts: number;
  fga: number;
  fg3a: number;
  fg3m: number;
  fg2a: number;
  fg2m: number;
  fta: number;
  ftm: number;
  oreb: number;
  tov: number;
  three: number;
  paint: number;
  midrange: number;
  fastbreak: number;
  secondChance: number;
  offTo: number;
};

const emptyLine = (): Line => ({
  pts: 0, fga: 0, fg3a: 0, fg3m: 0, fg2a: 0, fg2m: 0, fta: 0, ftm: 0, oreb: 0, tov: 0,
  three: 0, paint: 0, midrange: 0, fastbreak: 0, secondChance: 0, offTo: 0,
});

function addLine(into: Line, from: Line) {
  (Object.keys(into) as (keyof Line)[]).forEach((k) => (into[k] += from[k]));
}

/** Adds one event to a side's line; returns the points it scored. */
function countEvent(line: Line, e: ReelEvent): number {
  const type = e.action_type ?? "";
  const q = e.qualifiers ?? [];
  const made = e.success === true;
  if (type === "2pt" || type === "3pt") {
    line.fga += 1;
    if (type === "3pt") line.fg3a += 1;
    else line.fg2a += 1;
    if (!made) return 0;
    const pts = type === "3pt" ? 3 : 2;
    line.pts += pts;
    if (type === "3pt") {
      line.fg3m += 1;
      line.three += pts;
    } else {
      line.fg2m += 1;
      if (q.includes("pointsinthepaint")) line.paint += pts;
      else line.midrange += pts;
    }
    if (q.includes("fastbreak")) line.fastbreak += pts;
    if (q.includes("2ndchance")) line.secondChance += pts;
    if (q.includes("fromturnover")) line.offTo += pts;
    return pts;
  }
  if (type === "freethrow") {
    line.fta += 1;
    if (!made) return 0;
    line.ftm += 1;
    line.pts += 1;
    if (q.includes("fastbreak")) line.fastbreak += 1;
    if (q.includes("2ndchance")) line.secondChance += 1;
    if (q.includes("fromturnover")) line.offTo += 1;
    return 1;
  }
  if (type === "turnover") line.tov += 1;
  else if (type === "rebound" && e.sub_type === "offensive") line.oreb += 1;
  return 0;
}

const possessions = (l: Line) => l.fga + 0.44 * l.fta - l.oreb + l.tov;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** "06:15:00" (mm:ss:cc, counting down) → minutes left in the period. */
function minutesLeft(clock: string | null): number {
  const m = /^(\d+):(\d+)/.exec(String(clock ?? ""));
  return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
}

/** Game minutes from tip-off, counting regulation as 4×10 and each overtime as 5. */
function elapsedAt(period: number, clock: string | null): number {
  const before = period <= 4 ? (period - 1) * 10 : 40 + (period - 5) * 5;
  return before + Math.max(0, (period > 4 ? 5 : 10) - minutesLeft(clock));
}

/** The feed numbers overtimes from 1 again with type OVERTIME; count them on from the 4th quarter. */
function gamePeriod(period: number | null, type: string | null): number {
  const p = period ?? 1;
  return String(type ?? "").toUpperCase().startsWith("OVER") && p <= 4 ? 4 + p : p;
}

/** "Q3", or "OT" / "OT2" for overtimes. */
export function periodLabel(period: number): string {
  return period <= 4 ? `Q${period}` : period === 5 ? "OT" : `OT${period - 4}`;
}

function parseScore(score: string | null): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(String(score ?? "").trim());
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** "02:31:00" → "2:31". */
export function shortClock(clock: string): string {
  const m = /^(\d+):(\d+)/.exec(clock);
  return m ? `${Number(m[1])}:${m[2]}` : clock;
}

/** "Birmingham City University Senior Men" → "Birmingham City University" (as the cards print it). */
export function cleanName(name: string | null | undefined): string {
  return (name || "").replace(/\s+Senior\s+(Men|Women)\b/gi, "").replace(/\s+I\s*$/, "").replace(/\s+/g, " ").trim();
}

type Timed = { e: ReelEvent; t: number; margin: number; period: number };

/** One game from one team's side. */
export type TeamGame = {
  game_key: string;
  teamId: string;
  oppId: string;
  side: 1 | 2;
  date: string | null;
  final: [number, number];
  won: boolean;
  length: number;
  /** Every event in order, with its game minute and this team's margin after it. */
  timed: Timed[];
  flow: [number, number][];
  own: Line;
  opp: Line;
};

/** Reads every finished game into two TeamGames, one from each side. */
export function readGames(events: ReelEvent[], dates: Record<string, string | null>): TeamGame[] {
  const byGame = new Map<string, ReelEvent[]>();
  for (const e of events) byGame.set(e.game_key, [...(byGame.get(e.game_key) || []), e]);
  const out: TeamGame[] = [];
  for (const [key, list] of Array.from(byGame.entries())) {
    list.sort((a, b) => a.action_number - b.action_number);
    const ids: [string | null, string | null] = [null, null];
    for (const e of list) if ((e.team_no === 1 || e.team_no === 2) && e.team_id) ids[e.team_no - 1] = e.team_id;
    if (!ids[0] || !ids[1]) continue;
    let home = 0;
    let away = 0;
    let length = 0;
    const base: { e: ReelEvent; t: number; diff: number; period: number }[] = [];
    for (const e of list) {
      const period = gamePeriod(e.period, e.period_type);
      const t = elapsedAt(period, e.clock);
      length = Math.max(length, t);
      // Only made baskets and free throws move the score: other events sometimes carry a stale one.
      const scores = e.success === true && (e.action_type === "2pt" || e.action_type === "3pt" || e.action_type === "freethrow");
      const s = scores ? parseScore(e.score) : null;
      if (s) [home, away] = s;
      base.push({ e, t, diff: home - away, period });
    }
    if (home === away || base.length === 0) continue;
    for (const side of [1, 2] as const) {
      const sign = side === 1 ? 1 : -1;
      const timed = base.map((b) => ({ e: b.e, t: b.t, margin: sign * b.diff, period: b.period }));
      const own = emptyLine();
      const opp = emptyLine();
      for (const { e } of timed) {
        if (e.team_no === side) countEvent(own, e);
        else if (e.team_no === 1 || e.team_no === 2) countEvent(opp, e);
      }
      const flow: [number, number][] = [[0, 0]];
      for (const p of timed) if (p.margin !== flow[flow.length - 1][1]) flow.push([Math.round(p.t * 100) / 100, p.margin]);
      const final: [number, number] = side === 1 ? [home, away] : [away, home];
      flow.push([Math.round(length * 100) / 100, final[0] - final[1]]);
      out.push({
        game_key: key,
        teamId: ids[side - 1]!,
        oppId: ids[2 - side]!,
        side,
        date: dates[key] ?? null,
        final,
        won: final[0] > final[1],
        length: r1(length),
        timed,
        flow,
        own,
        opp,
      });
    }
  }
  return out;
}

/** Both sides' lines for the events after index `from` up to and including index `to`. */
function linesBetween(g: TeamGame, from: number, to: number): { own: Line; opp: Line; minutes: number } {
  const own = emptyLine();
  const opp = emptyLine();
  for (let n = from + 1; n <= to && n < g.timed.length; n += 1) {
    const e = g.timed[n].e;
    if (e.team_no === g.side) countEvent(own, e);
    else if (e.team_no === 1 || e.team_no === 2) countEvent(opp, e);
  }
  const minutes = Math.max(0, (g.timed[Math.min(to, g.timed.length - 1)]?.t ?? 0) - (g.timed[Math.max(0, from)]?.t ?? 0));
  return { own, opp, minutes };
}

/** Totals over many stretches, and the ratings that come from them. */
class Tally {
  own = emptyLine();
  opp = emptyLine();
  minutes = 0;
  add(own: Line, opp: Line, minutes: number) {
    addLine(this.own, own);
    addLine(this.opp, opp);
    this.minutes += minutes;
  }
  get poss() {
    return (possessions(this.own) + possessions(this.opp)) / 2;
  }
  ortg() {
    return this.poss > 0 ? r1((100 * this.own.pts) / this.poss) : null;
  }
  drtg() {
    return this.poss > 0 ? r1((100 * this.opp.pts) / this.poss) : null;
  }
  tovPer100() {
    const p = possessions(this.own);
    return p > 0 ? r1((100 * this.own.tov) / p) : null;
  }
  pace() {
    return this.minutes > 0 ? r1((40 * this.poss) / this.minutes) : null;
  }
  ftPct() {
    return this.own.fta >= 4 ? r1((100 * this.own.ftm) / this.own.fta) : null;
  }
  threePct() {
    return this.own.fg3a >= 6 ? r1((100 * this.own.fg3m) / this.own.fg3a) : null;
  }
  twoPct() {
    return this.own.fg2a >= 6 ? r1((100 * this.own.fg2m) / this.own.fg2a) : null;
  }
  /** Share of a side's points from each source, 0–100. */
  mix(side: "own" | "opp" = "own") {
    const l = this[side];
    const share = (v: number) => (l.pts > 0 ? r1((100 * v) / l.pts) : null);
    return {
      three: share(l.three),
      paint: share(l.paint),
      midrange: share(l.midrange),
      ft: share(l.ftm),
      fastbreak: share(l.fastbreak),
      secondChance: share(l.secondChance),
      offTo: share(l.offTo),
    };
  }
}

type MixKey = keyof ReturnType<Tally["mix"]>;
const MIX_LABELS: Record<MixKey, { label: string; words: string }> = {
  three: { label: "THREE-POINTERS", words: "threes" },
  paint: { label: "IN THE PAINT", words: "paint points" },
  midrange: { label: "OTHER TWOS", words: "two-pointers outside the paint" },
  ft: { label: "FREE THROWS", words: "free throws" },
  fastbreak: { label: "FAST BREAK", words: "fast-break points" },
  secondChance: { label: "SECOND CHANCE", words: "second-chance points" },
  offTo: { label: "OFF TURNOVERS", words: "points off turnovers" },
};

function mixRows(a: ReturnType<Tally["mix"]>, b: ReturnType<Tally["mix"]>, keys: MixKey[]) {
  return keys.filter((k) => a[k] != null && b[k] != null).map((k) => ({ label: MIX_LABELS[k].label, a: a[k]!, b: b[k]! }));
}

/** The biggest moves between two mixes, as talking points. */
function mixFacts(a: ReturnType<Tally["mix"]>, b: ReturnType<Tally["mix"]>, whose: string, during: string, normally: string, idPrefix: string): TalkingPoint[] {
  return (Object.keys(MIX_LABELS) as MixKey[])
    .filter((k) => a[k] != null && b[k] != null)
    .map((k) => ({ k, a: a[k]!, b: b[k]!, d: a[k]! - b[k]! }))
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))
    .filter((m) => Math.abs(m.d) >= 3)
    .slice(0, 3)
    .map((m) => ({ id: `${idPrefix}-${m.k}`, text: `${cap(MIX_LABELS[m.k].words)} were ${Math.round(m.a)}% of ${whose} points${during ? ` ${during}` : ""}, against ${Math.round(m.b)}% ${normally}.` }));
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** "Essex Rebels" → "Essex Rebels'", "Reading" → "Reading's". */
const owner = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
const mins = (m: number) => (m < 10 ? m.toFixed(1) : String(Math.round(m)));
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
const games = (n: number) => `${n} game${n === 1 ? "" : "s"}`;
const listNames = (names: string[]) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** "4 OF 5" style odds for the league line. */
export function oddsLabel(rate: number): string {
  if (!(rate > 0)) return "";
  if (rate >= 0.5) return `${Math.round(rate * 100)}%`;
  return `1 in ${Math.round(1 / rate)}`;
}

function byTeam(all: TeamGame[]): Map<string, TeamGame[]> {
  const m = new Map<string, TeamGame[]>();
  for (const g of all) m.set(g.teamId, [...(m.get(g.teamId) || []), g]);
  return m;
}

function gameResult(g: TeamGame) {
  return `${g.won ? "W" : "L"} ${g.final[0]}–${g.final[1]}`;
}

// ── the windows each topic looks at ──────────────────────────────────────────

/** Comeback: from the last time at the deepest deficit to the first lead after it. */
function comebackWindow(g: TeamGame, deficit: number): { from: number; to: number; low: number; lead: number | null } | null {
  const low = Math.min(0, ...g.timed.map((p) => p.margin));
  if (-low < deficit || !g.won) return null;
  let from = 0;
  g.timed.forEach((p, n) => p.margin === low && (from = n));
  const lead = g.timed.findIndex((p, n) => n > from && p.margin > 0);
  return { from, to: lead >= 0 ? lead : g.timed.length - 1, low, lead: lead >= 0 ? lead : null };
}

/** Blown lead: from the last time at the biggest lead to the first time it was gone. */
function blownWindow(g: TeamGame, deficit: number): { from: number; to: number; high: number; gone: number | null } | null {
  const high = Math.max(0, ...g.timed.map((p) => p.margin));
  if (high < deficit || g.won) return null;
  let from = 0;
  g.timed.forEach((p, n) => p.margin === high && (from = n));
  const gone = g.timed.findIndex((p, n) => n > from && p.margin <= 0);
  return { from, to: gone >= 0 ? gone : g.timed.length - 1, high, gone: gone >= 0 ? gone : null };
}

/** Close: within 5 at some point in the last 5 minutes of regulation, or went to overtime. */
function closeWindow(g: TeamGame): { from: number; to: number } | null {
  const late = g.timed.findIndex((p) => p.t >= 35);
  if (late < 0) return null;
  const close = g.length > 40.5 || g.timed.slice(late).some((p) => Math.abs(p.margin) <= 5);
  return close ? { from: Math.max(0, late - 1), to: g.timed.length - 1 } : null;
}

// ── league charts ────────────────────────────────────────────────────────────

export function leagueReel(topic: ReelTopic, all: TeamGame[], meta: ReelMeta, deficit: number): Omit<ReelLeague, "latestGameAt"> {
  const teams = byTeam(all);
  const name = (id: string) => cleanName(meta.names[id] ?? "Unknown team");
  const base = (id: string, list: TeamGame[]) => ({ id, name: meta.names[id] ?? "Unknown team", league_id: meta.leagues[id] ?? "", games: list.length });
  const gamesCounted = all.length / 2;
  const facts: TalkingPoint[] = [];

  if (topic === "comebacks" || topic === "blown") {
    const comeback = topic === "comebacks";
    let tried = 0;
    let hit = 0;
    const rows: ReelTeam[] = [];
    for (const [id, list] of Array.from(teams.entries())) {
      const inPlay = list.filter((g) => (comeback ? -Math.min(0, ...g.timed.map((p) => p.margin)) : Math.max(0, ...g.timed.map((p) => p.margin))) >= deficit);
      const n = inPlay.filter((g) => (comeback ? g.won : !g.won)).length;
      tried += inPlay.length;
      hit += n;
      rows.push({ ...base(id, list), x: inPlay.length, y: n, pill: `${n} OF ${inPlay.length}`, interest: n * 10 - inPlay.length * (comeback ? 1 : 0.5) });
    }
    const rate = tried > 0 ? hit / tried : 0;
    const top = Math.max(0, ...rows.map((r) => r.y));
    const leaders = rows.filter((r) => r.y === top && top > 0);
    if (comeback) {
      if (leaders.length) facts.push({ id: "most", text: leaders.length === 1 ? `${name(leaders[0].id)} have the most comebacks: ${top} wins from ${games(leaders[0].x)} down ${deficit}+.` : `${listNames(leaders.map((l) => name(l.id)))} share the most comebacks, ${top} each.`, teamId: leaders.length === 1 ? leaders[0].id : undefined });
      if (tried) facts.push({ id: "rate", text: `Across the league, teams down ${deficit}+ won ${hit} of ${tried} games (${oddsLabel(rate)}).` });
      const never = rows.filter((r) => r.x === 0 && r.games >= 3);
      if (never.length) facts.push({ id: "never", text: `${listNames(never.map((r) => name(r.id)))} haven't been down ${deficit} all season.`, teamId: never.length === 1 ? never[0].id : undefined });
      const always = rows.filter((r) => r.games >= 4 && r.x === r.games);
      if (always.length) facts.push({ id: "always", text: `${listNames(always.map((r) => name(r.id)))} have been down ${deficit}+ in every game.`, teamId: always.length === 1 ? always[0].id : undefined });
    } else {
      if (leaders.length) facts.push({ id: "most", text: leaders.length === 1 ? `${name(leaders[0].id)} have blown the most leads: ${top} losses from ${games(leaders[0].x)} up ${deficit}+.` : `${listNames(leaders.map((l) => name(l.id)))} have each blown ${top} leads of ${deficit}+.`, teamId: leaders.length === 1 ? leaders[0].id : undefined });
      if (tried) facts.push({ id: "rate", text: `Across the league, teams up ${deficit}+ lost ${hit} of ${tried} games (${oddsLabel(rate)}).` });
      const safe = rows.filter((r) => r.y === 0 && r.x >= 4).sort((a, b) => b.x - a.x)[0];
      if (safe) facts.push({ id: "safe", text: `${name(safe.id)} have been up ${deficit}+ in ${safe.x} games and won every one.`, teamId: safe.id });
    }
    return {
      topic,
      deficit,
      gamesCounted,
      teams: rows,
      facts,
      chart: {
        title: comeback ? "Comeback wins" : "Blown leads",
        xLabel: comeback ? `GAMES DOWN ${deficit} OR MORE` : `GAMES UP ${deficit} OR MORE`,
        yLabel: comeback ? "CAME BACK AND WON" : "LOST ANYWAY",
        counts: true,
        ref: { kind: "rate", rate, label: oddsLabel(rate).toUpperCase() },
        band: true,
        footnote: comeback ? `Comeback = won after trailing by ${deficit} or more` : `Blown lead = lost after leading by ${deficit} or more`,
        xFormat: "count",
        yFormat: "count",
      },
    };
  }

  if (topic === "closing") {
    let close = 0;
    const rows: ReelTeam[] = [];
    for (const [id, list] of Array.from(teams.entries())) {
      const c = list.filter((g) => closeWindow(g));
      const w = c.filter((g) => g.won).length;
      close += c.length;
      rows.push({ ...base(id, list), x: c.length, y: w, pill: `${w}–${c.length - w} IN CLOSE GAMES`, interest: w * 3 - (c.length - w) * 2 + c.length * 0.1 });
    }
    const best = [...rows].filter((r) => r.x >= 2).sort((a, b) => b.y / b.x - a.y / a.x || b.x - a.x)[0];
    const worst = [...rows].filter((r) => r.x >= 2).sort((a, b) => a.y / a.x - b.y / b.x || b.x - a.x)[0];
    if (best) facts.push({ id: "best", text: `${name(best.id)} are ${best.y}–${best.x - best.y} in close games.`, teamId: best.id });
    if (worst && worst.id !== best?.id) facts.push({ id: "worst", text: `${name(worst.id)} are ${worst.y}–${worst.x - worst.y} in close games.`, teamId: worst.id });
    const most = [...rows].sort((a, b) => b.x - a.x)[0];
    if (most) facts.push({ id: "most", text: `${name(most.id)} have played the most close games: ${most.x}.`, teamId: most.id });
    facts.push({ id: "share", text: `${close / 2} of ${gamesCounted} games were within 5 in the last 5 minutes or went to overtime.` });
    return {
      topic,
      deficit,
      gamesCounted,
      teams: rows,
      facts,
      chart: {
        title: "Closing time",
        xLabel: "CLOSE GAMES PLAYED",
        yLabel: "CLOSE GAMES WON",
        counts: true,
        ref: { kind: "rate", rate: 0.5, label: "HALF WON" },
        band: true,
        footnote: "Close = within 5 in the last 5 minutes, or overtime",
        xFormat: "count",
        yFormat: "count",
      },
    };
  }

  if (topic === "quarters") {
    const rows: ReelTeam[] = [];
    for (const [id, list] of Array.from(teams.entries())) {
      const q = quarterMargins(list);
      const first = r1((q[0].margin + q[1].margin) / Math.max(1, list.length));
      const second = r1((q[2].margin + q[3].margin) / Math.max(1, list.length));
      rows.push({ ...base(id, list), x: first, y: second, pill: `1ST HALF ${signed(first)}  ·  2ND HALF ${signed(second)}`, interest: second - first });
    }
    const finisher = [...rows].sort((a, b) => b.y - b.x - (a.y - a.x))[0];
    const starter = [...rows].sort((a, b) => b.x - b.y - (a.x - a.y))[0];
    if (finisher) facts.push({ id: "finisher", text: `${name(finisher.id)} are ${signed(finisher.x)} a game in first halves and ${signed(finisher.y)} in second halves.`, teamId: finisher.id });
    if (starter && starter.id !== finisher?.id) facts.push({ id: "starter", text: `${name(starter.id)} are ${signed(starter.x)} a game in first halves but ${signed(starter.y)} after the break.`, teamId: starter.id });
    const best2 = [...rows].sort((a, b) => b.y - a.y)[0];
    if (best2) facts.push({ id: "best2", text: `Best second-half team: ${name(best2.id)}, ${signed(best2.y)} a game.`, teamId: best2.id });
    return {
      topic,
      deficit,
      gamesCounted,
      teams: rows,
      facts,
      chart: {
        title: "First half, second half",
        xLabel: "FIRST-HALF MARGIN PER GAME",
        yLabel: "SECOND-HALF MARGIN PER GAME",
        counts: false,
        ref: { kind: "cross", x: 0, y: 0, xLabel: "EVEN", yLabel: "EVEN" },
        band: false,
        corners: ["STRONG FINISH", "BOTH HALVES", "NEITHER HALF", "FAST START"],
        footnote: "Average points won or lost by in each half",
        xFormat: "signed",
        yFormat: "signed",
      },
    };
  }

  // style: how a team scores, and whether it works
  const league = new Tally();
  const rows: ReelTeam[] = [];
  for (const [id, list] of Array.from(teams.entries())) {
    const t = new Tally();
    list.forEach((g) => t.add(g.own, g.opp, g.length));
    league.add(t.own, t.opp, t.minutes);
    const three = t.mix().three ?? 0;
    const ortg = t.ortg() ?? 0;
    rows.push({ ...base(id, list), x: three, y: ortg, pill: `${Math.round(three)}% FROM 3  ·  ${ortg.toFixed(1)} PER 100`, interest: ortg });
  }
  const avgThree = league.mix().three ?? 0;
  const avgOrtg = league.ortg() ?? 0;
  const top = [...rows].sort((a, b) => b.y - a.y)[0];
  if (top) facts.push({ id: "best", text: `${name(top.id)} score the most per 100 possessions: ${top.y.toFixed(1)} (league ${avgOrtg.toFixed(1)}).`, teamId: top.id });
  const bomb = [...rows].sort((a, b) => b.x - a.x)[0];
  if (bomb) facts.push({ id: "threes", text: `${name(bomb.id)} get ${Math.round(bomb.x)}% of their points from three; the league, ${Math.round(avgThree)}%.`, teamId: bomb.id });
  const inside = [...rows].sort((a, b) => a.x - b.x)[0];
  if (inside) facts.push({ id: "inside", text: `${name(inside.id)} lean on threes least: ${Math.round(inside.x)}% of their points.`, teamId: inside.id });
  return {
    topic,
    deficit,
    gamesCounted,
    teams: rows,
    facts,
    chart: {
      title: "How teams score",
      xLabel: "SHARE OF POINTS FROM THREE",
      yLabel: "POINTS PER 100 POSSESSIONS",
      counts: false,
      ref: { kind: "cross", x: avgThree, y: avgOrtg, xLabel: `LEAGUE ${Math.round(avgThree)}%`, yLabel: `LEAGUE ${avgOrtg.toFixed(1)}` },
      band: false,
      corners: ["INSIDE, AND IT WORKS", "THREES, AND IT WORKS", "INSIDE, NOT WORKING", "THREES, NOT WORKING"],
      footnote: "Possessions estimated from the play-by-play",
      xFormat: "pct",
      yFormat: "num",
    },
  };
}

/** Each regulation quarter's total margin, points and quarters won, over a team's games. */
function quarterMargins(list: TeamGame[]) {
  const q = [0, 1, 2, 3].map(() => ({ margin: 0, won: 0, played: 0, own: emptyLine(), opp: emptyLine() }));
  for (const g of list) {
    // The margin at the end of each quarter; a quarter with no events keeps the one before.
    const end: (number | null)[] = [null, null, null, null];
    for (const p of g.timed) {
      if (p.period < 1 || p.period > 4) continue;
      end[p.period - 1] = p.margin;
      if (p.e.team_no === g.side) countEvent(q[p.period - 1].own, p.e);
      else if (p.e.team_no === 1 || p.e.team_no === 2) countEvent(q[p.period - 1].opp, p.e);
    }
    for (let i = 0; i < 4; i += 1) {
      const before = i === 0 ? 0 : (end[i - 1] ?? 0);
      if (end[i] == null) end[i] = before;
      const m = (end[i] as number) - before;
      q[i].margin += m;
      q[i].played += 1;
      if (m > 0) q[i].won += 1;
    }
  }
  return q;
}

// ── a team up close ──────────────────────────────────────────────────────────

export function teamDive(topic: ReelTopic, all: TeamGame[], meta: ReelMeta, teamId: string, deficit: number): ReelDive | null {
  const list = all.filter((g) => g.teamId === teamId);
  if (list.length === 0) return null;
  const team = { id: teamId, name: meta.names[teamId] ?? "Team" };
  const n = cleanName(team.name);
  const opp = (g: TeamGame) => meta.names[g.oppId] ?? "Opponent";
  const season = new Tally();
  list.forEach((g) => season.add(g.own, g.opp, g.length));
  const scenes: ReelScene[] = [];
  const facts: TalkingPoint[] = [];
  const sorted = [...list].sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const mark = (g: TeamGame, i: number) => ({ t: g.timed[i].t, period: g.timed[i].period, clock: shortClock(g.timed[i].e.clock ?? "") });

  if (topic === "comebacks" || topic === "blown") {
    const comeback = topic === "comebacks";
    const window = new Tally();
    const rows: GameRow[] = [];
    const speeds: { g: TeamGame; m: number }[] = [];
    let bestRun: { pts: number; g: TeamGame; period: number } | null = null;
    let lostOther = 0;
    for (const g of sorted) {
      const w = comeback ? comebackWindow(g, deficit) : blownWindow(g, deficit);
      if (!w) {
        const swing = comeback ? -Math.min(0, ...g.timed.map((p) => p.margin)) : Math.max(0, ...g.timed.map((p) => p.margin));
        if (swing >= deficit) lostOther += 1;
        continue;
      }
      const { own, opp: o, minutes } = linesBetween(g, w.from, w.to);
      window.add(own, o, minutes);
      const a = mark(g, w.from);
      const endIdx = comeback ? (w as { lead: number | null }).lead : (w as { gone: number | null }).gone;
      const depth = comeback ? -(w as { low: number }).low : (w as { high: number }).high;
      const markers: GameRow["markers"] = [
        { t: a.t, m: comeback ? -depth : depth, label: `${comeback ? "−" : "+"}${depth}  ${periodLabel(a.period)} ${a.clock}`, tone: comeback ? "bad" : "good" },
      ];
      if (endIdx != null && g.timed[endIdx].t >= a.t) {
        const took = g.timed[endIdx].t - a.t;
        speeds.push({ g, m: took });
        markers.push({ t: g.timed[endIdx].t, m: 0, label: comeback ? `IN FRONT ${mins(took)} MIN LATER` : `LEAD GONE ${mins(took)} MIN LATER`, tone: comeback ? "good" : "bad", onZero: true });
      }
      // The best unanswered run inside the window (by this team for a comeback, against it for a blown lead).
      let run = 0;
      let runPeriod = 0;
      for (let i = w.from + 1; i <= w.to; i += 1) {
        const e = g.timed[i].e;
        const pts = countEvent(emptyLine(), e);
        if (!pts) continue;
        const ours = e.team_no === g.side;
        if (ours === comeback) {
          if (run === 0) runPeriod = g.timed[i].period;
          run += pts;
          if (!bestRun || run > bestRun.pts) bestRun = { pts: run, g, period: runPeriod };
        } else run = 0;
      }
      rows.push({ opponent: opp(g), date: g.date, result: gameResult(g), won: g.won, flow: g.flow, length: g.length, window: [a.t, endIdx != null ? Math.max(a.t, g.timed[endIdx].t) : g.length], markers });
    }
    if (rows.length === 0) return { topic, team, scenes, facts: [{ id: "none", text: comeback ? `${n} have no comebacks from ${deficit}+ down yet.` : `${n} haven't blown a ${deficit}+ lead.` }] };
    const shown = rows.length <= 5 ? rows : [...rows].sort((a, b) => Math.abs(b.markers[0].m) - Math.abs(a.markers[0].m)).slice(0, 5).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    scenes.push({ kind: "games", id: "games", banner: comeback ? "The comebacks" : "The collapses", rows: shown });
    const during = comeback ? "during the comebacks" : "while the lead went";
    scenes.push({
      kind: "compare",
      id: "rates",
      banner: comeback ? "The defence" : "What changed",
      blocks: [
        { title: "POINTS ALLOWED PER 100 POSSESSIONS", rows: [{ label: comeback ? "DURING COMEBACKS" : "WHILE IT SLIPPED", value: window.drtg() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.drtg() ?? 0, highlight: false }] },
        { title: "POINTS SCORED PER 100 POSSESSIONS", rows: [{ label: comeback ? "DURING COMEBACKS" : "WHILE IT SLIPPED", value: window.ortg() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.ortg() ?? 0, highlight: false }] },
        ...(comeback ? [] : [{ title: "TURNOVERS PER 100 POSSESSIONS", rows: [{ label: "WHILE IT SLIPPED", value: window.tovPer100() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.tovPer100() ?? 0, highlight: false }] }]),
      ],
      note: `${mins(window.minutes)} minutes ${during}  ·  ${mins(season.minutes)} minutes in all`,
    });
    const whose = comeback ? "own" : "opp";
    scenes.push({
      kind: "mix",
      id: "mix",
      banner: comeback ? "The scoring" : "How opponents scored",
      title: comeback ? "SHARE OF POINTS" : "SHARE OF OPPONENTS' POINTS",
      legend: [comeback ? "DURING COMEBACKS" : "WHILE IT SLIPPED", "ALL GAMES"],
      rows: mixRows(window.mix(whose), season.mix(whose), ["three", "paint", "ft", "fastbreak", "secondChance", "offTo"]),
    });

    facts.push({ id: "allowed", text: `${cap(during)}, ${n} allowed ${window.drtg()} points per 100 possessions; across all their games, ${season.drtg()}.` });
    facts.push({ id: "scored", text: `They scored ${window.ortg()} per 100 ${during}; ${season.ortg()} across all games.` });
    if (!comeback) facts.push({ id: "tov", text: `Turnovers: ${window.tovPer100()} per 100 possessions while the lead went, against ${season.tovPer100()} normally.` });
    facts.push(...mixFacts(window.mix(whose), season.mix(whose), comeback ? "their" : "opponents'", during, "across all games", "mix"));
    if (speeds.length) {
      const s = [...speeds].sort((a, b) => a.m - b.m);
      facts.push({ id: "speed", text: s.length === 1 ? `It took ${mins(s[0].m)} minutes.` : `Quickest: ${mins(s[0].m)} minutes against ${cleanName(opp(s[0].g))}. Slowest: ${mins(s[s.length - 1].m)} minutes against ${cleanName(opp(s[s.length - 1].g))}.` });
    }
    if (bestRun) facts.push({ id: "run", text: `Biggest run ${comeback ? "in a comeback" : "against them while it slipped"}: ${bestRun.pts}–0 against ${cleanName(opp(bestRun.g))}, starting in ${periodLabel(bestRun.period)}.` });
    facts.push({ id: "record", text: comeback ? `Down ${deficit}+ in ${rows.length + lostOther} of ${list.length} games: won ${rows.length}, lost ${lostOther}.` : `Up ${deficit}+ in ${rows.length + lostOther} of ${list.length} games: won ${lostOther}, lost ${rows.length}.` });
    return { topic, team, scenes, facts };
  }

  if (topic === "closing") {
    const window = new Tally();
    const rows: GameRow[] = [];
    const scorers = new Map<string, { pts: number; fgm: number; fga: number; ftm: number; fta: number }>();
    let w = 0;
    for (const g of sorted) {
      const c = closeWindow(g);
      if (!c) continue;
      if (g.won) w += 1;
      const { own, opp: o, minutes } = linesBetween(g, c.from, c.to);
      window.add(own, o, minutes);
      for (let i = c.from + 1; i <= c.to; i += 1) {
        const e = g.timed[i].e;
        if (e.team_no !== g.side || !e.player_name) continue;
        const line = emptyLine();
        countEvent(line, e);
        if (line.fga === 0 && line.fta === 0) continue;
        const s = scorers.get(e.player_name) ?? { pts: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
        s.pts += line.pts;
        s.fga += line.fga;
        s.fgm += line.fg2m + line.fg3m;
        s.fta += line.fta;
        s.ftm += line.ftm;
        scorers.set(e.player_name, s);
      }
      rows.push({ opponent: opp(g), date: g.date, result: gameResult(g), won: g.won, flow: g.flow, length: g.length, window: [35, g.length], markers: [] });
    }
    if (rows.length === 0) return { topic, team, scenes, facts: [{ id: "none", text: `${n} haven't played a close game yet.` }] };
    const shown = rows.length <= 5 ? rows : rows.slice(-5);
    scenes.push({ kind: "games", id: "games", banner: "The close games", rows: shown });
    scenes.push({
      kind: "compare",
      id: "rates",
      banner: "The last five minutes",
      blocks: [
        { title: "POINTS SCORED PER 100 POSSESSIONS", rows: [{ label: "CLOSE-GAME FINISHES", value: window.ortg() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.ortg() ?? 0, highlight: false }] },
        { title: "POINTS ALLOWED PER 100 POSSESSIONS", rows: [{ label: "CLOSE-GAME FINISHES", value: window.drtg() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.drtg() ?? 0, highlight: false }] },
        ...(window.ftPct() != null && season.ftPct() != null ? [{ title: "FREE THROWS MADE", unit: "pct" as const, rows: [{ label: "CLOSE-GAME FINISHES", value: window.ftPct()!, highlight: true }, { label: "ALL GAMES", value: season.ftPct()!, highlight: false }] }] : []),
        { title: "TURNOVERS PER 100 POSSESSIONS", rows: [{ label: "CLOSE-GAME FINISHES", value: window.tovPer100() ?? 0, highlight: true }, { label: "ALL GAMES", value: season.tovPer100() ?? 0, highlight: false }] },
      ],
      note: `${mins(window.minutes)} minutes of close finishes`,
    });
    // Ties go to the more efficient scorer (fewer shots for the same points).
    const top = Array.from(scorers.entries())
      .sort((a, b) => b[1].pts - a[1].pts || a[1].fga + 0.44 * a[1].fta - (b[1].fga + 0.44 * b[1].fta))
      .slice(0, 5);
    if (top.length) {
      scenes.push({
        kind: "ranked",
        id: "players",
        banner: "Who takes the shots",
        title: "POINTS IN CLOSE-GAME FINISHES",
        rows: top.map(([p, s]) => ({ label: p.toUpperCase(), value: String(s.pts), note: `${s.fgm}/${s.fga} FG${s.fta ? `  ·  ${s.ftm}/${s.fta} FT` : ""}` })),
      });
      const tied = top.filter(([, x]) => x.pts === top[0][1].pts);
      if (tied.length === 1) {
        const [p, s] = top[0];
        const share = window.own.pts > 0 ? Math.round((100 * s.pts) / window.own.pts) : 0;
        facts.push({ id: "closer", text: `${p} has ${s.pts} of ${owner(n)} ${window.own.pts} points in close-game finishes (${share}%), ${s.fgm} of ${s.fga} from the field.` });
      } else {
        const names = tied.map(([p, x]) => `${p} (${x.fgm} of ${x.fga} from the field)`);
        const list = names.length === 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
        facts.push({ id: "closer", text: `${list} share the lead with ${top[0][1].pts} each of ${owner(n)} ${window.own.pts} points in close-game finishes.` });
      }
    }
    facts.unshift({ id: "record", text: `${n} are ${w}–${rows.length - w} in close games.` });
    facts.push({ id: "ortg", text: `In close-game finishes they score ${window.ortg()} per 100 possessions and allow ${window.drtg()}; across all games, ${season.ortg()} and ${season.drtg()}.` });
    if (window.ftPct() != null && season.ftPct() != null) facts.push({ id: "ft", text: `Free throws late in close games: ${window.own.ftm} of ${window.own.fta} (${Math.round(window.ftPct()!)}%), against ${Math.round(season.ftPct()!)}% overall.` });
    facts.push({ id: "tov", text: `Turnovers: ${window.tovPer100()} per 100 possessions late in close games, ${season.tovPer100()} overall.` });
    return { topic, team, scenes, facts };
  }

  if (topic === "quarters") {
    const q = quarterMargins(list);
    const rows = q.map((x, i) => ({ label: `Q${i + 1}`, margin: r1(x.margin / Math.max(1, x.played)), won: x.won, played: x.played }));
    scenes.push({ kind: "quarters", id: "quarters", banner: "Quarter by quarter", title: "AVERAGE MARGIN PER QUARTER", rows });
    const ranked = rows.map((r, i) => ({ ...r, i })).sort((a, b) => b.margin - a.margin);
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    const tally = (i: number) => {
      const t = new Tally();
      t.add(q[i].own, q[i].opp, 10 * q[i].played);
      return t;
    };
    const tb = tally(best.i);
    const tw = tally(worst.i);
    scenes.push({
      kind: "compare",
      id: "best-worst",
      banner: `${best.label} against ${worst.label}`,
      blocks: [
        { title: "POINTS SCORED PER 100 POSSESSIONS", rows: [{ label: `IN ${best.label}`, value: tb.ortg() ?? 0, highlight: true }, { label: `IN ${worst.label}`, value: tw.ortg() ?? 0, highlight: false }] },
        { title: "POINTS ALLOWED PER 100 POSSESSIONS", rows: [{ label: `IN ${best.label}`, value: tb.drtg() ?? 0, highlight: true }, { label: `IN ${worst.label}`, value: tw.drtg() ?? 0, highlight: false }] },
      ],
      note: `Over ${games(list.length)}`,
    });
    scenes.push({
      kind: "mix",
      id: "mix",
      banner: `How ${best.label} looks`,
      title: "SHARE OF POINTS",
      legend: [`IN ${best.label}`, `IN ${worst.label}`],
      rows: mixRows(tb.mix(), tw.mix(), ["three", "paint", "ft", "fastbreak", "offTo"]),
    });
    facts.push({ id: "best", text: `${owner(n)} best quarter is ${best.label}: ${signed(best.margin)} a game, won ${best.won} of ${best.played}.` });
    facts.push({ id: "worst", text: `Their worst is ${worst.label}: ${signed(worst.margin)} a game, won ${worst.won} of ${worst.played}.` });
    facts.push({ id: "bw-def", text: `They allow ${tb.drtg()} per 100 in ${best.label} and ${tw.drtg()} in ${worst.label}.` });
    facts.push({ id: "bw-off", text: `They score ${tb.ortg()} per 100 in ${best.label} and ${tw.ortg()} in ${worst.label}.` });
    facts.push(...mixFacts(tb.mix(), tw.mix(), "their", `in ${best.label}`, `in ${worst.label}`, "mix"));
    return { topic, team, scenes, facts };
  }

  // style: this team against the league
  const league = new Tally();
  all.forEach((g) => league.add(g.own, g.opp, g.length));
  scenes.push({
    kind: "mix",
    id: "mix",
    banner: "Where the points come from",
    title: "SHARE OF POINTS",
    legend: [cleanName(team.name).toUpperCase(), "LEAGUE"],
    rows: mixRows(season.mix(), league.mix(), ["three", "paint", "midrange", "ft", "fastbreak", "secondChance", "offTo"]),
  });
  const blocks: CompareBlock[] = [
    { title: "POINTS PER 100 POSSESSIONS", rows: [{ label: cleanName(team.name).toUpperCase(), value: season.ortg() ?? 0, highlight: true }, { label: "LEAGUE", value: league.ortg() ?? 0, highlight: false }] },
    { title: "POSSESSIONS PER 40 MINUTES", rows: [{ label: cleanName(team.name).toUpperCase(), value: season.pace() ?? 0, highlight: true }, { label: "LEAGUE", value: league.pace() ?? 0, highlight: false }] },
  ];
  if (season.threePct() != null && league.threePct() != null) blocks.push({ title: "THREE-POINT %", unit: "pct", rows: [{ label: cleanName(team.name).toUpperCase(), value: season.threePct()!, highlight: true }, { label: "LEAGUE", value: league.threePct()!, highlight: false }] });
  scenes.push({ kind: "compare", id: "rates", banner: "Pace and finishing", blocks, note: `Over ${games(list.length)}` });
  facts.push(...mixFacts(season.mix(), league.mix(), "their", "", "for the league", "mix"));
  facts.push({ id: "ortg", text: `${n} score ${season.ortg()} per 100 possessions; the league, ${league.ortg()}.` });
  facts.push({ id: "pace", text: `They play at ${season.pace()} possessions per 40 minutes; the league, ${league.pace()}.` });
  if (season.threePct() != null && league.threePct() != null) facts.push({ id: "3p", text: `They shoot ${season.threePct()!.toFixed(1)}% from three (${season.own.fg3m} of ${season.own.fg3a}); the league, ${league.threePct()!.toFixed(1)}%.` });
  if (season.twoPct() != null && league.twoPct() != null) facts.push({ id: "2p", text: `Inside the arc: ${season.twoPct()!.toFixed(1)}%, against ${league.twoPct()!.toFixed(1)}% for the league.` });
  return { topic, team, scenes, facts };
}
