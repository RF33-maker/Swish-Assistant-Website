import { z } from "zod";
import type { AskCard, AskEvent, AskNavButton, AskScope, AskSurface } from "@shared/askSwish";
import { gamePath, playerPath, teamPath } from "@shared/seo";
import { shotZone, type ShotZoneKey } from "@shared/shotZones";
import { clubDisplayName } from "@shared/teamIdentity";
import * as d from "./data";
import { toStatLine, type FormGame, type TeamStatLine } from "@shared/teamForm";
import {
  compareSpells, currentRun, describeRun, pairTeamGames, resultOf, runsOf, shiftSentence, sliceOf, spellBefore,
  type SpellRange,
} from "@shared/teamSpells";

/**
 * Ask Swish — the tools the model can call.
 *
 * Each tool returns a compact text block for the model and, where the answer
 * is naturally a table, pushes a card to the browser straight away (so the
 * user sees the standings before the model has finished writing about them).
 * Tools also collect navigation buttons for the entities they touched.
 *
 * Inputs are validated with zod before anything runs; the JSON schema the
 * model sees is written by hand beside it so the two stay in step.
 */

export interface ToolContext {
  scope: AskScope;
  surface: AskSurface;
  emit: (event: AskEvent) => void;
  nav: AskNavButton[];
  followUps: string[] | null;
  /** Names of tools run this turn, for the deterministic follow-up fallback. */
  ran: string[];
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  schema: z.ZodTypeAny;
  /**
   * Only offered when the panel is mounted on these surfaces. The play-by-play
   * feed is free everywhere (get_play_by_play has a feed-only version for the
   * site and app); scoring runs, clutch breakdowns and lineups are Coaches Hub
   * only, and elsewhere the system prompt calls them Swish+'s advanced
   * metrics breakdown.
   */
  surfaces?: AskSurface[];
  run: (input: any, ctx: ToolContext) => Promise<string>;
}

const card = (ctx: ToolContext, c: AskCard) => ctx.emit({ type: "card", card: c });
const status = (ctx: ToolContext, text: string) => ctx.emit({ type: "status", text });

function addNav(ctx: ToolContext, button: AskNavButton | null) {
  if (!button || ctx.nav.some((b) => b.href === button.href)) return;
  if (ctx.nav.length < 4) ctx.nav.push(button);
}

/** Which competition a tool should look at: the named one, else the page's. */
async function resolveLeague(ctx: ToolContext, league?: string | null): Promise<d.Competition> {
  if (league) {
    const c = await d.findCompetition(league);
    if (c) return c;
    throw new Error(`No competition matches "${league}". Call search_entities to see what exists.`);
  }
  const c = await d.competitionById(ctx.scope.leagueId);
  if (c) return c;
  throw new Error("No competition in scope. Ask the user which competition they mean, or call search_entities.");
}

const leagueNav = (c: d.Competition): AskNavButton | null =>
  c.slug ? { label: c.name, href: `/league/${c.slug}`, kind: "competition" } : null;

// ---------- past seasons ----------

/** The two inputs every tool that can look back through a league's seasons takes. */
const HISTORY_PROPS = {
  seasons: { type: "string", enum: ["current", "all"], description: "\"all\" covers every season of the league on the site, for all-time questions (records, 'ever', 'in history', 'all-time', careers). Default: the one season named in league, or in scope." },
  former_names: { type: "boolean", description: "With seasons \"all\": also count seasons the league played under a former name (default true; e.g. today's NBL Division One was NBL Division Two until 2024-25). false keeps only the seasons under the name asked about." },
};
const HISTORY_SCHEMA = { seasons: z.enum(["current", "all"]).optional(), former_names: z.boolean().optional() };

/** What a question covers: one season (the default), or every season of the league. */
interface Coverage {
  comp: d.Competition;
  ids: string[];
  allTime: boolean;
  /** "NBL Division Two, 2017-18 to 2024-25", or the competition's name for one season. */
  title: string;
  /** For all-time answers: the seasons covered and any former/later names, for the model to pass on. */
  note: string;
  /** league_id → "2019-20" (season label, plus the league's name at the time when that changed). */
  tag: (leagueId: string) => string;
  /** league_id → the slug its games are linked under. */
  slugOf: (leagueId: string) => string | null;
}

async function coverage(ctx: ToolContext, league: string | undefined, seasons: "current" | "all" | undefined, formerNames: boolean | undefined): Promise<Coverage> {
  const comp = await resolveLeague(ctx, league);
  const comps = await d.visibleCompetitions();
  const byId = new Map(comps.map((c) => [c.league_id, c]));
  const slugOf = (id: string) => { const c = byId.get(id); return c?.slug ?? (c?.parent_league_id ? byId.get(c.parent_league_id)?.slug ?? null : null); };
  if (seasons !== "all") {
    return { comp, ids: await d.leagueFamily(comp.league_id), allTime: false, title: comp.name, note: "", tag: () => d.seasonLabel(comp), slugOf };
  }
  const span = await d.seasonSpan(comp, { formerNames });
  const ids = Array.from(new Set((await Promise.all(span.seasons.map((s) => d.leagueFamily(s.league_id)))).flat()));
  const tags = await d.seasonTags(span);
  const first = span.seasons[0], last = span.seasons[span.seasons.length - 1];
  const range = span.seasons.length > 1 ? `${d.seasonLabel(first)} to ${d.seasonLabel(last)}` : d.seasonLabel(first);
  return { comp, ids, allTime: true, title: `${span.parts.map((p) => p.name).join(" / ")}, ${range}`, note: d.describeSpan(span), tag: (id) => tags.get(id) ?? "", slugOf };
}

/** A person (or club) summed over many games, remembering the names, teams and seasons behind it. */
type Pile = Totals & { name: string; team: string; player_id: string | null; teams: Map<string, number>; leagues: Set<string>; latest: string };

function pile<T extends { game_date: string | null; league_id: string }>(rows: T[], keyOf: (r: T) => string, who: (r: T) => { name: string; team: string; player_id: string | null }): Map<string, Pile> {
  const out = new Map<string, Pile>();
  for (const r of rows) {
    const key = keyOf(r);
    const w = who(r);
    let t = out.get(key);
    if (!t) { t = { ...zeroTotals(), ...w, teams: new Map(), leagues: new Set(), latest: "" }; out.set(key, t); }
    const date = r.game_date ?? "";
    if (date > t.latest) { t.latest = date; t.name = w.name; t.team = w.team; t.player_id = w.player_id ?? t.player_id; }
    t.games++;
    t.min += d.minutesOf((r as { min?: string | null }).min ?? null);
    t.teams.set(w.team, (t.teams.get(w.team) ?? 0) + 1);
    t.leagues.add(r.league_id);
    const row = r as unknown as Partial<Record<TotalKey, number | null>>;
    for (const k of TOTAL_KEYS) t[k] += row[k] ?? 0;
  }
  return out;
}

/** "Ipswich, Greenwich Titans" — a pile's clubs, most games first, one name per club ("Sheffield Arrows Senior Men I" is Sheffield Arrows). */
const teamsOf = (t: Pile, n = 2) => {
  const clubs = new Map<string, { name: string; games: number }>();
  for (const [name, games] of Array.from(t.teams.entries())) {
    const k = d.teamClubKey(name);
    const c = clubs.get(k) ?? { name: clubDisplayName(name), games: 0 };
    c.games += games;
    clubs.set(k, c);
  }
  const list = Array.from(clubs.values()).sort((a, b) => b.games - a.games);
  return list.slice(0, n).map((c) => c.name).join(", ") + (list.length > n ? ` +${list.length - n}` : "");
};

// ---------- stat catalogue for leaders / records ----------

type Agg = { label: string; unit: string; lower?: boolean; needs?: "fga" | "tpa" | "fta" };

const PLAYER_TRAD: Record<string, { col: keyof d.PlayerGame } & Agg> = {
  pts: { col: "pts", label: "Points", unit: "PPG" },
  reb: { col: "reb", label: "Rebounds", unit: "RPG" },
  oreb: { col: "oreb", label: "Offensive rebounds", unit: "ORPG" },
  dreb: { col: "dreb", label: "Defensive rebounds", unit: "DRPG" },
  ast: { col: "ast", label: "Assists", unit: "APG" },
  stl: { col: "stl", label: "Steals", unit: "SPG" },
  blk: { col: "blk", label: "Blocks", unit: "BPG" },
  tov: { col: "tov", label: "Turnovers", unit: "TPG", lower: true },
  tpm: { col: "tpm", label: "3-pointers made", unit: "3PM/G" },
  fgm: { col: "fgm", label: "Field goals made", unit: "FGM/G" },
  ftm: { col: "ftm", label: "Free throws made", unit: "FTM/G" },
  plus_minus: { col: "plus_minus", label: "Plus/minus", unit: "+/-" },
  pitp: { col: "pitp", label: "Points in the paint", unit: "PITP/G" },
  fastbreak_pts: { col: "fastbreak_pts", label: "Fast-break points", unit: "FB/G" },
  second_chance_pts: { col: "second_chance_pts", label: "Second-chance points", unit: "2C/G" },
  pf: { col: "pf", label: "Fouls", unit: "PF/G", lower: true },
};
/** Season figures from summed box scores (the formulas in shared/seasonRates.ts), never an average of game percentages. */
const PLAYER_PCT: Record<string, Agg & { calc: (t: Totals, team?: boolean) => number | null }> = {
  fg_pct: { label: "Field-goal %", unit: "FG%", needs: "fga", calc: (t) => (t.fga ? (t.fgm / t.fga) * 100 : null) },
  tp_pct: { label: "3-point %", unit: "3P%", needs: "tpa", calc: (t) => (t.tpa ? (t.tpm / t.tpa) * 100 : null) },
  ft_pct: { label: "Free-throw %", unit: "FT%", needs: "fta", calc: (t) => (t.fta ? (t.ftm / t.fta) * 100 : null) },
  efg_pct: { label: "Effective FG%", unit: "eFG%", needs: "fga", calc: (t) => (t.fga ? ((t.fgm + 0.5 * t.tpm) / t.fga) * 100 : null) },
  ts_pct: { label: "True shooting %", unit: "TS%", needs: "fga", calc: (t) => { const tsa = t.fga + 0.44 * t.fta; return tsa ? (t.pts / (2 * tsa)) * 100 : null; } },
  three_point_rate: { label: "3-point rate", unit: "3PAr", needs: "fga", calc: (t) => (t.fga ? (t.tpa / t.fga) * 100 : null) },
  // A team's turnovers are out of its possessions; a player's are out of the plays they finished.
  tov_pct: { label: "Turnover %", unit: "TOV%", needs: "fga", lower: true, calc: (t, team) => {
    const plays = team ? t.fga + 0.4 * t.fta - t.oreb + t.tov : t.fga + 0.44 * t.fta + t.ast + t.tov;
    return plays > 0 ? (t.tov / plays) * 100 : null;
  } },
  min: { label: "Minutes", unit: "MPG", calc: (t) => t.min },
};
const PLAYER_ADV: Record<string, { col: keyof d.AdvancedGame } & Agg> = {
  off_rating: { col: "off_rating", label: "Offensive rating", unit: "ORtg" },
  def_rating: { col: "def_rating", label: "Defensive rating", unit: "DRtg", lower: true },
  net_rating: { col: "net_rating", label: "Net rating", unit: "Net" },
  usage_pct: { col: "usage_percent", label: "Usage %", unit: "USG%" },
  pie: { col: "pie", label: "Player impact estimate", unit: "PIE" },
  ast_pct: { col: "ast_percent", label: "Assist %", unit: "AST%" },
  reb_pct: { col: "reb_percent", label: "Rebound %", unit: "REB%" },
};
const TEAM_TRAD: Record<string, { col: keyof d.TeamGame } & Agg> = {
  pts: { col: "pts", label: "Points", unit: "PPG" }, reb: { col: "reb", label: "Rebounds", unit: "RPG" }, oreb: { col: "oreb", label: "Offensive rebounds", unit: "ORPG" },
  ast: { col: "ast", label: "Assists", unit: "APG" }, stl: { col: "stl", label: "Steals", unit: "SPG" }, blk: { col: "blk", label: "Blocks", unit: "BPG" },
  tov: { col: "tov", label: "Turnovers", unit: "TPG", lower: true }, tpm: { col: "tpm", label: "3-pointers made", unit: "3PM/G" },
  pitp: { col: "pitp", label: "Points in the paint", unit: "PITP/G" }, fastbreak_pts: { col: "fastbreak_pts", label: "Fast-break points", unit: "FB/G" },
  second_chance_pts: { col: "second_chance_pts", label: "Second-chance points", unit: "2C/G" }, pts_off_turnovers: { col: "pts_off_turnovers", label: "Points off turnovers", unit: "POT/G" },
  bench_pts: { col: "bench_pts", label: "Bench points", unit: "BP/G" }, pf: { col: "pf", label: "Fouls", unit: "PF/G", lower: true },
};
const TEAM_ADV: Record<string, { col: keyof d.AdvancedGame } & Agg> = {
  off_rating: { col: "off_rating", label: "Offensive rating", unit: "ORtg" }, def_rating: { col: "def_rating", label: "Defensive rating", unit: "DRtg", lower: true },
  net_rating: { col: "net_rating", label: "Net rating", unit: "Net" }, pace: { col: "pace", label: "Pace", unit: "poss/40" },
  efg_pct: { col: "efg_percent", label: "Effective FG%", unit: "eFG%" }, ts_pct: { col: "ts_percent", label: "True shooting %", unit: "TS%" },
  tov_pct: { col: "tov_percent", label: "Turnover %", unit: "TOV%", lower: true }, oreb_pct: { col: "oreb_percent", label: "Offensive rebound %", unit: "OREB%" },
  dreb_pct: { col: "dreb_percent", label: "Defensive rebound %", unit: "DREB%" }, reb_pct: { col: "reb_percent", label: "Rebound %", unit: "REB%" },
  ast_pct: { col: "ast_percent", label: "Assist %", unit: "AST%" }, three_point_rate: { col: "three_point_rate", label: "3-point rate", unit: "3PAr" },
  ft_rate: { col: "ft_rate", label: "Free-throw rate", unit: "FTr" }, opp_efg_pct: { col: "opp_efg_percent", label: "Opponent eFG%", unit: "opp eFG%", lower: true },
  pie: { col: "pie", label: "Team PIE", unit: "PIE" },
};
const STAT_KEYS = Array.from(new Set([...Object.keys(PLAYER_TRAD), ...Object.keys(PLAYER_PCT), ...Object.keys(PLAYER_ADV), ...Object.keys(TEAM_TRAD), ...Object.keys(TEAM_ADV), "pts_allowed", "point_diff"]));

const TOTAL_KEYS = ["pts", "reb", "oreb", "dreb", "ast", "stl", "blk", "tov", "pf", "fgm", "fga", "tpm", "tpa", "ftm", "fta", "plus_minus", "pitp", "fastbreak_pts", "second_chance_pts", "pts_off_turnovers", "bench_pts"] as const;
type TotalKey = (typeof TOTAL_KEYS)[number];
type Totals = Record<TotalKey, number> & { games: number; min: number };

function zeroTotals(): Totals {
  const t = { games: 0, min: 0 } as Totals;
  for (const k of TOTAL_KEYS) t[k] = 0;
  return t;
}

function totalsByPlayer(games: d.PlayerGame[]): Map<string, Totals & { name: string; team: string; player_id: string | null }> {
  const out = new Map<string, Totals & { name: string; team: string; player_id: string | null }>();
  for (const g of games) {
    const key = g.player_id ?? `${g.player_name}|${g.team_name}`;
    let t = out.get(key);
    if (!t) { t = { ...zeroTotals(), name: g.player_name, team: g.team_name, player_id: g.player_id }; out.set(key, t); }
    t.games++;
    t.min += d.minutesOf(g.min);
    const row = g as unknown as Partial<Record<TotalKey, number | null>>;
    for (const k of TOTAL_KEYS) t[k] += row[k] ?? 0;
  }
  return out;
}

function totalsByTeam(games: d.TeamGame[]): Map<string, Totals & { name: string; pa: number }> {
  const out = new Map<string, Totals & { name: string; pa: number }>();
  for (const g of games) {
    let t = out.get(g.team_name);
    if (!t) { t = { ...zeroTotals(), name: g.team_name, pa: 0 }; out.set(g.team_name, t); }
    t.games++;
    const row = g as unknown as Partial<Record<TotalKey, number | null>>;
    for (const k of TOTAL_KEYS) t[k] += row[k] ?? 0;
  }
  return out;
}

/** Points allowed per team from the results (the team-log view has no opponent score). */
function pointsAllowed(results: d.ResultRow[]): Map<string, { games: number; pa: number; pf: number }> {
  const out = new Map<string, { games: number; pa: number; pf: number }>();
  const add = (team: string, pf: number, pa: number) => {
    const r = out.get(team) ?? { games: 0, pa: 0, pf: 0 };
    r.games++; r.pa += pa; r.pf += pf; out.set(team, r);
  };
  for (const g of results) { add(g.home_team, g.home_score, g.away_score); add(g.away_team, g.away_score, g.home_score); }
  return out;
}

const minGamesDefault = (maxGames: number) => Math.max(1, Math.round(maxGames * 0.5));

// ---------- the tools ----------

export const searchEntities: ToolDef = {
  name: "search_entities",
  description: "Find competitions, teams or players by name when the user names something not in scope, or asks about a league other than the one in view. Returns ids and the competition each belongs to. Use before other tools when you are not sure which competition a name belongs to.",
  input_schema: { type: "object", properties: { query: { type: "string", description: "Name or part of a name" }, kind: { type: "string", enum: ["any", "competition", "team", "player"] } }, required: ["query"] },
  schema: z.object({ query: z.string().min(1), kind: z.enum(["any", "competition", "team", "player"]).optional() }),
  async run({ query, kind = "any" }, ctx) {
    status(ctx, `Searching for "${query}"…`);
    const out: string[] = [];
    const comps = await d.visibleCompetitions();
    const byId = new Map(comps.map((c) => [c.league_id, c.name]));
    if (kind === "any" || kind === "competition") {
      const q = query.toLowerCase();
      const hits = comps.filter((c) => c.name.toLowerCase().includes(q) || (c.slug ?? "").includes(q))
        .sort((a, b) => (d.seasonStart(b) ?? 0) - (d.seasonStart(a) ?? 0)).slice(0, 10);
      const best = await d.findCompetition(query);
      if (best && !hits.includes(best)) hits.unshift(best);
      if (hits.length) {
        out.push("Competitions:\n" + hits.map((c) => `- ${c.name} (league_id ${c.league_id}${c.season ? `, ${c.season}` : ""})`).join("\n"));
        // The leagues behind those hits, with every season held and any change of name.
        const seen = new Set<string>();
        const lines: string[] = [];
        for (const h of hits) {
          const span = await d.seasonSpan(h);
          if (seen.has(span.asked.key) || lines.length >= 3) continue;
          seen.add(span.asked.key);
          if (span.seasons.length > 1 || span.renamedTo) lines.push(`- ${span.asked.name}: ${d.describeSpan(span)}`);
        }
        if (lines.length) out.push(`Past seasons (name one season as league, e.g. "${hits[0].name}", or use seasons "all" for all-time):\n${lines.join("\n")}`);
      }
    }
    if (kind === "any" || kind === "team") {
      const ids = comps.map((c) => c.league_id);
      const { data } = await (await import("../supabaseServiceClient")).supabaseAdmin
        .from("teams").select("team_id, name, league_id").in("league_id", ids).ilike("name", `%${query}%`).limit(12);
      if (data?.length) out.push("Teams:\n" + data.map((t: any) => `- ${t.name} — ${byId.get(t.league_id) ?? "?"} (league_id ${t.league_id})`).join("\n"));
    }
    if (kind === "any" || kind === "player") {
      const players = await d.findPlayers(query, comps.map((c) => c.league_id));
      if (players.length) out.push("Players:\n" + players.slice(0, 12).map((p) => `- ${p.full_name} — ${p.team_name ?? "?"}, ${byId.get(p.league_id ?? "") ?? "?"} (league_id ${p.league_id})`).join("\n"));
    }
    return out.length ? out.join("\n\n") : `Nothing matched "${query}".`;
  },
};

export const getStandings: ToolDef = {
  name: "get_standings",
  description: "League table for a competition: wins, losses, points for/against, last five and streak. Use for standings, who is top, records, form.",
  input_schema: { type: "object", properties: { league: { type: "string", description: "Competition name, slug or league_id. Omit to use the competition in scope." }, limit: { type: "integer" } } },
  schema: z.object({ league: z.string().optional(), limit: z.number().int().positive().max(40).optional() }),
  async run({ league, limit }, ctx) {
    const comp = await resolveLeague(ctx, league);
    status(ctx, `Pulling ${comp.name} standings…`);
    const rows = d.computeStandings(await d.finalResults(await d.leagueFamily(comp.league_id)));
    if (!rows.length) return `${comp.name} has no completed games yet.`;
    const shown = rows.slice(0, limit ?? rows.length);
    card(ctx, {
      kind: "standings", title: `${comp.name} standings`,
      rows: shown.map((r, i) => ({ rank: i + 1, team: r.team, wins: r.wins, losses: r.losses, pct: `${Math.round((r.wins / Math.max(1, r.wins + r.losses)) * 100)}%`, pf: r.pf, pa: r.pa, last5: r.last5 })),
    });
    addNav(ctx, leagueNav(comp));
    return `${comp.name} standings (${rows.length} teams):\n` + shown.map((r, i) =>
      `${i + 1}. ${r.team} ${r.wins}-${r.losses}, PF ${d.fmt1(r.pf / Math.max(1, r.wins + r.losses))}/g PA ${d.fmt1(r.pa / Math.max(1, r.wins + r.losses))}/g, last5 ${r.last5 || "-"}, streak ${r.streak || "-"}`).join("\n");
  },
};

/**
 * get_leaders across every season of a league: career rankings (a person's
 * seasons summed) or the best single seasons ever. Traditional and shooting
 * stats only — the advanced figures are per-season views.
 */
async function leadersAllTime(input: any, ctx: ToolContext): Promise<string> {
  const cov = await coverage(ctx, input.league, "all", input.former_names);
  const scope: "players" | "teams" = input.scope ?? "players";
  const group: "career" | "season" = input.group ?? "career";
  const per: "game" | "total" = input.per ?? "game";
  const limit = input.limit ?? 10;
  const head = `All-time, ${cov.title}. ${cov.note}\n`;
  status(ctx, `Going through every season of ${cov.title.split(",")[0]}…`);
  const pctDef = PLAYER_PCT[input.stat];
  const lowerFirst = (PLAYER_TRAD[input.stat] ?? TEAM_TRAD[input.stat] ?? pctDef)?.lower ?? false;

  /** Qualifier and value for a pile, the same way the one-season ranking works. */
  const rank = (list: Pile[], col: TotalKey | null, minGames: (t: Pile) => number) => {
    const minAtt = input.min_attempts_per_game ?? (pctDef?.needs === "fga" ? 4 : pctDef?.needs ? 1.5 : 0);
    return list
      .filter((t) => t.games >= minGames(t) && (!pctDef?.needs || t[pctDef.needs] / t.games >= minAtt))
      .map((t) => ({ t, v: pctDef ? (input.stat === "min" ? t.min / t.games : pctDef.calc(t, scope === "teams")) : col ? (per === "total" ? t[col] : t[col] / t.games) : null }))
      .filter((x): x is { t: Pile; v: number } => x.v != null && Number.isFinite(x.v))
      .sort((a, b) => (lowerFirst ? a.v - b.v : b.v - a.v))
      .slice(0, limit);
  };
  /** Per-season qualifier: half the games of the busiest in that season, as on a season leaderboard. */
  const seasonMin = (list: Pile[]) => {
    const most = new Map<string, number>();
    for (const t of list) for (const l of Array.from(t.leagues)) most.set(l, Math.max(most.get(l) ?? 0, t.games));
    return (t: Pile) => input.min_games ?? minGamesDefault(most.get(Array.from(t.leagues)[0]) ?? t.games);
  };
  const fmtV = (v: number) => (pctDef && input.stat !== "min" ? `${v.toFixed(1)}%` : per === "total" && !pctDef ? String(Math.round(v)) : d.fmt1(v));

  if (scope === "players") {
    const def = PLAYER_TRAD[input.stat] ?? pctDef;
    if (!def) return `"${input.stat}" is only ranked one season at a time (advanced figures are per season). Ask for one season, or use one of: ${[...Object.keys(PLAYER_TRAD), ...Object.keys(PLAYER_PCT)].join(", ")}.`;
    const games = await d.playerGamesAcross(cov.ids, { team: input.team });
    if (!games.length) return `${head}No box scores in these seasons.`;
    const person = d.personGrouper(games, group === "career" ? await d.identityOf(games.map((g) => g.player_id ?? "")) : new Map());
    const piles = Array.from(pile(games, (g) => (group === "career" ? person(g) : `${person(g)}#${g.league_id}`), (g) => ({ name: g.player_name, team: g.team_name, player_id: g.player_id })).values());
    const col = PLAYER_TRAD[input.stat]?.col as TotalKey | undefined;
    const most = Math.max(0, ...piles.map((t) => t.games));
    const careerMin = input.min_games ?? (per === "total" && !pctDef ? 1 : Math.min(30, minGamesDefault(most)));
    const ranked = rank(piles, col ?? null, group === "career" ? () => careerMin : per === "total" && !pctDef ? () => input.min_games ?? 1 : seasonMin(piles));
    if (!ranked.length) return `${head}No qualifying players.`;
    const what = group === "career" ? (per === "total" && !pctDef ? "career totals" : "career per game") : (per === "total" && !pctDef ? "best single seasons (totals)" : "best single seasons (per game)");
    const qual = group === "career" ? (careerMin > 1 ? `min ${careerMin} career games` : "") : per === "total" && !pctDef ? "" : "min half the games of the busiest player that season";
    card(ctx, {
      kind: "leaderboard", title: `${def.label} — ${what}, ${cov.title}`, unit: pctDef ? def.unit : per === "total" ? "total" : def.unit,
      rows: ranked.map((x, i) => ({
        rank: i + 1, name: x.t.name,
        sub: group === "career" ? `${teamsOf(x.t)} · ${x.t.leagues.size} season${x.t.leagues.size === 1 ? "" : "s"} · ${x.t.games} GP` : `${clubDisplayName(x.t.team)} · ${cov.tag(Array.from(x.t.leagues)[0])} · ${x.t.games} GP`,
        value: fmtV(x.v),
      })),
    });
    const top = ranked[0].t;
    if (top.player_id) addNav(ctx, { label: top.name, href: playerPath({ full_name: top.name, id: top.player_id }) ?? "", kind: "player" });
    return `${head}${def.label}, ${what}${qual ? `, ${qual}` : ""}${input.team ? `, ${input.team} only` : ""}. ${group === "career" ? "A player's seasons are joined by linked player records or identical full name." : ""}\n` +
      ranked.map((x, i) => `${i + 1}. ${x.t.name} (${group === "career" ? teamsOf(x.t, 3) : `${clubDisplayName(x.t.team)}, ${cov.tag(Array.from(x.t.leagues)[0])}`}) ${fmtV(x.v)} — ${x.t.games} GP${group === "career" ? ` over ${x.t.leagues.size} season${x.t.leagues.size === 1 ? "" : "s"}` : ""}, ${x.t.pts} pts (${d.fmt1(x.t.pts / x.t.games)} ppg), ${d.fmt1(x.t.reb / x.t.games)} rpg, ${d.fmt1(x.t.ast / x.t.games)} apg`).join("\n");
  }

  // teams: a club's seasons are joined by its club key, so renamed sides stay together.
  const clubKey = (name: string, leagueId: string) => (group === "career" ? d.teamClubKey(name) : `${d.teamClubKey(name)}#${leagueId}`);
  if (input.stat === "pts_allowed" || input.stat === "point_diff") {
    const results = await d.finalResults(cov.ids, 20000);
    const by = new Map<string, { name: string; latest: string; leagues: Set<string>; games: number; pf: number; pa: number }>();
    const add = (team: string, leagueId: string, date: string, pf: number, pa: number) => {
      const k = clubKey(team, leagueId);
      const e = by.get(k) ?? { name: team, latest: "", leagues: new Set<string>(), games: 0, pf: 0, pa: 0 };
      if (date > e.latest) { e.latest = date; e.name = team; }
      e.games++; e.pf += pf; e.pa += pa; e.leagues.add(leagueId); by.set(k, e);
    };
    for (const g of results) { add(g.home_team, g.league_id, g.match_time ?? "", g.home_score, g.away_score); add(g.away_team, g.league_id, g.match_time ?? "", g.away_score, g.home_score); }
    const minG = input.min_games ?? (group === "career" ? 20 : 5);
    const ranked = Array.from(by.values()).filter((e) => e.games >= minG)
      .map((e) => ({ e, v: input.stat === "pts_allowed" ? e.pa / e.games : (e.pf - e.pa) / e.games }))
      .sort((a, b) => (input.stat === "pts_allowed" ? a.v - b.v : b.v - a.v)).slice(0, limit);
    const label = input.stat === "pts_allowed" ? "Points allowed" : "Point differential";
    const what = group === "career" ? "all seasons together" : "best single seasons";
    card(ctx, { kind: "leaderboard", title: `${label} per game — ${what}, ${cov.title}`, unit: "per game", rows: ranked.map((x, i) => ({ rank: i + 1, name: x.e.name, sub: group === "career" ? `${x.e.leagues.size} seasons · ${x.e.games} GP` : `${cov.tag(Array.from(x.e.leagues)[0])} · ${x.e.games} GP`, value: d.fmt1(x.v) })) });
    return `${head}${label} per game, teams, ${what}, min ${minG} games:\n` + ranked.map((x, i) => `${i + 1}. ${x.e.name}${group === "season" ? ` (${cov.tag(Array.from(x.e.leagues)[0])})` : ` (${x.e.leagues.size} seasons)`} ${d.fmt1(x.v)} — ${x.e.games} GP`).join("\n");
  }
  const tdef = TEAM_TRAD[input.stat];
  if (!tdef && !pctDef) return `"${input.stat}" is only ranked one season at a time for teams (advanced figures are per season). Use one of: ${[...Object.keys(TEAM_TRAD), ...Object.keys(PLAYER_PCT).filter((k) => k !== "min"), "pts_allowed", "point_diff"].join(", ")}.`;
  const games = await d.teamGamesAcross(cov.ids, { team: input.team });
  const piles = Array.from(pile(games, (g) => clubKey(g.team_name, g.league_id), (g) => ({ name: g.team_name, team: g.team_name, player_id: null })).values());
  const minG = input.min_games ?? (group === "career" ? 20 : 5);
  const ranked = rank(piles, (tdef?.col as TotalKey) ?? null, () => minG);
  const label = (tdef ?? pctDef).label;
  const what = group === "career" ? "all seasons together" : "best single seasons";
  card(ctx, { kind: "leaderboard", title: `${label} — teams, ${what}, ${cov.title}`, unit: pctDef ? pctDef.unit : per === "total" ? "total" : tdef.unit, rows: ranked.map((x, i) => ({ rank: i + 1, name: x.t.name, sub: group === "career" ? `${x.t.leagues.size} seasons · ${x.t.games} GP` : `${cov.tag(Array.from(x.t.leagues)[0])} · ${x.t.games} GP`, value: fmtV(x.v) })) });
  return `${head}${label}, teams, ${what}, ${per === "total" ? "totals" : "per game"}, min ${minG} games:\n` + ranked.map((x, i) => `${i + 1}. ${x.t.name}${group === "season" ? ` (${cov.tag(Array.from(x.t.leagues)[0])})` : ` (${x.t.leagues.size} seasons)`} ${fmtV(x.v)} — ${x.t.games} GP`).join("\n");
}

export const getLeaders: ToolDef = {
  name: "get_leaders",
  description: `Ranked leaders for one stat, players or teams, in a competition. Per-game averages by default (per="game"); per="total" for season totals. Stats: ${STAT_KEYS.join(", ")}. Percentages and advanced stats are averages with a minimum games/attempts qualifier; pts_allowed and point_diff are team defence. Optional team filter for "top scorers for X". With seasons "all" it ranks across every season of the league (traditional and shooting stats only): group "career" (default) sums each player's seasons — all-time leading scorer is stat pts, per "total"; group "season" ranks the best single seasons ever.`,
  input_schema: {
    type: "object",
    properties: {
      stat: { type: "string", enum: STAT_KEYS }, scope: { type: "string", enum: ["players", "teams"] }, per: { type: "string", enum: ["game", "total"] },
      league: { type: "string" }, team: { type: "string" }, min_games: { type: "integer" }, min_attempts_per_game: { type: "number" }, limit: { type: "integer" },
      ...HISTORY_PROPS,
      group: { type: "string", enum: ["career", "season"], description: "With seasons \"all\": career sums across seasons (default); season ranks single seasons." },
    },
    required: ["stat"],
  },
  schema: z.object({
    stat: z.string(), scope: z.enum(["players", "teams"]).optional(), per: z.enum(["game", "total"]).optional(), league: z.string().optional(),
    team: z.string().optional(), min_games: z.number().int().min(1).optional(), min_attempts_per_game: z.number().min(0).optional(), limit: z.number().int().min(1).max(25).optional(),
    ...HISTORY_SCHEMA, group: z.enum(["career", "season"]).optional(),
  }),
  async run(input, ctx) {
    if (input.seasons === "all") return leadersAllTime(input, ctx);
    const comp = await resolveLeague(ctx, input.league);
    const ids = await d.leagueFamily(comp.league_id);
    const scope = input.scope ?? "players";
    const per = input.per ?? "game";
    const limit = input.limit ?? 10;
    status(ctx, `Ranking ${scope} by ${input.stat} in ${comp.name}…`);

    if (scope === "players") {
      if (PLAYER_TRAD[input.stat] || PLAYER_PCT[input.stat]) {
        const games = await d.playerGames(ids, { team: input.team });
        const totals = Array.from(totalsByPlayer(games).values());
        const maxGames = Math.max(0, ...totals.map((t) => t.games));
        const minGames = input.min_games ?? minGamesDefault(maxGames);
        const def = PLAYER_TRAD[input.stat] ?? PLAYER_PCT[input.stat];
        const pctDef = PLAYER_PCT[input.stat];
        const minAtt = input.min_attempts_per_game ?? (pctDef?.needs === "fga" ? 4 : pctDef?.needs ? 1.5 : 0);
        const ranked = totals
          .filter((t) => t.games >= minGames && (!pctDef?.needs || t[pctDef.needs] / t.games >= minAtt))
          .map((t) => ({ t, v: pctDef ? (pctDef.calc(t) == null ? null : (input.stat === "min" ? t.min / t.games : pctDef.calc(t))) : (per === "total" ? t[(def as { col: TotalKey }).col] : t[(def as { col: TotalKey }).col] / t.games) }))
          .filter((x) => x.v != null)
          .sort((a, b) => (def.lower ? (a.v! - b.v!) : (b.v! - a.v!)))
          .slice(0, limit);
        if (!ranked.length) return `No qualifying players (min ${minGames} games${minAtt ? `, ${minAtt} attempts/g` : ""}).`;
        const unit = pctDef ? def.unit : per === "total" ? def.label.toUpperCase().slice(0, 3) : def.unit;
        card(ctx, {
          kind: "leaderboard", title: `${def.label} leaders — ${input.team ? input.team : comp.name}`, unit,
          rows: ranked.map((x, i) => ({ rank: i + 1, name: x.t.name, sub: `${x.t.team} · ${x.t.games} GP`, value: pctDef && input.stat !== "min" ? `${x.v!.toFixed(1)}%` : d.fmt1(x.v) })),
        });
        const top = ranked[0].t;
        addNav(ctx, top.player_id ? { label: top.name, href: playerPath({ full_name: top.name, id: top.player_id }) ?? "", kind: "player" } : null);
        addNav(ctx, leagueNav(comp));
        return `${def.label} leaders, ${comp.name}, ${per === "total" ? "season totals" : "per game"}, min ${minGames} games${minAtt ? `, ${minAtt} attempts/g` : ""}:\n` +
          ranked.map((x, i) => `${i + 1}. ${x.t.name} (${x.t.team}) ${pctDef && input.stat !== "min" ? x.v!.toFixed(1) + "%" : d.fmt1(x.v)} — ${x.t.games} GP, ${d.fmt1(x.t.pts / x.t.games)} ppg`).join("\n");
      }
      const adv = PLAYER_ADV[input.stat];
      if (!adv) return `Stat "${input.stat}" is not available for players. Try one of: ${[...Object.keys(PLAYER_TRAD), ...Object.keys(PLAYER_PCT), ...Object.keys(PLAYER_ADV)].join(", ")}.`;
      const rows = await d.playerAdvanced(ids, { team: input.team });
      const by = new Map<string, { name: string; team: string; player_id: string | null; vals: number[]; mins: number }>();
      for (const r of rows) {
        const v = r[adv.col] as number | null;
        if (v == null) continue;
        const key = r.player_id ?? `${r.player_name}|${r.team_name}`;
        const e = by.get(key) ?? { name: r.player_name ?? "", team: r.team_name, player_id: r.player_id ?? null, vals: [], mins: 0 };
        e.vals.push(Number(v)); e.mins += d.minutesOf(r.min); by.set(key, e);
      }
      const maxGames = Math.max(0, ...Array.from(by.values()).map((e) => e.vals.length));
      const minGames = input.min_games ?? minGamesDefault(maxGames);
      const ranked = Array.from(by.values())
        .filter((e) => e.vals.length >= minGames && e.mins / e.vals.length >= 10)
        .map((e) => ({ e, v: d.mean(e.vals)! }))
        .sort((a, b) => (adv.lower ? a.v - b.v : b.v - a.v)).slice(0, limit);
      if (!ranked.length) return `No qualifying players for ${adv.label} (min ${minGames} games, 10 min/g).`;
      card(ctx, { kind: "leaderboard", title: `${adv.label} leaders — ${comp.name}`, unit: adv.unit, rows: ranked.map((x, i) => ({ rank: i + 1, name: x.e.name, sub: `${x.e.team} · ${x.e.vals.length} GP`, value: d.fmt1(x.v) })) });
      addNav(ctx, leagueNav(comp));
      return `${adv.label} leaders (mean of per-game values, min ${minGames} games, 10 min/g), ${comp.name}:\n` + ranked.map((x, i) => `${i + 1}. ${x.e.name} (${x.e.team}) ${d.fmt1(x.v)} over ${x.e.vals.length} games`).join("\n");
    }

    // teams
    const results = await d.finalResults(ids);
    if (input.stat === "pts_allowed" || input.stat === "point_diff") {
      const pa = pointsAllowed(results);
      const ranked = Array.from(pa.entries()).map(([name, r]) => ({ name, games: r.games, v: input.stat === "pts_allowed" ? r.pa / r.games : (r.pf - r.pa) / r.games }))
        .sort((a, b) => (input.stat === "pts_allowed" ? a.v - b.v : b.v - a.v)).slice(0, limit);
      const label = input.stat === "pts_allowed" ? "Points allowed" : "Point differential";
      card(ctx, { kind: "leaderboard", title: `${label} — ${comp.name}`, unit: "per game", rows: ranked.map((x, i) => ({ rank: i + 1, name: x.name, sub: `${x.games} GP`, value: d.fmt1(x.v) })) });
      return `${label} per game, ${comp.name}:\n` + ranked.map((x, i) => `${i + 1}. ${x.name} ${d.fmt1(x.v)} (${x.games} GP)`).join("\n");
    }
    const tdef = TEAM_TRAD[input.stat];
    if (tdef || PLAYER_PCT[input.stat]) {
      const totals = Array.from(totalsByTeam(await d.teamGames(ids)).values());
      const pctDef = PLAYER_PCT[input.stat];
      const ranked = totals.map((t) => ({ t, v: pctDef ? pctDef.calc(t, true) : per === "total" ? t[tdef.col as TotalKey] : t[tdef.col as TotalKey] / t.games }))
        .filter((x) => x.v != null).sort((a, b) => ((tdef ?? pctDef).lower ? a.v! - b.v! : b.v! - a.v!)).slice(0, limit);
      const label = (tdef ?? pctDef).label;
      card(ctx, { kind: "leaderboard", title: `${label} — ${comp.name}`, unit: pctDef ? pctDef.unit : per === "total" ? "total" : tdef.unit, rows: ranked.map((x, i) => ({ rank: i + 1, name: x.t.name, sub: `${x.t.games} GP`, value: pctDef ? `${x.v!.toFixed(1)}%` : d.fmt1(x.v) })) });
      addNav(ctx, leagueNav(comp));
      return `${label} by team, ${comp.name}, ${per}:\n` + ranked.map((x, i) => `${i + 1}. ${x.t.name} ${pctDef ? x.v!.toFixed(1) + "%" : d.fmt1(x.v)} (${x.t.games} GP)`).join("\n");
    }
    const adv = TEAM_ADV[input.stat];
    if (!adv) return `Stat "${input.stat}" is not available for teams. Try: ${[...Object.keys(TEAM_TRAD), ...Object.keys(TEAM_ADV), "pts_allowed", "point_diff"].join(", ")}.`;
    const rows = await d.teamAdvanced(ids);
    const by = new Map<string, number[]>();
    for (const r of rows) { const v = r[adv.col] as number | null; if (v != null) by.set(r.team_name, [...(by.get(r.team_name) ?? []), Number(v)]); }
    const ranked = Array.from(by.entries()).map(([name, vals]) => ({ name, games: vals.length, v: d.mean(vals)! })).sort((a, b) => (adv.lower ? a.v - b.v : b.v - a.v)).slice(0, limit);
    card(ctx, { kind: "leaderboard", title: `${adv.label} — ${comp.name}`, unit: adv.unit, rows: ranked.map((x, i) => ({ rank: i + 1, name: x.name, sub: `${x.games} GP`, value: d.fmt1(x.v) })) });
    addNav(ctx, leagueNav(comp));
    return `${adv.label} by team (mean per game), ${comp.name}:\n` + ranked.map((x, i) => `${i + 1}. ${x.name} ${d.fmt1(x.v)} (${x.games} GP)`).join("\n");
  },
};

/** One player's season in a competition: averages, shooting, advanced, last five, ranks. */
async function playerProfile(ctx: ToolContext, name: string, comp: d.Competition, emitCard: boolean) {
  const ids = await d.leagueFamily(comp.league_id);
  const games = await d.playerGames(ids, { player: name, limit: 200 });
  if (!games.length) return null;
  // Several players can match a surname; take the one with the most games.
  const totals = Array.from(totalsByPlayer(games).values()).sort((a, b) => b.games - a.games);
  const t = totals[0];
  const mine = games.filter((g) => (g.player_id ?? `${g.player_name}|${g.team_name}`) === (t.player_id ?? `${t.name}|${t.team}`));
  const adv = (await d.playerAdvanced(ids, { player: t.name })).filter((r) => !t.player_id || r.player_id === t.player_id);
  const all = Array.from(totalsByPlayer(await d.playerGames(ids)).values());
  const maxGames = Math.max(0, ...all.map((x) => x.games));
  const pool = all.filter((x) => x.games >= minGamesDefault(maxGames));
  const rank = (k: "pts" | "reb" | "ast" | "stl" | "blk") => {
    const sorted = [...pool].sort((a, b) => b[k] / b.games - a[k] / a.games);
    const i = sorted.findIndex((x) => x === t || (x.player_id && x.player_id === t.player_id));
    return i >= 0 ? `${i + 1}/${sorted.length}` : "n/q";
  };
  const g = t.games;
  // On/off reads a heavy view that can time out; the rest of the profile still stands without it.
  const onOff = t.player_id
    ? await d.onOffProfiles(ids, { player: t.name }).then((rows) => rows.find((r) => r.player_id === t.player_id)).catch((e) => { console.warn(`[ask-swish] on/off for ${t.name}: ${e instanceof Error ? e.message : e}`); return undefined; })
    : undefined;
  const players = t.player_id ? [] : await d.findPlayers(t.name, ids);
  const pid = t.player_id ?? players[0]?.id ?? null;
  const slug = players[0]?.slug ?? null;
  if (emitCard) {
    card(ctx, {
      kind: "playerCard", name: t.name, team: t.team, competition: comp.name, gamesPlayed: g,
      totals: [
        { label: "PPG", value: d.fmt1(t.pts / g) }, { label: "RPG", value: d.fmt1(t.reb / g) }, { label: "APG", value: d.fmt1(t.ast / g) },
        { label: "SPG", value: d.fmt1(t.stl / g) }, { label: "BPG", value: d.fmt1(t.blk / g) }, { label: "MPG", value: d.fmt1(t.min / g) },
      ],
      shooting: [
        { label: "FG", made: t.fgm, attempted: t.fga, pct: d.pct(t.fgm, t.fga) }, { label: "3PT", made: t.tpm, attempted: t.tpa, pct: d.pct(t.tpm, t.tpa) }, { label: "FT", made: t.ftm, attempted: t.fta, pct: d.pct(t.ftm, t.fta) },
      ],
    });
  }
  addNav(ctx, { label: t.name, href: playerPath({ slug, full_name: t.name, id: pid }) ?? "", kind: "player" });
  addNav(ctx, { label: t.team, href: teamPath(t.team, comp.slug) ?? "", kind: "team" });
  const last5 = mine.slice(0, 5).map((x) => {
    const opp = x.side === "home" || (x.hometeam && d.isSameTeam(x.hometeam, x.team_name)) ? x.awayteam : x.hometeam;
    return `${d.ukDate(x.game_date)} v ${opp ?? "?"}: ${x.pts} pts, ${x.reb} reb, ${x.ast} ast, ${x.fgm}/${x.fga} FG, ${x.tpm}/${x.tpa} 3PT, +/- ${x.plus_minus ?? "–"}`;
  });
  const tsa = t.fga + 0.44 * t.fta;
  const text = [
    `${t.name} — ${t.team}, ${comp.name}: ${g} games, ${d.fmt1(t.min / g)} mpg`,
    `Averages: ${d.fmt1(t.pts / g)} pts, ${d.fmt1(t.reb / g)} reb (${d.fmt1(t.oreb / g)} off), ${d.fmt1(t.ast / g)} ast, ${d.fmt1(t.stl / g)} stl, ${d.fmt1(t.blk / g)} blk, ${d.fmt1(t.tov / g)} tov, +/- ${d.fmt1(t.plus_minus / g)}`,
    `Shooting: FG ${t.fgm}/${t.fga} (${d.pct(t.fgm, t.fga)}), 3PT ${t.tpm}/${t.tpa} (${d.pct(t.tpm, t.tpa)}), FT ${t.ftm}/${t.fta} (${d.pct(t.ftm, t.fta)}), eFG ${d.pct(t.fgm + 0.5 * t.tpm, t.fga)}, TS ${tsa ? ((t.pts / (2 * tsa)) * 100).toFixed(1) + "%" : "–"}`,
    `League rank (per game, qualified): pts ${rank("pts")}, reb ${rank("reb")}, ast ${rank("ast")}, stl ${rank("stl")}, blk ${rank("blk")}`,
    adv.length ? `Advanced (mean per game, ${adv.length} games): ORtg ${d.fmt1(d.mean(adv.map((a) => a.off_rating)))}, DRtg ${d.fmt1(d.mean(adv.map((a) => a.def_rating)))}, net ${d.fmt1(d.mean(adv.map((a) => a.net_rating)))}, USG ${d.fmt1(d.mean(adv.map((a) => a.usage_percent)))}%, PIE ${d.fmt1(d.mean(adv.map((a) => a.pie)))}, AST% ${d.fmt1(d.mean(adv.map((a) => a.ast_percent)))}, TOV% ${d.fmt1(PLAYER_PCT.tov_pct.calc(t))} (season)` : "Advanced: not available",
    onOff ? `On/off: team net rating ${d.fmt1(onOff.on_nrtg)} with them on vs ${d.fmt1(onOff.off_nrtg)} off (swing ${d.fmt1(onOff.adjusted_net_swing ?? onOff.raw_net_swing)}), ${d.fmt1(onOff.on_minutes)} on-court minutes, confidence ${onOff.sample_confidence ?? "?"}` : "On/off: not available",
    `Last ${last5.length} games:\n${last5.join("\n")}`,
    totals.length > 1 ? `Note: other players matched "${name}": ${totals.slice(1, 4).map((x) => `${x.name} (${x.team})`).join(", ")}` : "",
  ].filter(Boolean).join("\n");
  return { text, totals: t };
}

export const getPlayer: ToolDef = {
  name: "get_player",
  description: "A player's season: averages, shooting splits, advanced numbers, league ranks, on/off impact and their last five games. Use for 'how is X doing', 'X's stats', 'is X a good shooter'.",
  input_schema: { type: "object", properties: { name: { type: "string" }, league: { type: "string", description: "Competition if not the one in scope" } }, required: ["name"] },
  schema: z.object({ name: z.string().min(2), league: z.string().optional() }),
  async run({ name, league }, ctx) {
    status(ctx, `Looking up ${name}…`);
    let comp: d.Competition | null = null;
    try { comp = await resolveLeague(ctx, league); } catch { comp = null; }
    if (comp) {
      const p = await playerProfile(ctx, name, comp, true);
      if (p) return p.text;
    }
    // Not in scope — find where they play, newest season first (past seasons are on the site too).
    const comps = await d.visibleCompetitions();
    const startOf = (id: string | null) => { const c = comps.find((x) => x.league_id === id); return c ? d.recency(c) : 0; };
    const found = (await d.findPlayers(name, comps.map((c) => c.league_id))).sort((a, b) => startOf(b.league_id) - startOf(a.league_id));
    if (!found.length) return `No player named "${name}" found in any competition.`;
    // A players row keeps the competition it was created in (a returner's can be last season's,
    // or a cup's), so go by where their box scores are: newest league season first.
    const q = name.toLowerCase().trim();
    // The exact name first, then full names before "S. Surname" stubs.
    const names = Array.from(new Set(found.map((f) => f.full_name)))
      .sort((a, b) => Number(b.toLowerCase() === q) - Number(a.toLowerCase() === q) || Number(!!d.personKey(b)) - Number(!!d.personKey(a)));
    for (const full of names.slice(0, 3)) {
      const mine = found.filter((f) => f.full_name === full);
      const played = (await d.playerGamesById(mine.map((f) => f.id))).map((g) => g.league_id);
      const order = Array.from(new Set([...played, ...mine.map((f) => f.league_id)].filter((id): id is string => !!id)))
        .sort((a, b) => startOf(b) - startOf(a));
      for (const id of order.slice(0, 4)) {
        const c = comps.find((x) => x.league_id === id);
        if (!c) continue;
        const p = await playerProfile(ctx, full, c, true);
        if (p) return `(Found in ${c.name}, not the competition in scope.)\n${p.text}`;
      }
    }
    return `${found[0].full_name} is listed with ${found[0].team_name ?? "a team"} but has no game stats yet.`;
  },
};

async function teamProfile(ctx: ToolContext, name: string, comp: d.Competition, emitCard: boolean) {
  const ids = await d.leagueFamily(comp.league_id);
  const results = await d.finalResults(ids);
  const standings = d.computeStandings(results);
  const pos = standings.findIndex((r) => d.isSameTeam(r.team, name) || r.team.toLowerCase().includes(name.toLowerCase()));
  if (pos < 0) return null;
  const row = standings[pos];
  const games = (await d.teamGames(ids, { team: row.team })).filter((g) => d.isSameTeam(g.team_name, row.team));
  const t = totalsByTeam(games).get(row.team) ?? games.length ? Array.from(totalsByTeam(games).values())[0] : null;
  const adv = (await d.teamAdvanced(ids, { team: row.team })).filter((r) => d.isSameTeam(r.team_name, row.team));
  const pa = pointsAllowed(results).get(row.team);
  const players = Array.from(totalsByPlayer(await d.playerGames(ids, { team: row.team, limit: 1500 })).values())
    .filter((p) => d.isSameTeam(p.team, row.team)).sort((a, b) => b.pts / b.games - a.pts / a.games).slice(0, 6);
  const recent = results.filter((g) => d.isSameTeam(g.home_team, row.team) || d.isSameTeam(g.away_team, row.team)).slice(0, 5);
  const next = (await d.schedule(ids, new Date(), new Date(Date.now() + 45 * 86400000), row.team)).filter((s) => s.hometeam && s.awayteam && (d.isSameTeam(s.hometeam, row.team) || d.isSameTeam(s.awayteam, row.team)))[0];
  const gp = Math.max(1, row.wins + row.losses);
  const rk = (k: keyof d.AdvancedGame, lower = false) => {
    const all = new Map<string, number[]>();
    return (rowsAll: d.AdvancedGame[]) => {
      for (const r of rowsAll) { const v = r[k] as number | null; if (v != null) all.set(r.team_name, [...(all.get(r.team_name) ?? []), Number(v)]); }
      const ranked = Array.from(all.entries()).map(([n, vs]) => ({ n, v: d.mean(vs)! })).sort((a, b) => (lower ? a.v - b.v : b.v - a.v));
      const i = ranked.findIndex((x) => d.isSameTeam(x.n, row.team));
      return i >= 0 ? `${i + 1}/${ranked.length}` : "–";
    };
  };
  const advAll = adv.length ? await d.teamAdvanced(ids) : [];
  // eFG% and TOV% come from the season's totals, as on the league page.
  const allTeams = adv.length ? Array.from(totalsByTeam(await d.teamGames(ids)).values()) : [];
  const seasonPct = (k: "efg_pct" | "tov_pct") => (t ? PLAYER_PCT[k].calc(t, true) : null);
  const seasonRank = (k: "efg_pct" | "tov_pct") => {
    const ranked = allTeams.map((x) => ({ n: x.name, v: PLAYER_PCT[k].calc(x, true) })).filter((x): x is { n: string; v: number } => x.v != null)
      .sort((a, b) => (PLAYER_PCT[k].lower ? a.v - b.v : b.v - a.v));
    const i = ranked.findIndex((x) => d.isSameTeam(x.n, row.team));
    return i >= 0 ? `${i + 1}/${ranked.length}` : "–";
  };
  if (emitCard) {
    card(ctx, {
      kind: "table", title: `${row.team} — ${comp.name}`, subtitle: `${row.wins}-${row.losses}, ${pos + 1}${["st", "nd", "rd"][pos] ?? "th"} · last 5 ${row.last5 || "–"}`,
      columns: ["", "Value", "Rank"],
      rows: [
        ["Points for", d.fmt1(row.pf / gp), ""], ["Points against", d.fmt1(row.pa / gp), ""],
        ...(adv.length ? [
          ["Offensive rating", d.fmt1(d.mean(adv.map((a) => a.off_rating))), rk("off_rating")(advAll)],
          ["Defensive rating", d.fmt1(d.mean(adv.map((a) => a.def_rating))), rk("def_rating", true)(advAll)],
          ["Net rating", d.fmt1(d.mean(adv.map((a) => a.net_rating))), rk("net_rating")(advAll)],
          ["Pace", d.fmt1(d.mean(adv.map((a) => a.pace))), rk("pace")(advAll)],
          ["eFG%", d.fmt1(seasonPct("efg_pct")), seasonRank("efg_pct")],
          ["TOV%", d.fmt1(seasonPct("tov_pct")), seasonRank("tov_pct")],
          ["OREB%", d.fmt1(d.mean(adv.map((a) => a.oreb_percent))), rk("oreb_percent")(advAll)],
        ] as (string | number | null)[][] : []),
      ],
      highlightCol: 1,
    });
  }
  addNav(ctx, { label: row.team, href: teamPath(row.team, comp.slug) ?? "", kind: "team" });
  if (next) addNav(ctx, { label: `${next.hometeam} v ${next.awayteam}`, href: gamePath(comp.slug, next.game_key), kind: "game" });
  const text = [
    `${row.team} — ${comp.name}: ${row.wins}-${row.losses}, ${pos + 1} of ${standings.length}, last five ${row.last5 || "–"}, streak ${row.streak || "–"}`,
    `Scoring: ${d.fmt1(row.pf / gp)} for, ${d.fmt1(row.pa / gp)} against per game${pa ? "" : ""}`,
    t ? `Per game: ${d.fmt1(t.reb / t.games)} reb, ${d.fmt1(t.ast / t.games)} ast, ${d.fmt1(t.stl / t.games)} stl, ${d.fmt1(t.blk / t.games)} blk, ${d.fmt1(t.tov / t.games)} tov; FG ${d.pct(t.fgm, t.fga)}, 3PT ${d.pct(t.tpm, t.tpa)} on ${d.fmt1(t.tpa / t.games)} att, FT ${d.pct(t.ftm, t.fta)}; paint ${d.fmt1(t.pitp / t.games)}, fast break ${d.fmt1(t.fastbreak_pts / t.games)}, bench ${d.fmt1(t.bench_pts / t.games)}` : "",
    adv.length ? `Advanced (season; eFG and TOV% from totals, the rest mean per game; rank in league): ORtg ${d.fmt1(d.mean(adv.map((a) => a.off_rating)))} (${rk("off_rating")(advAll)}), DRtg ${d.fmt1(d.mean(adv.map((a) => a.def_rating)))} (${rk("def_rating", true)(advAll)}), net ${d.fmt1(d.mean(adv.map((a) => a.net_rating)))} (${rk("net_rating")(advAll)}), pace ${d.fmt1(d.mean(adv.map((a) => a.pace)))} (${rk("pace")(advAll)}), eFG ${d.fmt1(seasonPct("efg_pct"))}% (${seasonRank("efg_pct")}), TOV% ${d.fmt1(seasonPct("tov_pct"))} (${seasonRank("tov_pct")}), OREB% ${d.fmt1(d.mean(adv.map((a) => a.oreb_percent)))} (${rk("oreb_percent")(advAll)}), opp eFG ${d.fmt1(d.mean(adv.map((a) => a.opp_efg_percent)))}% (${rk("opp_efg_percent", true)(advAll)})` : "Advanced: not available",
    players.length ? `Top players (ppg): ${players.map((p) => `${p.name} ${d.fmt1(p.pts / p.games)}/${d.fmt1(p.reb / p.games)}/${d.fmt1(p.ast / p.games)} in ${p.games}`).join("; ")}` : "",
    recent.length ? `Recent results:\n${recent.map((g) => `${d.ukDate(g.match_time)} ${g.home_team} ${g.home_score}-${g.away_score} ${g.away_team}`).join("\n")}` : "",
    next ? `Next: ${next.hometeam} v ${next.awayteam}, ${d.ukTime(next.matchtime)} UK (game_key ${next.game_key})` : "Next: no fixture in the next 45 days",
  ].filter(Boolean).join("\n");
  return { text, row, seasonPct };
}

export const getTeam: ToolDef = {
  name: "get_team",
  description: "A team's season in a competition: record and position, scoring for/against, per-game stats, advanced ratings with league ranks (four factors), top players, recent results and next fixture.",
  input_schema: { type: "object", properties: { name: { type: "string" }, league: { type: "string" } }, required: ["name"] },
  schema: z.object({ name: z.string().min(2), league: z.string().optional() }),
  async run({ name, league }, ctx) {
    status(ctx, `Looking up ${name}…`);
    let comp: d.Competition | null = null;
    try { comp = await resolveLeague(ctx, league); } catch { comp = null; }
    if (comp) { const t = await teamProfile(ctx, name, comp, true); if (t) return t.text; }
    const comps = await d.visibleCompetitions();
    const { supabaseAdmin } = await import("../supabaseServiceClient");
    const { data } = await supabaseAdmin.from("teams").select("name, league_id").ilike("name", `%${name}%`).in("league_id", comps.map((c) => c.league_id)).limit(40);
    const startOf = (id: string | null) => { const c = comps.find((x) => x.league_id === id); return c ? d.recency(c) : 0; };
    const rows = ((data || []) as Array<{ name: string; league_id: string }>).sort((a, b) => startOf(b.league_id) - startOf(a.league_id)).slice(0, 10);
    for (const row of rows) {
      const c = comps.find((x) => x.league_id === row.league_id);
      if (!c) continue;
      const t = await teamProfile(ctx, row.name, c, true);
      if (t) return `(Found in ${c.name}, not the competition in scope.)\n${t.text}`;
    }
    return `No team matching "${name}" with completed games.`;
  },
};

export const compare: ToolDef = {
  name: "compare",
  description: "Side-by-side comparison of two players or two teams in a competition, with head-to-head results for teams. Use for 'X vs Y', 'who is better', 'compare'.",
  input_schema: { type: "object", properties: { kind: { type: "string", enum: ["players", "teams"] }, a: { type: "string" }, b: { type: "string" }, league: { type: "string" } }, required: ["kind", "a", "b"] },
  schema: z.object({ kind: z.enum(["players", "teams"]), a: z.string().min(2), b: z.string().min(2), league: z.string().optional() }),
  async run({ kind, a, b, league }, ctx) {
    const comp = await resolveLeague(ctx, league);
    status(ctx, `Comparing ${a} and ${b}…`);
    const ids = await d.leagueFamily(comp.league_id);
    const better = (x: number | null, y: number | null, lower = false): "a" | "b" | null => (x == null || y == null || x === y ? null : (lower ? x < y : x > y) ? "a" : "b");
    if (kind === "players") {
      const [pa, pb] = await Promise.all([playerProfile(ctx, a, comp, false), playerProfile(ctx, b, comp, false)]);
      if (!pa || !pb) return `Could not find ${!pa ? a : b} in ${comp.name}.`;
      const ta = pa.totals, tb = pb.totals;
      const g = (t: Totals) => Math.max(1, t.games);
      const line = (label: string, fa: number | null, fb: number | null, lower = false, suffix = "") => ({ label, a: `${d.fmt1(fa)}${suffix}`, b: `${d.fmt1(fb)}${suffix}`, better: better(fa, fb, lower) });
      const rows = [
        { label: "Games", a: `${ta.games}`, b: `${tb.games}`, better: null },
        line("Minutes", ta.min / g(ta), tb.min / g(tb)), line("Points", ta.pts / g(ta), tb.pts / g(tb)), line("Rebounds", ta.reb / g(ta), tb.reb / g(tb)),
        line("Assists", ta.ast / g(ta), tb.ast / g(tb)), line("Steals", ta.stl / g(ta), tb.stl / g(tb)), line("Blocks", ta.blk / g(ta), tb.blk / g(tb)), line("Turnovers", ta.tov / g(ta), tb.tov / g(tb), true),
        line("FG%", ta.fga ? (ta.fgm / ta.fga) * 100 : null, tb.fga ? (tb.fgm / tb.fga) * 100 : null, false, "%"),
        line("3P%", ta.tpa ? (ta.tpm / ta.tpa) * 100 : null, tb.tpa ? (tb.tpm / tb.tpa) * 100 : null, false, "%"),
        line("FT%", ta.fta ? (ta.ftm / ta.fta) * 100 : null, tb.fta ? (tb.ftm / tb.fta) * 100 : null, false, "%"),
        line("+/-", ta.plus_minus / g(ta), tb.plus_minus / g(tb)),
      ];
      card(ctx, { kind: "compare", title: `${comp.name} · per game`, a: `${ta.name} (${ta.team})`, b: `${tb.name} (${tb.team})`, rows });
      return `Comparison in ${comp.name} (per game):\n${rows.map((r) => `${r.label}: ${ta.name} ${r.a} | ${tb.name} ${r.b}`).join("\n")}\n\n${pa.text}\n\n${pb.text}`;
    }
    const [ta, tb] = await Promise.all([teamProfile(ctx, a, comp, false), teamProfile(ctx, b, comp, false)]);
    if (!ta || !tb) return `Could not find ${!ta ? a : b} in ${comp.name}.`;
    const results = await d.finalResults(ids);
    const h2h = results.filter((g) => (d.isSameTeam(g.home_team, ta.row.team) && d.isSameTeam(g.away_team, tb.row.team)) || (d.isSameTeam(g.home_team, tb.row.team) && d.isSameTeam(g.away_team, ta.row.team)));
    const advAll = await d.teamAdvanced(ids);
    const advOf = (team: string, k: keyof d.AdvancedGame) => d.mean(advAll.filter((r) => d.isSameTeam(r.team_name, team)).map((r) => r[k] as number | null));
    const gpa = Math.max(1, ta.row.wins + ta.row.losses), gpb = Math.max(1, tb.row.wins + tb.row.losses);
    const line = (label: string, fa: number | null, fb: number | null, lower = false) => ({ label, a: d.fmt1(fa), b: d.fmt1(fb), better: better(fa, fb, lower) });
    const rows = [
      { label: "Record", a: `${ta.row.wins}-${ta.row.losses}`, b: `${tb.row.wins}-${tb.row.losses}`, better: better(ta.row.wins / gpa, tb.row.wins / gpb) },
      line("Points for", ta.row.pf / gpa, tb.row.pf / gpb), line("Points against", ta.row.pa / gpa, tb.row.pa / gpb, true),
      line("Offensive rating", advOf(ta.row.team, "off_rating"), advOf(tb.row.team, "off_rating")), line("Defensive rating", advOf(ta.row.team, "def_rating"), advOf(tb.row.team, "def_rating"), true),
      line("Net rating", advOf(ta.row.team, "net_rating"), advOf(tb.row.team, "net_rating")), line("Pace", advOf(ta.row.team, "pace"), advOf(tb.row.team, "pace")),
      line("eFG%", ta.seasonPct("efg_pct"), tb.seasonPct("efg_pct")), line("TOV%", ta.seasonPct("tov_pct"), tb.seasonPct("tov_pct"), true),
      line("OREB%", advOf(ta.row.team, "oreb_percent"), advOf(tb.row.team, "oreb_percent")), line("Opp eFG%", advOf(ta.row.team, "opp_efg_percent"), advOf(tb.row.team, "opp_efg_percent"), true),
      { label: "Last 5", a: ta.row.last5 || "–", b: tb.row.last5 || "–", better: null },
    ];
    const h2hText = h2h.length ? h2h.map((g) => `${d.ukDate(g.match_time)} ${g.home_team} ${g.home_score}-${g.away_score} ${g.away_team}`).join("; ") : "no meetings yet this season";
    card(ctx, { kind: "compare", title: comp.name, a: ta.row.team, b: tb.row.team, rows, footer: `Head-to-head: ${h2hText}` });
    for (const g of h2h.slice(0, 2)) addNav(ctx, { label: `${g.home_team} v ${g.away_team}`, href: gamePath(comp.slug, g.game_key), kind: "game" });
    return `Comparison in ${comp.name}:\n${rows.map((r) => `${r.label}: ${ta.row.team} ${r.a} | ${tb.row.team} ${r.b}`).join("\n")}\nHead-to-head: ${h2hText}\n\n${ta.text}\n\n${tb.text}`;
  },
};

export const getScores: ToolDef = {
  name: "get_scores",
  description: "Scores and fixtures: live games, today's/yesterday's results, the last week's results, upcoming fixtures with tip-off times (UK), or a date. Omit league for all competitions. Use for 'what's on today', 'when do X play next', 'latest results', 'tip-off time'.",
  input_schema: { type: "object", properties: { range: { type: "string", enum: ["live", "today", "yesterday", "last_week", "upcoming", "date"] }, date: { type: "string", description: "YYYY-MM-DD when range is 'date'" }, league: { type: "string" }, team: { type: "string" }, all_competitions: { type: "boolean" } }, required: ["range"] },
  schema: z.object({ range: z.enum(["live", "today", "yesterday", "last_week", "upcoming", "date"]), date: z.string().optional(), league: z.string().optional(), team: z.string().optional(), all_competitions: z.boolean().optional() }),
  async run(input, ctx) {
    const now = new Date();
    const dayStart = (dt: Date) => { const x = new Date(dt); x.setUTCHours(0, 0, 0, 0); return x; };
    let from: Date, to: Date, title: string;
    switch (input.range) {
      case "live": from = new Date(now.getTime() - 4 * 3600e3); to = new Date(now.getTime() + 30 * 60e3); title = "Live now"; break;
      case "today": from = dayStart(now); to = new Date(dayStart(now).getTime() + 86400e3); title = "Today"; break;
      case "yesterday": from = new Date(dayStart(now).getTime() - 86400e3); to = dayStart(now); title = "Yesterday"; break;
      case "last_week": from = new Date(now.getTime() - 7 * 86400e3); to = now; title = "Last seven days"; break;
      case "upcoming": from = now; to = new Date(now.getTime() + 10 * 86400e3); title = "Coming up"; break;
      default: { const dt = input.date ? new Date(`${input.date}T00:00:00Z`) : dayStart(now); from = dt; to = new Date(dt.getTime() + 86400e3); title = d.ukDate(dt.toISOString()); }
    }
    let comp: d.Competition | null = null;
    if (!input.all_competitions) { try { comp = await resolveLeague(ctx, input.league); } catch { comp = null; } }
    status(ctx, comp ? `Checking ${comp.name} fixtures…` : "Checking fixtures across competitions…");
    const ids = comp ? await d.leagueFamily(comp.league_id) : (await d.visibleCompetitions()).map((c) => c.league_id);
    const rows = await d.schedule(ids, from, to, input.team);
    if (!rows.length) return `No games ${title.toLowerCase()}${comp ? ` in ${comp.name}` : ""}${input.team ? ` for ${input.team}` : ""}.`;
    const results = await d.resultsByKeys(rows.map((r) => r.game_key));
    const comps = new Map((await d.visibleCompetitions()).map((c) => [c.league_id, c]));
    const games = rows.map((r) => {
      const res = results.get(r.game_key);
      const hasScore = res != null && res.home_score != null && res.away_score != null;
      const state = res?.game_status === "Final" ? "final" : d.gameState(r.status, r.matchtime, hasScore);
      const c = comps.get(r.league_id);
      return { gameKey: r.game_key, leagueName: c?.name ?? r.competitionname, leagueSlug: c?.slug ?? null, home: r.hometeam ?? "TBC", away: r.awayteam ?? "TBC", homeScore: hasScore ? res!.home_score : null, awayScore: hasScore ? res!.away_score : null, state, matchTime: r.matchtime, statusLabel: r.status } as const;
    }).filter((g) => input.range !== "live" || g.state === "live");
    if (!games.length) return "No games are live right now.";
    card(ctx, { kind: "scores", title: `${title}${comp ? ` — ${comp.name}` : ""}`, games: games.slice(0, 30) });
    if (games.length <= 3) for (const g of games) addNav(ctx, { label: `${g.home} v ${g.away}`, href: gamePath(g.leagueSlug, g.gameKey), kind: "game" });
    return `${title}${comp ? `, ${comp.name}` : ""} (${games.length} games):\n` + games.slice(0, 40).map((g) =>
      `${d.ukTime(g.matchTime)} UK — ${g.home} ${g.homeScore ?? ""}${g.homeScore != null ? "-" : "v"}${g.awayScore ?? ""} ${g.away} [${g.state}${g.leagueName ? `, ${g.leagueName}` : ""}] game_key ${g.gameKey}`).join("\n");
  },
};

export const getGame: ToolDef = {
  name: "get_game",
  description: "One game: final/live score by quarter, team shooting and four factors, lead changes, and the top performers from the box score. Give a game_key (from get_scores or the page in scope) or two team names and optionally a date.",
  input_schema: { type: "object", properties: { game_key: { type: "string" }, home: { type: "string" }, away: { type: "string" }, league: { type: "string" }, date: { type: "string" } } },
  schema: z.object({ game_key: z.string().optional(), home: z.string().optional(), away: z.string().optional(), league: z.string().optional(), date: z.string().optional() }),
  async run(input, ctx) {
    let key = input.game_key ?? (!input.home && !input.away ? ctx.scope.gameKey ?? null : null);
    let comp: d.Competition | null = null;
    if (!key) {
      try { comp = await resolveLeague(ctx, input.league); } catch { comp = null; }
      const ids = comp ? await d.leagueFamily(comp.league_id) : (await d.visibleCompetitions()).map((c) => c.league_id);
      const team = input.home ?? input.away ?? "";
      const span = input.date ? [new Date(`${input.date}T00:00:00Z`), new Date(new Date(`${input.date}T00:00:00Z`).getTime() + 86400e3)] : [new Date(Date.now() - 120 * 86400e3), new Date(Date.now() + 30 * 86400e3)];
      const rows = (await d.schedule(ids, span[0], span[1], team)).filter((r) =>
        (!input.home || (r.hometeam && d.isSameTeam(r.hometeam, input.home)) || (r.awayteam && d.isSameTeam(r.awayteam, input.home))) &&
        (!input.away || (r.hometeam && d.isSameTeam(r.hometeam, input.away)) || (r.awayteam && d.isSameTeam(r.awayteam, input.away))));
      const past = rows.filter((r) => r.matchtime && new Date(r.matchtime).getTime() <= Date.now() + 3 * 3600e3);
      key = (past[past.length - 1] ?? rows[0])?.game_key ?? null;
      if (!key) return `No game found between ${input.home ?? "?"} and ${input.away ?? "?"}.`;
    }
    status(ctx, "Opening the game…");
    const g = await d.gameDetail(key);
    if (!g) return `No game detail for ${key} yet (it may not have started).`;
    const c = (await d.visibleCompetitions()).find((x) => x.league_id === g.league_id) ?? null;
    const box = await d.boxScore(key);
    const hasScore = g.home_score != null && g.away_score != null;
    const state = g.game_status === "Final" ? "final" : d.gameState(g.game_status, g.match_time, hasScore);
    const f = (label: string, h: any, a: any, suffix = "") => ({ label, home: `${h == null ? "–" : typeof h === "number" ? d.fmt1(h) : h}${suffix}`, away: `${a == null ? "–" : typeof a === "number" ? d.fmt1(a) : a}${suffix}` });
    const leaders = ["home", "away"].flatMap((side) => {
      const team = side === "home" ? g.home_team : g.away_team;
      return box.filter((b) => d.isSameTeam(b.team_name, team)).slice(0, 2).map((b) => ({ team, name: b.player_name, line: `${b.points} pts, ${b.rebounds} reb, ${b.assists} ast, ${b.fgm}/${b.fga} FG` }));
    });
    card(ctx, {
      kind: "game", title: `${g.home_team} v ${g.away_team}`, gameKey: key, leagueSlug: c?.slug ?? null, state, matchTime: g.match_time,
      home: { name: g.home_team, score: g.home_score, quarters: [g.home_q1, g.home_q2, g.home_q3, g.home_q4] },
      away: { name: g.away_team, score: g.away_score, quarters: [g.away_q1, g.away_q2, g.away_q3, g.away_q4] },
      factors: [f("FG%", g.home_fg_pct, g.away_fg_pct, "%"), f("3PT", `${g.home_3pm}/${g.home_3pa}`, `${g.away_3pm}/${g.away_3pa}`), f("FT", `${g.home_ftm}/${g.home_fta}`, `${g.away_ftm}/${g.away_fta}`), f("Rebounds", g.home_reb, g.away_reb), f("Assists", g.home_ast, g.away_ast), f("Turnovers", g.home_tov, g.away_tov), f("Paint", g.home_pitp, g.away_pitp), f("Fast break", g.home_fastbreak_pts, g.away_fastbreak_pts), f("Bench", g.home_bench_pts, g.away_bench_pts), f("eFG%", g.home_efg_pct, g.away_efg_pct, "%"), f("ORtg", g.home_off_rtg, g.away_off_rtg)],
      leaders,
    });
    addNav(ctx, { label: "Open game", href: gamePath(c?.slug, key), kind: "game" });
    const top = box.slice(0, 6).map((b) => `${b.player_name} (${b.team_name}): ${b.points} pts, ${b.rebounds} reb, ${b.assists} ast, ${b.stl ?? b.steals} stl, ${b.fgm}/${b.fga} FG, ${b.three_pm}/${b.three_pa} 3PT, ${b.minutes} min, +/- ${b.plus_minus}`).join("\n");
    return [
      `${g.home_team} ${g.home_score ?? "–"}-${g.away_score ?? "–"} ${g.away_team} [${state}] ${d.ukTime(g.match_time)} UK, ${c?.name ?? g.competition_name ?? ""} (game_key ${key})`,
      `Quarters: ${g.home_team} ${[g.home_q1, g.home_q2, g.home_q3, g.home_q4].map((q: any) => q ?? "–").join("/")} · ${g.away_team} ${[g.away_q1, g.away_q2, g.away_q3, g.away_q4].map((q: any) => q ?? "–").join("/")}; lead changes ${g.lead_changes ?? "–"}, ties ${g.times_tied ?? "–"}, biggest lead ${g.home_biggest_lead ?? "–"}/${g.away_biggest_lead ?? "–"}`,
      `${g.home_team}: FG ${g.home_fgm}/${g.home_fga} (${d.fmt1(g.home_fg_pct)}%), 3PT ${g.home_3pm}/${g.home_3pa}, FT ${g.home_ftm}/${g.home_fta}, reb ${g.home_reb} (${g.home_oreb} off), ast ${g.home_ast}, tov ${g.home_tov}, stl ${g.home_stl}, blk ${g.home_blk}, paint ${g.home_pitp}, FB ${g.home_fastbreak_pts}, 2nd chance ${g.home_second_chance_pts}, off TOs ${g.home_pts_off_tov}, bench ${g.home_bench_pts}, eFG ${d.fmt1(g.home_efg_pct)}%, TS ${d.fmt1(g.home_ts_pct)}%, pace ${d.fmt1(g.home_pace)}, ORtg ${d.fmt1(g.home_off_rtg)}, DRtg ${d.fmt1(g.home_def_rtg)}`,
      `${g.away_team}: FG ${g.away_fgm}/${g.away_fga} (${d.fmt1(g.away_fg_pct)}%), 3PT ${g.away_3pm}/${g.away_3pa}, FT ${g.away_ftm}/${g.away_fta}, reb ${g.away_reb} (${g.away_oreb} off), ast ${g.away_ast}, tov ${g.away_tov}, stl ${g.away_stl}, blk ${g.away_blk}, paint ${g.away_pitp}, FB ${g.away_fastbreak_pts}, 2nd chance ${g.away_second_chance_pts}, off TOs ${g.away_pts_off_tov}, bench ${g.away_bench_pts}, eFG ${d.fmt1(g.away_efg_pct)}%, TS ${d.fmt1(g.away_ts_pct)}%, pace ${d.fmt1(g.away_pace)}, ORtg ${d.fmt1(g.away_off_rtg)}, DRtg ${d.fmt1(g.away_def_rtg)}`,
      top ? `Top box-score lines:\n${top}` : "Box score not available yet.",
    ].join("\n");
  },
};

export const getOnOff: ToolDef = {
  name: "get_on_off",
  description: "On/off court impact: how a team's net rating changes with a player on the floor versus off. Ranks the biggest swings in a competition, or for one team, or returns one player's profile. Note sample confidence.",
  input_schema: { type: "object", properties: { league: { type: "string" }, player: { type: "string" }, team: { type: "string" }, limit: { type: "integer" }, lowest: { type: "boolean", description: "Rank the most negative swings instead" } } },
  schema: z.object({ league: z.string().optional(), player: z.string().optional(), team: z.string().optional(), limit: z.number().int().min(1).max(25).optional(), lowest: z.boolean().optional() }),
  async run(input, ctx) {
    const comp = await resolveLeague(ctx, input.league);
    status(ctx, `Working out on/off impact in ${comp.name}…`);
    const ids = await d.leagueFamily(comp.league_id);
    const teamRow = input.team ? await d.teamIdByName(ids, input.team) : null;
    const rows = await d.onOffProfiles(ids, { player: input.player, teamId: teamRow?.team_id, eligibleOnly: !input.player });
    if (!rows.length) return `No on/off data${input.player ? ` for ${input.player}` : ""} in ${comp.name} yet (needs lineup tracking from play-by-play).`;
    const swing = (r: d.OnOffRow) => r.adjusted_net_swing ?? r.raw_net_swing ?? ((r.on_nrtg ?? 0) - (r.off_nrtg ?? 0));
    const ranked = [...rows].sort((a, b) => (input.lowest ? swing(a) - swing(b) : swing(b) - swing(a))).slice(0, input.limit ?? 10);
    card(ctx, {
      kind: "table", title: `On/off impact — ${teamRow?.name ?? comp.name}`, subtitle: "Team net rating with the player on vs off, per 100 possessions",
      columns: ["Player", "On", "Off", "Swing", "Min on", "Confidence"],
      rows: ranked.map((r) => [r.player_name, d.fmt1(r.on_nrtg), d.fmt1(r.off_nrtg), (swing(r) >= 0 ? "+" : "") + d.fmt1(swing(r)), Math.round(r.on_minutes ?? 0), r.sample_confidence ?? "–"]),
      highlightCol: 3,
    });
    addNav(ctx, leagueNav(comp));
    return `On/off (team net rating per 100 possessions on vs off), ${teamRow?.name ?? comp.name}:\n` + ranked.map((r, i) => `${i + 1}. ${r.player_name}: on ${d.fmt1(r.on_nrtg)}, off ${d.fmt1(r.off_nrtg)}, swing ${d.fmt1(swing(r))}; ORtg ${d.fmt1(r.on_ortg)}/${d.fmt1(r.off_ortg)}, DRtg ${d.fmt1(r.on_drtg)}/${d.fmt1(r.off_drtg)}; ${Math.round(r.on_minutes ?? 0)} min on, ${r.games} games, confidence ${r.sample_confidence ?? "?"}${r.impact_summary_label ? ` (${r.impact_summary_label})` : ""}`).join("\n");
  },
};

const RECORD_STATS = ["pts", "reb", "oreb", "ast", "stl", "blk", "tpm", "fgm", "ftm", "plus_minus", "margin"] as const;

export const getGameRecords: ToolDef = {
  name: "get_game_records",
  description: "Best single-game performances for a stat, players or teams. By default the season in scope (season highs, 'most points in a game this season'); with seasons \"all\", the all-time records across every season of the league on the site ('single-game scoring record in NBL Division Two', 'most rebounds ever in a game'). stat 'margin' is the biggest wins. Each row gives the season, date and game.",
  input_schema: { type: "object", properties: { stat: { type: "string", enum: RECORD_STATS }, scope: { type: "string", enum: ["players", "teams"] }, league: { type: "string" }, team: { type: "string" }, limit: { type: "integer" }, ...HISTORY_PROPS }, required: ["stat"] },
  schema: z.object({ stat: z.enum(RECORD_STATS), scope: z.enum(["players", "teams"]).optional(), league: z.string().optional(), team: z.string().optional(), limit: z.number().int().min(1).max(20).optional(), ...HISTORY_SCHEMA }),
  async run(input, ctx) {
    const cov = await coverage(ctx, input.league, input.seasons, input.former_names);
    status(ctx, cov.allTime ? `Searching every season of ${cov.title.split(",")[0]} for records…` : `Finding season highs in ${cov.title}…`);
    const limit = input.limit ?? (cov.allTime ? 10 : 8);
    const when = (iso: string | null) => (cov.allTime ? d.ukDateY(iso) : d.ukDate(iso));
    const head = cov.allTime ? `All-time, ${cov.title}. ${cov.note}\n` : "";
    const scope = input.scope ?? "players";
    const pre = (leagueId: string) => (cov.allTime ? [cov.tag(leagueId)] : []);
    const seasonCol = cov.allTime ? ["Season"] : [];
    const gameNav = (leagueId: string, key: string, label: string) => addNav(ctx, { label, href: gamePath(cov.slugOf(leagueId), key), kind: "game" });
    const tieNote = (vals: number[]) => (vals.length > limit && vals[limit] === vals[limit - 1] ? `\n(More games also reached ${vals[limit]}; only the first ${limit} are listed.)` : "");

    if (input.stat === "margin" || (scope === "teams" && input.stat === "plus_minus")) {
      const results = await d.finalResults(cov.ids, 20000);
      const ranked = results.map((g) => ({ g, m: Math.abs(g.home_score - g.away_score) }))
        .sort((a, b) => b.m - a.m || String(a.g.match_time).localeCompare(String(b.g.match_time)));
      if (!ranked.length) return `${head}No completed games in ${cov.title}.`;
      const shown = ranked.slice(0, limit);
      card(ctx, { kind: "table", title: `Biggest margins — ${cov.title}`, columns: [...seasonCol, "Date", "Game", "Margin"], rows: shown.map((x) => [...pre(x.g.league_id), when(x.g.match_time), `${x.g.home_team} ${x.g.home_score}-${x.g.away_score} ${x.g.away_team}`, x.m]), highlightCol: seasonCol.length + 2 });
      gameNav(shown[0].g.league_id, shown[0].g.game_key, `${shown[0].g.home_team} v ${shown[0].g.away_team}`);
      return `${head}Biggest margins, ${cov.title}, from ${results.length} completed games:\n` + shown.map((x, i) => `${i + 1}. ${cov.allTime ? `${cov.tag(x.g.league_id)}, ` : ""}${when(x.g.match_time)} ${x.g.home_team} ${x.g.home_score}-${x.g.away_score} ${x.g.away_team} (by ${x.m}, game_key ${x.g.game_key})`).join("\n") + tieNote(ranked.map((x) => x.m));
    }

    const label = PLAYER_TRAD[input.stat]?.label ?? input.stat;
    if (scope === "players") {
      const rows = await d.topPlayerGames(cov.ids, input.stat, { team: input.team, limit: limit + 1 });
      if (!rows.length) return `${head}No box scores for ${cov.title}${input.team ? ` and ${input.team}` : ""}.`;
      const v = (g: d.PlayerGame) => Number((g as any)[input.stat]);
      const shown = rows.slice(0, limit);
      card(ctx, { kind: "table", title: `${label} — ${cov.allTime ? "single-game records" : "single-game highs"}, ${cov.title}`, columns: ["Player", ...seasonCol, "Game", label], rows: shown.map((g) => [`${g.player_name} (${clubDisplayName(g.team_name)})`, ...pre(g.league_id), `${when(g.game_date)} ${clubDisplayName(g.hometeam ?? "")} v ${clubDisplayName(g.awayteam ?? "")}`, v(g)]), highlightCol: seasonCol.length + 2 });
      const top = shown[0];
      if (top.player_id) addNav(ctx, { label: top.player_name, href: playerPath({ full_name: top.player_name, id: top.player_id }) ?? "", kind: "player" });
      gameNav(top.league_id, top.game_key, `${top.hometeam ?? ""} v ${top.awayteam ?? ""}`);
      return `${head}${label} single-game ${cov.allTime ? "records" : "highs"}, ${cov.title}${input.team ? `, ${input.team}` : ""}:\n` + shown.map((g, i) => `${i + 1}. ${g.player_name} (${clubDisplayName(g.team_name)}) ${v(g)} — ${cov.allTime ? `${cov.tag(g.league_id)}, ` : ""}${when(g.game_date)} ${clubDisplayName(g.hometeam ?? "")} v ${clubDisplayName(g.awayteam ?? "")}: ${g.pts} pts, ${g.reb} reb, ${g.ast} ast, ${g.fgm}/${g.fga} FG, ${g.tpm}/${g.tpa} 3PT, ${g.ftm}/${g.fta} FT (game_key ${g.game_key})`).join("\n") + tieNote(rows.map(v));
    }
    const rows = await d.topTeamGames(cov.ids, input.stat, { team: input.team, limit: limit + 1 });
    if (!rows.length) return `${head}No team box scores for ${cov.title}.`;
    const v = (g: d.TeamGame) => Number((g as any)[input.stat]);
    const shown = rows.slice(0, limit);
    card(ctx, { kind: "table", title: `${label} — team single-game ${cov.allTime ? "records" : "highs"}, ${cov.title}`, columns: ["Team", ...seasonCol, "Game", label], rows: shown.map((g) => [g.team_name, ...pre(g.league_id), `${when(g.game_date)} ${clubDisplayName(g.hometeam ?? "")} v ${clubDisplayName(g.awayteam ?? "")}`, v(g)]), highlightCol: seasonCol.length + 2 });
    gameNav(shown[0].league_id, shown[0].game_key, `${shown[0].hometeam ?? ""} v ${shown[0].awayteam ?? ""}`);
    return `${head}${label} team single-game ${cov.allTime ? "records" : "highs"}, ${cov.title}:\n` + shown.map((g, i) => `${i + 1}. ${g.team_name} ${v(g)} — ${cov.allTime ? `${cov.tag(g.league_id)}, ` : ""}${when(g.game_date)} ${g.hometeam} v ${g.awayteam} (game_key ${g.game_key})`).join("\n") + tieNote(rows.map(v));
  },
};

// ---------- league history ----------

export const getCompetitionHistory: ToolDef = {
  name: "get_competition_history",
  description: "Season-by-season history of a league on the site: every season held, games played, who finished top of the regular-season table and their record, and the leading scorer (points per game). Includes seasons under the league's former name unless former_names is false. Use for 'who won X in 2019', 'past winners', 'which seasons do you have', 'how far back does the data go'. Play-offs and cups are separate competitions, so top of the table is not always the champion — say 'finished top' rather than 'won the title'.",
  input_schema: { type: "object", properties: { league: { type: "string" }, former_names: HISTORY_PROPS.former_names } },
  schema: z.object({ league: z.string().optional(), former_names: z.boolean().optional() }),
  async run({ league, former_names }, ctx) {
    const comp = await resolveLeague(ctx, league);
    const span = await d.seasonSpan(comp, { formerNames: former_names });
    status(ctx, `Going back through ${span.asked.name} seasons…`);
    const tags = await d.seasonTags(span);
    const seasons = await Promise.all(span.seasons.map(async (s) => {
      const ids = await d.leagueFamily(s.league_id);
      const [results, games] = await Promise.all([d.finalResults(ids), d.playerGamesAcross(ids)]);
      const table = d.computeStandings(results);
      const totals = Array.from(totalsByPlayer(games).values());
      const maxGames = Math.max(0, ...totals.map((t) => t.games));
      const scorer = totals.filter((t) => t.games >= minGamesDefault(maxGames)).sort((a, b) => b.pts / b.games - a.pts / a.games)[0] ?? null;
      return { s, tag: tags.get(s.league_id) ?? d.seasonLabel(s), games: results.length, table, scorer };
    }));
    const played = seasons.filter((x) => x.games > 0);
    if (!played.length) return `${d.describeSpan(span)}\nNo completed games recorded for any of these seasons.`;
    const level = (x: (typeof seasons)[number]) => x.table[1] && x.table[1].wins === x.table[0].wins && x.table[1].losses === x.table[0].losses ? ` (level with ${x.table[1].team}, ahead on points difference)` : "";
    card(ctx, {
      kind: "table", title: `${span.parts.map((p) => p.name).join(" / ")} — season by season`, subtitle: "Top of the regular-season table; play-offs and cups are separate",
      columns: ["Season", "Games", "Top of the table", "Record", "Top scorer", "PPG"],
      rows: [...played].reverse().map((x) => [x.tag, x.games, x.table[0] ? clubDisplayName(x.table[0].team) : "–", x.table[0] ? `${x.table[0].wins}-${x.table[0].losses}` : "–", x.scorer ? `${x.scorer.name} (${clubDisplayName(x.scorer.team)})` : "–", x.scorer ? d.fmt1(x.scorer.pts / x.scorer.games) : "–"]),
    });
    const latest = played[played.length - 1].s;
    addNav(ctx, leagueNav(latest));
    const named = (c: d.Competition) => (c.name.includes(d.seasonLabel(c)) || d.seasonStart(c) === d.seasonStartOf(c.name) ? c.name : `${c.name} ${d.seasonLabel(c)}`);
    return `${d.describeSpan(span)}\nSeason by season (oldest first; "top" is the regular-season table on the site, not necessarily the champion):\n` + seasons.map((x) => x.games
      ? `${named(x.s)}: ${x.games} games, ${x.table.length} teams. Top: ${x.table[0].team} ${x.table[0].wins}-${x.table[0].losses}${level(x)}${x.table[1] ? `; 2nd ${x.table[1].team} ${x.table[1].wins}-${x.table[1].losses}` : ""}. Top scorer: ${x.scorer ? `${x.scorer.name} (${x.scorer.team}) ${d.fmt1(x.scorer.pts / x.scorer.games)} ppg in ${x.scorer.games} games` : "–"}`
      : `${named(x.s)}: no completed games recorded`).join("\n");
  },
};

export const getPlayerCareer: ToolDef = {
  name: "get_player_career",
  description: "A player's career season by season across every competition and season on the site: team, games, points, rebounds, assists and shooting for each season, totals for each league, career totals and averages, and their best scoring games. Use for 'X's career', 'how many points has X scored in the NBL', 'X's stats in previous seasons', 'when did X play for Y'. Optional league keeps only that league's seasons (all of them, including its former names unless former_names is false).",
  input_schema: { type: "object", properties: { name: { type: "string" }, league: { type: "string" }, former_names: HISTORY_PROPS.former_names }, required: ["name"] },
  schema: z.object({ name: z.string().min(2), league: z.string().optional(), former_names: z.boolean().optional() }),
  async run({ name, league, former_names }, ctx) {
    status(ctx, `Gathering ${name}'s seasons…`);
    const comps = await d.visibleCompetitions();
    const byId = new Map(comps.map((c) => [c.league_id, c]));
    const found = (await d.findPlayers(name, null, 120)).filter((p) => !p.league_id || byId.has(p.league_id));
    if (!found.length) return `No player named "${name}" on the site. Call search_entities to check the spelling.`;
    // Several people can match a partial name: group by full name and take the closest.
    const want = d.personKey(name) ?? name.toLowerCase().trim();
    const people = new Map<string, d.PlayerRow[]>();
    for (const p of found) { const k = d.personKey(p.full_name) ?? p.full_name.toLowerCase(); people.set(k, [...(people.get(k) ?? []), p]); }
    const ranked = Array.from(people.entries()).sort(([a, pa], [b, pb]) =>
      Number(b === want) - Number(a === want) || Number(b.startsWith(want)) - Number(a.startsWith(want)) || pb.length - pa.length);
    const [, rows] = ranked[0];
    const ids = await d.identityMates(rows.map((p) => p.id));
    let games = (await d.playerGamesById(ids)).filter((g) => byId.has(g.league_id));
    let scopeNote = "";
    if (league) {
      const cov = await coverage(ctx, league, "all", former_names);
      const keep = new Set(cov.ids);
      games = games.filter((g) => keep.has(g.league_id));
      scopeNote = `Limited to ${cov.title}. `;
    }
    if (!games.length) return `${rows[0].full_name} has no box scores on the site${league ? ` in ${league}` : ""}.`;
    const parentOf = (id: string) => byId.get(id)?.parent_league_id ?? id;
    const seasons = Array.from(pile(games, (g) => parentOf(g.league_id), (g) => ({ name: g.player_name, team: g.team_name, player_id: g.player_id })).entries())
      .map(([id, t]) => ({ comp: byId.get(id)!, t }))
      .filter((x) => x.comp)
      .sort((a, b) => a.t.latest.localeCompare(b.t.latest));
    const career = pile(games, () => "all", (g) => ({ name: g.player_name, team: g.team_name, player_id: g.player_id })).get("all")!;
    // Totals per league, keyed by the league itself rather than its name: the old NBL Division One
    // (now BCB) and today's NBL Division One share a name but are different leagues.
    const perLeague = new Map<string, { label: string; piles: Pile[] }>();
    for (const x of seasons) {
      const span = await d.seasonSpan(x.comp, { formerNames: false });
      const e = perLeague.get(span.asked.key) ?? { label: span.asked.name + (span.nowCalled ? ` (now ${span.nowCalled.name})` : ""), piles: [] };
      e.piles.push(x.t);
      perLeague.set(span.asked.key, e);
    }
    const years = Array.from(new Set(seasons.map((x) => d.seasonLabel(x.comp))));
    const yearRange = years.length > 1 ? `${years[0]} to ${years[years.length - 1]}` : years[0];
    const line = (t: Totals) => `${t.games} GP, ${d.fmt1(t.pts / t.games)} pts, ${d.fmt1(t.reb / t.games)} reb, ${d.fmt1(t.ast / t.games)} ast, FG ${d.pct(t.fgm, t.fga)}, 3PT ${t.tpm}/${t.tpa} (${d.pct(t.tpm, t.tpa)}), FT ${d.pct(t.ftm, t.fta)}`;
    const best = [...games].sort((a, b) => b.pts - a.pts || String(a.game_date).localeCompare(String(b.game_date))).slice(0, 3);
    card(ctx, {
      kind: "table", title: `${career.name} — career`, subtitle: `${seasons.length} season${seasons.length === 1 ? "" : "s"} on the site · per game`,
      columns: ["Season", "Team", "GP", "PPG", "RPG", "APG", "FG%", "3P%"],
      rows: [
        ...[...seasons].reverse().map((x) => [x.comp.name, teamsOf(x.t), x.t.games, d.fmt1(x.t.pts / x.t.games), d.fmt1(x.t.reb / x.t.games), d.fmt1(x.t.ast / x.t.games), d.pct(x.t.fgm, x.t.fga), d.pct(x.t.tpm, x.t.tpa)]),
        ["Career", "", career.games, d.fmt1(career.pts / career.games), d.fmt1(career.reb / career.games), d.fmt1(career.ast / career.games), d.pct(career.fgm, career.fga), d.pct(career.tpm, career.tpa)],
      ],
      highlightCol: 3,
    });
    addNav(ctx, { label: career.name, href: playerPath({ full_name: career.name, id: career.player_id }) ?? "", kind: "player" });
    const others = ranked.slice(1, 4).map(([, ps]) => `${ps[0].full_name} (${ps[0].team_name ?? "?"})`);
    return [
      `${scopeNote}${career.name}: ${seasons.length} competition${seasons.length === 1 ? "" : "s"} over ${years.length} season${years.length === 1 ? "" : "s"} on the site (${yearRange}). Seasons are joined by linked player records or the identical full name; if two teams look unrelated, they may be different players with the same name.`,
      `Career: ${line(career)}; totals ${career.pts} pts, ${career.reb} reb, ${career.ast} ast, ${career.stl} stl, ${career.blk} blk.`,
      perLeague.size > 1 ? `By league: ${Array.from(perLeague.values()).map(({ label, piles }) => { const s = piles.reduce((acc, t) => { acc.games += t.games; acc.pts += t.pts; return acc; }, { games: 0, pts: 0 }); return `${label} ${piles.length} season${piles.length === 1 ? "" : "s"}, ${s.games} GP, ${s.pts} pts (${d.fmt1(s.pts / s.games)} ppg)`; }).join("; ")}` : "",
      `Season by season (oldest first):\n${seasons.map((x) => `${x.comp.name} — ${teamsOf(x.t, 3)}: ${line(x.t)}, ${d.fmt1(x.t.min / x.t.games)} mpg`).join("\n")}`,
      `Best scoring games: ${best.map((g) => `${g.pts} pts v ${g.side === "home" || (g.hometeam && d.isSameTeam(g.hometeam, g.team_name)) ? g.awayteam : g.hometeam} (${d.ukDateY(g.game_date)}, ${byId.get(g.league_id)?.name ?? "?"}, game_key ${g.game_key})`).join("; ")}`,
      others.length ? `Other players matched "${name}": ${others.join(", ")}` : "",
    ].filter(Boolean).join("\n");
  },
};

/** Scoring runs of at least `minRun` unanswered points, from the running score on each event. */
interface Run { teamNo: 1 | 2; team: string; points: number; from: string; to: string; period: number | null; startAction: number | null; endAction: number | null }

function scoringRuns(events: d.LiveEvent[], home: string, away: string, minRun = 7): Run[] {
  const runs: Run[] = [];
  let cur: { team: 1 | 2; points: number; from: string; period: number | null; startAction: number | null; lastAction: number | null } | null = null;
  let last: [number, number] | null = null;
  const close = (to: string) => {
    if (cur && cur.points >= minRun) runs.push({ teamNo: cur.team, team: cur.team === 1 ? home : away, points: cur.points, from: cur.from, to, period: cur.period, startAction: cur.startAction, endAction: cur.lastAction });
  };
  for (const e of events) {
    if (e.team_score == null || e.opp_score == null || !e.team_no) continue;
    const scores: [number, number] = e.team_no === 1 ? [e.team_score, e.opp_score] : [e.opp_score, e.team_score];
    if (!last) { last = scores; continue; }
    const dh = scores[0] - last[0], da = scores[1] - last[1];
    last = scores;
    if (dh <= 0 && da <= 0) continue;
    const who: 1 | 2 = dh > 0 ? 1 : 2;
    const pts = dh > 0 ? dh : da;
    if (cur && cur.team === who) { cur.points += pts; cur.lastAction = e.action_number; }
    else {
      close(`Q${e.period} ${e.clock}`);
      cur = { team: who, points: pts, from: `Q${e.period} ${e.clock}`, period: e.period, startAction: e.action_number, lastAction: e.action_number };
    }
  }
  close("end");
  return runs.sort((a, b) => b.points - a.points);
}

/** The five on court for the scoring team when a run started, from that game's lineup stints. */
function lineupDuringRun(run: Run, stints: d.LineupStint[], teamId: string | null): string | null {
  if (!teamId || run.startAction == null) return null;
  const hit = stints.find((s) => s.team_id === teamId && s.start_action != null && s.end_action != null && s.start_action <= run.startAction! && run.startAction! <= s.end_action);
  return hit?.lineup_names?.map((n) => n.split(" ").slice(-1)[0]).join(", ") ?? null;
}

export const getPlayByPlay: ToolDef = {
  name: "get_play_by_play",
  description: "The play-by-play of a game. mode 'runs' finds unanswered scoring runs; 'scoring' lists every score; 'clutch' is the last five minutes of Q4/OT; 'player' is one player's actions; 'all' is the full feed for one period. Use the game in scope unless a game_key is given.",
  surfaces: ["coaches-hub"],
  input_schema: { type: "object", properties: { game_key: { type: "string" }, mode: { type: "string", enum: ["runs", "scoring", "clutch", "player", "all"] }, period: { type: "integer" }, player: { type: "string" }, last_n: { type: "integer" } }, required: ["mode"] },
  schema: z.object({ game_key: z.string().optional(), mode: z.enum(["runs", "scoring", "clutch", "player", "all"]), period: z.number().int().min(1).max(8).optional(), player: z.string().optional(), last_n: z.number().int().min(5).max(150).optional() }),
  async run(input, ctx) {
    const key = input.game_key ?? ctx.scope.gameKey;
    if (!key) return "No game in scope — ask which game, or call get_scores to find its game_key.";
    status(ctx, "Reading the play-by-play…");
    const [events, g] = await Promise.all([d.playByPlay(key, input.mode === "all" ? input.period : undefined), d.gameDetail(key)]);
    if (!events.length) return "No play-by-play for this game.";
    const home = g?.home_team ?? "Home", away = g?.away_team ?? "Away";
    const teamOf = (e: d.LiveEvent) => (e.team_no === 1 ? home : e.team_no === 2 ? away : "");
    const line = (e: d.LiveEvent) => `Q${e.period} ${e.clock ?? ""} ${teamOf(e)} — ${e.description ?? `${e.player_name ?? ""} ${e.action_type ?? ""} ${e.sub_type ?? ""}`.trim()}${e.score ? ` [${e.score}]` : e.team_score != null ? ` [${e.team_no === 1 ? `${e.team_score}-${e.opp_score}` : `${e.opp_score}-${e.team_score}`}]` : ""}`;
    if (input.mode === "runs") {
      const runs = scoringRuns(events, home, away).slice(0, 10);
      if (!runs.length) return "No run of 7+ unanswered points.";
      const stints = await d.lineupStints(null, { gameKey: key });
      const teamIds: Record<1 | 2, string | null> = { 1: events.find((e) => e.team_no === 1 && e.team_id)?.team_id ?? null, 2: events.find((e) => e.team_no === 2 && e.team_id)?.team_id ?? null };
      const withLineups = runs.map((r) => ({ ...r, lineup: lineupDuringRun(r, stints, teamIds[r.teamNo]) }));
      card(ctx, { kind: "table", title: `Scoring runs — ${home} v ${away}`, columns: ["Team", "Run", "From", "To", "On court"], rows: withLineups.map((r) => [r.team, `${r.points}-0`, r.from, r.to, r.lineup ?? "–"]), highlightCol: 1 });
      return `Unanswered runs of 7+ (on-court five is the lineup when the run began):\n` + withLineups.map((r) => `${r.team} ${r.points}-0 from ${r.from} to ${r.to}${r.lineup ? ` — on court: ${r.lineup}` : " — lineup not tracked"}`).join("\n");
    }
    let pick = events;
    if (input.mode === "scoring") pick = events.filter((e) => e.scoring && e.success !== false && (e.points ?? 0) > 0);
    if (input.mode === "clutch") pick = events.filter((e) => (e.period ?? 0) >= 4 && e.clock && (() => { const m = /^(\d+):/.exec(e.clock!); return m ? Number(m[1]) < 5 : false; })());
    if (input.mode === "player") pick = events.filter((e) => input.player && (e.player_name ?? "").toLowerCase().includes(input.player.toLowerCase()));
    if (input.period && input.mode !== "all") pick = pick.filter((e) => e.period === input.period);
    const n = input.last_n ?? (input.mode === "all" ? 80 : 60);
    const shown = pick.slice(-n);
    return `${home} v ${away}, ${input.mode}${input.period ? ` Q${input.period}` : ""}, ${shown.length} of ${pick.length} events (last ${n}):\n` + shown.map(line).join("\n");
  },
};

/**
 * The same tool on the site and in the app, limited to the free feed itself:
 * every score, one player's plays, or a period's plays. Scoring runs and the
 * clutch breakdown are analysis worked out from the feed, so they stay with
 * the Coaches Hub version (Swish+'s advanced metrics breakdown).
 */
const FEED_MODES = ["scoring", "player", "all"] as const;
export const getPlayByPlayFeed: ToolDef = {
  name: "get_play_by_play",
  description: "The play-by-play feed of a game, as shown free on the game page. mode 'scoring' lists every score with the running score; 'player' is one player's plays (give player); 'all' is the full feed for one period (give period). Use the game in scope unless a game_key is given.",
  surfaces: ["site", "page"],
  input_schema: { type: "object", properties: { game_key: { type: "string" }, mode: { type: "string", enum: [...FEED_MODES] }, period: { type: "integer" }, player: { type: "string" }, last_n: { type: "integer" } }, required: ["mode"] },
  schema: z.object({ game_key: z.string().optional(), mode: z.enum(FEED_MODES), period: z.number().int().min(1).max(8).optional(), player: z.string().optional(), last_n: z.number().int().min(5).max(150).optional() }),
  run: (input, ctx) => getPlayByPlay.run(input, ctx),
};

export const getLineups: ToolDef = {
  name: "get_lineups",
  description: "Five-man lineups for a team by minutes with net rating, for one game or the whole competition.",
  surfaces: ["coaches-hub"],
  input_schema: { type: "object", properties: { team: { type: "string" }, game_key: { type: "string" }, league: { type: "string" }, limit: { type: "integer" } }, required: ["team"] },
  schema: z.object({ team: z.string().min(2), game_key: z.string().optional(), league: z.string().optional(), limit: z.number().int().min(1).max(20).optional() }),
  async run(input, ctx) {
    const comp = await resolveLeague(ctx, input.league);
    const ids = await d.leagueFamily(comp.league_id);
    const teamRow = await d.teamIdByName(ids, input.team);
    if (!teamRow) return `No team "${input.team}" in ${comp.name}.`;
    status(ctx, `Totting up ${teamRow.name} lineups…`);
    const stints = await d.lineupStints(ids, { gameKey: input.game_key ?? (input.team ? undefined : ctx.scope.gameKey ?? undefined), teamId: teamRow.team_id });
    if (!stints.length) return `No lineup stints for ${teamRow.name}.`;
    const by = new Map<string, { names: string[]; secs: number; pf: number; pa: number; poss: number; games: Set<string> }>();
    for (const s of stints) {
      const e = by.get(s.lineup_key) ?? { names: s.lineup_names ?? [], secs: 0, pf: 0, pa: 0, poss: 0, games: new Set<string>() };
      e.secs += s.seconds_played ?? 0; e.pf += s.points_for ?? 0; e.pa += s.points_against ?? 0; e.poss += ((s.possessions_for ?? 0) + (s.possessions_against ?? 0)) / 2; e.games.add(s.game_key);
      by.set(s.lineup_key, e);
    }
    const ranked = Array.from(by.values()).sort((a, b) => b.secs - a.secs).slice(0, input.limit ?? 8)
      .map((e) => ({ ...e, mins: e.secs / 60, net: e.poss > 0 ? ((e.pf - e.pa) / e.poss) * 100 : null }));
    card(ctx, { kind: "table", title: `${teamRow.name} lineups${input.game_key ? "" : ` — ${comp.name}`}`, subtitle: "By minutes; net is per 100 possessions", columns: ["Lineup", "Min", "+/-", "Net/100", "GP"], rows: ranked.map((e) => [e.names.map((n) => n.split(" ").slice(-1)[0]).join(", "), d.fmt1(e.mins), e.pf - e.pa, e.net == null ? "–" : d.fmt1(e.net), e.games.size]), highlightCol: 3 });
    return `${teamRow.name} lineups by minutes:\n` + ranked.map((e, i) => `${i + 1}. ${e.names.join(", ")}: ${d.fmt1(e.mins)} min, ${e.pf}-${e.pa} (${e.pf - e.pa >= 0 ? "+" : ""}${e.pf - e.pa}), net ${e.net == null ? "–" : d.fmt1(e.net)} per 100 over ${e.games.size} games${e.mins < 15 ? " (small sample)" : ""}`).join("\n");
  },
};

export const suggestFollowUps: ToolDef = {
  name: "suggest_follow_ups",
  description: "Call once at the very end of your answer with three short follow-up questions the user might ask next, phrased as they would type them. They become tappable chips.",
  input_schema: { type: "object", properties: { questions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 } }, required: ["questions"] },
  schema: z.object({ questions: z.array(z.string().min(3).max(90)).min(1).max(3) }),
  async run({ questions }, ctx) {
    ctx.followUps = questions;
    // The model sometimes drafts its answer while thinking, calls this, then
    // ends with "see above". Nothing it has written so far reaches the user.
    return "Chips saved. The user has not seen any answer yet: write the full answer now, with its numbers (and, for all-time answers, the seasons covered), as your final message.";
  },
};

// ---------- shot zones ----------

type ShotArea = "rim" | "paint" | "mid" | "corner3" | "above_break3" | "three";
const SHOT_AREAS: Array<{ key: ShotArea; label: string; zones: ShotZoneKey[]; pts: number; minPerGame: number }> = [
  { key: "rim", label: "At the rim", zones: ["ra"], pts: 2, minPerGame: 1.5 },
  { key: "paint", label: "Paint (outside the restricted area)", zones: ["paint"], pts: 2, minPerGame: 1 },
  { key: "mid", label: "Mid-range", zones: ["mid"], pts: 2, minPerGame: 1 },
  { key: "corner3", label: "Corner three", zones: ["lc3", "rc3"], pts: 3, minPerGame: 0.5 },
  { key: "above_break3", label: "Above-the-break three", zones: ["lw3", "rw3"], pts: 3, minPerGame: 1.5 },
  { key: "three", label: "All threes", zones: ["lc3", "rc3", "lw3", "rw3"], pts: 3, minPerGame: 2 },
];
const AREA_KEYS = SHOT_AREAS.map((a) => a.key);
const areaDef = (k: ShotArea) => SHOT_AREAS.find((a) => a.key === k)!;

interface ShotTally { made: number; att: number; games: Set<string> }
const newTally = (): ShotTally => ({ made: 0, att: 0, games: new Set() });

/** Makes and attempts per court zone, plus the games the shots came from. */
function tallyZones(rows: d.ShotRow[]) {
  const by = new Map<ShotZoneKey, { made: number; att: number }>();
  const games = new Set<string>();
  for (const r of rows) {
    const z = shotZone(r);
    const t = by.get(z) ?? { made: 0, att: 0 };
    t.att++; if (r.success) t.made++;
    by.set(z, t); games.add(r.game_key);
  }
  const area = (k: ShotArea) => areaDef(k).zones.reduce((acc, z) => {
    const t = by.get(z); if (t) { acc.made += t.made; acc.att += t.att; } return acc;
  }, { made: 0, att: 0 });
  return { area, total: rows.length, games: games.size };
}

const pctOf = (m: number, a: number) => (a > 0 ? (m / a) * 100 : null);
const pctTxt = (v: number | null) => (v == null ? "–" : `${v.toFixed(1)}%`);

/** Which side of each game a team was: team_no 1 is the home side in shot_chart. */
function teamOfShot(results: d.ResultRow[]) {
  const sides = new Map(results.map((g) => [g.game_key, g] as const));
  return (r: d.ShotRow, opponent = false): string | null => {
    const g = sides.get(r.game_key);
    if (!g || r.team_no == null) return null;
    const home = r.team_no === 1;
    return (home !== opponent) ? g.home_team : g.away_team;
  };
}

/** One player's or team's shooting by area, beside the competition's average. */
function zoneBreakdown(ctx: ToolContext, title: string, subtitle: string, mine: d.ShotRow[], league: d.ShotRow[]): string {
  const me = tallyZones(mine);
  const lg = tallyZones(league);
  const areas = SHOT_AREAS;
  card(ctx, {
    kind: "table", title, subtitle,
    columns: ["Area", "FG", "FG%", "Share", "League FG%"],
    rows: areas.map((a) => {
      const t = me.area(a.key), l = lg.area(a.key);
      return [a.label, `${t.made}/${t.att}`, pctTxt(pctOf(t.made, t.att)), pctTxt(pctOf(t.att, me.total)), pctTxt(pctOf(l.made, l.att))];
    }),
    highlightCol: 2,
  });
  return `${title} (${subtitle}). ${me.total} field-goal attempts with a court location over ${me.games} games; free throws are not included.\n` +
    areas.map((a) => {
      const t = me.area(a.key), l = lg.area(a.key);
      return `${a.label}: ${t.made}/${t.att} (${pctTxt(pctOf(t.made, t.att))}), ${pctTxt(pctOf(t.att, me.total))} of their shots, ${d.fmt1(t.att / Math.max(1, me.games))} att/g, ${t.att ? (t.made * a.pts / t.att).toFixed(2) : "–"} points per shot; league ${pctTxt(pctOf(l.made, l.att))}`;
    }).join("\n");
}

export const getShotZones: ToolDef = {
  name: "get_shot_zones",
  description: "Shooting by court area from shot locations: at the rim (restricted area), paint outside it, mid-range, corner three, above-the-break three, all threes. Gives makes, attempts, FG%, share of shots and points per shot, against the league average. With player or team: that player's or team's breakdown. Without: a leaderboard for one area (rank_by pct, attempts per game, share of their shots, or makes per game) among players or teams, with an attempts qualifier. side=defence ranks teams by what opponents shoot against them. Use for 'at rim %', 'finishing', 'who shoots best from the corner', 'top mid-range shooters', 'shot profile', 'where does X score'. Covers the season named in league, or in scope (this season), by default; seasons \"all\" covers every season of the league with shot locations: group \"career\" (default) sums each player's or team's seasons, group \"season\" ranks the best single seasons. Free throws are not included.",
  input_schema: {
    type: "object",
    properties: {
      player: { type: "string" }, team: { type: "string" }, league: { type: "string" },
      area: { type: "string", enum: AREA_KEYS }, scope: { type: "string", enum: ["players", "teams"] },
      rank_by: { type: "string", enum: ["pct", "attempts", "share", "made"] }, side: { type: "string", enum: ["offence", "defence"] },
      min_attempts_per_game: { type: "number" }, limit: { type: "integer" },
      ...HISTORY_PROPS,
      group: { type: "string", enum: ["career", "season"], description: "With seasons \"all\": career sums across seasons (default); season ranks single seasons." },
    },
  },
  schema: z.object({
    player: z.string().min(2).optional(), team: z.string().min(2).optional(), league: z.string().optional(),
    area: z.enum(AREA_KEYS as [ShotArea, ...ShotArea[]]).optional(), scope: z.enum(["players", "teams"]).optional(),
    rank_by: z.enum(["pct", "attempts", "share", "made"]).optional(), side: z.enum(["offence", "defence"]).optional(),
    min_attempts_per_game: z.number().min(0).optional(), limit: z.number().int().min(1).max(25).optional(),
    ...HISTORY_SCHEMA, group: z.enum(["career", "season"]).optional(),
  }),
  async run(input, ctx) {
    // No league named and no page to take one from: the user picks, not the model.
    if (!input.league && !ctx.scope.leagueId && !input.player) {
      const leagues = await d.currentShotLeagues();
      return "No league was named and the page has no competition, so do not choose one. Write nothing yet: first call suggest_follow_ups with the user's question asked for three of these leagues. " +
        "Then your whole answer is one short question asking which league they mean (this season unless they say otherwise), with no numbers and no explanation of why you are asking.\n" +
        `Leagues with shot locations this season: ${leagues.map((c) => c.name).join("; ") || "none"}.`;
    }
    // A named player outside the scoped competition: find where they play.
    let comp: d.Competition | null = null;
    try { comp = await resolveLeague(ctx, input.league); } catch (e) { if (!input.player) throw e; }
    let found: d.PlayerRow[] = [];
    if (input.player) {
      if (comp) found = await d.findPlayers(input.player, await d.leagueFamily(comp.league_id));
      if (!found.length) {
        const comps = await d.visibleCompetitions();
        found = await d.findPlayers(input.player, comps.map((c) => c.league_id));
        // Same name in several competitions: take the one they last shot in.
        const q = input.player.toLowerCase();
        const name = (found.find((p) => p.full_name.toLowerCase() === q) ?? found[0])?.full_name.toLowerCase();
        const same = found.filter((p) => p.full_name.toLowerCase() === name);
        const latest = await d.latestShotLeague(same.map((p) => p.id), comps.map((c) => c.league_id));
        const pick = same.find((p) => p.league_id === latest) ?? same[0];
        if (pick) found = [pick, ...same.filter((p) => p !== pick)];
        const c = pick ? comps.find((x) => x.league_id === pick.league_id) : null;
        if (!c) return `No player named "${input.player}" found. Call search_entities to check the spelling.`;
        comp = c;
      }
    }
    const cov = input.seasons === "all" ? await coverage(ctx, comp!.league_id, "all", input.former_names) : null;
    const ids = cov ? cov.ids : await d.leagueFamily(comp!.league_id);
    const where = cov ? cov.title : comp!.name;
    const head = cov
      ? `All seasons with shot locations, ${cov.title}. ${cov.note}\n`
      : `${comp!.name}, ${d.seasonLabel(comp!)} season only (seasons "all" covers every season).\n`;
    status(ctx, cov ? `Reading shot locations from every season of ${cov.title.split(",")[0]}…` : `Reading shot locations in ${comp!.name}…`);
    const all = cov ? await d.shotsAcross(ids) : await d.shots(ids);
    if (!all.length) return `${head}No shot locations recorded here (these games come from box scores without a shot chart).`;
    /** "2019-20 to 2025-26 (6 seasons with shot locations)" — which seasons the shots really came from. */
    const shotSeasons = (rows: d.ShotRow[]) => {
      if (!cov) return "";
      const tags = Array.from(new Set(rows.map((r) => cov.tag(r.league_id)).filter(Boolean))).sort();
      return tags.length ? `${tags.length} season${tags.length === 1 ? "" : "s"} with shot locations: ${tags[0]}${tags.length > 1 ? ` to ${tags[tags.length - 1]}` : ""}. ` : "";
    };

    if (input.player) {
      const q = input.player.toLowerCase();
      const best = found.find((p) => p.full_name.toLowerCase() === q) ?? found[0];
      let pids = new Set(found.filter((p) => p.full_name.toLowerCase() === best.full_name.toLowerCase()).map((p) => p.id));
      if (cov) {
        // Every season's player row for this person: identical full name, or a linked identity.
        const key = d.personKey(best.full_name);
        const rows = await d.findPlayers(best.full_name, ids, 200);
        const sameName = rows.filter((p) => (key ? d.personKey(p.full_name) === key : p.full_name === best.full_name)).map((p) => p.id);
        pids = new Set(await d.identityMates([...Array.from(pids), ...sameName]));
      }
      const mine = all.filter((r) => r.player_id && pids.has(r.player_id));
      if (!mine.length) return `${head}${best.full_name} has no located shots in ${where}.`;
      addNav(ctx, { label: best.full_name, href: playerPath({ full_name: best.full_name, id: best.id }) ?? "", kind: "player" });
      return head + shotSeasons(mine) + zoneBreakdown(ctx, `${best.full_name} — shot zones`, cov ? where : `${best.team_name ?? ""}${best.team_name ? " · " : ""}${comp!.name}`, mine, all);
    }

    const results = cov ? await d.finalResultsAcross(ids) : await d.finalResults(ids);
    const teamOf = teamOfShot(results);
    const defence = input.side === "defence";
    const teamMatch = (t: string) => d.isSameTeam(t, input.team!) || t.toLowerCase().includes(input.team!.toLowerCase());

    if (input.team && !input.area) {
      const mine = all.filter((r) => { const t = teamOf(r, defence); return !!t && teamMatch(t); });
      if (!mine.length) return `${head}No located shots for "${input.team}" in ${where}.`;
      const name = teamOf(mine[mine.length - 1], defence)!;
      addNav(ctx, { label: name, href: teamPath(name, comp!.slug) ?? "", kind: "team" });
      return head + shotSeasons(mine) + zoneBreakdown(ctx, `${cov ? clubDisplayName(name) : name} — ${defence ? "opponents' shots" : "shot zones"}`, where, mine, all);
    }

    // Leaderboard for one area.
    const area = areaDef(input.area ?? "rim");
    const rankBy = input.rank_by ?? "pct";
    const scope = input.scope ?? (input.team || defence ? "teams" : "players");
    const limit = input.limit ?? 10;
    const group: "career" | "season" | null = cov ? (input.group ?? "career") : null;
    type Entry = { name: string; team: string; id: string | null; all: number; a: ShotTally; leagues: Set<string>; teams: Map<string, number> };
    const groups = new Map<string, Entry>();
    /** player_id → who (that season's name and team) and which person they are across seasons. */
    const who = new Map<string, { name: string; team: string; person: string; date: string }>();
    /** person → the newest name and id, so a career row reads as the player is known now. */
    const latestOf = new Map<string, { name: string; id: string; date: string }>();
    if (scope === "players") {
      const games = cov ? await d.playerGamesAcross(ids, { team: input.team }) : await d.playerGames(ids, { team: input.team });
      const person = cov ? d.personGrouper(games, await d.identityOf(games.map((g) => g.player_id ?? ""))) : (g: { player_id: string | null }) => g.player_id ?? "";
      for (const g of games) {
        if (!g.player_id) continue;
        const date = g.game_date ?? "";
        const prev = who.get(g.player_id);
        const p = person(g);
        if (!prev || date > prev.date) who.set(g.player_id, { name: g.player_name, team: g.team_name, person: p, date });
        const l = latestOf.get(p);
        if (!l || date > l.date) latestOf.set(p, { name: g.player_name, id: g.player_id, date });
      }
    }
    for (const r of all) {
      let key: string, name: string, team: string, id: string | null = null;
      if (scope === "players") {
        if (!r.player_id) continue;
        const w = who.get(r.player_id);
        if (!w) continue; // outside the team filter, or no box score
        const l = latestOf.get(w.person);
        key = group === "season" ? `${w.person}#${r.league_id}` : w.person;
        name = group === "career" ? l?.name ?? w.name : w.name;
        id = group === "career" ? l?.id ?? r.player_id : r.player_id;
        team = w.team;
      } else {
        const t = teamOf(r, defence);
        if (!t) continue;
        if (input.team && !teamMatch(t)) continue;
        key = group === "career" ? d.teamClubKey(t) : group === "season" ? `${t}#${r.league_id}` : t;
        name = group === "career" ? clubDisplayName(t) : t; team = "";
      }
      const e = groups.get(key) ?? { name, team, id, all: 0, a: newTally(), leagues: new Set<string>(), teams: new Map<string, number>() };
      e.all++; e.a.games.add(r.game_key); e.leagues.add(r.league_id);
      if (team) e.teams.set(team, (e.teams.get(team) ?? 0) + 1);
      if (area.zones.includes(shotZone(r))) { e.a.att++; if (r.success) e.a.made++; }
      groups.set(key, e);
    }
    const list = Array.from(groups.values());
    const maxGames = Math.max(0, ...list.map((e) => e.a.games.size));
    // Games qualifier: half the busiest player's games in the season (as on a season
    // leaderboard); for careers, the same capped at 30 games.
    const mostInSeason = new Map<string, number>();
    for (const e of list) for (const l of Array.from(e.leagues)) mostInSeason.set(l, Math.max(mostInSeason.get(l) ?? 0, e.a.games.size));
    const minGamesOf = (e: Entry) => scope === "teams" ? 1
      : group === "career" ? Math.min(30, minGamesDefault(maxGames))
      : group === "season" ? minGamesDefault(mostInSeason.get(Array.from(e.leagues)[0]) ?? e.a.games.size)
      : minGamesDefault(maxGames);
    const minPerGame = input.min_attempts_per_game ?? (rankBy === "pct" ? area.minPerGame : 0);
    // A percentage on a dozen shots is noise: when ranking FG%, a shooter also
    // needs a quarter of the busiest shooter's attempts here (and at least 6).
    const maxAtt = Math.max(0, ...list.map((e) => e.a.att));
    const minAtt = rankBy === "pct" && input.min_attempts_per_game == null ? Math.max(6, Math.ceil(maxAtt * 0.25)) : 1;
    const value = (e: Entry) => {
      const g = Math.max(1, e.a.games.size);
      if (rankBy === "attempts") return e.a.att / g;
      if (rankBy === "made") return e.a.made / g;
      if (rankBy === "share") return pctOf(e.a.att, e.all);
      return pctOf(e.a.made, e.a.att);
    };
    const ranked = list
      .filter((e) => e.a.games.size >= minGamesOf(e) && e.a.att / Math.max(1, e.a.games.size) >= minPerGame && e.a.att >= minAtt)
      .map((e) => ({ e, v: value(e) }))
      .filter((x) => x.v != null)
      .sort((a, b) => (defence && rankBy === "pct" ? a.v! - b.v! : b.v! - a.v!))
      .slice(0, limit);
    const lg = tallyZones(all).area(area.key);
    const gamesQual = scope === "teams" ? "" : group === "season" ? "min half the games of the busiest player that season" : `min ${minGamesOf(list[0] ?? ({} as Entry))} ${group === "career" ? "career " : ""}games`;
    const qual = [gamesQual, minPerGame ? `${minPerGame} ${area.label.toLowerCase()} attempts/g` : "", minAtt > 1 ? `${minAtt} attempts in all` : ""].filter(Boolean).join(", ");
    if (!ranked.length) return `${head}No qualifying ${scope} for ${area.label} (${qual}).`;
    const RANK_LABEL: Record<string, string> = { pct: "FG%", attempts: "attempts per game", made: "makes per game", share: "share of shots" };
    const what = RANK_LABEL[rankBy as string];
    const fmtV = (v: number) => (rankBy === "pct" || rankBy === "share" ? `${v.toFixed(1)}%` : d.fmt1(v));
    const clubs = (e: Entry, n = 2) => {
      // One name per club: "Glasgow Rocks" and "Radisson Red Glasgow Rocks" are the same side.
      const byClub = new Map<string, { name: string; n: number }>();
      for (const [t, n] of Array.from(e.teams.entries())) {
        const k = d.teamClubKey(t);
        const c = byClub.get(k) ?? { name: clubDisplayName(t), n: 0 };
        c.n += n; byClub.set(k, c);
      }
      const uniq = Array.from(byClub.values()).sort((a, b) => b.n - a.n).map((c) => c.name);
      return uniq.slice(0, n).join(", ") + (uniq.length > n ? ` +${uniq.length - n}` : "");
    };
    const seasonsOf = (e: Entry) => `${e.leagues.size} season${e.leagues.size === 1 ? "" : "s"}`;
    const context = (e: Entry) => {
      if (group === "career") return [scope === "players" ? clubs(e) : "", seasonsOf(e)].filter(Boolean).join(" · ");
      if (group === "season") return [e.team ? clubDisplayName(e.team) : "", cov!.tag(Array.from(e.leagues)[0])].filter(Boolean).join(" · ");
      return e.team;
    };
    const groupWhat = group === "career" ? ", all seasons together" : group === "season" ? ", best single seasons" : "";
    card(ctx, {
      kind: "leaderboard",
      title: `${area.label} ${what}${defence ? " allowed" : ""}${groupWhat} — ${input.team && scope === "players" ? input.team : where}`,
      unit: rankBy === "pct" || rankBy === "share" ? "%" : "per game",
      rows: ranked.map((x, i) => ({
        rank: i + 1, name: x.e.name,
        sub: `${context(x.e) ? `${context(x.e)} · ` : ""}${x.e.a.made}/${x.e.a.att} · ${x.e.a.games.size} GP`,
        value: fmtV(x.v!),
      })),
    });
    const top = ranked[0].e;
    if (scope === "players" && top.id) addNav(ctx, { label: top.name, href: playerPath({ full_name: top.name, id: top.id }) ?? "", kind: "player" });
    addNav(ctx, leagueNav(comp!));
    return `${head}${shotSeasons(all)}${area.label} ${what}${defence ? " allowed (lowest first)" : ""}${groupWhat}, ${scope}, ${qual}. League average ${area.label.toLowerCase()} FG% ${pctTxt(pctOf(lg.made, lg.att))} (${lg.made}/${lg.att})${cov ? " over these seasons" : ""}. From shot locations; free throws not included.\n` +
      ranked.map((x, i) => `${i + 1}. ${x.e.name}${context(x.e) ? ` (${context(x.e)})` : ""} ${fmtV(x.v!)} — ${x.e.a.made}/${x.e.a.att} in ${x.e.a.games.size} games, ${pctTxt(pctOf(x.e.a.att, x.e.all))} of ${defence ? "opponents'" : "their"} shots`).join("\n");
  },
};

// ---------- spells: a streak (or any run of games) against the games before it ----------

const lineOf = (g: d.TeamGame): TeamStatLine => ({
  ...toStatLine({}),
  pts: Number(g.pts) || 0, fgm: Number(g.fgm) || 0, fga: Number(g.fga) || 0, tpm: Number(g.tpm) || 0, tpa: Number(g.tpa) || 0,
  ftm: Number(g.ftm) || 0, fta: Number(g.fta) || 0, oreb: Number(g.oreb) || 0, dreb: Number(g.dreb) || 0, ast: Number(g.ast) || 0,
  tov: Number(g.tov) || 0, stl: Number(g.stl) || 0, blk: Number(g.blk) || 0, paint: Number(g.pitp) || 0,
  fastbreak: Number(g.fastbreak_pts) || 0, secondChance: Number(g.second_chance_pts) || 0,
  offTurnovers: Number(g.pts_off_turnovers) || 0, bench: Number(g.bench_pts) || 0,
});

const dayOf = (iso: string) => iso.slice(0, 10);

export const compareSpellsTool: ToolDef = {
  name: "compare_spells",
  description: "Compare one team against itself across two runs of games: by default its current winning or losing streak against the same number of games just before it. Also: its last N games vs the N before, its longest win/loss streak of the season vs the games before, or any two date ranges. Use for 'what changed during X's win streak', 'how are X different lately', 'X before and after', 'form compared with earlier'.",
  input_schema: {
    type: "object",
    properties: {
      team: { type: "string" },
      league: { type: "string" },
      spell: { type: "string", enum: ["current_streak", "last_games", "longest_win_streak", "longest_losing_streak", "dates"], description: "Which games make up the spell. Default current_streak." },
      games: { type: "integer", minimum: 1, maximum: 30, description: "For last_games: how many." },
      from: { type: "string", description: "For dates: first day of the spell, YYYY-MM-DD." },
      to: { type: "string", description: "For dates: last day of the spell, YYYY-MM-DD." },
      before_games: { type: "integer", minimum: 1, maximum: 40, description: "How many games before the spell to compare with. Default: the same number as the spell." },
      before_from: { type: "string", description: "Instead of before_games: first day of the comparison spell, YYYY-MM-DD." },
      before_to: { type: "string", description: "Last day of the comparison spell, YYYY-MM-DD." },
    },
    required: ["team"],
  },
  schema: z.object({
    team: z.string().min(2), league: z.string().optional(),
    spell: z.enum(["current_streak", "last_games", "longest_win_streak", "longest_losing_streak", "dates"]).optional(),
    games: z.number().int().min(1).max(30).optional(), from: z.string().optional(), to: z.string().optional(),
    before_games: z.number().int().min(1).max(40).optional(), before_from: z.string().optional(), before_to: z.string().optional(),
  }),
  async run(input, ctx) {
    const comp = await resolveLeague(ctx, input.league);
    status(ctx, `Looking at ${input.team}'s spells…`);
    const ids = await d.leagueFamily(comp.league_id);
    const rows = await d.teamGames(ids);
    const name = rows.find((r) => d.isSameTeam(r.team_name, input.team))?.team_name
      ?? rows.find((r) => r.team_name.toLowerCase().includes(input.team.toLowerCase()))?.team_name;
    if (!name) return `No team matching "${input.team}" with completed games in ${comp.name}.`;
    const games: FormGame[] = pairTeamGames(rows, {
      gameKey: (r) => r.game_key, name: (r) => r.team_name, date: (r) => r.game_date ?? "", side: (r) => Number(r.side), line: lineOf,
    }, (r) => d.isSameTeam(r.team_name, name));
    if (games.length < 2) return `${name} has ${games.length} completed game${games.length === 1 ? "" : "s"} in ${comp.name}: not enough to compare spells.`;

    const n = games.length;
    const mode = input.spell ?? "current_streak";
    let during: SpellRange | null = null;
    let label = "Spell";
    if (mode === "current_streak") {
      const run = currentRun(games, 2);
      if (run) { during = { start: run.start, end: run.end }; label = `Current ${describeRun(run)}`; }
      else { during = { start: Math.max(1, n - 3), end: n - 1 }; label = `Last ${n - during.start} games (no streak on: latest result ${resultOf(games[n - 1]) ?? "T"})`; }
    } else if (mode === "last_games") {
      const k = Math.min(input.games ?? 5, n - 1);
      during = { start: n - k, end: n - 1 }; label = `Last ${k} games`;
    } else if (mode === "longest_win_streak" || mode === "longest_losing_streak") {
      const want = mode === "longest_win_streak" ? "W" : "L";
      const run = runsOf(games, 2).filter((r) => r.result === want).sort((a, b) => b.length - a.length || b.start - a.start)[0];
      if (!run) return `${name} has had no ${want === "W" ? "winning" : "losing"} streak of two or more in ${comp.name}.`;
      during = { start: run.start, end: run.end }; label = `Longest ${describeRun(run)}`;
    } else {
      if (!input.from) return "For spell 'dates', give from (and optionally to) as YYYY-MM-DD.";
      const idx = games.map((g, i) => ({ g, i })).filter(({ g }) => dayOf(g.date) >= input.from! && (!input.to || dayOf(g.date) <= input.to!)).map(({ i }) => i);
      if (!idx.length) return `${name} played no games between ${input.from} and ${input.to ?? "now"}.`;
      during = { start: idx[0], end: idx[idx.length - 1] }; label = `${d.ukDate(games[idx[0]].date)} – ${d.ukDate(games[idx[idx.length - 1]].date)}`;
    }

    let before: SpellRange | null = null;
    if (input.before_from) {
      const idx = games.map((g, i) => ({ g, i })).filter(({ g }) => dayOf(g.date) >= input.before_from! && (!input.before_to || dayOf(g.date) <= input.before_to!)).map(({ i }) => i);
      if (idx.length) before = { start: idx[0], end: idx[idx.length - 1] };
    } else {
      before = spellBefore(during, input.before_games ?? during.end - during.start + 1);
    }
    if (!before) return `${label}: it covers every game ${name} have played in ${comp.name} (${sliceOf(games, during).filter((g) => resultOf(g) === "W").length}-${sliceOf(games, during).filter((g) => resultOf(g) === "L").length}), so there are no earlier games to compare with. Offer last_games with a smaller number (e.g. last 3 vs the 3 before) instead.`;

    const cmp = compareSpells(sliceOf(games, before), sliceOf(games, during));
    const spellGames = sliceOf(games, during);
    const beforeGames = sliceOf(games, before);
    const rec = (w: { wins: number; losses: number }) => `${w.wins}-${w.losses}`;
    const range = (list: FormGame[]) => `${d.ukDate(list[0].date)}–${d.ukDate(list[list.length - 1].date)}`;
    card(ctx, {
      kind: "compare",
      title: `${name} · ${label}`,
      a: `Before (${beforeGames.length}, ${rec(cmp.before)})`,
      b: `Spell (${spellGames.length}, ${rec(cmp.during)})`,
      rows: cmp.rows.map((r) => ({
        label: r.label, a: r.beforeText, b: r.duringText,
        better: r.neutral || r.change == null || r.change === 0 ? null : (r.lowerIsBetter ? r.change < 0 : r.change > 0) ? "b" : "a",
      })),
      footer: `${range(beforeGames)} vs ${range(spellGames)} · ${comp.name}`,
    });
    addNav(ctx, { label: name, href: teamPath(name, comp.slug) ?? "", kind: "team" });
    if (comp.slug) addNav(ctx, { label: "Compare spells", href: `/league/${comp.slug}?section=comparison&compare=form&t1=${encodeURIComponent(name)}`, kind: "competition" });
    const lines = (list: FormGame[]) => list.map((g) => `${d.ukDate(g.date)} ${resultOf(g) ?? "T"} ${g.own.pts}-${g.opp.pts} v ${g.opponent}`).join("; ");
    return [
      `${name} — ${comp.name}. Spell: ${label}, ${rec(cmp.during)} (${range(spellGames)}). Compared with the ${beforeGames.length} game${beforeGames.length === 1 ? "" : "s"} before: ${rec(cmp.before)} (${range(beforeGames)}).`,
      `Spell games: ${lines(spellGames)}`,
      `Before games: ${lines(beforeGames)}`,
      `Stats (before → spell): ${cmp.rows.map((r) => `${r.label} ${r.beforeText} → ${r.duringText}`).join("; ")}`,
      cmp.shifts.length ? `Biggest changes (past the noise threshold): ${cmp.shifts.slice(0, 5).map(shiftSentence).join("; ")}` : "No stat moved past its noise threshold between the two spells.",
      spellGames.length < 3 || beforeGames.length < 3 ? "Small samples: say these are a few games each." : "",
      "The user can adjust either spell on the league page's Compare → Streaks & spells.",
    ].filter(Boolean).join("\n");
  },
};

export const ALL_TOOLS: ToolDef[] = [searchEntities, getStandings, getLeaders, getPlayer, getTeam, compare, compareSpellsTool, getScores, getGame, getOnOff, getShotZones, getGameRecords, getCompetitionHistory, getPlayerCareer, getPlayByPlay, getPlayByPlayFeed, getLineups, suggestFollowUps];

export function toolsFor(surface: AskSurface): ToolDef[] {
  return ALL_TOOLS.filter((t) => !t.surfaces || t.surfaces.includes(surface));
}
