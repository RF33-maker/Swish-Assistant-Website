// Run with: npx tsx --test scripts/logoLayout.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { activeLogoLayout, fitLogoStrip, LOGO_LAYOUTS, LOGO_STRIPS } from "../client/src/lib/logoLayout";

const PULSE = 420 / 327;
const BHF = 560 / 156;
const CRY = 520 / 211;

test("a layout only applies once a logo has been added", () => {
  assert.equal(activeLogoLayout({ logo_layout: "top" }), "all");
  assert.equal(activeLogoLayout({ logo_layout: "top", sponsor_logo_urls: [""] }), "all");
  assert.equal(activeLogoLayout({ logo_layout: "top", sponsor_logo_urls: ["a.png"] }), "top");
  assert.equal(activeLogoLayout({ sponsor_logo_urls: ["a.png"] }), "all");
});

test("every strip holds one to four logos of any shape without overflowing", () => {
  const sets = [[PULSE], [BHF, CRY], [PULSE, BHF, CRY], [PULSE, BHF, CRY, 1], [6, 6, 6, 6], [0.4, 0.4], [9]];
  for (const { id } of LOGO_LAYOUTS) {
    if (id === "all") continue;
    const spec = LOGO_STRIPS[id];
    for (const aspects of sets) {
      const { boxes, gap } = fitLogoStrip(aspects, spec);
      const width = boxes.reduce((sum, box) => sum + box.width, 0) + gap * (aspects.length - 1);
      assert.ok(width <= spec.width, `${id} ${aspects}: ${width} wide`);
      assert.ok(boxes.every((box) => box.width > 0 && box.height > 0 && box.height <= spec.height), `${id} ${aspects}`);
      assert.ok(aspects.length === 1 || gap >= 20, `${id} ${aspects}: gap ${gap}`);
      boxes.forEach((box, i) => assert.ok(Math.abs(box.width / box.height - aspects[i]) / aspects[i] < 0.05, "keeps its shape"));
    }
  }
});

test("the first logo leads and the others carry equal weight", () => {
  const [pulse, bhf, cry] = fitLogoStrip([PULSE, BHF, CRY], LOGO_STRIPS.bottom).boxes.map((b) => b.width * b.height);
  assert.ok(pulse > bhf && pulse > cry);
  assert.ok(Math.abs(bhf - cry) / cry < 0.05);
});
