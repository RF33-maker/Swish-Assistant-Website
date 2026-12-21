/**
 * Swish+ Pro for players: the individual scouting report's rules. Who the
 * player is likely to guard (and be guarded by) in the next game, where their
 * strengths meet that opponent's weaknesses and the other way round, and a few
 * short cues.
 *
 * Pure, so it can be tested on its own (scripts/playerMatchups.test.ts). The
 * loader is playerReport.ts.
 *
 *   - playerCards:      box-score lines → one card per player (the shape
 *                       playerScout.scoutPlayer reads), per game
 *   - positionModel /
 *     readPosition:     a stored players.position where there is one, else a
 *                       "likely" position from the stat profile (and height)
 *   - rankMatchups:     opponents who share the position and play similar
 *                       minutes, closest first
 *   - matchupPoints:    edges (your strength, their weakness) and risks (their
 *                       strength, your weakness), each with both numbers
 *                       against the league
 *   - playerCues:       up to three short cues, each tied to one point
 *
 * Nothing here is written by a model, and nothing is stored: an estimated
 * position lives only in the report. Lessons from the coaches' Scouting Lab
 * (Obsidian vault, "Scouting Lab/Patterns.md") are built in: every number
 * carries its sample, small samples are flagged, players who missed recent
 * games are flagged, and no cue asks the player to hold an opponent under a
 * points figure (those caps miss about half the time by chance alone).
 */

import {
  MIN_ATTEMPTS,
  compareText,
  minutesOf,
  percentile,
  scoutPlayer,
  type BoxLine,
  type PlayerBaseline,
  type PlayerScout,
  type ScoutMetric,
} from "./playerScout";

// ---------------------------------------------------------------------------
// Cards: a player's season in one competition (or several, merged), per game

export interface PlayerCard {
  playerId: string;
  gp: number;
  /** Null when the box scores carry no minutes. */
  mpg: number | null;
  ppg: number;
  fgaPg: number;
  fgPct: number | null;
  twoPct: number | null;
  threeAttempts: number;
  threePaPg: number;
  threePct: number | null;
  ftaPg: number;
  ftPct: number | null;
  rebPg: number;
  orebPg: number;
  astPg: number;
  tovPg: number;
  stlPg: number;
  blkPg: number;
  foulsPg: number;
  gamesWith4PlusFouls: number;
  fouledOut: number;
  /** The game keys they played in. */
  games: string[];
}

const n0 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * One card per key. `keyOf` groups lines (by default the player id; pass a
 * function to merge a claimed player's rows into one). A line counts as a game
 * the way leagueBaseline counts it: minutes, or any stat when no line has minutes.
 */
export function playerCards(lines: BoxLine[], keyOf: (l: BoxLine) => string | null = (l) => l.player_id): Map<string, PlayerCard> {
  type Agg = { games: Set<string>; min: number; pts: number; fgm: number; fga: number; m2: number; a2: number; m3: number; a3: number; ftm: number; fta: number; reb: number; oreb: number; ast: number; tov: number; stl: number; blk: number; pf: number; four: number; out: number };
  const anyMinutes = lines.some((l) => minutesOf(l.sminutes) > 0);
  const by = new Map<string, Agg>();
  for (const l of lines) {
    const key = keyOf(l);
    if (!key || !l.game_key) continue;
    const min = minutesOf(l.sminutes);
    const touched = n0(l.spoints) + n0(l.sfieldgoalsattempted) + n0(l.sfreethrowsattempted) + n0(l.sreboundstotal) + n0(l.sassists) + n0(l.sturnovers) + n0(l.sfoulspersonal) > 0;
    if (anyMinutes ? min <= 0 : !touched) continue;
    let a = by.get(key);
    if (!a) by.set(key, (a = { games: new Set(), min: 0, pts: 0, fgm: 0, fga: 0, m2: 0, a2: 0, m3: 0, a3: 0, ftm: 0, fta: 0, reb: 0, oreb: 0, ast: 0, tov: 0, stl: 0, blk: 0, pf: 0, four: 0, out: 0 }));
    if (a.games.has(l.game_key)) continue;
    a.games.add(l.game_key);
    a.min += min; a.pts += n0(l.spoints);
    a.fgm += n0(l.sfieldgoalsmade); a.fga += n0(l.sfieldgoalsattempted);
    a.m2 += n0(l.stwopointersmade); a.a2 += n0(l.stwopointersattempted);
    a.m3 += n0(l.sthreepointersmade); a.a3 += n0(l.sthreepointersattempted);
    a.ftm += n0(l.sfreethrowsmade); a.fta += n0(l.sfreethrowsattempted);
    a.reb += n0(l.sreboundstotal); a.oreb += n0(l.sreboundsoffensive); a.ast += n0(l.sassists);
    a.tov += n0(l.sturnovers); a.stl += n0(l.ssteals); a.blk += n0(l.sblocks);
    const pf = n0(l.sfoulspersonal);
    a.pf += pf;
    if (pf >= 4) a.four++;
    if (pf >= 5) a.out++;
  }
  const out = new Map<string, PlayerCard>();
  for (const [key, a] of Array.from(by.entries())) {
    const gp = a.games.size;
    out.set(key, {
      playerId: key,
      gp,
      mpg: anyMinutes ? r1(a.min / gp) : null,
      ppg: r1(a.pts / gp),
      fgaPg: r1(a.fga / gp),
      fgPct: a.fga ? r1((a.fgm / a.fga) * 100) : null,
      twoPct: a.a2 ? r1((a.m2 / a.a2) * 100) : null,
      threeAttempts: a.a3,
      threePaPg: r1(a.a3 / gp),
      threePct: a.a3 ? r1((a.m3 / a.a3) * 100) : null,
      ftaPg: r1(a.fta / gp),
      ftPct: a.fta ? r1((a.ftm / a.fta) * 100) : null,
      rebPg: r1(a.reb / gp),
      orebPg: r1(a.oreb / gp),
      astPg: r1(a.ast / gp),
      tovPg: r1(a.tov / gp),
      stlPg: r1(a.stl / gp),
      blkPg: r1(a.blk / gp),
      foulsPg: r1(a.pf / gp),
      gamesWith4PlusFouls: a.four,
      fouledOut: a.out,
      games: Array.from(a.games),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Positions

export type Position = "Guard" | "Forward" | "Centre";

/**
 * A position on one line from 1 (Guard) to 3 (Centre), so two players can be
 * "close": a Wing sits between Guard and Forward, a Forward/Centre between
 * Forward and Centre.
 */
const STORED_SCALE: Record<string, number> = {
  guard: 1, "point guard": 1, pg: 1, "shooting guard": 1.25, sg: 1.25, "guard/forward": 1.5, wing: 1.5,
  "small forward": 1.75, sf: 1.75, forward: 2, f: 2, "power forward": 2.25, pf: 2.25,
  "forward/centre": 2.5, "forward/center": 2.5, centre: 3, center: 3, c: 3,
};

/** The stored position on the 1-3 line, or null when it's empty or not one we know. */
export function storedScale(raw: string | null | undefined): number | null {
  const key = String(raw ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return key ? STORED_SCALE[key] ?? null : null;
}

/** The three-way label for a point on the line: Guard below 1.6, Centre from 2.5. */
export function positionLabel(scale: number): Position {
  return scale < 1.6 ? "Guard" : scale < 2.5 ? "Forward" : "Centre";
}

/** How the league's regulars spread on the numbers that say guard or big (per minute where there are minutes). */
export interface PositionModel {
  perMinute: boolean;
  ast: number[];
  threeShare: number[];
  reb: number[];
  blk: number[];
}

/** Regulars only: 2+ games and (with minutes) 10+ a game, and 10+ shots for the three-point share. */
export function positionModel(cards: Iterable<PlayerCard>): PositionModel {
  const all = Array.from(cards);
  const perMinute = all.some((c) => c.mpg != null);
  const regulars = all.filter((c) => c.gp >= 2 && (!perMinute || (c.mpg ?? 0) >= 10));
  const rate = (c: PlayerCard, perGame: number) => (perMinute && c.mpg ? perGame / c.mpg : perGame);
  const sorted = (xs: number[]) => xs.sort((a, b) => a - b);
  return {
    perMinute,
    ast: sorted(regulars.map((c) => rate(c, c.astPg))),
    reb: sorted(regulars.map((c) => rate(c, c.rebPg))),
    blk: sorted(regulars.map((c) => rate(c, c.blkPg))),
    threeShare: sorted(regulars.filter((c) => c.fgaPg * c.gp >= 10).map((c) => c.threePaPg / c.fgaPg)),
  };
}

export interface PositionRead {
  position: Position;
  /** 1 (Guard) to 3 (Centre). */
  scale: number;
  /** "profile": the player's own players.position; "likely": estimated here. */
  source: "profile" | "likely";
  /** What the profile says, as written ("Wing"), when it's from the profile. */
  stored: string | null;
  /** The numbers behind a likely position, e.g. "4.1 assists, 2.0 rebounds, 0.1 blocks a game; 45% of shots are threes". */
  basis: string | null;
}

/** Below this many regulars the spread says too little; the estimate leans on height or stays a Forward. */
const MIN_MODEL = 12;
const pctOf = (values: number[], x: number) => (values.length >= MIN_MODEL ? percentile(values, x) / 100 : 0.5);

/**
 * The position to use for one player: the stored one where it's known,
 * otherwise a likely one from how they play compared with the league.
 *
 * Guard-ness is the average of their assist and three-point-share percentiles,
 * big-ness of their rebound (counted twice) and block percentiles. The point
 * on the line is 2 + 2 × (big − guard), held to 1-3. With a height it is the
 * average of that and the height's point (183 cm = 1, 206 cm = 3).
 */
export function readPosition(card: PlayerCard | null, model: PositionModel | null, stored: string | null | undefined, heightCm?: number | null): PositionRead | null {
  const s = storedScale(stored);
  if (s != null) return { position: positionLabel(s), scale: s, source: "profile", stored: String(stored).trim(), basis: null };
  if (!card || card.gp < 2 || !model) {
    if (!heightCm) return null;
  }
  const parts: number[] = [];
  let basis: string[] = [];
  if (card && card.gp >= 2 && model) {
    const rate = (perGame: number) => (model.perMinute && card.mpg ? perGame / card.mpg : perGame);
    const shots = card.fgaPg * card.gp;
    const threeShare = shots >= 10 ? card.threePaPg / card.fgaPg : null;
    const guard = (pctOf(model.ast, rate(card.astPg)) + (threeShare == null ? 0.5 : pctOf(model.threeShare, threeShare))) / 2;
    const big = (2 * pctOf(model.reb, rate(card.rebPg)) + pctOf(model.blk, rate(card.blkPg))) / 3;
    parts.push(Math.min(3, Math.max(1, 2 + 2 * (big - guard))));
    basis.push(`${card.astPg.toFixed(1)} assists, ${card.rebPg.toFixed(1)} rebounds and ${card.blkPg.toFixed(1)} blocks a game`);
    if (threeShare != null) basis.push(`${Math.round(threeShare * 100)}% of their shots are threes`);
  }
  if (heightCm && heightCm > 150 && heightCm < 240) {
    parts.push(Math.min(3, Math.max(1, 1 + ((heightCm - 183) / (206 - 183)) * 2)));
    basis.push(`${Math.round(heightCm)} cm`);
  }
  if (!parts.length) return null;
  const scale = Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) / 100;
  return { position: positionLabel(scale), scale, source: "likely", stored: null, basis: basis.join("; ") };
}

// ---------------------------------------------------------------------------
// Who they'll likely match up with

export interface MatchupCandidate {
  playerId: string;
  name: string;
  shirt: string | null;
  card: PlayerCard;
  position: PositionRead;
  /** Of the opponent's last few games (up to 3), how many they played in. */
  recent: { played: number; of: number };
  /** Where they sit on the 1-3 line for matching (matchScale); position.scale when left out. */
  scale?: number;
  /** Minutes the two would share the floor, from both teams' rotations. Null or left out without substitution data. */
  sharedMins?: number | null;
}

export interface RankedMatchup extends MatchupCandidate {
  /** 0-1: how alike the two are by position (65%) and minutes (35%); with both rotations, position 55% and shared minutes 45%. */
  fit: number;
  /** "Same position, similar minutes (24 v 26)". */
  why: string;
}

/**
 * The point on the line to match by. A stored position is coarse ("Guard" covers point guards and
 * wings), so it is blended with the estimate from how they play; the label stays the stored one.
 */
export function matchScale(card: PlayerCard | null, model: PositionModel | null, stored: string | null | undefined, heightCm?: number | null): number | null {
  const read = readPosition(card, model, stored, heightCm);
  if (!read || read.source !== "profile") return read?.scale ?? null;
  const est = readPosition(card, model, null, heightCm);
  return est ? Math.round(((2 * read.scale + est.scale) / 3) * 100) / 100 : read.scale;
}

/** Fewer games than this and the report says the numbers rest on a small sample. */
export const SMALL_SAMPLE_GAMES = 4;
/** Taken off the fit of a matchup with fewer than SMALL_SAMPLE_GAMES games, so a full season ranks ahead of three games. */
export const SMALL_SAMPLE_PENALTY = 0.08;
/** Under this share of the player's minutes together, an opponent isn't a matchup to prepare for. */
const RARELY_TOGETHER = 0.25;
/** With minutes in the box scores, someone playing fewer than this isn't a likely matchup. */
const MIN_MATCHUP_MPG = 8;

/**
 * The opponents most likely to be on the player, closest first. Only those
 * with 2+ games who played in at least one of the opponent's last three
 * games; with minutes, also 8+ a game. Fewer than four games costs 0.08.
 * Position closeness: 1 at the same
 * point, 0 two steps apart (Guard v Centre). Minutes closeness: 1 for the same
 * minutes, falling with the gap as a share of the larger. Where both rotations
 * are known, the share of the player's minutes the two would be on court
 * together takes the place of minutes closeness.
 */
export function rankMatchups(me: { position: PositionRead; mpg: number | null; scale?: number; rotationMins?: number | null }, opponents: MatchupCandidate[], max = 3): RankedMatchup[] {
  const ranked = opponents
    .filter((o) => o.card.gp >= 2 && o.recent.played > 0 && (o.card.mpg == null || o.card.mpg >= MIN_MATCHUP_MPG))
    .map((o) => {
      const dPos = Math.abs((me.scale ?? me.position.scale) - (o.scale ?? o.position.scale));
      const posFit = 1 - Math.min(1, dPos / 2);
      const together = o.sharedMins != null && me.rotationMins ? Math.min(1, o.sharedMins / me.rotationMins) : null;
      // Someone who has missed recent games shares fewer minutes than their rotation says.
      const turnout = o.recent.of ? 0.5 + (0.5 * o.recent.played) / o.recent.of : 1;
      const minFit = together != null ? together * turnout : (me.mpg != null && o.card.mpg != null ? 1 - Math.abs(me.mpg - o.card.mpg) / Math.max(me.mpg, o.card.mpg, 1) : 0.5);
      // Small samples read worse than the league average (Scouting Lab, "Backtest - reads"): a step down.
      const small = o.card.gp < SMALL_SAMPLE_GAMES ? SMALL_SAMPLE_PENALTY : 0;
      const fit = Math.round(((together != null ? 0.55 * posFit + 0.45 * minFit : 0.65 * posFit + 0.35 * minFit) - small) * 100) / 100;
      const pos = dPos < 0.5 ? "Same position" : dPos <= 1 ? "Next position over" : "Different position";
      const mins = together != null
        ? `on court for about ${Math.round(o.sharedMins!)} of your ${Math.round(me.rotationMins!)} minutes`
        : me.mpg != null && o.card.mpg != null
        ? `${Math.abs(me.mpg - o.card.mpg) <= 5 ? "similar" : o.card.mpg > me.mpg ? "more" : "fewer"} minutes (${Math.round(o.card.mpg)} a game, you ${Math.round(me.mpg)})`
        : "no minutes in the box scores";
      return { ...o, fit, why: `${pos}, ${mins}`, rarely: together != null && (minFit < RARELY_TOGETHER || dPos > 1) };
    })
    .sort((a, b) => b.fit - a.fit || (b.card.mpg ?? 0) - (a.card.mpg ?? 0) || b.card.ppg - a.card.ppg);
  // Someone they'd hardly share the floor with, or two positions away, only fills a gap.
  return [...ranked.filter((o) => !o.rarely), ...ranked.filter((o) => o.rarely)].slice(0, max).map(({ rarely: _r, ...o }) => o);
}

// ---------------------------------------------------------------------------
// Where the two meet

/** One side of a point: the number and how it compares with the league. */
export interface SideNumber {
  metric: ScoutMetric;
  value: string;
  compare: string;
  /** The raw number, for checking against the game later. */
  n: number;
}

export interface MatchupPoint {
  /** "edge:drawFouls", "risk:theySteal": what the cue and the after-game check are keyed by. */
  key: string;
  label: string;
  you: SideNumber;
  them: SideNumber;
  /** How clear-cut, for ordering: the two percentiles' distance from the middle. */
  score: number;
}

/** A trait counts at or past these percentiles of the league's regulars. */
const HIGH = 70;
const LOW = 30;

const FMT: Partial<Record<ScoutMetric, (c: PlayerCard) => string>> = {
  ftaPg: (c) => `${c.ftaPg.toFixed(1)} free throws a game`,
  foulsPg: (c) => `${c.foulsPg.toFixed(1)} fouls a game`,
  orebPg: (c) => `${c.orebPg.toFixed(1)} offensive rebounds a game`,
  rebPg: (c) => `${c.rebPg.toFixed(1)} rebounds a game`,
  stlPg: (c) => `${c.stlPg.toFixed(1)} steals a game`,
  tovPg: (c) => `${c.tovPg.toFixed(1)} turnovers a game`,
  blkPg: (c) => `${c.blkPg.toFixed(1)} blocks a game`,
  twoPct: (c) => `${Math.round(c.twoPct ?? 0)}% on twos`,
  ppg: (c) => `${c.ppg.toFixed(1)} points a game`,
  threePct: (c) => `${Math.round(c.threePct ?? 0)}% on ${c.threePaPg.toFixed(1)} threes a game`,
};

const VALUE: Partial<Record<ScoutMetric, (c: PlayerCard) => number | null>> = {
  ftaPg: (c) => c.ftaPg, foulsPg: (c) => c.foulsPg, orebPg: (c) => c.orebPg, rebPg: (c) => c.rebPg,
  stlPg: (c) => c.stlPg, tovPg: (c) => c.tovPg, blkPg: (c) => c.blkPg, ppg: (c) => c.ppg,
  twoPct: (c) => (c.twoPct != null && Math.max(0, c.fgaPg * c.gp - c.threeAttempts) >= MIN_ATTEMPTS.two ? c.twoPct : null),
  threePct: (c) => (c.threePct != null && c.threeAttempts >= MIN_ATTEMPTS.three ? c.threePct : null),
};

/** A player's percentile on a metric, or null when it can't be compared. */
function at(baseline: PlayerBaseline, metric: ScoutMetric, card: PlayerCard): { p: number; side: SideNumber } | null {
  const m = baseline.metrics[metric];
  const v = VALUE[metric]?.(card);
  if (!m || v == null) return null;
  const p = percentile(m.values, v);
  return { p, side: { metric, value: FMT[metric]!(card), compare: compareText(metric, p, m.avg), n: v } };
}

export type Rule = { key: string; label: string; you: ScoutMetric; youIs: "high" | "low"; them: ScoutMetric; themIs: "high" | "low"; group?: string };

/** Your strength against their weakness. */
export const EDGES: Rule[] = [
  { key: "edge:drawFouls", label: "You get to the line; they foul", you: "ftaPg", youIs: "high", them: "foulsPg", themIs: "high" },
  { key: "edge:offensiveGlass", label: "You crash the offensive glass; they don't rebound much", you: "orebPg", youIs: "high", them: "rebPg", themIs: "low", group: "boards" },
  { key: "edge:boards", label: "You out-rebound most; they don't rebound much", you: "rebPg", youIs: "high", them: "rebPg", themIs: "low", group: "boards" },
  { key: "edge:steals", label: "You get steals; they turn it over", you: "stlPg", youIs: "high", them: "tovPg", themIs: "high" },
  { key: "edge:rimProtection", label: "You block shots; they struggle to finish inside", you: "blkPg", youIs: "high", them: "twoPct", themIs: "low" },
  { key: "edge:scoreOnFoulers", label: "You score; they pick up fouls", you: "ppg", youIs: "high", them: "foulsPg", themIs: "high" },
];

/** Their strength against your weakness. */
export const RISKS: Rule[] = [
  { key: "risk:theyDrawFouls", label: "They get to the line; you pick up fouls", you: "foulsPg", youIs: "high", them: "ftaPg", themIs: "high" },
  { key: "risk:theySteal", label: "They get steals; you turn it over", you: "tovPg", youIs: "high", them: "stlPg", themIs: "high" },
  { key: "risk:theyBlock", label: "They block shots; you struggle to finish inside", you: "twoPct", youIs: "low", them: "blkPg", themIs: "high" },
  { key: "risk:theyCrash", label: "They crash the offensive glass; you don't rebound much", you: "rebPg", youIs: "low", them: "orebPg", themIs: "high", group: "boards" },
  { key: "risk:theyBoard", label: "They out-rebound most; you don't rebound much", you: "rebPg", youIs: "low", them: "rebPg", themIs: "high", group: "boards" },
];

const fits = (p: number, is: "high" | "low") => (is === "high" ? p >= HIGH : p <= LOW);

function apply(rules: Rule[], me: PlayerCard, them: PlayerCard, baseline: PlayerBaseline): MatchupPoint[] {
  const out: MatchupPoint[] = [];
  const groups = new Set<string>();
  for (const r of rules) {
    if (r.group && groups.has(r.group)) continue;
    const a = at(baseline, r.you, me);
    const b = at(baseline, r.them, them);
    if (!a || !b || !fits(a.p, r.youIs) || !fits(b.p, r.themIs)) continue;
    if (r.group) groups.add(r.group);
    out.push({ key: r.key, label: r.label, you: a.side, them: b.side, score: Math.round(Math.abs(a.p - 50) + Math.abs(b.p - 50)) });
  }
  return out.sort((x, y) => y.score - x.score);
}

/** Edges and risks between the player and one opponent, most clear-cut first, three of each at most. */
export function matchupPoints(me: PlayerCard, them: PlayerCard, baseline: PlayerBaseline | null): { edges: MatchupPoint[]; risks: MatchupPoint[] } {
  if (!baseline || me.gp < 2 || them.gp < 2) return { edges: [], risks: [] };
  return { edges: apply(EDGES, me, them, baseline).slice(0, 3), risks: apply(RISKS, me, them, baseline).slice(0, 3) };
}

/** The card as scoutPlayer reads it (the fact pack's card shape). */
export function asScoutCard(c: PlayerCard): any {
  return { ...c, mpg: c.mpg ?? 20 };
}

export function scoutCard(c: PlayerCard, baseline: PlayerBaseline | null): PlayerScout {
  return scoutPlayer(asScoutCard(c), baseline);
}

// ---------------------------------------------------------------------------
// Cues

export interface PlayerCue {
  /** The point it answers: an edge or risk key, or "s:<metric>" / "w:<metric>" for the matchup's own note. */
  key: string;
  text: string;
  /** The matchup it's about (their player id). */
  about: string;
}

/**
 * The phrasebook. Things to do or make happen, never "hold them under N":
 * in the coaches' Scouting Lab, caps on one opponent's output were met about
 * as often as chance, while "make them do it" targets held.
 */
export const CUES: Record<string, string> = {
  "edge:drawFouls": "Attack them early and get to the line",
  "edge:offensiveGlass": "Crash the offensive glass when they're on you",
  "edge:boards": "Go and win the boards against them",
  "edge:steals": "Jump the passing lanes; they give it away",
  "edge:rimProtection": "Make them finish over you at the rim",
  "edge:scoreOnFoulers": "Go at them and make them guard you",
  "risk:theyDrawFouls": "Defend with your feet; no reaching",
  "risk:theySteal": "Strong with the ball near them; no lazy passes",
  "risk:theyBlock": "Pump fake first; finish away from them",
  "risk:theyCrash": "Find them and box out on every shot",
  "risk:theyBoard": "Hit them first before the ball comes off",
  "s:threePct": "Close out high and hard; no open threes",
  "s:threePaPg": "Stay attached off the ball; run them off the line",
  "s:twoPct": "Wall up at the rim; don't swipe",
  "s:ftaPg": "Avoid fouling: wall up, don't reach",
  "s:orebPg": "Find them and box out on every shot",
  "s:rebPg": "Box them out on every shot",
  "s:astPg": "Pressure the ball; take away their first pass",
  "s:ppg": "Make them work for every catch",
  "w:threePct": "Go under screens; take away the drive",
  "w:noThrees": "Sag off and take away the drive",
  "w:tovPg": "Pressure them on the ball; force turnovers",
  "w:foulTrouble": "Attack them early; get them in foul trouble",
  "w:foulsPg": "Attack them early; get them in foul trouble",
  "w:ftPct": "Make them earn it at the line",
};

export const MAX_CUES = 3;

/**
 * Up to three cues across the top matchups: the first matchup's clearest edge
 * and risk first, then the next matchups'. Where a matchup has no edge or risk,
 * its own clearest strength or weakness note stands in. No two cues the same.
 */
export function playerCues(matchups: Array<{ playerId: string; edges: MatchupPoint[]; risks: MatchupPoint[]; scout: PlayerScout }>): PlayerCue[] {
  const out: PlayerCue[] = [];
  const said = new Set<string>();
  const add = (key: string, about: string) => {
    const text = CUES[key];
    if (!text || said.has(text) || out.length >= MAX_CUES) return;
    said.add(text);
    out.push({ key, text, about });
  };
  for (const m of matchups) {
    if (m.edges[0]) add(m.edges[0].key, m.playerId);
    if (m.risks[0]) add(m.risks[0].key, m.playerId);
    if (!m.edges.length && !m.risks.length) {
      const note = m.scout.weaknesses[0] ? `w:${m.scout.weaknesses[0].key}` : m.scout.strengths[0] ? `s:${m.scout.strengths[0].key}` : null;
      if (note) add(note, m.playerId);
    }
  }
  // Second-best points if there's room.
  for (const m of matchups) {
    for (const p of [...m.edges.slice(1), ...m.risks.slice(1)]) add(p.key, m.playerId);
  }
  return out;
}

/** "Played 9 games · small sample" style note for a card. */
export function sampleNote(c: PlayerCard): string {
  return `${c.gp} game${c.gp === 1 ? "" : "s"}${c.gp < SMALL_SAMPLE_GAMES ? " · small sample" : ""}`;
}

/** "Missed their last game" / "Played 1 of their last 3" when they haven't played every recent game, else null. */
export function availabilityNote(recent: { played: number; of: number }): string | null {
  if (!recent.of || recent.played === recent.of) return null;
  if (recent.played === 0) return `Hasn't played in their last ${recent.of === 1 ? "game" : `${recent.of} games`}`;
  return `Played ${recent.played} of their last ${recent.of} games`;
}
