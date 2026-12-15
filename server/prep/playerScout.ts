/**
 * Swish+ Pro for players: what each of the opponent's top five does well and
 * where they don't, every point a number measured against the league.
 *
 * Pure, so it can be tested on its own:
 *   - leagueBaseline: the competition's regulars (2+ games, 10+ minutes a game)
 *     and their numbers, from player_stats box-score lines
 *   - scoutPlayer:    up to three strengths and three weaknesses for one player
 *     card from the scouting fact pack
 *
 * Nothing here is written by a model. Each note is a fixed rule with the
 * player's number and, where the league has enough regulars, how that number
 * compares ("more than 90% of league regulars", plus the league average).
 */

/** One player_stats row (a player's box score line in one game). */
export interface BoxLine {
  player_id: string | null;
  game_key: string | null;
  sminutes: string | null;
  spoints: number | null;
  sfieldgoalsmade: number | null;
  sfieldgoalsattempted: number | null;
  stwopointersmade: number | null;
  stwopointersattempted: number | null;
  sthreepointersmade: number | null;
  sthreepointersattempted: number | null;
  sfreethrowsmade: number | null;
  sfreethrowsattempted: number | null;
  sreboundstotal: number | null;
  sreboundsoffensive: number | null;
  sassists: number | null;
  sturnovers: number | null;
  ssteals: number | null;
  sblocks: number | null;
  sfoulspersonal: number | null;
  /** The side the line was for, as the box score spells it (only some loaders ask for it). */
  team_name?: string | null;
}

export const BOX_COLUMNS = [
  "player_id", "game_key", "sminutes", "spoints", "sfieldgoalsmade", "sfieldgoalsattempted",
  "stwopointersmade", "stwopointersattempted", "sthreepointersmade", "sthreepointersattempted",
  "sfreethrowsmade", "sfreethrowsattempted", "sreboundstotal", "sreboundsoffensive", "sassists",
  "sturnovers", "ssteals", "sblocks", "sfoulspersonal",
].join(", ");

export type ScoutMetric =
  | "ppg" | "fgPct" | "twoPct" | "threePct" | "threePaPg" | "ftPct" | "ftaPg"
  | "rebPg" | "orebPg" | "astPg" | "tovPg" | "stlPg" | "blkPg" | "foulsPg";

export interface PlayerBaseline {
  /** Players with 2+ games and 10+ minutes a game (2+ games where the box scores carry no minutes). */
  regulars: number;
  /** Whether the box scores carried minutes, so the 10-minute bar applied. */
  withMinutes: boolean;
  /** Per metric: the qualifying regulars' values, sorted, and the league figure to quote. */
  metrics: Partial<Record<ScoutMetric, { values: number[]; avg: number }>>;
}

/** A metric only counts with at least this many players to compare against. */
export const MIN_COMPARED = 12;

/** "23:41" → 23.68. Anything else that parses as a number is taken as minutes. */
export function minutesOf(raw: string | null | undefined): number {
  if (!raw) return 0;
  const m = /^(\d+):(\d{1,2})/.exec(raw.trim());
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

const n0 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * The league's regulars and their numbers. A line counts as a game played when
 * it has minutes, or any stat in a competition whose box scores carry no minutes.
 */
export function leagueBaseline(lines: BoxLine[]): PlayerBaseline {
  type Agg = { games: Set<string>; min: number; pts: number; fgm: number; fga: number; m2: number; a2: number; m3: number; a3: number; ftm: number; fta: number; reb: number; oreb: number; ast: number; tov: number; stl: number; blk: number; pf: number };
  const byPlayer = new Map<string, Agg>();
  const anyMinutes = lines.some((l) => minutesOf(l.sminutes) > 0);
  for (const l of lines) {
    if (!l.player_id || !l.game_key) continue;
    const min = minutesOf(l.sminutes);
    const touched = n0(l.spoints) + n0(l.sfieldgoalsattempted) + n0(l.sfreethrowsattempted) + n0(l.sreboundstotal) + n0(l.sassists) + n0(l.sturnovers) + n0(l.sfoulspersonal) > 0;
    if (anyMinutes ? min <= 0 : !touched) continue;
    let a = byPlayer.get(l.player_id);
    if (!a) byPlayer.set(l.player_id, (a = { games: new Set(), min: 0, pts: 0, fgm: 0, fga: 0, m2: 0, a2: 0, m3: 0, a3: 0, ftm: 0, fta: 0, reb: 0, oreb: 0, ast: 0, tov: 0, stl: 0, blk: 0, pf: 0 }));
    if (a.games.has(l.game_key)) continue; // a duplicated row for the same game
    a.games.add(l.game_key);
    a.min += min; a.pts += n0(l.spoints);
    a.fgm += n0(l.sfieldgoalsmade); a.fga += n0(l.sfieldgoalsattempted);
    a.m2 += n0(l.stwopointersmade); a.a2 += n0(l.stwopointersattempted);
    a.m3 += n0(l.sthreepointersmade); a.a3 += n0(l.sthreepointersattempted);
    a.ftm += n0(l.sfreethrowsmade); a.fta += n0(l.sfreethrowsattempted);
    a.reb += n0(l.sreboundstotal); a.oreb += n0(l.sreboundsoffensive); a.ast += n0(l.sassists);
    a.tov += n0(l.sturnovers); a.stl += n0(l.ssteals); a.blk += n0(l.sblocks); a.pf += n0(l.sfoulspersonal);
  }
  const regulars = Array.from(byPlayer.values()).filter((a) => a.games.size >= 2 && (!anyMinutes || a.min / a.games.size >= 10));

  const metrics: PlayerBaseline["metrics"] = {};
  const perGame = (key: ScoutMetric, pick: (a: Agg) => number) => {
    if (regulars.length < MIN_COMPARED) return;
    const values = regulars.map((a) => pick(a) / a.games.size).sort((x, y) => x - y);
    metrics[key] = { values, avg: values.reduce((s, v) => s + v, 0) / values.length };
  };
  const rate = (key: ScoutMetric, made: (a: Agg) => number, att: (a: Agg) => number, minAtt: number) => {
    const q = regulars.filter((a) => att(a) >= minAtt);
    if (q.length < MIN_COMPARED) return;
    const values = q.map((a) => (made(a) / att(a)) * 100).sort((x, y) => x - y);
    const totAtt = q.reduce((s, a) => s + att(a), 0);
    metrics[key] = { values, avg: (q.reduce((s, a) => s + made(a), 0) / totAtt) * 100 };
  };
  perGame("ppg", (a) => a.pts);
  perGame("threePaPg", (a) => a.a3);
  perGame("ftaPg", (a) => a.fta);
  perGame("rebPg", (a) => a.reb);
  perGame("orebPg", (a) => a.oreb);
  perGame("astPg", (a) => a.ast);
  perGame("tovPg", (a) => a.tov);
  perGame("stlPg", (a) => a.stl);
  perGame("blkPg", (a) => a.blk);
  perGame("foulsPg", (a) => a.pf);
  rate("fgPct", (a) => a.fgm, (a) => a.fga, MIN_ATTEMPTS.fg);
  rate("twoPct", (a) => a.m2, (a) => a.a2, MIN_ATTEMPTS.two);
  rate("threePct", (a) => a.m3, (a) => a.a3, MIN_ATTEMPTS.three);
  rate("ftPct", (a) => a.ftm, (a) => a.fta, MIN_ATTEMPTS.ft);
  return { regulars: regulars.length, withMinutes: anyMinutes, metrics };
}

/** Attempts a shooting % needs before it means anything, for the league and for the player. */
export const MIN_ATTEMPTS = { fg: 30, two: 20, three: 15, ft: 12 };

/** Where a value sits among the compared players, 0-100 (ties count half). */
export function percentile(values: number[], x: number): number {
  if (!values.length) return 50;
  let below = 0, equal = 0;
  for (const v of values) {
    if (v < x - 1e-9) below++;
    else if (Math.abs(v - x) <= 1e-9) equal++;
  }
  return ((below + equal / 2) / values.length) * 100;
}

export interface PrepNote {
  key: string;
  /** What it is about: "Three-point shooting". */
  label: string;
  /** The player's number: "41% on 4.2 a game". */
  value: string;
  /** How it compares: "More than 85% of league regulars · league 32%". Null for a tendency with no league figure. */
  compare: string | null;
  /** The season number itself (a percentage for shooting), for checking it against a game. Null when there's no one number. */
  n?: number | null;
}

export interface PlayerScout {
  strengths: PrepNote[];
  weaknesses: PrepNote[];
}

const PCT_METRICS = new Set<ScoutMetric>(["fgPct", "twoPct", "threePct", "ftPct"]);
const fmtAvg = (key: ScoutMetric, v: number) => (PCT_METRICS.has(key) ? `${Math.round(v)}%` : v.toFixed(1));
/** Down to a multiple of 5, at most 95: a player above every regular is still "more than 95%". */
const floor5 = (v: number) => Math.min(95, Math.floor(v / 5) * 5);

/** "More than 90% of league regulars · league 1.7": never rounds a player up past where they are. */
export function compareText(key: ScoutMetric, p: number, avg: number): string {
  const where = p >= 50 ? `More than ${floor5(p)}% of league regulars` : `Lower than ${floor5(100 - p)}% of league regulars`;
  return `${where} · league ${fmtAvg(key, avg)}`;
}

const TURNOVER_KINDS: Record<string, string> = {
  badpass: "bad passes",
  ballhandling: "losing the ball on the dribble",
  outofbounds: "stepping out of bounds",
  offensive: "offensive fouls",
  travel: "travels",
  doubledribble: "double dribbles",
};

const pct = (v: number) => `${Math.round(v)}%`;
const one = (v: number) => v.toFixed(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Candidate = PrepNote & { score: number; side: "strength" | "weakness"; group?: string };
const NO_NUMBER = new Set(["selfCreated", "assisted"]);

/**
 * Up to three strengths and three weaknesses for one fact-pack player card,
 * most clear-cut first. Without a baseline only the rules that need no league
 * comparison (shot creation, three-point volume, foul trouble) can fire.
 */
export function scoutPlayer(card: any, baseline: PlayerBaseline | null): PlayerScout {
  const gp: number = card?.gp ?? 0;
  if (gp < 2) return { strengths: [], weaknesses: [] };
  const out: Candidate[] = [];
  const m = baseline?.metrics ?? {};

  const ppg: number = card.ppg ?? 0;
  const threeAtt: number = card.threeAttempts ?? Math.round((card.threePaPg ?? 0) * gp);
  const threePaPg: number = card.threePaPg ?? 0;
  const fta = Math.round((card.ftaPg ?? 0) * gp);
  const fga = Math.round((card.fgaPg ?? 0) * gp);
  const twoAtt = Math.max(0, fga - threeAtt);

  /** Percentile of the player's value for a metric, or null when it can't be compared. */
  const at = (key: ScoutMetric, v: number | null | undefined) => (m[key] && v != null ? percentile(m[key]!.values, v) : null);
  const add = (side: Candidate["side"], key: ScoutMetric | string, label: string, value: string, score: number, compare: string | null, group?: string, n: number | null = null) =>
    out.push({ side, key, label, value, compare, score, group, n });
  const ranked = (side: Candidate["side"], key: ScoutMetric, v: number, label: string, value: string, group?: string) => {
    const p = at(key, v)!;
    add(side, key, label, value, Math.abs(p - 50), compareText(key, p, m[key]!.avg), group, v);
  };

  // Scoring
  const pPpg = at("ppg", ppg);
  if (pPpg != null && pPpg >= 80) ranked("strength", "ppg", ppg, "Scoring", `${one(ppg)} points a game`);

  // Threes: how well, and how many
  const p3 = threeAtt >= MIN_ATTEMPTS.three ? at("threePct", card.threePct) : null;
  const p3a = at("threePaPg", threePaPg);
  if (p3 != null && p3 >= 75 && threePaPg >= 1.5) ranked("strength", "threePct", card.threePct, "Three-point shooting", `${pct(card.threePct)} on ${one(threePaPg)} a game`, "three");
  else if (p3a != null && p3a >= 85 && (p3 == null || p3 > 40)) ranked("strength", "threePaPg", threePaPg, "Three-point volume", `${one(threePaPg)} threes a game${card.threePct != null && threeAtt >= MIN_ATTEMPTS.three ? ` at ${pct(card.threePct)}` : ""}`, "three");
  if (p3 != null && p3 <= 25 && threePaPg >= 1) ranked("weakness", "threePct", card.threePct, "Three-point shooting", `${pct(card.threePct)} on ${one(threePaPg)} a game`, "shooting");
  else if (threePaPg < 0.5 && (card.mpg ?? 20) >= 15 && gp >= 3) {
    add("weakness", "noThrees", "Not a three-point shooter", `${plural(threeAtt, "three")} in ${plural(gp, "game")}`, 18,
      m.threePaPg ? `League regulars take ${one(m.threePaPg.avg)} a game` : null, undefined, threePaPg);
  }

  // Inside and overall
  const p2 = twoAtt >= MIN_ATTEMPTS.two ? at("twoPct", card.twoPct) : null;
  if (p2 != null && p2 >= 75) ranked("strength", "twoPct", card.twoPct, "Finishing inside the arc", `${pct(card.twoPct)} on twos`);
  if (p2 != null && p2 <= 20) ranked("weakness", "twoPct", card.twoPct, "Finishing inside the arc", `${pct(card.twoPct)} on twos`, "shooting");
  const pFg = fga >= MIN_ATTEMPTS.fg ? at("fgPct", card.fgPct) : null;
  if (pFg != null && pFg <= 20 && !out.some((c) => c.group === "shooting")) ranked("weakness", "fgPct", card.fgPct, "Shooting", `${pct(card.fgPct)} from the field on ${one(card.fgaPg ?? 0)} shots a game`, "shooting");

  // Free throws
  const pFta = at("ftaPg", card.ftaPg);
  const pFt = fta >= MIN_ATTEMPTS.ft ? at("ftPct", card.ftPct) : null;
  // The make rate rides along on "getting to the line" unless it is a weakness of its own (then it is said there, once).
  const ftCold = pFt != null && pFt <= 25;
  if (pFta != null && pFta >= 80) ranked("strength", "ftaPg", card.ftaPg, "Getting to the line", `${one(card.ftaPg)} free throws a game${card.ftPct != null && fta >= MIN_ATTEMPTS.ft && !ftCold ? ` at ${pct(card.ftPct)}` : ""}`);
  else if (pFt != null && pFt >= 80) ranked("strength", "ftPct", card.ftPct, "Free throws", `${pct(card.ftPct)} on ${one(card.ftaPg)} a game`);
  if (ftCold) ranked("weakness", "ftPct", card.ftPct, "Free throws", `${pct(card.ftPct)} on ${one(card.ftaPg)} a game`);

  // Boards, passing, defence
  const pOreb = at("orebPg", card.orebPg);
  const pReb = at("rebPg", card.rebPg);
  if (pOreb != null && pOreb >= 85) ranked("strength", "orebPg", card.orebPg, "Offensive rebounding", `${one(card.orebPg)} offensive rebounds a game`);
  else if (pReb != null && pReb >= 80) ranked("strength", "rebPg", card.rebPg, "Rebounding", `${one(card.rebPg)} rebounds a game`);
  const pAst = at("astPg", card.astPg);
  if (pAst != null && pAst >= 80) ranked("strength", "astPg", card.astPg, "Playmaking", `${one(card.astPg)} assists a game${card.tovPg != null ? `, ${one(card.tovPg)} turnovers` : ""}`);
  const pStl = at("stlPg", card.stlPg);
  if (pStl != null && pStl >= 85) ranked("strength", "stlPg", card.stlPg, "Steals", `${one(card.stlPg)} steals a game`);
  const pBlk = at("blkPg", card.blkPg);
  if (pBlk != null && pBlk >= 85) ranked("strength", "blkPg", card.blkPg, "Shot blocking", `${one(card.blkPg)} blocks a game`);

  // Turnovers: a weakness when there are a lot of them; a strength for a busy player who rarely gives it away
  const pTov = at("tovPg", card.tovPg);
  if (pTov != null && pTov >= 80) {
    const kind = (card.commonTurnovers ?? []).map((t: any) => TURNOVER_KINDS[t?.type]).find(Boolean);
    ranked("weakness", "tovPg", card.tovPg, "Turnovers", `${one(card.tovPg)} a game${kind ? `, most often ${kind}` : ""}`);
  } else if (pTov != null && pTov <= 20 && ((pPpg ?? 0) >= 60 || (pAst ?? 0) >= 60)) {
    ranked("strength", "tovPg", card.tovPg, "Looks after the ball", `${one(card.tovPg)} turnovers a game`);
  }

  // Fouls
  const fourFoul: number = card.gamesWith4PlusFouls ?? 0;
  const pPf = at("foulsPg", card.foulsPg);
  if (gp >= 3 && fourFoul / gp >= 1 / 3) {
    const outs: number = card.fouledOut ?? 0;
    add("weakness", "foulTrouble", "Foul trouble", `4+ fouls in ${fourFoul} of ${gp} games${outs ? `, fouled out of ${outs}` : ""}`,
      20 + (fourFoul / gp) * 20, m.foulsPg && card.foulsPg != null ? `${one(card.foulsPg)} fouls a game · league ${one(m.foulsPg.avg)}` : null, undefined, card.foulsPg ?? null);
  } else if (pPf != null && pPf >= 85) {
    ranked("weakness", "foulsPg", card.foulsPg, "Fouls", `${one(card.foulsPg)} fouls a game`);
  }

  // Who makes their shots for them (from the play-by-play; needs 5+ makes)
  const assisted: number | null = card.assistedShareOfMakes ?? null;
  if (assisted != null && ppg >= 8 && gp >= 3) {
    if (assisted <= 35) add("strength", "selfCreated", "Makes their own shot", `${100 - assisted}% of their baskets unassisted`, 15 + (35 - assisted) / 2, null);
    else if (assisted >= 80) add("weakness", "assisted", "Needs others to set them up", `${assisted}% of their baskets assisted`, 10 + (assisted - 80) / 2, null);
  }

  const pick = (side: Candidate["side"]) =>
    out.filter((c) => c.side === side).sort((a, b) => b.score - a.score).slice(0, 3)
      .map(({ key, label, value, compare, n }) => ({ key, label, value, compare, n: NO_NUMBER.has(key) || n == null ? null : Math.round(n * 10) / 10 }));
  return { strengths: pick("strength"), weaknesses: pick("weakness") };
}
