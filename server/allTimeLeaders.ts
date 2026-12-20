/**
 * All-time leaders for a league brand (e.g. Super League Basketball, Women's side):
 * every public season of the brand at once, so a player's whole career counts.
 *
 * GET /api/leagues/:brandId/all-time?gender=Women&scope=all|league
 * POST /api/admin/all-time/rebuild { brandId } (admin): rebuild a brand's stored boards now
 *
 * Returns
 *  - `careers`: one row per player (totals over every game played) for anyone with
 *    at least MIN_CAREER_GAMES games, so the page can sort by any column and set its
 *    own minimum-games line without another request;
 *  - `records`: the best single games for each headline stat;
 *  - `seasons`: each league season's per-game leaders and best record (for the History page).
 *
 * A player is grouped across seasons by their identity group when they have one,
 * otherwise by name (the same way profiles join a career together). "Regular season"
 * leaves out cups, trophies, shields and play-offs.
 */

import type { Express, Request, Response } from "express";
import { timingSafeEqual } from "crypto";
import { supabaseAdmin } from "./supabaseServiceClient";
import { playerPath } from "../shared/seo";
import { identityKey } from "../shared/teamIdentity";

const CACHE_MS = 60 * 60 * 1000;
const MIN_CAREER_GAMES = 5;
const RECORDS_PER_STAT = 25;
const COMPS_AT_ONCE = 6;
const KNOCKOUT_NAME = /\b(cup|trophy|shield|play-?offs?|finals?)\b/i;

export const RECORD_STATS = [
  { key: "pts", column: "spoints" },
  { key: "reb", column: "sreboundstotal" },
  { key: "ast", column: "sassists" },
  { key: "stl", column: "ssteals" },
  { key: "blk", column: "sblocks" },
  { key: "tpm", column: "sthreepointersmade" },
] as const;

const STAT_COLUMNS =
  "id, player_id, full_name, firstname, familyname, team_name, game_key, league_id, created_at, sminutes, " +
  "spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sfoulspersonal, " +
  "sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted";

type Comp = { league_id: string; name: string; slug: string; season: string | null; gender: string | null };

type StatRow = Record<string, any>;

export type AllTimeCareer = {
  key: string;
  name: string;
  href: string | null;
  photo: string | null;
  teams: string[];
  first: string | null;
  last: string | null;
  seasons: number;
  gp: number;
  min: number;
  pts: number; reb: number; ast: number; stl: number; blk: number; tov: number;
  fgm: number; fga: number; tpm: number; tpa: number; ftm: number; fta: number;
};

export type AllTimeRecord = {
  key: string;
  name: string;
  href: string | null;
  value: number;
  team: string | null;
  opponent: string | null;
  date: string | null;
  competition: string;
  competitionSlug: string;
  gameKey: string;
  line: { pts: number; reb: number; ast: number; stl: number; blk: number; tpm: number };
  /** The record holder's headshot (a storage path or URL), if any profile linked to them has one. */
  photo: string | null;
};

type StatKey = (typeof RECORD_STATS)[number]["key"];

export type SeasonLeader = {
  key: string;
  name: string;
  href: string | null;
  /** The team as it was named that season ("Glasgow Rocks", not today's name). */
  team: string | null;
  /** Per game. */
  value: number;
  gp: number;
};

/** One league season (cups, trophies and play-offs left out). */
export type SeasonSummary = {
  season: string;
  competition: string;
  competitionSlug: string;
  games: number;
  /** Games needed to lead a per-game board: half the most anyone played that season, at least 5. */
  minGames: number;
  leaders: Record<StatKey, SeasonLeader[]>;
  bestRecord: { team: string; wins: number; losses: number } | null;
  /** The top of the table by win rate; empty when too few results are on file to trust it. */
  standings: Array<{ team: string; wins: number; losses: number }>;
  /** What one team put up in an average game that season. */
  perTeamGame: { pts: number; tpm: number; tpa: number; ast: number } | null;
  /** The most points anyone scored in one league game that season. */
  high: { key: string; name: string; href: string | null; value: number; team: string | null; gameKey: string; competitionSlug: string } | null;
};

export type AllTimeResponse = {
  competitions: number;
  games: number;
  /** Everyone who played at least one game (careers only lists MIN_CAREER_GAMES and up). */
  players: number;
  firstSeason: string | null;
  lastSeason: string | null;
  careers: AllTimeCareer[];
  records: Record<StatKey, AllTimeRecord[]>;
  seasons: SeasonSummary[];
  /** Team name as stored → logo, for every team with one (old names borrow today's club logo). */
  logos: Record<string, string>;
};

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function minutesOf(row: StatRow): number {
  const m = row.sminutes;
  if (!m) return 0;
  if (typeof m === "number") return m;
  const parts = String(m).split(":");
  if (parts.length === 2) return (parseInt(parts[0], 10) || 0) + (parseInt(parts[1], 10) || 0) / 60;
  return parseFloat(String(m)) || 0;
}

// Same rule as client/src/lib/gamesPlayed.ts: a row is listed for everyone on the
// sheet, so minutes decide it, unless the clock came through as 0:00 with real stats.
function played(row: StatRow): boolean {
  if (minutesOf(row) > 0) return true;
  return ["spoints", "sreboundstotal", "sassists", "ssteals", "sblocks", "sturnovers", "sfieldgoalsattempted", "sfreethrowsattempted", "sfoulspersonal"]
    .some((c) => num(row[c]) > 0);
}

function cleanName(row: StatRow): string {
  const full = String(row.full_name || "").replace(/\s+/g, " ").trim();
  const name = full || [row.firstname, row.familyname].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const parts = name.split(" ");
  if (parts.length > 1 && /^[A-Za-z]$/.test(parts[0])) parts[0] = `${parts[0].toUpperCase()}.`;
  return parts.join(" ");
}

const nameKey = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const isInitialForm = (key: string) => /^[a-z] /.test(key);
const initialSurname = (key: string) => {
  const parts = key.split(" ");
  return parts.length > 1 ? `${parts[0][0]}:${parts[parts.length - 1]}` : null;
};

function seasonLabel(comp: Comp): string | null {
  const raw = `${comp.season || ""} ${comp.name}`;
  const m = raw.match(/\b(20\d{2})\s*[-/]\s*(20)?(\d{2})\b/);
  if (m) return `${m[1]}/${m[3]}`;
  // "SLB Championship 26-27"
  const short = comp.name.match(/\b(\d{2})\s*[-/]\s*(\d{2})\s*$/);
  if (short && Number(short[2]) === (Number(short[1]) + 1) % 100) return `20${short[1]}/${short[2]}`;
  return comp.season || null;
}

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

async function statsForComp(leagueId: string): Promise<StatRow[]> {
  const rows: StatRow[] = [];
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("player_stats")
      .select(STAT_COLUMNS)
      .eq("league_id", leagueId)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data || []) as unknown as StatRow[]));
    if ((data?.length || 0) < 1000) break;
  }
  return rows;
}

const SEASON_LEADERS = 3;

// Wins and losses per team (as named in that competition) from the team box scores.
async function teamRecords(leagueId: string): Promise<Map<string, { wins: number; losses: number }>> {
  const rows: Array<{ name: string; side: string; game_key: string; tot_spoints: number | null }> = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("team_stats")
      .select("name, side, game_key, tot_spoints")
      .eq("league_id", leagueId)
      .not("game_key", "is", null)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data || []) as any[]));
    if ((data?.length || 0) < 1000) break;
  }
  const byGame = new Map<string, typeof rows>();
  for (const r of rows) byGame.set(r.game_key, [...(byGame.get(r.game_key) || []), r]);
  const out = new Map<string, { wins: number; losses: number }>();
  byGame.forEach((sides) => {
    const [a, b] = sides;
    if (sides.length !== 2 || a.tot_spoints == null || b.tot_spoints == null || a.tot_spoints === b.tot_spoints) return;
    const winner = num(a.tot_spoints) > num(b.tot_spoints) ? a : b;
    const loser = winner === a ? b : a;
    for (const [team, won] of [[winner.name, true], [loser.name, false]] as const) {
      const t = out.get(team) || { wins: 0, losses: 0 };
      if (won) t.wins += 1; else t.losses += 1;
      out.set(team, t);
    }
  });
  return out;
}

async function identityGroups(playerIds: string[]): Promise<{ byPlayer: Map<string, string>; names: Map<string, string> }> {
  const byPlayer = new Map<string, string>();
  const names = new Map<string, string>();
  for (let i = 0; i < playerIds.length; i += 300) {
    const { data, error } = await supabaseAdmin
      .from("player_identity_members")
      .select("identity_id, player_id")
      .in("player_id", playerIds.slice(i, i + 300));
    if (error) break; // table missing or unreadable: names alone still group careers
    for (const r of data || []) byPlayer.set(r.player_id, `id:${r.identity_id}`);
  }
  // The name an admin gave the person, e.g. a married name over the one most of
  // their old games were recorded under.
  const identityIds = Array.from(new Set(Array.from(byPlayer.values()).map((k) => k.slice(3))));
  for (let i = 0; i < identityIds.length; i += 300) {
    const { data, error } = await supabaseAdmin
      .from("player_identities")
      .select("id, canonical_name")
      .in("id", identityIds.slice(i, i + 300));
    if (error) break;
    for (const r of data || []) {
      const name = String(r.canonical_name || "").replace(/\s+/g, " ").trim();
      const key = nameKey(name);
      if (key.includes(" ") && !isInitialForm(key)) names.set(`id:${r.id}`, name);
    }
  }
  return { byPlayer, names };
}

const STANDINGS_SHOWN = 5;

// A logo for each team name, found by club identity so "Glasgow Rocks" borrows the
// Caledonia Gladiators logo. Logos come from teams.logo_url and from the team-logos
// bucket, where most are only stored as "<league_id>_<Team_Name>.<ext>" files (the
// same files the league and team pages read). Logos for this brand's own competitions win.
async function teamLogos(names: string[], brandLeagueIds: Set<string>): Promise<Record<string, string>> {
  const rows: Array<{ name: string; logo_url: string; league_id: string | null }> = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("teams")
      .select("name, logo_url, league_id")
      .not("logo_url", "is", null)
      .order("team_id")
      .range(from, from + 999);
    if (error) break;
    rows.push(...((data || []) as any[]));
    if ((data?.length || 0) < 1000) break;
  }
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const { data, error } = await supabaseAdmin.storage.from("team-logos").list("", { limit: 1000, offset });
    if (error || !data?.length) break;
    for (const file of data) {
      const m = file.name.match(/^([0-9a-f-]{36})_(.+)\.[a-z0-9]+$/i);
      if (!m) continue;
      rows.push({
        name: m[2].replace(/_/g, " "),
        logo_url: supabaseAdmin.storage.from("team-logos").getPublicUrl(file.name).data.publicUrl,
        league_id: m[1],
      });
    }
    if (data.length < 1000) break;
  }
  const own = new Map<string, string>();
  const any = new Map<string, string>();
  for (const r of rows) {
    const key = identityKey(r.name);
    if (!key || !r.logo_url) continue;
    if (r.league_id && brandLeagueIds.has(r.league_id) && !own.has(key)) own.set(key, r.logo_url);
    if (!any.has(key)) any.set(key, r.logo_url);
  }
  const out: Record<string, string> = {};
  for (const name of names) {
    const key = identityKey(name);
    // A women's side with no logo of its own wears the club's.
    const club = key.replace(/women$/, "");
    // A reserve side ("Sevenoaks Suns II") with no logo of its own wears the first team's.
    const reserve = name.match(/^(.+?)\s+(?:II|III)(?:\s+Women)?$/i);
    const first = reserve ? identityKey(reserve[1]) : club;
    const url = own.get(key) || any.get(key) || own.get(club) || any.get(club) || own.get(`${club}women`) || any.get(`${club}women`) ||
      (first !== club ? own.get(first) || any.get(first) : undefined);
    if (url) out[name] = url;
  }
  return out;
}

export async function buildAllTime(brandId: string, gender: string, scope: "all" | "league"): Promise<AllTimeResponse | null> {
  const { data: compRows, error } = await supabaseAdmin
    .from("competitions")
    .select("league_id, name, slug, season, gender")
    .eq("competition_id", brandId)
    .eq("is_public", true);
  if (error) throw new Error(error.message);
  let comps = (compRows || []) as Comp[];
  const genders = new Set(comps.map((c) => c.gender).filter(Boolean));
  // A brand with both men's and women's competitions needs a gender: without one
  // the board would mix them. (A brand tagged with one gender, like BCB, doesn't.)
  if (genders.size > 1 && !gender) return null;
  if (genders.size && gender) comps = comps.filter((c) => !c.gender || c.gender === gender);
  if (scope === "league") comps = comps.filter((c) => !KNOCKOUT_NAME.test(c.name));
  if (comps.length === 0) return null;
  const compById = new Map(comps.map((c) => [c.league_id, c]));

  const rows = (await inBatches(comps, COMPS_AT_ONCE, (c) => statsForComp(c.league_id))).flat().filter(played);

  // Group each row into a career: identity group first, else the player's name.
  // An initial-only name ("J. Smith") joins the one full name it can only mean.
  const { byPlayer: identity, names: identityNames } = await identityGroups(Array.from(new Set(rows.map((r) => r.player_id).filter(Boolean))));
  const fullBySurname = new Map<string, Set<string>>();
  for (const r of rows) {
    const k = nameKey(cleanName(r));
    if (!k || isInitialForm(k)) continue;
    const is = initialSurname(k);
    if (!is) continue;
    if (!fullBySurname.has(is)) fullBySurname.set(is, new Set());
    fullBySurname.get(is)!.add(k);
  }
  // A name seen under exactly one identity group joins it, so rows from before the
  // player was grouped (other seasons, other player ids) count in the same career.
  const identitiesByName = new Map<string, Set<string>>();
  for (const r of rows) {
    const id = r.player_id && identity.get(r.player_id);
    const k = nameKey(cleanName(r));
    if (!id || !k || isInitialForm(k)) continue;
    if (!identitiesByName.has(k)) identitiesByName.set(k, new Set());
    identitiesByName.get(k)!.add(id);
  }
  const groupOf = (r: StatRow): string => {
    const viaIdentity = r.player_id && identity.get(r.player_id);
    if (viaIdentity) return viaIdentity;
    const k = nameKey(cleanName(r)) || `pid:${r.player_id}`;
    const named = identitiesByName.get(k);
    if (named && named.size === 1) return Array.from(named)[0];
    if (isInitialForm(k)) {
      const options = fullBySurname.get(initialSurname(k) || "");
      if (options && options.size === 1) return `name:${Array.from(options)[0]}`;
    }
    return `name:${k}`;
  };

  type Acc = AllTimeCareer & { names: Map<string, number>; lastPlayer: { id: string; at: string; name: string } | null; teamLast: Map<string, string>; seasonSet: Set<string>; ids: Set<string> };
  const careers = new Map<string, Acc>();
  const games = new Set<string>();
  const recordRows: StatRow[] = [];

  for (const r of rows) {
    const key = groupOf(r);
    r.__key = key;
    games.add(r.game_key);
    let c = careers.get(key);
    if (!c) {
      c = {
        key, name: "", href: null, photo: null, teams: [], first: null, last: null, seasons: 0,
        gp: 0, min: 0, pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
        names: new Map(), lastPlayer: null, teamLast: new Map(), seasonSet: new Set(), ids: new Set(),
      };
      careers.set(key, c);
    }
    const name = cleanName(r);
    if (name) c.names.set(name, (c.names.get(name) || 0) + 1);
    const at = String(r.created_at || "");
    if (r.player_id && (!c.lastPlayer || at > c.lastPlayer.at)) c.lastPlayer = { id: r.player_id, at, name };
    if (r.player_id) c.ids.add(r.player_id);
    if (r.team_name) {
      const prev = c.teamLast.get(r.team_name);
      if (!prev || at > prev) c.teamLast.set(r.team_name, at);
    }
    const season = seasonLabel(compById.get(r.league_id)!);
    if (season) c.seasonSet.add(season);
    c.gp += 1;
    c.min += minutesOf(r);
    c.pts += num(r.spoints);
    c.reb += num(r.sreboundstotal);
    c.ast += num(r.sassists);
    c.stl += num(r.ssteals);
    c.blk += num(r.sblocks);
    c.tov += num(r.sturnovers);
    c.fgm += num(r.sfieldgoalsmade);
    c.fga += num(r.sfieldgoalsattempted);
    c.tpm += num(r.sthreepointersmade);
    c.tpa += num(r.sthreepointersattempted);
    c.ftm += num(r.sfreethrowsmade);
    c.fta += num(r.sfreethrowsattempted);
    recordRows.push(r);
  }

  // A career's display name: the identity group's name when it has one, else its
  // full name used most often (never an initial form when a full one exists).
  for (const c of Array.from(careers.values())) {
    const names = Array.from(c.names.entries()).sort((a, b) => {
      const ai = isInitialForm(nameKey(a[0])) ? 1 : 0;
      const bi = isInitialForm(nameKey(b[0])) ? 1 : 0;
      return ai - bi || b[1] - a[1];
    });
    c.name = identityNames.get(c.key) || names[0]?.[0] || "Unknown player";
    c.teams = Array.from(c.teamLast.entries()).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([t]) => t);
    const seasons = Array.from(c.seasonSet).sort();
    c.seasons = seasons.length;
    c.first = seasons[0] || null;
    c.last = seasons[seasons.length - 1] || null;
  }

  const keptCareers = Array.from(careers.values()).filter((c) => c.gp >= MIN_CAREER_GAMES);

  const records = {} as AllTimeResponse["records"];
  for (const stat of RECORD_STATS) {
    const sorted = recordRows
      .filter((r) => num(r[stat.column]) > 0)
      .sort((a, b) => num(b[stat.column]) - num(a[stat.column]) || String(a.created_at).localeCompare(String(b.created_at)));
    const cutoff = sorted[RECORDS_PER_STAT - 1] ? num(sorted[RECORDS_PER_STAT - 1][stat.column]) : 0;
    // Ties at the last place stay in, up to a sensible cap.
    const top = sorted.filter((r, i) => i < RECORDS_PER_STAT || (num(r[stat.column]) === cutoff && i < RECORDS_PER_STAT * 2));
    records[stat.key] = top.map((r) => {
      const comp = compById.get(r.league_id)!;
      return {
        key: r.__key,
        name: "",
        href: null,
        value: num(r[stat.column]),
        team: r.team_name || null,
        opponent: null,
        date: r.created_at ? String(r.created_at).slice(0, 10) : null,
        competition: comp.name,
        competitionSlug: comp.slug,
        gameKey: r.game_key,
        line: {
          pts: num(r.spoints), reb: num(r.sreboundstotal), ast: num(r.sassists),
          stl: num(r.ssteals), blk: num(r.sblocks), tpm: num(r.sthreepointersmade),
        },
        photo: null,
      };
    });
  }

  // ── Season by season: league competitions only ──────────────────────
  type SeasonAcc = { gp: number; teams: Map<string, number> } & Record<StatKey, number>;
  const seasonComps = new Map<string, Comp[]>();
  for (const c of comps) {
    const label = seasonLabel(c);
    if (!label || KNOCKOUT_NAME.test(c.name)) continue;
    seasonComps.set(label, [...(seasonComps.get(label) || []), c]);
  }
  const seasonPlayers = new Map<string, Map<string, SeasonAcc>>();
  const seasonGames = new Map<string, Set<string>>();
  const seasonTotals = new Map<string, { teamGames: Set<string>; pts: number; tpm: number; tpa: number; ast: number; high: StatRow | null }>();
  for (const r of recordRows) {
    const comp = compById.get(r.league_id)!;
    const label = seasonLabel(comp);
    if (!label || !seasonComps.has(label) || KNOCKOUT_NAME.test(comp.name)) continue;
    if (!seasonPlayers.has(label)) {
      seasonPlayers.set(label, new Map());
      seasonGames.set(label, new Set());
      seasonTotals.set(label, { teamGames: new Set(), pts: 0, tpm: 0, tpa: 0, ast: 0, high: null });
    }
    seasonGames.get(label)!.add(`${r.league_id}:${r.game_key}`);
    const totals = seasonTotals.get(label)!;
    totals.teamGames.add(`${r.league_id}:${r.game_key}:${r.team_name}`);
    totals.pts += num(r.spoints);
    totals.tpm += num(r.sthreepointersmade);
    totals.tpa += num(r.sthreepointersattempted);
    totals.ast += num(r.sassists);
    if (!totals.high || num(r.spoints) > num(totals.high.spoints)) totals.high = r;
    const players = seasonPlayers.get(label)!;
    let p = players.get(r.__key);
    if (!p) {
      p = { gp: 0, teams: new Map(), pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tpm: 0 };
      players.set(r.__key, p);
    }
    p.gp += 1;
    if (r.team_name) p.teams.set(r.team_name, (p.teams.get(r.team_name) || 0) + 1);
    for (const stat of RECORD_STATS) p[stat.key] += num(r[stat.column]);
  }
  const leagueRecords = new Map<string, Map<string, { wins: number; losses: number }>>();
  const leagueCompIds = Array.from(seasonComps.values()).flat().map((c) => c.league_id);
  await inBatches(leagueCompIds, COMPS_AT_ONCE, async (id) => { leagueRecords.set(id, await teamRecords(id)); });

  const seasons: SeasonSummary[] = Array.from(seasonPlayers.entries()).map(([label, players]) => {
    const compsThisSeason = seasonComps.get(label)!;
    const games = seasonGames.get(label)!;
    const main = [...compsThisSeason].sort((a, b) =>
      Array.from(games).filter((g) => g.startsWith(`${b.league_id}:`)).length - Array.from(games).filter((g) => g.startsWith(`${a.league_id}:`)).length,
    )[0];
    const most = Math.max(0, ...Array.from(players.values()).map((p) => p.gp));
    const minGames = Math.max(5, Math.ceil(most / 2));
    const qualified = Array.from(players.entries()).filter(([, p]) => p.gp >= minGames);
    const leaders = {} as SeasonSummary["leaders"];
    for (const stat of RECORD_STATS) {
      leaders[stat.key] = qualified
        .map(([key, p]) => ({ key, p, value: p[stat.key] / p.gp }))
        .filter((x) => x.value > 0)
        .sort((a, b) => b.value - a.value || b.p.gp - a.p.gp)
        .slice(0, SEASON_LEADERS)
        .map(({ key, p, value }) => ({
          key,
          name: "",
          href: null,
          team: Array.from(p.teams.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null,
          value: Math.round(value * 100) / 100,
          gp: p.gp,
        }));
    }
    const teamTotals = new Map<string, { wins: number; losses: number }>();
    for (const c of compsThisSeason) {
      leagueRecords.get(c.league_id)?.forEach((rec, team) => {
        const t = teamTotals.get(team) || { wins: 0, losses: 0 };
        teamTotals.set(team, { wins: t.wins + rec.wins, losses: t.losses + rec.losses });
      });
    }
    // Old feeds can miss a side's box score; a "best record" from a fraction of the games misleads.
    const decided = Array.from(teamTotals.values()).reduce((n, t) => n + t.wins, 0);
    const mostPlayed = Math.max(0, ...Array.from(teamTotals.values()).map((t) => t.wins + t.losses));
    const table = decided < games.size * 0.8 ? [] : Array.from(teamTotals.entries())
      .filter(([, t]) => t.wins + t.losses >= mostPlayed * 0.75)
      .sort((a, b) => b[1].wins / (b[1].wins + b[1].losses) - a[1].wins / (a[1].wins + a[1].losses) || b[1].wins - a[1].wins);
    const best = table[0];
    const totals = seasonTotals.get(label)!;
    const tg = totals.teamGames.size;
    const perGame = (n: number) => Math.round((n / tg) * 10) / 10;
    const top = totals.high && num(totals.high.spoints) > 0 ? totals.high : null;
    return {
      season: label,
      competition: main.name,
      competitionSlug: main.slug,
      games: games.size,
      minGames,
      leaders,
      bestRecord: best ? { team: best[0], wins: best[1].wins, losses: best[1].losses } : null,
      standings: table.slice(0, STANDINGS_SHOWN).map(([team, t]) => ({ team, wins: t.wins, losses: t.losses })),
      perTeamGame: tg > 0 ? { pts: perGame(totals.pts), tpm: perGame(totals.tpm), tpa: perGame(totals.tpa), ast: perGame(totals.ast) } : null,
      high: top
        ? { key: top.__key, name: "", href: null, value: num(top.spoints), team: top.team_name || null, gameKey: top.game_key, competitionSlug: compById.get(top.league_id)!.slug }
        : null,
    };
  }).sort((a, b) => b.season.localeCompare(a.season));

  // Opponents for the record games.
  const recordGameKeys = Array.from(new Set(Object.values(records).flat().map((r) => r.gameKey)));
  const fixtures = new Map<string, { home: string | null; away: string | null }>();
  const sidesByGame = new Map<string, string[]>();
  for (let i = 0; i < recordGameKeys.length; i += 200) {
    const keys = recordGameKeys.slice(i, i + 200);
    const [{ data }, { data: teamRows }] = await Promise.all([
      supabaseAdmin.from("game_schedule").select("game_key, hometeam, awayteam").in("game_key", keys),
      supabaseAdmin.from("team_stats").select("game_key, league_id, name").in("game_key", keys),
    ]);
    for (const g of data || []) fixtures.set(g.game_key, { home: g.hometeam, away: g.awayteam });
    for (const t of teamRows || []) {
      if (!t.name || !compById.has(t.league_id)) continue;
      const id = `${t.league_id}:${t.game_key}`;
      sidesByGame.set(id, [...(sidesByGame.get(id) || []), t.name]);
    }
  }

  // Profile links + photos for every player who appears anywhere in the response.
  const seasonLeaderCareers = [
    ...seasons.flatMap((x) => Object.values(x.leaders).flat()).map((l) => careers.get(l.key)!),
    ...seasons.filter((x) => x.high).map((x) => careers.get(x.high!.key)!),
  ];
  const linkIds = Array.from(new Set([...keptCareers, ...Object.values(records).flat().map((r) => careers.get(r.key)!), ...seasonLeaderCareers]
    .map((c) => (c as Acc).lastPlayer?.id).filter(Boolean) as string[]));
  const players = new Map<string, { slug: string | null; full_name: string | null; photo: string | null }>();
  for (let i = 0; i < linkIds.length; i += 300) {
    const { data } = await supabaseAdmin
      .from("players")
      .select("id, slug, full_name, photo_path_bg_removed, photo_path")
      .in("id", linkIds.slice(i, i + 300));
    for (const p of data || []) players.set(p.id, { slug: p.slug, full_name: p.full_name, photo: p.photo_path_bg_removed || p.photo_path || null });
  }
  for (const c of Array.from(careers.values())) {
    const p = c.lastPlayer && players.get(c.lastPlayer.id);
    if (!c.lastPlayer) continue;
    c.href = playerPath({ id: c.lastPlayer.id, slug: p?.slug ?? null, full_name: c.name });
    c.photo = p?.photo ?? null;
  }

  // Record holders get a face on the records board. When the profile we link to has no
  // photo, any other profile that is the same player (an older club, a merged id) will do.
  const holders = Array.from(new Set(Object.values(records).flat().map((r) => r.key)))
    .map((k) => careers.get(k)!)
    .filter((c) => !c.photo);
  const spareIds = Array.from(new Set(holders.flatMap((c) => Array.from(c.ids)).filter((id) => !players.has(id))));
  const sparePhotos = new Map<string, string>();
  for (let i = 0; i < spareIds.length; i += 300) {
    const { data } = await supabaseAdmin
      .from("players")
      .select("id, photo_path_bg_removed, photo_path")
      .in("id", spareIds.slice(i, i + 300));
    for (const p of data || []) {
      const photo = p.photo_path_bg_removed || p.photo_path;
      if (photo) sparePhotos.set(p.id, photo);
    }
  }
  for (const c of holders) {
    for (const id of Array.from(c.ids)) {
      const photo = players.get(id)?.photo || sparePhotos.get(id);
      if (photo) { c.photo = photo; break; }
    }
  }
  for (const list of Object.values(records)) {
    for (const r of list) {
      const c = careers.get(r.key)!;
      r.name = c.name;
      r.href = c.href;
      r.photo = c.photo;
      const comp = Array.from(compById.values()).find((c) => c.slug === r.competitionSlug);
      const sides = comp ? sidesByGame.get(`${comp.league_id}:${r.gameKey}`) : undefined;
      if (r.team && sides?.length === 2 && sides.includes(r.team)) r.opponent = sides.find((n) => n !== r.team) || null;
      const f = fixtures.get(r.gameKey);
      if (!r.opponent && f && r.team) r.opponent = f.home === r.team ? f.away : f.away === r.team ? f.home : null;
    }
  }

  for (const x of seasons) {
    for (const list of Object.values(x.leaders)) {
      for (const l of list) {
        const c = careers.get(l.key)!;
        l.name = c.name;
        l.href = c.href;
      }
    }
    if (x.high) {
      const c = careers.get(x.high.key)!;
      x.high.name = c.name;
      x.high.href = c.href;
    }
  }

  const teamNames = new Set<string>();
  for (const r of rows) if (r.team_name) teamNames.add(r.team_name);
  for (const x of seasons) for (const t of x.standings) teamNames.add(t.team);
  for (const list of Object.values(records)) for (const r of list) if (r.opponent) teamNames.add(r.opponent);
  const logos = await teamLogos(Array.from(teamNames), new Set(comps.map((c) => c.league_id)));

  const seasonList = comps.map(seasonLabel).filter(Boolean).sort() as string[];
  return {
    competitions: comps.length,
    games: games.size,
    players: careers.size,
    firstSeason: seasonList[0] || null,
    lastSeason: seasonList[seasonList.length - 1] || null,
    careers: keptCareers.map(({ names, lastPlayer, teamLast, seasonSet, ids, ...c }) => ({
      ...c,
      min: Math.round(c.min),
    })),
    records,
    seasons,
    logos,
  };
}

// ── Built ahead of time ──────────────────────────────────────────────────────
// A build reads every box score the brand has (22-35 s for Super League), so the
// result is stored in all_time_boards and served from there. The cron below
// rebuilds each entry once a night, away from live games; a brand nobody has opened yet is built on its
// first visit.

/** Older than this, a stored build is rebuilt by the cron (and served meanwhile). */
const STALE_MS = 18 * 60 * 60 * 1000;
/** The cron stops starting new builds after this, inside the 60 s function limit. */
const CRON_BUDGET_MS = 35 * 1000;

type Stored = { data: AllTimeResponse; builtAt: number };

const cache = new Map<string, { at: number; value: Promise<Stored | null> }>();
const building = new Map<string, Promise<Stored | null>>();

function parseKey(cacheKey: string) {
  const [brandId, gender, scope] = cacheKey.split("|");
  return { brandId, gender: gender || "", scope: (scope === "league" ? "league" : "all") as "all" | "league" };
}

async function readStored(cacheKey: string): Promise<Stored | null> {
  const { data, error } = await supabaseAdmin.from("all_time_boards").select("data, built_at").eq("cache_key", cacheKey).maybeSingle();
  if (error || !data) return null;
  return { data: data.data as AllTimeResponse, builtAt: new Date(data.built_at).getTime() };
}

/** Build one entry and store it (one build per key at a time on this instance). */
function rebuild(cacheKey: string): Promise<Stored | null> {
  const running = building.get(cacheKey);
  if (running) return running;
  const { brandId, gender, scope } = parseKey(cacheKey);
  const job = (async () => {
    const data = await buildAllTime(brandId, gender, scope);
    if (!data) {
      // Nothing to show any more (e.g. a mixed men's + women's board): drop the stored copy.
      await supabaseAdmin.from("all_time_boards").delete().eq("cache_key", cacheKey);
      cache.delete(cacheKey);
      return null;
    }
    const builtAt = Date.now();
    const { error } = await supabaseAdmin
      .from("all_time_boards")
      .upsert({ cache_key: cacheKey, data, built_at: new Date(builtAt).toISOString() });
    if (error) console.error("[AllTime] could not store", cacheKey, error.message);
    cache.set(cacheKey, { at: builtAt, value: Promise.resolve({ data, builtAt }) });
    return { data, builtAt };
  })().finally(() => building.delete(cacheKey));
  building.set(cacheKey, job);
  return job;
}

async function getAllTime(cacheKey: string): Promise<Stored | null> {
  let hit = cache.get(cacheKey);
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    hit = { at: Date.now(), value: readStored(cacheKey).then((stored) => stored ?? rebuild(cacheKey)) };
    cache.set(cacheKey, hit);
    hit.value.catch(() => cache.delete(cacheKey));
  }
  return hit.value;
}

/**
 * The pages show at most BOARD_DEPTH names a board (History: 10, then Show more
 * in tens), so only careers that reach the top BOARD_DEPTH of some board are
 * sent: each total, per-game average and percentage board at each
 * minimum-games line the page offers. Keep these lists in step with the
 * boards in client/src/components/league/AllTimeLeaders.tsx. `?full=1` sends every career.
 */
const BOARD_DEPTH = 50;
/** The minimum-games lines the History tab offers (client AllTimeLeaders MIN_GAME_OPTIONS). */
const BOARD_MIN_GAMES = [10, 25, 50, 100];
/** Its boards: totals of these, and per-game averages of the same less games and seasons. */
const TOTAL_FIELDS = ["pts", "reb", "ast", "stl", "blk", "tpm", "gp", "seasons"] as const;
const AVERAGE_FIELDS = ["pts", "reb", "ast", "stl", "blk", "tpm"] as const;
const PERCENTAGES: Array<[made: keyof AllTimeCareer, att: keyof AllTimeCareer, minAtt: number]> = [
  ["fgm", "fga", 100], ["fgm", "fga", 250], ["tpm", "tpa", 100], ["ftm", "fta", 100],
];

function forBoards(data: AllTimeResponse): AllTimeResponse {
  const careers = data.careers;
  if (careers.length <= BOARD_DEPTH) return data;
  const keep = new Set<AllTimeCareer>();
  const top = (pool: AllTimeCareer[], value: (c: AllTimeCareer) => number) =>
    pool
      .map((c) => ({ c, v: value(c) }))
      .filter((r) => Number.isFinite(r.v) && r.v > 0)
      .sort((a, b) => b.v - a.v || b.c.gp - a.c.gp)
      .slice(0, BOARD_DEPTH)
      .forEach((r) => keep.add(r.c));
  for (const f of TOTAL_FIELDS) top(careers, (c) => Number(c[f]) || 0);
  for (const m of BOARD_MIN_GAMES) {
    const pool = careers.filter((c) => c.gp >= m);
    for (const f of AVERAGE_FIELDS) top(pool, (c) => (Number(c[f]) || 0) / c.gp);
    for (const [made, att, minAtt] of PERCENTAGES) {
      top(pool.filter((c) => (Number(c[att]) || 0) >= minAtt), (c) => (Number(c[made]) || 0) / (Number(c[att]) || 1));
    }
  }
  return { ...data, careers: careers.filter((c) => keep.has(c)) };
}

/** Only the genders competitions use, so a made-up value can't store a board of its own. */
function normaliseGender(value: unknown): string {
  const g = String(value || "").trim().toLowerCase();
  return g === "men" ? "Men" : g === "women" ? "Women" : "";
}

/** Rebuild every stored board of these brands, oldest first, stopping new builds after budgetMs. */
async function rebuildBrands(brandIds: string[], budgetMs: number): Promise<Array<{ key: string; ok: boolean }>> {
  const started = Date.now();
  for (const key of Array.from(cache.keys())) {
    if (brandIds.some((b) => key.startsWith(`${b}|`))) cache.delete(key);
  }
  const keys: string[] = [];
  for (const b of brandIds) {
    const { data } = await supabaseAdmin.from("all_time_boards").select("cache_key").like("cache_key", `${b}|%`).order("built_at", { ascending: true });
    for (const r of data ?? []) keys.push(r.cache_key);
  }
  const done: Array<{ key: string; ok: boolean }> = [];
  for (const key of keys) {
    if (Date.now() - started > budgetMs) break;
    const ok = await rebuild(key).then((r) => !!r).catch((err) => {
      console.error("[AllTime] rebuild failed", key, err?.message);
      return false;
    });
    done.push({ key, ok });
  }
  return done;
}

/**
 * After an admin links or unlinks players: rebuild the stored boards of every brand
 * those players have played in. Waits up to timeoutMs so the admin's next look shows
 * the change; anything slower carries on, and the nightly run catches what's left.
 */
export async function refreshAllTimeForPlayers(playerIds: string[], timeoutMs = 20_000): Promise<void> {
  const ids = Array.from(new Set(playerIds.filter(Boolean)));
  if (ids.length === 0) return;
  try {
    const leagueIds = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabaseAdmin.from("players").select("league_id").in("id", ids.slice(i, i + 200));
      for (const p of data || []) if (p.league_id) leagueIds.add(p.league_id);
    }
    if (leagueIds.size === 0) return;
    const { data: comps } = await supabaseAdmin.from("competitions").select("competition_id").in("league_id", Array.from(leagueIds));
    const brandIds = Array.from(new Set((comps || []).map((c: any) => c.competition_id).filter(Boolean))) as string[];
    if (brandIds.length === 0) return;
    const job = rebuildBrands(brandIds, timeoutMs);
    job.catch((err) => console.warn("[AllTime] rebuild after identity change failed", err?.message));
    await Promise.race([job, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
  } catch (err: any) {
    console.warn("[AllTime] rebuild after identity change failed", err?.message);
  }
}

function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Deps = { requireAdmin: (req: Request, res: Response) => Promise<string | null> };

export function registerAllTimeLeaderRoutes(app: Express, { requireAdmin }: Deps) {
  app.get("/api/leagues/:brandId/all-time", async (req: Request, res: Response) => {
    const brandId = String(req.params.brandId || "");
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) return res.status(400).json({ error: "Unknown league" });
    const gender = normaliseGender(req.query.gender);
    const scope = req.query.scope === "league" ? "league" : "all";
    const cacheKey = `${brandId}|${gender}|${scope}`;
    try {
      const stored = await getAllTime(cacheKey);
      if (!stored) return res.status(404).json({ error: "No public competitions" });
      res.setHeader("Cache-Control", "public, max-age=600, s-maxage=3600, stale-while-revalidate=86400");
      res.json(req.query.full === "1" ? stored.data : forBoards(stored.data));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Could not load all-time leaders" });
    }
  });

  // GET /api/cron/all-time — every ten minutes from 1am to 5am UTC, rebuild the stalest stored boards.
  // Vercel sends CRON_SECRET as a bearer token.
  app.get("/api/cron/all-time", async (req: Request, res: Response) => {
    if (!process.env.CRON_SECRET) return res.status(503).json({ error: "CRON_SECRET isn't set." });
    if (!cronAuthorised(req)) return res.status(401).json({ error: "Unauthorised" });
    const started = Date.now();
    const { data, error } = await supabaseAdmin
      .from("all_time_boards")
      .select("cache_key, built_at")
      .lt("built_at", new Date(started - STALE_MS).toISOString())
      .order("built_at", { ascending: true })
      .limit(20);
    if (error) return res.status(500).json({ error: error.message });
    const rebuilt: Array<{ key: string; ms: number; ok: boolean }> = [];
    for (const row of data ?? []) {
      if (Date.now() - started > CRON_BUDGET_MS) break;
      const t = Date.now();
      const ok = await rebuild(row.cache_key).then((r) => !!r).catch((err) => {
        console.error("[AllTime] rebuild failed", row.cache_key, err?.message);
        return false;
      });
      rebuilt.push({ key: row.cache_key, ms: Date.now() - t, ok });
    }
    res.json({ stale: data?.length ?? 0, rebuilt });
  });

  // POST /api/admin/all-time/rebuild { brandId } — rebuild a brand's boards now, e.g. after merging players by hand.
  app.post("/api/admin/all-time/rebuild", async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const brandId = typeof req.body?.brandId === "string" ? req.body.brandId : "";
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) return res.status(400).json({ error: "Give the league's brandId." });
    try {
      res.json({ rebuilt: await rebuildBrands([brandId], 50 * 1000) });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || "Couldn't rebuild the all-time boards." });
    }
  });
}
