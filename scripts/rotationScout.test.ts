// Rotation-based lineup scouting maths.
// Run: npx tsx --test scripts/rotationScout.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clockSecs,
  defenseProfile,
  elapsedSecs,
  gameClockLabel,
  likelyMatchups,
  lineupsInWindow,
  rotationProfile,
  sharesAtLeast,
  shotGeometry,
  shotZone,
  shotsByStint,
  tacticalNotes,
  teamGames,
  lastGames,
  unitKey,
  usualWindows,
  windowLabel,
  type LineupStintRow,
  type ShotRow,
} from "../server/rotationScout";

let seq = 0;
function stint(game: string, ids: string[], start: number, end: number, o: Partial<LineupStintRow> = {}): LineupStintRow {
  seq += 1;
  return {
    id: `s${seq}`,
    game_key: game,
    team_id: "T",
    lineup_key: unitKey(ids),
    lineup_player_ids: ids,
    lineup_names: ids.map((i) => i.toUpperCase()),
    period: Math.floor(start / 600) + 1,
    start_action: seq * 10,
    end_action: seq * 10 + 9,
    start_game_secs: start,
    end_game_secs: end,
    seconds_played: end - start,
    points_against: 0,
    possessions_against: 0,
    dreb: 0,
    steals: 0,
    blocks: 0,
    opp_fg2_made: 0,
    opp_fg2_attempted: 0,
    opp_fg3_made: 0,
    opp_fg3_attempted: 0,
    opp_ft_made: 0,
    opp_ft_attempted: 0,
    opp_oreb: 0,
    opp_turnovers: 0,
    ...o,
  };
}

const STARTERS = ["a", "b", "c", "d", "e"];
const BENCH = ["a", "b", "c", "d", "f"]; // f checks in for e

/** A full game: starters to 7:00 (420s), then f in for e until the end of Q1, then starters to 2400. */
function game(key: string, subAt = 420): LineupStintRow[] {
  return [stint(key, STARTERS, 0, subAt), stint(key, BENCH, subAt, 600), stint(key, STARTERS, 600, 2400)];
}

test("clock and elapsed seconds", () => {
  assert.equal(clockSecs("05:17:00"), 317);
  assert.equal(clockSecs("10:00"), 600);
  assert.equal(clockSecs("00:03:50"), 3.5);
  assert.equal(clockSecs("bad"), null);
  assert.equal(elapsedSecs(1, "10:00"), 0);
  assert.equal(elapsedSecs(1, "03:00:00"), 420);
  assert.equal(elapsedSecs(3, "05:00"), 1500);
  assert.equal(elapsedSecs(5, "05:00"), 2400);
  assert.equal(gameClockLabel(420), "Q1 3:00");
  assert.equal(windowLabel(7, 7), "Q1, 3:00 to 2:00");
  assert.equal(windowLabel(9, 10), "Q1 1:00 to Q2 9:00");
});

test("team games: newest first, incomplete ones flagged", () => {
  const rows = [...game("G1"), ...game("G2"), stint("G3", STARTERS, 0, 1200)];
  const at = new Map([["G1", "2026-10-01"], ["G2", "2026-11-01"], ["G3", "2026-12-01"]]);
  const g = teamGames(rows, "T", at);
  assert.deepEqual(g.map((x) => x.gameKey), ["G3", "G2", "G1"]);
  assert.equal(g[0].complete, false);
  assert.deepEqual(lastGames(g, 1).map((x) => x.gameKey), ["G2"]);
});

test("rotation profile: slot shares, and when-playing leaves missed games out", () => {
  const rows = [...game("G1"), ...game("G2"), ...game("G3", 450), ...game("G4")];
  // f misses G4: remove f's stint by making the bench unit the starters there
  rows.filter((r) => r.game_key === "G4" && r.lineup_player_ids!.includes("f")).forEach((r) => {
    r.lineup_player_ids = STARTERS;
    r.lineup_names = STARTERS.map((x) => x.toUpperCase());
  });
  const prof = rotationProfile(rows, "T", ["G1", "G2", "G3", "G4"]);
  const f = prof.find((p) => p.playerId === "f")!;
  assert.equal(f.gamesPlayed, 3);
  assert.equal(f.gamesLooked, 4);
  assert.equal(f.slots[6], 0);
  // slot 7 (420-480): on fully in G1, G2; half in G3 (from 450); missing G4
  assert.equal(f.slots[7], Math.round(((1 + 1 + 0.5) / 4) * 1000) / 1000);
  assert.equal(f.slotsWhenPlaying[7], Math.round(((1 + 1 + 0.5) / 3) * 1000) / 1000);
  assert.equal(f.slotsWhenPlaying[9], 1);
  assert.equal(f.slotsWhenPlaying[10], 0);
  assert.equal(f.slotGames[7], 0.75); // G3 had 30s in slot 7
  const a = prof.find((p) => p.playerId === "a")!;
  assert.equal(a.mpg, 40);
  assert.ok(a.slots.every((v) => v === 1));
});

test("usual windows: runs above the threshold, cut at quarter breaks and at four minutes", () => {
  const slots = new Array(40).fill(0);
  for (let k = 7; k <= 13; k++) slots[k] = 0.9; // Q1 3:00 to Q2 6:00
  const w = usualWindows(slots, 0.5);
  assert.deepEqual(w.map((x) => [x.fromSlot, x.toSlot]), [[7, 9], [10, 13]]);
  assert.equal(w[0].label, "Q1, 3:00 to 0:00");
  assert.equal(w[1].starts, true);
  const long = new Array(40).fill(1);
  assert.equal(usualWindows(long).length, 12); // each quarter: 4 + 4 + 2
});

test("lineups in a window: ranking, confidence, near-identical units and core", () => {
  const rows = [...game("G1"), ...game("G2"), ...game("G3")];
  // G3: g instead of f
  rows.filter((r) => r.game_key === "G3" && r.lineup_player_ids!.includes("f")).forEach((r) => {
    r.lineup_player_ids = ["a", "b", "c", "d", "g"];
  });
  const read = lineupsInWindow(rows, "T", ["G1", "G2", "G3"], 420, 480);
  assert.equal(read.units[0].key, unitKey(BENCH));
  assert.equal(read.units[0].games, 2);
  assert.equal(read.units[0].nearGames, 3); // abcdg shares four with abcdf
  assert.equal(read.units[0].confidence, 0.67);
  assert.equal(read.settled, true);
  assert.deepEqual(read.core.map((c) => c.playerId).sort(), ["a", "b", "c", "d"]);
  assert.equal(read.likely!.key, unitKey(BENCH));
  assert.equal(read.likely!.nearGames, 3);
  assert.equal(read.presence.find((p) => p.playerId === "f")!.share, 0.67);
  assert.ok(sharesAtLeast(unitKey(BENCH), unitKey(STARTERS)));
  assert.ok(!sharesAtLeast(unitKey(BENCH), unitKey(["a", "b", "x", "y", "z"])));
});

test("an unsettled window says so", () => {
  const rows = [
    ...game("G1"),
    stint("G2", ["a", "b", "c", "x", "y"], 0, 2400),
    stint("G3", ["a", "b", "c", "p", "q"], 0, 2400),
  ];
  const read = lineupsInWindow(rows, "T", ["G1", "G2", "G3"], 420, 480);
  assert.equal(read.settled, false);
  assert.equal(read.units.length, 3);
  assert.equal(read.likely!.nearGames, 1);
});

test("matchups: closest position first, then minutes", () => {
  const m = likelyMatchups(2, [
    { playerId: "g1", name: "G", scale: 1, share: 0.9 },
    { playerId: "f1", name: "F", scale: 2, share: 0.4 },
    { playerId: "f2", name: "F2", scale: 2.25, share: 0.8 },
    { playerId: "u", name: "U", scale: null, share: 1 },
  ]);
  assert.deepEqual(m.map((x) => x.playerId), ["f1", "f2"]);
  const guess = likelyMatchups(null, [
    { playerId: "a", name: "A", scale: 1, share: 0.3 },
    { playerId: "b", name: "B", scale: 3, share: 0.9 },
  ]);
  assert.equal(guess[0].playerId, "b");
});

test("shot zones from court position", () => {
  const z = (type: string, x: number | null, y: number | null, sub = "jumpshot") => shotZone({ action_type: type, sub_type: sub, x, y });
  assert.equal(z("2pt", 6, 50), "rim"); // under the basket
  assert.equal(z("2pt", 15, 50), "paint"); // 4.2 m out, in the lane
  assert.equal(z("2pt", 20, 20), "mid"); // outside the lane
  assert.equal(z("3pt", 5, 3), "corner3");
  assert.equal(z("3pt", 95, 97), "corner3"); // the other end, other side
  assert.equal(z("3pt", 30, 50), "above3");
  assert.equal(z("3pt", 5, 50), "above3"); // a mis-placed three by the basket is not a corner three
  assert.equal(z("2pt", null, null, "dunk"), "rim"); // no position: only shots that can't be wrong get a zone
  assert.equal(z("2pt", null, null, "jumpshot"), null);
  assert.equal(z("3pt", null, null), null);
  assert.equal(z("freethrow", 6, 50), null);
  const g = shotGeometry(5.625, 50);
  assert.ok(g.dist < 0.01);
});

test("shots land in the defending unit's stint, and the profile adds up", () => {
  const s1 = stint("G1", STARTERS, 0, 300, { possessions_against: 10, points_against: 14, opp_fg2_made: 4, opp_fg2_attempted: 8, opp_fg3_made: 2, opp_fg3_attempted: 4, opp_oreb: 3, dreb: 3, opp_turnovers: 2 });
  const s2 = stint("G1", BENCH, 300, 600, { possessions_against: 10, points_against: 8 });
  const shot = (action: number, clock: string, sub: string, type: "2pt" | "3pt", ok: boolean, team = "OPP"): ShotRow => ({
    game_key: "G1", team_id: team, action_number: action, period: 1, clock, action_type: type, sub_type: sub, success: ok,
    x: sub === "layup" ? 6 : 30, y: 50,
  });
  const shots = [
    shot(s1.start_action! + 1, "09:00", "layup", "2pt", true),
    shot(s1.start_action! + 2, "08:30", "layup", "2pt", false),
    shot(s1.start_action! + 3, "08:00", "jumpshot", "3pt", true),
    shot(s1.start_action! + 4, "07:50", "jumpshot", "3pt", false, "T"), // our own shot: ignored
    shot(s2.start_action! + 1, "04:00", "jumpshot", "2pt", false),
    shot(999, "03:00", "layup", "2pt", true), // action out of range: placed by time in s2
  ];
  const by = shotsByStint([s1, s2], shots, "T");
  assert.equal(by.get(s1.id)!.length, 3);
  assert.equal(by.get(s2.id)!.length, 2);
  const p = defenseProfile([s1], by);
  assert.equal(p.drtg, 140);
  assert.equal(p.oppEfg, Math.round((1000 * (6 + 1)) / 12) / 10);
  assert.equal(p.oppOrebPct, 50);
  assert.equal(p.tovPct, 20);
  assert.equal(p.zones.rim.fga, 2);
  assert.equal(p.zones.rim.pct, 50);
  assert.equal(p.zones.above3.share, Math.round((1 / 3) * 1000) / 1000);
  assert.equal(p.zones.corner3.fga, 0);
  assert.equal(p.sample, "very small");
});

test("notes pick out real differences with enough behind them", () => {
  const base = (o: any) => ({
    stints: 10, games: 5, secs: 3000, possessions: 100, pointsAllowed: 100, drtg: 100, oppFga: 80, oppEfg: 50, oppFtRate: 25, oppOrebPct: 25, tovPct: 15,
    zones: {
      rim: { fga: 30, fgm: 15, share: 0.3, pct: 50 },
      paint: { fga: 10, fgm: 4, share: 0.1, pct: 40 },
      mid: { fga: 10, fgm: 4, share: 0.1, pct: 40 },
      corner3: { fga: 10, fgm: 4, share: 0.1, pct: 40 },
      above3: { fga: 20, fgm: 6, share: 0.2, pct: 30 },
    },
    sample: "ok" as const,
    ...o,
  });
  const team = base({});
  const unit = base({ drtg: 115, oppOrebPct: 33, zones: { ...team.zones, rim: { fga: 30, fgm: 20, share: 0.3, pct: 66.7 } } });
  const notes = tacticalNotes(unit, team, null);
  assert.ok(notes.some((n) => n.kind === "attack" && /at the rim/.test(n.text)));
  assert.ok(notes.some((n) => /offensive boards/.test(n.text)));
  assert.ok(notes.some((n) => /Leaky/.test(n.text)));
  assert.equal(tacticalNotes(team, team, null).length, 0);
  const tiny = base({ possessions: 10, oppFga: 8, drtg: 160, zones: { ...team.zones, rim: { fga: 4, fgm: 4, share: 0.5, pct: 100 } } });
  assert.equal(tacticalNotes(tiny, team, null).length, 0);
});

test("the likely five is built from presence even when no exact five repeats", () => {
  // three games, a different fifth man each time: no exact five repeats, but a-d are always there
  const rows = ["x", "y", "z"].map((fifth, i) => stint(`G${i}`, ["a", "b", "c", "d", fifth], 0, 2400));
  rows.push(stint("G0", ["a", "b", "c", "d", "x"], 0, 0)); // zero-length rows are ignored
  const read = lineupsInWindow(rows, "T", ["G0", "G1", "G2"], 420, 480);
  assert.equal(read.units[0].games, 1);
  assert.equal(read.likely!.nearGames, 3);
  assert.equal(read.likely!.games, 1);
  assert.equal(read.settled, true);
});

test("a note needs the league to agree", () => {
  const z = (pct: number) => ({ fga: 30, fgm: Math.round((30 * pct) / 100), share: 0.25, pct });
  const prof = (mid: number) => ({
    stints: 10, games: 5, secs: 3000, possessions: 100, pointsAllowed: 100, drtg: 100, oppFga: 120, oppEfg: 50, oppFtRate: 25, oppOrebPct: 25, tovPct: 15,
    zones: { rim: z(55), paint: z(40), mid: z(mid), corner3: z(36), above3: z(33) }, sample: "ok" as const,
  });
  const team = prof(17.7), unit = prof(25), league = prof(29);
  // worse than the team but better than the league: no "attack" note
  assert.equal(tacticalNotes(unit, team, league).filter((n) => /mid-range/.test(n.text)).length, 0);
  // worse than both: a note
  assert.equal(tacticalNotes(prof(40), team, league).filter((n) => n.kind === "attack" && /mid-range/.test(n.text)).length, 1);
});

test("the likely five is the candidate out there in the most games", () => {
  // e is on a lot in G1 only (most time overall); f is on in G2 and G3: abcdf is out there more often
  const rows = [
    stint("G1", ["a", "b", "c", "d", "e"], 0, 2400),
    stint("G2", ["a", "b", "c", "d", "f"], 0, 2400),
    stint("G3", ["a", "b", "c", "d", "f"], 400, 440),
    stint("G3", ["a", "b", "c", "x", "y"], 440, 480),
    stint("G3", ["a", "b", "c", "x", "y"], 0, 400),
    stint("G3", ["a", "b", "c", "x", "y"], 480, 2400),
  ];
  const read = lineupsInWindow(rows, "T", ["G1", "G2", "G3"], 420, 480);
  assert.equal(read.likely!.key, unitKey(["a", "b", "c", "d", "f"]));
  assert.equal(read.likely!.games, 1); // G2 only: 20s in G3 is under 30s
});
