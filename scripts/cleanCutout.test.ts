// Run with: npx tsx --test scripts/cleanCutout.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { cleanCutoutPixels } from "../client/src/lib/cleanCutout";

const W = 60;
const H = 60;
/** A dark figure running off the foot of the picture, with an outline `ring` pixels wide in another brightness. */
function figure(body: number, outline: number, ring: number) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 10; y < H; y++) for (let x = 10; x < 50; x++) {
    const edge = Math.min(x - 10, 49 - x, y - 10) < ring;
    data.set([edge ? outline : body, edge ? outline : body, edge ? outline : body, 255], (y * W + x) * 4);
  }
  return data;
}
const at = (d: Uint8ClampedArray, x: number, y: number) => Array.from(d.slice((y * W + x) * 4, (y * W + x) * 4 + 4));

test("a white outline takes the player's own colour and the mask softens", () => {
  const d = figure(40, 255, 2);
  assert.equal(cleanCutoutPixels(d, W, H), true);
  for (let x = 0; x < W; x++) {
    const [r, , , a] = at(d, x, 30);
    if (a > 0) assert.ok(r <= 45, `pixel ${x} is still ${r}`);
  }
  assert.ok(at(d, 10, 30)[3] < 255 && at(d, 10, 30)[3] > 0);
  assert.equal(at(d, 30, 30)[3], 255);
});

test("the foot of the picture isn't an outline, so the body still reaches it", () => {
  const d = figure(40, 255, 2);
  cleanCutoutPixels(d, W, H);
  assert.equal(at(d, 30, H - 1)[3], 255);
});

test("a clean cut-out, or a player in a white kit, is left alone", () => {
  for (const same of [40, 250]) {
    const d = figure(same, same, 2);
    const before = Uint8ClampedArray.from(d);
    assert.equal(cleanCutoutPixels(d, W, H), false);
    assert.deepEqual(d, before);
  }
});
