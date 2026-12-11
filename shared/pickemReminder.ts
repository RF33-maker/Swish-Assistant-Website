/**
 * The Monday Pick'em reminder: who gets one and what it says. No database
 * here, so the rules can be tested on their own (scripts/pickemReminder.test.ts);
 * server/pushAlerts.ts (runPickemReminder) loads the rows and sends.
 *
 * Someone gets the reminder when all of these hold:
 *   - they have a phone in push_tokens, notifications are on (enabled), and
 *     the "pickem_reminder" switch is in their following list (on by default);
 *   - they follow a league (user_follows kind 'league') with at least one game
 *     this week (Monday to Sunday, UK) that hasn't tipped off;
 *   - at least one of those open games has no pick from them yet.
 * Youth competitions are left out before games reach this file.
 */

import { ALERT_EMOJI } from "./gameAlerts";

export const PICKEM_REMINDER_KEY = "pickem_reminder";
export const PICKEM_REMINDER_EMOJI = ALERT_EMOJI[PICKEM_REMINDER_KEY];

const LONDON = "Europe/London";

/** YYYY-MM-DD and hour, as a London clock shows them at this instant. */
export function londonClock(now: Date): { date: string; hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday };
}

export function addDays(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday (UK) of the week this instant falls in, as the Pick'em page counts weeks. */
export function ukWeekStart(now: Date): string {
  const { date } = londonClock(now);
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/**
 * The cron fires at 08:00 and 09:00 UTC on Mondays; only the one that lands
 * at 09:xx London time sends (09:00 UTC in winter, 08:00 UTC in summer).
 */
export const isReminderTime = (now: Date) => {
  const c = londonClock(now);
  return c.weekday === 1 && c.hour === 9;
};

/**
 * When a game really tips off. game_schedule.matchtime holds the UK
 * wall-clock time written as if it were UTC, so 15:00 in summer is 14:00 UTC.
 * The same rule as tipOffInstant in the app's lib/pickem.ts.
 */
export function tipOffInstant(matchtime: string): number {
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(matchtime) ? matchtime : `${matchtime.replace(" ", "T")}Z`);
  const asLondon = new Date(d.toLocaleString("en-US", { timeZone: LONDON })).getTime();
  const asUtc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return d.getTime() - (asLondon - asUtc);
}

export interface ReminderGame {
  gameKey: string;
  /** The league follow key the game counts under (lib/leagueKeys.ts keyOf). */
  leagueKey: string;
  leagueLabel: string;
  /** Tip-off as a real instant (ms), from tipOffInstant. */
  tipOff: number;
  /** Status from game_schedule; live or final games are already locked. */
  status: string | null;
}

export interface ReminderPerson {
  userId: string;
  /** notification_settings.enabled (the master switch). */
  enabled: boolean;
  /** notification_settings.following: the pickem_reminder switch lives here. */
  following: string[];
  /** League follow keys from user_follows (kind 'league'). */
  leagueFollows: Set<string>;
  /** Game keys this person has already submitted a pick for. */
  picked: Set<string>;
}

export interface ReminderLeague {
  key: string;
  label: string;
  open: number;
  toPick: number;
}

export interface PlannedReminder {
  userId: string;
  leagues: ReminderLeague[];
  title: string;
  body: string;
}

const LOCKED_STATUS = new Set(["live", "final", "error"]);

export const isOpen = (g: ReminderGame, now: number) => g.tipOff > now && !LOCKED_STATUS.has((g.status || "").toLowerCase());

const gamesText = (n: number) => `${n} game${n === 1 ? "" : "s"}`;

/**
 * Three lines, like every alert: a title with one emoji, then two lines.
 *   This week's picks are open 🗓️
 *   12 NBL Division One games
 *   Picks lock at tip-off
 */
export function reminderMessage(leagues: ReminderLeague[]): { title: string; body: string } {
  const total = leagues.reduce((n, l) => n + l.open, 0);
  const toPick = leagues.reduce((n, l) => n + l.toPick, 0);
  const [a, b] = leagues;
  let line2: string;
  if (leagues.length === 1) line2 = `${a.open} ${a.label} ${a.open === 1 ? "game" : "games"}`;
  else if (leagues.length === 2) line2 = `${a.open} ${a.label} and ${b.open} ${b.label} games`;
  else line2 = `${gamesText(total)} across ${leagues.length} of your leagues`;
  const line3 = toPick < total ? `${toPick} still to pick · picks lock at tip-off` : "Picks lock at tip-off";
  return { title: `This week's picks are open ${PICKEM_REMINDER_EMOJI}`, body: `${line2}\n${line3}` };
}

/** Everyone who should get this week's reminder, with their message. */
export function planPickemReminders(people: ReminderPerson[], games: ReminderGame[], now: Date): PlannedReminder[] {
  const t = now.getTime();
  const open = games.filter((g) => isOpen(g, t));
  const byLeague = new Map<string, ReminderGame[]>();
  for (const g of open) byLeague.set(g.leagueKey, [...(byLeague.get(g.leagueKey) ?? []), g]);

  const out: PlannedReminder[] = [];
  for (const p of people) {
    if (!p.enabled || !p.following.includes(PICKEM_REMINDER_KEY)) continue;
    const leagues: ReminderLeague[] = [];
    for (const key of Array.from(p.leagueFollows)) {
      const mine = byLeague.get(key);
      if (!mine?.length) continue;
      leagues.push({ key, label: mine[0].leagueLabel, open: mine.length, toPick: mine.filter((g) => !p.picked.has(g.gameKey)).length });
    }
    if (!leagues.length || leagues.every((l) => l.toPick === 0)) continue;
    leagues.sort((x, y) => y.open - x.open || x.label.localeCompare(y.label));
    out.push({ userId: p.userId, leagues, ...reminderMessage(leagues) });
  }
  return out;
}
