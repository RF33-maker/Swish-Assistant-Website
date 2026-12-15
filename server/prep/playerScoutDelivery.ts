import { clubDisplayName } from "@shared/teamIdentity";
import { addDays, tipOffInstant } from "@shared/pickemReminder";
import type { InboxItemInput } from "../inbox";
import type { PlayerScoutReport } from "./playerReportRules";
import { weekdayOf } from "./prepInbox";

/**
 * Swish+ Pro for players: when the individual scouting report goes out, and
 * what the inbox item and push say. Pure, so it can be tested on its own.
 *
 * When: 9am UK time on the day before the game, and any later run up to
 * tip-off (so a missed cron, or a game added late, still gets one). The cron
 * runs at 08:00, 09:00 and 17:00 UTC; each person gets one per game however
 * many runs see it, because the inbox item and the push log are both keyed by
 * the game.
 */

export const PUSH_TITLE = "Your individual scouting report is available";
export const DEDUPE_PREFIX = "player-scout:";
export const PUSH_THREAD = "player-scout";
/** Earliest send: this hour, UK time, the day before. */
export const SEND_HOUR_UK = 9;

/** matchtime is UK wall-clock stored as +00: the UK date is its first ten characters. */
export function sendFrom(matchtime: string): number {
  const ukDate = String(matchtime).slice(0, 10);
  return tipOffInstant(`${addDays(ukDate, -1)}T${String(SEND_HOUR_UK).padStart(2, "0")}:00:00Z`);
}

/** Whether a game's report is due now: from 9am UK the day before, until tip-off. */
export function isDue(now: Date, matchtime: string): boolean {
  const t = now.getTime();
  return t >= sendFrom(matchtime) && t < tipOffInstant(matchtime);
}

/** "Saturday v Worcester Wolves" / "Sunday at home to St Helens Saints". */
export function gameLine(f: { opponent: string; home: boolean; matchtime: string }): string {
  return `${weekdayOf(f.matchtime)} ${f.home ? "v" : "at"} ${clubDisplayName(f.opponent)}`;
}

export function playerScoutInboxItem(report: PlayerScoutReport): InboxItemInput {
  const f = report.fixture;
  const n = report.matchups.length;
  const who = n ? `your ${n === 1 ? "likely matchup" : `${n} likely matchups`}, where you have the edge and what to watch` : "your numbers against the league";
  return {
    kind: "player_scout",
    title: PUSH_TITLE,
    summary: `${gameLine(f)}: ${who}.`,
    body: report as unknown as Record<string, unknown>,
    dedupeKey: `${DEDUPE_PREFIX}${f.gameKey}`,
  };
}

/** The push: the title is fixed; tapping opens the inbox item (the report as sent). */
export function playerScoutPush(report: PlayerScoutReport, itemId: string) {
  return { title: PUSH_TITLE, body: `${gameLine(report.fixture)}. Tap to read it before the game.`, url: `/inbox/${itemId}`, threadId: PUSH_THREAD };
}

/**
 * Who it may go to, from PLAYER_SCOUT_DELIVERY in the server environment:
 *   off       (the default) nobody: the cron runs and delivers nothing
 *   admins    accounts with the admin role, plus ids in PLAYER_SCOUT_TESTERS
 *   everyone  every eligible Swish+ Pro player
 * Keep it off or on admins until an app build with the Inbox is in the App Store.
 */
export type DeliveryAudience = "off" | "admins" | "everyone";
export function deliveryAudience(raw = process.env.PLAYER_SCOUT_DELIVERY): DeliveryAudience {
  const v = String(raw || "").trim().toLowerCase();
  return v === "admins" || v === "everyone" ? v : "off";
}
