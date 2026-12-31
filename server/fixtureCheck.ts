/**
 * Daily check of our fixtures against the leagues' official schedules (rules and the
 * list of competitions: shared/fixtureCheck.ts).
 *
 *   GET  /api/cron/fixture-check                 08:00 UTC (vercel.json, CRON_SECRET)
 *   POST /api/admin/fixture-check/run            the same check, now
 *   GET  /api/admin/fixture-check                differences waiting for a decision
 *   POST /api/admin/fixture-check/:id/apply      make our fixture match the official one
 *   POST /api/admin/fixture-check/:id/ignore     ours is right; don't raise this one again
 *
 * The check itself never changes a fixture: only an admin approving a finding does.
 * Needs supabase/migrations/20261231_fixture_findings.sql.
 */

import { timingSafeEqual } from "crypto";
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";
import { alertJobFailure } from "./jobAlerts";
import { sendViaResend } from "./claimEmail";
import { NOTIFY_TO } from "./contactRequests";
import { instantToWallClock, wallClockToStored } from "../shared/gameTime";
import {
  CHECKED_COMPETITIONS,
  compareFixtures,
  describeFinding,
  findingKey,
  parseOfficialSchedule,
  scheduleUrl,
  webcastUrl,
  type FixtureCompetition,
  type FixtureFinding,
  type OurFixture,
} from "../shared/fixtureCheck";

type Deps = { requireAdmin: (req: Request, res: Response) => Promise<string | null> };

const USER_AGENT = "SwishAssistantFixtures/1.0 (+https://swishassistant.com)";
const REQUEST_TIMEOUT_MS = 20_000;
const SITE_URL = (process.env.SITE_URL || "https://swishassistant.com").replace(/\/$/, "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An undecided difference is emailed again each day once its game is this close. */
const REMIND_WITHIN_DAYS = 3;

/** An error whose message is meant for the admin. */
class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

/** Stored match times are UK wall-clock labelled +00, so the first 16 characters are the time as listed. */
const wallClock = (stored: string) => stored.replace(" ", "T").slice(0, 16);
const webcastId = (url: string | null) => /\/(\d+)\/?$/.exec(url ?? "")?.[1] ?? null;

async function readOfficial(c: FixtureCompetition) {
  const res = await fetch(scheduleUrl(c), {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The official schedule answered ${res.status}.`);
  return parseOfficialSchedule(await res.text());
}

async function loadOurs(c: FixtureCompetition): Promise<OurFixture[]> {
  const { data, error } = await supabaseAdmin
    .from("game_schedule")
    .select('game_key, matchtime, hometeam, awayteam, status, "LiveStats URL"')
    .eq("competitionname", c.name)
    .limit(1000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as any[])
    .filter((r) => r.matchtime)
    .map((r) => ({
      gameKey: r.game_key,
      webcastId: webcastId(r["LiveStats URL"]),
      time: wallClock(r.matchtime),
      home: r.hometeam ?? "",
      away: r.awayteam ?? "",
      status: r.status,
    }));
}

/** Webcast ids that are already in the schedule under another competition's name. */
async function heldElsewhere(c: FixtureCompetition, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const urls = ids.flatMap((id) => [webcastUrl(c.org, id), webcastUrl(c.org, id).slice(0, -1)]);
  const [byKey, byUrl] = await Promise.all([
    supabaseAdmin.from("game_schedule").select("game_key").in("game_key", ids),
    supabaseAdmin.from("game_schedule").select('"LiveStats URL"').in("LiveStats URL", urls),
  ]);
  return new Set([
    ...((check(byKey) ?? []) as any[]).map((r) => r.game_key as string),
    ...((check(byUrl) ?? []) as any[]).flatMap((r) => webcastId(r["LiveStats URL"]) ?? []),
  ]);
}

/** What differs in one competition right now. Reads only. */
export async function findDifferences(c: FixtureCompetition): Promise<FixtureFinding[]> {
  const [official, ours] = await Promise.all([readOfficial(c), loadOurs(c)]);
  if (ours.length === 0) throw new Error("We have no fixtures under that name.");
  const findings = compareFixtures(official, ours, instantToWallClock(new Date()));
  const held = await heldElsewhere(c, findings.filter((f) => f.kind === "missing").map((f) => f.gameKey));
  return findings.filter((f) => f.kind !== "missing" || !held.has(f.gameKey));
}

/** Saves one competition's differences and returns the ones not seen before. */
async function saveFindings(c: FixtureCompetition, findings: FixtureFinding[]): Promise<FixtureFinding[]> {
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from("fixture_findings").select("id, finding_key, status").eq("competitionname", c.name).limit(1000);
  if (error) throw new Error(error.message);
  const saved = new Map(((data ?? []) as any[]).map((r) => [r.finding_key as string, r]));

  const fresh: FixtureFinding[] = [];
  const seenAgain: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const found = new Set<string>();
  for (const f of findings) {
    const key = findingKey(f);
    found.add(key);
    const before = saved.get(key);
    if (before?.status === "open" || before?.status === "ignored") {
      seenAgain.push(before.id);
      continue;
    }
    // New, or back again after being settled.
    fresh.push(f);
    rows.push({
      finding_key: key,
      competitionname: c.name,
      kind: f.kind,
      game_key: f.gameKey,
      ours: f.ours,
      official: f.official,
      status: "open",
      last_seen_at: now,
      decided_at: null,
      decided_by: null,
    });
  }
  if (rows.length) check(await supabaseAdmin.from("fixture_findings").upsert(rows, { onConflict: "finding_key" }));
  if (seenAgain.length) check(await supabaseAdmin.from("fixture_findings").update({ last_seen_at: now }).in("id", seenAgain));
  const gone = Array.from(saved.values()).filter((r) => r.status === "open" && !found.has(r.finding_key));
  if (gone.length) {
    check(await supabaseAdmin.from("fixture_findings").update({ status: "resolved", decided_at: now }).in("id", gone.map((r) => r.id)));
  }
  return fresh;
}

type RunResult = { checked: string[]; fresh: FixtureFinding[]; failed: { competition: string; reason: string }[] };

/** One competition failing doesn't stop the others. */
async function runCheck(): Promise<RunResult> {
  const out: RunResult = { checked: [], fresh: [], failed: [] };
  for (const c of CHECKED_COMPETITIONS) {
    try {
      out.fresh.push(...(await saveFindings(c, await findDifferences(c))));
      out.checked.push(c.name);
    } catch (err: any) {
      out.failed.push({ competition: c.name, reason: err?.message || "Unknown error" });
    }
  }
  return out;
}

async function openFindings(): Promise<any[]> {
  const { data, error } = await supabaseAdmin
    .from("fixture_findings")
    .select("id, competitionname, kind, game_key, ours, official, first_seen_at, last_seen_at")
    .eq("status", "open")
    .limit(500);
  if (error) throw new Error(error.message);
  const soonest = (r: any) => [r.ours?.time, r.official?.time].filter(Boolean).sort()[0] ?? "";
  return ((data ?? []) as any[]).sort((a, b) => soonest(a).localeCompare(soonest(b)));
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Emails the owner when something new turned up, or an undecided game is close. */
async function emailFindings(fresh: FixtureFinding[]): Promise<void> {
  const open = await openFindings();
  const today = instantToWallClock(new Date()).slice(0, 10);
  const until = instantToWallClock(new Date(Date.now() + REMIND_WITHIN_DAYS * 86_400_000)).slice(0, 10);
  const close = open.some((r) => [r.ours?.time, r.official?.time].some((t) => t && t.slice(0, 10) >= today && t.slice(0, 10) <= until));
  if (open.length === 0 || (fresh.length === 0 && !close)) return;

  const subject = `Swish Assistant: ${open.length} fixture${open.length === 1 ? " doesn't" : "s don't"} match the official schedule`;
  const lines = open.map((r) => `${r.competitionname}: ${describeFinding({ kind: r.kind, gameKey: r.game_key, ours: r.ours, official: r.official })}`);
  const page = `${SITE_URL}/admin/game-times`;
  const text = `${lines.join("\n")}\n\nNothing has been changed. Approve or ignore each one: ${page}`;
  const html = `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul><p>Nothing has been changed. <a href="${page}">Approve or ignore each one</a>.</p>`;
  const result = await sendViaResend(NOTIFY_TO, { subject, text, html }, `fixture-check/${today}`);
  if (!result.sent) console.error(`[FixtureCheck] email failed: ${result.reason}`);
}

/** Team ids and the league id, learned from this competition's other games. */
async function idsFor(competition: string, home: string, away: string) {
  const { data, error } = await supabaseAdmin
    .from("game_schedule")
    .select("league_id, hometeam, awayteam, home_team_id, away_team_id")
    .eq("competitionname", competition)
    .not("league_id", "is", null)
    .limit(1000);
  if (error) throw new Error(error.message);
  const teams = new Map<string, string>();
  for (const r of (data ?? []) as any[]) {
    if (r.home_team_id) teams.set(r.hometeam, r.home_team_id);
    if (r.away_team_id) teams.set(r.awayteam, r.away_team_id);
  }
  const ids = { league_id: (data as any[])?.[0]?.league_id ?? null, home_team_id: teams.get(home) ?? null, away_team_id: teams.get(away) ?? null };
  // The stats worker fills in rows with no league, teams included, so leave all three to it unless we know them all.
  return ids.league_id && ids.home_team_id && ids.away_team_id ? ids : { league_id: null, home_team_id: null, away_team_id: null };
}

/** Makes our fixture match the official one. Refuses if the game has changed since it was found. */
export async function applyFinding(row: any): Promise<void> {
  const { kind, game_key: gameKey, competitionname: competition, ours, official } = row;
  const competitionInfo = CHECKED_COMPETITIONS.find((c) => c.name === competition);
  if (!competitionInfo) throw new Refused(409, "That competition isn't checked any more.");

  // A game already played is queued as finished: the worker no longer looks at its tip-off time.
  const timing = official && {
    matchtime: wallClockToStored(official.time),
    status: official.played ? "final" : "scheduled",
    next_poll_at: official.played ? new Date().toISOString() : null,
  };
  if (official && !timing.matchtime) throw new Refused(409, "The official time can't be read. Check again.");

  if (kind === "missing") {
    const { error } = await supabaseAdmin.from("game_schedule").insert({
      game_key: gameKey,
      competitionname: competition,
      hometeam: official.home,
      awayteam: official.away,
      "LiveStats URL": webcastUrl(competitionInfo.org, gameKey),
      ...timing,
      ...(await idsFor(competition, official.home, official.away)),
    });
    if (error?.code === "23505") throw new Refused(409, "We already have that game. Check again to refresh the list.");
    if (error) throw new Error(error.message);
    return;
  }

  const change =
    kind === "dropped"
      ? { status: "postponed" }
      : kind === "teams"
        ? { ...timing, hometeam: official.home, awayteam: official.away, ...(await idsFor(competition, official.home, official.away)) }
        : timing;
  const { data, error } = await supabaseAdmin
    .from("game_schedule")
    .update(change)
    .eq("game_key", gameKey)
    .eq("matchtime", wallClockToStored(ours.time))
    .eq("status", ours.status)
    .select("game_key");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Refused(409, "That game has changed since it was checked. Check again to refresh the list.");
}

function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const failureText = (failed: RunResult["failed"]) => failed.map((f) => `${f.competition}: ${f.reason}`).join("\n\n");

export function registerFixtureCheckRoutes(app: Express, { requireAdmin }: Deps) {
  app.get("/api/cron/fixture-check", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const { checked, fresh, failed } = await runCheck();
      if (checked.length) await emailFindings(fresh);
      if (failed.length) await alertJobFailure("fixture check", failureText(failed));
      console.log("[FixtureCheck] cron", JSON.stringify({ checked, fresh: fresh.length, failed }));
      res.status(failed.length ? 502 : 200).json({ checked, fresh: fresh.length, failed });
    } catch (err: any) {
      console.error("[FixtureCheck] cron failed", err?.message);
      await alertJobFailure("fixture check", err?.message || "Unknown error");
      res.status(500).json({ error: err?.message || "Couldn't check the fixtures." });
    }
  });

  app.post("/api/admin/fixture-check/run", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const { checked, failed } = await runCheck();
      res.json({ checked, failed, findings: checked.length ? await openFindings() : [] });
    } catch (err: any) {
      console.error("[FixtureCheck] run failed", err?.message);
      res.status(500).json({ error: "Couldn't check the fixtures." });
    }
  });

  app.get("/api/admin/fixture-check", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      res.json({ findings: await openFindings() });
    } catch (err: any) {
      console.error("[FixtureCheck] list failed", err?.message);
      res.status(500).json({ error: "Couldn't load the fixture check." });
    }
  });

  for (const action of ["apply", "ignore"] as const) {
    app.post(`/api/admin/fixture-check/:id/${action}`, async (req: Request, res: Response) => {
      try {
        const adminId = await requireAdmin(req, res);
        if (!adminId) return;
        const id = String(req.params.id);
        if (!UUID.test(id)) return res.status(400).json({ error: "That isn't a finding." });
        const { data: row, error } = await supabaseAdmin.from("fixture_findings").select("*").eq("id", id).eq("status", "open").maybeSingle();
        if (error) throw new Error(error.message);
        if (!row) return res.status(404).json({ error: "That one has already been dealt with." });

        if (action === "apply") await applyFinding(row);
        check(
          await supabaseAdmin
            .from("fixture_findings")
            .update({ status: action === "apply" ? "applied" : "ignored", decided_at: new Date().toISOString(), decided_by: adminId })
            .eq("id", id),
        );
        console.log(`[FixtureCheck] ${action}`, (row as any).finding_key, "by", adminId);
        res.json({ ok: true });
      } catch (err: any) {
        if (err instanceof Refused) return res.status(err.status).json({ error: err.message });
        console.error(`[FixtureCheck] ${action} failed`, err?.message);
        res.status(500).json({ error: "Couldn't save that." });
      }
    });
  }
}
