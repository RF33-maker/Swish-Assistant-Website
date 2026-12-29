/**
 * Season figures for percentages and ratios, worked out from the season's totals.
 *
 * Each game's box score stores its own eFG%, TS% and so on, and those are right for that game.
 * Averaging them isn't right for a season: a night of one made shot from one attempt would count
 * as much as a night of fifteen. So a season adds up the makes and attempts first, then divides,
 * the way FG% has always been done.
 *
 * Works on player rows (`spoints`) and team rows (`tot_spoints`). The per-game formulas are the
 * backend's (SAB: advanced_player_stats.py and advanced_team_stats.py); keep the two in step.
 */

type Row = Record<string, any>;

/** What one game adds to the top and the bottom of the division. */
export type RateParts = [top: number, bottom: number];

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

const isTeamRow = (row: Row): boolean => row.tot_sfieldgoalsattempted !== undefined;

const box = (row: Row, column: string): number => num(isTeamRow(row) ? row[`tot_${column}`] : row[column]);

const pts = (r: Row) => box(r, "spoints");
const fgm = (r: Row) => box(r, "sfieldgoalsmade");
const fga = (r: Row) => box(r, "sfieldgoalsattempted");
const tpm = (r: Row) => box(r, "sthreepointersmade");
const tpa = (r: Row) => box(r, "sthreepointersattempted");
const ftm = (r: Row) => box(r, "sfreethrowsmade");
const fta = (r: Row) => box(r, "sfreethrowsattempted");
const ast = (r: Row) => box(r, "sassists");
const tov = (r: Row) => box(r, "sturnovers");
const oreb = (r: Row) => box(r, "sreboundsoffensive");

/** A share of points is stored per game, so each game counts by the points scored in it. */
const pointsShare = (column: string) => (r: Row): RateParts | null =>
  r[column] === null || r[column] === undefined ? null : [num(r[column]) * pts(r), pts(r)];

const RATES: Record<string, (r: Row) => RateParts | null> = {
  sfieldgoalspercentage: (r) => [100 * fgm(r), fga(r)],
  sthreepointerspercentage: (r) => [100 * tpm(r), tpa(r)],
  sfreethrowspercentage: (r) => [100 * ftm(r), fta(r)],
  efg_percent: (r) => [100 * (fgm(r) + 0.5 * tpm(r)), fga(r)],
  ts_percent: (r) => [100 * pts(r), 2 * (fga(r) + 0.44 * fta(r))],
  three_point_rate: (r) => [100 * tpa(r), fga(r)],
  ast_to_ratio: (r) => [ast(r), tov(r)],
  // A team's turnovers are out of its possessions; a player's are out of the plays they finished.
  tov_percent: (r) => [
    100 * tov(r),
    isTeamRow(r) ? fga(r) + 0.4 * fta(r) - oreb(r) + tov(r) : fga(r) + 0.44 * fta(r) + ast(r) + tov(r),
  ],
  pts_percent_2pt: pointsShare("pts_percent_2pt"),
  pts_percent_3pt: pointsShare("pts_percent_3pt"),
  pts_percent_ft: pointsShare("pts_percent_ft"),
  pts_percent_midrange: pointsShare("pts_percent_midrange"),
  pts_percent_pitp: pointsShare("pts_percent_pitp"),
  pts_percent_fastbreak: pointsShare("pts_percent_fastbreak"),
  pts_percent_second_chance: pointsShare("pts_percent_second_chance"),
  pts_percent_off_turnovers: pointsShare("pts_percent_off_turnovers"),
};

/** True for the figures this file works out from totals. */
export const isSeasonRate = (key: string): boolean => Object.prototype.hasOwnProperty.call(RATES, key);

/**
 * One game's contribution, or null when the game has no value for it. A game with nothing to
 * divide by is left out: a forfeit is saved with a score and no shots, and its points would
 * otherwise lift TS%. Assists without a turnover still count.
 */
export function seasonRateParts(key: string, row: Row): RateParts | null {
  const parts = isSeasonRate(key) ? RATES[key](row) : null;
  return parts && (parts[1] > 0 || key === "ast_to_ratio") ? parts : null;
}

/** The figure over all the given games, or null when there is nothing to divide by. */
export function seasonRate(key: string, rows: Row[]): number | null {
  let top = 0;
  let bottom = 0;
  for (const row of rows) {
    const parts = seasonRateParts(key, row);
    if (!parts) continue;
    top += parts[0];
    bottom += parts[1];
  }
  if (bottom > 0) return top / bottom;
  // Assists with no turnovers all season: show the assists, as the leaders card does.
  return key === "ast_to_ratio" && top > 0 ? top : null;
}

/** Fewest shots to be ranked on a shooting rate: four a game over half the season, and never under 20. */
export const minSeasonShots = (mostGames: number): number => Math.max(20, 4 * Math.round(mostGames / 2));
