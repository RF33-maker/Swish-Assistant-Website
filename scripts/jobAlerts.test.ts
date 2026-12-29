// Run with: npx tsx --test scripts/jobAlerts.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

process.env.SUPABASE_URL ||= "https://example.supabase.co";
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test";
process.env.VITE_SUPABASE_ANON_KEY ||= "test";
process.env.CRON_SECRET = "secret";
process.env.RESEND_API_KEY = "test-key";
process.env.ADMIN_NOTIFY_EMAIL = "owner@example.com";

const realFetch = globalThis.fetch;

/** Runs one cron with Basketball England refusing, and returns the emails it tried to send. */
async function runCron(path: string) {
  const emails: any[] = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
    if (url === "https://api.resend.com/emails") {
      emails.push({ ...JSON.parse(String(init?.body)), headers: init?.headers });
      return new Response("{}", { status: 200 });
    }
    assert.match(url, /basketballengland\.co\.uk/, "no other request is expected");
    return new Response("Forbidden", { status: 403 });
  }) as typeof fetch;

  const { registerNblScoreRoutes } = await import("../server/nblScores");
  const { registerNationalCupRoutes } = await import("../server/nationalCup");
  const app = express();
  const deps = { requireAdmin: async () => null };
  registerNblScoreRoutes(app, deps);
  registerNationalCupRoutes(app, deps);
  const server = app.listen(0);
  try {
    const { port } = server.address() as { port: number };
    const res = await realFetch(`http://127.0.0.1:${port}${path}`, { headers: { Authorization: "Bearer secret" } });
    return { status: res.status, emails };
  } finally {
    server.close();
    globalThis.fetch = realFetch;
  }
}

for (const [path, job] of [
  ["/api/cron/nbl-scores", "Division Two scores"],
  ["/api/cron/national-cup", "National Cup results"],
]) {
  test(`a refused ${job} run emails the owner`, async () => {
    const { status, emails } = await runCron(path);
    assert.ok(status >= 500);
    assert.equal(emails.length, 1);
    assert.deepEqual(emails[0].to, ["owner@example.com"]);
    assert.equal(emails[0].subject, `Swish Assistant: the ${job} job failed`);
    assert.match(emails[0].text, /answered 403/);
    assert.match(emails[0].headers["Idempotency-Key"], /^job-alert\//);
  });
}
