import { timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";
import { runLiveActivities } from "./liveActivities";
import { pushConfigured, sendPushes, PUSH_NOT_CONFIGURED, type PushPhone } from "./push";
import {
  detectGameAlerts,
  type AlertEventRow,
  type AlertGame,
  type AlertPlayerLine,
  type AlertStandings,
  type DetectedAlert,
} from "@shared/gameAlerts";
import {
  alertPath,
  alertsToSend,
  DEFAULT_FOLLOWING_ALERTS,
  DEFAULT_LEAGUE_ALERTS,
  isPlusAlert,
  NOTIFICATION_ALERTS,
} from "@shared/notificationAlerts";
import { clubSlug } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";
import {
  addDays,
  isReminderTime,
  planPickemReminders,
  PICKEM_REMINDER_KEY,
  tipOffInstant,
  ukWeekStart,
  type ReminderGame,
  type ReminderPerson,
} from "@shared/pickemReminder";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "../client/src/lib/leagueKeys";

/**
 * The alert sender. Vercel runs GET /api/cron/push-alerts every minute:
 *
 * 1. Games: live ones (or at a break, status "error") polled in the last half
 *    hour, and games that went final in the last FRESH_MINUTES.
 * 2. Moments: shared/gameAlerts.ts reads each game's play-by-play and box
 *    score. Moments older than FRESH_MINUTES are dropped, so switching the
 *    sender on, or a re-parse, never announces old news.
 * 3. People: only those with a phone in push_tokens. Each person's
 *    notification_settings (or the defaults) and user_follows decide which
 *    moments are theirs, as docs/notifications.md describes; Swish+ alerts
 *    need Swish+ at send time.
 * 4. Once: push_alert_log takes a row per person per moment before anything
 *    is sent; a moment already logged is skipped. Sizes of the same thing
 *    (20/30/40 points; double/triple-double) send only the biggest.
 * 5. Delivery: server/apns.ts. Tokens Apple calls dead are deleted.
 *
 * The tables are in supabase/migrations/20261209_push_tokens.sql.
 *
 * The Monday Pick'em reminder is a separate runner (runPickemReminder, below)
 * on its own cron. It shares the people, delivery and log. So are the ticket
 * reminders (server/ticketReminders.ts).
 */

const FRESH_MINUTES = 20;
const LIVE_POLL_MINUTES = 30;
/** No one gets more than this many alerts from one run (a burst after downtime, a huge follow list). */
const MAX_PER_PERSON_PER_RUN = 6;

/** Moments from the play-by-play while the game is on. */
const IN_GAME = new Set(["tip_off", "quarter_scores", "halftime", "overtime", "comeback", "close_finish", "upset"]);

const ALERT_BY_KEY = new Map(NOTIFICATION_ALERTS.map((a) => [a.key, a]));

interface ScheduleRow {
  game_key: string;
  status: string | null;
  league_id: string | null;
  hometeam: string | null;
  awayteam: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  final_detected_at: string | null;
}

export interface GameMoments {
  game: AlertGame;
  competitionSlug: string | null;
  leagueKey: string | null;
  teamSlugs: { 1: Set<string>; 2: Set<string> };
  playerIds: Set<string>;
  alerts: DetectedAlert[];
  /** Pictures for the alerts, as public URLs (null when there is none). */
  images: {
    teams: { 1: string | null; 2: string | null };
    league: string | null;
  };
}

export interface RunOptions {
  /** Work everything out, send and log nothing. */
  dryRun?: boolean;
  /** Only these games, whatever their status or age (with dryRun, for checking a game). */
  gameKeys?: string[];
  /** Keep moments of any age (for checking a past game). */
  ignoreFreshness?: boolean;
  now?: Date;
}

export interface RunSummary {
  games: number;
  moments: number;
  people: number;
  planned: Array<{ userId: string; eventKey: string; title: string; body: string; url: string; imageUrl?: string; phones: number }>;
  sent: number;
  failed: number;
  removedTokens: number;
  skipped?: string;
}

/** live_events.created_at has no zone; the worker writes UTC. */
const asUtc = (t: string | null) => (t ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t.replace(" ", "T")}Z`) : null);

const SITE_URL = (process.env.SITE_URL || "https://swishassistant.com").replace(/\/$/, "");

/** A stored path or a full URL → a public URL. */
export const publicUrl = (bucket: string, path: string | null | undefined): string | null => {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  // A few logos are files on the website itself, e.g. "/logos/REBA-SL.png".
  if (path.startsWith("/")) return `${SITE_URL}${path}`;
  return supabaseAdmin.storage.from(bucket).getPublicUrl(path).data.publicUrl;
};

/**
 * A picture small enough for an alert. The phone's notification extension gets
 * very little memory: a club logo stored at 8334 × 8334 kills it, and the alert
 * then shows no picture at all. Stored logos are resized by the file store;
 * pictures hosted elsewhere pass through.
 */
export function alertPicture(url: string | null): string | null {
  if (!url) return null;
  const stored = "/storage/v1/object/public/";
  if (!url.includes(stored)) return url;
  const small = new URL(url.replace(stored, "/storage/v1/render/image/public/"));
  small.searchParams.set("width", "300");
  small.searchParams.set("height", "300");
  small.searchParams.set("resize", "contain");
  return small.toString();
}

const personName = (r: any) =>
  String(r.full_name || [r.firstname, r.familyname].filter(Boolean).join(" ") || "").trim() || "A player";

async function loadGames(opts: RunOptions, now: Date): Promise<ScheduleRow[]> {
  const cols = "game_key, status, league_id, hometeam, awayteam, home_team_id, away_team_id, final_detected_at";
  if (opts.gameKeys?.length) {
    const { data, error } = await supabaseAdmin.from("game_schedule").select(cols).in("game_key", opts.gameKeys);
    if (error) throw error;
    return (data ?? []) as ScheduleRow[];
  }
  const livePolled = new Date(now.getTime() - LIVE_POLL_MINUTES * 60_000).toISOString();
  const finalSince = new Date(now.getTime() - FRESH_MINUTES * 60_000).toISOString();
  const [live, finals] = await Promise.all([
    supabaseAdmin.from("game_schedule").select(cols).in("status", ["live", "error"]).gte("last_polled_at", livePolled),
    supabaseAdmin.from("game_schedule").select(cols).eq("status", "final").gte("final_detected_at", finalSince),
  ]);
  if (live.error) throw live.error;
  if (finals.error) throw finals.error;
  return [...(live.data ?? []), ...(finals.data ?? [])] as ScheduleRow[];
}

/** League positions by win rate, from the competition's finished games. */
async function standingsFor(leagueId: string, homeId: string | null, awayId: string | null): Promise<AlertStandings | null> {
  if (!homeId || !awayId) return null;
  const { data: finals } = await supabaseAdmin.from("game_schedule").select("game_key").eq("league_id", leagueId).eq("status", "final");
  const keys = (finals ?? []).map((r: any) => r.game_key);
  if (!keys.length) return null;
  const rows: any[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await supabaseAdmin.from("team_stats").select("game_key, team_id, score").in("game_key", keys.slice(i, i + 200));
    rows.push(...(data ?? []));
  }
  const byGame = new Map<string, any[]>();
  for (const r of rows) byGame.set(r.game_key, [...(byGame.get(r.game_key) ?? []), r]);
  const record = new Map<string, { w: number; p: number }>();
  for (const pair of Array.from(byGame.values())) {
    if (pair.length !== 2 || pair.some((r) => r.score == null || !r.team_id)) continue;
    const [x, y] = pair;
    for (const [me, them] of [[x, y], [y, x]]) {
      const rec = record.get(me.team_id) ?? { w: 0, p: 0 };
      rec.p += 1;
      if (me.score > them.score) rec.w += 1;
      record.set(me.team_id, rec);
    }
  }
  const table = Array.from(record.entries())
    .map(([teamId, r]) => ({ teamId, ...r, pct: r.p ? r.w / r.p : 0 }))
    .sort((a, b) => b.pct - a.pct || b.w - a.w);
  // Teams level on record share a position.
  const position = (teamId: string) => {
    const t = table.find((r) => r.teamId === teamId);
    return t ? table.findIndex((r) => r.pct === t.pct && r.w === t.w) + 1 : null;
  };
  const hp = position(homeId);
  const ap = position(awayId);
  if (!hp || !ap) return null;
  return { home: { position: hp, played: record.get(homeId)!.p }, away: { position: ap, played: record.get(awayId)!.p } };
}

export async function gameMoments(opts: RunOptions = {}): Promise<GameMoments[]> {
  const now = opts.now ?? new Date();
  const schedule = await loadGames(opts, now);
  if (!schedule.length) return [];

  const [{ data: comps }, { data: brands }] = await Promise.all([
    supabaseAdmin.from("competitions").select(COMP_COLUMNS),
    supabaseAdmin.from("leagues").select(BRAND_COLUMNS),
  ]);
  const keys = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);

  const out: GameMoments[] = [];
  for (const s of schedule) {
    const [teams, players, events] = await Promise.all([
      supabaseAdmin.from("team_stats").select("side, name, code, team_id, score").eq("game_key", s.game_key),
      supabaseAdmin
        .from("player_stats")
        .select("player_id, full_name, firstname, familyname, side, shirtnumber, spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sthreepointersmade, sfieldgoalsmade, sfieldgoalsattempted, sfreethrowsattempted")
        .eq("game_key", s.game_key),
      supabaseAdmin
        .from("live_events")
        .select("action_number, period, period_type, clock, action_type, sub_type, team_no, score, scoring, success, player_name, shirt_number, created_at")
        .eq("game_key", s.game_key)
        .order("action_number", { ascending: true })
        .limit(5000),
    ]);
    const side = (n: string) => (teams.data ?? []).find((t: any) => String(t.side) === n) as any;
    const home = side("1");
    const away = side("2");
    const game: AlertGame = {
      gameKey: s.game_key,
      status: s.status ?? "",
      finalDetectedAt: s.final_detected_at,
      home: { name: home?.name || s.hometeam || "Home", teamId: home?.team_id ?? s.home_team_id, score: home?.score ?? null, code: home?.code ?? null },
      away: { name: away?.name || s.awayteam || "Away", teamId: away?.team_id ?? s.away_team_id, score: away?.score ?? null, code: away?.code ?? null },
      competition: ((comps ?? []) as any[]).find((c) => c.league_id === s.league_id)?.name ?? null,
    };
    const lines: AlertPlayerLine[] = (players.data ?? [])
      .filter((p: any) => p.player_id)
      .map((p: any) => ({
        playerId: p.player_id,
        name: personName(p),
        side: p.side != null ? String(p.side) : null,
        shirt: p.shirtnumber ?? null,
        pts: p.spoints ?? 0,
        reb: p.sreboundstotal ?? 0,
        ast: p.sassists ?? 0,
        stl: p.ssteals ?? 0,
        blk: p.sblocks ?? 0,
        tov: p.sturnovers ?? 0,
        threes: p.sthreepointersmade ?? 0,
        fgm: p.sfieldgoalsmade ?? 0,
        fga: p.sfieldgoalsattempted ?? 0,
        fta: p.sfreethrowsattempted ?? 0,
      }));
    const rows = (events.data ?? []) as AlertEventRow[];
    const inFourth = rows.some((e) => (e.period ?? 0) >= 4);
    const standings = s.league_id && inFourth && s.status !== "final" ? await standingsFor(s.league_id, game.home.teamId, game.away.teamId) : null;

    const recent = (t: string | null) => {
      const at = asUtc(t);
      return !!at && now.getTime() - at.getTime() <= FRESH_MINUTES * 60_000;
    };
    const finalAt = asUtc(s.final_detected_at);
    const fresh = (a: DetectedAlert) => {
      if (opts.ignoreFreshness) return true;
      if (!a.happenedAt) return s.status !== "final" || recent(s.final_detected_at);
      if (!recent(a.happenedAt)) return false;
      // A finished game's play-by-play is written again when it is re-parsed, so
      // in-game moments of a final game count only if they came before full time.
      if (s.status === "final" && IN_GAME.has(a.alertKey)) {
        return !!finalAt && asUtc(a.happenedAt)!.getTime() <= finalAt.getTime() + 2 * 60_000;
      }
      return true;
    };
    const alerts = detectGameAlerts(game, rows, lines, standings).filter(fresh);

    const comp = (comps ?? []).find((c: any) => c.league_id === s.league_id) as LeagueCompRow | undefined;

    // Pictures, only for games with something to say: team logos as stored
    // (never recoloured), and the league's logo for a team without one.
    const images: GameMoments["images"] = { teams: { 1: null, 2: null }, league: null };
    if (alerts.length) {
      const teamIds = Array.from(new Set([game.home.teamId, s.home_team_id, game.away.teamId, s.away_team_id].filter(Boolean))) as string[];
      const logoRows = teamIds.length
        ? await supabaseAdmin.from("teams").select("team_id, logo_url").in("team_id", teamIds)
        : { data: [] as any[] };
      const logoOf = (...ids: Array<string | null>) =>
        publicUrl("team-logos", (logoRows.data ?? []).find((r: any) => ids.includes(r.team_id) && r.logo_url)?.logo_url);
      images.teams[1] = logoOf(game.home.teamId, s.home_team_id);
      images.teams[2] = logoOf(game.away.teamId, s.away_team_id);
      // Each season has its own team rows and a new one often has no logo yet:
      // use the club's logo from another of its rows, as the app does.
      for (const n of [1, 2] as const) {
        if (images.teams[n]) continue;
        const names = Array.from(new Set([n === 1 ? game.home.name : game.away.name, n === 1 ? s.hometeam : s.awayteam].filter(Boolean))) as string[];
        if (!names.length) continue;
        const { data: same } = await supabaseAdmin.from("teams").select("logo_url").in("name", names).not("logo_url", "is", null).limit(1);
        images.teams[n] = publicUrl("team-logos", same?.[0]?.logo_url);
      }
      const brand = comp?.competition_id ? (brands ?? []).find((b: any) => b.id === comp.competition_id) : undefined;
      images.league = publicUrl("league-banners", (comp as any)?.logo_url || (brand as any)?.logo_url || null);
    }

    out.push({
      game,
      competitionSlug: comp?.slug ?? null,
      leagueKey: comp ? keys.keyOf(comp) : null,
      teamSlugs: {
        1: new Set([game.home.name, s.hometeam].filter(Boolean).map((n) => clubSlug(n!))),
        2: new Set([game.away.name, s.awayteam].filter(Boolean).map((n) => clubSlug(n!))),
      },
      playerIds: new Set(lines.map((l) => l.playerId)),
      alerts,
      images,
    });
  }
  return out;
}

export interface Person {
  userId: string;
  tokens: PushPhone[];
  enabled: boolean;
  following: string[];
  leagues: string[];
  leagueKeys: Set<string>;
  teamKeys: Set<string>;
  playerIds: Set<string>;
  /** League follow keys (user_follows kind 'league'), for the Pick'em reminder. */
  leagueFollows: Set<string>;
  hasPlus: boolean;
}

/** Supabase list filters go in the URL, so long id lists are asked for in batches. */
async function inBatches<T>(ids: string[], fetch: (batch: string[]) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await fetch(ids.slice(i, i + 150));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

// Account roles change rarely; each server instance remembers them for 15 minutes.
const ROLE_TTL_MS = 15 * 60_000;
const roleCache = new Map<string, { role: string | undefined; at: number }>();
async function roleOf(userId: string): Promise<string | undefined> {
  const hit = roleCache.get(userId);
  if (hit && Date.now() - hit.at < ROLE_TTL_MS) return hit.role;
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  const role = (data?.user?.app_metadata as any)?.role as string | undefined;
  roleCache.set(userId, { role, at: Date.now() });
  return role;
}

/**
 * Swish+ as the site decides it (client/src/lib/plus.ts): before launch, admins
 * only. Asked only about people who have a Swish+ alert switched on: everyone
 * else gets free alerts only, so their plan doesn't matter here.
 */
async function plusHolders(userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!userIds.length) return out;
  const live = process.env.VITE_SWISH_PLUS_LIVE === "true";
  // After launch any live Swish+ row counts; before it, only grants made by hand (testers).
  const rows = await inBatches<any>(userIds, (b) =>
    supabaseAdmin.from("user_entitlements").select("user_id, expires_at, source").eq("entitlement", "plus").in("user_id", b),
  );
  const now = Date.now();
  for (const r of rows) {
    if (!live && r.source !== "manual") continue;
    if (!r.expires_at || new Date(r.expires_at).getTime() > now) out.add(r.user_id);
  }
  // Admins (and, after launch, coaches) have it through their role.
  const rest = userIds.filter((id) => !out.has(id));
  for (let i = 0; i < rest.length; i += 10) {
    const batch = rest.slice(i, i + 10);
    const roles = await Promise.all(batch.map(roleOf));
    batch.forEach((id, j) => {
      if (roles[j] === "admin" || (live && roles[j] === "coach")) out.add(id);
    });
  }
  return out;
}

export async function loadPeople({ checkPlus = true }: { checkPlus?: boolean } = {}): Promise<Person[]> {
  const { data: tokens, error } = await supabaseAdmin
    .from("push_tokens")
    .select("token, user_id, environment, platform");
  if (error) throw error;
  if (!tokens?.length) return [];
  const userIds = Array.from(new Set(tokens.map((t: any) => t.user_id as string)));
  const [settings, follows] = await Promise.all([
    inBatches<any>(userIds, (b) => supabaseAdmin.from("notification_settings").select("user_id, enabled, following, leagues, league_keys").in("user_id", b)),
    inBatches<any>(userIds, (b) => supabaseAdmin.from("user_follows").select("user_id, kind, key, player_ids").in("user_id", b).in("kind", ["team", "player", "league"])),
  ]);
  const settingsBy = new Map(settings.map((r) => [r.user_id as string, r]));
  const followsBy = new Map<string, any[]>();
  for (const f of follows) followsBy.set(f.user_id, [...(followsBy.get(f.user_id) ?? []), f]);
  const tokensBy = new Map<string, PushPhone[]>();
  for (const t of tokens as any[]) tokensBy.set(t.user_id, [...(tokensBy.get(t.user_id) ?? []), { token: t.token, environment: t.environment, platform: t.platform }]);

  const people = userIds.map((userId) => {
    const s = settingsBy.get(userId);
    const mine = followsBy.get(userId) ?? [];
    return {
      userId,
      tokens: tokensBy.get(userId) ?? [],
      enabled: s ? s.enabled !== false : true,
      following: (s?.following ?? DEFAULT_FOLLOWING_ALERTS) as string[],
      leagues: (s?.leagues ?? DEFAULT_LEAGUE_ALERTS) as string[],
      leagueKeys: new Set<string>(s?.league_keys ?? []),
      teamKeys: new Set<string>(mine.filter((f) => f.kind === "team").map((f) => f.key as string)),
      playerIds: new Set<string>(mine.filter((f) => f.kind === "player").flatMap((f) => (f.player_ids ?? []) as string[])),
      leagueFollows: new Set<string>(mine.filter((f) => f.kind === "league").map((f) => f.key as string)),
      hasPlus: false,
    };
  });
  if (!checkPlus) return people;
  const wantsPlus = people.filter((p) => [...p.following, ...p.leagues].some(isPlusAlert)).map((p) => p.userId);
  const plus = await plusHolders(wantsPlus);
  for (const p of people) p.hasPlus = plus.has(p.userId);
  return people;
}

/**
 * The picture on one person's alert. An alert about one side (a player's alert
 * is about their team) shows that team's logo. One about the game itself, such
 * as tip-off, shows the team this person follows, or the league's logo when
 * they follow neither or both. Whichever is missing, the other stands in.
 */
export function imageFor(person: Pick<Person, "teamKeys">, game: Pick<GameMoments, "teamSlugs" | "images">, alert: Pick<DetectedAlert, "side">): string | null {
  const followsTeam = (side: 1 | 2) => Array.from(game.teamSlugs[side]).some((k) => person.teamKeys.has(k));
  const followed = followsTeam(1) === followsTeam(2) ? null : followsTeam(1) ? 1 : 2;
  const side = alert.side ?? followed;
  const { teams, league } = game.images;
  return alertPicture(side ? teams[side] ?? league : league ?? teams[1]);
}

/** Does this person want this moment? Following and league scopes as docs/notifications.md sets out. */
export function wants(person: Person, game: GameMoments, alert: DetectedAlert): boolean {
  if (!person.enabled) return false;
  const followsTeam = (side: 1 | 2) => Array.from(game.teamSlugs[side]).some((k) => person.teamKeys.has(k));
  let following: boolean;
  if (alert.playerId) {
    // About a player: their follow, or a follow of their team.
    following = person.playerIds.has(alert.playerId) || (alert.side ? followsTeam(alert.side) : followsTeam(1) || followsTeam(2));
  } else {
    // About the game: either team, or any player in it.
    following = followsTeam(1) || followsTeam(2) || Array.from(game.playerIds).some((id) => person.playerIds.has(id));
  }
  const inLeague = !!game.leagueKey && person.leagueKeys.has(game.leagueKey);
  const keys = new Set([
    ...(following ? alertsToSend(person.following, person.hasPlus) : []),
    ...(inLeague ? alertsToSend(person.leagues, person.hasPlus) : []),
  ]);
  return keys.has(alert.alertKey);
}

export async function runPushAlerts(opts: RunOptions = {}): Promise<RunSummary> {
  const summary: RunSummary = { games: 0, moments: 0, people: 0, planned: [], sent: 0, failed: 0, removedTokens: 0 };
  if (!opts.dryRun && !pushConfigured()) return { ...summary, skipped: PUSH_NOT_CONFIGURED };

  // Games first: most minutes have none, and then there is nothing else to load.
  const games = await gameMoments(opts);
  summary.games = games.length;
  summary.moments = games.reduce((n, g) => n + g.alerts.length, 0);
  if (!summary.moments) return summary;

  const people = await loadPeople();
  summary.people = people.length;
  if (!people.length && !opts.dryRun) return { ...summary, skipped: "No phones have allowed notifications yet." };

  // Each person's moments, biggest size only per group.
  type Pick = { person: Person; game: GameMoments; alert: DetectedAlert; send: boolean };
  const picks: Pick[] = [];
  for (const person of people) {
    const mine = games.flatMap((game) => game.alerts.filter((alert) => wants(person, game, alert)).map((alert) => ({ person, game, alert })));
    const best = new Map<string, number>();
    for (const m of mine) if (m.alert.group) best.set(m.alert.group.key, Math.max(best.get(m.alert.group.key) ?? 0, m.alert.group.rank));
    let sending = 0;
    for (const m of mine) {
      const top = !m.alert.group || m.alert.group.rank === best.get(m.alert.group.key);
      const send = top && sending < MAX_PER_PERSON_PER_RUN;
      if (send) sending += 1;
      // Smaller sizes are logged unsent, so a 20-point alert never follows the 30.
      if (send || !top) picks.push({ ...m, send });
    }
  }

  const message = (p: Pick) => ({
    title: p.alert.title,
    body: p.alert.body,
    url: alertPath(p.alert.alertKey, p.game.game.gameKey, { competitionSlug: p.game.competitionSlug, playerId: p.alert.playerId }),
    threadId: `game-${p.game.game.gameKey}`,
    imageUrl: imageFor(p.person, p.game, p.alert) ?? undefined,
  });

  if (opts.dryRun) {
    summary.planned = picks
      .filter((p) => p.send)
      .map((p) => ({ userId: p.person.userId, eventKey: p.alert.eventKey, ...message(p), phones: p.person.tokens.length }));
    return summary;
  }
  if (!picks.length) return summary;

  // Claim each moment per person before sending: only rows this run inserts go out.
  const { data: claimed, error } = await supabaseAdmin
    .from("push_alert_log")
    .upsert(
      picks.map((p) => ({ user_id: p.person.userId, event_key: p.alert.eventKey, alert_key: p.alert.alertKey, game_key: p.game.game.gameKey })),
      { onConflict: "user_id,event_key", ignoreDuplicates: true },
    )
    .select("user_id, event_key");
  if (error) throw error;
  const fresh = new Set((claimed ?? []).map((r: any) => `${r.user_id}|${r.event_key}`));
  const toSend = picks.filter((p) => p.send && fresh.has(`${p.person.userId}|${p.alert.eventKey}`));

  const jobs = toSend.flatMap((p) => p.person.tokens.map((t) => ({ ...t, message: message(p) })));
  summary.planned = toSend.map((p) => ({ userId: p.person.userId, eventKey: p.alert.eventKey, ...message(p), phones: p.person.tokens.length }));
  // A moment that couldn't go out to any of a person's phones is unclaimed
  // again, so the next minute's run tries it once more (it still drops it
  // after 20 minutes, like any moment).
  const release = async (picks: Pick[]) => {
    for (const p of picks) {
      await supabaseAdmin.from("push_alert_log").delete().eq("user_id", p.person.userId).eq("event_key", p.alert.eventKey);
    }
  };
  let results: Awaited<ReturnType<typeof sendPushes>>;
  try {
    results = await sendPushes(jobs);
  } catch (err) {
    await release(toSend);
    throw err;
  }
  const delivered = new Set(results.filter((r) => r.ok).map((r) => r.token));
  await release(toSend.filter((p) => !p.person.tokens.some((t) => delivered.has(t.token))
    && p.person.tokens.some((t) => !results.find((r) => r.token === t.token)?.unregistered)));
  summary.sent = results.filter((r) => r.ok).length;
  summary.failed = results.filter((r) => !r.ok).length;
  summary.removedTokens = await removeDeadTokens(results);
  return summary;
}

/** Deletes the tokens Apple called dead and logs other failures. Returns how many went. */
export async function removeDeadTokens(results: Awaited<ReturnType<typeof sendPushes>>): Promise<number> {
  const dead = results.filter((r) => r.unregistered).map((r) => r.token);
  if (dead.length) await supabaseAdmin.from("push_tokens").delete().in("token", dead);
  for (const r of results.filter((x) => !x.ok && !x.unregistered)) console.error(`[PushAlerts] push ${r.status} ${r.reason ?? ""}`);
  return dead.length;
}

// ---------------------------------------------------------------------------
// Pick'em reminder: Mondays at 9am UK time, "This week's picks are open".
// Who gets it and the wording: shared/pickemReminder.ts.

/**
 * Who the reminder may go to, from PICKEM_REMINDER in the server environment:
 *   off       (the default) nobody: the cron runs and sends nothing
 *   admins    accounts with the admin role, plus the user ids listed in
 *             PICKEM_REMINDER_TESTERS (comma-separated)
 *   everyone  everyone who qualifies
 * /pickem is only in the iOS app build that hasn't shipped yet, so keep it
 * off or on admins until a build with Pick'em is in the App Store.
 */
export type ReminderAudience = "off" | "admins" | "everyone";

export function pickemReminderAudience(): ReminderAudience {
  const v = (process.env.PICKEM_REMINDER || "").trim().toLowerCase();
  return v === "admins" || v === "everyone" ? v : "off";
}

const reminderTesters = () =>
  new Set((process.env.PICKEM_REMINDER_TESTERS || "").split(",").map((s) => s.trim()).filter(Boolean));

export interface ReminderOptions {
  /** Work everything out, send and log nothing. */
  dryRun?: boolean;
  /** Run whatever the time (the cron only sends at 09:xx London time on a Monday). */
  force?: boolean;
  /** Use this instead of PICKEM_REMINDER. */
  audience?: ReminderAudience;
  /**
   * With dryRun: count the switch as on for rows saved before it existed, as
   * they will be once migration 20261214_pickem_reminder_switch is applied.
   */
  assumeSwitchOn?: boolean;
  now?: Date;
}

export interface ReminderSummary {
  week: string;
  audience: ReminderAudience;
  games: number;
  openGames: number;
  people: number;
  planned: Array<{ userId: string; title: string; body: string; url: string; imageUrl?: string; leagues: string[]; phones: number }>;
  sent: number;
  failed: number;
  removedTokens: number;
  skipped?: string;
}

interface WeekGames {
  games: ReminderGame[];
  logos: Map<string, string | null>;
}

/** This week's games (Monday to Sunday, UK) in public, adult competitions, by league follow key. */
async function pickemWeekGames(week: string): Promise<WeekGames> {
  const [{ data: comps, error: compErr }, { data: brands, error: brandErr }] = await Promise.all([
    supabaseAdmin.from("competitions").select(`${COMP_COLUMNS}, is_public`),
    supabaseAdmin.from("leagues").select(BRAND_COLUMNS),
  ]);
  if (compErr) throw compErr;
  if (brandErr) throw brandErr;
  const keys = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);
  const options = new Map(keys.options((comps ?? []) as LeagueCompRow[]).map((o) => [o.key, o]));

  // matchtime is the UK wall-clock time written as UTC, so the UK week is these bounds as written.
  const { data: rows, error } = await supabaseAdmin
    .from("game_schedule")
    .select("game_key, league_id, matchtime, status")
    .gte("matchtime", `${week}T00:00:00`)
    .lt("matchtime", `${addDays(week, 7)}T00:00:00`)
    .not("league_id", "is", null);
  if (error) throw error;

  const games: ReminderGame[] = [];
  const logos = new Map<string, string | null>();
  for (const r of (rows ?? []) as any[]) {
    const comp = keys.compById.get(r.league_id) as (LeagueCompRow & { is_public?: boolean }) | undefined;
    if (!comp || !comp.is_public || isYouthCompetition(comp) || !r.matchtime) continue;
    const leagueKey = keys.keyOf(comp);
    if (!leagueKey) continue;
    const option = options.get(leagueKey);
    if (!logos.has(leagueKey)) logos.set(leagueKey, publicUrl("league-banners", option?.logoUrl ?? null));
    games.push({
      gameKey: r.game_key,
      leagueKey,
      leagueLabel: option?.label ?? comp.name,
      tipOff: tipOffInstant(r.matchtime),
      status: r.status ?? null,
    });
  }
  return { games, logos };
}

export async function runPickemReminder(opts: ReminderOptions = {}): Promise<ReminderSummary> {
  const now = opts.now ?? new Date();
  const week = ukWeekStart(now);
  const audience = opts.audience ?? pickemReminderAudience();
  const summary: ReminderSummary = { week, audience, games: 0, openGames: 0, people: 0, planned: [], sent: 0, failed: 0, removedTokens: 0 };
  if (!opts.force && !isReminderTime(now)) return { ...summary, skipped: "Not 9am on a Monday in the UK." };
  if (audience === "off") return { ...summary, skipped: "The Pick'em reminder is off (PICKEM_REMINDER)." };
  if (!opts.dryRun && !pushConfigured()) return { ...summary, skipped: PUSH_NOT_CONFIGURED };

  const { games, logos } = await pickemWeekGames(week);
  summary.games = games.length;
  const open = games.filter((g) => g.tipOff > now.getTime() && !["live", "final", "error"].includes((g.status || "").toLowerCase()));
  summary.openGames = open.length;
  if (!open.length) return { ...summary, skipped: "No open games this week." };

  let people = await loadPeople({ checkPlus: false });
  if (audience === "admins") {
    const testers = reminderTesters();
    const roles = await Promise.all(people.map((p) => (testers.has(p.userId) ? Promise.resolve("tester") : roleOf(p.userId))));
    people = people.filter((_, i) => roles[i] === "admin" || roles[i] === "tester");
  }
  // Only people who follow a league with an open game need their picks read.
  const openLeagues = new Set(open.map((g) => g.leagueKey));
  people = people.filter((p) => p.enabled && Array.from(p.leagueFollows).some((k) => openLeagues.has(k)));
  summary.people = people.length;
  if (!people.length) return summary;

  const ids = new Set(people.map((p) => p.userId));
  const picks = await inBatches<any>(open.map((g) => g.gameKey), (b) =>
    supabaseAdmin.from("pickem_picks").select("user_id, game_key").in("game_key", b),
  );
  const pickedBy = new Map<string, Set<string>>();
  for (const r of picks) {
    if (!ids.has(r.user_id)) continue;
    const set = pickedBy.get(r.user_id) ?? new Set<string>();
    set.add(r.game_key);
    pickedBy.set(r.user_id, set);
  }
  const reminderPeople: ReminderPerson[] = people.map((p) => ({
    userId: p.userId,
    enabled: p.enabled,
    following: opts.dryRun && opts.assumeSwitchOn ? Array.from(new Set([...p.following, PICKEM_REMINDER_KEY])) : p.following,
    leagueFollows: p.leagueFollows,
    picked: pickedBy.get(p.userId) ?? new Set<string>(),
  }));
  const plan = planPickemReminders(reminderPeople, games, now);
  const personBy = new Map(people.map((p) => [p.userId, p]));
  const eventKey = `${PICKEM_REMINDER_KEY}:${week}`;
  const message = (r: (typeof plan)[number]) => ({
    title: r.title,
    body: r.body,
    url: alertPath(PICKEM_REMINDER_KEY),
    threadId: "pickem",
    imageUrl: logos.get(r.leagues[0].key) ?? undefined,
  });
  const describe = (r: (typeof plan)[number]) => ({
    userId: r.userId,
    ...message(r),
    leagues: r.leagues.map((l) => `${l.label}: ${l.toPick} of ${l.open} to pick`),
    phones: personBy.get(r.userId)?.tokens.length ?? 0,
  });

  if (opts.dryRun) {
    summary.planned = plan.map(describe);
    return summary;
  }
  if (!plan.length) return summary;

  // One per person per week: claim the week in push_alert_log first; only rows this run inserts go out.
  const { data: claimed, error } = await supabaseAdmin
    .from("push_alert_log")
    .upsert(
      plan.map((r) => ({ user_id: r.userId, event_key: eventKey, alert_key: PICKEM_REMINDER_KEY, game_key: `week:${week}` })),
      { onConflict: "user_id,event_key", ignoreDuplicates: true },
    )
    .select("user_id");
  if (error) throw error;
  const fresh = new Set((claimed ?? []).map((r: any) => r.user_id as string));
  const toSend = plan.filter((r) => fresh.has(r.userId));
  summary.planned = toSend.map(describe);
  if (!toSend.length) return summary;

  const jobs = toSend.flatMap((r) => (personBy.get(r.userId)?.tokens ?? []).map((t) => ({ ...t, message: message(r) })));
  // Unclaim anyone none of whose phones got it (and whose phones aren't all
  // dead), so a rerun the same hour, by hand or a retried cron call, tries again.
  const release = async (userIds: string[]) => {
    for (const id of userIds) await supabaseAdmin.from("push_alert_log").delete().eq("user_id", id).eq("event_key", eventKey);
  };
  let results: Awaited<ReturnType<typeof sendPushes>>;
  try {
    results = await sendPushes(jobs);
  } catch (err) {
    await release(toSend.map((r) => r.userId));
    throw err;
  }
  const delivered = new Set(results.filter((r) => r.ok).map((r) => r.token));
  await release(
    toSend
      .filter((r) => {
        const tokens = personBy.get(r.userId)?.tokens ?? [];
        return !tokens.some((t) => delivered.has(t.token)) && tokens.some((t) => !results.find((x) => x.token === t.token)?.unregistered);
      })
      .map((r) => r.userId),
  );
  summary.sent = results.filter((r) => r.ok).length;
  summary.failed = results.filter((r) => !r.ok).length;
  summary.removedTokens = await removeDeadTokens(results);
  return summary;
}

export function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function registerPushAlertRoutes(app: Express, { requireAdmin }: { requireAdmin: (req: Request, res: Response) => Promise<string | null> }) {
  // GET /api/cron/push-alerts — every minute. Vercel sends CRON_SECRET as a bearer token.
  app.get("/api/cron/push-alerts", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      // Live Activities (lock-screen scores) run alongside, and one failing doesn't stop the other.
      const [out, live] = await Promise.all([
        runPushAlerts(),
        runLiveActivities().catch((err) => {
          console.error("[LiveActivities] run failed", err?.message);
          return null;
        }),
      ]);
      if (out.sent || out.failed) console.log(`[PushAlerts] ${out.games} games, ${out.moments} moments, sent ${out.sent}, failed ${out.failed}, removed ${out.removedTokens}`);
      if (live && (live.sent || live.failed)) console.log(`[LiveActivities] ${live.games} games, sent ${live.sent}, ended ${live.ended}, failed ${live.failed}`);
      res.json({ ...out, planned: out.planned.length, liveActivities: live });
    } catch (err: any) {
      console.error("[PushAlerts] run failed", err?.message);
      res.status(500).json({ error: err?.message || "The alert run failed." });
    }
  });

  // GET /api/cron/pickem-reminder — Mondays at 08:00 and 09:00 UTC (vercel.json);
  // only the run at 09:xx London time sends, and each person gets one a week.
  app.get("/api/cron/pickem-reminder", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    try {
      const out = await runPickemReminder();
      if (out.sent || out.failed) console.log(`[PickemReminder] ${out.week}: ${out.openGames} open games, sent ${out.sent}, failed ${out.failed}, removed ${out.removedTokens}`);
      res.json({ ...out, planned: out.planned.length });
    } catch (err: any) {
      console.error("[PickemReminder] run failed", err?.message);
      res.status(500).json({ error: err?.message || "The reminder run failed." });
    }
  });

  // GET /api/admin/push/pickem-reminder?audience=everyone — who would get this
  // week's reminder right now and what it says. Sends and logs nothing.
  app.get("/api/admin/push/pickem-reminder", async (req: Request, res: Response) => {
    const userId = await requireAdmin(req, res);
    if (!userId) return;
    try {
      const a = String(req.query.audience ?? "");
      const audience = a === "admins" || a === "everyone" ? a : "everyone";
      res.json(await runPickemReminder({ dryRun: true, force: true, audience }));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "The reminder preview failed." });
    }
  });

  // POST /api/admin/push/test { game, alert? } — sends one moment from a game to
  // the calling admin's own phones, whatever their settings and however old it
  // is, and logs nothing. For checking an alert end to end on a real phone.
  app.post("/api/admin/push/test", async (req: Request, res: Response) => {
    const userId = await requireAdmin(req, res);
    if (!userId) return;
    try {
      if (!pushConfigured()) return res.status(503).json({ error: PUSH_NOT_CONFIGURED });
      const gameKey = String(req.body?.game ?? "").trim();
      const alertKey = String(req.body?.alert ?? "final").trim();
      if (!gameKey) return res.status(400).json({ error: "Say which game: { game: \"<game key>\" }." });
      if (!ALERT_BY_KEY.has(alertKey)) return res.status(400).json({ error: `No alert called ${alertKey}.` });
      const [moments] = await gameMoments({ gameKeys: [gameKey], ignoreFreshness: true });
      const alert = moments?.alerts.find((a) => a.alertKey === alertKey);
      if (!moments || !alert) return res.status(404).json({ error: `That game has no ${alertKey} moment.`, found: moments?.alerts.map((a) => a.alertKey) ?? [] });
      const { data: tokens } = await supabaseAdmin.from("push_tokens").select("token, environment, platform").eq("user_id", userId);
      if (!tokens?.length) return res.status(404).json({ error: "Your account has no phone with notifications allowed." });
      const msg = {
        title: alert.title,
        body: alert.body,
        url: alertPath(alert.alertKey, gameKey, { competitionSlug: moments.competitionSlug, playerId: alert.playerId }),
        threadId: `game-${gameKey}`,
        imageUrl: imageFor({ teamKeys: new Set<string>() } as Person, moments, alert) ?? undefined,
      };
      const results = await sendPushes(tokens.map((t: any) => ({ token: t.token, environment: t.environment, platform: t.platform, message: msg })));
      res.json({ message: msg, results: results.map((r) => ({ ok: r.ok, status: r.status, reason: r.reason })) });
    } catch (err: any) {
      console.error("[PushAlerts] test failed", err?.message);
      res.status(500).json({ error: err?.message || "The test alert failed." });
    }
  });
}
