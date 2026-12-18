import type { Express, Request, Response } from "express";
import { supabaseAdmin as db } from "./supabaseServiceClient";
import { computeStandings, gameState, type ResultRow, type StandingRow } from "./askSwish/data";
import { clubDisplayName, feedName, sideName, teamClubKey } from "@shared/teamIdentity";
import { competitionTag, teamCode } from "@shared/gameAlerts";
import type { TeamWidgetGame, TeamWidgetPayload, TeamWidgetSide } from "@shared/teamWidget";

/**
 * GET /api/public/widget/team?team=<name>&league=<league_id>
 *
 * The app's home-screen Team widget: one followed team's record, standing,
 * last two results, next two games and the top performers of the last game.
 * Public data only, so no sign-in; the widget calls it on its own timeline.
 *
 * `team` and `league` are the follow's label and league_id. The league picks
 * the side (the men's and the women's SLB both have a "London Lions"); games
 * then come from every public competition that side plays in, cups included,
 * so a season rollover or a cup tie still shows up as the next game.
 */

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; body: TeamWidgetPayload }>();
const SITE_URL = (process.env.SITE_URL || "https://swishassistant.com").replace(/\/$/, "");

interface Comp { league_id: string; name: string; gender: string | null; is_public: boolean | null; logo_url: string | null }
interface Sched { game_key: string; league_id: string; hometeam: string; awayteam: string; matchtime: string | null; status: string | null; competitionname: string | null; pool: string | null }

const isCup = (name?: string | null) => /\b(cup|trophy|play-?offs?|final four)\b/i.test(name || "");
const isWomen = (c?: Comp | null) => /^women/i.test(c?.gender || "") || /\b(women|wnbl|wbbl|weabl)\b/i.test(c?.name || "");

/** A stored logo path → a public URL, resized so the widget never pulls an 8000px file. */
function logoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  let url: string;
  if (/^https?:\/\//.test(path)) url = path;
  else if (path.startsWith("/")) url = `${SITE_URL}${path}`;
  else url = db.storage.from("team-logos").getPublicUrl(path).data.publicUrl;
  const stored = "/storage/v1/object/public/";
  if (!url.includes(stored)) return url;
  const small = new URL(url.replace(stored, "/storage/v1/render/image/public/"));
  small.searchParams.set("width", "160");
  small.searchParams.set("height", "160");
  small.searchParams.set("resize", "contain");
  return small.toString();
}

/** The part of a name every spelling of the club shares: "Bristol Flyers Senior Women" → "Bristol Flyers". */
function searchCore(name: string): string {
  return feedName(clubDisplayName(name)).replace(/\s+(II|III|IV|Women)$/i, "").replace(/[%,()]/g, " ").trim();
}

/** "London Lions Senior Men II" → "London Lions II", "Bristol Flyers Senior Women" → "Bristol Flyers Women". */
const displayName = (name: string) =>
  clubDisplayName(name).replace(/\s+Senior\s+Men(?=\s+I{2,3}\b)/i, "").replace(/\s+Senior\s+Women\b/i, " Women").replace(/\s{2,}/g, " ").trim();

const standingsCache = new Map<string, { at: number; rows: Array<StandingRow & { pool: string | null }> }>();

/** Standings for one competition from its final results; pool kept per team so groups can be split out. */
async function standingsFor(leagueId: string): Promise<Array<StandingRow & { pool: string | null }>> {
  const hit = standingsCache.get(leagueId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const { data, error } = await db
    .from("v_game_results")
    .select("game_key, league_id, home_team, away_team, home_score, away_score, match_time, game_status, pool")
    .eq("league_id", leagueId)
    .eq("game_status", "Final")
    .order("match_time", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`widget standings: ${error.message}`);
  const results = (data || []) as Array<ResultRow & { pool: string | null }>;
  const poolOf = new Map<string, string>();
  for (const r of results) {
    if (!r.pool) continue;
    poolOf.set(r.home_team, r.pool);
    poolOf.set(r.away_team, r.pool);
  }
  const rows = computeStandings(results).map((s) => ({ ...s, pool: poolOf.get(s.team) ?? null }));
  standingsCache.set(leagueId, { at: Date.now(), rows });
  return rows;
}

const record = (rows: StandingRow[], name: string) => {
  const key = teamClubKey(name);
  const r = rows.find((s) => teamClubKey(s.team) === key);
  return r ? `${r.wins}-${r.losses}` : null;
};

export async function buildTeamWidget(team: string, leagueId: string | null): Promise<TeamWidgetPayload | null> {
  // The followed side, named the way identity rules expect ("London Lions Women").
  const followComp = leagueId
    ? ((await db.from("competitions").select("league_id, name, gender, is_public, logo_url").eq("league_id", leagueId).maybeSingle()).data as Comp | null)
    : null;
  const women = isWomen(followComp) || /\bwomen\b/i.test(team);
  const ourKey = teamClubKey(sideName(team, women ? "Women" : null));

  const now = Date.now();
  const core = searchCore(team);
  if (core.length < 3) return null;
  const { data: schedData, error } = await db
    .from("game_schedule")
    .select("game_key, league_id, hometeam, awayteam, matchtime, status, competitionname, pool")
    .gte("matchtime", new Date(now - 200 * 864e5).toISOString())
    .lte("matchtime", new Date(now + 120 * 864e5).toISOString())
    .or(`hometeam.ilike.%${core}%,awayteam.ilike.%${core}%`)
    .not("league_id", "is", null)
    .order("matchtime", { ascending: true })
    .limit(400);
  if (error) throw new Error(`widget schedule: ${error.message}`);
  const candidates = (schedData || []) as Sched[];

  const compIds = Array.from(new Set(candidates.map((g) => g.league_id).concat(leagueId ? [leagueId] : [])));
  const { data: compData } = compIds.length
    ? await db.from("competitions").select("league_id, name, gender, is_public, logo_url").in("league_id", compIds)
    : { data: [] };
  const comps = new Map(((compData || []) as Comp[]).map((c) => [c.league_id, c]));

  const sided = (name: string, lid: string) => sideName(name, isWomen(comps.get(lid)) ? "Women" : null);
  const ours = (g: Sched) => {
    const c = comps.get(g.league_id);
    if (!c || c.is_public === false) return false;
    return teamClubKey(sided(g.hometeam, g.league_id)) === ourKey || teamClubKey(sided(g.awayteam, g.league_id)) === ourKey;
  };
  const games = candidates.filter(ours);
  if (!games.length && !followComp) return null;

  const isHomeIn = (g: Sched) => teamClubKey(sided(g.hometeam, g.league_id)) === ourKey;
  const ourName = (g: Sched) => (isHomeIn(g) ? g.hometeam : g.awayteam);

  // Scores for anything that has started.
  const started = games.filter((g) => g.matchtime && new Date(g.matchtime).getTime() <= now + 15 * 60 * 1000);
  const { data: resData } = started.length
    ? await db.from("v_game_results").select("game_key, home_score, away_score, game_status").in("game_key", started.slice(-60).map((g) => g.game_key))
    : { data: [] };
  const scores = new Map(((resData || []) as Array<{ game_key: string; home_score: number | null; away_score: number | null; game_status: string | null }>).map((r) => [r.game_key, r]));

  const stateOf = (g: Sched): "final" | "live" | "upcoming" | null => {
    const s = (g.status || "").toLowerCase();
    if (s === "postponed" || s === "cancelled") return null;
    const sc = scores.get(g.game_key);
    if (s === "final" || (sc?.game_status || "").toLowerCase() === "final") return "final";
    return gameState(g.status, g.matchtime, sc?.home_score != null);
  };

  const finals = games.filter((g) => stateOf(g) === "final" && scores.get(g.game_key)?.home_score != null).reverse();
  const coming = games.filter((g) => {
    const st = stateOf(g);
    return st === "live" || (st === "upcoming" && g.matchtime && new Date(g.matchtime).getTime() > now - 3 * 3600 * 1000);
  });

  // Standings come from the side's main league this season: the one (never a
  // cup) it plays the most games in. A team followed from a side competition
  // (Bristol from the ENBL page) still shows its domestic table, so the header
  // agrees with its domestic games. Ties go to the follow's own league, then
  // the latest one.
  const leagueGames = games.filter((g) => !isCup(g.competitionname || comps.get(g.league_id)?.name));
  const latestLeague = [...leagueGames].reverse().find((g) => stateOf(g) === "final" || g.matchtime && new Date(g.matchtime).getTime() > now)?.league_id;
  const gamesIn = new Map<string, number>();
  for (const g of leagueGames) gamesIn.set(g.league_id, (gamesIn.get(g.league_id) ?? 0) + 1);
  const rank = (lid: string) => (gamesIn.get(lid) ?? 0) * 4 + (lid === leagueId ? 2 : 0) + (lid === latestLeague ? 1 : 0);
  const standingLeague = Array.from(gamesIn.keys()).sort((a, b) => rank(b) - rank(a))[0] ?? null;

  let standing: TeamWidgetPayload["standing"] = null;
  let ourRecord: string | null = null;
  let form = "";
  const tables = new Map<string, StandingRow[]>();
  const tableFor = async (lid: string) => {
    if (!tables.has(lid)) tables.set(lid, isCup(comps.get(lid)?.name) ? [] : await standingsFor(lid));
    return tables.get(lid)!;
  };

  if (standingLeague) {
    const all = await standingsFor(standingLeague);
    tables.set(standingLeague, all);
    const mine = all.find((s) => teamClubKey(sided(s.team, standingLeague)) === ourKey);
    if (mine) {
      const table = mine.pool ? all.filter((s) => s.pool === mine.pool) : all;
      const pos = table.indexOf(mine) + 1;
      const leader = table[0];
      const gb = ((leader.wins - mine.wins) + (mine.losses - leader.losses)) / 2;
      const comp = comps.get(standingLeague);
      ourRecord = `${mine.wins}-${mine.losses}`;
      form = mine.last5;
      standing = {
        position: pos,
        of: table.length,
        gamesBehind: gb,
        label: mine.pool ? `Group ${mine.pool}` : competitionTag(comp?.name) ?? "League",
        competition: comp?.name ?? null,
        streak: mine.streak,
      };
    }
  }

  // Logos: the competition's own team row first, then the club's logo from another season.
  const names = Array.from(new Set(games.flatMap((g) => [g.hometeam, g.awayteam])));
  const { data: logoRows } = names.length
    ? await db.from("teams").select("name, league_id, logo_url").in("name", names).not("logo_url", "is", null).limit(1000)
    : { data: [] };
  const logos = (logoRows || []) as Array<{ name: string; league_id: string; logo_url: string }>;
  // Short codes as the feed spells them ("SHE", "LIO"), most used per competition;
  // the name's first letters only when the feed has none.
  const { data: codeRows } = names.length
    ? await db.from("team_stats").select("name, code, league_id").in("name", names).in("league_id", compIds).limit(3000)
    : { data: [] };
  const codeCounts = new Map<string, Map<string, number>>();
  for (const r of (codeRows || []) as Array<{ name: string; code: string | null; league_id: string }>) {
    const c = (r.code || "").trim();
    if (!/^[A-Z0-9]{2,4}$/.test(c)) continue;
    for (const k of [`${r.league_id}|${r.name}`, r.name]) {
      const m = codeCounts.get(k) ?? new Map<string, number>();
      m.set(c, (m.get(c) ?? 0) + 1);
      codeCounts.set(k, m);
    }
  }
  const top = (m?: Map<string, number>) => (m ? Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined);
  const codeFor = (name: string, lid?: string | null) => top(codeCounts.get(`${lid}|${name}`)) ?? top(codeCounts.get(name)) ?? teamCode(name);

  // The followed side keeps one name and code everywhere (ENBL spells Bristol "BRS").
  const anchor = [...games].reverse().find((g) => g.league_id === standingLeague) ?? games[games.length - 1] ?? null;
  const leagueForLogo = standingLeague ?? anchor?.league_id ?? leagueId;
  const ourStored = anchor ? ourName(anchor) : team;

  // A side the widget shows with no logo under that exact name ("Gloucester City
  // Kings Senior Men") takes its club's logo from another row ("Gloucester City Kings").
  const shown = new Set([ourStored, ...[...finals.slice(0, 2), ...coming.slice(0, 2)].flatMap((g) => [g.hometeam, g.awayteam])]);
  const clubLogos = new Map<string, string>();
  await Promise.all(
    Array.from(shown)
      .filter((n) => !logos.some((r) => r.name === n))
      .map(async (n) => {
        const core = searchCore(n);
        if (core.length < 3) return;
        const { data } = await db.from("teams").select("name, logo_url").ilike("name", `%${core}%`).not("logo_url", "is", null).limit(40);
        const hit = ((data || []) as Array<{ name: string; logo_url: string }>).find((r) => teamClubKey(r.name) === teamClubKey(n));
        if (hit) clubLogos.set(n, hit.logo_url);
      }),
  );

  const logoFor = (name: string, lid: string) =>
    logoUrl((logos.find((r) => r.name === name && r.league_id === lid) ?? logos.find((r) => r.name === name))?.logo_url ?? clubLogos.get(name));
  const ourCode = codeFor(ourStored, leagueForLogo);

  const side = async (name: string, g: Sched, score: number | null): Promise<TeamWidgetSide> => ({
    name: teamClubKey(sided(name, g.league_id)) === ourKey ? displayName(ourStored) : displayName(name),
    code: teamClubKey(sided(name, g.league_id)) === ourKey ? ourCode : codeFor(name, g.league_id),
    logo: logoFor(name, g.league_id),
    score,
    record: g.league_id === standingLeague || !isCup(comps.get(g.league_id)?.name) ? record(await tableFor(g.league_id), name) : null,
    isUs: teamClubKey(sided(name, g.league_id)) === ourKey,
  });

  const game = async (g: Sched): Promise<TeamWidgetGame> => {
    const sc = scores.get(g.game_key);
    const st = stateOf(g) ?? "upcoming";
    const home = await side(g.hometeam, g, st === "upcoming" ? null : sc?.home_score ?? null);
    const away = await side(g.awayteam, g, st === "upcoming" ? null : sc?.away_score ?? null);
    const us = home.isUs ? home : away, them = home.isUs ? away : home;
    return {
      gameKey: g.game_key,
      time: g.matchtime,
      state: st,
      isHome: home.isUs,
      competition: competitionTag(g.competitionname || comps.get(g.league_id)?.name),
      home,
      away,
      result: st === "final" && us.score != null && them.score != null ? (us.score > them.score ? "W" : "L") : null,
    };
  };

  const last = await Promise.all(finals.slice(0, 2).map(game));
  const next = await Promise.all(coming.slice(0, 2).map(game));

  // Top performers of the last game, our side only.
  let performers: TeamWidgetPayload["performers"] = null;
  if (finals[0]) {
    const g = finals[0];
    const { data: lines } = await db
      .from("v_player_game_log")
      .select("player_name, pts, reb, ast")
      .eq("game_key", g.game_key)
      .eq("team_name", ourName(g))
      .order("pts", { ascending: false })
      .limit(2);
    const players = ((lines || []) as Array<{ player_name: string; pts: number; reb: number; ast: number }>).map((p) => {
      const parts = (p.player_name || "").trim().replace(/\s*-\s*/g, "-").split(/\s+/);
      return { first: parts.length > 1 ? parts.slice(0, -1).join(" ") : "", last: parts[parts.length - 1] || p.player_name, pts: p.pts ?? 0, reb: p.reb ?? 0, ast: p.ast ?? 0 };
    });
    if (players.length) {
      const opp = isHomeIn(g) ? g.awayteam : g.hometeam;
      performers = { gameKey: g.game_key, isHome: isHomeIn(g), opponent: { code: codeFor(opp, g.league_id), logo: logoFor(opp, g.league_id) }, players };
    }
  }

  return {
    team: {
      name: displayName(ourStored),
      code: ourCode,
      logo: (leagueForLogo ? logoFor(ourStored, leagueForLogo) : null) ?? logoUrl(followComp?.logo_url),
    },
    record: ourRecord,
    form,
    standing,
    last,
    next,
    performers,
    updatedAt: new Date().toISOString(),
  };
}

export function registerTeamWidgetRoutes(app: Express) {
  app.get("/api/public/widget/team", async (req: Request, res: Response) => {
    const team = typeof req.query.team === "string" ? req.query.team.trim().slice(0, 120) : "";
    const league = typeof req.query.league === "string" && /^[0-9a-f-]{36}$/i.test(req.query.league) ? req.query.league : null;
    if (!team) return res.status(400).json({ error: "team is required" });
    const key = `${team.toLowerCase()}|${league ?? ""}`;
    try {
      const hit = cache.get(key);
      const body = hit && Date.now() - hit.at < CACHE_MS ? hit.body : await buildTeamWidget(team, league);
      if (!body) return res.status(404).json({ error: "Team not found" });
      if (!hit || hit.body !== body) cache.set(key, { at: Date.now(), body });
      if (cache.size > 2000) cache.delete(cache.keys().next().value as string);
      res.setHeader("Cache-Control", "public, max-age=120, s-maxage=300, stale-while-revalidate=600");
      res.json(body);
    } catch (err: any) {
      console.error("Team widget failed:", err?.message || err);
      res.status(500).json({ error: "Team widget failed" });
    }
  });
}
