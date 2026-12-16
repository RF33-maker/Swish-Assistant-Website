// Run with: npx tsx --test scripts/prepPlayerScout.test.ts
// Swish+ Pro for players: the opponent's top five, with strengths and weaknesses
// measured against the league's regulars, and the Wednesday prep in the inbox.
import test from "node:test";
import assert from "node:assert/strict";
import { leagueBaseline, minutesOf, percentile, scoutPlayer, type BoxLine } from "../server/prep/playerScout";
import { buildPrepReport } from "../server/prep/prepRules";
import { possessive, prepInboxItem, weekdayOf } from "../server/prep/prepInbox";

const zero = { spoints: 0, sfieldgoalsmade: 0, sfieldgoalsattempted: 0, stwopointersmade: 0, stwopointersattempted: 0, sthreepointersmade: 0, sthreepointersattempted: 0, sfreethrowsmade: 0, sfreethrowsattempted: 0, sreboundstotal: 0, sreboundsoffensive: 0, sassists: 0, sturnovers: 0, ssteals: 0, sblocks: 0, sfoulspersonal: 0 };
const line = (player: string, game: string, mins: string, s: Partial<BoxLine> = {}): BoxLine => ({ player_id: player, game_key: game, sminutes: mins, ...zero, ...s });

/**
 * 20 regulars, 3 games each, 20 minutes a game. Player i scores i a game, takes 5 threes and makes
 * i/4 of them (rounded), 4 free throws a game, i/5 turnovers and 2 fouls a game.
 */
function league(): BoxLine[] {
  const out: BoxLine[] = [];
  for (let i = 0; i < 20; i++) {
    for (const g of ["g1", "g2", "g3"]) {
      const m3 = Math.round(i / 4);
      out.push(line(`p${i}`, g, "20:00", {
        spoints: i, sthreepointersattempted: 5, sthreepointersmade: m3, stwopointersattempted: 6, stwopointersmade: 3,
        sfieldgoalsattempted: 11, sfieldgoalsmade: 3 + m3, sfreethrowsattempted: 4, sfreethrowsmade: 3,
        sreboundstotal: 4, sreboundsoffensive: 1, sassists: 2, sturnovers: i / 5, ssteals: 1, sblocks: 0.5, sfoulspersonal: 2,
      }));
    }
  }
  // Not regulars: one game only, or 5 minutes a game, or did not play.
  out.push(line("oneGame", "g1", "30:00", { spoints: 40 }));
  out.push(line("bench", "g1", "5:00", { spoints: 2 }), line("bench", "g2", "4:00"), line("dnp", "g1", "0:00"), line("dnp", "g2", "0:00"));
  return out;
}

test("minutes parse from the box score's mm:ss", () => {
  assert.equal(minutesOf("23:30"), 23.5);
  assert.equal(minutesOf("0:00"), 0);
  assert.equal(minutesOf(null), 0);
  assert.equal(minutesOf("12"), 12);
});

test("the baseline: regulars only, per-game means and pooled shooting", () => {
  const b = leagueBaseline(league());
  assert.equal(b.regulars, 20, "one-game, 5-minute and DNP players are not regulars");
  assert.equal(b.withMinutes, true);
  assert.equal(b.metrics.ppg!.avg, 9.5);
  assert.equal(b.metrics.ppg!.values.length, 20);
  assert.equal(Math.round(b.metrics.ftPct!.avg), 75);
  // A duplicated row for one game counts once.
  const dup = leagueBaseline([...league(), line("p0", "g1", "20:00", { spoints: 99 })]);
  assert.equal(dup.metrics.ppg!.avg, 9.5);
});

test("a competition too small to compare has no metrics; box scores without minutes still count games", () => {
  assert.deepEqual(leagueBaseline(league().filter((l) => /^p[0-9]$/.test(l.player_id!))).metrics, {}, "10 regulars is under 12");
  const noMinutes = leagueBaseline(league().map((l) => ({ ...l, sminutes: null })));
  assert.equal(noMinutes.withMinutes, false);
  assert.equal(noMinutes.regulars, 20, "without minutes a line with no stat is not a game played");
});

test("percentile counts ties as half", () => {
  assert.equal(percentile([1, 2, 3, 4], 4), 87.5);
  assert.equal(percentile([1, 2, 3, 4], 0), 0);
  assert.equal(percentile([1, 1, 1, 1], 1), 50);
});

const card = (over: Record<string, any> = {}) => ({
  name: "Star Guard", shirt: "3", gp: 9, starts: 9, mpg: 30, onRecentRoster: true,
  ppg: 9.5, fgaPg: 11, fgPct: 40, twoPct: 50, threePct: 25, threeAttempts: 45, threePaPg: 5,
  ftPct: 75, ftaPg: 4, rebPg: 4, orebPg: 1, astPg: 2, tovPg: 2, stlPg: 1, blkPg: 0.5, foulsPg: 2,
  gamesWith4PlusFouls: 0, fouledOut: 0, assistedShareOfMakes: 55, commonTurnovers: [],
  ...over,
});

test("strengths: a number, and how it compares with the league's regulars", () => {
  const b = leagueBaseline(league());
  const s = scoutPlayer(card({ ppg: 19.5, threePct: 85, ftaPg: 4 }), b);
  assert.deepEqual(s.strengths.map((n) => n.key), ["ppg", "threePct"]);
  assert.deepEqual(s.strengths[0], { key: "ppg", label: "Scoring", value: "19.5 points a game", compare: "More than 95% of league regulars · league 9.5", n: 19.5 });
  assert.equal(s.strengths[1].value, "85% on 5.0 a game");
  assert.match(s.strengths[1].compare!, /^More than \d+% of league regulars · league \d+%$/);
});

test("weaknesses: cold shooting, turnovers with their usual kind, foul trouble", () => {
  const b = leagueBaseline(league());
  const s = scoutPlayer(card({ threePct: 5, tovPg: 4.5, commonTurnovers: [{ type: "badpass", n: 12 }], gamesWith4PlusFouls: 5, fouledOut: 2, foulsPg: 3.6 }), b);
  assert.deepEqual(s.weaknesses.map((n) => n.key).sort(), ["foulTrouble", "threePct", "tovPg"]);
  const tov = s.weaknesses.find((n) => n.key === "tovPg")!;
  assert.equal(tov.value, "4.5 a game, most often bad passes");
  assert.equal(tov.compare, "More than 95% of league regulars · league 1.9", "above every regular still reads 95%");
  const fouls = s.weaknesses.find((n) => n.key === "foulTrouble")!;
  assert.equal(fouls.value, "4+ fouls in 5 of 9 games, fouled out of 2");
  assert.equal(fouls.compare, "3.6 fouls a game · league 2.0");
  const three = s.weaknesses.find((n) => n.key === "threePct")!;
  assert.match(three.compare!, /^Lower than \d+% of league regulars/);
});

test("too few attempts never makes a shooting strength or weakness", () => {
  const b = leagueBaseline(league());
  const s = scoutPlayer(card({ threePct: 80, threeAttempts: 5, threePaPg: 0.6, ftPct: 30, ftaPg: 1 }), b);
  assert.ok(!s.strengths.some((n) => n.key === "threePct"));
  assert.ok(!s.weaknesses.some((n) => n.key === "ftPct"), "9 free throws is under the 12 needed");
});

test("rules that need no league: shot creation, no threes", () => {
  const s = scoutPlayer(card({ ppg: 14, assistedShareOfMakes: 20, threePaPg: 0.1, threeAttempts: 1, mpg: 25 }), null);
  assert.deepEqual(s.strengths, [{ key: "selfCreated", label: "Makes their own shot", value: "80% of their baskets unassisted", compare: null, n: null }], "no one number to check against a game");
  assert.deepEqual(s.weaknesses, [{ key: "noThrees", label: "Not a three-point shooter", value: "1 three in 9 games", compare: null, n: 0.1 }], "checked against the threes they take");
});

test("at most three each, the clearest first; one game is too few to say anything", () => {
  const b = leagueBaseline(league());
  const s = scoutPlayer(card({ ppg: 19, threePct: 45, ftaPg: 9, rebPg: 9, orebPg: 4, astPg: 7, stlPg: 3, blkPg: 2, tovPg: 0 }), b);
  assert.equal(s.strengths.length, 3);
  assert.equal(scoutPlayer(card({ gp: 1, ppg: 30 }), b).strengths.length, 0);
});

test("the report carries each top-five player's notes and what they were measured against", () => {
  const facts = {
    opponent: { name: "Reading Rockets", gamesAnalysed: 9, record: "7-2", recentGames: [] },
    identity: {},
    players: [card({ ppg: 19.5, threePct: 85 }), card({ name: "Wing", shirt: "11", ppg: 12 })],
  };
  const b = leagueBaseline(league());
  const r = buildPrepReport(facts, b, "Compared with 20 regulars.")!;
  assert.equal(r.comparedWith, "Compared with 20 regulars.");
  assert.deepEqual(r.players[0].strengths.map((n) => n.key), ["ppg", "threePct"]);
  assert.ok(Array.isArray(r.players[1].weaknesses));
  const bare = buildPrepReport(facts)!;
  assert.equal(bare.comparedWith, null);
  assert.deepEqual(bare.players[0].strengths, []);
});

test("the Wednesday inbox item: the day, the opponent, the five as they were, once per game", () => {
  const facts = {
    opponent: { name: "Gloucester City Kings Senior Men I", gamesAnalysed: 9, record: "7-2", dataThrough: "2026-11-08", recentGames: [] },
    identity: {},
    coachNotes: { team: "SECRET COACH NOTE" },
    players: [card({ name: "Star Guard", ppg: 19.5, threePct: 85 }), card({ name: "Wing", shirt: "11", ppg: 12 })],
  };
  const report = buildPrepReport(facts, leagueBaseline(league()), "Compared with 20 regulars.")!;
  const item = prepInboxItem({
    fixture: { gameKey: "G1", leagueId: "L1", opponent: "Gloucester City Kings Senior Men I", teamName: "Manchester Magic Senior Men", home: true, matchtime: "2026-11-14T17:30:00+00:00", competition: "NBL Division One 2026-27" },
    report,
  });
  assert.equal(weekdayOf("2026-11-14T17:30:00+00:00"), "Saturday");
  assert.equal(item.kind, "prep");
  assert.equal(item.title, "Your prep for Saturday: Gloucester City Kings");
  assert.equal(item.summary, "Gloucester City Kings' top five, with the numbers on what they do well and where they don't.");
  assert.equal(item.dedupeKey, "prep:G1", "one item per person per game");
  const body = item.body as any;
  assert.deepEqual(body.players.map((p: any) => p.name), ["Star Guard", "Wing"]);
  assert.deepEqual(body.players[0].strengths.map((n: any) => n.key), ["ppg", "threePct"]);
  assert.equal(body.comparedWith, "Compared with 20 regulars.");
  assert.equal(body.record, "7-2");
  assert.doesNotMatch(JSON.stringify(item), /SECRET/, "never a coach's notes");
});

test("possessives", () => {
  assert.equal(possessive("Gloucester City Kings"), "Gloucester City Kings'");
  assert.equal(possessive("Manchester Magic"), "Manchester Magic's");
});

test("a player who gets to the line but misses: the make rate is said once, as the weakness", () => {
  const s = scoutPlayer(card({ ftaPg: 9, ftPct: 30 }), leagueBaseline(league()));
  assert.equal(s.strengths.find((n) => n.key === "ftaPg")!.value, "9.0 free throws a game");
  assert.equal(s.weaknesses.find((n) => n.key === "ftPct")!.value, "30% on 9.0 a game");
  const good = scoutPlayer(card({ ftaPg: 9, ftPct: 75 }), leagueBaseline(league()));
  assert.equal(good.strengths.find((n) => n.key === "ftaPg")!.value, "9.0 free throws a game at 75%");
});
