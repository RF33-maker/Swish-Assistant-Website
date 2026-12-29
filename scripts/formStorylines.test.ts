// Run with: npx tsx --test scripts/formStorylines.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { playerFormStorylines, storylineSentence, teamFormStorylines, teamResultsFromRows, type TeamResult } from "../client/src/lib/formStorylines";
import type { RecentGame } from "../client/src/lib/recentStandouts";

const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T19:30:00+00:00`;
/** Newest first: "WWWLL" etc. */
function results(pattern: string, from = 15): TeamResult[] {
  return pattern.split("").map((c, i) => ({ date: day(from - i), won: c === "W", pts: c === "W" ? 90 : 70, opp: c === "W" ? 75 : 80, opponent: `Opp ${i}` }));
}
const comp = "NBL Division One 2026-27";

test("a win streak names the run, margin and last loss", () => {
  const s = teamFormStorylines({ home: { team: "Reading Rockets", results: results("WWWWLW") }, away: { team: "MK", results: results("LW") }, competitionName: comp });
  const story = s.find((x) => x.id === "form-streak-home")!;
  assert.equal(story.headline, "Reading Rockets have won 4 straight");
  assert.match(story.detail, /^By 15\.0 points a game\. The last loss was to Opp 4 on 11 Dec$/);
  assert.deepEqual(story.card, { subject: "Reading Rockets", headline: "4 wins in a row", figures: [{ value: "+15.0", label: "Avg margin" }, { value: "5–1", label: "Season" }] });
});

test("a streak after a bad start is a turnaround", () => {
  const s = teamFormStorylines({ home: { team: "A", results: results("WWWLLLW") }, away: { team: "B", results: [] }, competitionName: comp });
  assert.equal(s[0].headline, "A have won 3 straight after a 1–3 start");
});

test("unbeaten, skids, snapped streaks and both on runs", () => {
  const s = teamFormStorylines({ home: { team: "A", results: results("WWWW") }, away: { team: "B", results: results("WWW") }, competitionName: comp });
  assert.equal(s.find((x) => x.id === "form-unbeaten-home")!.headline, "A are 4–0");
  assert.ok(s.some((x) => x.id === "form-collision" && x.headline === "W4 meets W3"));
  const skid = teamFormStorylines({ home: { team: "C", results: results("LLLW") }, away: { team: "D", results: results("LWWWWW") }, competitionName: comp });
  assert.equal(skid.find((x) => x.id === "form-skid-home")!.headline, "C have lost 3 straight");
  assert.equal(skid.find((x) => x.id === "form-snapped-away")!.headline, "D's 5-game winning streak ended last time out");
});

test("last five when there's no streak", () => {
  const s = teamFormStorylines({ home: { team: "A", results: results("WLWWWLL") }, away: { team: "B", results: [] }, competitionName: comp });
  assert.equal(s[0].headline, "A have won 4 of their last 5");
});

test("cups get no team form", () => {
  assert.deepEqual(teamFormStorylines({ home: { team: "A", results: results("WWWW") }, away: { team: "B", results: results("WWW") }, competitionName: "BCB Trophy 2027" }), []);
});

test("results come from team_stats rows in date order", () => {
  const rows = [
    { team_id: "a", name: "A", game_key: "g2", tot_spoints: 60 }, { team_id: "b", name: "B", game_key: "g2", tot_spoints: 70 },
    { team_id: "a", name: "A", game_key: "g1", tot_spoints: 80 }, { team_id: "c", name: "C", game_key: "g1", tot_spoints: 70 },
  ];
  const dates: Record<string, string> = { g1: day(10), g2: day(3) };
  const r = teamResultsFromRows(rows, "a", (k) => dates[k]);
  assert.deepEqual(r.map((x) => [x.opponent, x.won]), [["C", true], ["B", false]]);
});

function games(name: string, pts: number[], over: Partial<RecentGame> = {}): RecentGame[] {
  return pts.map((p, i) => ({ playerId: "p1", name, side: "home", leagueId: "L", competition: comp, date: day(15 - i), pts: p, reb: 4, ast: 2, stl: 0, blk: 0, ...over }));
}
const opts = { gameTime: new Date("2026-12-20T12:00:00Z"), currentLeagueId: "L", teams: { home: "Reading Rockets", away: "MK" } };

test("20+ in straight games is a roll at the highest bar it clears", () => {
  const s = playerFormStorylines(games("Sam Smith", [31, 27, 26, 19, 30]), opts);
  assert.equal(s[0].headline, "Sam Smith has scored 25+ in 3 straight");
  assert.equal(s[0].kind, "hot");
  assert.deepEqual(s[0].card, { subject: "Sam Smith", headline: "25+ in 3 straight", figures: [{ value: "28.0", label: "PPG" }, { value: "31", label: "High" }] });
});

test("split ids for the same night count once", () => {
  const twice = [...games("Sam Smith", [22, 21]), ...games("Sam Smith", [22, 21], { playerId: "p2" })];
  assert.deepEqual(playerFormStorylines(twice, opts), []);
});

test("heating up against the season average", () => {
  const s = playerFormStorylines(games("Sam Smith", [19, 18, 17, 6, 8]), { ...opts, seasonAverages: { home: [{ name: "Sam Smith", games: 8, pts: 11, reb: 4, ast: 2 }] } });
  assert.equal(s[0].headline, "Sam Smith is heating up");
  assert.equal(s[0].detail, "18.0 PPG over the last three games, up from 11.0 across the season");
  assert.equal(storylineSentence(s[0]), "Sam Smith is heating up. 18.0 PPG over the last three games, up from 11.0 across the season.");
});
