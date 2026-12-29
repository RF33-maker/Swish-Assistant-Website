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
export type AlertGroup = "scores" | "game" | "player" | "pickem" | "tickets";
export type AlertScope = "following" | "leagues";

export interface AlertType {
  key: string;
  group: AlertGroup;
  tier: AlertTier;
  label: string;
  detail?: string;
  /** For player milestones: sent the moment a player reaches this in a game. */
  milestone?: { stat: "points" | "rebounds" | "assists" | "threes"; at: number };
  /** Where tapping the alert lands: a tab of that game, or an app page. See alertPath(). */
  opens: GameTab | AppPage;
  /** True when the alert is about one player: the box score opens with their row picked out. */
  aboutPlayer?: boolean;
}

/**
 * The game screen's tabs that an alert can open, by the app's names:
 *   live      Feed: the play-by-play as it happens, for moments mid-game
 *   game      Stats: score by quarter, leaders, the recap, for half and full time
 *   boxscore  Box Score, with ?player= picking out the player the alert is about
 * The website's game page maps these to its own tabs (live opens Play by Play).
 */
export type GameTab = "live" | "game" | "boxscore";

/**
 * Alerts that aren't about one game open a page of the app instead:
 *   pickem    /pickem, this week's picks
 */
export type AppPage = "pickem";
export const APP_PAGES: Record<AppPage, string> = { pickem: "/pickem" };
const isAppPage = (opens: string): opens is AppPage => Object.prototype.hasOwnProperty.call(APP_PAGES, opens);

/**
 * The sections of the Notifications screen, each alert with a Following and a
 * Leagues switch. The "pickem" group isn't listed: its one alert has a single
 * on/off switch (stored in `following`), so the screen shows it on its own.
 * "tickets" is the same: one switch, in its own section of the screen.
 */
export const ALERT_GROUPS: Array<{ group: AlertGroup; title: string }> = [
  { group: "scores", title: "Scores" },
  { group: "game", title: "During the game" },
  { group: "player", title: "Player milestones" },
];

export const NOTIFICATION_ALERTS: AlertType[] = [
  // Free: the score at the break and the end, and the standout lines.
  { key: "final", group: "scores", tier: "free", label: "Full time", detail: "The final score.", opens: "game" },
  { key: "halftime", group: "scores", tier: "free", label: "Half time", detail: "The score at the break.", opens: "game" },
  { key: "top_performer", group: "scores", tier: "free", label: "Top performer", detail: "The best line of the game, at full time.", opens: "boxscore", aboutPlayer: true },
  { key: "double_double", group: "scores", tier: "free", label: "Double-doubles", detail: "10 or more in two categories.", opens: "boxscore", aboutPlayer: true },

  // Swish+: the game as it happens.
  { key: "tip_off", group: "game", tier: "plus", label: "Tip-off", detail: "When play starts.", opens: "live" },
  { key: "quarter_scores", group: "game", tier: "plus", label: "Quarter scores", detail: "After the 1st and 3rd quarters.", opens: "live" },
  { key: "close_finish", group: "game", tier: "plus", label: "Close finish", detail: "Within 5 points in the last 3 minutes.", opens: "live" },
  { key: "overtime", group: "game", tier: "plus", label: "Overtime", detail: "When a game goes to extra time.", opens: "live" },
  { key: "comeback", group: "game", tier: "plus", label: "Big comeback", detail: "Down 15 or more, now within 3.", opens: "live" },
  { key: "upset", group: "game", tier: "plus", label: "Upset on", detail: "A team 5 or more places lower leading in the 4th.", opens: "live" },
  { key: "game_winner", group: "game", tier: "plus", label: "Game-winners", detail: "The go-ahead basket that wins it, in the last 24 seconds.", opens: "live" },
  { key: "run", group: "game", tier: "plus", label: "Scoring runs", detail: "10 or more points in a row.", opens: "live" },

  // Swish+: players reaching big numbers, live.
  { key: "points_20", group: "player", tier: "plus", label: "20 points", detail: "The moment a player gets there.", milestone: { stat: "points", at: 20 }, opens: "boxscore", aboutPlayer: true },
  { key: "points_30", group: "player", tier: "plus", label: "30 points", milestone: { stat: "points", at: 30 }, opens: "boxscore", aboutPlayer: true },
  { key: "points_40", group: "player", tier: "plus", label: "40 points", milestone: { stat: "points", at: 40 }, opens: "boxscore", aboutPlayer: true },
  { key: "triple_double", group: "player", tier: "plus", label: "Triple-doubles", detail: "10 or more in three categories.", opens: "boxscore", aboutPlayer: true },
  { key: "rebounds_15", group: "player", tier: "plus", label: "15 rebounds", milestone: { stat: "rebounds", at: 15 }, opens: "boxscore", aboutPlayer: true },
  { key: "assists_10", group: "player", tier: "plus", label: "10 assists", milestone: { stat: "assists", at: 10 }, opens: "boxscore", aboutPlayer: true },
  { key: "threes_6", group: "player", tier: "plus", label: "6 threes", milestone: { stat: "threes", at: 6 }, opens: "boxscore", aboutPlayer: true },
  { key: "perfect_shooting", group: "player", tier: "plus", label: "Perfect shooting", detail: "8 or more shots, none missed.", opens: "boxscore", aboutPlayer: true },

  // Free: one switch, not per scope. On unless turned off; the sender
  // (runPickemReminder) reads it from `following`. See shared/pickemReminder.ts.
  { key: "pickem_reminder", group: "pickem", tier: "free", label: "Pick'em reminder", detail: "Monday morning, when the week's picks open.", opens: "pickem" },

  // Free: one switch, stored in `following`. Off until someone turns it on (never
  // add it to the defaults): Apple allows promotional alerts only to people who
  // asked for them. Rules in shared/ticketReminders.ts.
  { key: "ticket_reminders", group: "tickets", tier: "free", label: "Ticket reminders", detail: "Your teams' home games and your leagues' finals, three days before and the night before.", opens: "game" },
];

const PLUS_KEYS = new Set(NOTIFICATION_ALERTS.filter((a) => a.tier === "plus").map((a) => a.key));
const KNOWN_KEYS = new Set(NOTIFICATION_ALERTS.map((a) => a.key));

/** A new user's picks: the free alerts for who they follow, full time for any league they pick. */
export const DEFAULT_FOLLOWING_ALERTS = ["final", "halftime", "top_performer", "double_double", "pickem_reminder"];
export const DEFAULT_LEAGUE_ALERTS = ["final"];

export const isPlusAlert = (key: string) => PLUS_KEYS.has(key);

/** The alerts that actually go out: known keys, and Swish+ ones only with Swish+. */
export function alertsToSend(keys: string[], hasPlus: boolean): string[] {
  return keys.filter((k) => KNOWN_KEYS.has(k) && (hasPlus || !PLUS_KEYS.has(k)));
}

/**
 * The page a tapped alert opens: the game, on the tab that answers it. A player
 * alert lands on the box score with that player's row picked out and scrolled
 * into view. The sender puts this in the push payload's `url`.
 *
 * Pass the game's competition slug whenever it's known: the link then goes
 * straight to the app's game screen. Without it, /game/<key> still works but
 * first looks the competition up, so a plain page shows for a moment.
 *
 *   alertPath("final", "2953307", { competitionSlug: "nbl-d1-26-27" })
 *     -> /competition/nbl-d1-26-27/game/2953307?tab=game
 *   alertPath("points_30", "2953307", { competitionSlug: "nbl-d1-26-27", playerId: "a1b2…" })
 *     -> /competition/nbl-d1-26-27/game/2953307?tab=boxscore&player=a1b2…
 *
 * An alert that opens an app page (APP_PAGES) goes there and ignores the game:
 *   alertPath("pickem_reminder") -> /pickem
 */
export function alertPath(
  alertKey: string,
  gameKey = "",
  { competitionSlug, playerId }: { competitionSlug?: string | null; playerId?: string | null } = {},
): string {
  const alert = NOTIFICATION_ALERTS.find((a) => a.key === alertKey);
  if (alert && isAppPage(alert.opens)) return APP_PAGES[alert.opens];
  const params = new URLSearchParams({ tab: alert?.opens ?? "game" });
  if (alert?.aboutPlayer && playerId) params.set("player", playerId);
  const game = competitionSlug
    ? `/competition/${encodeURIComponent(competitionSlug)}/game/${encodeURIComponent(gameKey)}`
    : `/game/${encodeURIComponent(gameKey)}`;
  return `${game}?${params}`;
}
