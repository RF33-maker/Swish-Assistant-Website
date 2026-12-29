// Run with: npx tsx --test scripts/usage.test.ts
//
// Usage analytics: nothing is kept or sent without a yes, events go to the
// right person, private parts of an address never leave, and a deleted
// account's data is removed.
import test from "node:test";
import assert from "node:assert/strict";
import { screenFor } from "../client/src/lib/usageEvents";
import { createUsageSender, uuidv7 } from "../client/src/lib/usageSender";
import { liveUsageData } from "../server/usageData";

function world(status: () => number = () => 200, stored = new Map<string, string>()) {
  let clock = Date.UTC(2026, 11, 29, 12);
  const posts: Array<{ url: string; body: any; leaving: boolean }> = [];
  const timers: Array<() => void> = [];
  const sender = createUsageSender({
    key: "phc_test",
    host: "https://example.test",
    context: { platform: "ios" },
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) },
    post: async (url, body, leaving) => {
      posts.push({ url, body: JSON.parse(body), leaving });
      const code = status();
      if (!code) throw new Error("offline");
      return { status: code };
    },
    now: () => clock,
    later: (run) => void timers.push(run),
  });
  const events = () => posts.flatMap((p) => p.body.batch as any[]);
  return { sender, stored, posts, timers, events, wait: (ms: number) => { clock += ms; } };
}

test("without a yes nothing is stored or sent", async () => {
  const { sender, stored, posts } = world();
  sender.setPerson(null, "visitor");
  sender.track("screen_viewed", { screen: "home" });
  await sender.flush();
  assert.equal(posts.length, 0);
  assert.equal(stored.size, 0);
});

test("changing to no drops what is waiting and forgets the visitor", async () => {
  const { sender, stored, posts } = world();
  sender.setPerson(null, "visitor");
  sender.setAllowed(true);
  sender.track("screen_viewed", { screen: "home" });
  assert.ok(stored.has("swish_usage_visitor"));
  sender.setAllowed(false);
  await sender.flush();
  assert.equal(posts.length, 0);
  assert.equal(stored.size, 0);
});

test("events wait until it's known who is signed in, then carry only what's listed", async () => {
  const { sender, posts, events, stored } = world();
  sender.setAllowed(true);
  sender.track("screen_viewed", { screen: "scores" });
  await sender.flush();
  assert.equal(posts.length, 0);
  sender.setPerson("user-1", "member");
  await sender.flush();
  assert.equal(posts[0].url, "https://example.test/batch/");
  const [event] = events();
  assert.equal(event.distinct_id, "user-1");
  assert.deepEqual(Object.keys(event.properties).sort(), ["$geoip_disable", "$ip", "$session_id", "platform", "role", "screen"]);
  assert.equal(event.properties.role, "member");
  assert.equal(event.properties.$ip, "0.0.0.0");
  assert.ok(!stored.has("swish_usage_visitor"), "no visitor id for somebody signed in");
});

test("signing in joins the visitor once; the next account isn't joined to the last", async () => {
  const { sender, events } = world();
  sender.setAllowed(true);
  sender.setPerson(null, "visitor");
  sender.track("screen_viewed", { screen: "home" });
  sender.setPerson("user-1", "member");
  sender.setPerson(null, "visitor");
  sender.track("screen_viewed", { screen: "sign_in" });
  sender.setPerson("user-2", "member");
  await sender.flush();
  const all = events();
  const joins = all.filter((e) => e.event === "$identify");
  const visitors = all.filter((e) => e.event === "screen_viewed").map((e) => e.distinct_id);
  assert.deepEqual(joins.map((e) => [e.distinct_id, e.properties.$anon_distinct_id]), [["user-1", visitors[0]], ["user-2", visitors[1]]]);
  assert.notEqual(visitors[0], visitors[1]);
});

test("offline and server errors are retried; a refusal is dropped", async () => {
  let status = 0;
  const { sender, posts, timers } = world(() => status);
  sender.setAllowed(true);
  sender.setPerson("user-1", "member");
  sender.track("post_liked");
  await sender.flush();
  status = 503;
  await sender.flush();
  status = 200;
  await sender.flush();
  assert.equal(posts.length, 3);
  assert.equal(new Set(posts.map((p) => p.body.batch[0].uuid)).size, 1, "the same event id, so a repeat isn't counted twice");
  assert.ok(timers.length > 0);

  status = 400;
  sender.track("post_liked");
  await sender.flush();
  await sender.flush();
  assert.equal(posts.length, 4);
});

test("a session ends after half an hour away", async () => {
  const { sender, events, wait } = world();
  sender.setAllowed(true);
  sender.setPerson("user-1", "member");
  sender.track("a");
  wait(29 * 60_000);
  sender.track("b");
  wait(31 * 60_000);
  sender.track("c");
  await sender.flush();
  const [a, b, c] = events().map((e) => e.properties.$session_id);
  assert.equal(a, b);
  assert.notEqual(b, c);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(parseInt(uuidv7(1_700_000_000_000).replace(/-/g, "").slice(0, 12), 16), 1_700_000_000_000);
});

test("a page reload carries on the same visit", async () => {
  const first = world();
  first.sender.setAllowed(true);
  first.sender.setPerson("user-1", "member");
  first.sender.track("a");
  await first.sender.flush();
  const second = world(() => 200, first.stored);
  second.sender.setAllowed(true);
  second.sender.setPerson("user-1", "member");
  second.sender.track("b");
  await second.sender.flush();
  assert.equal(first.events()[0].properties.$session_id, second.events()[0].properties.$session_id);
});

test("screens are named without ids, names or private codes", () => {
  assert.deepEqual(screenFor("/"), { screen: "home" });
  assert.deepEqual(screenFor("/player/jane-smith"), { screen: "player" });
  assert.deepEqual(screenFor("/competition/slb-men/game/abc-123"), { screen: "game", league: "slb-men" });
  assert.deepEqual(screenFor("/competition/slb-men", "?section=leaders&q=jane"), { screen: "league", section: "leaders", league: "slb-men" });
  assert.deepEqual(screenFor("/feed", "?view=news"), { screen: "feed", section: "news" });
  assert.deepEqual(screenFor("/feed", "?view=jane%20smith%40example.com"), { screen: "feed" });
  assert.deepEqual(screenFor("/inbox/42"), { screen: "inbox" });
  for (const path of ["/media/claim/secret", "/playbook/share/code", "/reset-password", "/auth/confirm", "/widget/scores", "/admin/player-claims", "/nowhere"]) {
    assert.equal(screenFor(path), null, path);
  }
});

test("deleting an account's usage data", async () => {
  assert.equal(liveUsageData({}), null);
  await assert.rejects(liveUsageData({ VITE_POSTHOG_KEY: "phc_x" })!.deletePerson("user-1"), /can't be deleted/);

  const calls: Array<{ url: string; init: any }> = [];
  let reply = new Response(JSON.stringify({ persons_found: 1, deletion_errors: [] }), { status: 202 });
  const usage = liveUsageData({ VITE_POSTHOG_KEY: "phc_x", POSTHOG_PERSONAL_API_KEY: "k", POSTHOG_PROJECT_ID: "7" }, (async (url: any, init: any) => {
    calls.push({ url, init });
    return reply;
  }) as typeof fetch)!;
  assert.equal(await usage.deletePerson("user-1"), 1);
  assert.equal(calls[0].url, "https://eu.posthog.com/api/projects/7/persons/bulk_delete/");
  assert.deepEqual(JSON.parse(calls[0].init.body), { distinct_ids: ["user-1"], delete_events: true, delete_recordings: true });

  reply = new Response("no", { status: 403 });
  await assert.rejects(usage.deletePerson("user-1"), /403/);
  reply = new Response(JSON.stringify({ persons_found: 1, deletion_errors: [{ step: "events" }] }), { status: 202 });
  await assert.rejects(usage.deletePerson("user-1"), /partly/);
});
