import test from "node:test";
import assert from "node:assert/strict";
import { rememberFor } from "../client/src/lib/rememberFor";

test("asks once until the time is up", async () => {
  let t = 0, asked = 0;
  const remember = rememberFor<number>(100, () => t);
  const ask = async () => ++asked;
  assert.deepEqual(await Promise.all([remember("a", ask), remember("a", ask)]), [1, 1]);
  t = 99;
  assert.equal(await remember("a", ask), 1);
  assert.equal(await remember("b", ask), 2);
  t = 100;
  assert.equal(await remember("a", ask), 3);
});

test("a failure is asked again", async () => {
  const remember = rememberFor<string>(100, () => 0);
  await assert.rejects(remember("a", async () => { throw new Error("timeout"); }));
  assert.equal(await remember("a", async () => "ok"), "ok");
});
