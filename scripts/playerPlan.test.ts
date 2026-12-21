// Run with: npx tsx --test scripts/playerPlan.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { hoistRepeats, matchupLines, rankOf, spellLines, teamApproach, teamRates, zoneEdge, type PlanSpell } from "../server/prep/playerPlan";
import { sharedMinutes, usualSpells, ZONES, type DefenseProfile, type Zone, type ZoneLine } from "../server/rotationScout";
import { rankMatchups, type MatchupCandidate } from "../server/prep/matchups";

const z = (fgm: number, fga: number, share = 0.2): ZoneLine => ({ fgm, fga, share, pct: fga ? Math.round((1000 * fgm) / fga) / 10 : null });
const zones = (o: Partial<Record<Zone, ZoneLine>>) => Object.fromEntries(ZONES.map((k) => [k, o[k] ?? z(0, 0, 0)])) as Record<Zone, ZoneLine>;
const LEAGUE = zones({ rim: z(570, 1000), paint: z(400, 1000), mid: z(300, 1000), corner3: z(310, 1000), above3: z(290, 1000) });
const def = (o: Partial<Record<Zone, ZoneLine>>, x: Partial<DefenseProfile> = {}): DefenseProfile => ({ stints: 1, games: 5, secs: 3600, possessions: 120, pointsAllowed: 100, drtg: 90, oppFga: 100, oppEfg: 45, oppFtRate: 25, oppOrebPct: 37, tovPct: 21, zones: zones(o), sample: "ok", ...x });
const unit = (d: DefenseProfile): any => ({ defense: d, nearDefense: null, notesFrom: "exact" });
const rot = (mine: Partial<Record<Zone, ZoneLine>>): any => ({ myZones: zones(mine), leagueDefense: { ...def({}), zones: LEAGUE }, teamDefense: def({ rim: z(150, 250) }) });
const ME = { orebPg: 2, tovPg: 1, ftaPg: 3 };

test("sharedMinutes multiplies the two on-court shares minute by minute", () => {
  assert.equal(sharedMinutes([1, 1, 0.5, 0], [1, 0, 1, 1]), 1.5);
});

test("usualSpells bridges one quieter minute, drops a lone minute, breaks at quarters", () => {
  const s = new Array(40).fill(0);
  [6, 8, 9, 10, 11].forEach((k) => (s[k] = 0.7));
  s[7] = 0.4; s[25] = 0.9;
  assert.deepEqual(usualSpells(s).map((w) => [w.fromSlot, w.toSlot]), [[6, 9], [10, 11]]);
});

test("a hot handful of shots is pulled back to the league", () => {
  assert.equal(zoneEdge(z(4, 6), LEAGUE.rim), null);
  assert.ok(zoneEdge(z(8, 10), LEAGUE.rim)! < 8);
  assert.ok(zoneEdge(z(80, 100), LEAGUE.rim)! > 15);
});

test("spellLines: attack where you finish and they leak, with both numbers", () => {
  const [l] = spellLines(unit(def({ rim: z(27, 36) })), rot({ rim: z(16, 29) }), ME);
  assert.equal(l.text, "Attack the rim");
  assert.match(l.why, /You make 55% \(16\/29\) there and this group gives up 75% \(27\/36\), league 57%/);
});

test("spellLines: no attack line where the player shoots badly; a good shooter isn't told to stop", () => {
  assert.deepEqual(spellLines(unit(def({ rim: z(27, 36) })), rot({ rim: z(6, 30) }), ME), []);
  const [l] = spellLines(unit(def({ above3: z(12, 80) })), rot({ above3: z(14, 30, 0.35) }), ME);
  assert.equal(l.key, "clean:above3");
  // Threes allowed over few shots say nothing.
  assert.deepEqual(spellLines(unit(def({ above3: z(2, 25) })), rot({ above3: z(14, 30, 0.35) }), ME), []);
});

test("hoistRepeats: a line in three spells is said once", () => {
  const line = { key: "zone:rim", text: "Attack the rim", why: "x" };
  const sp = (label: string, lines: any[]): PlanSpell => ({ label, share: 0.6, settled: true, group: [], seen: { games: 5, of: 10 }, matchups: [], lines });
  const other = { key: "oreb", text: "Crash", why: "y" };
  const out = hoistRepeats([sp("a", [line]), sp("b", [line, other]), sp("c", [line]), sp("d", [])], rot({ rim: z(16, 29) }));
  assert.equal(out.always.length, 1);
  assert.match(out.always[0].why, /as a team they give up 60% \(150\/250\).*3 of your 4 spells/);
  assert.deepEqual(out.spells.map((s) => s.lines.length), [0, 1, 0, 0]);
});

test("matchupLines: one line per topic, where they shoot first", () => {
  const n = (key: string): any => ({ key, label: key, value: "v", compare: null });
  const out = matchupLines({ edges: [], risks: [], strengths: [n("threePct"), n("orebPg"), n("rebPg")], weaknesses: [] }, zones({ above3: z(20, 50), rim: z(10, 20) }), LEAGUE);
  assert.deepEqual(out.map((l) => l.key), ["guard:three", "s:orebPg"]);
});

test("rankMatchups: shared minutes beat like-for-like averages, and near-strangers only fill gaps", () => {
  const pos: any = { position: "Forward", scale: 2, source: "profile", stored: "Forward", basis: null };
  const c = (id: string, sharedMins: number, mpg: number): MatchupCandidate => ({ playerId: id, name: id, shirt: null, card: { gp: 10, mpg, ppg: 5 } as any, position: pos, recent: { played: 3, of: 3 }, sharedMins });
  const out = rankMatchups({ position: pos, mpg: 20, rotationMins: 20 }, [c("sits", 2, 20), c("on", 13, 30), c("some", 7, 15)]);
  assert.deepEqual(out.map((o) => o.playerId), ["on", "some", "sits"]);
  assert.match(out[0].why, /about 13 of your 20 minutes/);
});

test("team approach: rates from both box scores, ranked, with our side of it", () => {
  const lines: any[] = [];
  const teams = ["A", "B", "C", "D", "E", "F", "G", "H"];
  let g = 0;
  for (const a of teams) for (const b of teams) if (a < b) {
    g++;
    for (const [me, other] of [[a, b], [b, a]]) lines.push({
      player_id: `${me}1`, game_key: `g${g}`, team_name: me, stwopointersmade: 20, stwopointersattempted: 40, sthreepointersmade: 6, sthreepointersattempted: 20,
      sfreethrowsattempted: 15, sreboundstotal: other === "A" ? 45 : 35, sreboundsoffensive: other === "A" ? 20 : 10, sturnovers: 12,
    });
  }
  const all = teamRates(lines, (n) => n);
  assert.deepEqual({ rank: rankOf(all, "A", "def", "orebPct")!.rank, of: rankOf(all, "A", "def", "orebPct")!.of }, { rank: 1, of: 8 });
  const t = teamApproach(all, "A", "B");
  assert.equal(t.withBall[0].text, "Send people to the offensive glass");
  assert.match(t.withBall[0].why, /highest of 8 teams/);
});
