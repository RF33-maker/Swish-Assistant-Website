// Run with: npx tsx --test scripts/playerMatchups.test.ts
// Swish+ Pro for players: the individual scouting report's rules (positions,
// matchups, edges and risks, cues, when it goes out).
import test from "node:test";
import assert from "node:assert/strict";
import { leagueBaseline, type BoxLine } from "../server/prep/playerScout";
import {
  availabilityNote,
  matchupPoints,
  playerCards,
  playerCues,
  positionLabel,
  positionModel,
  rankMatchups,
  readPosition,
  storedScale,
  type MatchupCandidate,
  type PlayerCard,
} from "../server/prep/matchups";
import { applyAiCues, assemblePlayerReport } from "../server/prep/playerReportRules";
import { isDue, playerScoutInboxItem, playerScoutPush, sendFrom, deliveryAudience } from "../server/prep/playerScoutDelivery";

const zero = { spoints: 0, sfieldgoalsmade: 0, sfieldgoalsattempted: 0, stwopointersmade: 0, stwopointersattempted: 0, sthreepointersmade: 0, sthreepointersattempted: 0, sfreethrowsmade: 0, sfreethrowsattempted: 0, sreboundstotal: 0, sreboundsoffensive: 0, sassists: 0, sturnovers: 0, ssteals: 0, sblocks: 0, sfoulspersonal: 0 };
const line = (player: string, game: string, mins: string, s: Partial<BoxLine> = {}): BoxLine => ({ player_id: player, game_key: game, sminutes: mins, ...zero, ...s });

/** Three kinds of player, 8 of each, 3 games each at 25 minutes: guards, forwards, centres. */
function league(): BoxLine[] {
  const out: BoxLine[] = [];
  for (let i = 0; i < 8; i++) {
    for (const g of ["g1", "g2", "g3"]) {
      // Guards: assists and threes, few boards.
      out.push(line(`G${i}`, g, "25:00", { spoints: 10 + i, sassists: 5 + (i % 3), sfieldgoalsattempted: 10, sfieldgoalsmade: 4, sthreepointersattempted: 6, sthreepointersmade: 2, stwopointersattempted: 4, stwopointersmade: 2, sreboundstotal: 2, sreboundsoffensive: 0, sblocks: 0, ssteals: 1, sturnovers: 2, sfoulspersonal: 2, sfreethrowsattempted: 2, sfreethrowsmade: 1 }));
      // Forwards: middle on everything.
      out.push(line(`F${i}`, g, "25:00", { spoints: 9 + i, sassists: 2, sfieldgoalsattempted: 9, sfieldgoalsmade: 4, sthreepointersattempted: 3, sthreepointersmade: 1, stwopointersattempted: 6, stwopointersmade: 3, sreboundstotal: 5 + (i % 2), sreboundsoffensive: 1, sblocks: 0.5 as any, ssteals: 1, sturnovers: 1, sfoulspersonal: 2, sfreethrowsattempted: 2, sfreethrowsmade: 1 }));
      // Centres: boards and blocks, no threes.
      out.push(line(`C${i}`, g, "25:00", { spoints: 8 + i, sassists: 1, sfieldgoalsattempted: 8, sfieldgoalsmade: 5, sthreepointersattempted: 0, stwopointersattempted: 8, stwopointersmade: 5, sreboundstotal: 9 + (i % 3), sreboundsoffensive: 3, sblocks: 2, ssteals: 0, sturnovers: 1, sfoulspersonal: 3, sfreethrowsattempted: 3, sfreethrowsmade: 2 }));
    }
  }
  return out;
}

const cards = () => playerCards(league());

test("playerCards: per-game numbers, minutes and games, one game counted once", () => {
  const lines = [...league(), line("G0", "g1", "25:00", { spoints: 99 })]; // a duplicated row for the same game
  const c = playerCards(lines).get("G0")!;
  assert.equal(c.gp, 3);
  assert.equal(c.mpg, 25);
  assert.equal(c.ppg, 10);
  assert.equal(c.astPg, 5);
  assert.equal(c.threePaPg, 6);
  assert.equal(c.threePct, 33.3);
});

test("storedScale and positionLabel: stored positions on one line, odd spellings tidied", () => {
  assert.equal(storedScale("Guard"), 1);
  assert.equal(storedScale("Guard\r\n"), 1);
  assert.equal(storedScale("Wing"), 1.5);
  assert.equal(storedScale("Forward/Centre"), 2.5);
  assert.equal(storedScale("centre"), 3);
  assert.equal(storedScale(""), null);
  assert.equal(storedScale("Coach"), null);
  assert.equal(positionLabel(1.5), "Guard");
  assert.equal(positionLabel(2), "Forward");
  assert.equal(positionLabel(2.5), "Centre");
});

test("readPosition: a stored position wins and is labelled as the profile's", () => {
  const all = cards();
  const r = readPosition(all.get("C0")!, positionModel(all.values()), "Guard");
  assert.equal(r!.position, "Guard");
  assert.equal(r!.source, "profile");
  assert.equal(r!.stored, "Guard");
});

test("readPosition: without one, a likely position from the stat profile", () => {
  const all = cards();
  const model = positionModel(all.values());
  for (let i = 0; i < 8; i++) {
    assert.equal(readPosition(all.get(`G${i}`)!, model, null)!.position, "Guard", `G${i}`);
    assert.equal(readPosition(all.get(`C${i}`)!, model, null)!.position, "Centre", `C${i}`);
    assert.equal(readPosition(all.get(`F${i}`)!, model, null)!.position, "Forward", `F${i}`);
  }
  const g = readPosition(all.get("G0")!, model, null)!;
  assert.equal(g.source, "likely");
  assert.match(g.basis!, /assists/);
  assert.match(g.basis!, /% of their shots are threes/);
});

test("readPosition: height pulls the estimate; height alone is enough; nothing at all is null", () => {
  const all = cards();
  const model = positionModel(all.values());
  const tallGuard = readPosition(all.get("G0")!, model, null, 210)!;
  assert.ok(tallGuard.scale > readPosition(all.get("G0")!, model, null)!.scale);
  assert.match(tallGuard.basis!, /210 cm/);
  assert.equal(readPosition(null, model, null, 175)!.position, "Guard");
  assert.equal(readPosition(null, model, null, null), null);
});

const candidate = (id: string, card: PlayerCard, scale: number, recent = { played: 3, of: 3 }): MatchupCandidate => ({
  playerId: id, name: id, shirt: null, card, recent,
  position: { position: positionLabel(scale), scale, source: "likely", stored: null, basis: null },
});

test("rankMatchups: same position first, then similar minutes; bench and absent players left out", () => {
  const all = cards();
  const me = { position: { position: "Guard" as const, scale: 1, source: "profile" as const, stored: "Guard", basis: null }, mpg: 25 };
  const short = { ...all.get("G2")!, mpg: 5 };
  const lessMins = { ...all.get("G3")!, mpg: 15 };
  const ranked = rankMatchups(me, [
    candidate("C0", all.get("C0")!, 3),
    candidate("F0", all.get("F0")!, 2),
    candidate("G1", all.get("G1")!, 1),
    candidate("G3", lessMins, 1),
    candidate("G2", short, 1), // 5 minutes a game: not a matchup
    candidate("G4", all.get("G4")!, 1, { played: 0, of: 3 }), // hasn't played lately
  ]);
  assert.deepEqual(ranked.map((r) => r.playerId), ["G1", "G3", "F0"]);
  assert.equal(ranked[0].fit, 0.92); // 3 games: the small-sample step
  // With a full season the same player ranks ahead of an identical three-game one.
  const season = { ...all.get("G5")!, gp: 12 };
  assert.deepEqual(rankMatchups(me, [candidate("short", all.get("G1")!, 1), candidate("season", season, 1)]).map((r) => r.playerId), ["season", "short"]);
  assert.match(ranked[0].why, /^Same position, similar minutes/);
  assert.match(ranked[2].why, /^Next position over/);
});

test("matchupPoints: edges and risks need both sides past the line, each with both numbers against the league", () => {
  const lines = league();
  // Me: a guard who gets to the line a lot and turns it over a lot.
  for (const g of ["g1", "g2", "g3"]) lines.push(line("ME", g, "25:00", { spoints: 20, sfieldgoalsattempted: 12, sfieldgoalsmade: 5, sthreepointersattempted: 5, sthreepointersmade: 2, stwopointersattempted: 7, stwopointersmade: 3, sfreethrowsattempted: 8, sfreethrowsmade: 6, sassists: 5, sturnovers: 5, sreboundstotal: 3, sfoulspersonal: 1 }));
  // Them: fouls a lot and gets steals.
  for (const g of ["g1", "g2", "g3"]) lines.push(line("OPP", g, "25:00", { spoints: 8, sfieldgoalsattempted: 8, sfieldgoalsmade: 3, sthreepointersattempted: 4, sthreepointersmade: 1, stwopointersattempted: 4, stwopointersmade: 2, sfoulspersonal: 4, ssteals: 3, sassists: 3, sreboundstotal: 3, sturnovers: 1 }));
  const baseline = leagueBaseline(lines);
  const all = playerCards(lines);
  const { edges, risks } = matchupPoints(all.get("ME")!, all.get("OPP")!, baseline);
  assert.ok(edges.some((e) => e.key === "edge:drawFouls"), JSON.stringify(edges));
  const fouls = edges.find((e) => e.key === "edge:drawFouls")!;
  assert.equal(fouls.you.value, "8.0 free throws a game");
  assert.match(fouls.you.compare, /^More than \d+% of league regulars · league /);
  assert.equal(fouls.them.value, "4.0 fouls a game");
  assert.ok(risks.some((r) => r.key === "risk:theySteal"), JSON.stringify(risks));
  // Nothing fires between two ordinary forwards.
  assert.deepEqual(matchupPoints(all.get("F1")!, all.get("F2")!, baseline), { edges: [], risks: [] });
  // No baseline, no points.
  assert.deepEqual(matchupPoints(all.get("ME")!, all.get("OPP")!, null), { edges: [], risks: [] });
});

test("playerCues: one cue per point, never a points cap, three at most, no repeats", () => {
  const pt = (key: string) => ({ key, label: key, you: {} as any, them: {} as any, score: 50 });
  const cues = playerCues([
    { playerId: "A", edges: [pt("edge:drawFouls"), pt("edge:steals")], risks: [pt("risk:theySteal")], scout: { strengths: [], weaknesses: [] } },
    { playerId: "B", edges: [pt("edge:drawFouls")], risks: [], scout: { strengths: [], weaknesses: [] } },
    { playerId: "C", edges: [], risks: [], scout: { strengths: [], weaknesses: [{ key: "tovPg", label: "Turnovers", value: "3.0 a game", compare: null }] } },
  ]);
  assert.equal(cues.length, 3);
  assert.deepEqual(cues.map((c) => c.key), ["edge:drawFouls", "risk:theySteal", "w:tovPg"]);
  for (const c of cues) assert.doesNotMatch(c.text, /\d|under|hold them/i);
});

test("availabilityNote: says when a matchup has missed recent games", () => {
  assert.equal(availabilityNote({ played: 3, of: 3 }), null);
  assert.equal(availabilityNote({ played: 1, of: 3 }), "Played 1 of their last 3 games");
  assert.equal(availabilityNote({ played: 0, of: 1 }), "Hasn't played in their last game");
});

const fixture = { gameKey: "K1", leagueId: "L1", opponent: "Worcester Wolves Senior Men", teamName: "Gloucester City Kings Senior Men I", home: false, matchtime: "2026-12-19T19:30:00+00:00", competition: "NBL Division One 2026-27" };

test("assemblePlayerReport: matchups with sample sizes, cues, and an empty reason when it can't", () => {
  const all = cards();
  const baseline = leagueBaseline(league());
  const me = { playerId: "G0", name: "Test Player", card: all.get("G0")!, position: readPosition(all.get("G0")!, positionModel(all.values()), "Guard") };
  const opponents = ["G5", "G6", "F3", "C1"].map((id) => candidate(id, all.get(id)!, id.startsWith("G") ? 1 : id.startsWith("F") ? 2 : 3));
  const r = assemblePlayerReport({ me, fixture, opponents, baseline, comparedWith: "x" });
  assert.equal(r.empty, null);
  assert.deepEqual(r.matchups.map((m) => m.playerId).slice(0, 2).sort(), ["G5", "G6"]);
  assert.equal(r.matchups[0].sample, "3 games · small sample");
  assert.equal(r.player.position!.source, "profile");
  const none = assemblePlayerReport({ me: { ...me, card: null }, fixture, opponents, baseline, comparedWith: null });
  assert.equal(none.matchups.length, 0);
  assert.match(none.empty!, /two games/);
});

test("applyAiCues: rewording kept only when it passes; keys and order never change", () => {
  const all = cards();
  const r = assemblePlayerReport({
    me: { playerId: "G0", name: "Test Player", card: all.get("G0")!, position: readPosition(all.get("G0")!, positionModel(all.values()), "Guard") },
    fixture, opponents: [candidate("G5", all.get("G5")!, 1)], baseline: leagueBaseline(league()), comparedWith: null,
  });
  const report = { ...r, cues: [{ key: "edge:drawFouls", text: "Attack them early and get to the line", about: "G5" }, { key: "risk:theySteal", text: "Strong with the ball near them; no lazy passes", about: "G5" }] };
  const out = applyAiCues(report, [
    { key: "edge:drawFouls", text: "Go at them early and earn free throws" },
    { key: "risk:theySteal", text: "Hold him under 3 steals" }, // a number and "him": rejected
    { key: "made:up", text: "Something new entirely" }, // not a cue in the report: ignored
  ]);
  assert.equal(out.cuesBy, "ai");
  assert.deepEqual(out.cues.map((c) => c.key), ["edge:drawFouls", "risk:theySteal"]);
  assert.equal(out.cues[0].text, "Go at them early and earn free throws");
  assert.equal(out.cues[1].text, "Strong with the ball near them; no lazy passes");
  assert.equal(applyAiCues(report, undefined), report);
});

test("delivery: 9am UK the day before, until tip-off, in winter and summer", () => {
  // Saturday 19 Dec 2026, 19:30 UK (GMT): from Friday 09:00 GMT.
  assert.equal(new Date(sendFrom("2026-12-19T19:30:00+00:00")).toISOString(), "2026-12-18T09:00:00.000Z");
  assert.equal(isDue(new Date("2026-12-18T08:59:00Z"), fixture.matchtime), false);
  assert.equal(isDue(new Date("2026-12-18T09:00:00Z"), fixture.matchtime), true);
  assert.equal(isDue(new Date("2026-12-19T19:29:00Z"), fixture.matchtime), true);
  assert.equal(isDue(new Date("2026-12-19T19:30:00Z"), fixture.matchtime), false);
  // A summer game (BST): 9am UK is 08:00 UTC.
  assert.equal(new Date(sendFrom("2027-05-02T17:00:00+00:00")).toISOString(), "2027-05-01T08:00:00.000Z");
});

test("delivery: inbox item and push wording; one per game; off unless switched on", () => {
  const all = cards();
  const r = assemblePlayerReport({
    me: { playerId: "G0", name: "Test Player", card: all.get("G0")!, position: readPosition(all.get("G0")!, positionModel(all.values()), "Guard") },
    fixture, opponents: [candidate("G5", all.get("G5")!, 1)], baseline: leagueBaseline(league()), comparedWith: null,
  });
  const item = playerScoutInboxItem(r);
  assert.equal(item.kind, "player_scout");
  assert.equal(item.title, "Your individual scouting report is available");
  assert.equal(item.dedupeKey, "player-scout:K1");
  assert.match(item.summary!, /^Saturday at Worcester Wolves: your likely matchup/);
  const push = playerScoutPush(r, "abc");
  assert.equal(push.title, "Your individual scouting report is available");
  assert.equal(push.url, "/inbox/abc");
  assert.equal(deliveryAudience(undefined), "off");
  assert.equal(deliveryAudience("Admins"), "admins");
  assert.equal(deliveryAudience("yes"), "off");
});

test("after the game: a point holds when both sides showed; absent players and thin shooting can't be judged", async () => {
  const { checkPoint, checkReport } = await import("../server/prep/playerScoutCheck");
  const point = {
    key: "edge:drawFouls", label: "You get to the line; they foul", score: 60,
    you: { metric: "ftaPg", value: "8.0 free throws a game", compare: "", n: 8 },
    them: { metric: "foulsPg", value: "4.0 fouls a game", compare: "", n: 4 },
  } as any;
  const me = line("ME", "gX", "30:00", { sfreethrowsattempted: 7, sfoulspersonal: 1 });
  const opp = line("OPP", "gX", "25:00", { sfoulspersonal: 4 });
  assert.equal(checkPoint(point, me, opp).held, true);
  assert.equal(checkPoint(point, line("ME", "gX", "30:00", { sfreethrowsattempted: 2 }), opp).held, false);
  assert.equal(checkPoint(point, me, null).held, null);
  // A low trait: they struggle inside (twoPct), judged only with 3+ twos.
  const low = { key: "edge:rimProtection", label: "", score: 0, you: { metric: "blkPg", value: "", compare: "", n: 2 }, them: { metric: "twoPct", value: "", compare: "", n: 35 } } as any;
  assert.equal(checkPoint(low, line("ME", "gX", "20:00", { sblocks: 2 }), line("OPP", "gX", "20:00", { stwopointersattempted: 2, stwopointersmade: 0 })).held, null);
  assert.equal(checkPoint(low, line("ME", "gX", "20:00", { sblocks: 2 }), line("OPP", "gX", "20:00", { stwopointersattempted: 6, stwopointersmade: 2 })).held, true);

  const report = { matchups: [
    { playerId: "OPP", name: "Opp", edges: [point], risks: [] },
    { playerId: "GONE", name: "Gone", edges: [], risks: [] },
  ] } as any;
  const out = checkReport(report, [me, opp], new Set(["ME"]));
  assert.equal(out.youPlayed, true);
  assert.equal(out.youMinutes, 30);
  assert.deepEqual(out.matchupsPlayed, { played: 1, of: 2 });
  assert.deepEqual(out.pointsHeld, { held: 1, judged: 1 });
  assert.equal(out.matchups[1].played, false);
});
