import { isCupCompetition, shortCompetition, type Storyline, type StorylineTeamRow, type StorylineVisual } from "@/lib/gameStorylines";
import { clubDisplayName } from "@shared/teamIdentity";
import { shortDate, type RecentGame } from "@/lib/recentStandouts";

/**
 * "Who's hot right now" storylines for an upcoming game: win and losing streaks,
 * a run that just ended, a team's last five, and players on a roll (20+ in a row,
 * straight double-doubles) or well above their season numbers.
 *
 * Pure functions, shared by the website's game preview and the app's feed
 * previews, so both tell the same story. Results come newest first.
 */

/** One finished game from a team's point of view. */
export interface TeamResult {
  /** ISO time of the game. */
  date: string;
  won: boolean;
  pts: number;
  opp: number;
  opponent: string;
}

/** Season per-game averages for a player, to tell a hot run from their normal. */
export interface SeasonAverage {
  name: string;
  games: number;
  pts: number;
  reb: number;
  ast: number;
}

const fmt = (v: number) => v.toFixed(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const dayMonth = (iso: string) => shortDate(iso).replace(/^\w+\s/, "");
const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/** A team's games newest first, from the competition's team_stats rows and each game's date. */
export function teamResultsFromRows(
  rows: StorylineTeamRow[],
  teamId: string | null | undefined,
  dateOf: (gameKey: string) => string | null | undefined,
): TeamResult[] {
  if (!teamId) return [];
  const byGame = new Map<string, StorylineTeamRow[]>();
  for (const r of rows) {
    const g = String(r.game_key || "");
    if (g) byGame.set(g, [...(byGame.get(g) || []), r]);
  }
  const out: TeamResult[] = [];
  byGame.forEach((pair, gameKey) => {
    const mine = pair.find((r) => r.team_id === teamId);
    const theirs = pair.find((r) => r.team_id !== teamId);
    const date = dateOf(gameKey);
    if (!mine || !theirs || !date || mine.tot_spoints == null || theirs.tot_spoints == null) return;
    const pts = Number(mine.tot_spoints);
    const opp = Number(theirs.tot_spoints);
    if (pts === opp) return;
    out.push({ date, won: pts > opp, pts, opp, opponent: String(theirs.name || "") });
  });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** The run (newest `run` games) plus a few before it, oldest first, the run highlighted. */
function resultsStrip(results: TeamResult[], run: number, leagueId?: string): StorylineVisual {
  const shown = results.slice(0, Math.min(results.length, Math.max(5, Math.min(run + 2, 8))));
  return {
    type: "results",
    leagueId,
    games: shown.map((r, i) => ({ won: r.won, score: `${r.pts}–${r.opp}`, opponent: r.opponent, highlight: i < run })).reverse(),
  };
}

function runLength(results: TeamResult[], won: boolean): number {
  let n = 0;
  while (n < results.length && results[n].won === won) n++;
  return n;
}

const avgMargin = (rs: TeamResult[]) => rs.reduce((s, r) => s + r.pts - r.opp, 0) / Math.max(1, rs.length);
const record = (rs: TeamResult[]) => `${rs.filter((r) => r.won).length}–${rs.filter((r) => !r.won).length}`;
const signed = (v: number) => `${v > 0 ? "+" : ""}${fmt(v)}`;

/**
 * Streaks and form for both sides. Knockout cups get none: a team still in a cup has won
 * every tie, so a cup "streak" says nothing.
 */
export function teamFormStorylines(opts: {
  home: { team: string; results: TeamResult[] };
  away: { team: string; results: TeamResult[] };
  competitionName?: string | null;
  /** The competition's league_id, for opponents' logos in the results strip. */
  leagueId?: string;
}): Storyline[] {
  if (isCupCompetition(opts.competitionName)) return [];
  const strip = (results: TeamResult[], run: number) => resultsStrip(results, run, opts.leagueId);
  const comp = shortCompetition(opts.competitionName) || "the league";
  const scope = (games: number) => `${opts.competitionName || "League"} · ${plural(games, "game")}`;
  const stories: Storyline[] = [];
  const streaks: Partial<Record<"home" | "away", { won: boolean; n: number }>> = {};

  (["home", "away"] as const).forEach((side) => {
    const { team, results } = opts[side];
    if (results.length < 3) return;
    const wins = results.filter((r) => r.won).length;
    const losses = results.length - wins;
    const won = results[0].won;
    const n = runLength(results, won);
    streaks[side] = { won, n };
    const subject = clubDisplayName(team);
    const season = { value: record(results), label: "Season" };
    const base = { kind: "form" as const, side, scope: scope(results.length) };

    if (won && n === results.length) {
      stories.push({
        ...base, id: `form-unbeaten-${side}`,
        eyebrow: "Unbeaten",
        headline: `${team} are ${wins}–0`,
        detail: `Still perfect in ${comp}, winning by ${fmt(avgMargin(results))} points a game`,
        card: { subject, headline: "Still unbeaten", figures: [{ value: record(results), label: "Record" }, { value: signed(avgMargin(results)), label: "Avg margin" }] },
        visual: strip(results, n),
        priority: 90 + Math.min(n, 8),
      });
      return;
    }
    if (won && n >= 3) {
      const run = results.slice(0, n);
      const before = results.slice(n);
      const beforeWins = before.filter((r) => r.won).length;
      const turnaround = before.length >= 2 && beforeWins < before.length - beforeWins;
      const lastLoss = results[n];
      stories.push({
        ...base, id: `form-streak-${side}`,
        eyebrow: `W${n} · On a run`,
        headline: turnaround
          ? `${team} have won ${n} straight after a ${beforeWins}–${before.length - beforeWins} start`
          : `${team} have won ${n} straight`,
        detail: `By ${fmt(avgMargin(run))} points a game. The last loss was to ${lastLoss.opponent} on ${dayMonth(lastLoss.date)}`,
        card: { subject, headline: `${n} wins in a row`, figures: [{ value: signed(avgMargin(run)), label: "Avg margin" }, season] },
        visual: strip(results, n),
        priority: Math.min(94, 72 + n * 3 + (turnaround ? 4 : 0)),
      });
      return;
    }
    if (!won && n >= 3) {
      const lastWin = results.find((r) => r.won);
      stories.push({
        ...base, id: `form-skid-${side}`,
        eyebrow: `L${n} · Cold spell`,
        headline: `${team} have lost ${n} straight`,
        detail: lastWin
          ? `Beaten by ${fmt(-avgMargin(results.slice(0, n)))} a game. The last win was over ${lastWin.opponent} on ${dayMonth(lastWin.date)}`
          : `Still looking for a first win in ${comp} (0–${losses})`,
        card: { subject, headline: lastWin ? `${n} losses in a row` : "Chasing a first win", figures: [{ value: signed(avgMargin(results.slice(0, n))), label: "Avg margin" }, season] },
        visual: strip(results, n),
        priority: 54 + n * 2,
      });
      return;
    }
    // A run that ended last time out.
    const prior = runLength(results.slice(1), !won);
    if (prior >= 4) {
      const last = results[0];
      stories.push({
        ...base, id: `form-snapped-${side}`,
        eyebrow: won ? "Skid over" : "Streak snapped",
        headline: won
          ? `${team} ended a ${prior}-game losing run last time out`
          : `${team}'s ${prior}-game winning streak ended last time out`,
        detail: won
          ? `Beat ${last.opponent} ${last.pts}–${last.opp} on ${dayMonth(last.date)}`
          : `Beaten ${last.opp}–${last.pts} by ${last.opponent} on ${dayMonth(last.date)}`,
        card: { subject, headline: `${prior}-game ${won ? "skid" : "win streak"} over`, figures: [{ value: `${last.pts}–${last.opp}`, label: "Last game" }, season] },
        visual: strip(results, prior + 1),
        priority: 60 + prior,
      });
      return;
    }
    // The last five, when there's a season to set it against.
    if (results.length >= 6) {
      const five = results.slice(0, 5);
      const w5 = five.filter((r) => r.won).length;
      // Set the run against the season only when they differ enough to say something.
      const fiveDetail = Math.abs(avgMargin(five) - avgMargin(results)) >= 4
        ? `${signed(avgMargin(five))} a game in that run, against ${signed(avgMargin(results))} across the season`
        : `${signed(avgMargin(five))} a game in that run. ${wins}–${losses} overall`;
      if (w5 >= 4) {
        stories.push({
          ...base, id: `form-five-${side}`,
          eyebrow: "Hot form",
          headline: `${team} have won ${w5} of their last 5`,
          card: { subject, headline: `${w5} wins in 5`, figures: [{ value: signed(avgMargin(five)), label: "Avg margin" }, season] },
          detail: fiveDetail,
          visual: strip(results, 5),
          priority: 64,
        });
      } else if (w5 <= 1) {
        stories.push({
          ...base, id: `form-five-${side}`,
          eyebrow: "Struggling",
          headline: `${team} have lost ${5 - w5} of their last 5`,
          card: { subject, headline: `${5 - w5} losses in 5`, figures: [{ value: signed(avgMargin(five)), label: "Avg margin" }, season] },
          detail: fiveDetail,
          visual: strip(results, 5),
          priority: 46,
        });
      }
    }
  });

  // Both on winning runs: one of them ends here.
  const h = streaks.home;
  const a = streaks.away;
  if (h?.won && a?.won && h.n >= 3 && a.n >= 3) {
    stories.push({
      id: "form-collision",
      kind: "matchup",
      side: "both",
      eyebrow: "Something has to give",
      headline: `W${h.n} meets W${a.n}`,
      detail: `${opts.home.team} and ${opts.away.team} are both on winning runs in ${comp}: one of them ends here`,
      card: {
        subject: "Something has to give",
        headline: "One streak ends here",
        figures: [{ value: `W${h.n}`, label: clubDisplayName(opts.home.team) }, { value: `W${a.n}`, label: clubDisplayName(opts.away.team) }],
      },
      scope: opts.competitionName || undefined,
      priority: 97,
    });
  }
  return stories;
}

/** A player's games, one per night (split ids give the same game twice), newest first. */
function nights(list: RecentGame[]): RecentGame[] {
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((g) => {
      const k = `${g.date.slice(0, 10)}:${g.leagueId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

const isDoubleDouble = (g: Pick<RecentGame, "pts" | "reb" | "ast" | "stl" | "blk">) =>
  [g.pts, g.reb, g.ast, g.stl, g.blk].filter((v) => v >= 10).length >= 2;

const STAT_UNIT = { pts: "PPG", reb: "RPG", ast: "APG" } as const;
const STAT_NAME = { pts: "Points", reb: "Rebounds", ast: "Assists" } as const;

/**
 * Players on a roll: 20+ (25+, 30+) or a double-double in three or more straight,
 * or a last three well above their season average. Games may come from any
 * competition; the storyline says which.
 */
export function playerFormStorylines(
  games: RecentGame[],
  opts: {
    gameTime: Date;
    currentLeagueId: string;
    /** Season averages in this game's competition, matched by name and side. */
    seasonAverages?: Partial<Record<"home" | "away", SeasonAverage[]>>;
    teams: { home: string; away: string };
  },
): Storyline[] {
  const before = games.filter((g) => Date.parse(g.date) < opts.gameTime.getTime());
  const byPlayer = new Map<string, RecentGame[]>();
  for (const g of before) {
    const key = `${g.side}:${nameKey(g.name)}`;
    byPlayer.set(key, [...(byPlayer.get(key) || []), g]);
  }
  const out: Storyline[] = [];

  byPlayer.forEach((list) => {
    const played = nights(list);
    if (played.length < 3) return;
    const { side, name } = played[0];
    const team = opts.teams[side];
    const player = { name, playerIds: Array.from(new Set(list.map((g) => g.playerId))) };
    const comps = Array.from(new Set(played.map((g) => g.competition)));
    const runOf = (ok: (g: RecentGame) => boolean) => {
      let n = 0;
      while (n < played.length && ok(played[n])) n++;
      return n;
    };
    const scopeOf = (run: RecentGame[]) => {
      const cs = Array.from(new Set(run.map((g) => g.competition)));
      return `${cs.length === 1 ? cs[0] : "All competitions"} · since ${dayMonth(run[run.length - 1].date)}`;
    };
    const avg = (run: RecentGame[], k: "pts" | "reb" | "ast") => run.reduce((s, g) => s + g[k], 0) / run.length;

    // Game by game, oldest first: the run highlighted, with a few games before it for contrast.
    const bars = (k: "pts" | "reb" | "ast" | "dd", list: RecentGame[], run: number, caption: string, line?: { value: number; label: string }): StorylineVisual => ({
      type: "bars",
      caption,
      line,
      games: list.slice(0, Math.min(list.length, run + 3)).map((g, i) => ({
        value: k === "dd" ? g.pts : g[k],
        label: k === "dd" ? `${g.pts}/${g.reb}/${g.ast}` : String(g[k]),
        date: dayMonth(g.date),
        highlight: i < run,
      })).reverse(),
    });

    // On a roll: the longest run at the highest bar.
    const dd = runOf(isDoubleDouble);
    const pts = [30, 25, 20].map((t) => ({ t, n: runOf((g) => g.pts >= t) })).find((x) => x.n >= 3);
    if (dd >= 3 || pts) {
      const useDD = dd >= 3 && (!pts || dd >= pts.n);
      const n = useDD ? dd : pts!.n;
      const run = played.slice(0, n);
      out.push({
        id: `hot-roll-${side}-${nameKey(name).replace(/ /g, "-")}`,
        kind: "hot",
        side,
        eyebrow: "On a roll",
        headline: useDD
          ? `${name} has ${n} straight double-doubles`
          : `${name} has scored ${pts!.t}+ in ${n} straight`,
        detail: useDD
          ? `${fmt(avg(run, "pts"))} points, ${fmt(avg(run, "reb"))} rebounds and ${fmt(avg(run, "ast"))} assists a game over the run for ${team}`
          : `${fmt(avg(run, "pts"))} points a game over the run for ${team}${comps.length > 1 && new Set(run.map((g) => g.leagueId)).size > 1 ? ", across competitions" : ""}`,
        card: {
          subject: name,
          headline: useDD ? `${n} straight double-doubles` : `${pts!.t}+ in ${n} straight`,
          figures: useDD
            ? (["pts", "reb", "ast"] as const).map((k) => ({ value: fmt(avg(run, k)), label: STAT_UNIT[k] }))
            : [{ value: fmt(avg(run, "pts")), label: "PPG" }, { value: String(Math.max(...run.map((g) => g.pts))), label: "High" }],
        },
        scope: scopeOf(run),
        player,
        visual: useDD
          ? bars("dd", played, n, "Points / rebounds / assists, game by game")
          : bars("pts", played, n, "Points, game by game", { value: pts!.t, label: `${pts!.t}` }),
        priority: 86 + Math.min(n, 8) + (useDD ? 0 : (pts!.t - 20) / 5),
      });
      return;
    }

    // Heating up: the last three in this competition well above the season's numbers.
    const season = opts.seasonAverages?.[side]?.find((s) => nameKey(s.name) === nameKey(name));
    const here = played.filter((g) => g.leagueId === opts.currentLeagueId).slice(0, 3);
    if (!season || season.games < 5 || here.length < 3) return;
    const jumps = (["pts", "reb", "ast"] as const)
      .map((k) => {
        const recent = avg(here, k);
        const floor = k === "pts" ? 15 : 8;
        const gap = k === "pts" ? 5 : 3;
        return { k, recent, normal: season[k], ok: recent >= floor && recent >= season[k] + gap && recent >= season[k] * 1.3, lift: (recent - season[k]) / Math.max(1, season[k]) };
      })
      .filter((j) => j.ok)
      .sort((a, b) => b.lift - a.lift);
    const best = jumps[0];
    if (!best) return;
    const unit = STAT_UNIT[best.k];
    out.push({
      id: `hot-up-${side}-${nameKey(name).replace(/ /g, "-")}`,
      kind: "hot",
      side,
      eyebrow: "Heating up",
      headline: `${name} is heating up`,
      detail: `${fmt(best.recent)} ${unit} over the last three games, up from ${fmt(best.normal)} across the season`,
      card: { subject: name, headline: "Heating up", figures: [{ value: fmt(best.recent), label: `${unit} last 3` }, { value: fmt(best.normal), label: `${unit} season` }] },
      scope: `${here[0].competition} · last 3 of ${plural(season.games, "game")}`,
      player,
      visual: bars(best.k, played.filter((g) => g.leagueId === opts.currentLeagueId), 3, `${STAT_NAME[best.k]}, game by game`, { value: best.normal, label: `Season ${fmt(best.normal)}` }),
      priority: 74 + Math.min(10, best.lift * 10),
    });
  });
  return out;
}

/** A storyline as a sentence or two of feed copy. */
export function storylineSentence(s: Storyline): string {
  const end = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);
  return `${end(s.headline)} ${end(s.detail)}`;
}
