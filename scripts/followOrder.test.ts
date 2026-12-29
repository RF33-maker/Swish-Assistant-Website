import test from "node:test";
import assert from "node:assert/strict";
import { updatesFirst, type FaceUpdate } from "../client/src/lib/followOrder";

const row = ["you", "nbl", "slb", "eabl", "team", "player"].map((id) => ({ id }));
const order = (updates: Record<string, FaceUpdate>) => updatesFirst(row, updates).map((i) => i.id).join(" ");
const fresh = (newSince: string): FaceUpdate => ({ live: false, newSince });
const quiet: FaceUpdate = { live: false, newSince: null };

test("nothing new keeps the usual order", () => {
  assert.equal(order({}), "you nbl slb eabl team player");
  assert.equal(order({ you: quiet, slb: quiet }), "you nbl slb eabl team player");
});

test("the one with something new goes first, ahead of your own face", () => {
  assert.equal(order({ you: quiet, slb: fresh("2026-12-27T17:00:00+00:00") }), "slb you nbl eabl team player");
});

test("the most recent update leads", () => {
  assert.equal(
    order({ slb: fresh("2026-12-26T17:00:00+00:00"), player: fresh("2026-12-28T19:30:00+00:00"), team: fresh("2026-12-27T17:00:00+00:00") }),
    "player team slb you nbl eabl",
  );
});

test("updates from the same time stay in the usual order", () => {
  const at = "2026-12-27T17:00:00+00:00";
  assert.equal(order({ team: fresh(at), slb: fresh(at) }), "slb team you nbl eabl player");
});

test("a live game beats a new result", () => {
  assert.equal(order({ slb: fresh("2026-12-29T17:00:00+00:00"), team: { live: true, newSince: null } }), "team slb you nbl eabl player");
});

test("the list passed in is left alone", () => {
  updatesFirst(row, { player: fresh("2026-12-28T19:30:00+00:00") });
  assert.equal(row[0].id, "you");
});
