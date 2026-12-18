/**
 * Swish+ Pro for players: the quick prep report on their team's next opponent.
 *
 * Pure rules, no database, so they can be tested on their own:
 *   - currentTeam:  which team a claimed player plays for now (their latest game)
 *   - nextFixture:  that team's next game, in any competition
 *   - buildPrepReport: the numbers a player reads before the game, picked out of
 *     the scouting agent's fact pack (supabase/functions/scout-agent/facts.ts)
 *
 * The report leads with the opponent's top five, each with strengths and
 * weaknesses measured against the league's regulars (playerScout.ts).
 *
 * The report is numbers only: no model writes any of it and nothing is edited.
 * The fact pack is asked for without the player's team, so a coach's private
 * notes on the opponent are never read, and only the fields below ever leave
 * the server.
 */

import { scoutPlayer, type PlayerBaseline, type PrepNote } from "./playerScout";
import { playerTips, teamTips, type PrepTip } from "./prepTips";
export type { PrepNote } from "./playerScout";

export interface ClaimedRow {
  playerId: string;
  teamName: string | null;
  leagueId: string | null;
}

export interface PlayedGame {
  teamName: string | null;
  leagueId: string | null;
  matchtime: string;
}

export interface TeamRef {
  teamName: string;
  leagueId: string;
}

/** The team in the player's most recent game; without any games, the claim's main row's team. */
export function currentTeam(rows: ClaimedRow[], played: PlayedGame[], primaryPlayerId: string | null): TeamRef | null {
  const latest = played
    .filter((g) => g.teamName && g.leagueId && g.matchtime)
    .sort((a, b) => b.matchtime.localeCompare(a.matchtime))[0];
  if (latest) return { teamName: latest.teamName!, leagueId: latest.leagueId! };
  const primary = rows.find((r) => r.playerId === primaryPlayerId && r.teamName && r.leagueId) ?? rows.find((r) => r.teamName && r.leagueId);
  return primary ? { teamName: primary.teamName!, leagueId: primary.leagueId! } : null;
}

export interface ScheduleRow {
  game_key: string;
  league_id: string | null;
  hometeam: string | null;
  awayteam: string | null;
  /** UK wall-clock time stored as +00. */
  matchtime: string;
  status: string | null;
  competitionname?: string | null;
}

export interface NextFixture {
  gameKey: string;
  leagueId: string;
  matchtime: string;
  home: boolean;
  /** The opponent as the schedule spells it (what the scouting agent is given). */
  opponent: string;
  /** Our side as the schedule spells it. */
  teamName: string;
}

/** A game stays "next" until three hours after tip-off, so it is still there on the day. */
export const FIXTURE_GRACE_MS = 3 * 3_600_000;
export const FIXTURE_HORIZON_DAYS = 21;

/**
 * The team's next unfinished game in the coming three weeks, in any competition
 * (league or cup). `sameSide` compares two names in their own competitions, so a
 * women's "London Lions" never matches the men's, and age groups and reserve
 * sides stay apart.
 */
export function nextFixture(
  team: TeamRef,
  schedule: ScheduleRow[],
  now: Date,
  sameSide: (a: { name: string; leagueId: string }, b: { name: string; leagueId: string }) => boolean,
): NextFixture | null {
  const from = now.getTime() - FIXTURE_GRACE_MS;
  const to = now.getTime() + FIXTURE_HORIZON_DAYS * 86_400_000;
  const ours = { name: team.teamName, leagueId: team.leagueId };
  const candidates = schedule
    .filter((g) => g.league_id && g.hometeam && g.awayteam && g.status !== "final")
    .filter((g) => {
      const t = new Date(g.matchtime).getTime();
      return t >= from && t <= to;
    })
    .sort((a, b) => a.matchtime.localeCompare(b.matchtime));
  for (const g of candidates) {
    const home = sameSide(ours, { name: g.hometeam!, leagueId: g.league_id! });
    const away = sameSide(ours, { name: g.awayteam!, leagueId: g.league_id! });
    if (home === away) continue; // neither side, or a club playing itself
    return { gameKey: g.game_key, leagueId: g.league_id!, matchtime: g.matchtime, home, opponent: home ? g.awayteam! : g.hometeam!, teamName: home ? g.hometeam! : g.awayteam! };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The report

type Metric = { value: number | null; leagueAvg: number | null; rank: number | null; of: number | null; better: "high" | "low" };

export interface PrepNumber {
  key: string;
  label: string;
  /** Formatted for reading: "76.4", "52.1%". */
  value: string;
  leagueAvg: string | null;
  rank: number | null;
  of: number | null;
}

export interface PrepZone {
  zone: string;
  label: string;
  /** Share of their charted shots, 0-100. */
  share: number | null;
  fgPct: number | null;
  attempts: number;
}

export interface PrepPlayer {
  name: string;
  shirt: string | null;
  gp: number;
  starts: number;
  mpg: number | null;
  ppg: number;
  rebPg: number;
  astPg: number;
  fgPct: number | null;
  threePct: number | null;
  threePaPg: number;
  ftPct: number | null;
  ftaPg: number;
  usageSharePct: number | null;
  /** Share of their made baskets that were assisted; low means they make their own shot. */
  assistedShareOfMakes: number | null;
  /** Where most of their shots come from, when 8+ are charted. */
  topZone: { label: string; share: number } | null;
  /** The side they shoot from more, when it is clearly one side (55%+ of side shots). */
  leans: { side: "left" | "right"; pct: number } | null;
  gamesWith4PlusFouls: number;
  /** Up to three each, most clear-cut first, every one with its number (playerScout.ts). */
  strengths: PrepNote[];
  weaknesses: PrepNote[];
  /** "What you can do": up to three short cues against them, each with the key of the note it answers. */
  tips: PrepTip[];
}

export interface PrepReport {
  opponent: string;
  competition: string | null;
  record: string;
  avgMargin: number | null;
  gamesAnalysed: number;
  dataThrough: string | null;
  sampleNote: string | null;
  /** What the ranks are measured against, when it isn't just this competition (early season). */
  rankNote: string | null;
  /** What the players' strengths and weaknesses are measured against, when they are. */
  comparedWith: string | null;
  lastGames: Array<{ date: string; opponent: string; score: string | null; result: string | null }>;
  /** How they play: pace, threes and where the points come from. */
  expect: PrepNumber[];
  /** Their best ranks in the competition. */
  goodAt: PrepNumber[];
  /** Their worst ranks in the competition. */
  struggle: PrepNumber[];
  shots: { charted: number; zones: PrepZone[]; allowed: PrepZone[] | null } | null;
  players: PrepPlayer[];
  startingFive: { players: string[]; started: number; of: number } | null;
  closeGames: { games: number; record: string } | null;
  quarters: Array<{ quarter: number; net: number | null }>;
  turnoversForcedPerGame: number | null;
  fastBreakPointsPerGame: number | null;
  /** "What you can do" against the team: up to four cues, each with the key of the rank it answers. */
  teamTips: PrepTip[];
  /** Who wrote the cues: the phrasebook (prepTips.ts) or the model (prepTipsAi.ts), from these numbers either way. */
  tipsBy: "phrasebook" | "ai";
}

const pct1 = (v: number) => `${v.toFixed(1)}%`;
const num1 = (v: number) => v.toFixed(1);

/** How they play: ranked, but not good or bad in themselves. */
const STYLE: Array<{ key: string; label: string; fmt: (v: number) => string }> = [
  { key: "pace", label: "Pace (possessions a game)", fmt: num1 },
  { key: "threeRate", label: "Shots that are threes", fmt: pct1 },
  { key: "ptsShareThrees", label: "Points from threes", fmt: pct1 },
  { key: "ptsShareInPaint", label: "Points in the paint", fmt: pct1 },
  { key: "ptsShareFastBreak", label: "Points on the fast break", fmt: pct1 },
  { key: "ptsShareSecondChance", label: "Second-chance points", fmt: pct1 },
  { key: "ptsShareOffTurnovers", label: "Points off turnovers", fmt: pct1 },
];

/** Good or bad: rank 1 is the best in the competition. */
const QUALITY: Array<{ key: string; label: string; fmt: (v: number) => string }> = [
  { key: "offRating", label: "Offence (points per 100)", fmt: num1 },
  { key: "defRating", label: "Defence (points allowed per 100)", fmt: num1 },
  { key: "efgPct", label: "Shooting (eFG%)", fmt: pct1 },
  { key: "tovPct", label: "Taking care of the ball (turnover %)", fmt: pct1 },
  { key: "orebPct", label: "Offensive rebounding", fmt: pct1 },
  { key: "drebPct", label: "Defensive rebounding", fmt: pct1 },
  { key: "ftRate", label: "Getting to the line (FT rate)", fmt: pct1 },
  { key: "astPct", label: "Assisted baskets", fmt: pct1 },
  { key: "oppEfgPct", label: "Shooting defence (opponent eFG%)", fmt: pct1 },
  { key: "forcedTovPct", label: "Forcing turnovers", fmt: pct1 },
  { key: "oppFtRate", label: "Defending without fouling (opponent FT rate)", fmt: pct1 },
];

const ZONES: Array<{ zone: string; label: string }> = [
  { zone: "rim", label: "At the rim" },
  { zone: "paint", label: "Paint" },
  { zone: "midrange", label: "Mid-range" },
  { zone: "corner3", label: "Corner three" },
  { zone: "aboveBreak3", label: "Above the break three" },
];

function asNumber(identity: Record<string, Metric | undefined>, key: string, label: string, fmt: (v: number) => string): PrepNumber | null {
  const m = identity[key];
  if (!m || m.value == null) return null;
  return { key, label, value: fmt(m.value), leagueAvg: m.leagueAvg == null ? null : fmt(m.leagueAvg), rank: m.rank, of: m.of };
}

function zonesOf(raw: Record<string, { fga: number; fgPct: number | null; share: number | null }> | null | undefined): PrepZone[] | null {
  if (!raw) return null;
  return ZONES.map(({ zone, label }) => ({ zone, label, share: raw[zone]?.share ?? null, fgPct: raw[zone]?.fgPct ?? null, attempts: raw[zone]?.fga ?? 0 }));
}

/** A third of the competition, at least the top (or bottom) two, so a small league still has a "best". */
const band = (of: number) => Math.max(2, Math.round(of / 3));

const surnameKey = (name: string) =>
  String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[-'’.]/g, " ").trim().split(/\s+/).pop() ?? "";

/** Games-weighted average of a per-game or rate field, ignoring a side that has no value. */
function weighted(a: number | null | undefined, wa: number, b: number | null | undefined, wb: number): number | null {
  const parts = [[a, wa], [b, wb]].filter(([v, w]) => v != null && (w as number) > 0) as Array<[number, number]>;
  const w = parts.reduce((s, [, x]) => s + x, 0);
  return w ? Math.round((parts.reduce((s, [v, x]) => s + v * x, 0) / w) * 10) / 10 : (a ?? b ?? null);
}

/** Two cards for one player, e.g. "Vic Osifo-Henry" and "Victoria Osifo Henry", from games where the name was written differently. */
function mergeCards(a: any, b: any): any {
  const keep = (b.gp ?? 0) > (a.gp ?? 0) ? b : a;
  const ga = a.gp ?? 0, gb = b.gp ?? 0;
  const threeA = a.threeAttempts ?? Math.round((a.threePaPg ?? 0) * ga), threeB = b.threeAttempts ?? Math.round((b.threePaPg ?? 0) * gb);
  const ftaA = (a.ftaPg ?? 0) * ga, ftaB = (b.ftaPg ?? 0) * gb;
  let shotZones: any = a.shotZones ?? b.shotZones ?? null;
  if (a.shotZones && b.shotZones) {
    const total = ZONES.reduce((s, { zone }) => s + (a.shotZones[zone]?.fga ?? 0) + (b.shotZones[zone]?.fga ?? 0), 0);
    shotZones = Object.fromEntries(ZONES.map(({ zone }) => {
      const za = a.shotZones[zone], zb = b.shotZones[zone];
      const fga = (za?.fga ?? 0) + (zb?.fga ?? 0);
      return [zone, { fga, fgPct: weighted(za?.fgPct, za?.fga ?? 0, zb?.fgPct, zb?.fga ?? 0), share: total ? Math.round((fga / total) * 1000) / 10 : null }];
    }));
  }
  const sa = a.shotSides, sb = b.shotSides;
  return {
    ...keep,
    gp: ga + gb,
    starts: (a.starts ?? 0) + (b.starts ?? 0),
    mpg: weighted(a.mpg, ga, b.mpg, gb),
    ppg: weighted(a.ppg, ga, b.ppg, gb) ?? 0,
    rebPg: weighted(a.rebPg, ga, b.rebPg, gb) ?? 0,
    astPg: weighted(a.astPg, ga, b.astPg, gb) ?? 0,
    fgPct: weighted(a.fgPct, ga, b.fgPct, gb),
    threeAttempts: threeA + threeB,
    threePct: weighted(a.threePct, threeA, b.threePct, threeB),
    threePaPg: weighted(a.threePaPg, ga, b.threePaPg, gb) ?? 0,
    ftPct: weighted(a.ftPct, ftaA, b.ftPct, ftaB),
    ftaPg: weighted(a.ftaPg, ga, b.ftaPg, gb) ?? 0,
    usageSharePct: weighted(a.usageSharePct, ga, b.usageSharePct, gb),
    assistedShareOfMakes: weighted(a.assistedShareOfMakes, ga, b.assistedShareOfMakes, gb),
    shotZones,
    shotSides: sa && sb ? { left: sa.left + sb.left, right: sa.right + sb.right, middle: (sa.middle ?? 0) + (sb.middle ?? 0) } : sa ?? sb ?? null,
    gamesWith4PlusFouls: (a.gamesWith4PlusFouls ?? 0) + (b.gamesWith4PlusFouls ?? 0),
    onRecentRoster: a.onRecentRoster !== false || b.onRecentRoster !== false,
  };
}

/**
 * Joins cards that are one player under two spellings: same shirt, same surname, and games that
 * can't overlap (together no more than the games analysed). Returns the cards and old name → kept name.
 */
export function mergeSplitPlayers(raw: any[], gamesAnalysed: number): { players: any[]; renamed: Map<string, string> } {
  const out: any[] = [];
  const renamed = new Map<string, string>();
  for (const p of raw) {
    if (!p) continue;
    const i = out.findIndex((q) =>
      p.shirt != null && q.shirt != null && String(p.shirt) === String(q.shirt) && p.name !== q.name &&
      surnameKey(p.name) !== "" && surnameKey(p.name) === surnameKey(q.name) &&
      (p.gp ?? 0) + (q.gp ?? 0) <= gamesAnalysed);
    if (i < 0) { out.push(p); continue; }
    const merged = mergeCards(out[i], p);
    for (const n of [out[i].name, p.name]) if (n !== merged.name) renamed.set(n, merged.name);
    out[i] = merged;
  }
  return { players: out, renamed };
}

/**
 * `baseline` is the league's regulars (playerScout.leagueBaseline); without it the
 * players still get the notes that need no comparison. `comparedWith` says what it is.
 */
export function buildPrepReport(facts: any, baseline: PlayerBaseline | null = null, comparedWith: string | null = null): PrepReport | null {
  const opp = facts?.opponent;
  if (!opp || !opp.gamesAnalysed) return null;
  const identity: Record<string, Metric | undefined> = facts.identity ?? {};

  const expect = STYLE.map((m) => asNumber(identity, m.key, m.label, m.fmt)).filter((x): x is PrepNumber => !!x);
  const ranked = QUALITY.map((m) => asNumber(identity, m.key, m.label, m.fmt)).filter((x): x is PrepNumber & { rank: number; of: number } => !!x && x.rank != null && x.of != null && x.of >= 4);
  const goodAt = ranked.filter((n) => n.rank <= band(n.of)).sort((a, b) => a.rank / a.of - b.rank / b.of).slice(0, 4);
  const struggle = ranked.filter((n) => n.rank > n.of - band(n.of) && !goodAt.includes(n)).sort((a, b) => b.rank / b.of - a.rank / a.of).slice(0, 3);

  const zones = zonesOf(facts.shooting?.zones);
  const split = mergeSplitPlayers(facts.players ?? [], opp.gamesAnalysed);
  const players: PrepPlayer[] = split.players
    .filter((p: any) => p && p.onRecentRoster !== false)
    .sort((a: any, b: any) => (b.ppg ?? 0) - (a.ppg ?? 0))
    .slice(0, 5)
    .map((p: any): PrepPlayer => {
      const pz = zonesOf(p.shotZones);
      const top = pz?.filter((z) => z.share != null).sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0] ?? null;
      const sides = p.shotSides as { left: number; right: number; middle: number } | null;
      const sideTotal = sides ? sides.left + sides.right : 0;
      const leftPct = sideTotal ? Math.round((sides!.left / sideTotal) * 100) : 0;
      const scout = scoutPlayer(p, baseline);
      const leans = sideTotal >= 8 && (leftPct >= 55 || leftPct <= 45) ? (leftPct >= 55 ? { side: "left" as const, pct: leftPct } : { side: "right" as const, pct: 100 - leftPct }) : null;
      return {
        name: p.name,
        shirt: p.shirt == null ? null : String(p.shirt),
        gp: p.gp ?? 0,
        starts: p.starts ?? 0,
        mpg: p.mpg ?? null,
        ppg: p.ppg ?? 0,
        rebPg: p.rebPg ?? 0,
        astPg: p.astPg ?? 0,
        fgPct: p.fgPct ?? null,
        threePct: p.threeAttempts >= 10 ? p.threePct ?? null : null,
        threePaPg: p.threePaPg ?? 0,
        ftPct: p.ftPct ?? null,
        ftaPg: p.ftaPg ?? 0,
        usageSharePct: p.usageSharePct ?? null,
        assistedShareOfMakes: p.assistedShareOfMakes ?? null,
        topZone: top && top.share != null ? { label: top.label, share: top.share } : null,
        leans,
        gamesWith4PlusFouls: p.gamesWith4PlusFouls ?? 0,
        ...scout,
        tips: playerTips(scout.strengths, scout.weaknesses, p.commonTurnovers ?? []),
      };
    });

  const five = facts.lineups?.usualStartingFive;
  const flow = facts.gameFlow;
  return {
    opponent: opp.name,
    competition: opp.competition ?? null,
    record: opp.record,
    avgMargin: opp.avgMargin ?? null,
    gamesAnalysed: opp.gamesAnalysed,
    dataThrough: opp.dataThrough ?? null,
    sampleNote: facts.sampleNote ?? null,
    rankNote: facts.identityBaseline ?? null,
    comparedWith: baseline && baseline.regulars ? comparedWith : null,
    lastGames: (opp.recentGames ?? []).slice(0, 5).map((g: any) => ({ date: g.date, opponent: g.opponent, score: g.score ?? null, result: g.result ?? null })),
    expect,
    goodAt,
    struggle,
    shots: zones && facts.shooting?.chartedShots ? { charted: facts.shooting.chartedShots, zones, allowed: zonesOf(facts.shooting.opponentShotsAllowedByZone) } : null,
    players,
    startingFive: five?.players?.length === 5 ? { players: five.players.map((n: string) => split.renamed.get(n) ?? n), started: five.started, of: five.of } : null,
    closeGames: flow?.closeGames ? { games: flow.closeGames, record: flow.closeGameRecord } : null,
    quarters: (facts.quarterSplits ?? []).map((q: any) => ({ quarter: q.quarter, net: q.avgNet ?? null })),
    turnoversForcedPerGame: facts.ballSecurity?.forcedTurnoversPerGame ?? null,
    fastBreakPointsPerGame: facts.ballSecurity?.fastBreakPointsPerGame ?? null,
    teamTips: teamTips({ goodAt, struggle, expect }),
    tipsBy: "phrasebook",
  };
}
