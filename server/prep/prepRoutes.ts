import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "../supabaseServiceClient";
import { getLeagueSides } from "../teamSides";
import { isSameTeam, teamClubKey } from "@shared/teamIdentity";
import { planFor } from "../billing/entitlements";
import { fetchScoutFacts } from "../scoutAgentRoutes";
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
 * Pro here is the "coach" entitlement, whoever it was bought for (a player on
 * /plus/pro-player, a coach on /coach-access), plus admins and coaches by role.
 */

type Caller = { id: string; role: string | null };

async function callerOf(req: Request): Promise<Caller | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7));
  if (error || !data.user) return null;
  return { id: data.user.id, role: (data.user.app_metadata?.role as string) ?? null };
}

export interface ClaimContext {
  claimId: string;
  primaryPlayerId: string;
  playerName: string;
  profileSlug: string | null;
  rows: ClaimedRow[];
}

async function claimContext(claim: { id: string; player_id: string } | null): Promise<ClaimContext | null> {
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

async function upcomingSchedule(now: Date): Promise<ScheduleRow[]> {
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

async function competitionNames(ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Map();
  const { data } = await supabaseAdmin.from("competitions").select("league_id, name").in("league_id", unique);
  return new Map((data || []).map((c: any) => [c.league_id, c.name]));
}

// One report per opponent, shared by every Pro player whose team plays them: the fact pack
// is the same for all of them (it is built without anyone's team).
const REPORT_TTL_MS = 60 * 60_000;
const reportCache = new Map<string, { at: number; report: PrepReport | null }>();
const inFlight = new Map<string, Promise<PrepReport | null>>();

async function reportFor(leagueId: string, opponent: string): Promise<PrepReport | null> {
  const key = `${leagueId}|${teamClubKey(opponent)}`;
  const hit = reportCache.get(key);
  if (hit && Date.now() - hit.at < REPORT_TTL_MS) return hit.report;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = fetchScoutFacts(leagueId, opponent)
      .then((facts) => {
        const report = buildPrepReport(facts);
        reportCache.set(key, { at: Date.now(), report });
        return report;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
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
      const base = { signedIn: true, pro: plan.coach, proFor: plan.proFor };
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
}
