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
  home: { name: "Gloucester City Kings Senior Men I", teamId: "h", score: null },
  away: { name: "Bath Basketball Senior Men", teamId: "a", score: null },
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
  assert.equal(out.find((a) => a.alertKey === "halftime")!.body, "Gloucester City Kings 40–41 Bath Basketball");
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
  assert.match(out[0].body, /were down 16 and are now within 2/);
  assert.match(out[1].body, /74–72 Bath Basketball, 2:30 left\./);
});

test("upset: the lower-placed side leading in the 4th, once there are enough games", () => {
  n = 0;
  const events = [ev({ period: 3, score: "50-40" }), ev({ period: 4, score: "52-40" }), ev({ period: 4, score: "54-40" })];
  const standings = { home: { position: 8, played: 6 }, away: { position: 2, played: 6 } };
  const out = detectGameAlerts(game(), events, [], standings);
  assert.deepEqual(keys(out), ["upset:G1"]);
  assert.match(out[0].body, /^Gloucester City Kings \(8th\) lead Bath Basketball \(2nd\) in the 4th/);
  assert.equal(detectGameAlerts(game(), events, [], { home: { position: 8, played: 2 }, away: { position: 2, played: 6 } }).length, 0);
});

test("a go-ahead basket in the last 5 seconds is a game-winner, named from the box score by shirt", () => {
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
  assert.equal(winner.body, "Rhys Farrell puts Gloucester City Kings ahead with 3.4s left. Final: Gloucester City Kings 82–81 Bath Basketball.");
  // A late basket that doesn't change who leads is not a game-winner.
  n = 0;
  const notOne = [ev({ clock: "00:20:00", score: "82-79", team_no: 1 }), ev({ clock: "00:02:00", score: "82-81", team_no: 2 })];
  assert.equal(detectGameAlerts(final, notOne, []).some((a) => a.alertKey === "game_winner"), false);
});

test("milestones only while live or at full time, grouped so the biggest wins", () => {
  const p = line({ pts: 31, reb: 10, ast: 10, fga: 20, fgm: 12, threes: 6 });
  const live = detectGameAlerts(game(), [], [p]);
  assert.deepEqual(keys(live).sort(), [
    "assists_10:G1:p1", "double_double:G1:p1", "points_20:G1:p1", "points_30:G1:p1", "threes_6:G1:p1", "triple_double:G1:p1",
  ]);
  assert.deepEqual(live.filter((a) => a.group?.key === "points:p1").map((a) => a.group!.rank), [20, 30]);
  assert.equal(live.find((a) => a.alertKey === "points_30")!.body, "Rhys Farrell has 31 points for Gloucester City Kings. Gloucester City Kings v Bath Basketball.");
  assert.equal(detectGameAlerts(game({ status: "scheduled" }), [], [p]).length, 0);
});

test("full time: the score, the top performer and perfect shooting", () => {
  const final = game({ status: "final", finalDetectedAt: "2026-12-08T20:05:00Z", home: { ...game().home, score: 90 }, away: { ...game().away, score: 70 } });
  const out = detectGameAlerts(final, [], [
    line({ playerId: "p1", pts: 18, reb: 2, fga: 8, fgm: 8 }),
    line({ playerId: "p2", name: "Sam Jones", side: "2", pts: 30, reb: 12, ast: 0, fga: 25, fgm: 11 }),
  ]);
  assert.equal(out[0].eventKey, "final:G1");
  assert.equal(out[0].body, "Gloucester City Kings 90–70 Bath Basketball");
  const top = out.find((a) => a.alertKey === "top_performer")!;
  assert.equal(top.playerId, "p2");
  assert.equal(top.body, "30 pts, 12 reb for Bath Basketball. Gloucester City Kings 90–70 Bath Basketball.");
  assert.equal(out.find((a) => a.alertKey === "perfect_shooting")!.title, "Rhys Farrell: 8 from 8");
});
