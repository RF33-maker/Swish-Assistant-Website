// Do the named matchups share the floor with the player? Rebuilds reports as of the morning before
// past games, with and without rotations, and measures the minutes really shared in each. Reads only.
//   DOTENV_CONFIG_PATH=<.env> NODE_OPTIONS="--import dotenv/config" npx tsx scripts/player-scout-backtest.ts <competition id> [from date] [max player-games]
(async () => {
  const [leagueId, from = "2026-11-28", max = "60"] = process.argv.slice(2);
  const { supabaseAdmin: db } = await import("../server/supabaseServiceClient");
  const { playerReportFor } = await import("../server/prep/playerReport");
  const { loadLeagueStints } = await import("../server/rotationScoutService");
  const { overlap } = await import("../server/rotationScout");
  const { data: games, error } = await db.from("game_schedule").select("*").eq("league_id", leagueId).eq("status", "final").gte("matchtime", from).order("matchtime");
  if (error) throw new Error(error.message);
  const stints = await loadLeagueStints([leagueId]);
  type S = (typeof stints)[number];
  const byGame = new Map<string, S[]>();
  for (const s of stints) byGame.set(s.game_key, [...(byGame.get(s.game_key) ?? []), s]);
  const shared = (rows: S[], a: string, b: string) => {
    const A = rows.filter((s) => s.lineup_player_ids?.includes(a)), B = rows.filter((s) => s.lineup_player_ids?.includes(b));
    return A.reduce((t, x) => t + B.reduce((u, y) => u + overlap(x.start_game_secs, x.end_game_secs, y.start_game_secs, y.end_game_secs), 0), 0) / 60;
  };
  // Every third rotation player of every game, so the sample is spread out and the same each run.
  const cases: Array<{ g: any; id: string; team: string }> = [];
  for (const g of games || []) {
    const mins = new Map<string, number>(), side = new Map<string, string>();
    for (const s of byGame.get(g.game_key) ?? []) for (const id of s.lineup_player_ids ?? []) { mins.set(id, (mins.get(id) ?? 0) + s.seconds_played / 60); side.set(id, s.team_id); }
    Array.from(mins.entries()).filter(([, m]) => m >= 12).sort((a, b) => a[0].localeCompare(b[0])).forEach(([id], i) => { if (i % 3 === 0) cases.push({ g, id, team: side.get(id)! }); });
  }
  const step = Math.max(1, Math.floor(cases.length / Number(max)));
  const picked = cases.filter((_, i) => i % step === 0).slice(0, Number(max));
  const { data: names } = await db.from("player_stats").select("team_id, team_name").eq("league_id", leagueId).in("team_id", Array.from(new Set(picked.map((c) => c.team)))).limit(5000);
  const nameOf = new Map((names || []).map((n: any) => [n.team_id, n.team_name]));
  const tot = { new: { mins: 0, n: 0, on: 0, slots: 0 }, old: { mins: 0, n: 0, on: 0, slots: 0 } };
  let compared = 0;
  for (const c of picked) {
    const now = new Date(new Date(c.g.matchtime).getTime() - 24 * 3_600_000);
    const claim: any = { claimId: "backtest", primaryPlayerId: c.id, playerName: "x", profileSlug: null, rows: [{ playerId: c.id, teamName: nameOf.get(c.team), leagueId }] };
    const run = (rotation: boolean) => playerReportFor(claim, { now, schedule: [{ ...c.g, status: "scheduled" }], ai: false, rotation });
    const [a, b] = await Promise.all([run(true), run(false)]);
    if (!a.report?.plan?.rotation || !b.report?.matchups.length) continue;
    compared++;
    const rows = byGame.get(c.g.game_key)!;
    for (const [k, r] of [["new", a.report], ["old", b.report]] as const) for (const m of r.matchups) {
      const s = shared(rows, c.id, m.playerId);
      tot[k].mins += s; tot[k].slots++; if (s >= 5) tot[k].on++;
    }
  }
  const line = (k: "new" | "old") => `${(tot[k].mins / tot[k].slots).toFixed(1)} min shared per named matchup, ${Math.round((100 * tot[k].on) / tot[k].slots)}% shared 5+ min`;
  console.log(`${compared} player-games of ${picked.length} picked (${cases.length} possible)\nwith rotations: ${line("new")}\nbefore:         ${line("old")}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
