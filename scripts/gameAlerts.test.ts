// Run with: npx tsx --test scripts/gameAlerts.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { detectGameAlerts, type AlertEventRow, type AlertGame, type AlertPlayerLine } from "../shared/gameAlerts";

let n = 0;
const ev = (o: Partial<AlertEventRow>): AlertEventRow => ({
  action_number: ++n, period: 4, period_type: "REGULAR", clock: "05:00:00", action_type: "2pt", sub_type: "layup",
  team_no: 1, score: "0-0", scoring: true, success: true, player_name: "R. Farrell", shirt_number: "7",
  created_at: "2026-12-08 20:00:00", ...o,
});
const game = (o: Partial<AlertGame> = {}): AlertGame => ({
  gameKey: "G1", status: "live", finalDetectedAt: null,
  home: { name: "Gloucester City Kings Senior Men I", teamId: "h", score: null, code: "GCK" },
  away: { name: "Bath Basketball Senior Men", teamId: "a", score: null, code: "BAT" },
  competition: "NBL Division One 2026-27",
  ...o,
});
const line = (o: Partial<AlertPlayerLine>): AlertPlayerLine => ({
  playerId: "p1", name: "Rhys Farrell", side: "1", shirt: "7",
  pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, threes: 0, fgm: 0, fga: 0, fta: 0, ...o,
});
const keys = (alerts: Array<{ eventKey: string }>) => alerts.map((a) => a.eventKey);

test("period starts and ends give tip-off, quarter scores, half time and overtime", () => {
  n = 0;
  const events = [
    ev({ action_type: "game", sub_type: "start", period: 1, scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "start", period: 1, scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "end", period: 1, score: "20-18", scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "end", period: 2, score: "40-41", scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "end", period: 3, score: "60-58", scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "end", period: 4, score: "80-80", scoring: false, team_no: 0 }),
    ev({ action_type: "period", sub_type: "start", period: 5, period_type: "OVERTIME", score: "80-80", scoring: false, team_no: 0 }),
  ];
  const out = detectGameAlerts(game(), events, []);
  assert.deepEqual(keys(out), ["tip_off:G1", "quarter_scores:G1:1", "halftime:G1", "quarter_scores:G1:3", "overtime:G1:1"]);
  assert.equal(out.find((a) => a.alertKey === "halftime")!.body, "BAT lead GCK 41–40");
  assert.equal(out.find((a) => a.alertKey === "overtime")!.body, "GCK and BAT level 80–80 after the 4th");
});

test("a comeback is down 15 or more, then within 3; a close finish is within 5 in the last 3 minutes", () => {
  n = 0;
  const events = [
    ev({ period: 2, score: "10-26", team_no: 2 }),
    ev({ period: 3, score: "50-52", team_no: 1 }),
    ev({ period: 4, clock: "04:00:00", score: "70-72", team_no: 1 }),
    ev({ period: 4, clock: "02:30:00", score: "74-72", team_no: 1 }),
    ev({ period: 4, clock: "02:00:00", score: "76-72", team_no: 1 }),
  ];
  const out = detectGameAlerts(game(), events, []);
  assert.deepEqual(keys(out), ["comeback:G1:1", "close_finish:G1"]);
  assert.equal(out[0].title, "Comeback: Gloucester City Kings 🔥");
  assert.equal(out[0].body, "Were down 16, now within 2\nGCK trail BAT 50–52 · 5:00 Q3");
  assert.equal(out[1].body, "GCK lead BAT 74–72 · 2:30 Q4");
});

test("upset: a side 5+ places lower leading in the 4th, once there are enough games", () => {
  n = 0;
  const events = [ev({ period: 3, score: "50-40" }), ev({ period: 4, score: "52-40" }), ev({ period: 4, score: "54-40" })];
  const standings = { home: { position: 8, played: 6 }, away: { position: 2, played: 6 } };
  const out = detectGameAlerts(game(), events, [], standings);
  assert.deepEqual(keys(out), ["upset:G1"]);
  assert.equal(out[0].body, "GCK (8th) lead BAT (2nd) 52–40 · 5:00 Q4");
  assert.equal(detectGameAlerts(game(), events, [], { home: { position: 8, played: 2 }, away: { position: 2, played: 6 } }).length, 0);
  const at = (home: number, away: number) =>
    detectGameAlerts(game(), events, [], { home: { position: home, played: 6 }, away: { position: away, played: 6 } }).length;
  assert.equal(at(7, 2), 1);
  assert.equal(at(6, 2), 0);
  assert.equal(at(2, 8), 0);
});

test("a go-ahead basket in the last 24 seconds is a game-winner, named from the box score by shirt", () => {
  n = 0;
  const events = [
    ev({ clock: "00:20:00", score: "80-81", team_no: 2, shirt_number: "11" }),
    ev({ clock: "00:03:40", score: "82-81", team_no: 1, shirt_number: "7" }),
    ev({ action_type: "game", sub_type: "end", clock: "00:00:00", score: "82-81", scoring: false, team_no: 0 }),
  ];
  const final = game({ status: "final", finalDetectedAt: "2026-12-08T20:05:00Z", home: { ...game().home, score: 82 }, away: { ...game().away, score: 81 } });
  const out = detectGameAlerts(final, events, [line({ pts: 12, fga: 9, fgm: 5 })]);
  const winner = out.find((a) => a.alertKey === "game_winner")!;
  assert.equal(winner.playerId, "p1");
  assert.equal(winner.title, "Game-winner: R. Farrell 🎯");
  assert.equal(winner.body, "Go-ahead basket with 3.4s left\nGCK beat BAT 82–81");
  // A late basket that doesn't change who leads is not a game-winner.
  n = 0;
  const notOne = [ev({ clock: "00:40:00", score: "82-79", team_no: 1 }), ev({ clock: "00:02:00", score: "82-81", team_no: 2 })];
  assert.equal(detectGameAlerts(final, notOne, []).some((a) => a.alertKey === "game_winner"), false);
});

test("milestones only while live or at full time, grouped so the biggest wins", () => {
  const p = line({ pts: 31, reb: 10, ast: 10, fga: 20, fgm: 12, threes: 6 });
  const live = detectGameAlerts(game(), [], [p]);
  assert.deepEqual(keys(live).sort(), [
    "assists_10:G1:p1", "double_double:G1:p1", "points_20:G1:p1", "points_30:G1:p1", "threes_6:G1:p1", "triple_double:G1:p1",
  ]);
  assert.deepEqual(live.filter((a) => a.group?.key === "points:p1").map((a) => a.group!.rank), [20, 30]);
  const p30 = live.find((a) => a.alertKey === "points_30")!;
  assert.equal(p30.title, "R. Farrell: 31 points 🤯");
  assert.equal(p30.body, "31 pts, 10 reb, 10 ast, 6 3PM\nGCK v BAT");
  // With play-by-play, the last line is the score from the player's side and the clock.
  n = 0;
  const away = line({ playerId: "p9", name: "Sam Jones", side: "2", pts: 20, reb: 3 });
  const withPlays = detectGameAlerts(game(), [ev({ period: 3, clock: "04:12:00", score: "52-50" })], [away]);
  assert.equal(withPlays.find((a) => a.alertKey === "points_20")!.body, "20 pts, 3 reb\nBAT trail GCK 50–52 · 4:12 Q3");
  assert.equal(detectGameAlerts(game({ status: "scheduled" }), [], [p]).length, 0);
});

test("full time: the score and the winners' best player, the top performer and perfect shooting", () => {
  const final = game({ status: "final", finalDetectedAt: "2026-12-08T20:05:00Z", home: { ...game().home, score: 90 }, away: { ...game().away, score: 70 } });
  const out = detectGameAlerts(final, [], [
    line({ playerId: "p1", pts: 18, reb: 2, fga: 8, fgm: 8 }),
    line({ playerId: "p2", name: "Sam Jones", side: "2", pts: 30, reb: 12, ast: 0, fga: 25, fgm: 11 }),
  ]);
  assert.equal(out[0].eventKey, "final:G1");
  // Line 3 is the winning side's best player, even when the game's best was on the losing side.
  assert.equal(out[0].body, "GCK beat BAT 90–70\nR. Farrell: 18 pts, 2 reb");
  const top = out.find((a) => a.alertKey === "top_performer")!;
  assert.equal(top.playerId, "p2");
  assert.equal(top.title, "Top performer: S. Jones ⭐");
  assert.equal(top.body, "30 pts, 12 reb\nBAT lost to GCK 70–90");
  assert.equal(out.find((a) => a.alertKey === "perfect_shooting")!.title, "R. Farrell: 8 of 8 shooting 🎯");
});

test("short names: initial and surname, particles kept, short names left alone", async () => {
  const { shortName } = await import("../shared/gameAlerts");
  assert.equal(shortName("Xaviera Alexandria Dyer"), "X. Dyer");
  assert.equal(shortName("Isabel Vilolo Dos Santos"), "I. Dos Santos");
  assert.equal(shortName("Jj Williams-Clifford"), "J. Williams-Clifford");
  assert.equal(shortName("K. Farrell"), "K. Farrell");
  assert.equal(shortName("Nene"), "Nene");
});

test("every alert type has exactly one emoji at the end of its title", async () => {
  const { ALERT_EMOJI } = await import("../shared/gameAlerts");
  const { NOTIFICATION_ALERTS } = await import("../shared/notificationAlerts");
  for (const a of NOTIFICATION_ALERTS) {
    assert.ok(ALERT_EMOJI[a.key], `no emoji for ${a.key}`);
    assert.equal(Array.from(new Intl.Segmenter().segment(ALERT_EMOJI[a.key])).length, 1, a.key);
  }
});

test("short codes in score lines, the competition's tag on game titles", async () => {
  const { teamCode, competitionTag } = await import("../shared/gameAlerts");
  const final = game({ status: "final", finalDetectedAt: "2026-12-08T20:05:00Z", home: { ...game().home, score: 90 }, away: { ...game().away, score: 70 } });
  const out = detectGameAlerts(final, [], [line({ pts: 18, reb: 2 })]);
  assert.equal(out[0].title, "Full time – NBL1 🏁");
  assert.equal(out.find((a) => a.alertKey === "top_performer")!.title, "Top performer: R. Farrell ⭐");
  // No tag when the competition is unknown; full names when both codes match.
  const plain = detectGameAlerts(game({ ...final, competition: null, away: { ...final.away, code: "GCK" } }), [], []);
  assert.equal(plain[0].title, "Full time 🏁");
  assert.equal(plain[0].body, "Gloucester City Kings beat Bath Basketball 90–70");
  assert.equal(teamCode("KR", "KR."), "KR");
  assert.equal(teamCode("City of Birmingham", "CoB"), "COB");
  assert.equal(teamCode("Derby Trailblazers", "Derby"), "DER");
  assert.equal(teamCode("Gimli", null), "GIM");
  assert.equal(competitionTag("SLB Women Championship 2026-27"), "SLBW");
  assert.equal(competitionTag("WNBL National Cup 26-27"), "WNBL Cup");
  assert.equal(competitionTag("REBA SL 18U Bristol stop FIBA"), "REBA 18U");
  assert.equal(competitionTag("Icelandic Women's Premier League 2026-27"), "IWPL");
});

test("game-winner: the go-ahead basket with 10.1s left that stood (JJ White, Surrey v Leicester)", () => {
  n = 0;
  const events = [
    ev({ clock: "00:28:50", score: "77-77", team_no: 1, shirt_number: "2" }),
    ev({ clock: "00:10:10", score: "77-80", team_no: 2, shirt_number: "1", action_type: "3pt" }),
    ev({ clock: "00:04:40", score: "77-80", team_no: 1, success: false, action_type: "3pt" }),
  ];
  const final = game({ status: "final", finalDetectedAt: "2026-12-11T21:20:00Z", home: { ...game().home, score: 77 }, away: { ...game().away, score: 80 } });
  const out = detectGameAlerts(final, events, [line({ playerId: "jj", name: "JJ White", side: "2", shirt: "1", pts: 18 })]);
  const winner = out.find((a) => a.alertKey === "game_winner")!;
  assert.equal(winner.title, "Game-winner: J. White 🎯");
  assert.equal(winner.body, "Go-ahead basket with 10.1s left\nBAT beat GCK 80–77");
  // Out of the last 24 seconds it isn't one.
  n = 0;
  const early = [ev({ clock: "00:40:00", score: "77-80", team_no: 2 })];
  assert.equal(detectGameAlerts(final, early, []).some((a) => a.alertKey === "game_winner"), false);
});

test("runs: 10 unanswered points, once per run; a basket the other way starts a new one", () => {
  n = 0;
  const events = [
    ev({ period: 3, clock: "08:00:00", score: "40-42", team_no: 2 }),
    ev({ period: 3, clock: "07:30:00", score: "43-42", team_no: 1 }),
    ev({ period: 3, clock: "07:00:00", score: "45-42", team_no: 1 }),
    ev({ period: 3, clock: "06:30:00", score: "45-42", team_no: 2, success: false }),
    ev({ period: 3, clock: "06:00:00", score: "48-42", team_no: 1 }),
    ev({ period: 3, clock: "05:30:00", score: "50-42", team_no: 1 }),
    ev({ period: 3, clock: "05:00:00", score: "52-42", team_no: 1 }),
    ev({ period: 3, clock: "04:30:00", score: "55-42", team_no: 1 }),
    ev({ period: 3, clock: "04:00:00", score: "55-44", team_no: 2 }),
  ];
  const runs = detectGameAlerts(game(), events, []).filter((a) => a.alertKey === "run");
  assert.equal(runs.length, 1);
  assert.equal(runs[0].title, "Gloucester City Kings on a 10–0 run ⚡");
  // The run began at 40–42, so 50–42 is 10–0.
  assert.equal(runs[0].body, "GCK lead BAT 50–42 · 5:30 Q3");
  assert.equal(runs[0].side, 1);
  // A run first passing 10 with a three reads "an 11–0 run".
  assert.equal(detectGameAlerts(game(), [...events.slice(0, 5), ev({ period: 3, score: "51-42", team_no: 1 })], []).find((a) => a.alertKey === "run")!.title, "Gloucester City Kings on an 11–0 run ⚡");
});

test("short names keep suffixes and spell out a very short surname's first name", async () => {
  const { shortName } = await import("../shared/gameAlerts");
  assert.equal(shortName("Erik Reynolds Ii"), "E. Reynolds II");
  assert.equal(shortName("Deante Johnson Jr"), "D. Johnson Jr");
  assert.equal(shortName("Maxwell Lewis Iii"), "M. Lewis III");
  assert.equal(shortName("Chieh Ou"), "Chieh Ou");
  assert.equal(shortName("William Lee"), "William Lee");
  assert.equal(shortName("Michael Diggins Jr."), "M. Diggins Jr");
});

test("quarter and half-time alerts name the top scorer so far, from the play-by-play", () => {
  n = 0;
  const events = [
    ev({ period: 1, score: "3-0", team_no: 1, action_type: "3pt", shirt_number: "7" }),
    ev({ period: 1, score: "3-2", team_no: 2, action_type: "2pt", shirt_number: "11", player_name: "S. Jones" }),
    ev({ period: 1, score: "3-4", team_no: 2, action_type: "2pt", shirt_number: "11", player_name: "S. Jones" }),
    ev({ period: 1, score: "3-5", team_no: 2, action_type: "freethrow", shirt_number: "11", player_name: "S. Jones" }),
    ev({ period: 1, score: "3-5", team_no: 2, action_type: "freethrow", shirt_number: "11", success: false }),
    ev({ action_type: "period", sub_type: "end", period: 1, score: "3-5", scoring: false, team_no: 0 }),
  ];
  const out = detectGameAlerts(game(), events, [line({ playerId: "p9", name: "Sam Jones", side: "2", shirt: "11", pts: 5 })]);
  assert.equal(out.find((a) => a.alertKey === "quarter_scores")!.body, "BAT lead GCK 5–3\nTop scorer: S. Jones (BAT), 5 pts");
});
