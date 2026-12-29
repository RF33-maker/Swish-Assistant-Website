// Prints a claimed player's individual scouting report and the delivery dry run. Reads only.
//   DOTENV_CONFIG_PATH=<.env> NODE_OPTIONS="--import dotenv/config" npx tsx scripts/player-scout-preview.ts rhys-farrell [2026-12-18T09:05:00Z]
(async () => {
  const slug = process.argv[2] || "rhys-farrell";
  const at = process.argv[3] ? new Date(process.argv[3]) : new Date();
  const { claimForSlug } = await import("../server/prep/prepRoutes");
  const { playerReportFor } = await import("../server/prep/playerReport");
  const { sendPlayerScouts } = await import("../server/prep/playerReportRoutes");
  const { supabaseAdmin } = await import("../server/supabaseServiceClient");
  // As of a past date: the fixtures ahead of it then, whether or not they've been played since.
  const scheduleAsOf = async (d: Date) => {
    const { data, error } = await supabaseAdmin.from("game_schedule").select("*").gte("matchtime", d.toISOString()).lte("matchtime", new Date(d.getTime() + 21 * 86_400_000).toISOString()).limit(1000);
    if (error) throw new Error(error.message);
    return (data || []).map((g: any) => ({ ...g, status: "scheduled" }));
  };
  const claim = await claimForSlug(slug);
  if (!claim) throw new Error(`No approved claim on ${slug}`);
  const t0 = Date.now();
  const out = await playerReportFor(claim, { ...(process.argv[3] ? { now: at, schedule: await scheduleAsOf(at) } : {}), ai: process.env.WITH_AI === "1" });
  console.log(JSON.stringify({ ms: Date.now() - t0, team: out.team, fixture: out.fixture, report: out.report }, null, 2));
  const run = await sendPlayerScouts({ dryRun: true, now: at, audience: "everyone" });
  console.log(JSON.stringify(run.results.filter((r) => r.outcome !== "no Pro"), null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
