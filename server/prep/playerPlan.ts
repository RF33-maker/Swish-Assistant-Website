/**
 * Swish+ Pro for players: the plan inside the individual report. Four parts:
 *
 *   1. minutes:   when the player is usually on, who they'll share the floor with
 *   2. strengths: what they do well, and how this opponent defends exactly that
 *   3. prep:      how to play each likely matchup, and each spell's likely group
 *   4. team:      the overall approach, with and without the ball
 *
 * Pure (tested in scripts/playerPlan.test.ts); playerReport.ts loads the data.
 * No model writes any of this. Every line is an instruction plus the numbers it
 * comes from. Shooting numbers are pulled towards the league figure before they
 * are judged (STEADY attempts' worth), so a hot 4 for 6 never becomes a
 * strength; the line still quotes the real makes and attempts.
 */

import type { BoxLine, PrepNote } from "./playerScout";
import { CUES, type MatchupPoint } from "./matchups";
import { SMALL_POSS, ZONES, type DefenseProfile, type Zone, type ZoneLine } from "../rotationScout";
import type { RotationScout, ScoutUnit, StintCard } from "../rotationScoutService";

export interface PlanLine {
  key: string;
  /** What to do. */
  text: string;
  /** The numbers behind it. */
  why: string;
  /** Rests on few shots or possessions. */
  small?: boolean;
  /** Team lines: where each side ranks in the league, 1 = highest number. `doing` says which side of the stat it is. */
  ranks?: { of: number; them: { rank: number; doing: string }; us: { rank: number; doing: string } | null };
}

/** One zone of a shot court, ready to draw. */
export interface PlanZone {
  fgm: number;
  fga: number;
  pct: number | null;
  share: number | null;
  /** FG% points above the league, steadied for few shots; null when there are too few to colour. */
  edge: number | null;
}
export type PlanCourt = Record<Zone, PlanZone>;

export interface PlanStrength {
  key: string;
  label: string;
  value: string;
  /** How this opponent is at stopping it; null when there's nothing to compare. */
  against: string | null;
  verdict: "opens up" | "tougher" | "even" | null;
  small?: boolean;
}

export interface PlanSpell {
  label: string;
  /** Share of this spell the player is on for, 0-1. */
  share: number;
  settled: boolean;
  group: Array<{ playerId: string; name: string }>;
  /** Games the group (or four of it) was out there together in this spell. */
  seen: { games: number; of: number };
  matchups: string[];
  lines: PlanLine[];
}

export interface PlanMatchup {
  sharedMins: number | null;
  /** The player's spells this opponent is usually on for. */
  spells: string[];
  /** Their on-court share, minute by minute (40 slots). */
  slots: number[] | null;
  /** Where they shoot from, when they've taken enough to say. */
  court: PlanCourt | null;
  lines: PlanLine[];
}

export interface PlayerPlan {
  /** Null when there's no substitution data to read either rotation from. */
  rotation: { mins: number; slots: number[]; myGames: number; theirGames: number; always: PlanLine[]; spells: PlanSpell[] } | null;
  /** The rotations exist but couldn't be read when this was built: worth building again. */
  rotationFailed?: boolean;
  /** The player's shooting by zone beside what the opponent gives up. */
  courts: { mine: PlanCourt; them: PlanCourt; league: Record<Zone, number | null> } | null;
  strengths: PlanStrength[];
  matchups: Record<string, PlanMatchup>;
  team: { withBall: PlanLine[]; withoutBall: PlanLine[]; keyPlayers: string | null; basis: string | null };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const p0 = (v: number) => `${Math.round(v)}%`;
const n0 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

// ---------------------------------------------------------------------------
// Shooting by zone

/** Attempts of league-average shooting mixed in before a percentage is judged. */
export const STEADY = 25;
/** Fewer attempts than this and a zone isn't mentioned at all. */
const MIN_ZONE = 10;
/** Under this many it is, marked as a small sample. */
const SMALL_ZONE = 25;

export const ZONE_AT: Record<Zone, string> = {
  rim: "at the rim", paint: "in the paint away from the rim", mid: "from mid-range", corner3: "on corner threes", above3: "on threes above the break",
};

const COLD: Record<Zone, string> = { rim: "finishes at the rim", paint: "short shots away from the rim", mid: "the mid-range", corner3: "corner threes", above3: "threes above the break" };

/** Points of FG% above the league in a zone, steadied for how few shots there are. */
export function zoneEdge(z: ZoneLine, league: ZoneLine): number | null {
  if (z.fga < MIN_ZONE || league.pct == null) return null;
  return ((100 * z.fgm + STEADY * league.pct) / (z.fga + STEADY)) - league.pct;
}

const toCourt = (zones: Record<Zone, ZoneLine>, league: Record<Zone, ZoneLine>): PlanCourt =>
  Object.fromEntries(ZONES.map((z) => {
    const e = zoneEdge(zones[z], league[z]);
    return [z, { fgm: zones[z].fgm, fga: zones[z].fga, pct: zones[z].pct, share: zones[z].share, edge: e == null ? null : r1(e) }];
  })) as PlanCourt;
const attempts = (zones: Record<Zone, ZoneLine>) => ZONES.reduce((a, z) => a + zones[z].fga, 0);

const shot = (z: ZoneLine) => `${p0(z.pct ?? 0)} (${z.fgm}/${z.fga})`;

// ---------------------------------------------------------------------------
// Team rates, from box scores, so they work without substitution data

export type TeamRate = "orebPct" | "tov" | "ftRate" | "twoPct" | "threePct" | "threeShare";
export interface TeamRates { games: number; off: Record<TeamRate, number>; def: Record<TeamRate, number> }

type Tot = { m2: number; a2: number; m3: number; a3: number; fta: number; or: number; dr: number; tov: number };
const zeroTot = (): Tot => ({ m2: 0, a2: 0, m3: 0, a3: 0, fta: 0, or: 0, dr: 0, tov: 0 });
const addTo = (a: Tot, b: Tot) => { for (const k of Object.keys(a) as (keyof Tot)[]) a[k] += b[k]; };

function rates(own: Tot, other: Tot): Record<TeamRate, number> {
  const fga = own.a2 + own.a3;
  const poss = fga + 0.44 * own.fta - own.or + own.tov;
  const d = (a: number, b: number) => (b > 0 ? r1((100 * a) / b) : 0);
  return {
    orebPct: d(own.or, own.or + other.dr), tov: d(own.tov, poss), ftRate: d(own.fta, fga),
    twoPct: d(own.m2, own.a2), threePct: d(own.m3, own.a3), threeShare: d(own.a3, fga),
  };
}

/** Every side's rates with the ball and against it. `sideOf` folds a club's spellings into one key. */
export function teamRates(lines: BoxLine[], sideOf: (name: string) => string): Map<string, TeamRates> {
  const games = new Map<string, Map<string, Tot>>();
  const seen = new Set<string>();
  for (const l of lines) {
    if (!l.game_key || !l.team_name) continue;
    const dup = `${l.game_key}|${l.player_id}`;
    if (l.player_id && seen.has(dup)) continue;
    seen.add(dup);
    const side = sideOf(l.team_name);
    let g = games.get(l.game_key);
    if (!g) games.set(l.game_key, (g = new Map()));
    let t = g.get(side);
    if (!t) g.set(side, (t = zeroTot()));
    addTo(t, {
      m2: n0(l.stwopointersmade), a2: n0(l.stwopointersattempted), m3: n0(l.sthreepointersmade), a3: n0(l.sthreepointersattempted),
      fta: n0(l.sfreethrowsattempted), or: n0(l.sreboundsoffensive), dr: n0(l.sreboundstotal) - n0(l.sreboundsoffensive), tov: n0(l.sturnovers),
    });
  }
  const acc = new Map<string, { games: number; own: Tot; other: Tot }>();
  for (const g of Array.from(games.values())) {
    const sides = Array.from(g.entries());
    // Both sides must be there with real shooting totals, or the game says nothing about defence.
    if (sides.length !== 2 || sides.some(([, t]) => t.a2 + t.a3 < 20)) continue;
    sides.forEach(([side, own], i) => {
      let a = acc.get(side);
      if (!a) acc.set(side, (a = { games: 0, own: zeroTot(), other: zeroTot() }));
      a.games++;
      addTo(a.own, own);
      addTo(a.other, sides[1 - i][1]);
    });
  }
  return new Map(Array.from(acc.entries()).map(([k, a]) => [k, { games: a.games, off: rates(a.own, a.other), def: rates(a.other, a.own) }]));
}

/** Where a side ranks on a rate among sides with 3+ games: 1 is the highest number. */
export function rankOf(all: Map<string, TeamRates>, side: string, end: "off" | "def", rate: TeamRate): { rank: number; of: number; value: number; avg: number } | null {
  const pool = Array.from(all.entries()).filter(([, t]) => t.games >= 3);
  const me = pool.find(([k]) => k === side);
  if (!me || pool.length < 6) return null;
  const value = me[1][end][rate];
  return {
    value, of: pool.length,
    rank: 1 + pool.filter(([, t]) => t[end][rate] > value).length,
    avg: r1(pool.reduce((a, [, t]) => a + t[end][rate], 0) / pool.length),
  };
}

type TeamRule = {
  key: TeamRate; end: "off" | "def"; is: "high" | "low"; part: "withBall" | "withoutBall";
  text: string; them: (v: string) => string;
  /** Our own rate that suits it, and which way round helps. */
  ours: { end: "off" | "def"; is: "high" | "low"; good: (v: string) => string; bad?: (v: string) => string };
};

const TEAM_RULES: TeamRule[] = [
  { key: "orebPct", end: "def", is: "high", part: "withBall", text: "Send people to the offensive glass", them: (v) => `opponents get back ${v}% of their misses`, ours: { end: "off", is: "high", good: (v) => `We get back ${v}% of ours, so this suits us` } },
  { key: "orebPct", end: "def", is: "low", part: "withBall", text: "Make the first shot count and get back", them: (v) => `opponents get back only ${v}% of their misses`, ours: { end: "off", is: "high", good: (v) => `We usually get back ${v}% of ours, so don't rely on it` } },
  { key: "tov", end: "def", is: "high", part: "withBall", text: "Look after the ball first", them: (v) => `they force ${v} turnovers per 100 possessions`, ours: { end: "off", is: "low", good: (v) => `We only turn it over ${v} times, so we can handle it`, bad: (v) => `We turn it over ${v} times, so this matters most` } },
  { key: "tov", end: "def", is: "low", part: "withBall", text: "Be patient and run the offence through", them: (v) => `they force only ${v} turnovers per 100 possessions`, ours: { end: "off", is: "low", good: (v) => `We only turn it over ${v} times` } },
  { key: "ftRate", end: "def", is: "high", part: "withBall", text: "Drive it and get to the line", them: (v) => `they give up ${v} free throws per 100 shots`, ours: { end: "off", is: "high", good: (v) => `We get ${v}, so this suits us`, bad: (v) => `We only get ${v}, so we have to go looking for it` } },
  { key: "twoPct", end: "def", is: "high", part: "withBall", text: "Get the ball inside the arc", them: (v) => `opponents make ${v}% of their twos`, ours: { end: "off", is: "high", good: (v) => `We make ${v}% of ours` } },
  { key: "twoPct", end: "def", is: "low", part: "withBall", text: "Move the ball before going inside", them: (v) => `opponents make only ${v}% of their twos`, ours: { end: "off", is: "low", good: (v) => `We make ${v}% of ours`, } },
  { key: "threeShare", end: "def", is: "high", part: "withBall", text: "Be ready to shoot on the catch", them: (v) => `${v}% of the shots they give up are threes`, ours: { end: "off", is: "high", good: (v) => `Threes are ${v}% of our shots` } },
  { key: "threeShare", end: "off", is: "high", part: "withoutBall", text: "Run them off the three-point line", them: (v) => `${v}% of their shots are threes`, ours: { end: "def", is: "low", good: (v) => `We hold teams to ${v}%` , bad: (v) => `We let teams take ${v}%, so close-outs matter` } },
  { key: "orebPct", end: "off", is: "high", part: "withoutBall", text: "Box out on every shot, all five", them: (v) => `they get back ${v}% of their misses`, ours: { end: "def", is: "low", good: (v) => `We only give up ${v}%`, bad: (v) => `We give up ${v}%, so this is a real danger` } },
  { key: "orebPct", end: "off", is: "low", part: "withoutBall", text: "Secure the rebound and run", them: (v) => `they get back only ${v}% of their misses`, ours: { end: "def", is: "low", good: (v) => `We only give up ${v}%` } },
  { key: "tov", end: "off", is: "high", part: "withoutBall", text: "Pressure the ball and the first pass", them: (v) => `they turn it over ${v} times per 100 possessions`, ours: { end: "def", is: "high", good: (v) => `We force ${v}, so this suits us` } },
  { key: "ftRate", end: "off", is: "high", part: "withoutBall", text: "Defend without fouling", them: (v) => `they get ${v} free throws per 100 shots`, ours: { end: "def", is: "low", good: (v) => `We only give up ${v}`, bad: (v) => `We give up ${v}, so show your hands` } },
  { key: "twoPct", end: "off", is: "high", part: "withoutBall", text: "Protect the paint first", them: (v) => `they make ${v}% of their twos`, ours: { end: "def", is: "low", good: (v) => `We hold teams to ${v}%`, bad: (v) => `We give up ${v}%` } },
  { key: "threePct", end: "off", is: "low", part: "withoutBall", text: "Help off the shooters and make them beat you from three", them: (v) => `they make ${v}% of their threes`, ours: { end: "def", is: "low", good: (v) => `We hold teams to ${v}%` } },
];

const DOING: Record<TeamRate, { off: string; def: string }> = {
  orebPct: { off: "own misses won back", def: "misses given back" },
  tov: { off: "turnovers made", def: "turnovers forced" },
  ftRate: { off: "free throws won", def: "free throws given up" },
  twoPct: { off: "twos made", def: "twos given up" },
  threePct: { off: "threes made", def: "threes given up" },
  threeShare: { off: "threes taken", def: "threes allowed" },
};

const MAX_TEAM = 3;

export function teamApproach(all: Map<string, TeamRates>, them: string, us: string): { withBall: PlanLine[]; withoutBall: PlanLine[] } {
  const found: Array<{ part: TeamRule["part"]; line: PlanLine; score: number; clear: boolean }> = [];
  for (const r of TEAM_RULES) {
    const t = rankOf(all, them, r.end, r.key);
    if (!t) continue;
    // Clear: top or bottom third of the league, and a real gap from its average. The top or bottom
    // half only fills in when an end of the floor has fewer than two clear points.
    const place = r.is === "high" ? t.rank : t.of + 1 - t.rank;
    const gap = r.is === "high" ? t.value - t.avg : t.avg - t.value;
    if (place > t.of / 2 || gap < 0.5) continue;
    const clear = place <= Math.ceil(t.of / 3) && gap >= Math.max(1.5, t.avg * 0.05);
    const o = rankOf(all, us, r.ours.end, r.key);
    const oursPlace = o ? (r.ours.is === "high" ? o.rank : o.of + 1 - o.rank) : null;
    const suits = !!o && oursPlace! <= Math.ceil(o.of / 3);
    const hurts = !!o && oursPlace! > o.of - Math.ceil(o.of / 3);
    const extra = suits ? r.ours.good(String(o!.value)) : hurts && r.ours.bad ? r.ours.bad(String(o!.value)) : null;
    const rank = `${place === 1 ? "" : `${ordinal(place)} `}${r.is === "high" ? "highest" : "lowest"} of ${t.of} teams`;
    const them1 = r.them(String(t.value));
    found.push({
      part: r.part,
      line: { key: `${r.end}:${r.key}:${r.is}`, text: r.text, why: `${them1[0].toUpperCase()}${them1.slice(1)} (${rank}, average ${t.avg}).${extra ? ` ${extra}.` : ""}`, ranks: { of: t.of, them: { rank: t.rank, doing: DOING[r.key][r.end] }, us: o ? { rank: o.rank, doing: DOING[r.key][r.ours.end] } : null } },
      score: (t.of + 1 - place) / t.of + (extra ? 0.25 : 0),
      clear,
    });
  }
  const pick = (part: TeamRule["part"]) => {
    const mine = found.filter((f) => f.part === part).sort((a, b) => Number(b.clear) - Number(a.clear) || b.score - a.score);
    const clear = mine.filter((f) => f.clear);
    return (clear.length >= 2 ? clear.slice(0, MAX_TEAM) : mine.slice(0, 2)).map((f) => f.line);
  };
  return { withBall: pick("withBall"), withoutBall: pick("withoutBall") };
}

// ---------------------------------------------------------------------------
// The player's strengths against this opponent

const verdictOf = (gap: number, bar: number): PlanStrength["verdict"] => (gap >= bar ? "opens up" : gap <= -bar ? "tougher" : "even");

export function planStrengths(input: {
  notes: PrepNote[];
  rot: RotationScout | null;
  rates: Map<string, TeamRates>;
  them: string;
}): PlanStrength[] {
  const out: PlanStrength[] = [];
  const { rot } = input;
  if (rot) {
    const zones = ZONES
      .map((z) => ({ z, edge: zoneEdge(rot.myZones[z], rot.leagueDefense.zones[z]) }))
      .filter((x): x is { z: Zone; edge: number } => x.edge != null && x.edge >= 1.5)
      .sort((a, b) => b.edge - a.edge);
    for (const { z } of zones) {
      const mine = rot.myZones[z], lg = rot.leagueDefense.zones[z], opp = rot.teamDefense.zones[z];
      const gap = zoneEdge(opp, lg);
      out.push({
        key: `zone:${z}`,
        label: `Shooting ${ZONE_AT[z]}`,
        value: `${shot(mine)}, league ${p0(lg.pct!)}`,
        against: gap == null ? null : `They give up ${shot(opp)} there`,
        verdict: gap == null ? null : verdictOf(gap, 2.5),
        small: mine.fga < SMALL_ZONE,
      });
    }
  }
  const MEET: Record<string, { end: "off" | "def"; rate: TeamRate; up: 1 | -1; say: (v: number, avg: number) => string }> = {
    ftaPg: { end: "def", rate: "ftRate", up: 1, say: (v, a) => `They give up ${v} free throws per 100 shots, average ${a}` },
    orebPg: { end: "def", rate: "orebPct", up: 1, say: (v, a) => `Opponents get back ${v}% of misses against them, average ${a}%` },
    rebPg: { end: "off", rate: "orebPct", up: -1, say: (v, a) => `They get back ${v}% of their own misses, average ${a}%` },
    stlPg: { end: "off", rate: "tov", up: 1, say: (v, a) => `They turn it over ${v} times per 100 possessions, average ${a}` },
    blkPg: { end: "off", rate: "twoPct", up: -1, say: (v, a) => `They make ${v}% of their twos, average ${a}%` },
    twoPct: { end: "def", rate: "twoPct", up: 1, say: (v, a) => `They give up ${v}% on twos, average ${a}%` },
    threePct: { end: "def", rate: "threePct", up: 1, say: (v, a) => `They give up ${v}% on threes, average ${a}%` },
  };
  for (const n of input.notes) {
    // Zones say it better than the overall percentage.
    if (n.key === "threePct" && out.some((s) => s.key === "zone:corner3" || s.key === "zone:above3")) continue;
    if (n.key === "twoPct" && out.some((s) => s.key === "zone:rim")) continue;
    const m = MEET[n.key];
    const t = m ? rankOf(input.rates, input.them, m.end, m.rate) : null;
    out.push({
      key: n.key, label: n.label, value: n.value,
      against: m && t ? m.say(t.value, t.avg) : null,
      verdict: m && t ? verdictOf(m.up * (t.value - t.avg), Math.max(1.5, t.avg * 0.05)) : null,
    });
  }
  return out.slice(0, 6);
}

// ---------------------------------------------------------------------------
// Each spell's group

const useProfile = (u: ScoutUnit): DefenseProfile => (u.notesFrom === "near" && u.nearDefense ? u.nearDefense : u.defense);
const MAX_SPELL = 3;

/** How the player should go at the group they'll likely face: their shooting meets what the group gives up. */
export function spellLines(unit: ScoutUnit, rot: RotationScout, me: { orebPg: number; tovPg: number; ftaPg: number }): PlanLine[] {
  const d = useProfile(unit), lg = rot.leagueDefense;
  const small = d.possessions < SMALL_POSS;
  const out: Array<PlanLine & { score: number }> = [];
  const TEXT: Record<Zone, [string, string]> = {
    rim: ["Attack the rim", "Don't force it at the rim: use a fake or find the pass"],
    paint: ["Get to your floater and short game", "Get all the way to the rim or kick it out"],
    mid: ["Take the mid-range shot if they give it", "Don't settle for the mid-range"],
    corner3: ["Get to the corners and be ready to shoot", "Don't settle for the corner three"],
    above3: ["Let it go from the top and wings when you're open", "Don't settle for the three above the break"],
  };
  for (const z of ZONES) {
    const mine = rot.myZones[z], theirs = d.zones[z], l = lg.zones[z];
    const gives = zoneEdge(theirs, l), me1 = zoneEdge(mine, l);
    if (gives == null || l.pct == null) continue;
    const nums = `this group gives up ${shot(theirs)}, league ${p0(l.pct)}`;
    if (gives >= 2.5 && me1 != null && me1 >= -1.5) {
      out.push({ key: `zone:${z}`, text: TEXT[z][0], why: `You make ${shot(mine)} there and ${nums}.`, small: small || mine.fga < SMALL_ZONE || theirs.fga < SMALL_ZONE, score: gives + Math.max(0, me1) });
    } else if (gives <= -3 && (mine.share ?? 0) >= 0.2 && mine.fga >= MIN_ZONE) {
      // What a group allows on threes is mostly luck over a few games, so it needs far more shots behind it.
      if ((z === "corner3" || z === "above3") && theirs.fga < 50) continue;
      if (me1 != null && me1 >= 1.5) {
        out.push({ key: `clean:${z}`, text: `Keep taking your shot ${ZONE_AT[z]}, but only a clean one`, why: `You make ${shot(mine)}, but ${nums}.`, small: small || mine.fga < SMALL_ZONE || theirs.fga < SMALL_ZONE, score: -gives });
        continue;
      }
      out.push({ key: `avoid:${z}`, text: TEXT[z][1], why: `It's ${p0((mine.share ?? 0) * 100)} of your shots, but ${nums}.`, small: small || theirs.fga < SMALL_ZONE, score: -gives });
    }
  }
  if (d.oppOrebPct != null && lg.oppOrebPct != null && d.oppFga >= 20 && d.oppOrebPct - lg.oppOrebPct >= 4) {
    out.push({ key: "oreb", text: "Crash the offensive glass", why: `Opponents get back ${p0(d.oppOrebPct)} of their misses against this group, league ${p0(lg.oppOrebPct)}. You average ${me.orebPg.toFixed(1)} offensive rebounds.`, small, score: Math.min(7, (d.oppOrebPct - lg.oppOrebPct) / 2) });
  }
  if (d.tovPct != null && lg.tovPct != null && d.possessions >= 40 && d.tovPct - lg.tovPct >= 3) {
    out.push({ key: "tov", text: "Be strong with the ball", why: `This group forces ${d.tovPct} turnovers per 100 possessions, league ${lg.tovPct}. You average ${me.tovPg.toFixed(1)} a game.`, small, score: Math.min(7, (d.tovPct - lg.tovPct) / 1.5) });
  }
  if (d.oppFtRate != null && lg.oppFtRate != null && d.oppFga >= 40 && d.oppFtRate - lg.oppFtRate >= 7) {
    out.push({ key: "ft", text: "Drive and draw the foul", why: `This group gives up ${Math.round(d.oppFtRate)} free throws per 100 shots, league ${Math.round(lg.oppFtRate)}. You take ${me.ftaPg.toFixed(1)} a game.`, small, score: Math.min(6, (d.oppFtRate - lg.oppFtRate) / 3) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, MAX_SPELL).map(({ score: _s, ...l }) => (l.small ? l : { ...l, small: undefined }));
}

/**
 * Lines that come up in three or more spells are said once, for the whole game, with the number of
 * spells they hold in; what's left under each spell is what's different about it.
 */
export function hoistRepeats(spells: PlanSpell[], rot: RotationScout): { always: PlanLine[]; spells: PlanSpell[] } {
  const count = new Map<string, number>();
  for (const s of spells) for (const l of s.lines) count.set(l.key, (count.get(l.key) ?? 0) + 1);
  const repeated = Array.from(count.entries()).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const always = repeated.map((key): PlanLine => {
    const first = spells.flatMap((s) => s.lines).find((l) => l.key === key)!;
    const z = key.split(":")[1] as Zone | undefined;
    const held = `It holds in ${count.get(key)} of your ${spells.length} spells`;
    const mine = z ? rot.myZones[z] : null, team = z ? rot.teamDefense.zones[z] : null;
    return mine && team
      ? { key, text: first.text, why: `You make ${shot(mine)} there; as a team they give up ${shot(team)}, league ${p0(rot.leagueDefense.zones[z!].pct ?? 0)}. ${held}.`, small: mine.fga < SMALL_ZONE ? true : undefined }
      : { ...first, why: `${first.why} ${held}.` };
  });
  return { always, spells: spells.map((s) => ({ ...s, lines: s.lines.filter((l) => !repeated.includes(l.key)) })) };
}

const toSpell = (c: StintCard, rot: RotationScout, me: Parameters<typeof spellLines>[2]): PlanSpell => ({
  label: c.window.label,
  share: c.window.share,
  settled: c.settled,
  group: (c.likely?.members ?? []).map((m) => ({ playerId: m.playerId, name: m.name })),
  seen: { games: c.likely?.nearGames ?? 0, of: c.gamesLooked },
  matchups: c.matchups.map((m) => m.name),
  lines: c.likely ? spellLines(c.likely, rot, me) : [],
});

// ---------------------------------------------------------------------------
// Each likely matchup

const MAX_MATCHUP = 4;
/** Lines that ask for the same thing, so one matchup never says it twice. */
const TOPIC: Record<string, string> = {
  "edge:drawFouls": "attack", "edge:scoreOnFoulers": "attack", "w:foulTrouble": "attack", "w:foulsPg": "attack",
  "edge:offensiveGlass": "oglass", "edge:boards": "oglass", "risk:theyCrash": "box", "risk:theyBoard": "box", "s:orebPg": "box", "s:rebPg": "box",
  "edge:steals": "pressure", "w:tovPg": "pressure", "s:astPg": "pressure",
  "risk:theyDrawFouls": "nofoul", "s:ftaPg": "nofoul", "s:threePct": "three", "s:threePaPg": "three", "w:threePct": "three", "w:noThrees": "three",
  "s:twoPct": "rim", "edge:rimProtection": "rim",
};

export function matchupLines(m: { edges: MatchupPoint[]; risks: MatchupPoint[]; strengths: PrepNote[]; weaknesses: PrepNote[] }, zones: Record<Zone, ZoneLine> | null, league: Record<Zone, ZoneLine> | null): PlanLine[] {
  const out: PlanLine[] = [];
  const said = new Set<string>();
  const add = (topic: string, line: PlanLine) => {
    if (said.has(topic) || out.length >= MAX_MATCHUP) return;
    said.add(topic);
    out.push(line);
  };
  // Where they like to shoot comes first: it decides how to guard them.
  if (zones && league) {
    const total = ZONES.reduce((a, z) => a + zones[z].fga, 0);
    if (total >= 25) {
      const three = zones.corner3.fga + zones.above3.fga;
      const small = total < 50 ? true : undefined;
      const threeShare = three / total, rimShare = zones.rim.fga / total;
      const made = zones.corner3.fgm + zones.above3.fgm;
      const edge = zoneEdge(zones.rim, league.rim);
      if (threeShare >= 0.45) add("three", { key: "guard:three", text: "Stay attached and make them put it on the floor", why: `${p0(threeShare * 100)} of their shots are threes and they make ${p0((100 * made) / three)} (${made}/${three}).`, small });
      else if (rimShare >= 0.35) add("rim", { key: "guard:rim", text: edge != null && edge < -2 ? "Stay in front and make them finish over you" : "Keep them away from the rim", why: `${p0(rimShare * 100)} of their shots are at the rim and they make ${shot(zones.rim)}, league ${p0(league.rim.pct ?? 0)}.`, small });
      if (threeShare <= 0.12) add("three", { key: "guard:sag", text: "Give them space and take away the drive", why: `Only ${three} of their ${total} shots have been threes.`, small });
      const cold = ZONES.filter((z) => z !== "rim").map((z) => ({ z, e: zoneEdge(zones[z], league[z]) })).filter((x) => x.e != null && x.e <= -3.5).sort((a, b) => a.e! - b.e!)[0];
      if (cold) add("cold", { key: `guard:cold:${cold.z}`, text: `Live with the shot they miss most: ${COLD[cold.z]}`, why: `They make ${shot(zones[cold.z])}, league ${p0(league[cold.z].pct ?? 0)}.`, small: zones[cold.z].fga < SMALL_ZONE ? true : undefined });
    }
  }
  const fromPoint = (p: MatchupPoint) => add(TOPIC[p.key] ?? p.key, { key: p.key, text: CUES[p.key] ?? p.label, why: `You: ${p.you.value}. Them: ${p.them.value}.` });
  const edges = [...m.edges], risks = [...m.risks];
  while (edges.length || risks.length) {
    if (edges.length) fromPoint(edges.shift()!);
    if (risks.length) fromPoint(risks.shift()!);
  }
  for (const [kind, notes] of [["w", m.weaknesses], ["s", m.strengths]] as const) {
    for (const n of notes) {
      const key = `${kind}:${n.key}`;
      if (CUES[key]) add(TOPIC[key] ?? key, { key, text: CUES[key], why: `${n.label}: ${n.value}.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

/** "Robinson (18.2) and Godwin (12.1) score most; Antonio sets up the most, 4.3 assists a game." */
export function keyPlayers(cards: Array<{ name: string; ppg: number; astPg: number; gp: number; recent: number }>): string | null {
  const on = cards.filter((c) => c.gp >= 3 && c.recent > 0);
  if (on.length < 3) return null;
  const pts = [...on].sort((a, b) => b.ppg - a.ppg).slice(0, 2);
  const ast = [...on].sort((a, b) => b.astPg - a.astPg)[0];
  return `${pts[0].name} (${pts[0].ppg.toFixed(1)}) and ${pts[1].name} (${pts[1].ppg.toFixed(1)}) score the most points a game. ${ast.name} creates the most for others, with ${ast.astPg.toFixed(1)} assists.`;
}

export interface PlanInput {
  rot: RotationScout | null;
  me: { orebPg: number; tovPg: number; ftaPg: number; strengths: PrepNote[] };
  matchups: Array<{ playerId: string; sharedMins: number | null; edges: MatchupPoint[]; risks: MatchupPoint[]; strengths: PrepNote[]; weaknesses: PrepNote[] }>;
  rates: Map<string, TeamRates>;
  them: string;
  us: string;
  keyPlayers: string | null;
}

export function buildPlan(i: PlanInput): PlayerPlan {
  const { rot } = i;
  const matchups: PlayerPlan["matchups"] = {};
  for (const m of i.matchups) {
    const zones = rot?.opponentZones[m.playerId] ?? null;
    const profile = rot?.opponents.find((o) => o.playerId === m.playerId) ?? null;
    matchups[m.playerId] = {
      sharedMins: m.sharedMins,
      spells: (rot?.windows ?? []).filter((w) => (w.presence.find((p) => p.playerId === m.playerId)?.share ?? 0) >= 0.5).map((w) => w.window.label),
      slots: profile?.slotsWhenPlaying ?? null,
      court: zones && rot && attempts(zones) >= 25 ? toCourt(zones, rot.leagueDefense.zones) : null,
      lines: matchupLines(m, zones, rot?.leagueDefense.zones ?? null),
    };
  }
  const t = i.rates.get(i.them);
  return {
    rotation: rot?.me
      ? { mins: rot.me.mpg, slots: rot.me.slotsWhenPlaying, myGames: rot.games.myPlayed, theirGames: rot.games.theirs, ...hoistRepeats(rot.windows.map((w) => toSpell(w, rot, i.me)), rot) }
      : null,
    courts: rot && attempts(rot.myZones) >= 25
      ? { mine: toCourt(rot.myZones, rot.leagueDefense.zones), them: toCourt(rot.teamDefense.zones, rot.leagueDefense.zones), league: Object.fromEntries(ZONES.map((z) => [z, rot.leagueDefense.zones[z].pct])) as Record<Zone, number | null> }
      : null,
    strengths: planStrengths({ notes: i.me.strengths, rot, rates: i.rates, them: i.them }),
    matchups,
    team: { ...teamApproach(i.rates, i.them, i.us), keyPlayers: i.keyPlayers, basis: t ? `${t.games} games` : null },
  };
}
