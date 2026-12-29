import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";
import { alertPicture, cronAuthorised, loadPeople, publicUrl, removeDeadTokens } from "./pushAlerts";
import { PUSH_NOT_CONFIGURED, pushConfigured, sendPushes, type PushMessage } from "./push";
import { londonClock } from "@shared/pickemReminder";
import { alertPath } from "@shared/notificationAlerts";
import { clubDisplayName, clubSlug, sideName, teamClubKey } from "@shared/teamIdentity";
import { isWomenCompetition } from "@shared/teamSchedule";
import { cleanTicketUrl } from "@shared/ticketLinks";
import { isYouthCompetition } from "@shared/youth";
import {
  isTicketReminderTime,
  planTicketReminders,
  reminderDates,
  TICKET_REMINDER_KEY,
  type PlannedTicketReminder,
  type TicketFinal,
  type TicketGame,
} from "@shared/ticketReminders";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "../client/src/lib/leagueKeys";

/**
 * Sends the ticket reminders at 6pm UK time. Who gets one, and what it says:
 * shared/ticketReminders.ts. People, phones and the log are the alert sender's
 * (server/pushAlerts.ts).
 *
 * A home game counts when its competition is public and adult and the club has
 * a page in club_ticket_links. Fixtures with no competition yet are left out:
 * their names don't say men's or women's, so the link could be the wrong side's.
 */

/** Sent at 6pm; a phone that is off gets it if it's back by 11pm. */
const TTL_SECONDS = 5 * 3600;

export interface TicketRunOptions {
  /** Work everything out, send and log nothing. */
  dryRun?: boolean;
  /** Run whatever the time. */
  force?: boolean;
  /** With dryRun: as if everyone with a phone had the switch on. */
  assumeSwitchOn?: boolean;
  now?: Date;
}

export interface TicketRunSummary {
  today: string;
  games: TicketGame[];
  finals: TicketFinal[];
  people: number;
  planned: Array<PlannedTicketReminder & { imageUrl?: string; phones: number }>;
  sent: number;
  failed: number;
  removedTokens: number;
  skipped?: string;
}

// matchtime is the UK wall clock labelled +00, so its text is what fans read.
const dateOf = (matchtime: string) => matchtime.slice(0, 10);
const timeOf = (matchtime: string) => {
  const time = matchtime.slice(11, 16);
  return time === "00:00" ? null : time; // a fixture whose time isn't set yet
};

async function loadEvents(today: string) {
  const { night, early } = reminderDates(today);
  const onDates = <T extends { matchtime: string }>(rows: T[] | null) =>
    (rows ?? []).filter((r) => [night, early].includes(dateOf(r.matchtime)));

  const [comps, brands, links, schedule, finalRows] = await Promise.all([
    supabaseAdmin.from("competitions").select(`${COMP_COLUMNS}, is_public`),
    supabaseAdmin.from("leagues").select(BRAND_COLUMNS),
    supabaseAdmin.from("club_ticket_links").select("club_key, url"),
    supabaseAdmin
      .from("game_schedule")
      .select("game_key, league_id, hometeam, awayteam, home_team_id, matchtime, status")
      .gte("matchtime", `${night}T00:00:00Z`)
      .lte("matchtime", `${early}T23:59:59Z`)
      .not("league_id", "is", null),
    supabaseAdmin
      .from("ticket_finals")
      .select("id, league_key, name, matchtime, venue, url")
      .gte("matchtime", `${night}T00:00:00Z`)
      .lte("matchtime", `${early}T23:59:59Z`),
  ]);
  for (const r of [comps, brands, links, schedule]) if (r.error) throw r.error;
  // Before migration 20261230_ticket_finals is applied there are simply no finals.
  if (finalRows.error && !["42P01", "PGRST205"].includes(finalRows.error.code)) throw finalRows.error;

  const compRows = (comps.data ?? []) as unknown as Array<LeagueCompRow & { is_public: boolean | null }>;
  const keys = leagueKeys(compRows, (brands.data ?? []) as LeagueBrandRow[]);
  const options = new Map(keys.options(compRows).map((o) => [o.key, o]));
  const linkOf = new Map((links.data ?? []).map((l: any) => [l.club_key as string, cleanTicketUrl(l.url)]));

  const games: TicketGame[] = [];
  const logoFor = new Map<string, { teamId: string | null; name: string }>();
  const seen = new Set<string>();
  for (const row of onDates(schedule.data as any[])) {
    const comp = keys.compById.get(row.league_id) as (typeof compRows)[number] | undefined;
    if (!comp?.is_public || isYouthCompetition(comp) || !row.hometeam || !row.awayteam) continue;
    if ((row.status || "scheduled").trim().toLowerCase() !== "scheduled") continue;
    const gender = isWomenCompetition(comp) ? "Women" : null;
    const home = sideName(row.hometeam, gender);
    const ticketUrl = linkOf.get(teamClubKey(home));
    if (!ticketUrl) continue;
    const homeSlug = clubSlug(home);
    // The same fixture imported twice is one game.
    const fixture = `${homeSlug}|${clubSlug(sideName(row.awayteam, gender))}|${dateOf(row.matchtime)}`;
    if (seen.has(fixture)) continue;
    seen.add(fixture);
    games.push({
      gameKey: row.game_key,
      home: clubDisplayName(home),
      away: clubDisplayName(row.awayteam),
      homeSlug,
      date: dateOf(row.matchtime),
      time: timeOf(row.matchtime),
      leagueKey: keys.keyOf(comp),
      ticketUrl,
      path: alertPath(TICKET_REMINDER_KEY, row.game_key, { competitionSlug: comp.slug }),
    });
    logoFor.set(row.game_key, { teamId: row.home_team_id, name: row.hometeam });
  }

  const finals: TicketFinal[] = [];
  const images = new Map<string, string | null>();
  for (const f of onDates(finalRows.data as any[] | null)) {
    const ticketUrl = cleanTicketUrl(f.url);
    if (!ticketUrl) continue;
    const league = options.get(f.league_key);
    finals.push({
      id: f.id,
      name: f.name,
      venue: f.venue,
      date: dateOf(f.matchtime),
      time: timeOf(f.matchtime),
      leagueKey: f.league_key,
      ticketUrl,
      path: league?.href ?? "/scores",
    });
    images.set(`final:${f.id}`, alertPicture(publicUrl("league-banners", league?.logoUrl)));
  }

  // The home club's logo; a new season's team row often has none, so any row of that name will do.
  const wanted = Array.from(logoFor.values());
  if (wanted.length) {
    const ids = wanted.map((w) => w.teamId).filter(Boolean) as string[];
    const [byId, byName] = await Promise.all([
      ids.length ? supabaseAdmin.from("teams").select("team_id, logo_url").in("team_id", ids).not("logo_url", "is", null) : { data: [] as any[] },
      supabaseAdmin.from("teams").select("name, logo_url").in("name", wanted.map((w) => w.name)).not("logo_url", "is", null),
    ]);
    for (const [gameKey, w] of Array.from(logoFor)) {
      const row = (byId.data ?? []).find((t: any) => t.team_id === w.teamId) ?? (byName.data ?? []).find((t: any) => t.name === w.name);
      images.set(gameKey, alertPicture(publicUrl("team-logos", (row as any)?.logo_url)));
    }
  }
  return { games, finals, images };
}

export async function runTicketReminders(opts: TicketRunOptions = {}): Promise<TicketRunSummary> {
  const now = opts.now ?? new Date();
  const today = londonClock(now).date;
  const summary: TicketRunSummary = { today, games: [], finals: [], people: 0, planned: [], sent: 0, failed: 0, removedTokens: 0 };
  if (!opts.force && !isTicketReminderTime(now)) return { ...summary, skipped: "Not 6pm in the UK." };
  if (!opts.dryRun && !pushConfigured()) return { ...summary, skipped: PUSH_NOT_CONFIGURED };

  const { games, finals, images } = await loadEvents(today);
  summary.games = games;
  summary.finals = finals;
  if (!games.length && !finals.length) return { ...summary, skipped: "No games or finals with a ticket page tomorrow or in three days." };

  const people = await loadPeople({ checkPlus: false });
  const personBy = new Map(people.map((p) => [p.userId, p]));
  const plan = planTicketReminders(
    people.map((p) => ({
      userId: p.userId,
      enabled: p.enabled,
      following: opts.dryRun && opts.assumeSwitchOn ? [...p.following, TICKET_REMINDER_KEY] : p.following,
      teamKeys: p.teamKeys,
      leagueKeys: new Set([...Array.from(p.leagueFollows), ...Array.from(p.leagueKeys)]),
    })),
    games,
    finals,
    today,
  );
  const describe = (r: PlannedTicketReminder) => ({
    ...r,
    imageUrl: images.get(r.gameKey) ?? undefined,
    phones: personBy.get(r.userId)?.tokens.length ?? 0,
  });
  summary.people = new Set(plan.map((r) => r.userId)).size;
  if (opts.dryRun) return { ...summary, planned: plan.map(describe) };
  if (!plan.length) return summary;

  // Claim each reminder before sending: only rows this run inserts go out, so nothing goes twice.
  const { data: claimed, error } = await supabaseAdmin
    .from("push_alert_log")
    .upsert(
      plan.map((r) => ({ user_id: r.userId, event_key: r.eventKey, alert_key: TICKET_REMINDER_KEY, game_key: r.gameKey })),
      { onConflict: "user_id,event_key", ignoreDuplicates: true },
    )
    .select("user_id, event_key");
  if (error) throw error;
  const fresh = new Set((claimed ?? []).map((r: any) => `${r.user_id}|${r.event_key}`));
  const toSend = plan.filter((r) => fresh.has(`${r.userId}|${r.eventKey}`));
  summary.planned = toSend.map(describe);

  const message = (r: PlannedTicketReminder): PushMessage => ({
    title: r.title,
    body: r.body,
    url: r.path,
    link: r.ticketUrl,
    threadId: "tickets",
    imageUrl: images.get(r.gameKey) ?? undefined,
    ttlSeconds: TTL_SECONDS,
  });
  // A reminder that reached none of a person's phones gives up its claim, so a
  // rerun the same hour tries it again.
  const release = (r: PlannedTicketReminder) =>
    supabaseAdmin.from("push_alert_log").delete().eq("user_id", r.userId).eq("event_key", r.eventKey);
  for (let i = 0; i < toSend.length; i += 200) {
    const batch = toSend.slice(i, i + 200);
    const jobs = batch.flatMap((r) => (personBy.get(r.userId)?.tokens ?? []).map((t) => ({ ...t, message: message(r) })));
    let results: Awaited<ReturnType<typeof sendPushes>>;
    try {
      results = await sendPushes(jobs);
    } catch (err) {
      for (const r of batch) await release(r);
      throw err;
    }
    const delivered = new Set(results.filter((r) => r.ok).map((r) => r.token));
    const dead = new Set(results.filter((r) => r.unregistered).map((r) => r.token));
    for (const r of batch) {
      const tokens = (personBy.get(r.userId)?.tokens ?? []).map((t) => t.token);
      if (!tokens.some((t) => delivered.has(t)) && tokens.some((t) => !dead.has(t))) await release(r);
    }
    summary.sent += results.filter((r) => r.ok).length;
    summary.failed += results.filter((r) => !r.ok).length;
    summary.removedTokens += await removeDeadTokens(results);
  }
  return summary;
}

export function registerTicketReminderRoutes(app: Express) {
  // GET /api/cron/ticket-reminders — daily at 17:00 and 18:00 UTC (vercel.json);
  // only the run at 18:xx London time sends.
  app.get("/api/cron/ticket-reminders", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const out = await runTicketReminders();
      if (out.sent || out.failed) console.log(`[TicketReminders] ${out.today}: ${out.planned.length} reminders, sent ${out.sent}, failed ${out.failed}, removed ${out.removedTokens}`);
      res.json({ ...out, games: out.games.length, finals: out.finals.length, planned: out.planned.length });
    } catch (err: any) {
      console.error("[TicketReminders] run failed", err?.message);
      res.status(500).json({ error: err?.message || "The ticket reminder run failed." });
    }
  });
}
