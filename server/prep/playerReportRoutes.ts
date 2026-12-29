import { timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "../supabaseServiceClient";
import { getLeagueSides } from "../teamSides";
import { isSameTeam } from "@shared/teamIdentity";
import { planFor } from "../billing/entitlements";
import { pushConfigured, sendPushes, type PushPhone } from "../push";
import { removeDeadTokens } from "../pushAlerts";
import { deliverToInboxWithId, inboxBody, inboxHas } from "../inbox";
import { callerOf, claimContext, claimForSlug, claimForUser, upcomingSchedule } from "./prepRoutes";
import { playerReportFor } from "./playerReport";
import type { PlayerScoutReport } from "./playerReportRules";
import {
  DEDUPE_PREFIX,
  deliveryAudience,
  isDue,
  playerScoutInboxItem,
  playerScoutPush,
  sendFrom,
  type DeliveryAudience,
} from "./playerScoutDelivery";

/**
 * Swish+ Pro for players: the individual scouting report.
 *
 *   GET  /api/prep/player-scout                   the signed-in player's report for their next game
 *                                                 (?player=<profile slug> for admins: as that player sees it)
 *   GET  /api/cron/player-scouts                  08:00, 09:00, 17:00 UTC (vercel.json, CRON_SECRET): delivers
 *                                                 reports due (9am UK the day before, until tip-off)
 *   GET  /api/admin/player-scouts/run             admins: a dry run, who would get what; delivers nothing
 *   POST /api/admin/player-scouts/test?player=    admins: that player's report in the admin's own inbox, and a
 *                                                 push to the admin's own phones
 *
 * Delivery is off until PLAYER_SCOUT_DELIVERY is set (playerScoutDelivery.ts).
 * Pro is the "coach" entitlement, as for /api/prep.
 */

type SameSide = (a: { name: string; leagueId: string }, b: { name: string; leagueId: string }) => boolean;

async function sameSideFn(): Promise<SameSide> {
  const sides = await getLeagueSides();
  return (a, b) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId));
}

// One report per player and game for an hour: the box scores don't change between games.
const REPORT_TTL_MS = 60 * 60_000;
const cache = new Map<string, { at: number; value: Awaited<ReturnType<typeof playerReportFor>> }>();

async function cachedReport(claimId: string, load: () => ReturnType<typeof playerReportFor>) {
  const hit = cache.get(claimId);
  if (hit && Date.now() - hit.at < REPORT_TTL_MS) return hit.value;
  const value = await load();
  if (value.report?.plan?.rotationFailed) return value; // half a report: build it again next time
  cache.set(claimId, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------------------
// Delivery

export type ScoutOutcome =
  | "delivered" | "would deliver" | "already delivered" | "not due" | "no Pro" | "not in audience"
  | "no team" | "no game" | "no data" | "failed" | "not reached";

export interface ScoutResult {
  userId: string;
  outcome: ScoutOutcome;
  player?: string;
  opponent?: string;
  gameKey?: string;
  matchups?: string[];
  pushed?: number;
  detail?: string;
}

const RUN_BUDGET_MS = 45_000;

async function phonesOf(userId: string): Promise<PushPhone[]> {
  const [{ data: settings }, { data: tokens }] = await Promise.all([
    supabaseAdmin.from("notification_settings").select("enabled").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("push_tokens").select("token, environment, platform").eq("user_id", userId),
  ]);
  if (settings && (settings as any).enabled === false) return [];
  return (tokens || []) as any;
}

/** Sends the push once per person and game (push_alert_log), to every phone they have. */
async function pushOnce(userId: string, report: PlayerScoutReport, itemId: string): Promise<number> {
  if (!pushConfigured()) return 0;
  const phones = await phonesOf(userId);
  if (!phones.length) return 0;
  const eventKey = `player_scout:${report.fixture.gameKey}`;
  const { data: claimed, error } = await supabaseAdmin
    .from("push_alert_log")
    .upsert({ user_id: userId, event_key: eventKey, alert_key: "player_scout", game_key: report.fixture.gameKey }, { onConflict: "user_id,event_key", ignoreDuplicates: true })
    .select("user_id");
  if (error) throw new Error(error.message);
  if (!claimed?.length) return 0;
  const message = playerScoutPush(report, itemId);
  const results = await sendPushes(phones.map((p) => ({ ...p, message })));
  await removeDeadTokens(results);
  const ok = results.filter((r) => r.ok).length;
  // None got it and not all dead: let a later run try again.
  if (!ok && results.some((r) => !r.unregistered)) await supabaseAdmin.from("push_alert_log").delete().eq("user_id", userId).eq("event_key", eventKey);
  return ok;
}

async function scoutForClaim(
  claim: { id: string; player_id: string; user_id: string },
  ctx: { now: Date; schedule: Awaited<ReturnType<typeof upcomingSchedule>>; sameSide: SameSide; dryRun: boolean; audience: DeliveryAudience; testers: Set<string> },
): Promise<ScoutResult> {
  const base: ScoutResult = { userId: claim.user_id, outcome: "failed" };
  const { data: u, error: uErr } = await supabaseAdmin.auth.admin.getUserById(claim.user_id);
  if (uErr || !u?.user) return { ...base, detail: uErr?.message ?? "no such user" };
  const role = (u.user.app_metadata?.role as string) ?? null;
  const plan = await planFor(u.user.id, role);
  if (!plan.coach) return { ...base, outcome: "no Pro" };
  if (ctx.audience === "admins" && role !== "admin" && !ctx.testers.has(claim.user_id)) return { ...base, outcome: "not in audience" };

  const claimCtx = await claimContext(claim);
  if (!claimCtx) return { ...base, outcome: "no team" };
  const player = claimCtx.playerName;
  const light = await playerReportFor(claimCtx, { now: ctx.now, schedule: ctx.schedule, sameSide: ctx.sameSide, withReport: false });
  if (!light.team) return { ...base, player, outcome: "no team" };
  if (!light.fixture) return { ...base, player, outcome: "no game" };
  const about = { player, opponent: light.fixture.opponent, gameKey: light.fixture.gameKey };
  if (!isDue(ctx.now, light.fixture.matchtime)) return { ...base, ...about, outcome: "not due", detail: `from ${new Date(sendFrom(light.fixture.matchtime)).toISOString()}` };
  if (await inboxHas(claim.user_id, `${DEDUPE_PREFIX}${light.fixture.gameKey}`)) return { ...base, ...about, outcome: "already delivered" };

  const full = await playerReportFor(claimCtx, { now: ctx.now, schedule: ctx.schedule, sameSide: ctx.sameSide, ai: !ctx.dryRun });
  const report = full.report;
  if (!report || report.player.line.gp < 2) return { ...base, ...about, outcome: "no data", detail: report?.empty ?? undefined };
  // Half a report: leave it for the next run, unless the game is close.
  if (report.plan?.rotationFailed && new Date(light.fixture.matchtime).getTime() - ctx.now.getTime() > 8 * 3_600_000) return { ...base, ...about, outcome: "failed", detail: "rotations couldn't be read; next run tries again" };
  const matchups = report.matchups.map((m) => `${m.name} (${m.position.position}${m.position.source === "likely" ? ", likely" : ""})`);
  if (ctx.dryRun) return { ...base, ...about, matchups, outcome: "would deliver", detail: playerScoutInboxItem(report).summary ?? undefined };
  const itemId = await deliverToInboxWithId(claim.user_id, playerScoutInboxItem(report));
  if (!itemId) return { ...base, ...about, matchups, outcome: "already delivered" };
  const pushed = await pushOnce(claim.user_id, report, itemId).catch((err) => {
    console.error("[player-scout] push failed:", err?.message);
    return 0;
  });
  return { ...base, ...about, matchups, pushed, outcome: "delivered" };
}

/** Every Pro player with an approved claim on their own profile whose report is due gets it. */
export async function sendPlayerScouts(opts: { now?: Date; dryRun?: boolean; audience?: DeliveryAudience } = {}): Promise<{ audience: DeliveryAudience; results: ScoutResult[]; skipped?: string }> {
  const audience = opts.audience ?? deliveryAudience();
  if (audience === "off" && !opts.dryRun) return { audience, results: [], skipped: "Delivery is off (PLAYER_SCOUT_DELIVERY)." };
  const now = opts.now ?? new Date();
  const started = Date.now();
  const { data: claims, error } = await supabaseAdmin
    .from("player_claims").select("id, player_id, user_id")
    .eq("status", "approved").eq("claim_scope", "self").order("created_at").limit(5000);
  if (error) throw new Error(error.message);
  const seen = new Set<string>();
  const queue = (claims || []).filter((c: any) => c.user_id && !seen.has(c.user_id) && seen.add(c.user_id)) as Array<{ id: string; player_id: string; user_id: string }>;
  const ctx = {
    now,
    schedule: await upcomingSchedule(now),
    sameSide: await sameSideFn(),
    dryRun: !!opts.dryRun,
    audience: audience === "off" ? ("everyone" as const) : audience,
    testers: new Set((process.env.PLAYER_SCOUT_TESTERS || "").split(",").map((s) => s.trim()).filter(Boolean)),
  };
  const results: ScoutResult[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      if (Date.now() - started > RUN_BUDGET_MS) { results.push({ userId: c.user_id, outcome: "not reached" }); continue; }
      try {
        results.push(await scoutForClaim(c, ctx));
      } catch (err: any) {
        results.push({ userId: c.user_id, outcome: "failed", detail: err?.message });
      }
    }
  }));
  return { audience, results };
}

const summarise = (out: Awaited<ReturnType<typeof sendPlayerScouts>>) => ({
  audience: out.audience,
  skipped: out.skipped,
  counts: out.results.reduce<Record<string, number>>((m, r) => ({ ...m, [r.outcome]: (m[r.outcome] || 0) + 1 }), {}),
  results: out.results.filter((r) => r.outcome !== "no Pro"),
});

function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function registerPlayerReportRoutes(app: Express) {
  app.get("/api/prep/player-scout", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const caller = await callerOf(req);
      if (!caller) return res.status(401).json({ error: "Sign in to see your scouting report" });
      const asPlayer = typeof req.query.player === "string" && req.query.player ? req.query.player : null;
      if (asPlayer && caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
      const plan = await planFor(caller.id, caller.role);
      const claim = asPlayer ? await claimForSlug(asPlayer) : await claimForUser(caller.id);
      const base = { signedIn: true, pro: plan.coach };
      if (!claim) return res.json({ ...base, claim: null, fixture: null, report: null });
      const lite = req.query.lite === "1" || !plan.coach;
      const out = lite
        ? await playerReportFor(claim, { withReport: false })
        : await cachedReport(claim.claimId, () => playerReportFor(claim));
      let report = out.report;
      // The report as it was sent, once it has been: the wording in the inbox and here should agree.
      if (report && !asPlayer) {
        const sent = await inboxBody(caller.id, `${DEDUPE_PREFIX}${report.fixture.gameKey}`).catch(() => null);
        if (sent && (sent as any).version === 1) report = sent as unknown as PlayerScoutReport;
      }
      return res.json({
        ...base,
        claim: { playerName: claim.playerName, profileSlug: claim.profileSlug },
        team: out.team ? { name: out.team.teamName, leagueId: out.team.leagueId } : null,
        fixture: out.fixture,
        report,
      });
    } catch (err: any) {
      console.error("[player-scout] report failed:", err?.message);
      return res.status(500).json({ error: "Could not put your scouting report together just now" });
    }
  });

  app.get("/api/cron/player-scouts", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const out = summarise(await sendPlayerScouts());
      console.log("[player-scout] run", out.audience, JSON.stringify(out.counts));
      res.json(out);
    } catch (err: any) {
      console.error("[player-scout] run failed:", err?.message);
      res.status(500).json({ error: err?.message || "The run failed" });
    }
  });

  app.get("/api/admin/player-scouts/run", async (req: Request, res: Response) => {
    const caller = await callerOf(req);
    if (!caller || caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    try {
      const now = typeof req.query.at === "string" && !Number.isNaN(Date.parse(req.query.at)) ? new Date(req.query.at) : undefined;
      return res.json(summarise(await sendPlayerScouts({ dryRun: true, now })));
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "The dry run failed" });
    }
  });

  app.post("/api/admin/player-scouts/test", async (req: Request, res: Response) => {
    const caller = await callerOf(req);
    if (!caller || caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    const slug = typeof req.query.player === "string" ? req.query.player : "";
    if (!slug) return res.status(400).json({ error: "Add ?player=<profile slug>" });
    try {
      const claim = await claimForSlug(slug);
      if (!claim) return res.status(404).json({ error: "No approved claim on that profile" });
      const { report } = await playerReportFor(claim);
      if (!report) return res.status(404).json({ error: "No game in the next three weeks" });
      const item = playerScoutInboxItem(report);
      const itemId = await deliverToInboxWithId(caller.id, { ...item, title: `[Test] ${item.title}`, dedupeKey: `test:${item.dedupeKey}:${Date.now()}` });
      let pushed = 0;
      if (itemId && pushConfigured()) {
        const phones = await phonesOf(caller.id);
        const results = await sendPushes(phones.map((p) => ({ ...p, message: { ...playerScoutPush(report, itemId), title: `[Test] ${playerScoutPush(report, itemId).title}` } })));
        await removeDeadTokens(results);
        pushed = results.filter((r) => r.ok).length;
      }
      return res.json({ delivered: !!itemId, itemId, pushed, summary: item.summary });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Couldn't make the test" });
    }
  });
}
