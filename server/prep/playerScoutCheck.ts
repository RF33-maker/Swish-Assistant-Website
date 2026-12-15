/**
 * Swish+ Pro for players: after the game, how the individual scouting report
 * read. Pure, so it can be tested on its own; scripts/export-player-scouts.ts
 * writes it into the Obsidian vault next to the coaches' Scouting Lab.
 *
 * Two questions, both from the final box score:
 *   1. Matchups: did the players we named play (and how much)?
 *   2. Points: did each edge and risk show up? A side "showed" when the game
 *      number was on the scouted side of its season number: a high trait at
 *      80%+ of the season figure, a low one at no more than 120% of it. Both
 *      sides showing means the point held.
 *
 * This says whether the read was right, not whether the player used it or
 * whether it decided anything (the Scouting Lab's caution applies: one game
 * is noise, look at the counts across many).
 */

import { EDGES, RISKS, type MatchupPoint } from "./matchups";
import type { BoxLine } from "./playerScout";
import { minutesOf } from "./playerScout";
import type { PlayerScoutReport } from "./playerReportRules";

const n0 = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** One game's number for a metric, or null when it can't be judged (too few shots). */
export function gameValue(metric: string, l: BoxLine): number | null {
  switch (metric) {
    case "ftaPg": return n0(l.sfreethrowsattempted);
    case "foulsPg": return n0(l.sfoulspersonal);
    case "orebPg": return n0(l.sreboundsoffensive);
    case "rebPg": return n0(l.sreboundstotal);
    case "stlPg": return n0(l.ssteals);
    case "tovPg": return n0(l.sturnovers);
    case "blkPg": return n0(l.sblocks);
    case "ppg": return n0(l.spoints);
    case "twoPct": return n0(l.stwopointersattempted) >= 3 ? (n0(l.stwopointersmade) / n0(l.stwopointersattempted)) * 100 : null;
    case "threePct": return n0(l.sthreepointersattempted) >= 3 ? (n0(l.sthreepointersmade) / n0(l.sthreepointersattempted)) * 100 : null;
    default: return null;
  }
}

const RULES = new Map([...EDGES, ...RISKS].map((r) => [r.key, r]));

export type SideCheck = { game: number | null; season: number; showed: boolean | null };
export interface PointCheck {
  key: string;
  label: string;
  kind: "edge" | "risk";
  you: SideCheck;
  them: SideCheck;
  /** Both sides showed: true; either didn't: false; can't tell: null. */
  held: boolean | null;
}

function side(is: "high" | "low", season: number, game: number | null): SideCheck {
  if (game == null) return { game, season, showed: null };
  const showed = is === "high" ? game >= season * 0.8 : game <= season * 1.2;
  return { game: Math.round(game * 10) / 10, season, showed };
}

export function checkPoint(p: MatchupPoint, you: BoxLine | null, them: BoxLine | null): PointCheck {
  const rule = RULES.get(p.key);
  const kind = p.key.startsWith("risk:") ? "risk" : "edge";
  const y = rule && you ? side(rule.youIs, p.you.n, gameValue(p.you.metric, you)) : { game: null, season: p.you.n, showed: null };
  const t = rule && them ? side(rule.themIs, p.them.n, gameValue(p.them.metric, them)) : { game: null, season: p.them.n, showed: null };
  const held = y.showed == null || t.showed == null ? null : y.showed && t.showed;
  return { key: p.key, label: p.label, kind, you: y, them: t, held };
}

export interface MatchupCheck {
  playerId: string;
  name: string;
  played: boolean;
  minutes: number | null;
  points: PointCheck[];
}

export interface ReportCheck {
  /** Whether the player themself played. */
  youPlayed: boolean;
  youMinutes: number | null;
  matchups: MatchupCheck[];
  /** Named matchups who played 10+ minutes (or any, without minutes), of those named. */
  matchupsPlayed: { played: number; of: number };
  pointsHeld: { held: number; judged: number };
}

const played = (l: BoxLine | null | undefined) => !!l && (minutesOf(l.sminutes) > 0 || n0(l.spoints) + n0(l.sfieldgoalsattempted) + n0(l.sreboundstotal) + n0(l.sfoulspersonal) > 0);

/** `lines` is the game's box score; `mine` the player's own ids (a claim can have several rows). */
export function checkReport(report: PlayerScoutReport, lines: BoxLine[], mine: Set<string>): ReportCheck {
  const you = lines.find((l) => l.player_id && mine.has(l.player_id)) ?? null;
  const youPlayed = played(you);
  const anyMinutes = lines.some((l) => minutesOf(l.sminutes) > 0);
  const matchups = report.matchups.map((m): MatchupCheck => {
    const them = lines.find((l) => l.player_id === m.playerId) ?? null;
    const p = played(them);
    return {
      playerId: m.playerId,
      name: m.name,
      played: p,
      minutes: them && anyMinutes ? Math.round(minutesOf(them.sminutes)) : null,
      points: [...m.edges, ...m.risks].map((pt) => checkPoint(pt, youPlayed ? you : null, p ? them : null)),
    };
  });
  const real = matchups.filter((m) => m.played && (m.minutes == null || m.minutes >= 10)).length;
  const judged = matchups.flatMap((m) => m.points).filter((p) => p.held != null);
  return {
    youPlayed,
    youMinutes: you && anyMinutes ? Math.round(minutesOf(you.sminutes)) : null,
    matchups,
    matchupsPlayed: { played: real, of: matchups.length },
    pointsHeld: { held: judged.filter((p) => p.held).length, judged: judged.length },
  };
}
