import { clubDisplayName } from "@shared/teamIdentity";
import type { InboxItemInput } from "../inbox";
import type { PrepPlayer, PrepReport } from "./prepRules";

/**
 * Swish+ Pro for players: the Wednesday prep, as an item in the player's inbox
 * in the app (server/inbox.ts). It keeps the opponent's top five as they were
 * that week, each with their numbers, strengths and weaknesses; the item links
 * to /prep for the latest full report.
 *
 * Pure, so it can be tested on its own.
 */

/** Wednesday's run covers the team's next game in the coming week. */
export const SEND_WINDOW_DAYS = 7;

/** What a prep item carries (inbox_items.body), read by client/src/pages/inbox.tsx. */
export interface PrepInboxBody {
  gameKey: string;
  leagueId: string;
  opponent: string;
  teamName: string | null;
  home: boolean;
  /** UK wall-clock stored as +00. */
  matchtime: string;
  competition: string | null;
  record: string;
  gamesAnalysed: number;
  dataThrough: string | null;
  comparedWith: string | null;
  players: PrepPlayer[];
  /** "What you can do" against the team; each player's are in players[].tips. */
  teamTips: PrepReport["teamTips"];
  tipsBy: PrepReport["tipsBy"];
}

/** matchtime is UK wall-clock stored as +00, so it is read in UTC. */
export function weekdayOf(matchtime: string): string {
  return new Date(matchtime).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}

/** "Gloucester City Kings'" / "Manchester Magic's". */
export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

export function prepInboxItem(input: {
  fixture: { gameKey: string; leagueId: string; opponent: string; teamName: string | null; home: boolean; matchtime: string; competition: string | null };
  report: PrepReport;
}): InboxItemInput {
  const { fixture: f, report: r } = input;
  const opponent = clubDisplayName(f.opponent);
  const body: PrepInboxBody = {
    gameKey: f.gameKey,
    leagueId: f.leagueId,
    opponent: f.opponent,
    teamName: f.teamName,
    home: f.home,
    matchtime: f.matchtime,
    competition: f.competition,
    record: r.record,
    gamesAnalysed: r.gamesAnalysed,
    dataThrough: r.dataThrough,
    comparedWith: r.comparedWith,
    players: r.players,
    teamTips: r.teamTips,
    tipsBy: r.tipsBy,
  };
  return {
    kind: "prep",
    title: `Your prep for ${weekdayOf(f.matchtime)}: ${opponent}`,
    summary: `${possessive(opponent)} top five, with the numbers on what they do well and where they don't.`,
    body: body as unknown as Record<string, unknown>,
    dedupeKey: `prep:${f.gameKey}`,
  };
}

/**
 * The report with the cues from the prep they were sent, when it was built from
 * the same games: the model writes new wording each time, and the full report
 * shouldn't disagree with Wednesday's. Players are matched by name; anyone not in
 * Wednesday's top five keeps the report's cues.
 */
export function withSavedTips(report: PrepReport, sent: Partial<PrepInboxBody> | null): PrepReport {
  if (!sent || !Array.isArray(sent.players) || sent.dataThrough !== report.dataThrough) return report;
  const saved = new Map(sent.players.filter((p) => Array.isArray(p?.tips) && p.tips.length).map((p) => [p.name, p.tips]));
  return {
    ...report,
    players: report.players.map((p) => (saved.has(p.name) ? { ...p, tips: saved.get(p.name)! } : p)),
    teamTips: Array.isArray(sent.teamTips) && sent.teamTips.length ? sent.teamTips : report.teamTips,
    tipsBy: sent.tipsBy ?? report.tipsBy,
  };
}
