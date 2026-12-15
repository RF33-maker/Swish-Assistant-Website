// Run with: npx tsx --test scripts/prepTips.test.ts
// Swish+ Pro for players: "What you can do", the cues against the opponent's top
// five and the team. The phrasebook is always there; the model's cues replace it
// only where they pass every check.
import test from "node:test";
import assert from "node:assert/strict";
import { leagueBaseline, type BoxLine } from "../server/prep/playerScout";
import { buildPrepReport, type PrepReport } from "../server/prep/prepRules";
import { prepInboxItem, withSavedTips } from "../server/prep/prepInbox";
import { applyAiTips, cleanTip, playerBases, teamBases, tipsPrompt } from "../server/prep/prepTips";

const zero = { spoints: 0, sfieldgoalsmade: 0, sfieldgoalsattempted: 0, stwopointersmade: 0, stwopointersattempted: 0, sthreepointersmade: 0, sthreepointersattempted: 0, sfreethrowsmade: 0, sfreethrowsattempted: 0, sreboundstotal: 0, sreboundsoffensive: 0, sassists: 0, sturnovers: 0, ssteals: 0, sblocks: 0, sfoulspersonal: 0 };

/** 20 regulars, 3 games each (as in prepPlayerScout.test.ts). */
function league(): BoxLine[] {
  const out: BoxLine[] = [];
  for (let i = 0; i < 20; i++) {
    for (const g of ["g1", "g2", "g3"]) {
      const m3 = Math.round(i / 4);
      out.push({
        player_id: `p${i}`, game_key: g, sminutes: "20:00", ...zero,
        spoints: i, sthreepointersattempted: 5, sthreepointersmade: m3, stwopointersattempted: 6, stwopointersmade: 3,
        sfieldgoalsattempted: 11, sfieldgoalsmade: 3 + m3, sfreethrowsattempted: 4, sfreethrowsmade: 3,
        sreboundstotal: 4, sreboundsoffensive: 1, sassists: 2, sturnovers: i / 5, ssteals: 1, sblocks: 0.5, sfoulspersonal: 2,
      });
    }
  }
  return out;
}

const card = (over: Record<string, any> = {}) => ({
  name: "Star Guard", shirt: "3", gp: 9, starts: 9, mpg: 30, onRecentRoster: true,
  ppg: 9.5, fgaPg: 11, fgPct: 40, twoPct: 50, threePct: 25, threeAttempts: 45, threePaPg: 5,
  ftPct: 75, ftaPg: 4, rebPg: 4, orebPg: 1, astPg: 2, tovPg: 2, stlPg: 1, blkPg: 0.5, foulsPg: 2,
  gamesWith4PlusFouls: 0, fouledOut: 0, assistedShareOfMakes: 55, commonTurnovers: [],
  ...over,
});

const metric = (value: number, rank: number, of = 10, better: "high" | "low" = "high") => ({ value, leagueAvg: value, rank, of, better });

function report(): PrepReport {
  const facts = {
    opponent: { name: "Reading Rockets", gamesAnalysed: 9, record: "7-2", dataThrough: "2026-11-08", recentGames: [] },
    identity: {
      orebPct: metric(35, 1), // best in the league on the offensive glass
      tovPct: metric(19, 10, 10, "low"), // worst at looking after the ball
      pace: metric(78, 1), // the fastest
      threeRate: metric(35, 5), // the middle: nothing to act on
    },
    players: [
      card({ ppg: 19.5, threePct: 85 }),
      card({ name: "Joe Wing", shirt: "11", ppg: 12, tovPg: 4, commonTurnovers: [{ type: "badpass", n: 12 }] }),
    ],
  };
  return buildPrepReport(facts, leagueBaseline(league()), "Compared with 20 regulars.")!;
}

test("every report has the phrasebook's cues, each answering a number in it", () => {
  const r = report();
  assert.equal(r.tipsBy, "phrasebook");
  assert.ok(r.players[0].tips.some((t) => t.key === "s:threePct" && t.text === "Close out high and hard; no open threes"), "a hot shooter");
  assert.deepEqual(r.players[1].tips.find((t) => t.key === "w:tovPg"), { key: "w:tovPg", text: "Get your hands in the passing lanes: they throw bad passes" }, "turnovers, with their usual kind");
  assert.ok(r.players.every((p) => p.tips.length <= 3));
  assert.deepEqual(r.teamTips.slice(0, 2), [
    { key: "team:orebPct", text: "Box out on every shot: they crash the glass" },
    { key: "team:tovPct", text: "Pressure the ball: they turn it over" },
  ]);
  assert.ok(r.teamTips.some((t) => t.key === "team:pace" && t.text === "Sprint back in transition: they play fast"));
  assert.ok(r.teamTips.length <= 4);
});

test("what the model reads: every item with its key, and no names", () => {
  const r = report();
  const prompt = tipsPrompt(r);
  assert.match(prompt, /\[s:threePct\] /);
  assert.match(prompt, /\[w:tovPg\] /);
  assert.match(prompt, /\[team:orebPct\] .*1 of 10 in the league/);
  assert.match(prompt, /\[team:pace\] /, "a style near the top of the league");
  assert.doesNotMatch(prompt, /\[team:threeRate\]/, "a style in the middle says nothing");
  assert.doesNotMatch(prompt, /Star Guard|Wing|Reading Rockets/);
  assert.ok(playerBases(r.players[0]).has("s:threePct"));
  assert.deepEqual([...teamBases(r)].sort(), ["team:orebPct", "team:pace", "team:tovPct"]);
});

test("a cue has to be short, plain and about 'them': no numbers, names, he or she", () => {
  const names = ["star", "guard", "joe", "wing"];
  assert.equal(cleanTip("close out high — no open threes.", names), "Close out high: no open threes");
  assert.equal(cleanTip("  Wall up at the rim; don't reach  ", names), "Wall up at the rim; don't reach");
  assert.equal(cleanTip("They shoot 41% from three: close out", names), null, "numbers come from the report, never the model");
  assert.equal(cleanTip("Pressure him on the ball", names), null);
  assert.equal(cleanTip("Her left hand is weak: force it", names), null);
  assert.equal(cleanTip("Make Wing go left", names), null, "no names");
  assert.equal(cleanTip("Box out!", names), null);
  assert.equal(cleanTip("Lock in 🔒 on defence", names), null);
  assert.equal(cleanTip("Go", names), null, "too short to say anything");
  assert.equal(cleanTip("Get into the passing lanes because they throw a lot of loose passes when pressured", names), null, "too long");
});

test("the model's cues replace the phrasebook only where they pass", () => {
  const r = report();
  const out = applyAiTips(r, {
    players: [
      {
        player: 1,
        cues: [
          { basis: "s:threePct", text: "Run them off the line, make them put it on the floor" },
          { basis: "s:blkPg", text: "Pump fake to get them in the air" }, // not one of their notes
          { basis: "s:ppg", text: "Hold them to 10 points" }, // a number
          { basis: "s:threePct", text: "Hands up on every catch" }, // the same note twice
          { basis: "s:ppg", text: "Deny the catch and make others score" },
        ],
      },
      { player: 2, cues: [{ basis: "w:tovPg", text: "Pressure him into a bad pass" }] }, // fails: falls back
      { player: 7, cues: [{ basis: "s:ppg", text: "Nobody at seven" }] },
    ],
    team: [
      { basis: "team:orebPct", text: "Find a body and box out every shot" },
      { basis: "team:threeRate", text: "Run them off the arc" }, // not shown to the model
    ],
  });
  assert.equal(out.tipsBy, "ai");
  assert.deepEqual(out.players[0].tips, [
    { key: "s:threePct", text: "Run them off the line, make them put it on the floor" },
    { key: "s:ppg", text: "Deny the catch and make others score" },
  ]);
  assert.deepEqual(out.players[1].tips, r.players[1].tips, "no cue passed, so the phrasebook stays");
  assert.deepEqual(out.teamTips, [{ key: "team:orebPct", text: "Find a body and box out every shot" }]);
  assert.notEqual(out, r, "the cached report is left as it was");
  assert.equal(r.tipsBy, "phrasebook");
});

test("one cue never appears twice in a report; nothing that passes means the phrasebook throughout", () => {
  const r = report();
  const twice = applyAiTips(r, {
    players: [
      { player: 1, cues: [{ basis: "s:ppg", text: "Make them work for every catch" }] },
      { player: 2, cues: [{ basis: "w:tovPg", text: "Make them work for every catch" }] },
    ],
    team: [],
  });
  assert.deepEqual(twice.players[0].tips, [{ key: "s:ppg", text: "Make them work for every catch" }]);
  assert.deepEqual(twice.players[1].tips, r.players[1].tips);
  assert.deepEqual(twice.teamTips, r.teamTips, "no team cue passed");

  const none = applyAiTips(r, { players: [{ player: 1, cues: [{ basis: "s:ppg", text: "Stop him" }] }], team: [] });
  assert.equal(none, r);
});

test("the inbox item keeps the cues, and the full report says what Wednesday said", () => {
  const r = applyAiTips(report(), {
    players: [{ player: 1, cues: [{ basis: "s:threePct", text: "No open looks from three" }] }],
    team: [{ basis: "team:pace", text: "Get back on defence every time" }],
  });
  const item = prepInboxItem({
    fixture: { gameKey: "G1", leagueId: "L1", opponent: "Reading Rockets", teamName: "Us", home: true, matchtime: "2026-11-14T17:30:00+00:00", competition: null },
    report: r,
  });
  const body = item.body as any;
  assert.deepEqual(body.players[0].tips, [{ key: "s:threePct", text: "No open looks from three" }]);
  assert.deepEqual(body.teamTips, [{ key: "team:pace", text: "Get back on defence every time" }]);
  assert.equal(body.tipsBy, "ai");

  // Later, the cache has new wording: the player sees Wednesday's again.
  const fresh = applyAiTips(report(), {
    players: [{ player: 1, cues: [{ basis: "s:threePct", text: "Contest every three" }] }],
    team: [{ basis: "team:pace", text: "Sprint back" }],
  });
  const shown = withSavedTips(fresh, body);
  assert.deepEqual(shown.players[0].tips, [{ key: "s:threePct", text: "No open looks from three" }]);
  assert.deepEqual(shown.teamTips, [{ key: "team:pace", text: "Get back on defence every time" }]);
  // New games since Wednesday: the report has moved on, so its own cues stand.
  assert.equal(withSavedTips(fresh, { ...body, dataThrough: "2026-11-01" }), fresh);
  assert.equal(withSavedTips(fresh, null), fresh);
});
