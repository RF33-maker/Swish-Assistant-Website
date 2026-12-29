// Write the players' individual scouting reports, and how each one read after the game, into the Obsidian vault.
//   NODE_OPTIONS="--import dotenv/config" npx tsx scripts/export-player-scouts.ts [--preview <profile slug> ...]
// Writes, under "Player Scouting" in the vault (override with PLAYER_SCOUT_DIR):
//   Reports/<date> <player> <at|v> <opponent> (auto).md     one note per report sent (inbox_items kind player_scout),
//                                                            with "After the game" once the box score is in
//   Reports/<date> <player> <at|v> <opponent> (preview).md  --preview: the report as it would be built now (no AI wording)
//   Data/Summary.md                                          matchups that played, and points that held, across every sent report
// Reads the database; writes nothing to it. Notes without "auto: true" in their frontmatter are left alone,
// as in scripts/export-scout-lab.ts (the coaches' Scouting Lab).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Row = Record<string, any>;

(async () => {
  const { supabaseAdmin } = await import("../server/supabaseServiceClient");
  const { BOX_COLUMNS } = await import("../server/prep/playerScout");
  const { claimForSlug, claimForUser } = await import("../server/prep/prepRoutes");
  const { playerReportFor } = await import("../server/prep/playerReport");
  const { checkReport } = await import("../server/prep/playerScoutCheck");
  const { clubDisplayName } = await import("../shared/teamIdentity");
  type Report = import("../server/prep/playerReportRules").PlayerScoutReport;
  type Check = import("../server/prep/playerScoutCheck").ReportCheck;

  const root = process.env.PLAYER_SCOUT_DIR || path.join(os.homedir(), "SWISHASSISTANT", "Player Scouting");
  fs.mkdirSync(path.join(root, "Reports"), { recursive: true });
  fs.mkdirSync(path.join(root, "Data"), { recursive: true });

  const previews: string[] = [];
  for (let i = 2; i < process.argv.length; i++) if (process.argv[i] === "--preview" && process.argv[i + 1]) previews.push(process.argv[++i]);

  const safe = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim();
  const day = (iso: string) => String(iso).slice(0, 10);
  const one = (v: number | null | undefined) => (v == null ? "-" : (Math.round(v * 10) / 10).toString());
  const yesNo = (v: boolean | null) => (v == null ? "can't tell" : v ? "yes" : "no");
  const writeIfAuto = (file: string, text: string) => {
    if (fs.existsSync(file) && !/^auto: true$/m.test(fs.readFileSync(file, "utf8").split("\n---")[0])) return false;
    fs.writeFileSync(file, text);
    return true;
  };

  async function gameLines(gameKey: string): Promise<Row[]> {
    const { data, error } = await supabaseAdmin.from("player_stats").select(BOX_COLUMNS).eq("game_key", gameKey);
    if (error) throw new Error(error.message);
    return (data || []) as Row[];
  }

  function note(r: Report, meta: { kind: "auto" | "preview"; sentAt: string | null; check: Check | null; score: string | null }): string {
    const f = r.fixture;
    const where = f.home ? "v" : "at";
    const matchups = r.matchups.map((m, i) => {
      const pts = [...m.edges.map((p) => ({ p, k: "Edge" })), ...m.risks.map((p) => ({ p, k: "Watch" }))];
      return [
        `### ${i + 1}. ${m.name}${m.shirt ? ` #${m.shirt}` : ""}`,
        "",
        `- Position: ${m.position.source === "profile" ? `${m.position.stored} (profile)` : `likely ${m.position.position} (${m.position.basis ?? "estimate"})`}`,
        `- Line: ${one(m.line.ppg)} pts, ${one(m.line.rebPg)} reb, ${one(m.line.astPg)} ast${m.line.mpg != null ? `, ${Math.round(m.line.mpg)} min` : ""} · ${m.sample}`,
        `- Why them: ${m.why} (fit ${m.fit})`,
        m.availability ? `- Availability: ${m.availability}` : "",
        ...pts.map(({ p, k }) => `- **${k}: ${p.label}.** You ${p.you.value} (${p.you.compare}). Them ${p.them.value} (${p.them.compare}).`),
        ...m.strengths.map((n) => `- Their strength: ${n.label}, ${n.value}${n.compare ? ` (${n.compare})` : ""}`),
        ...m.weaknesses.map((n) => `- Their weakness: ${n.label}, ${n.value}${n.compare ? ` (${n.compare})` : ""}`),
      ].filter(Boolean).join("\n");
    });
    const cues = r.cues.map((c) => `- ${c.text} (\`${c.key}\`, against ${r.matchups.find((m) => m.playerId === c.about)?.name ?? "?"})`);
    const pl = r.plan ?? null;
    const lines = (ls: Array<{ text: string; why: string; small?: boolean }>) => (ls.length ? ls.map((l) => `- **${l.text}.** ${l.why}${l.small ? " (small sample)" : ""}`) : ["- _Nothing clear._"]);
    const plan = pl ? [
      "## Plan", "",
      "### Your strengths against them", "", ...(pl.strengths.length ? pl.strengths.map((s) => `- **${s.label}:** ${s.value}${s.against ? `. ${s.against} (${s.verdict})` : ""}${s.small ? " (small sample)" : ""}`) : ["- _Nothing clear._"]), "",
      ...r.matchups.flatMap((m) => [`### Prep: ${m.name}`, "", ...lines(pl.matchups[m.playerId]?.lines ?? []), ""]),
      ...(pl.rotation ? ["### All game", "", ...lines(pl.rotation.always), "", ...pl.rotation.spells.flatMap((s) => [`### ${s.label}`, "", `Likely group (${s.seen.games} of ${s.seen.of} games): ${s.group.map((g) => g.name).join(", ")}`, "", ...lines(s.lines), ""])] : []),
      "### Team approach: with the ball", "", ...lines(pl.team.withBall), "", "### Team approach: without the ball", "", ...lines(pl.team.withoutBall), "",
    ] : [];
    const c = meta.check;
    const after = c
      ? [
          "## After the game",
          "",
          `Written by the exporter from the box score${meta.score ? ` (${meta.score})` : ""}. You played: ${c.youPlayed ? `yes${c.youMinutes != null ? `, ${c.youMinutes} min` : ""}` : "no"}. Named matchups who played 10+ minutes: ${c.matchupsPlayed.played} of ${c.matchupsPlayed.of}. Points that held: ${c.pointsHeld.held} of ${c.pointsHeld.judged} judged.`,
          "",
          "| Matchup | Played | Min | Point | You: game v season | Them: game v season | Held |",
          "|---|---|---|---|---|---|---|",
          ...c.matchups.flatMap((m) => (m.points.length ? m.points : [null]).map((p) => p
            ? `| ${m.name} | ${m.played ? "yes" : "no"} | ${m.minutes ?? "-"} | ${p.label} | ${one(p.you.game)} v ${one(p.you.season)} | ${one(p.them.game)} v ${one(p.them.season)} | ${yesNo(p.held)} |`
            : `| ${m.name} | ${m.played ? "yes" : "no"} | ${m.minutes ?? "-"} | (no edge or risk) | | | |`)),
          "",
          "A side counts as showing when the game number was on the scouted side of its season number (a high trait at 80%+ of it, a low one at no more than 120%). One game is noise: read [[Summary]] for the counts.",
          "",
        ]
      : ["## After the game", "", "_Not played yet, or no box score in the database. The exporter fills this in once there is one._", ""];
    return [
      "---",
      "type: player-scout",
      "auto: true",
      `status: ${meta.kind}`,
      `created: ${new Date().toISOString().slice(0, 10)}`,
      `game_date: ${day(f.matchtime)}`,
      `game_key: ${f.gameKey}`,
      `player: ${r.player.name}`,
      `team: ${f.teamName}`,
      `opponent: ${f.opponent}`,
      `competition: ${f.competition ?? ""}`,
      `position: ${r.player.position ? `${r.player.position.position} (${r.player.position.source})` : "unknown"}`,
      `sent: ${meta.sentAt ?? ""}`,
      `cues_by: ${r.cuesBy}`,
      c ? `matchups_played: ${c.matchupsPlayed.played} of ${c.matchupsPlayed.of}` : "",
      c ? `points_held: ${c.pointsHeld.held} of ${c.pointsHeld.judged}` : "",
      `tags: [player-scout, ${meta.kind}]`,
      "---",
      "",
      `# ${r.player.name}: ${where} ${clubDisplayName(f.opponent)}, ${day(f.matchtime)}`,
      "",
      meta.kind === "preview"
        ? "A preview built by the exporter (not sent, no AI wording). See [[Individual scouting report]] for how it is made."
        : `The report as sent to the player's inbox${meta.sentAt ? ` on ${day(meta.sentAt)}` : ""}. See [[Individual scouting report]] for how it is made.`,
      "",
      "## You",
      "",
      `- Position: ${r.player.position ? (r.player.position.source === "profile" ? `${r.player.position.stored} (profile)` : `likely ${r.player.position.position} (${r.player.position.basis})`) : "unknown"}`,
      `- Line: ${one(r.player.line.ppg)} pts, ${one(r.player.line.rebPg)} reb, ${one(r.player.line.astPg)} ast${r.player.line.mpg != null ? `, ${Math.round(r.player.line.mpg)} min` : ""} · ${r.player.sample}`,
      ...r.player.strengths.map((n) => `- Strength: ${n.label}, ${n.value}${n.compare ? ` (${n.compare})` : ""}`),
      ...r.player.weaknesses.map((n) => `- Weakness: ${n.label}, ${n.value}${n.compare ? ` (${n.compare})` : ""}`),
      "",
      ...(pl ? [] : ["## Cues", "", ...(cues.length ? cues : ["_None: no edge, risk or clear note in the top matchups._"]), ""]),
      "## Likely matchups",
      "",
      ...(matchups.length ? matchups.flatMap((m) => [m, ""]) : [`_${r.empty ?? "None."}_`, ""]),
      ...plan,
      ...after,
      "## Player feedback",
      "",
      "_(Did the matchups and cues match what happened on the floor? Add notes here.)_",
      "",
      "---",
      "",
      `${r.comparedWith ?? ""} ${r.positionsNote}`.trim(),
      "",
    ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").replace(/\n{3,}/g, "\n\n");
  }

  async function scoreOf(gameKey: string): Promise<string | null> {
    const { data } = await supabaseAdmin.from("team_stats").select("name, score").eq("game_key", gameKey);
    return data && data.length === 2 ? data.map((t: any) => `${clubDisplayName(t.name)} ${t.score}`).join(", ") : null;
  }

  // ---- Sent reports ----
  const { data: items, error } = await supabaseAdmin.from("inbox_items").select("id, user_id, body, created_at").eq("kind", "player_scout").order("created_at").limit(2000);
  if (error) throw new Error(error.message);
  const checks: Array<{ report: Report; check: Check | null }> = [];
  let wrote = 0;
  for (const it of (items || []) as Row[]) {
    const r = it.body as Report;
    if (r?.version !== 1) continue;
    const lines = await gameLines(r.fixture.gameKey);
    let check: Check | null = null;
    if (lines.length) {
      const claim = await claimForUser(it.user_id);
      check = checkReport(r, lines as any, new Set(claim?.rows.map((x) => x.playerId) ?? [r.player.playerId]));
    }
    checks.push({ report: r, check });
    const file = path.join(root, "Reports", `${safe(`${day(r.fixture.matchtime)} ${r.player.name} ${r.fixture.home ? "v" : "at"} ${clubDisplayName(r.fixture.opponent)}`)} (auto).md`);
    if (writeIfAuto(file, note(r, { kind: "auto", sentAt: it.created_at, check, score: check ? await scoreOf(r.fixture.gameKey) : null }))) wrote++;
  }

  // ---- Previews ----
  for (const slug of previews) {
    const claim = await claimForSlug(slug);
    if (!claim) { console.error(`No approved claim on ${slug}`); continue; }
    const { report } = await playerReportFor(claim, { ai: false });
    if (!report) { console.error(`${slug}: no game in the next three weeks`); continue; }
    const file = path.join(root, "Reports", `${safe(`${day(report.fixture.matchtime)} ${report.player.name} ${report.fixture.home ? "v" : "at"} ${clubDisplayName(report.fixture.opponent)}`)} (preview).md`);
    if (writeIfAuto(file, note(report, { kind: "preview", sentAt: null, check: null, score: null }))) wrote++;
  }

  // ---- Summary ----
  const checked = checks.filter((c) => c.check);
  const byKey = new Map<string, { held: number; judged: number }>();
  for (const { check } of checked) for (const m of check!.matchups) for (const p of m.points) {
    if (p.held == null) continue;
    const k = byKey.get(p.key) ?? { held: 0, judged: 0 };
    k.judged++; if (p.held) k.held++;
    byKey.set(p.key, k);
  }
  const sum = (f: (c: Check) => [number, number]) => checked.reduce((a, c) => { const [x, y] = f(c.check!); return [a[0] + x, a[1] + y]; }, [0, 0]);
  const [mp, mo] = sum((c) => [c.matchupsPlayed.played, c.matchupsPlayed.of]);
  const [ph, pj] = sum((c) => [c.pointsHeld.held, c.pointsHeld.judged]);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
  writeIfAuto(path.join(root, "Data", "Summary.md"), [
    "---", "type: player-scout-data", "auto: true", `updated: ${new Date().toISOString().slice(0, 10)}`, "---", "",
    "# Individual scouting reports: how they read",
    "",
    `Generated by \`scripts/export-player-scouts.ts\` from ${checks.length} report${checks.length === 1 ? "" : "s"} sent, ${checked.length} with a box score. No model.`,
    "",
    `- Named matchups who played 10+ minutes: ${mp} of ${mo} (${pct(mp, mo)})`,
    `- Edges and risks that held: ${ph} of ${pj} judged (${pct(ph, pj)})`,
    "",
    "| Point | Held | Judged | Rate |",
    "|---|---|---|---|",
    ...Array.from(byKey.entries()).sort((a, b) => b[1].judged - a[1].judged).map(([k, v]) => `| \`${k}\` | ${v.held} | ${v.judged} | ${pct(v.held, v.judged)} |`),
    "",
    "Under about 30 judged points, read these as pointers only (see [[Patterns]] in the Scouting Lab for how small samples misled the coaches' plans).",
    "",
  ].join("\n"));
  console.log(`Wrote ${wrote} report note(s) to ${root}; ${checks.length} sent, ${checked.length} checked.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
