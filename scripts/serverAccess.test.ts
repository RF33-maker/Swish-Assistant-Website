// Run with: npx tsx --test scripts/serverAccess.test.ts
// Who the server lets into a club's scouting notes and plans, and into private competitions.
// Drives the real routes over HTTP with an in-memory database: nothing leaves the machine.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

process.env.VITE_SUPABASE_URL = "http://supabase.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let dispatched: Row[] = [];
let users: Record<string, Row> = {};

/** Just enough of the Supabase query builder for these routes. */
function fakeFrom(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let columns = "*";
  let write: { kind: "insert" | "update" | "delete"; values?: Row } | null = null;
  let one = false;

  const run = () => {
    const rows = (db[table] ||= []);
    const hits = rows.filter((r) => filters.every((f) => f(r)));
    if (write?.kind === "insert") rows.push({ id: `new-${rows.length}`, ...write.values });
    else if (write?.kind === "update") hits.forEach((r) => Object.assign(r, write!.values));
    else if (write?.kind === "delete") db[table] = rows.filter((r) => !hits.includes(r));
    if (write) return { data: null, error: null };
    // The one JSON path the routes ask for.
    const data = hits.map((r) => (columns.includes("coachNotes:facts->coachNotes") ? { ...r, facts: undefined, coachNotes: r.facts?.coachNotes ?? null } : { ...r }));
    return { data: one ? data[0] ?? null : data, error: null };
  };

  const q: any = {
    select: (c: string) => ((columns = c), q),
    eq: (k: string, v: any) => (filters.push((r) => r[k] === v), q),
    in: (k: string, v: any[]) => (filters.push((r) => v.includes(r[k])), q),
    ilike: (k: string, v: string) => (filters.push((r) => String(r[k]).toLowerCase().includes(v.replace(/%/g, "").toLowerCase())), q),
    order: () => q,
    limit: () => q,
    range: () => q,
    maybeSingle: () => ((one = true), q),
    single: () => ((one = true), q),
    insert: (values: Row) => ((write = { kind: "insert", values }), q),
    update: (values: Row) => ((write = { kind: "update", values }), q),
    delete: () => ((write = { kind: "delete" }), q),
    then: (ok: any, fail: any) => Promise.resolve().then(run).then(ok, fail),
  };
  return q;
}

let server: Server;
let base = "";
const realFetch = globalThis.fetch;

before(async () => {
  const { supabaseAdmin } = await import("../server/supabaseServiceClient");
  const client = supabaseAdmin as any;
  client.from = fakeFrom;
  client.rpc = async () => ({ data: "scout-secret", error: null });
  client.auth.getUser = async (token: string) => ({ data: { user: users[token] ?? null }, error: users[token] ? null : new Error("bad token") });
  // The scouting agent itself.
  globalThis.fetch = (async (url: any, init?: any) => {
    if (!String(url).startsWith("http://supabase.invalid")) return realFetch(url, init);
    dispatched.push(JSON.parse(init.body));
    return new Response("{}", { status: 202 });
  }) as typeof fetch;

  const { registerRoutes } = await import("../server/routes");
  const app = express();
  app.use(express.json());
  await registerRoutes(app);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

async function call(method: string, path: string, who?: string, body?: Row) {
  const res = await realFetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${who}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

// ----- scouting -----

const VICTIM = "Reading Rockets";
const RIVAL = "Derby Trailblazers";
const AT = "2026-12-01T10:00:00.000Z";

const report = (id: string, league_id: string, coachNotes: Row | null, extra: Row = {}): Row => ({
  id, league_id, opponent_name: RIVAL, for_team_name: VICTIM, tier: "full", window: "season", scope_key: "",
  status: "ready", plan: { headline: "plan" }, facts: { coachNotes }, teaser: null, edits: null,
  generated_at: AT, updated_at: AT, ...extra,
});

beforeEach(() => {
  dispatched = [];
  users = {
    admin: { id: "u-admin", app_metadata: { role: "admin" } },
    coach: { id: "u-coach", app_metadata: { role: "coach", team_id: "t-victim" } },
    otherCoach: { id: "u-other", app_metadata: { role: "coach", team_id: "t-rival" } },
    // Owns "own", a competition they made and named a club in after someone else's.
    attacker: { id: "u-attacker", app_metadata: {} },
    owner: { id: "u-owner", app_metadata: {} },
    member: { id: "u-member", app_metadata: {} },
  };
  db = {
    competitions: [
      { league_id: "bcb", user_id: "u-owner", is_public: true, parent_league_id: null },
      { league_id: "own", user_id: "u-attacker", is_public: false, parent_league_id: null },
    ],
    teams: [
      { team_id: "t-victim", name: VICTIM, league_id: "bcb" },
      { team_id: "t-rival", name: RIVAL, league_id: "bcb" },
      { team_id: "t-fake", name: VICTIM, league_id: "own" },
    ],
    scout_coach_notes: [
      { id: "n1", league_id: "bcb", for_team_name: VICTIM, opponent_name: RIVAL, scope: "team", player_key: "", player_name: null, note: "our secret", updated_at: AT },
    ],
    // As the agent's sweep would leave it: the club's plan, notes included, in the other competition.
    scout_agent_reports: [report("r-own", "own", { aboutTheOpponent: "our secret" })],
  };
});

const notesUrl = (league: string) => `/api/scout-agent/notes?${new URLSearchParams({ leagueId: league, opponent: RIVAL, forTeam: VICTIM })}`;
const reportUrl = (league: string, forTeam = VICTIM) => `/api/scout-agent/report?${new URLSearchParams({ leagueId: league, opponent: RIVAL, forTeam })}`;
const noteBody = (league: string, note: string) => ({ leagueId: league, opponent: RIVAL, forTeam: VICTIM, scope: "team", note });
const buildBody = (league: string, extra: Row = {}) => ({ leagueId: league, opponent: RIVAL, forTeam: VICTIM, ...extra });
const editBody = (league: string) => ({ leagueId: league, opponent: RIVAL, forTeam: VICTIM, window: "season", fields: { headline: "mine now" } });

test("a competition of your own does not open another club's notes", async () => {
  for (const league of ["own", "bcb"]) {
    const who = league === "own" ? "attacker" : "owner";
    const read = await call("GET", notesUrl(league), who);
    assert.equal(read.status, 403);
    assert.ok(!JSON.stringify(read.body).includes("our secret"));
    assert.equal((await call("PUT", "/api/scout-agent/notes", who, noteBody(league, "overwritten"))).status, 403);
    assert.equal((await call("PUT", "/api/scout-agent/notes", who, noteBody(league, ""))).status, 403);
  }
  assert.deepEqual(db.scout_coach_notes.map((n) => n.note), ["our secret"]);
});

test("nor the plans written from them: report, list, edits and build", async () => {
  const seen = await call("GET", reportUrl("own"), "attacker");
  assert.equal(seen.body.report, null);
  assert.ok(!JSON.stringify(seen.body).includes("our secret"));

  const list = await call("GET", "/api/scout-agent/list?leagueId=own", "attacker");
  assert.deepEqual(list.body.reports, []);

  assert.equal((await call("PUT", "/api/scout-agent/edits", "attacker", editBody("own"))).status, 403);
  assert.equal(db.scout_agent_reports[0].edits, null);

  assert.equal((await call("POST", "/api/scout-agent/build", "attacker", buildBody("own", { force: true }))).status, 403);
  // A window nobody has built yet would have the agent read the notes afresh.
  assert.equal((await call("POST", "/api/scout-agent/build", "attacker", buildBody("own", { window: "last3" }))).status, 403);
  assert.equal(dispatched.length, 0);
});

test("another club's coach and signed-out visitors get nothing", async () => {
  for (const who of ["otherCoach", "member", undefined]) {
    assert.equal((await call("GET", notesUrl("bcb"), who)).status, 403);
    assert.equal((await call("GET", reportUrl("own"), who)).body.report, null);
  }
  assert.equal((await call("POST", "/api/scout-agent/build", "otherCoach", buildBody("bcb"))).status, 403);
});

test("the club's coach and an admin keep their notes and plans", async () => {
  db.scout_agent_reports.push(report("r-bcb", "bcb", { aboutTheOpponent: "our secret" }));
  for (const who of ["coach", "admin"]) {
    const notes = await call("GET", notesUrl("bcb"), who);
    assert.equal(notes.status, 200);
    assert.deepEqual(notes.body.notes.map((n: Row) => n.note), ["our secret"]);
    assert.equal((await call("GET", reportUrl("bcb"), who)).body.report.id, "r-bcb");
    const list = await call("GET", "/api/scout-agent/list?leagueId=bcb", who);
    assert.deepEqual(list.body.reports.map((r: Row) => r.id), ["r-bcb"]);
  }
  assert.equal((await call("PUT", "/api/scout-agent/notes", "coach", noteBody("bcb", "new note"))).status, 200);
  assert.equal(db.scout_coach_notes[0].note, "new note");
  assert.equal((await call("PUT", "/api/scout-agent/edits", "coach", editBody("bcb"))).status, 200);
  assert.equal((await call("POST", "/api/scout-agent/build", "coach", buildBody("bcb", { force: true }))).status, 202);
  assert.equal(dispatched[0].forTeamName, VICTIM);
});

test("an owner still builds, reads and edits plans where no club's notes are involved", async () => {
  db.scout_coach_notes = [];
  db.scout_agent_reports = [report("r-bcb", "bcb", null)];
  const seen = await call("GET", reportUrl("bcb"), "owner");
  assert.equal(seen.body.access, "full");
  assert.equal(seen.body.report.id, "r-bcb");
  const list = await call("GET", "/api/scout-agent/list?leagueId=bcb", "owner");
  assert.deepEqual(list.body.reports.map((r: Row) => r.id), ["r-bcb"]);
  assert.equal((await call("PUT", "/api/scout-agent/edits", "owner", editBody("bcb"))).status, 200);
  assert.equal((await call("POST", "/api/scout-agent/build", "owner", buildBody("bcb", { force: true }))).status, 202);
  assert.equal(dispatched.length, 1);
});

// ----- private competitions -----

/** REBA SL's shape: a private season parent with public age groups under it. */
function publicData() {
  const comp = (league_id: string, is_public: boolean, parent_league_id: string | null = null) => ({ league_id, is_public, parent_league_id });
  db = {
    competitions: [
      comp("reba", false), comp("reba-15u", true, "reba"), comp("reba-18u", true, "reba"),
      comp("secret", false), comp("secret-child", false, "secret"),
      comp("open", true), comp("open-feed", false, "open"),
    ],
  };
  const ids = db.competitions.map((c) => c.league_id);
  db.player_stats = ids.map((id) => ({ league_id: id, player_id: `p-${id}` }));
  db.teams = ids.map((id) => ({ league_id: id, team_id: `t-${id}`, name: id }));
}

async function leaguesSeen(leagueIds: string[], parentLeagueId?: string) {
  const stats = await call("POST", "/api/public/player-stats", undefined, { leagueIds, parentLeagueId });
  const teams = await call("POST", "/api/public/league-data", undefined, { table: "teams", leagueIds, parentLeagueId });
  const of = (res: { body: any }) => res.body.rows.map((r: Row) => r.league_id).sort();
  assert.deepEqual(of(stats), of(teams));
  return of(stats);
}

test("naming a parent does not open a private competition", async () => {
  publicData();
  assert.deepEqual(await leaguesSeen(["secret"], "secret"), []);
  assert.deepEqual(await leaguesSeen(["secret", "secret-child"], "secret"), []);
  assert.deepEqual(await leaguesSeen(["secret-child"], "secret"), []);
  assert.deepEqual(await leaguesSeen(["secret"], "reba"), []);
  assert.deepEqual(await leaguesSeen(["reba"], "reba"), []);
});

test("REBA SL still rolls up its public children, and feed children of public parents stay open", async () => {
  publicData();
  assert.deepEqual(await leaguesSeen(["reba", "reba-15u", "reba-18u"], "reba"), ["reba-15u", "reba-18u"]);
  assert.deepEqual(await leaguesSeen(["reba-15u", "reba-18u"]), ["reba-15u", "reba-18u"]);
  assert.deepEqual(await leaguesSeen(["open", "open-feed", "secret"], "open"), ["open", "open-feed"]);
});
