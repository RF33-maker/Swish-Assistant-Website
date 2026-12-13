// Run with: npx tsx --test scripts/alertPicture.test.ts
import test from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ||= "https://example.supabase.co";
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test";
process.env.VITE_SUPABASE_ANON_KEY ||= "test";
const load = () => import("../server/pushAlerts");

const game = (league: string | null = "league", home: string | null = "home") => ({
  teamSlugs: { 1: new Set(["knights"]), 2: new Set(["hoods"]) },
  images: { teams: { 1: home, 2: "away" }, league },
});
const follows = (...keys: string[]) => ({ teamKeys: new Set(keys) });

test("an alert about the game shows the league's logo", async () => {
  const { imageFor } = await load();
  assert.equal(imageFor(follows(), game(), { side: null }), "league");
  assert.equal(imageFor(follows("knights", "hoods"), game(), { side: null }), "league");
  assert.equal(imageFor(follows(), game(null), { side: null }), "home");
});

test("a followed team, or the side the alert is about, shows its own logo", async () => {
  const { imageFor } = await load();
  assert.equal(imageFor(follows("hoods"), game(), { side: null }), "away");
  assert.equal(imageFor(follows("hoods"), game(), { side: 1 }), "home");
  assert.equal(imageFor(follows("knights"), game("league", null), { side: null }), "league");
});

test("stored logos are sent resized, others as they are", async () => {
  const { alertPicture } = await load();
  assert.equal(
    alertPicture("https://x.supabase.co/storage/v1/object/public/team-logos/a.png?v=2"),
    "https://x.supabase.co/storage/v1/render/image/public/team-logos/a.png?v=2&width=300&height=300&resize=contain",
  );
  assert.equal(alertPicture("https://swishassistant.com/logos/REBA-SL.png"), "https://swishassistant.com/logos/REBA-SL.png");
  assert.equal(alertPicture(null), null);
});
