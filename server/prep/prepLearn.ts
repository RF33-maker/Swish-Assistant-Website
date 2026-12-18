import { playerNameKey } from "@shared/playerNameKey";
import type { PrepNote } from "./playerScout";
import type { PrepTip } from "./prepTips";

/**
 * Swish+ Pro for players: learning from the Wednesday prep.
 *
 *   - After the game: each of the opponent's top five, their line in that game,
 *     and every strength and weakness the prep named checked against it ("1 of 6
 *     from three, down on their 42%"). It says whether the read held and whether
 *     the game went the way the cues aimed, and it's what later weeks learn from.
 *   - Votes: players mark cues Useful or Not for me (prep_tip_feedback), and
 *     feedbackSummary counts them by what each cue answered.
 *
 * Pure, so it can be tested on its own; prepLearnRoutes.ts reads the database.
 */

/** A box score row for the game, as player_stats has it. */
export interface GameRow {
  full_name: string | null;
  shirtnumber: string | number | null;
  team_name: string | null;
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
}

export interface GameLine {
  min: number;
  pts: number; reb: number; oreb: number; ast: number; stl: number; blk: number; tov: number; pf: number;
  fgm: number; fga: number; twom: number; twoa: number; threem: number; threea: number; ftm: number; fta: number;
}

/** How one strength or weakness from the prep looked in the game. */
export interface NoteCheck {
  key: string;
  side: "strength" | "weakness";
  /** The game's number, ready to read: "1 of 6", "5 turnovers". */
  game: string;
  /** Up or down on their season number, or about the same; null when there's too little to say (2 of 2 from three). */
  trend: "up" | "down" | "same" | null;
  /** Whether that went your team's way (fewer points, more turnovers...). Null for "same" or no trend. */
  yourWay: boolean | null;
}

export interface AfterPlayer {
  name: string;
  played: boolean;
  line: GameLine | null;
  checks: NoteCheck[];
}

const n0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

function minutesOf(s: string | null): number {
  if (!s) return 0;
  const [m, sec] = String(s).split(":");
  return n0(Number(m)) + n0(Number(sec)) / 60;
}

export function lineOf(rows: GameRow[]): GameLine {
  const l: GameLine = { min: 0, pts: 0, reb: 0, oreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0, fgm: 0, fga: 0, twom: 0, twoa: 0, threem: 0, threea: 0, ftm: 0, fta: 0 };
  for (const r of rows) {
    l.min += minutesOf(r.sminutes);
    l.pts += n0(r.spoints); l.reb += n0(r.sreboundstotal); l.oreb += n0(r.sreboundsoffensive); l.ast += n0(r.sassists);
    l.stl += n0(r.ssteals); l.blk += n0(r.sblocks); l.tov += n0(r.sturnovers); l.pf += n0(r.sfoulspersonal);
    l.fgm += n0(r.sfieldgoalsmade); l.fga += n0(r.sfieldgoalsattempted);
    l.twom += n0(r.stwopointersmade); l.twoa += n0(r.stwopointersattempted);
    l.threem += n0(r.sthreepointersmade); l.threea += n0(r.sthreepointersattempted);
    l.ftm += n0(r.sfreethrowsmade); l.fta += n0(r.sfreethrowsattempted);
  }
  l.min = Math.round(l.min);
  return l;
}

/**
 * The box score rows that are this player: same name key (the feed's own spellings
 * of one person fold together), else the same shirt when the name is missing or
 * spelled in a way the key doesn't catch.
 */
export function rowsFor(player: { name: string; shirt: string | null }, rows: GameRow[]): GameRow[] {
  const key = playerNameKey(player.name);
  const byName = rows.filter((r) => playerNameKey(r.full_name) === key);
  if (byName.length) return byName;
  if (player.shirt == null) return [];
  const byShirt = rows.filter((r) => r.shirtnumber != null && String(r.shirtnumber) === String(player.shirt));
  // Only when the shirt points at one person.
  return new Set(byShirt.map((r) => playerNameKey(r.full_name))).size === 1 ? byShirt : [];
}

type Stat = {
  /** The game's number on the same scale as the note's season number. */
  value: (l: GameLine) => number | null;
  game: (l: GameLine) => string;
  /** Higher is better for the opponent ("up"), or worse ("down"); null when neither (a non-shooter's threes). */
  good: "up" | "down" | null;
  /** How far from the season number still counts as "about the same". */
  near: (season: number) => number;
};

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const ofPct = (made: number, att: number, min: number) => (att >= min ? (made / att) * 100 : null);
const count = (season: number) => Math.max(0.75, season * 0.15);
const PCT_NEAR = () => 5;

const STATS: Record<string, Stat> = {
  ppg: { value: (l) => l.pts, game: (l) => plural(l.pts, "point"), good: "up", near: count },
  threePct: { value: (l) => ofPct(l.threem, l.threea, 3), game: (l) => `${l.threem} of ${l.threea} from three`, good: "up", near: PCT_NEAR },
  threePaPg: { value: (l) => l.threea, game: (l) => `${plural(l.threea, "three")} taken`, good: "up", near: count },
  noThrees: { value: (l) => l.threea, game: (l) => `${plural(l.threea, "three")} taken`, good: null, near: count },
  twoPct: { value: (l) => ofPct(l.twom, l.twoa, 3), game: (l) => `${l.twom} of ${l.twoa} on twos`, good: "up", near: PCT_NEAR },
  fgPct: { value: (l) => ofPct(l.fgm, l.fga, 5), game: (l) => `${l.fgm} of ${l.fga} from the field`, good: "up", near: PCT_NEAR },
  ftaPg: { value: (l) => l.fta, game: (l) => plural(l.fta, "free throw"), good: "up", near: count },
  ftPct: { value: (l) => ofPct(l.ftm, l.fta, 3), game: (l) => `${l.ftm} of ${l.fta} free throws`, good: "up", near: PCT_NEAR },
  orebPg: { value: (l) => l.oreb, game: (l) => plural(l.oreb, "offensive rebound"), good: "up", near: count },
  rebPg: { value: (l) => l.reb, game: (l) => plural(l.reb, "rebound"), good: "up", near: count },
  astPg: { value: (l) => l.ast, game: (l) => plural(l.ast, "assist"), good: "up", near: count },
  stlPg: { value: (l) => l.stl, game: (l) => plural(l.stl, "steal"), good: "up", near: count },
  blkPg: { value: (l) => l.blk, game: (l) => plural(l.blk, "block"), good: "up", near: count },
  tovPg: { value: (l) => l.tov, game: (l) => plural(l.tov, "turnover"), good: "down", near: count },
  foulsPg: { value: (l) => l.pf, game: (l) => plural(l.pf, "foul"), good: "down", near: count },
  foulTrouble: { value: (l) => l.pf, game: (l) => plural(l.pf, "foul"), good: "down", near: count },
};

/** One note against the game. Notes with no number of their own (who sets up their shots) aren't checked. */
export function checkNote(note: PrepNote, side: NoteCheck["side"], line: GameLine): NoteCheck | null {
  const stat = STATS[note.key];
  if (!stat) return null;
  const game = stat.game(line);
  const value = stat.value(line);
  const season = note.n;
  if (value == null || season == null) return { key: note.key, side, game, trend: null, yourWay: null };
  const diff = value - season;
  const trend: NoteCheck["trend"] = Math.abs(diff) <= stat.near(season) ? "same" : diff > 0 ? "up" : "down";
  const yourWay = trend === "same" || !stat.good ? null : (stat.good === "up") === (trend === "down");
  return { key: note.key, side, game, trend, yourWay };
}

/** The prep's top five against the game's box score (the opponent's rows only). */
export function afterGame(players: Array<{ name: string; shirt: string | null; strengths: PrepNote[]; weaknesses: PrepNote[] }>, rows: GameRow[]): AfterPlayer[] {
  return players.map((p) => {
    const mine = rowsFor(p, rows);
    const line = mine.length ? lineOf(mine) : null;
    const played = !!line && (line.min > 0 || line.pts + line.reb + line.ast + line.fga + line.fta + line.tov + line.pf > 0);
    if (!line || !played) return { name: p.name, played: false, line: null, checks: [] };
    const checks = [
      ...p.strengths.map((n) => checkNote(n, "strength", line)),
      ...p.weaknesses.map((n) => checkNote(n, "weakness", line)),
    ].filter((c): c is NoteCheck => !!c);
    return { name: p.name, played: true, line, checks };
  });
}

// ---------------------------------------------------------------------------
// Votes

/** What a vote is on: a cue in a prep item, found by who it's about and its key. */
export function findTip(
  body: { players?: Array<{ name: string; tips?: Array<PrepTip | string> }>; teamTips?: Array<PrepTip | string> } | null,
  subject: string,
  tipKey: string,
): PrepTip | null {
  if (!body || !tipKey) return null;
  const list = subject === "team" ? body.teamTips : body.players?.find((p) => p?.name === subject)?.tips;
  const hit = (list ?? []).find((t) => typeof t === "object" && t?.key === tipKey);
  return hit && typeof hit === "object" ? hit : null;
}

export interface FeedbackRow {
  tip_key: string;
  tips_by: string;
  vote: number;
}

export interface FeedbackCount {
  key: string;
  useful: number;
  notForMe: number;
}

/** Votes counted by what each cue answered ("s:threePct" and "w:threePct" stay apart) and by who wrote it, most voted first. */
export function feedbackSummary(rows: FeedbackRow[]): { byKey: FeedbackCount[]; byWriter: Record<string, { useful: number; notForMe: number }> } {
  const byKey = new Map<string, FeedbackCount>();
  const byWriter: Record<string, { useful: number; notForMe: number }> = {};
  for (const r of rows) {
    const k = byKey.get(r.tip_key) ?? { key: r.tip_key, useful: 0, notForMe: 0 };
    const w = (byWriter[r.tips_by] ??= { useful: 0, notForMe: 0 });
    if (r.vote > 0) { k.useful++; w.useful++; } else { k.notForMe++; w.notForMe++; }
    byKey.set(r.tip_key, k);
  }
  return { byKey: Array.from(byKey.values()).sort((a, b) => b.useful + b.notForMe - (a.useful + a.notForMe) || a.key.localeCompare(b.key)), byWriter };
}
