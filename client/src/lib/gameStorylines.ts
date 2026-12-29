import { normalizeTeamName } from "@/lib/teamUtils";
import { aggregateTeamStats } from "@/lib/teamStatsAggregate";
import type { PlayerSeasonAverage } from "@/lib/playerRankings";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * "Storylines" for an upcoming game: the league-wide accolades in play — the
 * league's top scorer, the No.1 offence meeting the No.1 defence, a winning
 * streak on the line — ranked so the most compelling few lead the preview.
 *
 * Player ranks use the same rule as the League Leaders page (anyone with a
 * game, ranked by per-game average) so "leads the league" always agrees with it.
 */

export type StorylineSide = "home" | "away" | "both";
export type StorylineKind = "player" | "team" | "matchup" | "standings" | "form" | "h2h" | "recent" | "cup" | "hot";

export interface Storyline {
  id: string;
  kind: StorylineKind;
  side: StorylineSide;
  /** 1–3 earns a medal chip. */
  rank?: number;
  eyebrow: string;
  headline: string;
  detail: string;
  /** Where the numbers come from, e.g. "NBL Division One 2026-27 · 4 games". */
  scope?: string;
  /** Why the numbers are thin, e.g. "Only 2 games played". Shown as a flag on the card. */
  limited?: string;
  /** A small chart under the text: a results strip or game-by-game bars. */
  visual?: StorylineVisual;
  /** The app card's few words and the numbers behind them. `headline` and `detail` stay as full sentences for the feed. */
  card?: StorylineCard;
  /** The player to link to, for player storylines. */
  player?: { name: string; playerIds: string[] };
  priority: number;
}

export interface StorylineCard {
  /** Who it is about, in small type: a player, a club, or what the two sides share. */
  subject: string;
  /** A few words, short enough to read at a glance: "League's top scorer". */
  headline: string;
  /** Up to three numbers that back it up, the most telling first. */
  figures: Array<{ value: string; label: string }>;
}

/** Oldest first. `highlight` marks the games the storyline is about (the streak, the run). */
export type StorylineVisual =
  | { type: "results"; leagueId?: string; games: Array<{ won: boolean; score: string; opponent: string; highlight: boolean }> }
  | {
      type: "bars";
      /** What the bars measure, as a caption. */
      caption: string;
      /** A dashed reference line: the 20-point bar, or the season average. */
      line?: { value: number; label: string };
      games: Array<{ value: number; label: string; date: string; highlight: boolean }>;
    };

export interface StorylineTeamRow {
  team_id: string;
  name?: string | null;
  numeric_id?: string | null;
  game_key?: string | null;
  tot_spoints: number | null;
  [key: string]: unknown;
}

interface Input {
  homeTeam: string;
  awayTeam: string;
  homeId?: string | null;
  awayId?: string | null;
  /** Every team's per-game rows in the competition (team_stats). */
  teamRows: StorylineTeamRow[];
  /** League-wide player season averages (merged). */
  players: PlayerSeasonAverage[];
  /** "this season" / "last season" — the data the ranks come from. */
  seasonLabel?: string;
  /** The competition the ranks come from, e.g. "NBL Division One 2026-27". */
  competitionName?: string | null;
  /** How many of the competition's teams have recorded stats. Low coverage is flagged. */
  coverage?: { withStats: number; total: number } | null;
  /** Player ids of people who have since left one of these teams. They still
   *  count in the league ranks, but get no storyline for a side they no longer play for. */
  departed?: ReadonlySet<string>;
  max?: number;
}

/** Fewer games than this and a ranking is flagged as thin. */
export const LIMITED_GAMES = 4;
/** A player needs this many games before a ranking is worth a storyline: one game is a night, not a rank. */
export const MIN_STORY_GAMES = 2;
/** Below this share of teams recording stats, rankings are flagged as incomplete. */
export const LOW_COVERAGE = 0.75;

/** "NBL Division One 2026-27" -> "NBL Division One": the competition as a headline names it. */
export function shortCompetition(name?: string | null): string {
  const base = (name || "").replace(/\s+(?:19|20)?\d{2}\s*[-/–]\s*(?:19|20)?\d{2}\s*$/, "").replace(/\s+(?:19|20)\d{2}\s*$/, "").trim();
  return base;
}

/** Whether a competition is a knockout cup, where most clubs don't record stats. */
export function isCupCompetition(name?: string | null): boolean {
  return /\b(cup|trophy)\b/i.test(name || "");
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];
const ordinal = (n: number) => ORDINAL[n] ?? `${n}th`;
const fmt = (v: number, d = 1) => v.toFixed(d);
/** The name a duel is billed under: "Conroy Hayden" -> "Hayden", "Sam Smith Jr" -> "Smith Jr". */
const surname = (name: string) => {
  const parts = name.trim().split(/\s+/);
  const suffixed = parts.length > 2 && /^(jr|sr|ii|iii|iv)\.?$/i.test(parts[parts.length - 1]);
  return parts.slice(suffixed ? -2 : -1).join(" ");
};

const PLAYER_CATEGORIES = [
  { key: "avg_pts", stat: "Points", unit: "PPG", verb: "scoring", top: "League's top scorer" },
  { key: "avg_reb", stat: "Rebounds", unit: "RPG", verb: "rebounding", top: "League's top rebounder" },
  { key: "avg_ast", stat: "Assists", unit: "APG", verb: "assists", top: "League assist leader" },
  { key: "avg_stl", stat: "Steals", unit: "SPG", verb: "steals", top: "League steals leader" },
  { key: "avg_blk", stat: "Blocks", unit: "BPG", verb: "blocks", top: "League blocks leader" },
] as const;

interface TeamSeason {
  id: string;
  name: string;
  games: number;
  wins: number;
  losses: number;
  ppg: number;
  oppPpg: number;
  rpg: number;
  threePct: number;
  pace: number;
  offRating: number;
  defRating: number;
  netRating: number;
  /** Most recent first. */
  form: boolean[];
}

function buildTeamSeasons(rows: StorylineTeamRow[]): Map<string, TeamSeason> {
  const byTeam = new Map<string, StorylineTeamRow[]>();
  rows.forEach((r) => {
    if (!r.team_id) return;
    byTeam.set(r.team_id, [...(byTeam.get(r.team_id) || []), r]);
  });
  // The opponent's row in the same game, matched on game_key (or numeric_id).
  const gameOf = (r: StorylineTeamRow) => String(r.game_key || r.numeric_id || "");
  const byGame = new Map<string, StorylineTeamRow[]>();
  rows.forEach((r) => {
    const g = gameOf(r);
    if (g) byGame.set(g, [...(byGame.get(g) || []), r]);
  });

  const out = new Map<string, TeamSeason>();
  byTeam.forEach((teamRows, id) => {
    const name = String(teamRows[0]?.name || "");
    const agg = aggregateTeamStats(teamRows, name);
    if (!agg) return;
    const results = teamRows
      .map((r) => {
        const opp = (byGame.get(gameOf(r)) || []).find((o) => o.team_id !== id);
        if (!opp) return null;
        return { key: String(r.numeric_id || r.game_key || ""), pts: Number(r.tot_spoints || 0), opp: Number(opp.tot_spoints || 0) };
      })
      .filter((x): x is { key: string; pts: number; opp: number } => !!x)
      .sort((a, b) => b.key.localeCompare(a.key));
    out.set(id, {
      id,
      name,
      games: agg.games,
      wins: results.filter((r) => r.pts > r.opp).length,
      losses: results.filter((r) => r.pts < r.opp).length,
      ppg: Number(agg.ppg),
      oppPpg: results.length ? results.reduce((s, r) => s + r.opp, 0) / results.length : 0,
      rpg: Number(agg.rpg),
      threePct: Number(agg.threePercentage),
      pace: Number(agg.pace),
      offRating: Number(agg.offRating),
      defRating: Number(agg.defRating),
      netRating: Number(agg.netRating),
      form: results.map((r) => r.pts > r.opp),
    });
  });
  return out;
}

/** 1-based rank of `id` among `teams` by `value` (ties share the better rank). */
function rankOf(teams: TeamSeason[], id: string, value: (t: TeamSeason) => number, lowerIsBetter = false): number | null {
  const me = teams.find((t) => t.id === id);
  if (!me) return null;
  const mine = value(me);
  const better = teams.filter((t) => (lowerIsBetter ? value(t) < mine : value(t) > mine)).length;
  return better + 1;
}

export function buildGameStorylines({
  homeTeam, awayTeam, homeId, awayId, teamRows, players, competitionName, coverage, departed, max = 6,
}: Input): Storyline[] {
  const stories: Storyline[] = [];
  const nameOf = { home: homeTeam, away: awayTeam } as const;
  const comp = shortCompetition(competitionName) || "the league";
  const lowCoverage = !!coverage && coverage.total > 0 && coverage.withStats / coverage.total < LOW_COVERAGE;
  // Where a number comes from, and whether to flag it: few games, or few teams recording stats.
  const scopeFor = (games: number): Pick<Storyline, "scope" | "limited"> => ({
    scope: `${competitionName || "League"} · ${games} game${games === 1 ? "" : "s"}`,
    limited: lowCoverage
      ? `Stats recorded for ${coverage!.withStats} of ${coverage!.total} teams`
      : games < LIMITED_GAMES ? `Only ${games} game${games === 1 ? "" : "s"} played` : undefined,
  });

  // ── Players ────────────────────────────────────────────────────────────
  const homeNorm = normalizeTeamName(homeTeam);
  const awayNorm = normalizeTeamName(awayTeam);
  const sideOfPlayer = (p: PlayerSeasonAverage): "home" | "away" | null => {
    if (departed?.size && (p.player_ids ?? []).some((id) => departed.has(id))) return null;
    if (homeId && p.team_id === homeId) return "home";
    if (awayId && p.team_id === awayId) return "away";
    const n = normalizeTeamName(p.team_name || "");
    if (n && n === homeNorm) return "home";
    if (n && n === awayNorm) return "away";
    return null;
  };
  const eligible = players.filter((p) => p.games_played >= 1);
  const topScorerBySide: Partial<Record<"home" | "away", { p: PlayerSeasonAverage; rank: number }>> = {};

  for (const cat of PLAYER_CATEGORIES) {
    const sorted = [...eligible].sort((a, b) => (b[cat.key] || 0) - (a[cat.key] || 0));
    sorted.slice(0, 5).forEach((p, i) => {
      const value = p[cat.key] || 0;
      if (value <= 0) return;
      // Ties share a rank, so two players on 20.0 PPG are both "No.1".
      const rank = sorted.findIndex((q) => (q[cat.key] || 0) === value) + 1;
      const side = sideOfPlayer(p);
      if (!side) return;
      if (p.games_played < MIN_STORY_GAMES) return;
      if (cat.key === "avg_pts" && !topScorerBySide[side]) topScorerBySide[side] = { p, rank };
      if (rank > 3) return;
      const avg = `${fmt(value)} ${cat.unit}`;
      stories.push({
        id: `player-${cat.key}-${p.player_ids[0] || p.player_name}`,
        kind: "player",
        side,
        rank,
        eyebrow: rank === 1 ? `Leader · ${cat.stat}` : cat.stat,
        headline: rank === 1
          ? `${p.player_name} leads ${comp} in ${cat.verb}`
          : `${p.player_name} ranks ${ordinal(rank)} in ${comp} in ${cat.verb}`,
        detail: `${avg} for ${nameOf[side]}`,
        card: {
          subject: p.player_name,
          headline: rank === 1 ? cat.top : `${ordinal(rank)} in ${cat.verb}`,
          figures: [{ value: fmt(value), label: cat.unit }, { value: String(p.games_played), label: p.games_played === 1 ? "Game" : "Games" }],
        },
        ...scopeFor(p.games_played),
        player: { name: p.player_name, playerIds: p.player_ids },
        priority: (rank === 1 ? 100 : rank === 2 ? 70 : 60) + (cat.key === "avg_pts" ? 5 : 0) - i * 0.01,
      });
    });
  }

  // Both sides bring a top-five scorer: a scoring duel.
  const hs = topScorerBySide.home;
  const as = topScorerBySide.away;
  if (hs && as && hs.rank <= 5 && as.rank <= 5) {
    stories.push({
      id: "matchup-scoring-duel",
      kind: "matchup",
      side: "both",
      eyebrow: "Scoring duel",
      headline: `${hs.p.player_name} vs ${as.p.player_name}`,
      detail: `${ordinal(hs.rank)} and ${ordinal(as.rank)} in ${comp} scoring: ${fmt(hs.p.avg_pts)} vs ${fmt(as.p.avg_pts)} PPG`,
      card: {
        subject: "Scoring duel",
        headline: `${surname(hs.p.player_name)} v ${surname(as.p.player_name)}`,
        figures: [{ value: fmt(hs.p.avg_pts), label: `${surname(hs.p.player_name)} PPG` }, { value: fmt(as.p.avg_pts), label: `${surname(as.p.player_name)} PPG` }],
      },
      ...scopeFor(Math.min(hs.p.games_played, as.p.games_played)),
      priority: 88,
    });
  }

  // ── Teams ──────────────────────────────────────────────────────────────
  const seasons = buildTeamSeasons(teamRows);
  const teams = Array.from(seasons.values()).filter((t) => t.games > 0);
  const resolveId = (id: string | null | undefined, name: string) =>
    (id && seasons.has(id) ? id : null) ??
    teams.find((t) => normalizeTeamName(t.name) === normalizeTeamName(name))?.id ?? null;
  const ids = { home: resolveId(homeId, homeTeam), away: resolveId(awayId, awayTeam) };

  if (teams.length >= 4) {
    // Ratings only when every team has them; otherwise points for / against.
    const hasRatings = teams.every((t) => t.offRating > 0 && t.defRating > 0);
    const offence = hasRatings
      ? { value: (t: TeamSeason) => t.offRating, show: (t: TeamSeason) => `${fmt(t.offRating)} offensive rating`, unit: "Off rating" }
      : { value: (t: TeamSeason) => t.ppg, show: (t: TeamSeason) => `${fmt(t.ppg)} points per game`, unit: "PPG" };
    const defence = hasRatings
      ? { value: (t: TeamSeason) => t.defRating, show: (t: TeamSeason) => `${fmt(t.defRating)} defensive rating`, unit: "Def rating" }
      : { value: (t: TeamSeason) => t.oppPpg, show: (t: TeamSeason) => `${fmt(t.oppPpg)} points allowed per game`, unit: "Allowed" };

    const teamCats: {
      key: string; label: string; value: (t: TeamSeason) => number; show: (t: TeamSeason) => string;
      /** The card's words and the number's label; `figure` when the value needs a sign or a unit. */
      short: (rank: number) => string; unit: string; figure?: (t: TeamSeason) => string;
      lower?: boolean; maxRank: number; headline: (team: string, rank: number) => string; base: number;
    }[] = [
      { key: "off", label: "Offence", ...offence, maxRank: 3, base: 80, short: (r) => (r === 1 ? "Best offence" : `${ordinal(r)}-best offence`),
        headline: (team, r) => r === 1 ? `${team} have the best offence in ${comp}` : `${team} have the ${ordinal(r)}-best offence in ${comp}` },
      { key: "def", label: "Defence", ...defence, lower: true, maxRank: 3, base: 80, short: (r) => (r === 1 ? "Best defence" : `${ordinal(r)}-best defence`),
        headline: (team, r) => r === 1 ? `${team} have the best defence in ${comp}` : `${team} have the ${ordinal(r)}-best defence in ${comp}` },
      ...(hasRatings ? [{ key: "net", label: "Net rating", value: (t: TeamSeason) => t.netRating, show: (t: TeamSeason) => `${t.netRating > 0 ? "+" : ""}${fmt(t.netRating)} net rating`, maxRank: 1, base: 76,
        short: () => "Best net rating", unit: "Net rating", figure: (t: TeamSeason) => `${t.netRating > 0 ? "+" : ""}${fmt(t.netRating)}`,
        headline: (team: string) => `${team} own the best net rating in ${comp}` }] : []),
      ...(teams.every((t) => t.pace > 0) ? [{ key: "pace", label: "Pace", value: (t: TeamSeason) => t.pace, show: (t: TeamSeason) => `${fmt(t.pace)} possessions per game`, maxRank: 1, base: 62, short: () => "Fastest pace", unit: "Possessions",
        headline: (team: string) => `${team} play at the fastest pace in ${comp}` }] : []),
      { key: "3p", label: "Three-point shooting", value: (t) => t.threePct, show: (t) => `${fmt(t.threePct)}% from three`, maxRank: 1, base: 64, short: () => "Best from three", unit: "3PT", figure: (t) => `${fmt(t.threePct)}%`,
        headline: (team) => `${team} are the best three-point shooting team in ${comp}` },
      { key: "reb", label: "Rebounding", value: (t) => t.rpg, show: (t) => `${fmt(t.rpg)} rebounds per game`, maxRank: 1, base: 60, short: () => "Rule the glass", unit: "RPG",
        headline: (team) => `${team} rule the glass in ${comp}` },
    ];

    const ranks: Record<string, Partial<Record<"home" | "away", number>>> = {};
    for (const cat of teamCats) {
      ranks[cat.key] = {};
      (["home", "away"] as const).forEach((side) => {
        const id = ids[side];
        if (!id) return;
        const rank = rankOf(teams, id, cat.value, cat.lower);
        if (!rank) return;
        ranks[cat.key][side] = rank;
        if (rank > cat.maxRank) return;
        const t = seasons.get(id)!;
        // A shared value isn't a distinction ("joint-best" of a tied league).
        if (teams.filter((o) => cat.value(o) === cat.value(t)).length > 1) return;
        stories.push({
          id: `team-${cat.key}-${side}`,
          kind: "team",
          side,
          rank,
          eyebrow: cat.label,
          headline: cat.headline(nameOf[side], rank),
          detail: cat.show(t),
          card: {
            subject: clubDisplayName(nameOf[side]),
            headline: cat.short(rank),
            figures: [
              { value: cat.figure ? cat.figure(t) : fmt(cat.value(t)), label: cat.unit },
              ...(t.wins + t.losses > 0 ? [{ value: `${t.wins}–${t.losses}`, label: "Record" }] : []),
            ],
          },
          ...scopeFor(t.games),
          priority: cat.base - (rank - 1) * 12,
        });
      });
    }

    // Strength on strength: a top-three offence against a top-three defence.
    (["home", "away"] as const).forEach((side) => {
      const other = side === "home" ? "away" : "home";
      const off = ranks.off?.[side];
      const def = ranks.def?.[other];
      if (off && def && off <= 3 && def <= 3) {
        const both1 = off === 1 && def === 1;
        stories.push({
          id: `matchup-off-def-${side}`,
          kind: "matchup",
          side: "both",
          eyebrow: both1 ? "Unstoppable force vs immovable object" : "Strength on strength",
          headline: `${both1 ? "No.1" : ordinal(off)} offence meets ${both1 ? "No.1" : ordinal(def)} defence`,
          detail: `${nameOf[side]}'s attack against ${nameOf[other]}'s defence in ${comp}`,
          card: {
            // In the order of the headline, so it is clear whose offence and whose defence.
            subject: `${clubDisplayName(nameOf[side])} v ${clubDisplayName(nameOf[other])}`,
            headline: `${both1 ? "No.1" : ordinal(off)} offence v ${both1 ? "No.1" : ordinal(def)} defence`,
            figures: [
              { value: fmt(offence.value(seasons.get(ids[side]!)!)), label: offence.unit },
              { value: fmt(defence.value(seasons.get(ids[other]!)!)), label: defence.unit },
            ],
          },
          ...scopeFor(Math.min(seasons.get(ids[side]!)!.games, seasons.get(ids[other]!)!.games)),
          priority: both1 ? 96 : 84 - (off + def),
        });
      }
    });

    // Standings: rank by win %, then wins.
    const table = [...teams].sort((a, b) => {
      const pa = a.wins / Math.max(1, a.wins + a.losses);
      const pb = b.wins / Math.max(1, b.wins + b.losses);
      return pb - pa || b.wins - a.wins;
    });
    const pos = (id: string | null) => (id ? table.findIndex((t) => t.id === id) + 1 : 0);
    const hp = pos(ids.home);
    const ap = pos(ids.away);
    if (hp && ap && Math.max(hp, ap) <= 4) {
      const [first, second] = hp < ap ? (["home", "away"] as const) : (["away", "home"] as const);
      stories.push({
        id: "standings-clash",
        kind: "standings",
        side: "both",
        eyebrow: Math.max(hp, ap) <= 2 ? "Top-of-the-table clash" : "Top-four clash",
        headline: `${ordinal(Math.min(hp, ap))} vs ${ordinal(Math.max(hp, ap))} in ${comp}`,
        detail: `${nameOf[first]} (${seasons.get(ids[first]!)!.wins}-${seasons.get(ids[first]!)!.losses}) take on ${nameOf[second]} (${seasons.get(ids[second]!)!.wins}-${seasons.get(ids[second]!)!.losses})`,
        card: {
          subject: Math.max(hp, ap) <= 2 ? "Top of the table" : "Top-four clash",
          headline: `${ordinal(Math.min(hp, ap))} v ${ordinal(Math.max(hp, ap))}`,
          figures: [first, second].map((side) => {
            const t = seasons.get(ids[side]!)!;
            return { value: `${t.wins}–${t.losses}`, label: clubDisplayName(nameOf[side]) };
          }),
        },
        ...scopeFor(Math.min(seasons.get(ids[first]!)!.games, seasons.get(ids[second]!)!.games)),
        priority: Math.max(hp, ap) <= 2 ? 92 : 78,
      });
    }
  }

  // Form and streaks come from formStorylines, which reads games in date order.

  // ── Last meeting ───────────────────────────────────────────────────────
  if (ids.home && ids.away) {
    const games = new Map<string, { home?: number; away?: number; key: string }>();
    teamRows.forEach((r) => {
      const g = String(r.game_key || r.numeric_id || "");
      if (!g || (r.team_id !== ids.home && r.team_id !== ids.away)) return;
      const entry = games.get(g) || { key: String(r.numeric_id || r.game_key || "") };
      if (r.team_id === ids.home) entry.home = Number(r.tot_spoints || 0);
      else entry.away = Number(r.tot_spoints || 0);
      games.set(g, entry);
    });
    const last = Array.from(games.values())
      .filter((g) => g.home != null && g.away != null)
      .sort((a, b) => b.key.localeCompare(a.key))[0];
    if (last) {
      const homeWon = (last.home as number) > (last.away as number);
      const winner = homeWon ? "home" : "away";
      const margin = Math.abs((last.home as number) - (last.away as number));
      stories.push({
        id: "h2h-last",
        kind: "h2h",
        side: winner,
        eyebrow: "Last meeting",
        headline: margin <= 5 ? `Last time it went down to the wire` : `${nameOf[winner]} won the last meeting`,
        detail: `${homeTeam} ${last.home} – ${last.away} ${awayTeam}`,
        card: {
          subject: clubDisplayName(nameOf[winner]),
          headline: "Won the last meeting",
          figures: [
            { value: homeWon ? `${last.home}–${last.away}` : `${last.away}–${last.home}`, label: "Score" },
            { value: `+${margin}`, label: "Margin" },
          ],
        },
        scope: competitionName || undefined,
        priority: margin <= 5 ? 66 : 48,
      });
    }
  }

  // "No.1 offence meets No.1 defence" already tells the offence and defence
  // stories, so drop those two when it appears.
  (["home", "away"] as const).forEach((side) => {
    if (!stories.some((s) => s.id === `matchup-off-def-${side}`)) return;
    const other = side === "home" ? "away" : "home";
    for (let i = stories.length - 1; i >= 0; i--) {
      if (stories[i].id === `team-off-${side}` || stories[i].id === `team-def-${other}`) stories.splice(i, 1);
    }
  });

  return finalizeStorylines(stories, max);
}

/** One storyline per player at most (their best), strongest first, trimmed to `max`. */
export function finalizeStorylines(stories: Storyline[], max = 6): Storyline[] {
  const seenPlayer = new Set<string>();
  return [...stories]
    .sort((a, b) => b.priority - a.priority)
    .filter((s) => {
      if (!s.player) return true;
      const key = s.player.playerIds[0] || s.player.name;
      if (seenPlayer.has(key)) return false;
      seenPlayer.add(key);
      return true;
    })
    .slice(0, max);
}
