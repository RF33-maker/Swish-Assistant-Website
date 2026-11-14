/**
 * Every kind of notification a user can switch on, in the order the
 * Notifications screen lists them. The screen and, later, whatever sends
 * notifications both read this list, so a key means the same thing in both.
 *
 * Each alert can be on for two scopes, stored separately in
 * public.notification_settings (migration 20261116):
 *   following  the teams and players the user follows (a team covers everyone on it)
 *   leagues    every game in the leagues the user picked (league_keys)
 *
 * Free alerts are the scores and the headline performances. Swish+ alerts are
 * the finer ones; whoever sends checks Swish+ at send time and skips them for
 * anyone without it, so a lapsed plan needs no clean-up.
 *
 * Keys are stored, so never rename one; add new ones instead.
 */

export type AlertTier = "free" | "plus";
export type AlertGroup = "scores" | "game" | "player";
export type AlertScope = "following" | "leagues";

export interface AlertType {
  key: string;
  group: AlertGroup;
  tier: AlertTier;
  label: string;
  detail?: string;
  /** For player milestones: sent the moment a player reaches this in a game. */
  milestone?: { stat: "points" | "rebounds" | "assists" | "threes"; at: number };
}

export const ALERT_GROUPS: Array<{ group: AlertGroup; title: string }> = [
  { group: "scores", title: "Scores" },
  { group: "game", title: "During the game" },
  { group: "player", title: "Player milestones" },
];

export const NOTIFICATION_ALERTS: AlertType[] = [
  // Free: the score at the break and the end, and the standout lines.
  { key: "final", group: "scores", tier: "free", label: "Full time", detail: "The final score." },
  { key: "halftime", group: "scores", tier: "free", label: "Half time", detail: "The score at the break." },
  { key: "top_performer", group: "scores", tier: "free", label: "Top performer", detail: "The best line of the game, at full time." },
  { key: "double_double", group: "scores", tier: "free", label: "Double-doubles", detail: "10 or more in two categories." },

  // Swish+: the game as it happens.
  { key: "tip_off", group: "game", tier: "plus", label: "Tip-off", detail: "When play starts." },
  { key: "quarter_scores", group: "game", tier: "plus", label: "Quarter scores", detail: "After the 1st and 3rd quarters." },
  { key: "close_finish", group: "game", tier: "plus", label: "Close finish", detail: "Within 5 points in the last 3 minutes." },
  { key: "overtime", group: "game", tier: "plus", label: "Overtime", detail: "When a game goes to extra time." },
  { key: "comeback", group: "game", tier: "plus", label: "Big comeback", detail: "Down 15 or more, now within 3." },
  { key: "upset", group: "game", tier: "plus", label: "Upset on", detail: "The lower-placed team leading in the 4th." },
  { key: "game_winner", group: "game", tier: "plus", label: "Game-winners", detail: "A go-ahead basket in the last 5 seconds." },

  // Swish+: players reaching big numbers, live.
  { key: "points_20", group: "player", tier: "plus", label: "20 points", detail: "The moment a player gets there.", milestone: { stat: "points", at: 20 } },
  { key: "points_30", group: "player", tier: "plus", label: "30 points", milestone: { stat: "points", at: 30 } },
  { key: "points_40", group: "player", tier: "plus", label: "40 points", milestone: { stat: "points", at: 40 } },
  { key: "triple_double", group: "player", tier: "plus", label: "Triple-doubles", detail: "10 or more in three categories." },
  { key: "rebounds_15", group: "player", tier: "plus", label: "15 rebounds", milestone: { stat: "rebounds", at: 15 } },
  { key: "assists_10", group: "player", tier: "plus", label: "10 assists", milestone: { stat: "assists", at: 10 } },
  { key: "threes_6", group: "player", tier: "plus", label: "6 threes", milestone: { stat: "threes", at: 6 } },
  { key: "perfect_shooting", group: "player", tier: "plus", label: "Perfect shooting", detail: "8 or more shots, none missed." },
];

const PLUS_KEYS = new Set(NOTIFICATION_ALERTS.filter((a) => a.tier === "plus").map((a) => a.key));
const KNOWN_KEYS = new Set(NOTIFICATION_ALERTS.map((a) => a.key));

/** A new user's picks: the free alerts for who they follow, full time for any league they pick. */
export const DEFAULT_FOLLOWING_ALERTS = ["final", "halftime", "top_performer", "double_double"];
export const DEFAULT_LEAGUE_ALERTS = ["final"];

export const isPlusAlert = (key: string) => PLUS_KEYS.has(key);

/** The alerts that actually go out: known keys, and Swish+ ones only with Swish+. */
export function alertsToSend(keys: string[], hasPlus: boolean): string[] {
  return keys.filter((k) => KNOWN_KEYS.has(k) && (hasPlus || !PLUS_KEYS.has(k)));
}
