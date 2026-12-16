// Run with: npx tsx --test scripts/prepLearn.test.ts
// Swish+ Pro for players: learning from the Wednesday prep. After the game, each
// of the opponent's top five is checked against what the prep said, and players'
// votes on the cues are counted by what each cue answered.
import test from "node:test";
import assert from "node:assert/strict";
import { afterGame, checkNote, feedbackSummary, findTip, lineOf, rowsFor, type GameRow } from "../server/prep/prepLearn";

const row = (name: string, shirt: string, s: Partial<GameRow> = {}): GameRow => ({
  full_name: name, shirtnumber: shirt, team_name: "Reading Rockets", sminutes: "30:00",
  spoints: 0, sfieldgoalsmade: 0, sfieldgoalsattempted: 0, stwopointersmade: 0, stwopointersattempted: 0,
  sthreepointersmade: 0, sthreepointersattempted: 0, sfreethrowsmade: 0, sfreethrowsattempted: 0,
  sreboundstotal: 0, sreboundsoffensive: 0, sassists: 0, sturnovers: 0, ssteals: 0, sblocks: 0, sfoulspersonal: 0,
  ...s,
});

const note = (key: string, n: number | null) => ({ key, label: key, value: "", compare: null, n });

test("the game's line, summed over every row that is the player", () => {
  const rows = [row("Jules Dang Akodo", "4", { spoints: 10, sthreepointersmade: 2, sthreepointersattempted: 5, sminutes: "20:30" }), row("J. Dang Akodo", "4", { spoints: 4, sminutes: "5:00" })];
  const mine = rowsFor({ name: "Jules Dang Akodo", shirt: "4" }, rows);
  assert.equal(mine.length, 2, "the feed's two spellings of one person");
  const l = lineOf(mine);
  assert.equal(l.pts, 14);
  assert.equal(l.min, 26);
  assert.equal(l.threea, 5);
});

test("a name the key doesn't catch falls back to the shirt, only when the shirt is one person", () => {
  const rows = [row("Elvisi Dusha", "7", { spoints: 9 }), row("Someone Else", "8")];
  assert.equal(rowsFor({ name: "E. Dusha-Smith", shirt: "7" }, rows)[0].full_name, "Elvisi Dusha");
  const clash = [row("A One", "7"), row("B Two", "7")];
  assert.deepEqual(rowsFor({ name: "C Three", shirt: "7" }, clash), []);
  assert.deepEqual(rowsFor({ name: "C Three", shirt: null }, rows), []);
});

test("each read against the game: up, down or about usual, and whether it went your way", () => {
  const l = lineOf([row("X", "1", {
    spoints: 22, sthreepointersmade: 1, sthreepointersattempted: 6, sturnovers: 5, sfoulspersonal: 4,
    sfreethrowsmade: 1, sfreethrowsattempted: 2, sreboundsoffensive: 4,
  })]);
  // A strength taken away: a 42% shooter goes 1 of 6.
  assert.deepEqual(checkNote(note("threePct", 42), "strength", l), { key: "threePct", side: "strength", game: "1 of 6 from three", trend: "down", yourWay: true });
  // A strength that still hurt: 22 points against 14.3 a game.
  assert.deepEqual(checkNote(note("ppg", 14.3), "strength", l), { key: "ppg", side: "strength", game: "22 points", trend: "up", yourWay: false });
  // A weakness that showed: 5 turnovers against 3.2.
  assert.equal(checkNote(note("tovPg", 3.2), "weakness", l)!.yourWay, true);
  // Foul trouble: more fouls than usual goes your way.
  assert.equal(checkNote(note("foulTrouble", 2.8), "weakness", l)!.yourWay, true);
  // About the same: 4 offensive rebounds against 3.9.
  assert.deepEqual(checkNote(note("orebPg", 3.9), "strength", l), { key: "orebPg", side: "strength", game: "4 offensive rebounds", trend: "same", yourWay: null });
  // Too few to say: 1 of 2 free throws.
  assert.deepEqual(checkNote(note("ftPct", 53), "weakness", l), { key: "ftPct", side: "weakness", game: "1 of 2 free throws", trend: null, yourWay: null });
  // Nothing to check against: who sets up their shots.
  assert.equal(checkNote(note("assisted", null), "weakness", l), null);
  // A non-shooter's threes: shown, never coloured.
  assert.equal(checkNote(note("noThrees", 0.1), "weakness", l)!.yourWay, null);
});

test("after the game: the five, who didn't play, and every check", () => {
  const players = [
    { name: "Star Guard", shirt: "3", strengths: [note("threePct", 42), note("ppg", 14)], weaknesses: [note("tovPg", 3)] },
    { name: "Bench Hurt", shirt: "9", strengths: [note("ppg", 11)], weaknesses: [] },
  ];
  const out = afterGame(players, [row("Star Guard", "3", { spoints: 8, sthreepointersmade: 0, sthreepointersattempted: 4, sturnovers: 6 }), row("Bench Hurt", "9", { sminutes: "0:00" })]);
  assert.equal(out[0].played, true);
  assert.deepEqual(out[0].checks.map((c) => [c.key, c.yourWay]), [["threePct", true], ["ppg", true], ["tovPg", true]]);
  assert.deepEqual(out[1], { name: "Bench Hurt", played: false, line: null, checks: [] });
});

test("a vote must be on a cue that is in the prep", () => {
  const body = {
    players: [{ name: "Star Guard", tips: [{ key: "s:threePct", text: "Close out high" }, "an early test cue with no key"] }],
    teamTips: [{ key: "team:pace", text: "Sprint back" }],
  };
  assert.deepEqual(findTip(body, "Star Guard", "s:threePct"), { key: "s:threePct", text: "Close out high" });
  assert.deepEqual(findTip(body, "team", "team:pace"), { key: "team:pace", text: "Sprint back" });
  assert.equal(findTip(body, "Star Guard", "s:ppg"), null);
  assert.equal(findTip(body, "Someone", "s:threePct"), null);
  assert.equal(findTip(body, "Star Guard", ""), null);
  assert.equal(findTip(null, "team", "team:pace"), null);
});

test("votes counted by what each cue answered, and by who wrote it", () => {
  const s = feedbackSummary([
    { tip_key: "w:tovPg", tips_by: "ai", vote: 1 },
    { tip_key: "w:tovPg", tips_by: "ai", vote: 1 },
    { tip_key: "w:tovPg", tips_by: "phrasebook", vote: -1 },
    { tip_key: "s:threePct", tips_by: "ai", vote: -1 },
  ]);
  assert.deepEqual(s.byKey, [{ key: "w:tovPg", useful: 2, notForMe: 1 }, { key: "s:threePct", useful: 0, notForMe: 1 }]);
  assert.deepEqual(s.byWriter, { ai: { useful: 2, notForMe: 1 }, phrasebook: { useful: 0, notForMe: 1 } });
});
