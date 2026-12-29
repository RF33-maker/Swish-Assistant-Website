/**
 * Ticket reminders: who gets one, when, and what it says. No database here, so
 * the rules can be tested on their own (scripts/ticketReminders.test.ts);
 * server/ticketReminders.ts loads the rows and sends.
 *
 * Someone gets reminders when notifications are on (enabled) and they have
 * switched "ticket_reminders" on. It is off for everyone to begin with: Apple
 * allows promotional alerts only to people who asked for them (guideline 4.5.4).
 *
 *   A followed team's home game   links to that club's own ticket page
 *   A followed league's final     links to the final's ticket page (ticket_finals)
 *
 * Each goes out twice at 6pm UK time: three days before, and the night before.
 * To keep it light, away games are left out, nobody gets more than MAX_PER_DAY
 * in a day, and finals come first, then tomorrow's games.
 */
import { ALERT_EMOJI } from "./gameAlerts";
import { alertsToSend } from "./notificationAlerts";
import { addDays, londonClock } from "./pickemReminder";

export const TICKET_REMINDER_KEY = "ticket_reminders";
export const EARLY_DAYS = 3;
export const SEND_HOUR = 18;
export const MAX_PER_DAY = 2;

/** The cron fires at 17:00 and 18:00 UTC; only the one at 18:xx London time sends. */
export const isTicketReminderTime = (now: Date) => londonClock(now).hour === SEND_HOUR;

/** The dates today's run is about: tomorrow's games and those three days off. */
export const reminderDates = (today: string) => ({ night: addDays(today, 1), early: addDays(today, EARLY_DAYS) });

interface TicketEvent {
  /** UK date and time as fans read them: "2027-01-08", "19:30" (null when the time isn't known). */
  date: string;
  time: string | null;
  /** The follow key of the league it belongs to (lib/leagueKeys.ts). */
  leagueKey: string | null;
  /** The seller's page. */
  ticketUrl: string;
  /** The page in the app behind it. */
  path: string;
}

export interface TicketGame extends TicketEvent {
  gameKey: string;
  home: string;
  away: string;
  /** The home side's team follow key: clubSlug(sideName(…)), so men's and women's sides stay apart. */
  homeSlug: string;
}

export interface TicketFinal extends TicketEvent {
  id: string;
  name: string;
  venue: string | null;
}

export interface TicketPerson {
  userId: string;
  enabled: boolean;
  /** notification_settings.following: the switch lives here. */
  following: string[];
  teamKeys: Set<string>;
  /** Leagues they follow or picked for alerts. */
  leagueKeys: Set<string>;
}

export interface PlannedTicketReminder {
  userId: string;
  /** For push_alert_log. Holds the date, so a game that moves is announced again. */
  eventKey: string;
  gameKey: string;
  title: string;
  body: string;
  path: string;
  ticketUrl: string;
}

const weekday = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

// The phone cuts a title off after one line, so it holds only the name. The day
// and time go in the one line under it.
const titleOf = (subject: string) => `${subject} tickets ${ALERT_EMOJI[TICKET_REMINDER_KEY]}`;
const whenOf = (e: TicketEvent, day: string) => [day, e.time].filter(Boolean).join(" ");

export function planTicketReminders(
  people: TicketPerson[],
  games: TicketGame[],
  finals: TicketFinal[],
  today: string,
): PlannedTicketReminder[] {
  const { night, early } = reminderDates(today);
  const due = <T extends TicketEvent>(list: T[], date: string) => list.filter((e) => e.date === date);
  // A final is often at a neutral venue, so the home club's page doesn't sell it: its own entry does.
  const finalDays = new Set(finals.map((f) => `${f.leagueKey}|${f.date}`));
  const homeGames = games.filter((g) => !finalDays.has(`${g.leagueKey}|${g.date}`));

  const plan: PlannedTicketReminder[] = [];
  for (const person of people) {
    if (!person.enabled || !alertsToSend(person.following, false).includes(TICKET_REMINDER_KEY)) continue;
    const mine: PlannedTicketReminder[] = [];
    const slot = (date: string) => (date === night ? "night" : "early");
    const addFinals = (date: string) => {
      for (const f of due(finals, date)) {
        if (!f.leagueKey || !person.leagueKeys.has(f.leagueKey)) continue;
        mine.push({
          userId: person.userId,
          eventKey: `tickets_${slot(date)}:final:${f.id}:${date}`,
          gameKey: `final:${f.id}`,
          title: titleOf(f.name),
          body: [whenOf(f, date === night ? "Tomorrow" : weekday(date)), f.venue].filter(Boolean).join(", "),
          path: f.path,
          ticketUrl: f.ticketUrl,
        });
      }
    };
    const addGames = (date: string) => {
      for (const g of due(homeGames, date)) {
        if (!person.teamKeys.has(g.homeSlug)) continue;
        mine.push({
          userId: person.userId,
          eventKey: `tickets_${slot(date)}:${g.gameKey}:${date}`,
          gameKey: g.gameKey,
          title: titleOf(g.home),
          body: `vs ${g.away}, ${whenOf(g, date === night ? "tomorrow" : weekday(date))}`,
          path: g.path,
          ticketUrl: g.ticketUrl,
        });
      }
    };
    addFinals(night);
    addFinals(early);
    addGames(night);
    addGames(early);
    plan.push(...mine.slice(0, MAX_PER_DAY));
  }
  return plan;
}
