// Run with: npx tsx --test scripts/gameViewers.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { formatViewers, shownViewers } from "../client/src/lib/gameViewers";

test("the count stays hidden until someone else is watching", () => {
  assert.equal(shownViewers(undefined), null);
  assert.equal(shownViewers(0), null);
  assert.equal(shownViewers(1), null);
  assert.equal(shownViewers(2), 2);
});

test("big counts are shortened and never rounded up", () => {
  assert.equal(formatViewers(2), "2");
  assert.equal(formatViewers(999), "999");
  assert.equal(formatViewers(1000), "1K");
  assert.equal(formatViewers(1290), "1.2K");
  assert.equal(formatViewers(9999), "9.9K");
  assert.equal(formatViewers(14_900), "14K");
});
