import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows, type Follow } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { gameRecap } from "@shared/recaps";
import { clubSlug, isSameTeam } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, withoutSeason, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";

/**
 * Team names as fans say them, inside running text: "Gloucester City Kings
 * Senior Men I" → "Gloucester City Kings", "London Lions Senior Men II" →
 * "London Lions II". Display only; matching keeps the raw names.
 */
export function tidyTeamNames(text: string): string {
  return text
    .replace(/\s+Senior\s+Men(?:\s+(II|III|IV))?(?:\s+I\b)?/g, (_m, roman?: string) => (roman ? ` ${roman}` : ""))
    .replace(/\s+Senior\s+Women(?:\s+(II|III|IV))?(?:\s+I\b)?/g, (_m, roman?: string) => ` Women${roman ? ` ${roman}` : ""}`);
}

/**
 * The app's Feed. Posts aren't stored: each is built from the data when the
 * Feed loads, written from the stats by template (like the game recaps), and
 * carries a stable key ("final:<game_key>", "perf:<game_key>:<player_id>",
 * "news:<id>") that likes hang off. Youth competitions are left out.
 *
 * Order: posts about players and teams you follow (or yourself, for a
 * claimed player), then your leagues, then everything else; newest first
 * within each.
 */

const WINDOW_DAYS = 10;

export type FeedPostKind = "final" | "performance" | "streak" | "hot" | "preview" | "news";

/** How many days ahead upcoming games are previewed. */
const PREVIEW_DAYS = 4;

/** One side of an upcoming game: its season so far and the player to watch. */
export interface PreviewSide {
  team: string;
  wins: number;
  losses: number;
  /** Place in the league on win rate, then points difference; null before a game. */
  rank: number | null;
  /** Oldest first, up to five. */
  form: boolean[];
  ppg: number | null;
  oppg: number | null;
  star: { name: string; playerId: string | null; pts: number; reb: number; ast: number; games: number } | null;
}

/** Box score line for a big game, enough to draw the performance card. */
export interface FeedStatLine {
  minutes: string | null;
  pts: number; reb: number; ast: number; stl: number; blk: number; tov: number;
  fgm: number; fga: number; tpm: number; tpa: number; ftm: number; fta: number;
  plusMinus: number | null;
  teamScore: number | null;
  oppScore: number | null;
  opponent: string;
}

/** What the post draws under its text. Shots, on/off and photos load when the post is shown. */
export type FeedVisual =
  | { type: "final"; gameKey: string; leagueId: string; home: string; away: string; homeScore: number; awayScore: number; quarters: Array<{ home: number; away: number }>; topHome: { name: string; pts: number } | null; topAway: { name: string; pts: number } | null }
  | { type: "performance"; gameKey: string; playerId: string; playerName: string; team: string; leagueId: string; line: FeedStatLine }
  | { type: "form"; team: string; leagueId: string; results: Array<{ won: boolean; opponent: string; score: string; leagueId: string }> }
  | { type: "hot"; stat: "pts" | "dd"; threshold: number; games: Array<{ value: number; label: string; opponent: string; leagueId: string; inStreak: boolean }> }
  | { type: "preview"; leagueId: string; at: string; home: PreviewSide; away: PreviewSide; lastMeeting: string | null };

export interface FeedPost {
  key: string;
  kind: FeedPostKind;
  at: string;
  /** The followable league this belongs to, as a nav key ("league:<slug>" / "competition:<slug>"). */
  leagueKey: string | null;
  leagueId: string | null;
  competition: string | null;
  teams: string[];
  playerIds: string[];
  /** Big text: "Final", "34 PTS", or the article's headline. */
  headline: string;
  body: string;
  /** Replaces the kind's label, e.g. "Triple-double". */
  badge?: string;
  href: string;
  /** Who the post is about, for its avatar. */
  team: string | null;
  imageUrl: string | null;
  visual?: FeedVisual;
  /** How much the post deserves a look, 0 (routine) up; orders posts within a day. */
  weight: number;
}

interface TeamRow {
  game_key: string;
  name: string;
  tot_spoints: number | null;
  p1_score: number | null;
  p2_score: number | null;
  p3_score: number | null;
  p4_score: number | null;
  game_leaders_json: { sPoints?: Record<string, { tot?: number; firstName?: string; familyName?: string; name?: string }> } | null;
}

const fullName = (p: { firstName?: string; familyName?: string; name?: string }) =>
  [p.firstName?.trim(), p.familyName?.trim()].filter(Boolean).join(" ") || p.name || "";

/** "a, b and c" */
const listJoin = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

const topScorer = (row: TeamRow | undefined) => {
  const p = row?.game_leaders_json?.sPoints?.["1"];
  return p?.tot != null ? { name: fullName(p), pts: p.tot } : null;
};

export interface FeedLeague {
  /** Nav key, as followed: "league:<slug>" or "competition:<slug>". */
  key: string;
  label: string;
  leagueId: string | null;
  posts: number;
}

/** Every row of a query, a page at a time (the API caps each at 1,000). */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>, maxPages = 6): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data } = await page(i * 1000, i * 1000 + 999);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

async function loadFeed(): Promise<{ posts: FeedPost[]; leagues: FeedLeague[] }> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: comps }, { data: brands }, { data: games }, { data: articles }, { data: upcoming }] = await Promise.all([
    supabase.from("competitions").select(COMP_COLUMNS).eq("is_public", true),
    supabase.from("leagues").select(BRAND_COLUMNS),
    supabase
      .from("game_schedule")
      .select("game_key, matchtime, hometeam, awayteam, league_id")
      .eq("status", "final")
      .gte("matchtime", since)
      .order("matchtime", { ascending: false })
      .limit(150),
    supabase
      .from("news_articles")
      .select("id, slug, title, summary, image_url, published_at, news_article_tags(kind, key, label)")
      .eq("is_published", true)
      .gte("published_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .order("published_at", { ascending: false })
      .limit(15),
    supabase
      .from("game_schedule")
      .select("game_key, matchtime, hometeam, awayteam, league_id")
      .eq("status", "scheduled")
      .gte("matchtime", new Date().toISOString())
      .lte("matchtime", new Date(Date.now() + PREVIEW_DAYS * 24 * 60 * 60 * 1000).toISOString())
      .order("matchtime")
      .limit(120),
  ]);

  const lk = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);
  const compById = lk.compById;
  const compBySlug = new Map((comps ?? []).map((c) => [c.slug, c as LeagueCompRow]));
  const leagueKeyOf = (c: LeagueCompRow | undefined) => lk.keyOf(c);

  // Public, senior games only.
  const senior = (games ?? []).filter((g) => {
    const c = compById.get(g.league_id);
    return c && !isYouthCompetition(c);
  });
  const gameKeys = senior.map((g) => g.game_key);
  const coming = (upcoming ?? []).filter((g) => {
    const c = compById.get(g.league_id);
    return c && !isYouthCompetition(c) && g.hometeam && g.awayteam;
  });

  const [{ data: teamRows }, { data: big }] = gameKeys.length
    ? await Promise.all([
        supabase
          .from("team_stats")
          .select("game_key, name, tot_spoints, p1_score, p2_score, p3_score, p4_score, game_leaders_json")
          .in("game_key", gameKeys),
        supabase
          .from("player_stats")
          .select("game_key, player_id, full_name, team_name, sminutes, spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sfieldgoalsmade, sfieldgoalsattempted, sthreepointersmade, sthreepointersattempted, sfreethrowsmade, sfreethrowsattempted, splusminuspoints")
          .in("game_key", gameKeys)
          .or("spoints.gte.28,sreboundstotal.gte.16,sassists.gte.11,and(spoints.gte.20,sreboundstotal.gte.10),and(spoints.gte.20,sassists.gte.10),and(spoints.gte.10,sreboundstotal.gte.10,sassists.gte.10)")
          .limit(400),
      ])
    : [{ data: [] }, { data: [] }];

  const teamsByGame = new Map<string, TeamRow[]>();
  for (const t of (teamRows ?? []) as TeamRow[]) {
    (teamsByGame.get(t.game_key) ?? teamsByGame.set(t.game_key, []).get(t.game_key)!).push(t);
  }

  const posts: FeedPost[] = [];
  const gameByKey = new Map(senior.map((g) => [g.game_key, g]));
  const gameHref = (leagueId: string, gameKey: string) => {
    const comp = compById.get(leagueId);
    return comp ? `/competition/${comp.slug}/game/${encodeURIComponent(gameKey)}` : `/game/${encodeURIComponent(gameKey)}`;
  };

  // The season so far in every league with a recent game, for streaks and season highs.
  const activeLeagues = Array.from(new Set([...senior, ...coming].map((g) => g.league_id)));
  const { data: windowScorers } = gameKeys.length
    ? await supabase.from("player_stats").select("player_id").in("game_key", gameKeys).gte("spoints", 20).limit(1000)
    : { data: [] as Array<{ player_id: string | null }> };
  const candidateIds = Array.from(new Set([...(windowScorers ?? []), ...(big ?? [])].map((r) => r.player_id).filter(Boolean))) as string[];
  const [seasonGames, seasonTeams, history] = activeLeagues.length
    ? await Promise.all([
        allRows<{ game_key: string; matchtime: string; hometeam: string; awayteam: string; league_id: string }>((a, b) =>
          supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam, league_id").eq("status", "final").in("league_id", activeLeagues).order("matchtime").order("game_key").range(a, b)),
        allRows<{ game_key: string; name: string; tot_spoints: number | null }>((a, b) =>
          supabase.from("team_stats").select("game_key, name, tot_spoints").in("league_id", activeLeagues).order("id").range(a, b)),
        candidateIds.length
          ? allRows<{ player_id: string; game_key: string; full_name: string; team_name: string; spoints: number | null; sreboundstotal: number | null; sassists: number | null }>((a, b) =>
              supabase.from("player_stats").select("player_id, game_key, full_name, team_name, spoints, sreboundstotal, sassists").in("player_id", candidateIds).in("league_id", activeLeagues).order("id").range(a, b))
          : Promise.resolve([]),
      ])
    : [[], [], []];
  const seasonGameByKey = new Map(seasonGames.map((g) => [g.game_key, g]));
  const seasonSides = new Map<string, Array<{ name: string; pts: number }>>();
  for (const t of seasonTeams) {
    if (t.tot_spoints == null) continue;
    (seasonSides.get(t.game_key) ?? seasonSides.set(t.game_key, []).get(t.game_key)!).push({ name: t.name, pts: t.tot_spoints });
  }
  const opponentIn = (gameKey: string, team: string) => {
    const g = seasonGameByKey.get(gameKey);
    if (!g) return "";
    return isSameTeam(g.hometeam, team) ? g.awayteam : g.hometeam;
  };

  for (const g of senior) {
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const side = (name: string) => sides.find((t) => t.name === name) ?? sides.find((t) => isSameTeam(t.name, name));
    const home = side(g.hometeam);
    const away = side(g.awayteam);
    if (home?.tot_spoints == null || away?.tot_spoints == null) continue;
    const quarters = ([1, 2, 3, 4] as const).map((q) => ({
      home: Number(home[`p${q}_score`] ?? 0),
      away: Number(away[`p${q}_score`] ?? 0),
    }));
    const recap = gameRecap({
      home: g.hometeam,
      away: g.awayteam,
      homeScore: home.tot_spoints,
      awayScore: away.tot_spoints,
      competition: comp?.name,
      quarters,
      topHome: topScorer(home),
      topAway: topScorer(away),
    });
    posts.push({
      key: `final:${g.game_key}`,
      kind: "final",
      at: g.matchtime,
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [g.hometeam, g.awayteam],
      playerIds: [],
      headline: `${g.hometeam} ${home.tot_spoints}–${away.tot_spoints} ${g.awayteam}`,
      body: recap.slice(0, 3).join(" "),
      href: gameHref(g.league_id, g.game_key),
      team: home.tot_spoints >= away.tot_spoints ? g.hometeam : g.awayteam,
      imageUrl: null,
      weight: Math.abs(home.tot_spoints - away.tot_spoints) <= 3 || recap.some((l) => l.includes("before coming back")) ? 2 : 0,
      visual: {
        type: "final", gameKey: g.game_key, leagueId: g.league_id, home: g.hometeam, away: g.awayteam,
        homeScore: home.tot_spoints, awayScore: away.tot_spoints, quarters,
        topHome: topScorer(home), topAway: topScorer(away),
      },
    });
  }

  for (const p of big ?? []) {
    const g = gameByKey.get(p.game_key);
    if (!g || !p.player_id) continue;
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const own = sides.find((t) => t.name === p.team_name)?.tot_spoints;
    const opp = sides.find((t) => t.name !== p.team_name);
    const pts = p.spoints ?? 0, reb = p.sreboundstotal ?? 0, ast = p.sassists ?? 0, threes = p.sthreepointersmade ?? 0;
    const doubles = [pts, reb, ast].filter((n) => n >= 10).length;
    const extras = [
      reb >= 5 ? `${reb} rebounds` : null,
      ast >= 5 ? `${ast} assists` : null,
      threes >= 5 ? `${threes} threes` : null,
    ].filter(Boolean) as string[];
    const result = own != null && opp?.tot_spoints != null
      ? own > opp.tot_spoints ? `a ${own}–${opp.tot_spoints} win over ${opp.name}` : `a ${opp.tot_spoints}–${own} loss to ${opp.name}`
      : opp ? `the game against ${opp.name}` : "their latest game";
    const label = doubles >= 3 ? "Triple-double" : doubles === 2 ? "Double-double" : null;
    // A season high: more points than in any earlier game this season (with a few to compare against).
    const earlier = history.filter((h) => h.player_id === p.player_id && h.game_key !== p.game_key && (seasonGameByKey.get(h.game_key)?.matchtime ?? "") < g.matchtime);
    const seasonHigh = earlier.length >= 3 && earlier.every((h) => (h.spoints ?? 0) < pts);
    posts.push({
      key: `perf:${p.game_key}:${p.player_id}`,
      kind: "performance",
      at: g.matchtime,
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [p.team_name].filter(Boolean),
      playerIds: [p.player_id],
      headline: `${p.full_name}: ${[`${pts} PTS`, reb >= 5 ? `${reb} REB` : null, ast >= 5 ? `${ast} AST` : null].filter(Boolean).join(" · ")}`,
      body: `${label ? `${label === "Triple-double" ? "A triple-double" : "A double-double"} for ${p.full_name}: ` : `${p.full_name} had `}${listJoin([`${pts} points`, ...extras])} for ${p.team_name} in ${result}.`,
      badge: label ?? (seasonHigh ? "Season high" : undefined),
      weight: label === "Triple-double" ? 5 : seasonHigh || pts >= 35 ? 4 : label ? 3 : 2,
      href: `/player/${p.player_id}`,
      team: p.team_name,
      imageUrl: null,
      visual: {
        type: "performance", gameKey: p.game_key, playerId: p.player_id, playerName: p.full_name, team: p.team_name, leagueId: g.league_id,
        line: {
          minutes: p.sminutes ?? null, pts, reb, ast, stl: p.ssteals ?? 0, blk: p.sblocks ?? 0, tov: p.sturnovers ?? 0,
          fgm: p.sfieldgoalsmade ?? 0, fga: p.sfieldgoalsattempted ?? 0, tpm: threes, tpa: p.sthreepointersattempted ?? 0,
          ftm: p.sfreethrowsmade ?? 0, fta: p.sfreethrowsattempted ?? 0, plusMinus: p.splusminuspoints ?? null,
          teamScore: own ?? null, oppScore: opp?.tot_spoints ?? null, opponent: opp?.name ?? "",
        },
      },
    });
    if (seasonHigh && label) posts[posts.length - 1].body += ` ${pts} points is a season high.`;
    else if (seasonHigh) posts[posts.length - 1].body += " It's a season high.";
  }

  // Win streaks: four or more in a row, still alive after a game in the window.
  const windowStart = since;
  for (const leagueId of activeLeagues) {
    const comp = compById.get(leagueId);
    const leagueGames = seasonGames.filter((g) => g.league_id === leagueId).sort((a, b) => b.matchtime.localeCompare(a.matchtime));
    const teams = new Map<string, string>();
    for (const g of leagueGames) for (const t of [g.hometeam, g.awayteam]) if (!Array.from(teams.keys()).some((k) => isSameTeam(k, t))) teams.set(t, t);
    for (const team of Array.from(teams.keys())) {
      const played = leagueGames.filter((g) => isSameTeam(g.hometeam, team) || isSameTeam(g.awayteam, team));
      if (!played.length || played[0].matchtime < windowStart) continue;
      const results: Array<{ won: boolean; opponent: string; score: string; leagueId: string; gameKey: string; at: string; margin: number } | null> = played.map((g) => {
        const sides = seasonSides.get(g.game_key) ?? [];
        const mine = sides.find((x) => isSameTeam(x.name, team));
        const theirs = sides.find((x) => x !== mine);
        if (!mine || !theirs || mine.pts === theirs.pts) return null;
        return { won: mine.pts > theirs.pts, opponent: isSameTeam(g.hometeam, team) ? g.awayteam : g.hometeam, score: `${mine.pts}–${theirs.pts}`, leagueId: g.league_id, gameKey: g.game_key, at: g.matchtime, margin: mine.pts - theirs.pts };
      });
      // An unknown result ends the run: better to miss a streak than claim a false one.
      let n = 0;
      while (n < results.length && results[n]?.won) n++;
      if (n < 4) continue;
      const run = results.slice(0, n) as NonNullable<(typeof results)[number]>[];
      const latest = run[0];
      const lastLoss = results[n];
      const avgMargin = run.reduce((s, r) => s + r.margin, 0) / n;
      const unbeaten = n === results.length;
      posts.push({
        key: `streak:${leagueId}:${clubSlug(team)}:${latest.gameKey}`,
        kind: "streak",
        at: latest.at,
        leagueKey: leagueKeyOf(comp),
        leagueId,
        competition: comp?.name ?? null,
        teams: [team],
        playerIds: [],
        headline: unbeaten ? `${team} are ${n}–0` : `${team} have won ${n} straight`,
        body:
          `${unbeaten ? `Still unbeaten in ${comp?.name ?? "the league"}` : `${n} wins in a row in ${comp?.name ?? "the league"}`}, by an average of ${n1(avgMargin)} points. ` +
          `Latest: ${latest.score} against ${latest.opponent}.` +
          (lastLoss ? ` The last loss was to ${lastLoss.opponent} on ${dayMonth(lastLoss.at)}.` : ""),
        badge: unbeaten ? "Unbeaten" : "Win streak",
        weight: 4,
        href: gameHref(leagueId, latest.gameKey),
        team,
        imageUrl: null,
        visual: { type: "form", team, leagueId, results: results.slice(0, Math.min(results.length, Math.max(n + 1, 5))).filter(Boolean).reverse() as Array<{ won: boolean; opponent: string; score: string; leagueId: string }> },
      });
    }
  }

  // Hot streaks: three or more straight games at 20+ (or 25+, 30+), or straight double-doubles.
  const byPlayer = new Map<string, typeof history>();
  for (const h of history) (byPlayer.get(h.player_id) ?? byPlayer.set(h.player_id, []).get(h.player_id)!).push(h);
  for (const [playerId, rows] of Array.from(byPlayer.entries())) {
    const games = rows
      .filter((r) => seasonGameByKey.has(r.game_key))
      .sort((a, b) => seasonGameByKey.get(b.game_key)!.matchtime.localeCompare(seasonGameByKey.get(a.game_key)!.matchtime));
    const latest = games[0];
    const latestGame = latest && seasonGameByKey.get(latest.game_key);
    if (!latest || !latestGame || latestGame.matchtime < windowStart) continue;
    const comp = compById.get(latestGame.league_id);
    if (!comp || isYouthCompetition(comp)) continue;
    const runOf = (ok: (r: (typeof games)[number]) => boolean) => { let n = 0; while (n < games.length && ok(games[n])) n++; return n; };
    const isDD = (r: (typeof games)[number]) => [r.spoints ?? 0, r.sreboundstotal ?? 0, r.sassists ?? 0].filter((v) => v >= 10).length >= 2;
    const dd = runOf(isDD);
    const pick = dd >= 3
      ? { stat: "dd" as const, threshold: 10, n: dd }
      : ([30, 25, 20].map((t) => ({ stat: "pts" as const, threshold: t, n: runOf((r) => (r.spoints ?? 0) >= t) })).find((x) => x.n >= 3) ?? null);
    if (!pick) continue;
    const run = games.slice(0, pick.n);
    const avg = (f: (r: (typeof games)[number]) => number) => n1(run.reduce((s, r) => s + f(r), 0) / pick.n);
    const name = latest.full_name;
    const whole = pick.n === games.length && games.length >= 3;
    posts.push({
      key: `hot:${playerId}:${latest.game_key}:${pick.stat}`,
      kind: "hot",
      at: latestGame.matchtime,
      leagueKey: leagueKeyOf(comp),
      leagueId: latestGame.league_id,
      competition: comp.name,
      teams: [latest.team_name],
      playerIds: [playerId],
      headline: pick.stat === "dd"
        ? `${name}: ${pick.n} straight double-doubles`
        : `${name}: ${pick.threshold}+ in ${pick.n} straight`,
      body: pick.stat === "dd"
        ? `${name} has a double-double in ${whole ? `every game this season (${pick.n})` : `${pick.n} games running`}, averaging ${avg((r) => r.spoints ?? 0)} points, ${avg((r) => r.sreboundstotal ?? 0)} rebounds and ${avg((r) => r.sassists ?? 0)} assists over the run.`
        : `${name} has scored ${pick.threshold} or more in ${whole ? `every game this season (${pick.n})` : `${pick.n} straight games`} for ${latest.team_name}, averaging ${avg((r) => r.spoints ?? 0)} points over the run.`,
      badge: "On a run",
      weight: 4,
      href: `/player/${playerId}`,
      team: latest.team_name,
      imageUrl: null,
      visual: {
        type: "hot",
        stat: pick.stat,
        threshold: pick.threshold,
        games: games.slice(0, Math.min(games.length, pick.n + 3)).reverse().map((r, i, arr) => ({
          value: r.spoints ?? 0,
          label: pick.stat === "dd" ? `${r.spoints ?? 0}/${r.sreboundstotal ?? 0}/${r.sassists ?? 0}` : String(r.spoints ?? 0),
          opponent: opponentIn(r.game_key, r.team_name),
          leagueId: seasonGameByKey.get(r.game_key)?.league_id ?? latestGame.league_id,
          inStreak: i >= arr.length - pick.n,
        })),
      },
    });
  }

  // Upcoming games: each side's season so far, the player to watch, and whatever makes it worth a look.
  if (coming.length) {
    const comingLeagues = Array.from(new Set(coming.map((g) => g.league_id)));
    type AvgRow = { player_name: string; team_name: string; league_id: string; games_played: number; avg_pts: number | null; avg_reb: number | null; avg_ast: number | null };
    const averages = await allRows<AvgRow>((a, b) =>
      supabase
        .from("v_player_season_averages")
        .select("player_name, team_name, league_id, games_played, avg_pts, avg_reb, avg_ast")
        .in("league_id", comingLeagues)
        .gte("games_played", 2)
        .order("avg_pts", { ascending: false })
        .range(a, b), 4);

    // Every team's results in each league, newest first, for records, form and the table.
    type Result = { won: boolean; for: number; against: number; opponent: string; at: string };
    const resultsOf = new Map<string, Map<string, Result[]>>();
    for (const g of seasonGames) {
      const sides = seasonSides.get(g.game_key) ?? [];
      for (const [team, opp] of [[g.hometeam, g.awayteam], [g.awayteam, g.hometeam]]) {
        const mine = sides.find((x) => isSameTeam(x.name, team));
        const theirs = sides.find((x) => x !== mine);
        if (!mine || !theirs || mine.pts === theirs.pts) continue;
        const league = resultsOf.get(g.league_id) ?? resultsOf.set(g.league_id, new Map()).get(g.league_id)!;
        const key = Array.from(league.keys()).find((k) => isSameTeam(k, team)) ?? team;
        (league.get(key) ?? league.set(key, []).get(key)!).push({ won: mine.pts > theirs.pts, for: mine.pts, against: theirs.pts, opponent: opp, at: g.matchtime });
      }
    }
    resultsOf.forEach((league) => league.forEach((rows) => rows.sort((a, b) => b.at.localeCompare(a.at))));
    const tableOf = (leagueId: string) => {
      const league = resultsOf.get(leagueId) ?? new Map<string, Result[]>();
      return Array.from(league.entries())
        .map(([team, rows]) => ({ team, pct: rows.filter((r) => r.won).length / rows.length, diff: rows.reduce((s, r) => s + r.for - r.against, 0) }))
        .sort((a, b) => b.pct - a.pct || b.diff - a.diff);
    };
    const tables = new Map(comingLeagues.map((id) => [id, tableOf(id)]));

    const sideOf = (leagueId: string, team: string): PreviewSide => {
      const league = resultsOf.get(leagueId);
      const key = league && Array.from(league.keys()).find((k) => isSameTeam(k, team));
      const rows = (key && league?.get(key)) || [];
      const table = tables.get(leagueId) ?? [];
      const at = table.findIndex((t) => isSameTeam(t.team, team));
      const star = averages
        .filter((r) => r.league_id === leagueId && isSameTeam(r.team_name, team) && r.avg_pts != null)
        .sort((a, b) => Number(b.avg_pts) - Number(a.avg_pts))[0];
      return {
        team,
        wins: rows.filter((r) => r.won).length,
        losses: rows.filter((r) => !r.won).length,
        rank: rows.length && at >= 0 ? at + 1 : null,
        form: rows.slice(0, 5).map((r) => r.won).reverse(),
        ppg: rows.length ? rows.reduce((s, r) => s + r.for, 0) / rows.length : null,
        oppg: rows.length ? rows.reduce((s, r) => s + r.against, 0) / rows.length : null,
        star: star ? { name: star.player_name, playerId: null, pts: Number(star.avg_pts), reb: Number(star.avg_reb ?? 0), ast: Number(star.avg_ast ?? 0), games: star.games_played } : null,
      };
    };
    const run = (leagueId: string, team: string) => {
      const league = resultsOf.get(leagueId);
      const key = league && Array.from(league.keys()).find((k) => isSameTeam(k, team));
      const rows = (key && league?.get(key)) || [];
      let n = 0;
      while (n < rows.length && rows[n].won) n++;
      return n;
    };
    const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
    const record = (s: PreviewSide) => `${s.wins}–${s.losses}`;

    const previews = coming.map((g) => {
      const comp = compById.get(g.league_id);
      const home = sideOf(g.league_id, g.hometeam);
      const away = sideOf(g.league_id, g.awayteam);
      const lines: string[] = [];
      let badge: string | undefined;
      let weight = 1;

      const played = (s: PreviewSide) => s.wins + s.losses;
      const where = comp ? withoutSeason(comp.name) : "the league";
      if (!played(home) && !played(away)) {
        lines.push(`${g.hometeam} host ${g.awayteam} in ${where}.`);
      } else {
        lines.push(`${g.hometeam} (${record(home)}) host ${g.awayteam} (${record(away)}) in ${where}.`);
      }
      // Top of the table: both in the top three with a few games played.
      if (home.rank && away.rank && home.rank <= 3 && away.rank <= 3 && played(home) >= 3 && played(away) >= 3) {
        const [hi, lo] = home.rank < away.rank ? [home, away] : [away, home];
        lines.push(`It's ${ordinal(hi.rank!)} v ${ordinal(lo.rank!)} in the table.`);
        badge = "Top of the table";
        weight += 3;
      }
      const unbeaten = (s: PreviewSide) => s.losses === 0 && s.wins >= 3;
      if (unbeaten(home) && unbeaten(away)) {
        lines.push(`Both are unbeaten, so one run ends here.`);
        badge ??= "Unbeaten on the line";
        weight += 3;
      } else for (const s of [home, away]) {
        const n = run(g.league_id, s.team);
        if (unbeaten(s)) {
          lines.push(`${s.team} put their ${record(s)} start on the line.`);
          badge ??= "Unbeaten on the line";
          weight += 2;
        } else if (n >= 4) {
          lines.push(`${s.team} have won ${n} straight.`);
          badge ??= "Streak on the line";
          weight += 1;
        }
      }
      // A rematch of a game earlier this season.
      const met = seasonGames
        .filter((x) => x.league_id === g.league_id && ((isSameTeam(x.hometeam, g.hometeam) && isSameTeam(x.awayteam, g.awayteam)) || (isSameTeam(x.hometeam, g.awayteam) && isSameTeam(x.awayteam, g.hometeam))))
        .sort((a, b) => b.matchtime.localeCompare(a.matchtime))[0];
      let lastMeeting: string | null = null;
      if (met) {
        const sides = seasonSides.get(met.game_key) ?? [];
        const [a, b] = [...sides].sort((x, y) => y.pts - x.pts);
        if (a && b && a.pts !== b.pts) {
          const winner = isSameTeam(a.name, g.hometeam) ? g.hometeam : g.awayteam;
          lastMeeting = `${winner} won ${a.pts}–${b.pts} on ${dayMonth(met.matchtime)}`;
          lines.push(`Rematch: ${lastMeeting}.`);
          badge ??= "Rematch";
          weight += 1;
        }
      }
      // The two teams' top scorers, and a duel when both are scoring big.
      if (home.star && away.star) {
        const duel = home.star.pts >= 18 && away.star.pts >= 18;
        lines.push(`${duel ? "Scoring duel" : "Players to watch"}: ${home.star.name} (${home.star.pts.toFixed(1)} PPG) v ${away.star.name} (${away.star.pts.toFixed(1)} PPG).`);
        if (duel) {
          badge ??= "Scoring duel";
          weight += 2;
        }
      }

      const post: FeedPost = {
        key: `preview:${g.game_key}`,
        kind: "preview",
        at: g.matchtime,
        leagueKey: leagueKeyOf(comp),
        leagueId: g.league_id,
        competition: comp?.name ?? null,
        teams: [g.hometeam, g.awayteam],
        playerIds: [],
        headline: `${g.hometeam} v ${g.awayteam}`,
        body: lines.join(" "),
        badge,
        weight,
        href: gameHref(g.league_id, g.game_key),
        team: g.hometeam,
        imageUrl: null,
        visual: { type: "preview", leagueId: g.league_id, at: g.matchtime, home, away, lastMeeting },
      };
      return post;
    });

    // Player ids for the players to watch, so their photos and profiles can load.
    const names = Array.from(new Set(previews.flatMap((p) => p.visual?.type === "preview" ? [p.visual.home.star?.name, p.visual.away.star?.name] : []).filter(Boolean))) as string[];
    if (names.length) {
      const { data: ids } = await supabase
        .from("player_stats")
        .select("player_id, full_name, team_name, league_id")
        .in("league_id", comingLeagues)
        .in("full_name", names)
        .not("player_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000);
      for (const p of previews) {
        if (p.visual?.type !== "preview") continue;
        for (const side of [p.visual.home, p.visual.away]) {
          if (!side.star) continue;
          const hit = (ids ?? []).find((r) => r.league_id === p.leagueId && r.full_name === side.star!.name && isSameTeam(r.team_name, side.team));
          if (hit?.player_id) {
            side.star.playerId = hit.player_id;
            p.playerIds.push(hit.player_id);
          }
        }
      }
    }
    posts.push(...previews);
  }

  for (const a of articles ?? []) {
    const tags = (a.news_article_tags ?? []) as Array<{ kind: string; key: string; label: string }>;
    const leagueTag = tags.find((t) => t.kind === "league");
    const compTag = tags.find((t) => t.kind === "competition");
    posts.push({
      key: `news:${a.id}`,
      kind: "news",
      at: a.published_at,
      leagueKey: leagueTag ? `league:${leagueTag.key}` : compTag ? leagueKeyOf(compBySlug.get(compTag.key)) : null,
      leagueId: null,
      competition: leagueTag?.label ?? compTag?.label ?? null,
      teams: tags.filter((t) => t.kind === "team").map((t) => t.label),
      playerIds: [],
      headline: a.title,
      body: a.summary ?? "",
      href: `/news/${a.slug || a.id}`,
      weight: 3,
      team: null,
      imageUrl: a.image_url,
    });
  }

  // The leagues in the Feed, busiest first, for the pick-your-leagues chips.
  const leagues = new Map<string, FeedLeague>();
  const optionByKey = new Map(lk.options(Array.from(compById.values())).map((o) => [o.key, o]));
  for (const p of posts) {
    if (!p.leagueKey) continue;
    const label = optionByKey.get(p.leagueKey)?.label ?? p.competition ?? p.leagueKey;
    const l = leagues.get(p.leagueKey) ?? { key: p.leagueKey, label, leagueId: p.leagueId, posts: 0 };
    l.posts += 1;
    l.leagueId ??= p.leagueId;
    leagues.set(p.leagueKey, l);
  }

  return { posts, leagues: Array.from(leagues.values()).sort((a, b) => b.posts - a.posts) };
}

/** Lower comes first: 0 is about who you follow, 1 your leagues, 2 everything else. */
function tierOf(post: FeedPost, follows: Follow[], myPlayerId: string | null): number {
  const players = new Set(follows.filter((f) => f.kind === "player").flatMap((f) => f.player_ids));
  if (myPlayerId) players.add(myPlayerId);
  const teams = follows.filter((f) => f.kind === "team");
  if (post.playerIds.some((id) => players.has(id))) return 0;
  if (post.teams.some((t) => teams.some((f) => f.label === t || clubSlug(t) === f.key))) return 0;
  if (post.leagueKey && follows.some((f) => f.kind === "league" && f.key === post.leagueKey)) return 1;
  return 2;
}

export type FeedMode = "following" | "latest" | "popular";

/** When a post went up: a game's time, an article's publish time, or for a preview the moment its game came into range. */
export const postedAt = (p: FeedPost) =>
  p.kind === "preview" ? new Date(new Date(p.at).getTime() - PREVIEW_DAYS * 24 * 60 * 60 * 1000).toISOString() : p.at;

/** Every post's like count, for ranking Popular. */
function useAllLikeCounts(keys: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["feed-like-counts-all", keys.length, keys[0] ?? ""],
    enabled: enabled && keys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, number>> => {
      const { data } = await supabase.rpc("feed_like_counts", { keys });
      const out: Record<string, number> = {};
      for (const row of (data ?? []) as Array<{ post_key: string; likes: number }>) out[row.post_key] = Number(row.likes);
      return out;
    },
  });
}

/**
 * The Feed in one of three orders, like X's tabs:
 * - following: only the players, teams and leagues you follow, newest first;
 * - latest: everything, newest first;
 * - popular: likes and how much a post deserves a look, fading with age.
 * Previews of other leagues' games only appear when they have a hook (a weight of 3 or more).
 */
export function useFeed(mode: FeedMode) {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const query = useQuery({ queryKey: ["feed"], queryFn: loadFeed, staleTime: 2 * 60 * 1000, refetchInterval: 5 * 60 * 1000 });
  const myPlayerId = claim?.status === "approved" ? claim.player_id : null;
  const allKeys = useMemo(() => (query.data?.posts ?? []).map((p) => p.key), [query.data]);
  const { data: likeCounts } = useAllLikeCounts(allKeys, mode === "popular");

  const posts = useMemo(() => {
    const now = Date.now();
    const all = (query.data?.posts ?? []).map((p) => ({ ...p, tier: tierOf(p, follows, myPlayerId) }));
    const newest = (a: FeedPost, b: FeedPost) => postedAt(b).localeCompare(postedAt(a)) || b.weight - a.weight;
    if (mode === "following") return all.filter((p) => p.tier <= 1).sort(newest);
    const shown = all.filter((p) => p.kind !== "preview" || p.tier <= 1 || p.weight >= 3);
    if (mode === "latest") return shown.sort(newest);
    const score = (p: FeedPost) => {
      const hours = Math.max(0, (now - new Date(postedAt(p)).getTime()) / 3_600_000);
      return (1 + p.weight + 4 * (likeCounts?.[p.key] ?? 0)) / Math.pow(hours + 6, 0.7);
    };
    return shown.map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s).map((x) => x.p);
  }, [query.data, follows, myPlayerId, mode, likeCounts]);

  return { ...query, posts, leagues: query.data?.leagues ?? [] };
}

const likesKey = (userId: string | undefined, keys: string[]) => ["feed-likes", userId ?? null, keys.join("|")] as const;

export interface LikeState { count: number; mine: boolean }

/** Like counts for these posts, and which of them the signed-in user liked. */
export function useFeedLikes(postKeys: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: likesKey(user?.id, postKeys),
    enabled: postKeys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, LikeState>> => {
      const [{ data: counts }, mineRes] = await Promise.all([
        supabase.rpc("feed_like_counts", { keys: postKeys }),
        user
          ? supabase.from("feed_likes").select("post_key").in("post_key", postKeys)
          : Promise.resolve({ data: [] as { post_key: string }[] }),
      ]);
      const mine = new Set((mineRes.data ?? []).map((r) => r.post_key));
      const out: Record<string, LikeState> = {};
      for (const k of postKeys) out[k] = { count: 0, mine: mine.has(k) };
      for (const row of (counts ?? []) as Array<{ post_key: string; likes: number }>) {
        out[row.post_key] = { count: Number(row.likes), mine: mine.has(row.post_key) };
      }
      return out;
    },
  });
}

export function useToggleLike(postKeys: string[]) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = likesKey(user?.id, postKeys);
  return useMutation({
    mutationFn: async ({ postKey, liked }: { postKey: string; liked: boolean }) => {
      if (!user) throw new Error("Sign in to like posts");
      const { error } = liked
        ? await supabase.from("feed_likes").delete().match({ post_key: postKey, user_id: user.id })
        : await supabase.from("feed_likes").insert({ post_key: postKey, user_id: user.id });
      if (error) throw error;
    },
    onMutate: async ({ postKey, liked }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Record<string, LikeState>>(key);
      queryClient.setQueryData<Record<string, LikeState>>(key, (all = {}) => {
        const cur = all[postKey] ?? { count: 0, mine: false };
        return { ...all, [postKey]: { count: Math.max(0, cur.count + (liked ? -1 : 1)), mine: !liked } };
      });
      return { previous };
    },
    onError: (_e, _v, context) => queryClient.setQueryData(key, context?.previous),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}
