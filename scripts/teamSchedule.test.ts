// Run with: npx tsx --test scripts/teamSchedule.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { fixturesByMonth, scheduleSearchTerms, scheduleSideKey, teamFixtures, type ScheduleCompetition, type ScheduleRow } from "../shared/teamSchedule";
import { teamClubKey } from "../shared/teamIdentity";
import { cleanTicketUrl } from "../shared/ticketLinks";

const comp = (league_id: string, name: string, gender = "Men", is_public = true): ScheduleCompetition =>
  ({ league_id, name, slug: league_id, gender, is_public });
const competitions = [
  comp("slb", "SLB Championship 26-27"),
  comp("slbw", "SLB Women Championship 2026-27", "Women"),
  comp("enbl", "ENBL 2026-27"),
  comp("bcb", "British Championship Basketball 2026-2027"),
  comp("child", "BCB Trophy group", "Men", false),
];
let n = 0;
const row = (league_id: string | null, hometeam: string, awayteam: string, matchtime = "2027-01-10T15:00:00+00:00", status = "scheduled"): ScheduleRow =>
  ({ game_key: `g${++n}`, league_id, hometeam, awayteam, matchtime, status });
const now = new Date("2026-12-28T12:00:00Z");
const run = (team: string, leagueIds: string[], rows: ScheduleRow[], at = now) => teamFixtures({ team, leagueIds, rows, competitions, now: at });

test("games from every competition the side is in, in date order", () => {
  const got = run("Bristol Flyers", ["slb"], [
    row("slb", "Bristol Flyers", "London Lions", "2027-02-01T19:30:00+00:00"),
    row("enbl", "BC Prievidza", "Bristol Flyers", "2027-01-05T19:00:00+00:00"),
  ]);
  assert.deepEqual(got.map((g) => [g.competition, g.isHome, g.opponent]), [
    ["ENBL 2026-27", false, "BC Prievidza"],
    ["SLB Championship 26-27", true, "London Lions"],
  ]);
});

test("the men's and women's sides that share a name stay apart", () => {
  const rows = [row("slb", "Manchester Basketball", "Surrey 89ers"), row("slbw", "Manchester Basketball", "Cardiff Met Archers")];
  assert.deepEqual(run("Manchester Basketball", ["slb"], rows).map((g) => g.opponent), ["Surrey 89ers"]);
  assert.deepEqual(run("Manchester Basketball", ["slbw"], rows).map((g) => g.opponent), ["Cardiff Met Archers"]);
});

test("a reserve side is not the first team", () => {
  const rows = [row("bcb", "Bristol Flyers II", "Hemel Storm"), row("slb", "Bristol Flyers", "Cheshire Phoenix")];
  assert.deepEqual(run("Bristol Flyers", ["slb"], rows).map((g) => g.opponent), ["Cheshire Phoenix"]);
  assert.deepEqual(run("Bristol Flyers II", ["bcb"], rows).map((g) => g.opponent), ["Hemel Storm"]);
});

test("finished, postponed, leagueless and other private competitions' games are left out", () => {
  const rows = [
    row("slb", "London Lions", "A", undefined, "final"),
    row("slb", "London Lions", "B", undefined, "postponed"),
    row(null, "London Lions", "C"),
    row("child", "London Lions", "D"),
    row("slb", "London Lions", "E", "2026-12-20T15:00:00+00:00"),
  ];
  assert.deepEqual(run("London Lions", ["slb"], rows), []);
  assert.deepEqual(run("London Lions", ["slb", "child"], rows).map((g) => g.opponent), ["D"]);
});

test("a game stays on the list while it is being played, and says it is live", () => {
  const rows = [row("slb", "London Lions", "Leicester Riders", "2026-12-28T11:00:00+00:00", "live")];
  assert.equal(run("London Lions", ["slb"], rows)[0].live, true);
  assert.deepEqual(run("London Lions", ["slb"], rows, new Date("2026-12-28T15:00:00Z")), []);
});

test("a summer tip-off is read as UK time, not UTC", () => {
  // Stored 19:30 on 1 July is 18:30 UTC, so at 18:45 UTC it is under way.
  const rows = [row("slb", "London Lions", "Leicester Riders", "2027-07-01T19:30:00+00:00", "live")];
  assert.equal(run("London Lions", ["slb"], rows, new Date("2027-07-01T18:45:00Z"))[0].live, true);
});

test("search terms cover the spellings and hold nothing a filter would trip on", () => {
  assert.deepEqual(scheduleSearchTerms(["Gloucester City Kings Senior Men I", "Gloucester City Kings", "MK Breakers", null, "Bristol Flyers II"]),
    ["Gloucester City Kings", "MK Breakers", "Bristol Flyers"]);
  assert.deepEqual(scheduleSearchTerms(['The "A" (Team), 100%']), ["The A Team 100"]);
});

test("months are grouped in order", () => {
  const got = fixturesByMonth(run("London Lions", ["slb"], [
    row("slb", "London Lions", "A", "2027-01-09T15:00:00+00:00"),
    row("slb", "London Lions", "B", "2027-01-31T23:30:00+00:00"),
    row("slb", "London Lions", "C", "2027-02-01T15:00:00+00:00"),
  ]));
  assert.deepEqual(got.map((m) => [m.label, m.fixtures.length]), [["January 2027", 2], ["February 2027", 1]]);
});

test("each game carries the home side's key, so tickets come from the club selling them", () => {
  const got = run("Manchester Basketball", ["slbw"], [
    row("slbw", "Manchester Basketball", "Cardiff Met Archers", "2027-01-09T15:00:00+00:00"),
    row("slbw", "London Lions", "Manchester Basketball", "2027-01-10T15:00:00+00:00"),
  ]);
  assert.deepEqual(got.map((g) => g.homeKey), [teamClubKey("Manchester Basketball Women"), teamClubKey("London Lions Women")]);
  assert.equal(scheduleSideKey("Manchester Basketball", ["slbw"], competitions), got[0].homeKey);
  assert.notEqual(scheduleSideKey("Manchester Basketball", ["slb"], competitions), got[0].homeKey);
});

test("one ticket link covers the club in every competition", () => {
  assert.equal(scheduleSideKey("Gloucester City Kings Senior Men I", ["slb"], competitions), scheduleSideKey("Gloucester City Kings", ["bcb"], competitions));
});

test("ticket links are kept as https, and anything else is refused", () => {
  assert.equal(cleanTicketUrl(" https://club.com/tickets?x=1 "), "https://club.com/tickets?x=1");
  assert.equal(cleanTicketUrl("www.club.co.uk/tickets"), "https://www.club.co.uk/tickets");
  assert.equal(cleanTicketUrl("http://club.com/"), "https://club.com/");
  for (const bad of ["", "tickets", "javascript:alert(1)", "data:text/html,x", "mailto:a@club.com", "https://user:pw@club.com", "two words.com"]) {
    assert.equal(cleanTicketUrl(bad), null, bad);
  }
});
