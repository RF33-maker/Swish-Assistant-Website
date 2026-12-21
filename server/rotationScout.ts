/**
 * Rotation-based lineup scouting: the maths, with no database access, so it can
 * be tested on its own (scripts/rotationScout.test.ts). The loader is
 * rotationScoutService.ts.
 *
 * The idea: we know when every five-player unit was on court (lineup_stints,
 * built from substitution events, to the second). From that we learn when a
 * player usually plays, which opposing units are usually out there at those
 * times, and how those units defend.
 *
 *   - rotationProfile:   per player, the share of each 1-minute slot (40 slots,
 *                        regulation only) they spend on court, over a team's games
 *   - usualWindows:      the runs of slots a player is usually on court for
 *   - lineupsInWindow:   the opposing units most often on court in a window, with
 *                        how many games each (or a near-identical one) was there
 *   - likelyMatchups:    who in that unit a player most likely guards, by position
 *   - defenseProfile:    what a unit gives up: points per possession, shots by
 *                        zone, offensive rebounds, turnovers forced
 *   - tacticalNotes:     plain-language notes from a unit's profile against its
 *                        team's other units and the league
 *
 * Game time is elapsed seconds, 0 to 2400 (four 10-minute quarters). Overtime is
 * left out for now: anything past 2400 is clipped.
 */

export const REGULATION_SECS = 2400;
export const SLOT_SECS = 60;
export const SLOTS = REGULATION_SECS / SLOT_SECS; // 40
export const PERIOD_SECS = 600;

/** A unit counts as "out there" in a game's window when it was on for this long. */
export const MIN_PRESENCE_SECS = 30;
/** Below this, the top unit isn't settled and we show the top few instead. */
export const SETTLED_GAME_SHARE = 0.4;
/** Usual windows are split into pieces no longer than this, one stint card each. */
export const MAX_WINDOW_SLOTS = 4;

// ---------------------------------------------------------------------------
// Rows

/** One row of lineup_stints, the fields used here. */
export interface LineupStintRow {
  id: string;
  game_key: string;
  team_id: string;
  lineup_key: string | null;
  lineup_player_ids: string[] | null;
  lineup_names: string[] | null;
  period: number;
  start_action: number | null;
  end_action: number | null;
  start_game_secs: number;
  end_game_secs: number;
  seconds_played: number;
  points_for?: number | null;
  points_against: number | null;
  possessions_for?: number | null;
  possessions_against: number | null;
  dreb: number | null;
  steals: number | null;
  blocks: number | null;
  opp_fg2_made: number | null;
  opp_fg2_attempted: number | null;
  opp_fg3_made: number | null;
  opp_fg3_attempted: number | null;
  opp_ft_made: number | null;
  opp_ft_attempted: number | null;
  opp_oreb: number | null;
  opp_turnovers: number | null;
}

/**
 * A shot from shot_chart, the fields used here. The stats worker writes every LiveStats shot there
 * with its court position (the feed keeps positions in its per-team shot list, not on the
 * play-by-play rows); Scorers Table games land there too.
 */
export interface ShotRow {
  game_key: string;
  team_id: string | null;
  player_id?: string | null;
  action_number: number;
  period: number;
  clock: string | null;
  action_type: string; // shot_chart.shot_type: "2pt" | "3pt"
  sub_type: string | null;
  success: boolean | null;
  /** Percent of the court's length (28 m), 0-100. */
  x: number | null;
  /** Percent of the court's width (15 m), 0-100. */
  y: number | null;
}

const n0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const round = (v: number, dp = 1) => Math.round(v * 10 ** dp) / 10 ** dp;

/** A five-player unit's key: its player ids sorted, so the same five always match. */
export function unitKey(ids: string[]): string {
  return [...ids].sort().join("|");
}

/** "MM:SS" or "MM:SS:cc" (time left in the period) to seconds left. */
export function clockSecs(clock: string | null | undefined): number | null {
  const m = String(clock ?? "").match(/^(\d{1,2}):(\d{2})(?::(\d{1,2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 100 : 0);
}

/** Period and clock to elapsed game seconds (regulation periods are 10 minutes). */
export function elapsedSecs(period: number, clock: string | null | undefined): number | null {
  const left = clockSecs(clock);
  if (left == null || !period) return null;
  const base = period <= 4 ? (period - 1) * PERIOD_SECS : REGULATION_SECS + (period - 5) * 300;
  const len = period <= 4 ? PERIOD_SECS : 300;
  return base + (len - left);
}

/** "Q1 3:00" for an elapsed second (regulation only). */
export function gameClockLabel(elapsed: number): string {
  const e = Math.max(0, Math.min(REGULATION_SECS, elapsed));
  const q = Math.min(4, Math.floor(e / PERIOD_SECS) + 1);
  const left = q * PERIOD_SECS - e;
  const mm = Math.floor(left / 60);
  const ss = Math.round(left % 60);
  return `Q${q} ${mm}:${String(ss).padStart(2, "0")}`;
}

/** A slot range as the coach would say it: "Q1, 3:00 to 2:00". */
export function windowLabel(fromSlot: number, toSlot: number): string {
  const from = fromSlot * SLOT_SECS;
  const to = (toSlot + 1) * SLOT_SECS;
  const q1 = Math.floor(from / PERIOD_SECS) + 1;
  const q2 = Math.floor((to - 1) / PERIOD_SECS) + 1;
  const clock = (e: number, q: number) => {
    const left = q * PERIOD_SECS - e;
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  };
  if (q1 === q2) return `Q${q1}, ${clock(from, q1)} to ${clock(to, q1)}`;
  return `Q${q1} ${clock(from, q1)} to Q${q2} ${clock(to, q2)}`;
}

// ---------------------------------------------------------------------------
// Games

export interface TeamGame {
  gameKey: string;
  /** For ordering: the latest games come first. */
  playedAt: string | null;
  /** Stint seconds in regulation, which should be 2400. */
  regulationSecs: number;
  complete: boolean;
}

/**
 * A team's games with stints, newest first, and whether each one's stints add
 * up to a full 40 minutes (within a minute). Incomplete games are left out of
 * profiles: a missing stint would read as the player being off.
 */
export function teamGames(stints: LineupStintRow[], teamId: string, playedAt: Map<string, string | null>): TeamGame[] {
  const secs = new Map<string, number>();
  for (const s of stints) {
    if (s.team_id !== teamId) continue;
    const reg = Math.max(0, Math.min(REGULATION_SECS, n0(s.end_game_secs)) - Math.min(REGULATION_SECS, n0(s.start_game_secs)));
    secs.set(s.game_key, (secs.get(s.game_key) ?? 0) + reg);
  }
  return Array.from(secs.entries())
    .map(([gameKey, regulationSecs]) => ({
      gameKey,
      playedAt: playedAt.get(gameKey) ?? null,
      regulationSecs,
      complete: Math.abs(regulationSecs - REGULATION_SECS) <= 60,
    }))
    .sort((a, b) => String(b.playedAt ?? "").localeCompare(String(a.playedAt ?? "")) || b.gameKey.localeCompare(a.gameKey));
}

/** The last `n` complete games. */
export function lastGames(games: TeamGame[], n: number): TeamGame[] {
  return games.filter((g) => g.complete).slice(0, Math.max(1, n));
}

/** Seconds of [start, end) that fall in [from, to). */
export function overlap(start: number, end: number, from: number, to: number): number {
  return Math.max(0, Math.min(end, to) - Math.max(start, from));
}

// ---------------------------------------------------------------------------
// Rotation profile

export interface RotationProfile {
  playerId: string;
  name: string;
  /** Games (of those looked at) the player was on court at all. */
  gamesPlayed: number;
  gamesLooked: number;
  /** Average minutes in the games they played (regulation only). */
  mpg: number;
  /** Per 1-minute slot: share of the slot on court, averaged over every game looked at. */
  slots: number[];
  /** Per slot: the same, over the games they played only. */
  slotsWhenPlaying: number[];
  /** Per slot: the share of games looked at in which they were on in that slot for 30s+. */
  slotGames: number[];
}

/**
 * Everyone who played for `teamId` in `games`: how much of each minute of the
 * game they're usually on court. A player who missed a game counts as off for
 * all of it in `slots`; `slotsWhenPlaying` leaves those games out, which is
 * what "when do I usually check in" wants.
 */
export function rotationProfile(stints: LineupStintRow[], teamId: string, games: string[]): RotationProfile[] {
  const wanted = new Set(games);
  type Acc = { name: string; onSecs: Map<string, number[]>; total: number };
  const acc = new Map<string, Acc>();
  for (const s of stints) {
    if (s.team_id !== teamId || !wanted.has(s.game_key)) continue;
    const ids = s.lineup_player_ids || [];
    const names = s.lineup_names || [];
    const start = Math.min(REGULATION_SECS, n0(s.start_game_secs));
    const end = Math.min(REGULATION_SECS, n0(s.end_game_secs));
    if (end <= start) continue;
    ids.forEach((id, i) => {
      if (!id) return;
      let a = acc.get(id);
      if (!a) acc.set(id, (a = { name: names[i] || "", onSecs: new Map(), total: 0 }));
      if (!a.name && names[i]) a.name = names[i];
      let perSlot = a.onSecs.get(s.game_key);
      if (!perSlot) a.onSecs.set(s.game_key, (perSlot = new Array(SLOTS).fill(0)));
      for (let k = Math.floor(start / SLOT_SECS); k < SLOTS && k * SLOT_SECS < end; k++) {
        perSlot[k] += overlap(start, end, k * SLOT_SECS, (k + 1) * SLOT_SECS);
      }
      a.total += end - start;
    });
  }
  const looked = games.length;
  return Array.from(acc.entries()).map(([playerId, a]) => {
    const played = a.onSecs.size;
    const slots = new Array(SLOTS).fill(0);
    const slotGames = new Array(SLOTS).fill(0);
    a.onSecs.forEach((perSlot) => {
      perSlot.forEach((secs, k) => {
        slots[k] += Math.min(1, secs / SLOT_SECS);
        if (secs >= MIN_PRESENCE_SECS) slotGames[k] += 1;
      });
    });
    return {
      playerId,
      name: a.name,
      gamesPlayed: played,
      gamesLooked: looked,
      mpg: played ? round(a.total / 60 / played) : 0,
      slots: slots.map((v) => round(looked ? v / looked : 0, 3)),
      slotsWhenPlaying: slots.map((v) => round(played ? v / played : 0, 3)),
      slotGames: slotGames.map((v) => round(looked ? v / looked : 0, 3)),
    };
  });
}

export interface UsualWindow {
  fromSlot: number;
  /** Inclusive. */
  toSlot: number;
  fromSec: number;
  toSec: number;
  label: string;
  /** Average on-court share over the window's slots. */
  share: number;
  /** True when the window starts at tip-off or a quarter start where they usually start, false for a check-in off the bench. */
  starts: boolean;
}

/**
 * The runs of slots a player is on court for at least `threshold` of the time,
 * split into pieces of at most `maxSlots` minutes (one stint card each).
 */
export function usualWindows(slots: number[], threshold = 0.5, maxSlots = MAX_WINDOW_SLOTS): UsualWindow[] {
  const out: UsualWindow[] = [];
  let k = 0;
  while (k < slots.length) {
    if (slots[k] < threshold) {
      k++;
      continue;
    }
    let end = k;
    while (end + 1 < slots.length && slots[end + 1] >= threshold && (end + 1) % (PERIOD_SECS / SLOT_SECS) !== 0) end++;
    // a run is cut at each quarter break: the bench resets there
    for (let a = k; a <= end; a += maxSlots) {
      const b = Math.min(end, a + maxSlots - 1);
      const part = slots.slice(a, b + 1);
      out.push({
        fromSlot: a,
        toSlot: b,
        fromSec: a * SLOT_SECS,
        toSec: (b + 1) * SLOT_SECS,
        label: windowLabel(a, b),
        share: round(part.reduce((x, y) => x + y, 0) / part.length, 2),
        starts: a % (PERIOD_SECS / SLOT_SECS) === 0,
      });
    }
    k = end + 1;
  }
  return out;
}

/**
 * The same minutes as a player would describe them: a single quieter minute inside a run is bridged
 * (when they're still on for 35%+ of it), and a lone minute on its own is dropped. Without this one
 * spell reads as three. Runs still break at quarters and are split evenly past `maxSlots`.
 */
export function usualSpells(slots: number[], threshold = 0.5, maxSlots = 6): UsualWindow[] {
  const perQ = PERIOD_SECS / SLOT_SECS;
  const on = slots.map((v) => v >= threshold);
  const filled = on.map((v, k) => v || (k % perQ !== 0 && k % perQ !== perQ - 1 && on[k - 1] && on[k + 1] && slots[k] >= 0.35));
  const out: UsualWindow[] = [];
  for (let k = 0; k < slots.length; k++) {
    if (!filled[k]) continue;
    let end = k;
    while (end + 1 < slots.length && filled[end + 1] && (end + 1) % perQ !== 0) end++;
    const len = end - k + 1;
    if (len >= 2) {
      const pieces = Math.ceil(len / maxSlots);
      for (let i = 0; i < pieces; i++) {
        const a = k + Math.round((i * len) / pieces);
        const b = k + Math.round(((i + 1) * len) / pieces) - 1;
        const part = slots.slice(a, b + 1);
        out.push({
          fromSlot: a, toSlot: b, fromSec: a * SLOT_SECS, toSec: (b + 1) * SLOT_SECS, label: windowLabel(a, b),
          share: round(part.reduce((x, y) => x + y, 0) / part.length, 2), starts: a % perQ === 0,
        });
      }
    }
    k = end;
  }
  return out;
}

/** Minutes two players would share the floor when both play: slot by slot, the two on-court shares multiplied. */
export function sharedMinutes(mine: number[], theirs: number[]): number {
  return round(mine.reduce((a, v, k) => a + v * (theirs[k] ?? 0), 0) * (SLOT_SECS / 60), 1);
}

/** Shots by zone, with share of attempts and FG%. */
export function shotZones(shots: ShotRow[]): Record<Zone, ZoneLine> {
  const zones = Object.fromEntries(ZONES.map((z) => [z, { fga: 0, fgm: 0, share: null, pct: null }])) as Record<Zone, ZoneLine>;
  for (const s of shots) {
    const z = shotZone(s);
    if (!z) continue;
    zones[z].fga += 1;
    if (s.success) zones[z].fgm += 1;
  }
  const total = ZONES.reduce((a, z) => a + zones[z].fga, 0);
  for (const z of ZONES) {
    zones[z].share = total ? round(zones[z].fga / total, 3) : null;
    zones[z].pct = pct(zones[z].fgm, zones[z].fga);
  }
  return zones;
}

// ---------------------------------------------------------------------------
// Which units are out there

export interface UnitMember {
  playerId: string;
  name: string;
}

export interface WindowUnit {
  key: string;
  members: UnitMember[];
  /** Seconds in the window over all games looked at. */
  secs: number;
  /** Share of all the window's time (games × window length). */
  timeShare: number;
  /** Games in which this exact five was on for 30s+ in the window. */
  games: number;
  /** Games in which this five or one sharing four of them was on for 30s+. */
  nearGames: number;
  /** games / games looked at. */
  confidence: number;
  nearConfidence: number;
}

export interface WindowPresence {
  playerId: string;
  name: string;
  /** Share of the window's time on court, over all games looked at. */
  share: number;
  /** Share of games on for 30s+ in the window. */
  gameShare: number;
}

/**
 * The five most likely to be out there: the five with the most time in the
 * window. At this level exact fives rarely repeat (bench minutes get shared
 * around), so this is the main prediction; `units` are the exact fives seen.
 */
export interface LikelyFive {
  key: string;
  members: WindowPresence[];
  /** Games in which these exact five were on together for 30s+ in the window. */
  games: number;
  /** Games in which at least four of them were on together for 30s+ in the window. */
  nearGames: number;
  confidence: number;
  nearConfidence: number;
}

export interface WindowRead {
  fromSec: number;
  toSec: number;
  gamesLooked: number;
  likely: LikelyFive | null;
  units: WindowUnit[];
  /** Everyone's share of the window, most first: the people who light up under the player's block. */
  presence: WindowPresence[];
  /** Players on for 70%+ of the window: the part of the unit that's settled even when the fifth man varies. */
  core: WindowPresence[];
  /** True when the likely five (or four of them) are out there together in at least 40% of games. */
  settled: boolean;
}

/** Games in which the unit `key` (exactly, or sharing `k` of five) was on for 30s+. */
function gamesWith(perGameUnits: Map<string, Map<string, number>>, key: string, k: number): number {
  let n = 0;
  perGameUnits.forEach((byUnit) => {
    let secs = 0;
    byUnit.forEach((v, other) => {
      if (k >= 5 ? other === key : sharesAtLeast(key, other, k)) secs += v;
    });
    if (secs >= MIN_PRESENCE_SECS) n++;
  });
  return n;
}

const unitOf = (s: LineupStintRow): UnitMember[] | null => {
  const ids = s.lineup_player_ids || [];
  if (ids.length !== 5 || ids.some((x) => !x)) return null;
  const names = s.lineup_names || [];
  return ids.map((id, i) => ({ playerId: id, name: names[i] || "" })).sort((a, b) => a.playerId.localeCompare(b.playerId));
};

/** Units that share at least `k` of their five players. */
export function sharesAtLeast(a: string, b: string, k = 4): boolean {
  const as = new Set(a.split("|"));
  let n = 0;
  for (const id of b.split("|")) if (as.has(id)) n++;
  return n >= k;
}

/** The opposing units on court in [fromSec, toSec), over `games`, most time first. */
export function lineupsInWindow(stints: LineupStintRow[], teamId: string, games: string[], fromSec: number, toSec: number): WindowRead {
  const wanted = new Set(games);
  const len = Math.max(1, toSec - fromSec);
  type U = { members: UnitMember[]; secs: number; perGame: Map<string, number> };
  const units = new Map<string, U>();
  const people = new Map<string, { name: string; secs: number; perGame: Map<string, number> }>();
  const perGameUnits = new Map<string, Map<string, number>>(); // game -> unit -> secs
  for (const s of stints) {
    if (s.team_id !== teamId || !wanted.has(s.game_key)) continue;
    const secs = overlap(n0(s.start_game_secs), n0(s.end_game_secs), fromSec, toSec);
    if (secs <= 0) continue;
    const members = unitOf(s);
    if (members) {
      const key = unitKey(members.map((m) => m.playerId));
      let u = units.get(key);
      if (!u) units.set(key, (u = { members, secs: 0, perGame: new Map() }));
      u.secs += secs;
      u.perGame.set(s.game_key, (u.perGame.get(s.game_key) ?? 0) + secs);
      let g = perGameUnits.get(s.game_key);
      if (!g) perGameUnits.set(s.game_key, (g = new Map()));
      g.set(key, (g.get(key) ?? 0) + secs);
    }
    (s.lineup_player_ids || []).forEach((id, i) => {
      if (!id) return;
      let p = people.get(id);
      if (!p) people.set(id, (p = { name: (s.lineup_names || [])[i] || "", secs: 0, perGame: new Map() }));
      p.secs += secs;
      p.perGame.set(s.game_key, (p.perGame.get(s.game_key) ?? 0) + secs);
    });
  }
  const looked = Math.max(1, games.length);
  const ranked: WindowUnit[] = Array.from(units.entries())
    .map(([key, u]) => {
      const exact = gamesWith(perGameUnits, key, 5);
      const near = gamesWith(perGameUnits, key, 4);
      return {
        key,
        members: u.members,
        secs: Math.round(u.secs),
        timeShare: round(u.secs / (len * looked), 3),
        games: exact,
        nearGames: near,
        confidence: round(exact / looked, 2),
        nearConfidence: round(near / looked, 2),
      };
    })
    .sort((a, b) => b.secs - a.secs || b.games - a.games);
  const presence: WindowPresence[] = Array.from(people.entries())
    .map(([playerId, p]) => ({
      playerId,
      name: p.name,
      share: round(p.secs / (len * looked), 2),
      gameShare: round(Array.from(p.perGame.values()).filter((v) => v >= MIN_PRESENCE_SECS).length / looked, 2),
    }))
    .sort((a, b) => b.share - a.share || b.gameShare - a.gameShare);
  // Candidates: the five with the most time, and the exact fives seen most. The likely five is the
  // one out there (or four of it) in the most games, then all five in the most, then the most time.
  let likely: LikelyFive | null = null;
  const byId = new Map(presence.map((p) => [p.playerId, p]));
  const candidates = new Set<string>();
  if (presence.length >= 5) candidates.add(unitKey(presence.slice(0, 5).map((m) => m.playerId)));
  ranked.slice(0, 5).forEach((u) => candidates.add(u.key));
  let best: { score: number[]; five: LikelyFive } | null = null;
  candidates.forEach((key) => {
    const ids = key.split("|");
    const members = ids.map((id) => byId.get(id)).filter((m): m is WindowPresence => !!m).sort((a, b) => b.share - a.share);
    if (members.length !== 5) return;
    const exact = gamesWith(perGameUnits, key, 5);
    const near = gamesWith(perGameUnits, key, 4);
    const score = [near, exact, members.reduce((a, m) => a + m.share, 0)];
    if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1] || (score[1] === best.score[1] && score[2] > best.score[2])))) {
      best = { score, five: { key, members, games: exact, nearGames: near, confidence: round(exact / looked, 2), nearConfidence: round(near / looked, 2) } };
    }
  });
  if (best) likely = (best as { five: LikelyFive }).five;
  return {
    fromSec,
    toSec,
    gamesLooked: games.length,
    likely,
    units: ranked,
    presence,
    core: presence.filter((p) => p.share >= 0.7),
    settled: !!likely && likely.nearConfidence >= SETTLED_GAME_SHARE,
  };
}

// ---------------------------------------------------------------------------
// Matchups

export interface MatchupInput {
  playerId: string;
  name: string;
  /** 1 Guard ... 3 Centre (prep/matchups.ts storedScale / readPosition), or null when unknown. */
  scale: number | null;
  /** Their share of the window, to break ties. */
  share: number;
}

export interface LikelyMatchup extends MatchupInput {
  /** How far apart the positions are on the 1-3 line (null when either is unknown). */
  gap: number | null;
}

/**
 * Who in the unit the player most likely guards: the closest position first,
 * then whoever plays more of the window. With no position for the player the
 * order is by window share alone and the result should be read as a guess.
 */
export function likelyMatchups(myScale: number | null, unit: MatchupInput[], max = 2): LikelyMatchup[] {
  return unit
    .map((p) => ({ ...p, gap: myScale != null && p.scale != null ? round(Math.abs(myScale - p.scale), 2) : null }))
    .sort((a, b) => (a.gap ?? 9) - (b.gap ?? 9) || b.share - a.share)
    .slice(0, max);
}

// ---------------------------------------------------------------------------
// How a unit defends

export type Zone = "rim" | "paint" | "mid" | "corner3" | "above3";
export const ZONES: Zone[] = ["rim", "paint", "mid", "corner3", "above3"];
export const ZONE_LABEL: Record<Zone, string> = {
  rim: "at the rim",
  paint: "in the paint away from the rim",
  mid: "from mid-range",
  corner3: "from the corner three",
  above3: "from above-the-break three",
};

// FIBA court, in metres. Checked on NBL D1 2026-27: with these, no two-pointer is more than 6.9 m
// from the nearer basket and 5 of 7,508 threes are inside 6.6 m.
const COURT_LENGTH = 28;
const COURT_WIDTH = 15;
const RIM_FROM_BASELINE = 1.575;
/** The restricted-area arc. */
const RIM_RADIUS = 1.25;
const LANE_DEPTH = 5.8;
const LANE_HALF_WIDTH = 2.45;
/** The three-point line runs straight this far from the baseline, 0.9 m in from the sideline. */
const CORNER_DEPTH = 3.0;
/** A corner three is also out by the sideline: this far or more from the court's long axis. */
const CORNER_MIN_FROM_MIDDLE = 5.5;

/** A shot's distance from the nearer basket, how far it is from the nearer baseline and from the long axis, in metres. */
export function shotGeometry(x: number, y: number): { dist: number; fromBaseline: number; fromMiddle: number } {
  const fromBaseline = (Math.min(x, 100 - x) / 100) * COURT_LENGTH;
  const fromMiddle = (Math.abs(y - 50) / 100) * COURT_WIDTH;
  return { dist: Math.hypot(fromBaseline - RIM_FROM_BASELINE, fromMiddle), fromBaseline, fromMiddle };
}

/**
 * A shot's zone from its court position: rim (restricted area), the rest of the paint, mid-range,
 * corner three, above-the-break three. The shot type (2pt/3pt) decides which side of the arc it
 * is, as the scorer called it. A shot with no position gets a zone only when it can't be wrong:
 * a dunk, layup or tip-in is "rim"; anything else is left out of the zone split.
 */
export function shotZone(s: Pick<ShotRow, "action_type" | "sub_type" | "x" | "y">): Zone | null {
  if (s.action_type !== "2pt" && s.action_type !== "3pt") return null;
  if (s.x == null || s.y == null) {
    return s.action_type === "2pt" && RIM.has(String(s.sub_type || "").toLowerCase()) ? "rim" : null;
  }
  const g = shotGeometry(s.x, s.y);
  if (s.action_type === "3pt") return g.fromBaseline <= CORNER_DEPTH && g.fromMiddle >= CORNER_MIN_FROM_MIDDLE ? "corner3" : "above3";
  if (g.dist <= RIM_RADIUS) return "rim";
  if (g.fromBaseline <= LANE_DEPTH && g.fromMiddle <= LANE_HALF_WIDTH) return "paint";
  return "mid";
}

const RIM = new Set(["layup", "drivinglayup", "reverselayup", "dunk", "alleyoop", "alleyoopdunk", "tipindunk", "tipinlayup", "eurostep"]);

export interface ZoneLine {
  fga: number;
  fgm: number;
  /** Share of all field-goal attempts. */
  share: number | null;
  pct: number | null;
}

export interface DefenseProfile {
  stints: number;
  games: number;
  secs: number;
  possessions: number;
  pointsAllowed: number;
  /** Points allowed per 100 possessions. */
  drtg: number | null;
  oppFga: number;
  oppEfg: number | null;
  oppFtRate: number | null;
  /** Share of the other side's misses they rebounded. */
  oppOrebPct: number | null;
  /** Turnovers forced per 100 possessions. */
  tovPct: number | null;
  zones: Record<Zone, ZoneLine>;
  sample: "ok" | "small" | "very small";
}

/** Possessions below which a unit's numbers are "very small" / "small" samples. */
export const VERY_SMALL_POSS = 30;
export const SMALL_POSS = 80;

const pct = (a: number, b: number) => (b > 0 ? round((100 * a) / b, 1) : null);

/**
 * Each shot's stint: the stint of the shooting team's opponent whose action
 * range holds it (and whose time does), else the one whose time holds it.
 */
export function shotsByStint(stints: LineupStintRow[], shots: ShotRow[], defendingTeamId: string): Map<string, ShotRow[]> {
  const byGame = new Map<string, LineupStintRow[]>();
  for (const s of stints) {
    if (s.team_id !== defendingTeamId) continue;
    let l = byGame.get(s.game_key);
    if (!l) byGame.set(s.game_key, (l = []));
    l.push(s);
  }
  const out = new Map<string, ShotRow[]>();
  for (const shot of shots) {
    if (!shot.team_id || shot.team_id === defendingTeamId) continue;
    const list = byGame.get(shot.game_key);
    if (!list) continue;
    const t = elapsedSecs(shot.period, shot.clock);
    const inTime = (s: LineupStintRow) => t != null && t >= n0(s.start_game_secs) && t <= n0(s.end_game_secs);
    const byAction = list.filter(
      (s) => s.start_action != null && s.end_action != null && shot.action_number >= s.start_action && shot.action_number <= s.end_action,
    );
    const hit = byAction.find(inTime) ?? (t == null ? byAction[0] : undefined) ?? list.find((s) => inTime(s) && n0(s.seconds_played) > 0);
    if (!hit) continue;
    let l = out.get(hit.id);
    if (!l) out.set(hit.id, (l = []));
    l.push(shot);
  }
  return out;
}

/** What a set of stints gave up, with its shots by zone. */
export function defenseProfile(stints: LineupStintRow[], shotsFor: Map<string, ShotRow[]>): DefenseProfile {
  let secs = 0, poss = 0, pts = 0, f2m = 0, f2a = 0, f3m = 0, f3a = 0, fta = 0, oreb = 0, dreb = 0, tov = 0;
  const games = new Set<string>();
  const zones = Object.fromEntries(ZONES.map((z) => [z, { fga: 0, fgm: 0, share: null, pct: null }])) as Record<Zone, ZoneLine>;
  for (const s of stints) {
    secs += n0(s.seconds_played);
    poss += n0(s.possessions_against);
    pts += n0(s.points_against);
    f2m += n0(s.opp_fg2_made);
    f2a += n0(s.opp_fg2_attempted);
    f3m += n0(s.opp_fg3_made);
    f3a += n0(s.opp_fg3_attempted);
    fta += n0(s.opp_ft_attempted);
    oreb += n0(s.opp_oreb);
    dreb += n0(s.dreb);
    tov += n0(s.opp_turnovers);
    games.add(s.game_key);
    for (const shot of shotsFor.get(s.id) || []) {
      const z = shotZone(shot);
      if (!z) continue;
      zones[z].fga += 1;
      if (shot.success) zones[z].fgm += 1;
    }
  }
  const zoned = ZONES.reduce((a, z) => a + zones[z].fga, 0);
  for (const z of ZONES) {
    zones[z].share = zoned ? round(zones[z].fga / zoned, 3) : null;
    zones[z].pct = pct(zones[z].fgm, zones[z].fga);
  }
  const fga = f2a + f3a;
  return {
    stints: stints.length,
    games: games.size,
    secs,
    possessions: poss,
    pointsAllowed: pts,
    drtg: poss ? round((100 * pts) / poss, 1) : null,
    oppFga: fga,
    oppEfg: pct(f2m + f3m + 0.5 * f3m, fga),
    oppFtRate: pct(fta, fga),
    oppOrebPct: pct(oreb, oreb + dreb),
    tovPct: pct(tov, poss),
    zones,
    sample: poss < VERY_SMALL_POSS ? "very small" : poss < SMALL_POSS ? "small" : "ok",
  };
}

/** The stints of one exact unit, or of every unit sharing four of its five. */
export function stintsOfUnit(stints: LineupStintRow[], teamId: string, games: string[], key: string, near = false): LineupStintRow[] {
  const wanted = new Set(games);
  return stints.filter((s) => {
    if (s.team_id !== teamId || !wanted.has(s.game_key)) return false;
    const m = unitOf(s);
    if (!m) return false;
    const k = unitKey(m.map((x) => x.playerId));
    return near ? sharesAtLeast(key, k) : k === key;
  });
}

// ---------------------------------------------------------------------------
// Notes

export interface TacticalNote {
  /** "attack": a weakness to go at; "respect": a strength to avoid or prepare for. */
  kind: "attack" | "respect";
  text: string;
  /** The numbers behind it, unit then comparison, for the card. */
  unit: number;
  team: number | null;
  league: number | null;
  weight: number;
}

/**
 * Plain-language notes from a unit's profile against the team's other units
 * (the same games) and the league. Each note needs enough attempts behind it;
 * the strongest few come first.
 */
export function tacticalNotes(unit: DefenseProfile, team: DefenseProfile, league: DefenseProfile | null, max = 4): TacticalNote[] {
  const out: TacticalNote[] = [];
  const cmp = (u: number | null, t: number | null) => (u == null || t == null ? null : u - t);
  // A note needs the league to agree: a unit worse than its own team but still better than the
  // league isn't a weakness to attack (and the other way round). `up` is true when a higher number
  // helps the attacking side.
  const push = (kind: TacticalNote["kind"], text: string, u: number, t: number | null, l: number | null, weight: number, up: boolean) => {
    if (l != null) {
      const attackerSide = up ? u >= l : u <= l;
      if ((kind === "attack") !== attackerSide) return;
    }
    out.push({ kind, text, unit: u, team: t, league: l, weight });
  };
  const lg = (v: number | null | undefined) => (v == null ? "" : `, league ${v}`);

  // overall
  const d = cmp(unit.drtg, team.drtg);
  if (unit.drtg != null && d != null && unit.possessions >= VERY_SMALL_POSS && Math.abs(d) >= 8) {
    push(
      d > 0 ? "attack" : "respect",
      d > 0
        ? `Leaky unit: gives up ${unit.drtg} points per 100 possessions (team ${team.drtg}${lg(league?.drtg)}).`
        : `Their best defensive group: ${unit.drtg} points per 100 possessions (team ${team.drtg}${lg(league?.drtg)}).`,
      unit.drtg, team.drtg, league?.drtg ?? null, Math.abs(d) / 8, true,
    );
  }
  // zones
  for (const z of ZONES) {
    const u = unit.zones[z], t = team.zones[z], l = league?.zones[z];
    if (u.fga < 12 || u.share == null || t.share == null) continue;
    const ds = (u.share - t.share) * 100;
    const dp = cmp(u.pct, t.pct);
    if (dp != null && u.pct != null && Math.abs(dp) >= 7) {
      push(
        dp > 0 ? "attack" : "respect",
        dp > 0
          ? `Gives up ${u.pct}% ${ZONE_LABEL[z]} (${u.fgm}/${u.fga}; team ${t.pct}%${lg(l?.pct)}%).`
          : `Tough ${ZONE_LABEL[z]}: opponents shoot ${u.pct}% (${u.fgm}/${u.fga}; team ${t.pct}%${lg(l?.pct)}%).`,
        u.pct, t.pct, l?.pct ?? null, Math.abs(dp) / 7 * Math.min(1, u.fga / 25), true,
      );
    } else if (Math.abs(ds) >= 6) {
      push(
        ds > 0 ? "attack" : "respect",
        ds > 0
          ? `More shots against them come ${ZONE_LABEL[z]}: ${Math.round(u.share * 100)}% (team ${Math.round(t.share * 100)}%).`
          : `Fewer shots against them come ${ZONE_LABEL[z]}: ${Math.round(u.share * 100)}% (team ${Math.round(t.share * 100)}%).`,
        round(u.share * 100), round(t.share * 100), l?.share != null ? round(l.share * 100) : null, Math.abs(ds) / 6 * Math.min(1, u.fga / 25), true,
      );
    }
  }
  // boards
  const ro = cmp(unit.oppOrebPct, team.oppOrebPct);
  if (unit.oppOrebPct != null && ro != null && Math.abs(ro) >= 5 && unit.oppFga >= 20) {
    push(
      ro > 0 ? "attack" : "respect",
      ro > 0
        ? `Concedes offensive boards: opponents get ${unit.oppOrebPct}% of their misses back (team ${team.oppOrebPct}%${lg(league?.oppOrebPct)}%). Crash.`
        : `Rebounds well: opponents get only ${unit.oppOrebPct}% of their misses back (team ${team.oppOrebPct}%${lg(league?.oppOrebPct)}%).`,
      unit.oppOrebPct, team.oppOrebPct, league?.oppOrebPct ?? null, Math.abs(ro) / 5, true,
    );
  }
  // turnovers
  const rt = cmp(unit.tovPct, team.tovPct);
  if (unit.tovPct != null && rt != null && Math.abs(rt) >= 4 && unit.possessions >= VERY_SMALL_POSS) {
    push(
      rt > 0 ? "respect" : "attack",
      rt > 0
        ? `Forces turnovers: ${unit.tovPct} per 100 possessions (team ${team.tovPct}${lg(league?.tovPct)}). Value the ball.`
        : `Doesn't force many turnovers: ${unit.tovPct} per 100 possessions (team ${team.tovPct}${lg(league?.tovPct)}). Be patient.`,
      unit.tovPct, team.tovPct, league?.tovPct ?? null, Math.abs(rt) / 4, false,
    );
  }
  // fouls
  const rf = cmp(unit.oppFtRate, team.oppFtRate);
  if (unit.oppFtRate != null && rf != null && rf >= 8 && unit.oppFga >= 20) {
    push("attack", `Fouls: ${unit.oppFtRate} free throws per 100 shots (team ${team.oppFtRate}). Get downhill.`, unit.oppFtRate, team.oppFtRate, league?.oppFtRate ?? null, rf / 8, true);
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, max);
}

/** A line saying how much to trust a unit's numbers. */
export function sampleNote(p: DefenseProfile): string {
  const mins = Math.round(p.secs / 60);
  const base = `${mins} min, ${p.possessions} possessions over ${p.games} game${p.games === 1 ? "" : "s"}`;
  if (p.sample === "very small") return `${base}. Very small sample: treat as a hint only.`;
  if (p.sample === "small") return `${base}. Small sample.`;
  return `${base}.`;
}
