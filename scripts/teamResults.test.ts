// Run with: npx tsx --test scripts/teamResults.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { recordLabel, recordOf, teamGameResults, type PlayerRow, type TeamRow } from "../shared/teamResults";
import { retryQuery } from "../client/src/lib/retryQuery";

let n = 0;
const row = (game_key: string, team_name: string, spoints: number, player_id = `p${++n}`): PlayerRow & { player_id: string } =>
  ({ id: `row${++n}`, game_key, team_name, spoints, player_id });
const isUs = (name: string) => name === "Bristol Flyers";
const ours = [row("g1", "Bristol Flyers", 80), row("g2", "Bristol Flyers", 70)];
const theirs = [row("g1", "London Lions", 75), row("g2", "Surrey 89ers", 90)];
const sides: TeamRow[] = [
  { game_key: "g1", name: "Bristol Flyers", side: "1" }, { game_key: "g1", name: "London Lions", side: "2" },
  { game_key: "g2", name: "Surrey 89ers", side: "1" }, { game_key: "g2", name: "Bristol Flyers", side: "2" },
];
const record = (r: ReturnType<typeof teamGameResults>) => recordLabel(recordOf(Array.from(r.values())));

test("wins, losses, home and away from full box scores", () => {
  const r = teamGameResults({ ourRows: ours, playerRows: [...ours, ...theirs], teamRows: sides, isUs });
  assert.deepEqual(r.get("g1"), { opponent: "London Lions", opponentScore: 75, isWin: true, isHome: true });
  assert.deepEqual(r.get("g2"), { opponent: "Surrey 89ers", opponentScore: 90, isWin: false, isHome: false });
  assert.equal(record(r), "1-1");
});

test("scores that didn't load are unknown, not wins", () => {
  const r = teamGameResults({ ourRows: ours, playerRows: null, teamRows: null, isUs });
  assert.deepEqual(r.get("g1"), { opponent: undefined, opponentScore: undefined, isWin: undefined, isHome: undefined });
  assert.equal(record(r), "–");
});

test("a game with only our rows is left out of the record", () => {
  const r = teamGameResults({ ourRows: ours, playerRows: [...ours, theirs[1]], teamRows: sides, isUs });
  assert.equal(r.get("g1")!.isWin, undefined);
  assert.equal(record(r), "0-1");
});

test("the schedule says who was at home when team_stats didn't load", () => {
  const homeTeams = new Map([["g1", "Bristol Flyers"], ["g2", "Surrey 89ers"]]);
  const r = teamGameResults({ ourRows: ours, playerRows: [...ours, ...theirs], teamRows: null, isUs, homeTeams });
  assert.deepEqual([r.get("g1")!.isHome, r.get("g2")!.isHome], [true, false]);
});

test("a player's points for the other side count, even if they also played for us", () => {
  const first = [row("g1", "Bristol Flyers", 60, "mover"), row("g2", "Bristol Flyers", 60)];
  const against = [row("g1", "London Lions", 50), row("g2", "London Lions", 40), row("g2", "London Lions", 25, "mover")];
  const r = teamGameResults({ ourRows: first, playerRows: [...first, ...against], teamRows: null, isUs });
  assert.equal(r.get("g2")!.opponentScore, 65);
  assert.equal(r.get("g2")!.isWin, false);
});

test("a dropped connection is tried again; a refusal is not", async () => {
  const answers = (...statuses: number[]) => {
    let calls = 0;
    return { run: async () => { const status = statuses[Math.min(calls++, statuses.length - 1)]; return { status, error: status === 200 ? null : "failed" }; }, calls: () => calls };
  };
  const flaky = answers(0, 503, 200);
  assert.equal((await retryQuery(flaky.run, [1, 1])).error, null);
  assert.equal(flaky.calls(), 3);
  const refused = answers(400);
  assert.equal((await retryQuery(refused.run, [1, 1])).status, 400);
  assert.equal(refused.calls(), 1);
  const down = answers(0);
  assert.equal((await retryQuery(down.run, [1, 1])).error, "failed");
  assert.equal(down.calls(), 3);
});
