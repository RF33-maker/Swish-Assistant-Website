// Run with: npx tsx --test scripts/seasonRates.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { isSeasonRate, minSeasonShots, seasonRate } from "../shared/seasonRates";
import { accumulateAdvancedRow, averageAdvanced, getAdvancedLeaderSections, makeAdvancedAggregator } from "../client/src/lib/advancedStats";

const line = (fgm: number, fga: number, tpm = 0, extra: Record<string, unknown> = {}) => ({
  sfieldgoalsmade: fgm, sfieldgoalsattempted: fga, sthreepointersmade: tpm, sthreepointersattempted: tpm,
  sfreethrowsmade: 0, sfreethrowsattempted: 0, spoints: 2 * fgm + tpm, sassists: 0, sturnovers: 0, ...extra,
});
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("a season adds up shots before dividing, so a one-shot night doesn't count as a full game", () => {
  const games = [line(1, 1), line(5, 15)];
  near(seasonRate("efg_percent", games), 37.5);
  near(seasonRate("sfieldgoalspercentage", games), 37.5);
});

test("Alexander Cisse's six games come to 60%, not the 81.9% average", () => {
  const games = [line(1, 1, 1), line(1, 3), line(1, 1, 1), line(1, 2), line(3, 6, 1), line(3, 7, 1)];
  near(seasonRate("efg_percent", games), 60);
});

test("one game gives that game's own figure", () => {
  const game = line(4, 10, 2, { sfreethrowsattempted: 5, sfreethrowsmade: 4, spoints: 14, sassists: 3, sturnovers: 2 });
  near(seasonRate("efg_percent", [game]), 50);
  near(seasonRate("ts_percent", [game]), (100 * 14) / (2 * (10 + 0.44 * 5)));
  near(seasonRate("tov_percent", [game]), (100 * 2) / (10 + 0.44 * 5 + 3 + 2));
});

test("team rows use the team columns and count turnovers against possessions", () => {
  const team = (tov: number) => ({
    tot_spoints: 80, tot_sfieldgoalsmade: 30, tot_sfieldgoalsattempted: 60, tot_sthreepointersmade: 6,
    tot_sfreethrowsattempted: 20, tot_sreboundsoffensive: 10, tot_sassists: 15, tot_sturnovers: tov,
  });
  near(seasonRate("efg_percent", [team(10), team(20)]), 55);
  near(seasonRate("tov_percent", [team(10), team(20)]), (100 * 30) / (68 + 78));
});

test("a share of points counts each game by the points scored, and skips games without it", () => {
  const games = [
    { spoints: 2, pts_percent_2pt: 1 }, { spoints: 18, pts_percent_2pt: 0.5 }, { spoints: 30, pts_percent_2pt: null },
  ];
  near(seasonRate("pts_percent_2pt", games), 11 / 20);
});

test("nothing to divide by gives no figure, and assists without turnovers give the assists", () => {
  assert.equal(seasonRate("efg_percent", [line(0, 0)]), null);
  near(seasonRate("ast_to_ratio", [line(0, 0, 0, { sassists: 7 })]), 7);
  assert.equal(isSeasonRate("usage_percent"), false);
});

test("the leaders cards use the same figures, and usage still averages the games that have it", () => {
  const agg = makeAdvancedAggregator();
  [line(1, 1, 0, { usage_percent: 10, pts_percent_2pt: 1 }), line(5, 15, 0, { usage_percent: 30, pts_percent_2pt: 1 }), line(0, 0)]
    .forEach((row) => accumulateAdvancedRow(agg, row));
  const out = averageAdvanced(agg);
  near(out.efg_pct, 37.5);
  near(out.usg_pct, 20);
  near(out.pts_pct_2pt, 100);
});

test("the shot minimum grows with the season and never drops under 20", () => {
  assert.equal(minSeasonShots(2), 20);
  assert.equal(minSeasonShots(12), 24);
  assert.equal(minSeasonShots(30), 60);
  const efg = getAdvancedLeaderSections(12)[0].defs.find((d) => d.key === "efg_pct")!;
  assert.equal(efg.minLabel, "Min. 24 FGA");
  assert.equal(efg.qualifies({ total_field_goals_attempted: 20 } as any), false);
});

test("a forfeit's points, saved with no shots, don't lift true shooting", () => {
  near(seasonRate("ts_percent", [line(5, 10), line(0, 0, 0, { spoints: 20 })]), 50);
});
