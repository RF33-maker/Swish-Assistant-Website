import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "../supabaseServiceClient";
import { getLeagueSides } from "../teamSides";
import { isSameTeam, teamClubKey } from "@shared/teamIdentity";
import { planFor } from "../billing/entitlements";
import { fetchScoutFacts } from "../scoutAgentRoutes";
import { sendViaResend } from "../claimEmail";
import { BOX_COLUMNS, leagueBaseline, type BoxLine, type PlayerBaseline } from "./playerScout";
import { SEND_WINDOW_DAYS, prepEmailContent, unsubscribeToken, unsubscribeTokenValid } from "./prepEmail";
import {
  FIXTURE_GRACE_MS,
  FIXTURE_HORIZON_DAYS,
  buildPrepReport,
  currentTeam,
  nextFixture,
  type ClaimedRow,
  type PlayedGame,
  type PrepReport,
  type ScheduleRow,
} from "./prepRules";

/**
 * Swish+ Pro for players: a quick, numbers-only report on their team's next
 * opponent, for a player with a claimed profile. The team comes from the
 * profile (the team in their latest game), never from a search, and the
 * report is read-only (see prepRules.ts for what is in it).
 *
 *   GET /api/prep                  the signed-in player's profile, team and next game,
 *                                  and the report when they have Swish+ Pro
 *   GET /api/prep?player=<slug>    admins: the same, as that claimed player sees it
 *   GET /api/prep?lite=1           without the report (for links and the buy page)
 *
 * The Wednesday email (prepEmail.ts) sends the same report's top five to every
 * Pro player whose team plays in the coming week:
 *
 *   GET  /api/cron/prep-reports            Wednesday morning (Vercel cron, CRON_SECRET)
 *   GET  /api/admin/prep-email?player=     admins: the email as that player would get it
 *   GET  /api/admin/prep-email/run         admins: a dry run, who would get what (sends nothing)
 *   POST /api/admin/prep-email/test?player= admins: that player's email, sent to the admin
 *   GET  /api/prep/unsubscribe?u=&t=       the email's one-click "stop these emails"
 *
 * Pro here is the "coach" entitlement, whoever it was bought for (a player on
 * /plus/pro-player, a coach on /coach-access), plus admins and coaches by role.
 */

type Caller = { id: string; role: string | null; email: string | null; meta: Record<string, any> };

async function callerOf(req: Request): Promise<Caller | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7));
  if (error || !data.user) return null;
  return { id: data.user.id, role: (data.user.app_metadata?.role as string) ?? null, email: data.user.email ?? null, meta: data.user.user_metadata ?? {} };
}

export interface ClaimContext {
  claimId: string;
  primaryPlayerId: string;
  playerName: string;
  profileSlug: string | null;
  rows: ClaimedRow[];
}

export async function claimContext(claim: { id: string; player_id: string } | null): Promise<ClaimContext | null> {
  if (!claim) return null;
  const { data: links } = await supabaseAdmin.from("player_claim_rows").select("player_id").eq("claim_id", claim.id).limit(100);
  const ids = Array.from(new Set([claim.player_id, ...(links || []).map((l: any) => l.player_id)]));
  const { data: players, error } = await supabaseAdmin.from("players").select("id, full_name, team_name, league_id, profile_slug").in("id", ids);
  if (error) throw new Error(error.message);
  const primary = (players || []).find((p: any) => p.id === claim.player_id);
  return {
    claimId: claim.id,
    primaryPlayerId: claim.player_id,
    playerName: primary?.full_name ?? "",
    profileSlug: primary?.profile_slug ?? null,
    rows: (players || []).map((p: any) => ({ playerId: p.id, teamName: p.team_name ?? null, leagueId: p.league_id ?? null })),
  };
}

/** The signed-in person's own approved claim on a player profile. */
export async function claimForUser(userId: string): Promise<ClaimContext | null> {
  const { data, error } = await supabaseAdmin
    .from("player_claims").select("id, player_id")
    .eq("user_id", userId).eq("status", "approved").eq("claim_scope", "self")
    .limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return claimContext(data as any);
}

async function claimForSlug(slug: string): Promise<ClaimContext | null> {
  const { data: player } = await supabaseAdmin.from("players").select("id").eq("profile_slug", slug).maybeSingle();
  if (!player) return null;
  const { data } = await supabaseAdmin
    .from("player_claims").select("id, player_id")
    .eq("player_id", (player as any).id).eq("status", "approved")
    .limit(1).maybeSingle();
  return claimContext(data as any);
}

/** Every game the claim's rows have a box score line in, with its date. */
async function playedGames(rows: ClaimedRow[]): Promise<PlayedGame[]> {
  if (!rows.length) return [];
  const { data: stats, error } = await supabaseAdmin
    .from("player_stats").select("game_key, team_name, league_id")
    .in("player_id", rows.map((r) => r.playerId)).limit(3000);
  if (error) throw new Error(error.message);
  const byKey = new Map<string, { team_name: string | null; league_id: string | null }>();
  for (const s of stats || []) if ((s as any).game_key) byKey.set((s as any).game_key, s as any);
  const keys = Array.from(byKey.keys());
  const out: PlayedGame[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const { data: games, error: gErr } = await supabaseAdmin.from("game_schedule").select("game_key, matchtime").in("game_key", keys.slice(i, i + 200));
    if (gErr) throw new Error(gErr.message);
    for (const g of games || []) {
      const s = byKey.get((g as any).game_key);
      if (s && (g as any).matchtime) out.push({ teamName: s.team_name, leagueId: s.league_id, matchtime: (g as any).matchtime });
    }
  }
  return out;
}

/** The team a claimed player plays for now (the one in their latest game). */
export async function teamForClaim(claim: ClaimContext) {
  return currentTeam(claim.rows, await playedGames(claim.rows), claim.primaryPlayerId);
}

export async function upcomingSchedule(now: Date): Promise<ScheduleRow[]> {
  const { data, error } = await supabaseAdmin
    .from("game_schedule")
    .select("game_key, league_id, hometeam, awayteam, matchtime, status, competitionname")
    .gte("matchtime", new Date(now.getTime() - FIXTURE_GRACE_MS).toISOString())
    .lte("matchtime", new Date(now.getTime() + FIXTURE_HORIZON_DAYS * 86_400_000).toISOString())
    .not("league_id", "is", null)
    .order("matchtime")
    .limit(5000);
  if (error) throw new Error(error.message);
  return (data || []) as ScheduleRow[];
}

export async function competitionNames(ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Map();
  const { data } = await supabaseAdmin.from("competitions").select("league_id, name").in("league_id", unique);
  return new Map((data || []).map((c: any) => [c.league_id, c.name]));
}

// ---------------------------------------------------------------------------
// What the players are measured against: the league's regulars, from the box scores.

const BASELINE_TTL_MS = 6 * 60 * 60_000;
const baselineCache = new Map<string, { at: number; lines: BoxLine[] }>();
/** Below this many regulars (early season, a cup) the comparison also takes in the opponent's main competition. */
const ENOUGH_REGULARS = 40;

async function boxLines(leagueId: string): Promise<BoxLine[]> {
  const hit = baselineCache.get(leagueId);
  if (hit && Date.now() - hit.at < BASELINE_TTL_MS) return hit.lines;
  const lines: BoxLine[] = [];
  for (let from = 0; from <= 30_000; from += 1000) {
    const { data, error } = await supabaseAdmin.from("player_stats").select(BOX_COLUMNS)
      .eq("league_id", leagueId).not("game_key", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    lines.push(...((data || []) as unknown as BoxLine[]));
    if (!data || data.length < 1000) break;
  }
  baselineCache.set(leagueId, { at: Date.now(), lines });
  return lines;
}

/**
 * The fixture's competition, plus (when it has too few regulars) the competition
 * most of the opponent's analysed games came from, usually their league when the
 * game is a cup tie, or last season early on.
 */
async function baselineFor(leagueId: string, facts: any): Promise<{ baseline: PlayerBaseline; comparedWith: string } | null> {
  const ids = [leagueId];
  let lines = await boxLines(leagueId);
  let baseline = leagueBaseline(lines);
  if (baseline.regulars < ENOUGH_REGULARS) {
    const counts = new Map<string, number>();
    for (const g of facts?.opponent?.recentGames ?? []) {
      if (!g.inTargetCompetition && g.competition) counts.set(g.competition, (counts.get(g.competition) || 0) + 1);
    }
    const name = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const { data: comp } = name ? await supabaseAdmin.from("competitions").select("league_id").eq("name", name).limit(1).maybeSingle() : { data: null };
    const extra = (comp as any)?.league_id as string | undefined;
    if (extra && extra !== leagueId) {
      ids.push(extra);
      lines = [...lines, ...(await boxLines(extra))];
      baseline = leagueBaseline(lines);
    }
  }
  if (!baseline.regulars) return null;
  const names = await competitionNames(ids);
  const where = ids.map((id) => names.get(id)).filter(Boolean).join(" and ") || "their competition";
  const who = baseline.withMinutes ? "2+ games, 10+ minutes a game" : "2+ games";
  return { baseline, comparedWith: `Strengths and weaknesses compare each player with the ${baseline.regulars} regulars (${who}) in ${where}.` };
}

// One report per opponent, shared by every Pro player whose team plays them: the fact
// pack and the league comparison are the same for all of them (built without anyone's team).
const REPORT_TTL_MS = 60 * 60_000;
const reportCache = new Map<string, { at: number; report: PrepReport | null }>();
const inFlight = new Map<string, Promise<PrepReport | null>>();

export async function reportFor(leagueId: string, opponent: string): Promise<PrepReport | null> {
  const key = `${leagueId}|${teamClubKey(opponent)}`;
  const hit = reportCache.get(key);
  if (hit && Date.now() - hit.at < REPORT_TTL_MS) return hit.report;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = fetchScoutFacts(leagueId, opponent)
      .then(async (facts) => {
        let compared: Awaited<ReturnType<typeof baselineFor>> = null;
        if (facts?.opponent?.gamesAnalysed) {
          try {
            compared = await baselineFor(leagueId, facts);
          } catch (err: any) {
            // The report still goes out, just without the league comparison.
            console.error("[prep] league comparison failed:", err?.message);
          }
        }
        const report = buildPrepReport(facts, compared?.baseline ?? null, compared?.comparedWith ?? null);
        reportCache.set(key, { at: Date.now(), report });
        return report;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

// ---------------------------------------------------------------------------
// The Wednesday email

const SITE_URL = (process.env.SITE_URL || "https://swishassistant.com").replace(/\/$/, "");
const unsubscribeUrl = (userId: string) => `${SITE_URL}/api/prep/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;

export type PrepSendOutcome =
  | "sent" | "would send" | "already sent" | "opted out" | "no email" | "no Pro"
  | "no team" | "no game this week" | "no data" | "failed" | "not reached";

export interface PrepSendResult {
  userId: string;
  outcome: PrepSendOutcome;
  player?: string;
  opponent?: string;
  gameKey?: string;
  detail?: string;
}

/** Stop starting new players after this, so a run ends inside the function's time limit; the next run picks them up. */
const RUN_BUDGET_MS = 45_000;

async function prepForClaim(
  claim: { id: string; player_id: string; user_id: string },
  ctx: { now: Date; schedule: ScheduleRow[]; sameSide: Parameters<typeof nextFixture>[3]; dryRun: boolean },
): Promise<PrepSendResult> {
  const base: PrepSendResult = { userId: claim.user_id, outcome: "failed" };
  const { data: u, error: uErr } = await supabaseAdmin.auth.admin.getUserById(claim.user_id);
  if (uErr || !u?.user) return { ...base, detail: uErr?.message ?? "no such user" };
  const user = u.user;
  const meta = user.user_metadata ?? {};
  if (!user.email) return { ...base, outcome: "no email" };
  if (meta.prep_email === false) return { ...base, outcome: "opted out" };
  const plan = await planFor(user.id, (user.app_metadata?.role as string) ?? null);
  if (!plan.coach) return { ...base, outcome: "no Pro" };

  const claimCtx = await claimContext(claim);
  if (!claimCtx) return { ...base, outcome: "no team" };
  const player = claimCtx.playerName;
  const team = await teamForClaim(claimCtx);
  if (!team) return { ...base, player, outcome: "no team" };
  const fixture = nextFixture(team, ctx.schedule, ctx.now, ctx.sameSide);
  if (!fixture || new Date(fixture.matchtime).getTime() > ctx.now.getTime() + SEND_WINDOW_DAYS * 86_400_000) return { ...base, player, outcome: "no game this week" };
  const about = { player, opponent: fixture.opponent, gameKey: fixture.gameKey };
  if (meta.prep_email_last === fixture.gameKey) return { ...base, ...about, outcome: "already sent" };

  const report = await reportFor(fixture.leagueId, fixture.opponent);
  if (!report || !report.players.length) return { ...base, ...about, outcome: "no data" };
  const names = await competitionNames([fixture.leagueId]);
  const content = prepEmailContent({
    playerName: player,
    teamName: fixture.teamName,
    fixture: { opponent: fixture.opponent, home: fixture.home, matchtime: fixture.matchtime, competition: names.get(fixture.leagueId) ?? null },
    report,
    prepUrl: `${SITE_URL}/prep`,
    unsubscribeUrl: unsubscribeUrl(user.id),
  });
  if (ctx.dryRun) return { ...base, ...about, outcome: "would send", detail: content.subject };

  const sent = await sendViaResend(user.email, content, `prep-${user.id}-${fixture.gameKey}`);
  if (!sent.sent) return { ...base, ...about, outcome: "failed", detail: sent.reason };
  // Remember the game, so a second run (or a retry) never sends it twice.
  const { error: mErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, { user_metadata: { prep_email_last: fixture.gameKey } });
  if (mErr) console.error("[prep] couldn't record the send:", mErr.message);
  return { ...base, ...about, outcome: "sent" };
}

/**
 * Wednesday: every player with an approved claim on their own profile and Swish+ Pro,
 * whose team plays in the coming week, gets their opponent's top five by email.
 * One email per person and game; players who turned it off are skipped.
 */
export async function sendWednesdayPrep(opts: { now?: Date; dryRun?: boolean } = {}): Promise<PrepSendResult[]> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const { data: claims, error } = await supabaseAdmin
    .from("player_claims").select("id, player_id, user_id")
    .eq("status", "approved").eq("claim_scope", "self").order("created_at")
    .limit(5000);
  if (error) throw new Error(error.message);
  const seen = new Set<string>();
  const queue = (claims || []).filter((c: any) => c.user_id && !seen.has(c.user_id) && seen.add(c.user_id)) as Array<{ id: string; player_id: string; user_id: string }>;

  const sides = await getLeagueSides();
  const ctx = {
    now,
    schedule: await upcomingSchedule(now),
    sameSide: (a: { name: string; leagueId: string }, b: { name: string; leagueId: string }) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId)),
    dryRun: !!opts.dryRun,
  };
  const results: PrepSendResult[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      if (Date.now() - started > RUN_BUDGET_MS) { results.push({ userId: c.user_id, outcome: "not reached" }); continue; }
      try {
        results.push(await prepForClaim(c, ctx));
      } catch (err: any) {
        results.push({ userId: c.user_id, outcome: "failed", detail: err?.message });
      }
    }
  }));
  return results;
}

/** Counts by outcome, plus the rows worth reading (anything but "no Pro"). */
const summarise = (results: PrepSendResult[]) => ({
  counts: results.reduce<Record<string, number>>((m, r) => ({ ...m, [r.outcome]: (m[r.outcome] || 0) + 1 }), {}),
  results: results.filter((r) => r.outcome !== "no Pro"),
});

function cronAuthorised(req: Request): boolean {
  return req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
}

/** The email for one claimed player's next game (for the admin preview and test send). */
async function emailForSlug(slug: string, unsubscribe: string) {
  const claim = await claimForSlug(slug);
  if (!claim) return { error: "No approved claim on that profile" };
  const now = new Date();
  const team = await teamForClaim(claim);
  if (!team) return { error: "No team on that profile" };
  const sides = await getLeagueSides();
  const fixture = nextFixture(team, await upcomingSchedule(now), now, (a, b) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId)));
  if (!fixture) return { error: "No game in the next three weeks" };
  const report = await reportFor(fixture.leagueId, fixture.opponent);
  if (!report) return { error: "No recorded games for the opponent yet" };
  const names = await competitionNames([fixture.leagueId]);
  return {
    content: prepEmailContent({
      playerName: claim.playerName,
      teamName: fixture.teamName,
      fixture: { opponent: fixture.opponent, home: fixture.home, matchtime: fixture.matchtime, competition: names.get(fixture.leagueId) ?? null },
      report,
      prepUrl: `${SITE_URL}/prep`,
      unsubscribeUrl: unsubscribe,
    }),
  };
}

export function registerPrepRoutes(app: Express) {
  app.get("/api/prep", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const caller = await callerOf(req);
      if (!caller) return res.status(401).json({ error: "Sign in to see your prep report" });

      const asPlayer = typeof req.query.player === "string" && req.query.player ? req.query.player : null;
      if (asPlayer && caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });

      const plan = await planFor(caller.id, caller.role);
      const claim = asPlayer ? await claimForSlug(asPlayer) : await claimForUser(caller.id);
      // The Wednesday email is on unless the person turned it off (an admin viewing as a player sees their own setting).
      const base = { signedIn: true, pro: plan.coach, proFor: plan.proFor, emailOn: caller.meta.prep_email !== false };
      if (!claim) return res.json({ ...base, claim: null, team: null, fixture: null, report: null });

      const now = new Date();
      const team = await teamForClaim(claim);
      const sides = await getLeagueSides();
      const fixture = team
        ? nextFixture(team, await upcomingSchedule(now), now, (a, b) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId)))
        : null;
      const names = await competitionNames([team?.leagueId ?? "", fixture?.leagueId ?? ""]);

      let report: PrepReport | null = null;
      let reportError: string | null = null;
      // lite: just who, which team and which game (the buy page and the profile's link).
      if (plan.coach && fixture && req.query.lite !== "1") {
        try {
          report = await reportFor(fixture.leagueId, fixture.opponent);
        } catch (err: any) {
          console.error("[prep] report failed:", err?.message);
          reportError = "The report couldn't be put together just now. Try again in a minute.";
        }
      }

      return res.json({
        ...base,
        claim: { playerName: claim.playerName, profileSlug: claim.profileSlug },
        team: team ? { name: team.teamName, leagueId: team.leagueId, competition: names.get(team.leagueId) ?? null } : null,
        fixture: fixture ? { ...fixture, competition: names.get(fixture.leagueId) ?? null } : null,
        report,
        reportError,
      });
    } catch (err: any) {
      console.error("[prep] lookup failed:", err?.message);
      return res.status(500).json({ error: "Could not load your prep report" });
    }
  });

  // GET /api/cron/prep-reports: Wednesday morning. Vercel sends CRON_SECRET as a bearer token.
  app.get("/api/cron/prep-reports", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const out = summarise(await sendWednesdayPrep());
      console.log("[prep] Wednesday run", JSON.stringify(out.counts));
      res.json(out);
    } catch (err: any) {
      console.error("[prep] Wednesday run failed:", err?.message);
      res.status(500).json({ error: err?.message || "The run failed" });
    }
  });

  // GET /api/admin/prep-email?player=<slug>: the email that player would get, as HTML. Sends nothing.
  app.get("/api/admin/prep-email", async (req: Request, res: Response) => {
    const caller = await callerOf(req);
    if (!caller || caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    const slug = typeof req.query.player === "string" ? req.query.player : "";
    if (!slug) return res.status(400).json({ error: "Add ?player=<profile slug>" });
    try {
      const out = await emailForSlug(slug, "#unsubscribe");
      if ("error" in out) return res.status(404).json({ error: out.error });
      if (req.query.format === "text") return res.type("text/plain").send(`${out.content.subject}\n\n${out.content.text}`);
      res.setHeader("Cache-Control", "private, no-store");
      return res.type("html").send(out.content.html);
    } catch (err: any) {
      console.error("[prep] email preview failed:", err?.message);
      return res.status(500).json({ error: "Couldn't build the email" });
    }
  });

  // GET /api/admin/prep-email/run: who the Wednesday run would email, and why not the rest. Sends nothing.
  app.get("/api/admin/prep-email/run", async (req: Request, res: Response) => {
    const caller = await callerOf(req);
    if (!caller || caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    try {
      return res.json(summarise(await sendWednesdayPrep({ dryRun: true })));
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "The dry run failed" });
    }
  });

  // POST /api/admin/prep-email/test?player=<slug>: that player's email, sent to the admin's own address.
  app.post("/api/admin/prep-email/test", async (req: Request, res: Response) => {
    const caller = await callerOf(req);
    if (!caller || caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    if (!caller.email) return res.status(400).json({ error: "Your account has no email address" });
    const slug = typeof req.query.player === "string" ? req.query.player : "";
    if (!slug) return res.status(400).json({ error: "Add ?player=<profile slug>" });
    try {
      const out = await emailForSlug(slug, unsubscribeUrl(caller.id));
      if ("error" in out) return res.status(404).json({ error: out.error });
      const sent = await sendViaResend(caller.email, { ...out.content, subject: `[Test] ${out.content.subject}` });
      return sent.sent ? res.json({ sent: true, to: caller.email }) : res.status(502).json({ error: sent.reason });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Couldn't send the test" });
    }
  });

  // GET /api/prep/unsubscribe?u=<user id>&t=<token>: the email's "Stop these emails" link. No sign-in needed.
  app.get("/api/prep/unsubscribe", async (req: Request, res: Response) => {
    const u = typeof req.query.u === "string" ? req.query.u : "";
    const t = typeof req.query.t === "string" ? req.query.t : "";
    const page = (title: string, body: string) =>
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
      `<body style="margin:0;padding:48px 16px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#18181b">` +
      `<main style="max-width:480px;margin:0 auto"><h1 style="font-size:22px">${title}</h1><p style="font-size:15px;line-height:22px;color:#52525b">${body}</p>` +
      `<p><a href="${SITE_URL}/prep" style="color:#ea580c;font-weight:600">Go to your prep report</a></p></main></body></html>`;
    if (!unsubscribeTokenValid(u, t)) return res.status(400).type("html").send(page("That link didn't work", "It may have been cut short. You can turn the Wednesday email off on your prep report page."));
    const { error } = await supabaseAdmin.auth.admin.updateUserById(u, { user_metadata: { prep_email: false } });
    if (error) return res.status(500).type("html").send(page("Something went wrong", "We couldn't turn the email off just now. Try again in a minute, or turn it off on your prep report page."));
    return res.type("html").send(page("You won't get the Wednesday email any more", "Your prep report is still on your prep page before every game. You can turn the email back on there."));
  });
}
