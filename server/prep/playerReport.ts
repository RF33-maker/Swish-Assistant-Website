import { supabaseAdmin } from "../supabaseServiceClient";
import { getLeagueSides } from "../teamSides";
import { isSameTeam } from "@shared/teamIdentity";
import { BOX_COLUMNS, leagueBaseline, type BoxLine, type PlayerBaseline } from "./playerScout";
import { nextFixture, type NextFixture, type ScheduleRow, type TeamRef } from "./prepRules";
import { matchScale, playerCards, positionModel, readPosition, type MatchupCandidate, type PlayerCard } from "./matchups";
import { assemblePlayerReport, type PlayerScoutReport } from "./playerReportRules";
import { withAiCues } from "./playerReportAi";
import { buildPlan, keyPlayers, teamRates } from "./playerPlan";
import { buildRotationScout, NoRotationData, warmRotation, type RotationScout } from "../rotationScoutService";
import { sharedMinutes } from "../rotationScout";
import { competitionNames, teamForClaim, upcomingSchedule, type ClaimContext } from "./prepRoutes";

/**
 * Swish+ Pro for players: the individual scouting report's database side.
 * Reads box scores, players and the schedule; writes nothing. The rules are in
 * matchups.ts and playerReportRules.ts.
 */

const LINES_TTL_MS = 6 * 60 * 60_000;
type Line = BoxLine & { team_id?: string | null };
const linesCache = new Map<string, { at: number; lines: Line[] }>();

/** Every box-score line in a competition, with the side it was for. */
async function competitionLines(leagueId: string): Promise<Line[]> {
  const hit = linesCache.get(leagueId);
  if (hit && Date.now() - hit.at < LINES_TTL_MS) return hit.lines;
  const lines: Line[] = [];
  for (let from = 0; from <= 30_000; from += 1000) {
    const { data, error } = await supabaseAdmin.from("player_stats").select(`${BOX_COLUMNS}, team_name, team_id`)
      .eq("league_id", leagueId).not("game_key", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    lines.push(...((data || []) as unknown as Line[]));
    if (!data || data.length < 1000) break;
  }
  linesCache.set(leagueId, { at: Date.now(), lines });
  return lines;
}

/** Below this many regulars (a cup, early season) the comparison also takes in the player's own league. */
const ENOUGH_REGULARS = 40;

type SameSide = (a: { name: string; leagueId: string }, b: { name: string; leagueId: string }) => boolean;

export interface PlayerReportContext {
  claim: ClaimContext;
  team: TeamRef | null;
  fixture: (NextFixture & { competition: string | null }) | null;
  report: PlayerScoutReport | null;
}

async function sameSideFn(): Promise<SameSide> {
  const sides = await getLeagueSides();
  return (a, b) => isSameTeam(sides.name(a.name, a.leagueId), sides.name(b.name, b.leagueId));
}

/** The claimed player's team, next game and (when asked) the report. Reads only. */
export async function playerReportFor(
  claim: ClaimContext,
  opts: { now?: Date; schedule?: ScheduleRow[]; sameSide?: SameSide; withReport?: boolean; ai?: boolean; /** false: match up on average minutes only, as before rotations (for comparing the two). */ rotation?: boolean } = {},
): Promise<PlayerReportContext> {
  const now = opts.now ?? new Date();
  const team = await teamForClaim(claim);
  if (!team) return { claim, team: null, fixture: null, report: null };
  const sameSide = opts.sameSide ?? (await sameSideFn());
  const next = nextFixture(team, opts.schedule ?? (await upcomingSchedule(now)), now, sameSide);
  if (!next) return { claim, team, fixture: null, report: null };
  const names = await competitionNames([next.leagueId]);
  const fixture = { ...next, competition: names.get(next.leagueId) ?? null };
  if (opts.withReport === false) return { claim, team, fixture, report: null };
  const report = await buildReport(claim, team, fixture, sameSide, now, opts.rotation !== false);
  return { claim, team, fixture, report: opts.ai === false || report.plan ? report : await withAiCues(report) };
}

/** Fewer games than this on either side and a rotation isn't a pattern yet. */
const MIN_ROTATION_GAMES = 3;

/** Games from `now` on, so a report built as of an earlier date can't see them. Empty for a normal, live build. */
async function gamesAfter(leagueIds: string[], now: Date): Promise<Set<string>> {
  if (Date.now() - now.getTime() < 6 * 60 * 60_000) return new Set();
  const { data, error } = await supabaseAdmin.from("game_schedule").select("game_key").in("league_id", leagueIds).gte("matchtime", now.toISOString()).limit(1000);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((g: any) => g.game_key));
}

const commonest = (xs: Array<string | null | undefined>): string | null => {
  const n = new Map<string, number>();
  for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  return Array.from(n.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** Both rotations; null where there's no substitution data, "failed" when it couldn't be read just now. */
async function rotationFor(playerId: string | null, opponentTeamId: string | null, leagueIds: string[], exclude: Set<string>): Promise<RotationScout | null | "failed"> {
  if (!playerId || !opponentTeamId) return null;
  try {
    const rot = await buildRotationScout({ playerId, opponentTeamId, leagueIds, spells: true, exclude });
    return rot.me && rot.games.myPlayed >= MIN_ROTATION_GAMES && rot.games.theirs >= MIN_ROTATION_GAMES ? rot : null;
  } catch (err: any) {
    if (err instanceof NoRotationData) return null;
    console.error("[player-scout] rotation read failed:", err?.message ?? err);
    return "failed";
  }
}

async function buildReport(claim: ClaimContext, team: TeamRef, fixture: NextFixture & { competition: string | null }, sameSide: SameSide, now: Date, useRotation: boolean): Promise<PlayerScoutReport> {
  // The fixture's competition, plus the player's own league when the fixture's is thin (a cup tie).
  const leagueIds = [fixture.leagueId];
  if (useRotation) warmRotation([fixture.leagueId]);
  let exclude = await gamesAfter(leagueIds, now);
  const upTo = (ls: Line[]) => (exclude.size ? ls.filter((l) => !exclude.has(l.game_key!)) : ls);
  let lines = upTo(await competitionLines(fixture.leagueId));
  let baseline: PlayerBaseline = leagueBaseline(lines);
  if (baseline.regulars < ENOUGH_REGULARS && team.leagueId !== fixture.leagueId) {
    leagueIds.push(team.leagueId);
    exclude = await gamesAfter(leagueIds, now);
    lines = [...lines, ...upTo(await competitionLines(team.leagueId))];
    baseline = leagueBaseline(lines);
  }
  const names = await competitionNames(leagueIds);
  const where = leagueIds.map((id) => names.get(id)).filter(Boolean).join(" and ") || "this competition";
  const comparedWith = baseline.regulars
    ? `Every "more than X%" compares with the ${baseline.regulars} regulars (${baseline.withMinutes ? "2+ games, 10+ minutes a game" : "2+ games"}) in ${where}.`
    : null;

  // The player: every one of their claimed rows, as one card. Lines are deduplicated by game.
  const mine = new Set(claim.rows.map((r) => r.playerId));
  const myCard = playerCards(lines.filter((l) => l.player_id && mine.has(l.player_id)), () => "me").get("me") ?? null;

  // The opponent: lines for their side, one card each.
  // Lines carry no league of their own, so the side's name is matched as in the fixture's competition.
  const theirs = lines.filter((l) => l.team_name && sameSide({ name: l.team_name, leagueId: fixture.leagueId }, { name: fixture.opponent, leagueId: fixture.leagueId }));
  const cards = playerCards(theirs);

  // The league's spread, for likely positions.
  const model = positionModel(playerCards(lines).values());

  // Names, shirts, stored positions and heights.
  const ids = Array.from(new Set([...Array.from(cards.keys()), ...Array.from(mine)]));
  const meta = new Map<string, { full_name: string; shirtNumber: string | null; position: string | null; height_cm: number | null; league_id: string | null }>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabaseAdmin.from("players").select("id, full_name, shirtNumber, position, height_cm, league_id").in("id", ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    for (const p of data || []) meta.set((p as any).id, p as any);
  }

  // The opponent's last three games, for who has been playing.
  const theirGames = Array.from(new Set(theirs.map((l) => l.game_key!).filter(Boolean)));
  const dates = new Map<string, string>();
  for (let i = 0; i < theirGames.length; i += 200) {
    const { data } = await supabaseAdmin.from("game_schedule").select("game_key, matchtime").in("game_key", theirGames.slice(i, i + 200));
    for (const g of data || []) if ((g as any).matchtime) dates.set((g as any).game_key, (g as any).matchtime);
  }
  const lastThree = theirGames.filter((k) => dates.has(k)).sort((a, b) => dates.get(b)!.localeCompare(dates.get(a)!)).slice(0, 3);

  const read = !useRotation ? null : await rotationFor(
    commonest(lines.filter((l) => l.player_id && mine.has(l.player_id)).map((l) => l.player_id)),
    commonest(theirs.map((l) => l.team_id)),
    leagueIds, exclude,
  );
  const rot = read === "failed" ? null : read;

  const opponents: MatchupCandidate[] = [];
  for (const card of Array.from(cards.values())) {
    const m = meta.get(card.playerId);
    const position = readPosition(card, model, m?.position ?? null, m?.height_cm ?? null);
    if (!m || !position) continue;
    opponents.push({
      playerId: card.playerId,
      name: m.full_name,
      shirt: m.shirtNumber == null ? null : String(m.shirtNumber),
      card,
      position,
      scale: matchScale(card, model, m?.position ?? null, m?.height_cm ?? null) ?? undefined,
      sharedMins: rot?.me ? sharedMinutes(rot.me.slotsWhenPlaying, rot.opponents.find((o) => o.playerId === card.playerId)?.slotsWhenPlaying ?? []) : null,
      recent: { played: lastThree.filter((k) => card.games.includes(k)).length, of: lastThree.length },
    });
  }

  // The player's position: the profile's (the fixture competition's row first), else likely.
  const myRows = claim.rows.map((r) => meta.get(r.playerId)).filter(Boolean) as Array<{ position: string | null; height_cm: number | null; league_id: string | null }>;
  const storedRow = myRows.find((r) => r.position?.trim() && r.league_id === fixture.leagueId) ?? myRows.find((r) => r.position?.trim());
  const height = myRows.find((r) => r.height_cm)?.height_cm ?? null;
  const myPosition = readPosition(myCard, model, storedRow?.position ?? null, height);

  const report = assemblePlayerReport({
    me: { playerId: claim.primaryPlayerId, name: claim.playerName, card: myCard as PlayerCard | null, position: myPosition, scale: matchScale(myCard, model, storedRow?.position ?? null, height) ?? undefined, rotationMins: rot?.me?.mpg ?? null },
    fixture: { gameKey: fixture.gameKey, leagueId: fixture.leagueId, opponent: fixture.opponent, teamName: fixture.teamName, home: fixture.home, matchtime: fixture.matchtime, competition: fixture.competition },
    opponents,
    baseline,
    comparedWith,
    now,
  });
  if (!report.matchups.length) return report;

  // One key per club, whatever its spelling in each box score.
  const spelt = new Map<string, string>();
  for (const name of Array.from(new Set(lines.map((l) => l.team_name).filter(Boolean) as string[]))) {
    const same = Array.from(new Set(spelt.values())).find((k) => sameSide({ name, leagueId: fixture.leagueId }, { name: k, leagueId: fixture.leagueId }));
    spelt.set(name, same ?? name);
  }
  const keyFor = (name: string) => Array.from(new Set(spelt.values())).find((k) => sameSide({ name, leagueId: fixture.leagueId }, { name: k, leagueId: fixture.leagueId })) ?? name;
  report.plan = buildPlan({
    rot,
    me: { orebPg: myCard!.orebPg, tovPg: myCard!.tovPg, ftaPg: myCard!.ftaPg, strengths: report.player.strengths },
    matchups: report.matchups.map((m) => ({ ...m, sharedMins: opponents.find((o) => o.playerId === m.playerId)?.sharedMins ?? null })),
    rates: teamRates(lines, (n) => spelt.get(n) ?? n),
    them: keyFor(fixture.opponent),
    us: keyFor(fixture.teamName),
    keyPlayers: keyPlayers(opponents.map((o) => ({ name: o.name, ppg: o.card.ppg, astPg: o.card.astPg, gp: o.card.gp, recent: o.recent.played }))),
  });
  if (read === "failed") report.plan.rotationFailed = true;
  return report;
}
