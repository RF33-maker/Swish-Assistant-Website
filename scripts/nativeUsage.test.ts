// Run with: npx tsx --test scripts/nativeUsage.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { createNativeUsage } from "../client/src/lib/nativeUsage";

const setup = () => {
  const sent: Array<{ allowed: boolean; person?: string }> = [];
  return { sent, usage: createNativeUsage((a) => sent.push(a)) };
};

test("a yes waits until it's known who is signed in", () => {
  const { sent, usage } = setup();
  usage.setAllowed(true);
  assert.deepEqual(sent, []);
  usage.setPerson("account-1");
  assert.deepEqual(sent, [{ allowed: true, person: "account-1" }]);
});

test("a no goes straight away and never names anyone", () => {
  const { sent, usage } = setup();
  usage.setAllowed(false);
  usage.setPerson("account-1");
  assert.deepEqual(sent, [{ allowed: false }]);
});

test("changing the answer or signing out is passed on once", () => {
  const { sent, usage } = setup();
  usage.setPerson("account-1");
  usage.setAllowed(true);
  usage.setAllowed(true);
  usage.setPerson(null);
  usage.setAllowed(false);
  assert.deepEqual(sent, [{ allowed: true, person: "account-1" }, { allowed: true }, { allowed: false }]);
});
