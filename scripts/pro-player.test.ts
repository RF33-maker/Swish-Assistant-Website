// Run with: npx tsx --test scripts/pro-player.test.ts
// Swish+ Pro bought by a player with a claimed profile: billing (no coach role, no
// coach_access row) and the numbers-only prep report on their next opponent.
import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";

process.env.VITE_SUPABASE_URL ||= "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";

const { handlePlusEvent, resyncLapsedPlus } = await import("../server/billing/plusHandlers");
const { handleStripeEvent } = await import("../server/billing/handlers");
const { summarise, syncCoachBundle } = await import("../server/billing/entitlements");
const { buildPrepReport, currentTeam, nextFixture } = await import("../server/prep/prepRules");
const { buildLeagueSides } = await import("../shared/leagueSides");
const { isSameTeam } = await import("../shared/teamIdentity");
type EntitlementRow = import("../server/billing/entitlements").EntitlementRow;
type EntitlementStore = import("../server/billing/entitlements").EntitlementStore;
type AccessRow = import("../server/billing/store").AccessRow;
type ScheduleRow = import("../server/prep/prepRules").ScheduleRow;

function memory() {
  const rows: EntitlementRow[] = [];
  let n = 0;
  const store: EntitlementStore = {
    async forUser(userId) { return rows.filter((r) => r.user_id === userId); },
    async byRef(ref, source) { return rows.find((r) => r.external_ref === ref && r.source === source) ?? null; },
    async upsert(userId, entitlement, source, patch) {
      const have = rows.find((r) => r.user_id === userId && r.entitlement === entitlement && r.source === source);
      if (have) Object.assign(have, patch);
      else rows.push({ id: `e${++n}`, user_id: userId, entitlement, source, external_ref: null, expires_at: null, plan: null, founding: false, cancel_at_period_end: false, stripe_customer_id: null, livemode: false, created_at: "", updated_at: "", ...patch });
    },
    async updateByRef(ref, source, patch) {
      const hit = rows.filter((r) => r.external_ref === ref && r.source === source);
      hit.forEach((r) => Object.assign(r, patch));
      return hit.length;
    },
    // Like the real store: stripe rows, plus or coach (the real one also keeps only "sub_" refs).
    async recentlyLapsed(since, now) {
      return rows.filter((r) => r.source === "stripe" && r.expires_at && new Date(r.expires_at) >= since && new Date(r.expires_at) <= now);
    },
  };
  return { rows, store };
}

const NOW = new Date("2026-11-12T12:00:00Z");
const secs = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const ev = (type: string, object: any, livemode = false) => ({ id: `evt_${Math.random()}`, type, livemode, data: { object } }) as unknown as Stripe.Event;

function deps(store: EntitlementStore, opts: { subs?: Record<string, any>; chargeSub?: string | null; endPlus?: (u: string) => Promise<string | null> } = {}) {
  const mail: Array<{ subject: string; text: string }> = [];
  const asked: string[] = [];
  return {
    mail,
    asked,
    deps: {
      entitlements: store,
      retrieveSubscription: async (id: string) => {
        asked.push(id);
        if (!id.startsWith("sub_")) throw new Error(`not a subscription: ${id}`);
        return opts.subs?.[id] ?? { id, status: "active", items: { data: [{ current_period_end: secs("2026-12-12T12:00:00Z") }] } };
      },
      subscriptionForCharge: async () => opts.chargeSub ?? null,
      notify: async (subject: string, text: string) => { mail.push({ subject, text }); },
      endPlusRenewal: opts.endPlus,
      now: () => NOW,
    },
  };
}

const proCheckout = (md: Record<string, string> = {}) => ev("checkout.session.completed", {
  id: "cs_pp", client_reference_id: "p1", payment_status: "paid", subscription: "sub_pro", customer: "cus_p1",
  customer_details: { email: "player@example.com" },
  metadata: { product: "pro_player", user_id: "p1", plan: "monthly", player_id: "pl1", player_name: "Sam Player", team_name: "Gloucester City Kings Senior Men I", ...md },
});

// ---------- billing ----------

test("a player's Pro checkout writes coach + its Swish+, keyed by the subscription, and no coach role", async () => {
  const { rows, store } = memory();
  const ended: string[] = [];
  const d = deps(store, { endPlus: async (u) => { ended.push(u); return "Their own Swish+ (monthly) is set to stop."; } });
  const out = await handlePlusEvent(proCheckout(), d.deps);
  assert.match(out!, /Swish\+ Pro player monthly for p1/);
  assert.deepEqual(
    rows.map((r) => ({ e: r.entitlement, s: r.source, ref: r.external_ref, until: r.expires_at, plan: r.plan, cus: r.stripe_customer_id })),
    [
      { e: "coach", s: "stripe", ref: "sub_pro", until: "2026-12-12T12:00:00.000Z", plan: "monthly", cus: "cus_p1" },
      { e: "plus", s: "coach_bundle", ref: "sub_pro", until: "2026-12-12T12:00:00.000Z", plan: "monthly", cus: "cus_p1" },
    ],
  );
  const s = summarise(rows, null, NOW);
  assert.deepEqual({ plus: s.plus, coach: s.coach, proFor: s.proFor, plusSource: s.plusSource, plan: s.plan, cus: s.stripeCustomerId }, { plus: true, coach: true, proFor: "player", plusSource: "coach_bundle", plan: "monthly", cus: "cus_p1" });
  assert.deepEqual(ended, ["p1"], "their own Swish+ is told to stop renewing");
  assert.equal(d.mail.length, 1);
  assert.match(d.mail[0].subject, /New Swish\+ Pro player: Sam Player \(monthly\)/);
  assert.match(d.mail[0].text, /not the Coaches Hub/);
  assert.match(d.mail[0].text, /TEST MODE/);
});

test("the coach handler never treats a player's checkout as a coach purchase", async () => {
  let granted = false;
  const out = await handleStripeEvent(proCheckout(), {
    store: {} as any,
    roles: { grant: async () => { granted = true; return { changed: true }; }, revoke: async () => ({ changed: false }) },
    retrieveSubscription: async () => ({ id: "sub_pro", status: "active" }),
    notify: async () => {},
  });
  assert.equal(out, "ignored: not a coach checkout");
  assert.equal(granted, false);
});

test("a failing Swish+ stop or email still leaves Pro granted", async () => {
  const { rows, store } = memory();
  const d = deps(store, { endPlus: async () => { throw new Error("stripe down"); } });
  d.deps.notify = async () => { throw new Error("mail down"); };
  await handlePlusEvent(proCheckout({ plan: "annual" }), d.deps);
  assert.equal(rows.length, 2);
  assert.ok(summarise(rows, null, NOW).coach);
});

test("an unpaid or incomplete player checkout grants nothing", async () => {
  const { rows, store } = memory();
  const unpaid = proCheckout();
  (unpaid.data.object as any).payment_status = "unpaid";
  assert.equal(await handlePlusEvent(unpaid, deps(store).deps), "ignored: not paid yet");
  assert.equal(await handlePlusEvent(proCheckout({ plan: "season" }), deps(store).deps), "ignored: Pro player checkout without a user or plan");
  assert.equal(rows.length, 0);
});

test("renewal, cancel at period end, ending and refunds move both rows together", async () => {
  const { rows, store } = memory();
  const d = deps(store, { chargeSub: "sub_pro" });
  await handlePlusEvent(proCheckout(), d.deps);

  await handlePlusEvent(ev("invoice.paid", { subscription: "sub_pro", lines: { data: [{ period: { end: secs("2027-01-12T12:00:00Z") } }] } }), d.deps);
  assert.deepEqual(rows.map((r) => r.expires_at), ["2027-01-12T12:00:00.000Z", "2027-01-12T12:00:00.000Z"]);

  const out = await handlePlusEvent(ev("customer.subscription.updated", { id: "sub_pro", status: "active", cancel_at_period_end: true, items: { data: [{ current_period_end: secs("2027-01-12T12:00:00Z") }] } }), d.deps);
  assert.match(out!, /Swish\+ Pro updated for p1 \(cancels at period end\)/);
  assert.deepEqual(rows.map((r) => r.cancel_at_period_end), [true, true]);
  assert.ok(summarise(rows, null, NOW).cancelsAtPeriodEnd);

  await handlePlusEvent(ev("charge.refunded", { refunded: true }), d.deps);
  assert.deepEqual(rows.map((r) => r.expires_at), [NOW.toISOString(), NOW.toISOString()]);
  const after = summarise(rows, null, new Date(NOW.getTime() + 1000));
  assert.deepEqual({ plus: after.plus, coach: after.coach, proFor: after.proFor }, { plus: false, coach: false, proFor: null });
});

test("a deleted subscription ends both rows now", async () => {
  const { rows, store } = memory();
  const d = deps(store);
  await handlePlusEvent(proCheckout(), d.deps);
  const out = await handlePlusEvent(ev("customer.subscription.deleted", { id: "sub_pro", status: "canceled" }), d.deps);
  assert.match(out!, /Swish\+ Pro ended for p1/);
  assert.deepEqual(rows.map((r) => r.expires_at), [NOW.toISOString(), NOW.toISOString()]);
});

test("a missed player renewal is re-checked with Stripe; coach_access mirror rows are left to expireAccess", async () => {
  const { rows, store } = memory();
  const d = deps(store, { subs: { sub_pro: { id: "sub_pro", status: "active", items: { data: [{ current_period_end: secs("2026-12-20T12:00:00Z") }] } } } });
  await handlePlusEvent(proCheckout(), d.deps);
  rows.forEach((r) => (r.expires_at = "2026-11-11T12:00:00.000Z")); // the renewal event never came
  // A coach who bought on /coach-access: their coach row carries the coach_access uuid.
  await store.upsert("c1", "coach", "stripe", { external_ref: "7b0c6a0e-1111-4c2d-9e7f-123456789abc", expires_at: "2026-11-11T00:00:00.000Z" });

  const out = await resyncLapsedPlus(d.deps);
  assert.deepEqual(out, { resynced: 1, ended: 0 });
  assert.deepEqual(d.asked.filter((id) => id !== "sub_pro"), [], "only subscription refs are asked about");
  assert.deepEqual(rows.filter((r) => r.user_id === "p1").map((r) => r.expires_at), ["2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"]);
});

test("Pro is for a team when it comes from coach_access or a role, for a player when bought as one", async () => {
  const { rows, store } = memory();
  const access: AccessRow = {
    id: "7b0c6a0e-1111-4c2d-9e7f-123456789abc", user_id: "c1", team_id: "t1", team_name: "Kings", email: null, plan: "annual", status: "active",
    access_until: "2027-11-12T00:00:00.000Z", cancel_at_period_end: false, verified: false, livemode: false, stripe_customer_id: "cus_c1",
    stripe_subscription_id: "sub_coach", stripe_checkout_session_id: null, stripe_payment_intent_id: null, created_at: "", updated_at: "",
  };
  await syncCoachBundle(access, store, NOW);
  assert.equal(summarise(rows, null, NOW).proFor, "team");
  assert.equal(summarise([], "coach", NOW).proFor, "team");
  assert.equal(summarise([], "admin", NOW).proFor, "team");
  assert.equal(summarise([], null, NOW).proFor, null);
  // Swish+ alone is not Pro.
  const plusOnly = memory();
  await handlePlusEvent(ev("checkout.session.completed", { id: "cs_x", client_reference_id: "u9", payment_status: "paid", subscription: "sub_plus", metadata: { product: "plus", user_id: "u9", plan: "monthly", founding: "0" } }), deps(plusOnly.store).deps);
  const s = summarise(plusOnly.rows, null, NOW);
  assert.deepEqual({ plus: s.plus, coach: s.coach, proFor: s.proFor }, { plus: true, coach: false, proFor: null });
});

// ---------- whose team, which game ----------

test("the current team is the one in the player's latest game", () => {
  const rows = [
    { playerId: "a", teamName: "Old Club", leagueId: "L-old" },
    { playerId: "b", teamName: "New Club Senior Men", leagueId: "L-new" },
  ];
  assert.deepEqual(
    currentTeam(rows, [
      { teamName: "Old Club", leagueId: "L-old", matchtime: "2025-03-01T19:00:00+00:00" },
      { teamName: "New Club Senior Men", leagueId: "L-new", matchtime: "2026-11-08T18:00:00+00:00" },
    ], "a"),
    { teamName: "New Club Senior Men", leagueId: "L-new" },
  );
  // No games yet: the claim's main row.
  assert.deepEqual(currentTeam(rows, [], "a"), { teamName: "Old Club", leagueId: "L-old" });
  assert.equal(currentTeam([{ playerId: "a", teamName: null, leagueId: null }], [], "a"), null);
});

const sides = buildLeagueSides([{ league_id: "MEN", gender: "Men" }, { league_id: "CUP", gender: "Men" }, { league_id: "WOMEN", gender: "Women" }]);
const sameSide = (a: { name: string; leagueId: string }, b: { name: string; leagueId: string }) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId));
const game = (game_key: string, league_id: string, hometeam: string, awayteam: string, matchtime: string, status: string | null = "scheduled"): ScheduleRow => ({ game_key, league_id, hometeam, awayteam, matchtime, status });

test("the next fixture: soonest unfinished game for the player's side, in any competition", () => {
  const team = { teamName: "Gloucester City Kings Senior Men I", leagueId: "MEN" };
  const schedule = [
    game("done", "MEN", "Gloucester City Kings Senior Men I", "Bristol", "2026-11-12T08:00:00+00:00", "final"),
    game("long-ago", "MEN", "Gloucester City Kings Senior Men I", "Derby", "2026-11-12T07:00:00+00:00"),
    game("women", "WOMEN", "Gloucester City Kings", "Oxford", "2026-11-13T18:00:00+00:00"),
    game("u18", "MEN", "Gloucester City Kings U18", "Cardiff U18", "2026-11-13T19:00:00+00:00"),
    game("cup", "CUP", "Worthing Thunder", "Gloucester City Kings", "2026-11-14T17:30:00+00:00"),
    game("league", "MEN", "Gloucester City Kings Senior Men I", "Reading", "2026-11-15T17:30:00+00:00"),
    game("too-far", "MEN", "Gloucester City Kings Senior Men I", "Leeds", "2026-12-20T17:30:00+00:00"),
  ];
  assert.deepEqual(nextFixture(team, schedule, NOW, sameSide), {
    gameKey: "cup", leagueId: "CUP", matchtime: "2026-11-14T17:30:00+00:00", home: false, opponent: "Worthing Thunder", teamName: "Gloucester City Kings",
  });
  // Still the next game until three hours after tip-off.
  const onTheDay = [game("tonight", "MEN", "Reading", "Gloucester City Kings Senior Men I", "2026-11-12T10:00:00+00:00")];
  assert.equal(nextFixture(team, onTheDay, NOW, sameSide)?.gameKey, "tonight");
  assert.equal(nextFixture(team, onTheDay, new Date("2026-11-12T13:01:00Z"), sameSide), null);
  assert.equal(nextFixture(team, schedule.filter((g) => g.game_key === "too-far" || g.game_key === "women" || g.game_key === "u18"), NOW, sameSide), null);
});

test("a women's player gets the women's game, not the men's", () => {
  const team = { teamName: "London Lions", leagueId: "WOMEN" };
  const schedule = [
    game("men", "MEN", "London Lions", "Leicester Riders", "2026-11-13T18:00:00+00:00"),
    game("women", "WOMEN", "Sevenoaks Suns", "London Lions", "2026-11-14T18:00:00+00:00"),
  ];
  assert.equal(nextFixture(team, schedule, NOW, sameSide)?.gameKey, "women");
});

// ---------- the report ----------

const metric = (value: number, rank: number, of = 12, leagueAvg = 50, better: "high" | "low" = "high") => ({ value, leagueAvg, rank, of, better });
function factPack(): any {
  return {
    opponent: {
      name: "Reading Rockets", competition: "NBL Division One", gamesAnalysed: 9, record: "7-2", avgMargin: 8.4, dataThrough: "2026-11-08",
      recentGames: [
        { date: "2026-11-08", opponent: "Derby Trailblazers", score: "88-79", result: "W" },
        { date: "2026-11-01", opponent: "Bristol Academy", score: "70-75", result: "L" },
      ],
    },
    sampleNote: null,
    identity: {
      pace: metric(76.4, 2, 12, 72.1),
      offRating: metric(112.3, 1, 12, 101.2),
      defRating: metric(104.9, 11, 12, 101.2, "low"),
      netRating: metric(7.4, 2),
      efgPct: metric(54.2, 3, 12, 49.8),
      tovPct: metric(17.9, 10, 12, 15.1, "low"),
      orebPct: metric(28.1, 6),
      drebPct: metric(66.0, 12, 12, 70.3),
      ftRate: metric(31.0, 4),
      threeRate: metric(44.5, 1, 12, 36.0),
      astPct: metric(58.0, 7),
      oppEfgPct: metric(50.1, 8, 12, 49.8, "low"),
      forcedTovPct: metric(15.0, 5),
      oppFtRate: metric(25.0, 6, 12, 27, "low"),
      ptsShareThrees: metric(38.0, 1),
    },
    shooting: {
      chartedShots: 540,
      zones: { rim: { fga: 120, fgPct: 61.7, share: 22.2 }, paint: { fga: 60, fgPct: 40, share: 11.1 }, midrange: { fga: 40, fgPct: 35, share: 7.4 }, corner3: { fga: 90, fgPct: 40, share: 16.7 }, aboveBreak3: { fga: 230, fgPct: 33.5, share: 42.6 } },
      opponentShotsAllowedByZone: { rim: { fga: 150, fgPct: 58, share: 30 }, paint: { fga: 50, fgPct: 38, share: 10 }, midrange: { fga: 60, fgPct: 36, share: 12 }, corner3: { fga: 60, fgPct: 37, share: 12 }, aboveBreak3: { fga: 180, fgPct: 32, share: 36 } },
    },
    players: [
      { name: "Bench Big", shirt: 15, gp: 9, starts: 0, onRecentRoster: true, mpg: 14, ppg: 6.1, rebPg: 5, astPg: 0.4, fgPct: 55, threePct: 0, threeAttempts: 2, threePaPg: 0.2, ftPct: 60, ftaPg: 2, usageSharePct: 15, assistedShareOfMakes: 80, shotZones: null, shotSides: null, gamesWith4PlusFouls: 3 },
      { name: "Star Guard", shirt: 3, gp: 9, starts: 9, onRecentRoster: true, mpg: 33.1, ppg: 21.4, rebPg: 4.2, astPg: 5.6, fgPct: 46, threePct: 38.9, threeAttempts: 72, threePaPg: 8, ftPct: 85, ftaPg: 6, usageSharePct: 31.2, assistedShareOfMakes: 28,
        shotZones: { rim: { fga: 30, fgPct: 60, share: 20 }, paint: { fga: 10, fgPct: 40, share: 6.7 }, midrange: { fga: 20, fgPct: 40, share: 13.3 }, corner3: { fga: 10, fgPct: 40, share: 6.7 }, aboveBreak3: { fga: 80, fgPct: 37, share: 53.3 } },
        shotSides: { left: 70, right: 30, middle: 50 }, gamesWith4PlusFouls: 0 },
      { name: "Gone Player", shirt: 9, gp: 2, starts: 2, onRecentRoster: false, mpg: 30, ppg: 25, rebPg: 3, astPg: 2, fgPct: 50, threePct: 40, threeAttempts: 20, threePaPg: 5, ftPct: 80, ftaPg: 3, usageSharePct: 30, assistedShareOfMakes: 40, shotZones: null, shotSides: null, gamesWith4PlusFouls: 0 },
      { name: "Wing One", shirt: 11, gp: 9, starts: 9, onRecentRoster: true, mpg: 28, ppg: 12.2, rebPg: 6, astPg: 2, fgPct: 44, threePct: 35, threeAttempts: 40, threePaPg: 4.4, ftPct: 70, ftaPg: 2, usageSharePct: 20, assistedShareOfMakes: 70, shotZones: null, shotSides: { left: 10, right: 11, middle: 4 }, gamesWith4PlusFouls: 1 },
    ],
    lineups: { usualStartingFive: { players: ["Star Guard", "Wing One", "A", "B", "C"], started: 7, of: 9 } },
    gameFlow: { closeGames: 3, closeGameRecord: "2-1" },
    quarterSplits: [{ quarter: 1, avgNet: 4.1 }, { quarter: 2, avgNet: -1.2 }, { quarter: 3, avgNet: 3 }, { quarter: 4, avgNet: 2.5 }],
    ballSecurity: { forcedTurnoversPerGame: 13.2, fastBreakPointsPerGame: 11.4 },
    coachNotes: { team: "SECRET COACH NOTE", players: [{ name: "Star Guard", note: "SECRET: bad ankle" }] },
    matchup: { myTeam: "Someone" },
  };
}

test("the report: what to expect, best and worst ranks, shot profile, who to watch", () => {
  const r = buildPrepReport(factPack())!;
  assert.equal(r.opponent, "Reading Rockets");
  assert.equal(r.record, "7-2");
  assert.deepEqual(r.expect.slice(0, 2).map((n) => [n.label, n.value, n.rank, n.leagueAvg]), [["Pace (possessions a game)", "76.4", 2, "72.1"], ["Shots that are threes", "44.5%", 1, "36.0%"]]);
  // Top third of 12 (4) for good, bottom third for struggles; most extreme first.
  assert.deepEqual(r.goodAt.map((n) => n.key), ["offRating", "efgPct", "ftRate"]);
  assert.deepEqual(r.struggle.map((n) => n.key), ["drebPct", "defRating", "tovPct"]);
  assert.deepEqual(r.shots!.zones.map((z) => [z.label, z.share]), [["At the rim", 22.2], ["Paint", 11.1], ["Mid-range", 7.4], ["Corner three", 16.7], ["Above the break three", 42.6]]);
  assert.equal(r.shots!.allowed![0].share, 30);
  // Highest scorers on the current roster, best first; departed players left out.
  assert.deepEqual(r.players.map((p) => p.name), ["Star Guard", "Wing One", "Bench Big"]);
  const star = r.players[0];
  assert.deepEqual(star.topZone, { label: "Above the break three", share: 53.3 });
  assert.deepEqual(star.leans, { side: "left", pct: 70 });
  assert.equal(star.shirt, "3");
  assert.equal(r.players[1].leans, null, "a near-even split is not a lean");
  assert.equal(r.players[2].threePct, null, "three-point % needs 10 attempts");
  assert.deepEqual(r.startingFive, { players: ["Star Guard", "Wing One", "A", "B", "C"], started: 7, of: 9 });
  assert.deepEqual(r.closeGames, { games: 3, record: "2-1" });
});

test("the report never carries a coach's notes or the matchup", () => {
  const json = JSON.stringify(buildPrepReport(factPack()));
  assert.doesNotMatch(json, /SECRET/);
  assert.doesNotMatch(json, /matchup|coachNotes|Someone/);
});

test("one player written two ways is one card; same surname but overlapping games stays two", () => {
  const f = factPack();
  const base = { onRecentRoster: true, rebPg: 4, astPg: 2, fgPct: 40, ftPct: 75, ftaPg: 2, usageSharePct: 15, assistedShareOfMakes: 30, shotSides: null, gamesWith4PlusFouls: 1 };
  f.players.push(
    { ...base, name: "Osarumwense Fortune Iguma", shirt: 12, gp: 3, starts: 3, mpg: 27, ppg: 13, threePct: 30, threeAttempts: 10, threePaPg: 3.3,
      shotZones: { rim: { fga: 10, fgPct: 50, share: 50 }, paint: { fga: 0, fgPct: null, share: 0 }, midrange: { fga: 0, fgPct: null, share: 0 }, corner3: { fga: 0, fgPct: null, share: 0 }, aboveBreak3: { fga: 10, fgPct: 30, share: 50 } } },
    { ...base, name: "Fortune Iguma", shirt: 12, gp: 6, starts: 5, mpg: 21, ppg: 10, threePct: 50, threeAttempts: 30, threePaPg: 5,
      shotZones: { rim: { fga: 0, fgPct: null, share: 0 }, paint: { fga: 0, fgPct: null, share: 0 }, midrange: { fga: 0, fgPct: null, share: 0 }, corner3: { fga: 0, fgPct: null, share: 0 }, aboveBreak3: { fga: 20, fgPct: 40, share: 100 } } },
    // Same surname, different shirt: brothers, not one player.
    { ...base, name: "Sam Iguma", shirt: 4, gp: 9, starts: 0, mpg: 10, ppg: 11, threePct: null, threeAttempts: 0, threePaPg: 0, shotZones: null },
  );
  f.lineups.usualStartingFive.players = ["Star Guard", "Osarumwense Fortune Iguma", "A", "B", "C"];
  const r = buildPrepReport(f)!;
  const iguma = r.players.filter((p) => p.shirt === "12");
  assert.equal(iguma.length, 1, "one card for #12");
  const p = iguma[0];
  assert.equal(p.name, "Fortune Iguma", "the name from more games");
  assert.equal(p.gp, 9);
  assert.equal(p.starts, 8);
  assert.equal(p.ppg, 11); // (13×3 + 10×6) / 9
  assert.equal(p.threePct, 45); // by attempts: (30×10 + 50×30) / 40
  assert.equal(p.gamesWith4PlusFouls, 2);
  assert.deepEqual(p.topZone, { label: "Above the break three", share: 75 });
  assert.ok(r.players.some((x) => x.name === "Sam Iguma"), "a different shirt is a different player");
  assert.deepEqual(r.startingFive!.players.slice(0, 2), ["Star Guard", "Fortune Iguma"]);

  // Games that would overlap (more than the games analysed) can't be one player.
  const g = factPack();
  g.players.push({ ...base, name: "J Smith", shirt: 7, gp: 6, starts: 6, mpg: 20, ppg: 9, threePct: null, threeAttempts: 0, threePaPg: 0, shotZones: null },
    { ...base, name: "John Smith", shirt: 7, gp: 6, starts: 6, mpg: 20, ppg: 8, threePct: null, threeAttempts: 0, threePaPg: 0, shotZones: null });
  assert.equal(buildPrepReport(g)!.players.filter((x) => x.shirt === "7").length, 2);
});

test("no games, no report; a small competition still has a best and worst", () => {
  assert.equal(buildPrepReport({ opponent: { name: "X", gamesAnalysed: 0, record: "0-0" } }), null);
  assert.equal(buildPrepReport(null), null);
  const small = factPack();
  small.identity = { offRating: metric(110, 1, 4), defRating: metric(108, 4, 4, 100, "low"), efgPct: metric(50, 2, 4), tovPct: metric(15, 3, 4, 15, "low"), orebPct: metric(30, 2, 3) };
  const r = buildPrepReport(small)!;
  assert.deepEqual(r.goodAt.map((n) => n.key), ["offRating", "efgPct"]);
  assert.deepEqual(r.struggle.map((n) => n.key), ["defRating", "tovPct"]);
  assert.ok(!r.goodAt.some((n) => n.key === "orebPct"), "fewer than 4 teams ranked is not a rank");
});
