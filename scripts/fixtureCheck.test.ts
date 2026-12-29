// Run with: npx tsx --test scripts/fixtureCheck.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import { compareFixtures, findingKey, parseOfficialSchedule, parseOfficialTime, type OfficialFixture, type OurFixture } from "../shared/fixtureCheck";

process.env.SUPABASE_URL ||= "https://example.supabase.co";
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test";
process.env.VITE_SUPABASE_ANON_KEY ||= "test";
process.env.CRON_SECRET = "secret";
process.env.RESEND_API_KEY = "test-key";
process.env.ADMIN_NOTIFY_EMAIL = "owner@example.com";

const page = readFileSync(new URL("./fixtures/slb-cup-schedule.html", import.meta.url), "utf8");
const NOW = "2026-12-29T20:15";

const official = (id: string, time: string, home = "Newcastle Eagles", away = "Surrey 89ers", played = false): OfficialFixture => ({ id, time, home, away, played });
const ours = (id: string, time: string, status = "scheduled", home = "Newcastle Eagles", away = "Surrey 89ers"): OurFixture => ({ gameKey: `key-${id}`, webcastId: id, time, home, away, status });

test("official times read as UK wall-clock", () => {
  assert.equal(parseOfficialTime("Dec 29, 2026, 7:30 PM"), "2026-12-29T19:30");
  assert.equal(parseOfficialTime("Jan 3, 2027, 12:05 AM"), "2027-01-03T00:05");
  assert.equal(parseOfficialTime("Jan 3, 2027, 12:00 PM"), "2027-01-03T12:00");
  assert.equal(parseOfficialTime("29/12/2026"), null);
});

test("a real schedule page is read in full, with unknown cup opponents left blank", () => {
  const games = parseOfficialSchedule(page);
  assert.equal(games.length, 6);
  assert.deepEqual(games.find((g) => g.id === "2882639"), { id: "2882639", time: "2027-01-10T16:00", home: "Manchester Basketball", away: "Bristol Flyers", played: false });
  assert.equal(games.find((g) => g.id === "2882641")?.away, null);
});

test("a page with no games, or one it can't read, is an error", () => {
  assert.throws(() => parseOfficialSchedule("<html></html>"), /no games/);
  assert.throws(() => parseOfficialSchedule(page.replace("Jan 10, 2027, 5:30 PM", "soon")), /Couldn't read/);
});

test("two swapped fixtures are both found (29 December 2026)", () => {
  const found = compareFixtures(
    [official("2882607", "2026-12-29T19:30"), official("2882515", "2027-04-23T19:30", "Newcastle Eagles", "London Lions")],
    [ours("2882607", "2027-04-23T19:30"), ours("2882515", "2026-12-29T19:30", "scheduled", "Newcastle Eagles", "London Lions")],
    NOW,
  );
  assert.deepEqual(found.map((f) => [f.kind, f.gameKey, f.official?.time]), [
    ["moved", "key-2882607", "2026-12-29T19:30"],
    ["moved", "key-2882515", "2027-04-23T19:30"],
  ]);
});

test("missing, dropped and changed opponents", () => {
  const found = compareFixtures(
    [official("1", "2027-01-05T19:30"), official("2", "2027-01-06T19:30", "Newcastle Eagles", "Bristol Flyers"), { ...official("9", "2027-01-07T19:30"), away: null }],
    [ours("2", "2027-01-06T19:30"), ours("3", "2027-01-08T19:30")],
    NOW,
  );
  assert.deepEqual(found.map((f) => [f.kind, f.gameKey]), [["missing", "1"], ["teams", "key-2"], ["dropped", "key-3"]]);
});

test("nothing is raised for matching, live, finished or past games", () => {
  const found = compareFixtures(
    [official("1", "2027-01-05T19:30"), official("2", "2026-12-29T19:00"), official("3", "2026-12-01T19:00"), official("4", "2026-12-02T19:00"), official("5", "2026-12-03T19:00")],
    [ours("1", "2027-01-05T19:30"), ours("2", "2026-12-29T19:30", "live"), ours("3", "2027-02-01T19:30", "final"), ours("4", "2026-12-02T18:00"), ours("6", "2026-12-04T19:00")],
    NOW,
  );
  assert.deepEqual(found, []);
});

test("a postponed game is raised only once it has a new time", () => {
  const held = [ours("1", "2027-01-05T19:30", "postponed")];
  assert.deepEqual(compareFixtures([official("1", "2027-01-05T19:30")], held, NOW), []);
  assert.deepEqual(compareFixtures([official("2", "2026-12-01T19:30")], held, NOW), []);
  assert.equal(compareFixtures([official("1", "2027-03-11T19:30")], held, NOW)[0].kind, "moved");
});

test("a page missing many of our games is treated as incomplete", () => {
  const held = Array.from({ length: 6 }, (_, i) => ours(String(i), "2027-01-05T19:30"));
  assert.throws(() => compareFixtures([official("99", "2027-01-05T19:30")], held, NOW), /incomplete/);
});

test("a finding keeps its key until something about it changes", () => {
  const at = (time: string) => findingKey(compareFixtures([official("1", time)], [ours("1", "2027-01-05T19:30")], NOW)[0]);
  assert.equal(at("2027-01-06T19:30"), at("2027-01-06T19:30"));
  assert.notEqual(at("2027-01-06T19:30"), at("2027-01-07T19:30"));
});

type Sent = { method: string; url: URL; body: any };
type Answer = (url: URL, method: string) => { status?: number; body: unknown };

// The database client keeps the fetch it was made with, so there is one stub and each test swaps what it answers.
const realFetch = globalThis.fetch;
let answer: Answer = () => ({ status: 500, body: "unset" });
let sent: Sent[] = [];
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  const method = init?.method ?? "GET";
  if (method !== "GET") sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (url.hostname === "api.resend.com") return new Response("{}", { status: 200 });
  const { status = 200, body } = answer(url, method);
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": typeof body === "string" ? "text/html" : "application/json" } });
}) as typeof fetch;

/** Runs `fn` against the routes with the database and official pages stubbed, and returns every write and email. */
async function withServer(answers: Answer, fn: (base: string) => Promise<void>): Promise<Sent[]> {
  answer = answers;
  sent = [];
  const { registerFixtureCheckRoutes } = await import("../server/fixtureCheck");
  const app = express();
  app.use(express.json());
  registerFixtureCheckRoutes(app, { requireAdmin: async () => "0a0a0a0a-0000-4000-8000-000000000000" });
  const server = app.listen(0);
  try {
    await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally {
    server.close();
  }
  return sent;
}

const FINDING = "11111111-1111-4111-8111-111111111111";
const row = (over: object) => ({
  id: FINDING, finding_key: "k", status: "open", kind: "moved", game_key: "2882607", competitionname: "SLB Championship 26-27",
  ours: { time: "2027-04-23T19:30", home: "Newcastle Eagles", away: "Surrey 89ers", status: "scheduled" },
  official: { time: "2026-12-29T19:30", home: "Newcastle Eagles", away: "Surrey 89ers", played: false },
  ...over,
});

/** Approves one finding and returns the response status and what was written to the schedule. */
async function apply(finding: object, updated: unknown[] = [{ game_key: "2882607" }]) {
  let status = 0;
  const sent = await withServer(
    (url, method) => {
      if (url.pathname.endsWith("/fixture_findings")) return { body: method === "GET" ? [finding] : [] };
      if (method === "GET") return { body: [{ league_id: "L", hometeam: "Newcastle Eagles", awayteam: "Surrey 89ers", home_team_id: "N", away_team_id: "S" }] };
      return { body: updated };
    },
    async (base) => {
      status = (await fetch(`${base}/api/admin/fixture-check/${FINDING}/apply`, { method: "POST" })).status;
    },
  );
  return {
    status,
    schedule: sent.filter((s) => s.url.pathname.endsWith("/game_schedule")),
    decided: sent.filter((s) => s.url.pathname.endsWith("/fixture_findings")).map((s) => s.body.status),
  };
}

test("approving a move changes only that game, and only if it is still as found", async () => {
  const { status, schedule, decided } = await apply(row({}));
  assert.equal(status, 200);
  assert.deepEqual(schedule[0].body, { matchtime: "2026-12-29T19:30:00+00:00", status: "scheduled", next_poll_at: null });
  assert.equal(schedule[0].url.searchParams.get("game_key"), "eq.2882607");
  assert.equal(schedule[0].url.searchParams.get("matchtime"), "eq.2027-04-23T19:30:00+00:00");
  assert.equal(schedule[0].url.searchParams.get("status"), "eq.scheduled");
  assert.deepEqual(decided, ["applied"]);
});

test("a game that has changed since is refused and stays undecided", async () => {
  const { status, decided } = await apply(row({}), []);
  assert.equal(status, 409);
  assert.deepEqual(decided, []);
});

test("a moved game that has been played is queued for the worker as finished", async () => {
  const { schedule } = await apply(row({ official: { ...row({}).official, played: true } }));
  assert.equal(schedule[0].body.status, "final");
  assert.ok(schedule[0].body.next_poll_at);
});

test("a missing game is added with its league, teams and stats link; a dropped one is postponed", async () => {
  const added = await apply(row({ kind: "missing", ours: null }));
  assert.equal(added.schedule[0].method, "POST");
  assert.deepEqual(
    { league: added.schedule[0].body.league_id, home: added.schedule[0].body.home_team_id, away: added.schedule[0].body.away_team_id, url: added.schedule[0].body["LiveStats URL"] },
    { league: "L", home: "N", away: "S", url: "https://fibalivestats.dcd.shared.geniussports.com/u/SLB/2882607/" },
  );
  const dropped = await apply(row({ kind: "dropped", official: null }));
  assert.deepEqual(dropped.schedule[0].body, { status: "postponed" });
});

test("the daily run saves differences and emails them without touching the schedule", async () => {
  const sent = await withServer(
    (url, method) => {
      if (url.hostname.startsWith("hosted.")) return url.pathname.includes("/49599/") ? { body: page } : { status: 403, body: "Forbidden" };
      if (url.pathname.endsWith("/fixture_findings")) return { body: method === "GET" && url.searchParams.get("status") === "eq.open" ? [{ ...row({}), competitionname: "Cup 26-27" }] : [] };
      if (url.searchParams.get("competitionname") !== "eq.Cup 26-27") return { body: [] };
      return {
        body: [
          ["2882636", "2027-01-08T19:30:00+00:00", "Surrey 89ers", "Liverpool Basketball"],
          ["2882637", "2027-01-08T19:30:00+00:00", "Newcastle Eagles", "Caledonia Gladiators"],
          ["2882638", "2027-01-10T16:00:00+00:00", "B. Braun Sheffield Sharks", "Leicester Riders"],
          ["2882639", "2027-01-10T15:00:00+00:00", "Manchester Basketball", "Bristol Flyers"],
        ].map(([game_key, matchtime, hometeam, awayteam]) => ({ game_key, matchtime, hometeam, awayteam, status: "scheduled", "LiveStats URL": `https://x/u/SLB/${game_key}/` })),
      };
    },
    async (base) => {
      const refused = await fetch(`${base}/api/cron/fixture-check`);
      assert.equal(refused.status, 401);
      const res = await fetch(`${base}/api/cron/fixture-check`, { headers: { Authorization: "Bearer secret" } });
      const json: any = await res.json();
      assert.deepEqual(json.checked, ["Cup 26-27"]);
      assert.equal(json.failed.length, 3);
    },
  );
  assert.equal(sent.filter((s) => s.url.pathname.endsWith("/game_schedule")).length, 0);
  const saved = sent.find((s) => s.url.pathname.endsWith("/fixture_findings"))!;
  assert.deepEqual(saved.body.map((r: any) => [r.kind, r.game_key, r.official.time]), [["moved", "2882639", "2027-01-10T16:00"]]);
  const emails = sent.filter((s) => s.url.hostname === "api.resend.com").map((s) => s.body.subject);
  assert.deepEqual(emails, ["Swish Assistant: 1 fixture doesn't match the official schedule", "Swish Assistant: the fixture check job failed"]);
});
