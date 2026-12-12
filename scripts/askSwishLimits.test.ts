/** npx tsx --test scripts/askSwishLimits.test.ts (no database needed) */
import test from "node:test";
import assert from "node:assert/strict";
import { LIMITS, fullWindow, limitMessage, londonMidnight, parseLimits, windowReset, windowStart } from "../server/askSwish/limits";
import { quotaLine } from "../client/src/lib/askQuotaLine";
import type { AskQuota } from "../shared/askSwish";

const at = (iso: string) => Date.parse(iso);
const iso = (t: number) => new Date(t).toISOString();
const none = { hour: 0, day: 0, week: 0, month: 0 };

test("free is one a day, Swish+ ten, coaches twenty", () => {
  assert.equal(fullWindow({ ...none, day: 19 }, LIMITS.pro), null);
  assert.equal(fullWindow({ ...none, day: 20 }, LIMITS.pro), "day");
  assert.equal(LIMITS.free.day, 1);
  assert.equal(LIMITS.plus.day, LIMITS.free.day * 10);
  assert.equal(fullWindow(none, LIMITS.free), null);
  assert.equal(fullWindow({ ...none, day: 1 }, LIMITS.free), "day");
  assert.equal(fullWindow({ ...none, day: 9 }, LIMITS.plus), null);
  assert.equal(fullWindow({ ...none, day: 10 }, LIMITS.plus), "day");
});

test("a window with no limit never fills", () => {
  assert.equal(fullWindow({ ...none, hour: 999, week: 999, month: 999 }, LIMITS.free), null);
});

test("the day turns over at UK midnight, winter and summer", () => {
  assert.equal(iso(londonMidnight(at("2026-12-12T23:59:00Z"))), "2026-12-12T00:00:00.000Z");
  assert.equal(iso(londonMidnight(at("2026-07-10T23:30:00Z"))), "2026-07-10T23:00:00.000Z"); // 00:30 on the 11th
  assert.equal(iso(windowReset("day", at("2026-07-10T12:00:00Z"), 0)), "2026-07-10T23:00:00.000Z");
  assert.equal(iso(windowReset("day", at("2026-12-31T20:00:00Z"), 0)), "2027-01-01T00:00:00.000Z");
});

test("clock-change days", () => {
  // Forward on 28 March 2027, back on 25 October 2026.
  assert.equal(iso(londonMidnight(at("2027-03-28T12:00:00Z"))), "2027-03-28T00:00:00.000Z");
  assert.equal(iso(londonMidnight(at("2027-03-28T12:00:00Z"), 1)), "2027-03-28T23:00:00.000Z");
  assert.equal(iso(londonMidnight(at("2026-10-25T12:00:00Z"))), "2026-10-24T23:00:00.000Z");
  assert.equal(iso(londonMidnight(at("2026-10-25T12:00:00Z"), 1)), "2026-10-26T00:00:00.000Z");
});

test("other windows still roll", () => {
  const now = at("2026-12-12T12:00:00Z");
  assert.equal(now - windowStart("hour", now), 3600e3);
  assert.equal(windowReset("hour", now, now - 600e3), now + 3000e3);
});

test("a bad override falls back, including the old three-number form", () => {
  for (const raw of [undefined, "", "5,30,80", "a,b,c,d", "0,0,0,0", "1,,3,4", "-1,2,3,4"]) assert.deepEqual(parseLimits(raw, LIMITS.free), LIMITS.free);
  assert.deepEqual(parseLimits("0,3,0,0", LIMITS.free), { hour: 0, day: 3, week: 0, month: 0 });
});

test("wording", () => {
  assert.equal(limitMessage("free", "day", null), "You've used your free question for today. You can ask again tomorrow, or Swish+ gives you 10 a day.");
  assert.equal(limitMessage("plus", "day", null), "You've used your 10 questions for today. You can ask again tomorrow.");
  assert.equal(limitMessage("pro", "day", null), "You've used your 20 questions for today. You can ask again tomorrow.");
});

test("the allowance line", () => {
  const w = (used: number, max: number) => ({ used, max });
  const q = (over: Partial<AskQuota>): AskQuota => ({ tier: "free", hour: w(0, 0), day: w(0, 1), week: w(0, 0), month: w(0, 0), exhausted: null, resetAt: null, ...over });
  assert.equal(quotaLine(q({})), "1 of 1 free question left today");
  assert.equal(quotaLine(q({ exhausted: "day" })), null);
  assert.equal(quotaLine(q({ tier: "plus", day: w(3, 10) })), null);
  assert.equal(quotaLine(q({ tier: "plus", day: w(8, 10) })), "2 of 10 questions left today");
});
