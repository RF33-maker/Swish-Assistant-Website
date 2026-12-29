// Run with: npx tsx --test scripts/feedHealth.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { feedProblems } from "../shared/feedHealth";

test("nothing to say when both are up to date", () => {
  assert.deepEqual(feedProblems({ today: "2026-12-22", scoresReadAt: "2026-12-20T21:00:00Z", unscoredCupDates: [] }), []);
});

test("cup games without a score are counted from the oldest", () => {
  assert.deepEqual(
    feedProblems({ today: "2026-12-22", scoresReadAt: null, unscoredCupDates: ["2026-12-20", "2026-11-29"] }),
    ["2 National Cup games have no score, the oldest from 29 Nov."],
  );
});

test("scores going quiet in the season is a problem, in the summer it isn't", () => {
  const scoresReadAt = "2026-10-19T15:29:51Z";
  assert.deepEqual(feedProblems({ today: "2026-12-22", scoresReadAt, unscoredCupDates: [] }), [
    "No Division Two scores have been saved since 19 Oct.",
  ]);
  assert.deepEqual(feedProblems({ today: "2026-10-28", scoresReadAt, unscoredCupDates: [] }), []);
  assert.deepEqual(feedProblems({ today: "2026-07-15", scoresReadAt: "2026-04-20T21:00:00Z", unscoredCupDates: [] }), []);
});
