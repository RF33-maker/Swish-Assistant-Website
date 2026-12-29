/**
 * A team's results, worked out from the box-score rows.
 *
 * A score we don't have stays unknown. It must never count as nought: a page
 * whose connection dropped before the opponents' rows arrived used to turn
 * every game into a win.
 */
export interface PlayerRow {
  id?: string | null;
  game_key: string;
  team_name?: string | null;
  spoints?: number | null;
}

export interface TeamRow {
  game_key: string;
  name?: string | null;
  side?: string | number | null;
}

export interface GameResult {
  opponent?: string;
  opponentScore?: number;
  isWin?: boolean;
  isHome?: boolean;
}

const points = (rows: PlayerRow[]) => rows.reduce((sum, r) => sum + (r.spoints || 0), 0);

function byGame<T extends { game_key: string }>(rows: T[]): Map<string, T[]> {
  const games = new Map<string, T[]>();
  for (const r of rows) {
    const list = games.get(r.game_key);
    if (list) list.push(r);
    else games.set(r.game_key, [r]);
  }
  return games;
}

/** Each of the team's games by game_key. Pass null for rows that didn't load. */
export function teamGameResults({ ourRows, playerRows, teamRows, isUs, homeTeams }: {
  /** The team's own player rows. */
  ourRows: PlayerRow[];
  /** Every player row of those games, both sides. */
  playerRows: PlayerRow[] | null | undefined;
  /** The team_stats rows of those games. */
  teamRows: TeamRow[] | null | undefined;
  isUs: (teamName: string) => boolean;
  /** Home team by game_key, from the schedule, for games with no team_stats rows. */
  homeTeams?: Map<string, string>;
}): Map<string, GameResult> {
  const everyone = byGame(playerRows || []);
  const teams = byGame(teamRows || []);
  const results = new Map<string, GameResult>();

  byGame(ourRows).forEach((ours, gameKey) => {
    // Matched row by row, not by player: someone who has since changed clubs
    // still scored for the other side on the day.
    const ourIds = new Set(ours.map((r) => r.id).filter(Boolean));
    const ourNames = new Set(ours.map((r) => r.team_name).filter(Boolean));
    const theirs = (everyone.get(gameKey) || []).filter((r) => !(r.id && ourIds.has(r.id)) && !(r.team_name && ourNames.has(r.team_name)));

    const sides = teams.get(gameKey) || [];
    const us = sides.find((t) => isUs(t.name || ""));
    const them = sides.find((t) => !isUs(t.name || ""));
    const homeTeam = homeTeams?.get(gameKey);

    const opponentScore = theirs.length ? points(theirs) : undefined;
    results.set(gameKey, {
      opponent: them?.name || undefined,
      opponentScore,
      isWin: opponentScore === undefined ? undefined : points(ours) > opponentScore,
      isHome: us && them ? String(us.side) === "1" : homeTeam ? isUs(homeTeam) : undefined,
    });
  });
  return results;
}

export interface TeamRecord { wins: number; losses: number }

/** Wins and losses over the games whose result is known. */
export function recordOf(games: Array<{ isWin?: boolean }>): TeamRecord {
  return {
    wins: games.filter((g) => g.isWin === true).length,
    losses: games.filter((g) => g.isWin === false).length,
  };
}

/** "8-8", or a dash when no result is known. */
export function recordLabel({ wins, losses }: TeamRecord): string {
  return wins + losses > 0 ? `${wins}-${losses}` : "–";
}
