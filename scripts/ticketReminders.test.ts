// Run with: npx tsx --test scripts/ticketReminders.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { isTicketReminderTime, MAX_PER_DAY, planTicketReminders, TICKET_REMINDER_KEY, type TicketFinal, type TicketGame, type TicketPerson } from "../shared/ticketReminders";
import { alertPath, DEFAULT_FOLLOWING_ALERTS, DEFAULT_LEAGUE_ALERTS } from "../shared/notificationAlerts";

const SLB = "league:super-league-basketball";
const TODAY = "2027-01-06"; // a Wednesday: tomorrow is Thursday 7, three days on is Saturday 9

const game = (o: Partial<TicketGame> = {}): TicketGame => ({
  gameKey: "G1", date: "2027-01-07", time: "19:30", home: "London Lions", away: "Bristol Flyers", homeSlug: "london-lions",
  leagueKey: SLB, ticketUrl: "https://tickets.example.com/lions", path: "/competition/slb/game/G1?tab=game", ...o,
});
const final = (o: Partial<TicketFinal> = {}): TicketFinal => ({
  id: "F1", name: "SLB Cup final", venue: "Arena Birmingham", date: "2027-01-09", time: "15:00",
  leagueKey: SLB, ticketUrl: "https://tickets.example.com/final", path: "/league/super-league-basketball", ...o,
});
const person = (o: Partial<TicketPerson> = {}): TicketPerson => ({
  userId: "u1", enabled: true, following: [TICKET_REMINDER_KEY], teamKeys: new Set(["london-lions"]), leagueKeys: new Set(), ...o,
});

test("sends only at 18:xx London time, winter and summer", () => {
  assert.equal(isTicketReminderTime(new Date("2027-01-06T18:00:00Z")), true);
  assert.equal(isTicketReminderTime(new Date("2027-01-06T17:00:00Z")), false);
  assert.equal(isTicketReminderTime(new Date("2027-06-06T17:00:00Z")), true);
  assert.equal(isTicketReminderTime(new Date("2027-06-06T18:00:00Z")), false);
});

test("off until switched on, and silent when notifications are paused", () => {
  assert.ok(![...DEFAULT_FOLLOWING_ALERTS, ...DEFAULT_LEAGUE_ALERTS].includes(TICKET_REMINDER_KEY));
  assert.equal(planTicketReminders([person({ following: DEFAULT_FOLLOWING_ALERTS })], [game()], [], TODAY).length, 0);
  assert.equal(planTicketReminders([person({ enabled: false })], [game()], [], TODAY).length, 0);
});

test("the night before and three days before, and no other day", () => {
  const [night] = planTicketReminders([person()], [game()], [], TODAY);
  assert.equal(night.title, "London Lions tickets 🎟️");
  assert.equal(night.body, "vs Bristol Flyers, tomorrow 19:30");
  assert.equal(night.ticketUrl, "https://tickets.example.com/lions");
  const [early] = planTicketReminders([person()], [game({ date: "2027-01-09", time: null })], [], TODAY);
  assert.equal(early.title, "London Lions tickets 🎟️");
  assert.equal(early.body, "vs Bristol Flyers, Saturday");
  for (const date of ["2027-01-06", "2027-01-08", "2027-01-10"]) {
    assert.equal(planTicketReminders([person()], [game({ date })], [], TODAY).length, 0, date);
  }
});

test("home games of a followed side only: not away, not the women's side, not the whole league", () => {
  const games = [game({ homeSlug: "bristol-flyers", home: "Bristol Flyers", away: "London Lions" }), game({ homeSlug: "london-lions-women" })];
  assert.equal(planTicketReminders([person({ leagueKeys: new Set([SLB]) })], games, [], TODAY).length, 0);
});

test("a final goes to the league's followers, and only them", () => {
  const plan = planTicketReminders([person({ teamKeys: new Set(), leagueKeys: new Set([SLB]) }), person({ userId: "u2" })], [], [final()], TODAY);
  assert.deepEqual(plan.map((p) => p.userId), ["u1"]);
  assert.equal(plan[0].title, "SLB Cup final tickets 🎟️");
  assert.equal(plan[0].body, "Saturday 15:00, Arena Birmingham");
});

test("a final in the fixture list never links to the home club's own tickets", () => {
  const plan = planTicketReminders([person({ leagueKeys: new Set([SLB]) })], [game({ date: "2027-01-09" })], [final()], TODAY);
  assert.deepEqual(plan.map((p) => p.ticketUrl), ["https://tickets.example.com/final"]);
});

test("no more than the daily limit, finals then tomorrow first", () => {
  const teamKeys = new Set(["a", "b", "c"]);
  const games = [game({ gameKey: "A", homeSlug: "a", date: "2027-01-09", leagueKey: "x" }), game({ gameKey: "B", homeSlug: "b" }), game({ gameKey: "C", homeSlug: "c" })];
  const plan = planTicketReminders([person({ teamKeys, leagueKeys: new Set([SLB]) })], games, [final()], TODAY);
  assert.equal(plan.length, MAX_PER_DAY);
  assert.deepEqual(plan.map((p) => p.gameKey), ["final:F1", "B"]);
});

test("each reminder has its own log key, and a moved game gets a new one", () => {
  const key = (g: TicketGame, today: string) => planTicketReminders([person()], [g], [], today)[0].eventKey;
  const keys = [key(game(), TODAY), key(game(), "2027-01-04"), key(game({ date: "2027-01-14" }), "2027-01-13")];
  assert.equal(new Set(keys).size, 3);
});

test("the page behind it is the game", () => {
  assert.equal(alertPath(TICKET_REMINDER_KEY, "G1", { competitionSlug: "slb" }), "/competition/slb/game/G1?tab=game");
});
