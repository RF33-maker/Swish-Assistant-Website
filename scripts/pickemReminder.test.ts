// Run with: npx tsx --test scripts/pickemReminder.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  isReminderTime,
  planPickemReminders,
  reminderMessage,
  tipOffInstant,
  ukWeekStart,
  type ReminderGame,
  type ReminderPerson,
} from "../shared/pickemReminder";
import { alertPath, alertsToSend, DEFAULT_FOLLOWING_ALERTS, NOTIFICATION_ALERTS } from "../shared/notificationAlerts";

const NBL = "league:nbl-division-one";
const WNBL = "league:nbl-division-one:women";
const BBL = "league:super-league-basketball";

// Monday 14 December 2026, 09:00 in London (GMT, so 09:00 UTC).
const MONDAY_9 = new Date("2026-12-14T09:00:00Z");

let n = 0;
const game = (o: Partial<ReminderGame> & { at?: string } = {}): ReminderGame => ({
  gameKey: `G${++n}`,
  leagueKey: NBL,
  leagueLabel: "NBL Division One",
  tipOff: tipOffInstant(o.at ?? "2026-12-19T19:30:00"),
  status: "scheduled",
  ...o,
});
const person = (o: Partial<ReminderPerson> = {}): ReminderPerson => ({
  userId: "u1",
  enabled: true,
  following: DEFAULT_FOLLOWING_ALERTS,
  leagueFollows: new Set([NBL]),
  picked: new Set(),
  ...o,
});

test("sends only at 09:xx London time on a Monday, winter and summer", () => {
  assert.equal(isReminderTime(new Date("2026-12-14T09:00:00Z")), true); // GMT
  assert.equal(isReminderTime(new Date("2026-12-14T08:00:00Z")), false);
  assert.equal(isReminderTime(new Date("2027-06-07T08:00:00Z")), true); // BST: 09:00 London
  assert.equal(isReminderTime(new Date("2027-06-07T09:00:00Z")), false); // 10:00 London
  assert.equal(isReminderTime(new Date("2026-12-15T09:00:00Z")), false); // Tuesday
});

test("the week starts on the UK Monday", () => {
  assert.equal(ukWeekStart(MONDAY_9), "2026-12-14");
  assert.equal(ukWeekStart(new Date("2026-12-20T23:30:00Z")), "2026-12-14"); // Sunday night
  assert.equal(ukWeekStart(new Date("2027-06-06T23:30:00Z")), "2027-06-07"); // 00:30 Monday BST
});

test("matchtime is read as UK wall-clock time", () => {
  assert.equal(new Date(tipOffInstant("2026-12-19T19:30:00")).toISOString(), "2026-12-19T19:30:00.000Z");
  assert.equal(new Date(tipOffInstant("2027-06-12T19:30:00")).toISOString(), "2027-06-12T18:30:00.000Z");
});

test("one league: the count, the league and the lock", () => {
  n = 0;
  const games = Array.from({ length: 12 }, () => game());
  const [r] = planPickemReminders([person()], games, MONDAY_9);
  assert.equal(r.title, "This week's picks are open 🗓️");
  assert.equal(r.body, "12 NBL Division One games\nPicks lock at tip-off");
});

test("two leagues, and part-picked weeks say how many are left", () => {
  n = 0;
  const games = [game(), game(), game({ leagueKey: WNBL, leagueLabel: "WNBL Division One" })];
  const [r] = planPickemReminders([person({ leagueFollows: new Set([NBL, WNBL]), picked: new Set(["G1"]) })], games, MONDAY_9);
  assert.equal(r.body, "2 NBL Division One and 1 WNBL Division One games\n2 still to pick · picks lock at tip-off");
  assert.deepEqual(r.leagues.map((l) => [l.key, l.open, l.toPick]), [[NBL, 2, 1], [WNBL, 1, 1]]);
});

test("three or more leagues are summed", () => {
  n = 0;
  const games = [game(), game({ leagueKey: WNBL, leagueLabel: "WNBL Division One" }), game({ leagueKey: BBL, leagueLabel: "Super League Basketball" })];
  const [r] = planPickemReminders([person({ leagueFollows: new Set([NBL, WNBL, BBL]) })], games, MONDAY_9);
  assert.equal(r.body, "3 games across 3 of your leagues\nPicks lock at tip-off");
});

test("who is left out", () => {
  n = 0;
  const games = [game(), game(), game({ leagueKey: BBL, leagueLabel: "Super League Basketball" })];
  const plan = planPickemReminders(
    [
      person({ userId: "gets-it" }),
      person({ userId: "paused", enabled: false }),
      person({ userId: "switched-off", following: ["final", "halftime"] }),
      person({ userId: "no-league", leagueFollows: new Set() }),
      person({ userId: "league-not-playing", leagueFollows: new Set([WNBL]) }),
      person({ userId: "all-picked", picked: new Set(["G1", "G2"]) }),
      // Picked their NBL games but not the BBL one: still reminded, about both.
      person({ userId: "partly", leagueFollows: new Set([NBL, BBL]), picked: new Set(["G1", "G2"]) }),
    ],
    games,
    MONDAY_9,
  );
  assert.deepEqual(plan.map((r) => r.userId), ["gets-it", "partly"]);
  assert.equal(plan[1].body, "2 NBL Division One and 1 Super League Basketball games\n1 still to pick · picks lock at tip-off");
});

test("games that have tipped off, are live or are final don't count", () => {
  n = 0;
  const games = [
    game({ at: "2026-12-14T08:30:00" }), // tipped off this morning
    game({ status: "live" }),
    game({ status: "final" }),
    game(),
  ];
  const [r] = planPickemReminders([person()], games, MONDAY_9);
  assert.equal(r.body, "1 NBL Division One game\nPicks lock at tip-off");
  assert.deepEqual(planPickemReminders([person({ picked: new Set(["G4"]) })], games, MONDAY_9), []);
});

test("the switch is free, on by default, and opens /pickem", () => {
  const alert = NOTIFICATION_ALERTS.find((a) => a.key === "pickem_reminder")!;
  assert.equal(alert.tier, "free");
  assert.equal(alert.label, "Pick'em reminder");
  assert.ok(DEFAULT_FOLLOWING_ALERTS.includes("pickem_reminder"));
  assert.deepEqual(alertsToSend(["pickem_reminder"], false), ["pickem_reminder"]);
  assert.equal(alertPath("pickem_reminder"), "/pickem");
  assert.equal(alertPath("final", "2953307", { competitionSlug: "nbl-d1-26-27" }), "/competition/nbl-d1-26-27/game/2953307?tab=game");
});

test("no betting words, one emoji", () => {
  const { title, body } = reminderMessage([{ key: NBL, label: "NBL Division One", open: 12, toPick: 12 }]);
  assert.doesNotMatch(`${title} ${body}`, /\b(odds|bets?|betting|stakes?|wager)\b/i);
  assert.equal((`${title}${body}`.match(/\p{Extended_Pictographic}/gu) ?? []).length, 1);
});
