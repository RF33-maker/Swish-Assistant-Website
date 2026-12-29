/**
 * Swish+ Pro for players: the individual scouting report, put together from
 * the player's card, the opponent's cards and the league's regulars. Pure; the
 * database side is playerReport.ts, the rules are matchups.ts.
 */

import type { PlayerBaseline, PrepNote } from "./playerScout";
import { cleanTip } from "./prepTips";
import type { PlayerPlan } from "./playerPlan";
import {
  availabilityNote,
  playerCues,
  rankMatchups,
  matchupPoints,
  sampleNote,
  scoutCard,
  SMALL_SAMPLE_GAMES,
  type MatchupCandidate,
  type MatchupPoint,
  type PlayerCard,
  type PlayerCue,
  type PositionRead,
} from "./matchups";

export interface ReportPlayerLine {
  gp: number;
  mpg: number | null;
  ppg: number;
  rebPg: number;
  astPg: number;
  stlPg: number;
  blkPg: number;
  tovPg: number;
  foulsPg: number;
  fgPct: number | null;
  threePct: number | null;
  threePaPg: number;
  ftaPg: number;
}

export interface ReportMatchup {
  playerId: string;
  name: string;
  shirt: string | null;
  position: PositionRead;
  line: ReportPlayerLine;
  /** "9 games" / "3 games · small sample". */
  sample: string;
  /** Null when they played every one of the opponent's last few games. */
  availability: string | null;
  fit: number;
  why: string;
  /** Your strength against their weakness. */
  edges: MatchupPoint[];
  /** Their strength against your weakness. */
  risks: MatchupPoint[];
  /** Their own top notes, as in the team report. */
  strengths: PrepNote[];
  weaknesses: PrepNote[];
}

export interface PlayerScoutReport {
  version: 1;
  player: { playerId: string; name: string; position: PositionRead | null; line: ReportPlayerLine; sample: string; strengths: PrepNote[]; weaknesses: PrepNote[] };
  fixture: { gameKey: string; leagueId: string; opponent: string; teamName: string; home: boolean; matchtime: string; competition: string | null };
  matchups: ReportMatchup[];
  cues: PlayerCue[];
  cuesBy: "phrasebook" | "ai";
  /** What every "more than X% of league regulars" is measured against. */
  comparedWith: string | null;
  /** How positions were read, for the footnote. */
  positionsNote: string;
  /** The four-part plan (playerPlan.ts). Reports sent before it existed don't have one. */
  plan?: PlayerPlan | null;
  /** Why there's no matchup list, when there isn't one. */
  empty: string | null;
  builtAt: string;
}

const lineOf = (c: PlayerCard): ReportPlayerLine => ({
  gp: c.gp, mpg: c.mpg, ppg: c.ppg, rebPg: c.rebPg, astPg: c.astPg, stlPg: c.stlPg, blkPg: c.blkPg, tovPg: c.tovPg,
  foulsPg: c.foulsPg, fgPct: c.fgPct, threePct: c.threeAttempts >= 10 ? c.threePct : null, threePaPg: c.threePaPg, ftaPg: c.ftaPg,
});

export const POSITIONS_NOTE =
  "Positions come from the player's profile where it has one. Anywhere else they are a likely position, worked out from assists, three-point share, rebounds and blocks against the league's regulars (and height where we have it); they are not saved to anyone's profile.";

export function assemblePlayerReport(input: {
  me: { playerId: string; name: string; card: PlayerCard | null; position: PositionRead | null; scale?: number; rotationMins?: number | null };
  fixture: PlayerScoutReport["fixture"];
  opponents: MatchupCandidate[];
  baseline: PlayerBaseline | null;
  comparedWith: string | null;
  now?: Date;
}): PlayerScoutReport {
  const { me, fixture, baseline } = input;
  const base = {
    version: 1 as const,
    fixture,
    cuesBy: "phrasebook" as const,
    comparedWith: baseline && baseline.regulars ? input.comparedWith : null,
    positionsNote: POSITIONS_NOTE,
    builtAt: (input.now ?? new Date()).toISOString(),
  };
  const meScout = me.card ? scoutCard(me.card, baseline) : { strengths: [], weaknesses: [] };
  const player = {
    playerId: me.playerId,
    name: me.name,
    position: me.position,
    line: me.card ? lineOf(me.card) : lineOf({ gp: 0, mpg: null, ppg: 0, rebPg: 0, astPg: 0, stlPg: 0, blkPg: 0, tovPg: 0, foulsPg: 0, fgPct: null, threePct: null, threePaPg: 0, ftaPg: 0, threeAttempts: 0 } as PlayerCard),
    sample: me.card ? sampleNote(me.card) : "No games yet",
    ...meScout,
  };
  if (!me.card || me.card.gp < 2) {
    return { ...base, player, matchups: [], cues: [], empty: "You need two games in this competition before we can match you up." };
  }
  if (!me.position) {
    return { ...base, player, matchups: [], cues: [], empty: "We couldn't place your position yet." };
  }
  if (!input.opponents.length) {
    return { ...base, player, matchups: [], cues: [], empty: "There are no recorded games for the opponent in this competition yet." };
  }
  const ranked = rankMatchups({ position: me.position, mpg: me.card.mpg, scale: me.scale, rotationMins: me.rotationMins }, input.opponents);
  const matchups: ReportMatchup[] = ranked.map((o) => {
    const scout = scoutCard(o.card, baseline);
    const points = matchupPoints(me.card!, o.card, baseline);
    return {
      playerId: o.playerId,
      name: o.name,
      shirt: o.shirt,
      position: o.position,
      line: lineOf(o.card),
      sample: sampleNote(o.card),
      availability: availabilityNote(o.recent),
      fit: o.fit,
      why: o.why,
      edges: points.edges,
      risks: points.risks,
      strengths: scout.strengths,
      weaknesses: scout.weaknesses,
    };
  });
  const cues = playerCues(matchups.map((m) => ({ playerId: m.playerId, edges: m.edges, risks: m.risks, scout: { strengths: m.strengths, weaknesses: m.weaknesses } })));
  return {
    ...base,
    player,
    matchups,
    cues,
    empty: matchups.length ? null : "None of the opponent's regulars have played enough recently to match you up.",
  };
}

/** Every number the report quotes is from these many games or more; under SMALL_SAMPLE_GAMES it says so. */
export { SMALL_SAMPLE_GAMES };

/** Pure: the model's wording in place of the phrasebook's, cue by cue, where it passes. */
export function applyAiCues(report: PlayerScoutReport, ai: Array<{ key: string; text: string }> | undefined): PlayerScoutReport {
  if (!Array.isArray(ai)) return report;
  const names = Array.from(new Set(
    [report.player.name, ...report.matchups.map((m) => m.name)].flatMap((n) => n.toLowerCase().split(/[\s.]+/)).filter((w) => w.length >= 3),
  ));
  const used = new Set<string>();
  let changed = 0;
  const cues = report.cues.map((c) => {
    const mine = ai.find((x) => x?.key === c.key);
    const t = mine ? cleanTip(mine.text, names) : null;
    if (!t || used.has(t.toLowerCase())) {
      used.add(c.text.toLowerCase());
      return c;
    }
    used.add(t.toLowerCase());
    changed++;
    return { ...c, text: t };
  });
  return changed ? { ...report, cues, cuesBy: "ai" } : report;
}
