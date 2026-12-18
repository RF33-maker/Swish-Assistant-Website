// Run with: npx tsx --test scripts/liveActivities.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { activityState, type ActivityEvent } from "../shared/liveActivityState";

let n = 0;
const ev = (o: Partial<ActivityEvent>): ActivityEvent => ({
  action_number: ++n, period: 3, period_type: "REGULAR", clock: "04:12:00", action_type: "2pt", sub_type: "layup",
  score: "52-50", scoring: true, success: true, player_name: "Erik Reynolds Ii", ...o,
});

test("live: score from the play-by-play, period, clock and the last basket", () => {
  n = 0;
  const s = activityState("live", [ev({}), ev({ action_type: "rebound", scoring: false, score: "52-50", clock: "03:58:00" })], { home: 50, away: 50 });
  assert.deepEqual(s, { homeScore: 52, awayScore: 50, period: "Q3", clock: "3:58", status: "live", lastPlay: "E. Reynolds II 2PT" });
});

test("breaks read as half time or end of a quarter", () => {
  n = 0;
  const half = activityState("error", [ev({ period: 2, score: "45-44" }), ev({ period: 2, action_type: "period", sub_type: "end", scoring: false, score: "45-44" })], { home: null, away: null });
  assert.equal(half.period, "Half time");
  assert.equal(half.status, "break");
  const q1 = activityState("live", [ev({ period: 1, action_type: "period", sub_type: "end", scoring: false })], { home: null, away: null });
  assert.equal(q1.period, "End of Q1");
});

test("final uses the box-score totals and says OT; scheduled shows nothing yet", () => {
  n = 0;
  const f = activityState("final", [ev({ period: 5, period_type: "OVERTIME", score: "84-80" })], { home: 84, away: 80 });
  assert.deepEqual([f.homeScore, f.awayScore, f.period, f.status], [84, 80, "Final (OT)", "final"]);
  const s = activityState("scheduled", [], { home: null, away: null });
  assert.deepEqual([s.period, s.status, s.homeScore], ["Tip-off soon", "scheduled", 0]);
});

test("under a minute the clock keeps tenths", () => {
  n = 0;
  assert.equal(activityState("live", [ev({ period: 4, clock: "00:10:10" })], { home: null, away: null }).clock, "10.1");
});
