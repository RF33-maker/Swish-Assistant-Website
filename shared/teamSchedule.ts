/**
 * A club side's fixtures still to play, across every competition it is in.
 *
 * The men's and women's sides of a club often share a feed name ("Manchester
 * Basketball" is in both SLB championships), so a fixture only counts when the
 * competition's side matches too — the rules in ./teamIdentity.
 */
import { clubDisplayName, feedName, sideName, teamClubKey } from "./teamIdentity";
import { storedToInstant } from "./gameTime";

export interface ScheduleRow {
  game_key: string;
  league_id: string | null;
  hometeam: string | null;
  awayteam: string | null;
  matchtime: string | null;
  status: string | null;
}

export interface ScheduleCompetition {
  league_id: string;
  name: string;
  slug: string | null;
  gender: string | null;
  is_public: boolean | null;
}

export interface TeamFixture {
  gameKey: string;
  leagueId: string;
  competition: string;
  competitionSlug: string | null;
  /** UK wall-clock time stored as UTC, as everywhere on the site: format it in UTC. */
  matchtime: string;
  isHome: boolean;
  opponent: string;
  /** The home side's teamClubKey: whose ticket page sells this game. */
  homeKey: string;
  live: boolean;
}

/** How long after tip-off a game stays on the list while the feed hasn't called it final. */
export const IN_PLAY_HOURS = 3;

const NOT_COMING = /^(final|postponed|cancelled|canceled|abandoned)$/i;

export function isWomenCompetition(c: Pick<ScheduleCompetition, "name" | "gender"> | null | undefined): boolean {
  return /^women/i.test(c?.gender || "") || /\b(women|wnbl|wbbl|weabl)\b/i.test(c?.name || "");
}

/**
 * The part of each spelling every import shares ("Bristol Flyers Senior Women"
 * → "Bristol Flyers"), to search the fixtures by. Characters that mean
 * something in a filter are dropped.
 */
export function scheduleSearchTerms(names: Array<string | null | undefined>): string[] {
  const terms = names
    .map((n) => feedName(clubDisplayName(n || "")).replace(/\s+(II|III|IV)$/i, "").replace(/[%_*,()"\\]/g, " ").replace(/\s+/g, " ").trim())
    .filter((t) => t.length >= 3);
  return Array.from(new Set(terms));
}

/** Which club side a page is about: its teamClubKey, women's competitions kept apart. */
export function scheduleSideKey(team: string, leagueIds: string[], competitions: ScheduleCompetition[]): string {
  const women = competitions.some((c) => leagueIds.includes(c.league_id) && isWomenCompetition(c)) || /\bwomen\b/i.test(team);
  return teamClubKey(sideName(team, women ? "Women" : null));
}

export function teamFixtures({ team, leagueIds, rows, competitions, now = new Date() }: {
  /** The side's name as the open competition spells it. */
  team: string;
  /** The open competition's ids; they say which side is meant, and may be private children of a public one. */
  leagueIds: string[];
  rows: ScheduleRow[];
  competitions: ScheduleCompetition[];
  now?: Date;
}): TeamFixture[] {
  const comps = new Map(competitions.map((c) => [c.league_id, c]));
  const ourKey = scheduleSideKey(team, leagueIds, competitions);

  const seen = new Set<string>();
  const fixtures: TeamFixture[] = [];
  for (const row of rows) {
    const comp = row.league_id ? comps.get(row.league_id) : undefined;
    if (!comp || !row.matchtime || !row.hometeam || !row.awayteam || seen.has(row.game_key)) continue;
    if (comp.is_public === false && !leagueIds.includes(comp.league_id)) continue;
    if (NOT_COMING.test((row.status || "").trim())) continue;

    const start = storedToInstant(row.matchtime)?.getTime();
    if (start == null || start < now.getTime() - IN_PLAY_HOURS * 3_600_000) continue;

    const gender = isWomenCompetition(comp) ? "Women" : null;
    const homeKey = teamClubKey(sideName(row.hometeam, gender));
    const isHome = homeKey === ourKey;
    if (!isHome && teamClubKey(sideName(row.awayteam, gender)) !== ourKey) continue;

    seen.add(row.game_key);
    fixtures.push({
      gameKey: row.game_key,
      leagueId: comp.league_id,
      competition: comp.name,
      competitionSlug: comp.slug,
      matchtime: row.matchtime,
      isHome,
      opponent: isHome ? row.awayteam : row.hometeam,
      homeKey,
      live: start <= now.getTime() && /^(live|q[1-4]|ot|half)/i.test((row.status || "").trim()),
    });
  }
  return fixtures.sort((a, b) => a.matchtime.localeCompare(b.matchtime));
}

/** "2027-01" groups under one heading each, in order. */
export function fixturesByMonth(fixtures: TeamFixture[]): Array<{ month: string; label: string; fixtures: TeamFixture[] }> {
  const groups: Array<{ month: string; label: string; fixtures: TeamFixture[] }> = [];
  for (const f of fixtures) {
    const month = f.matchtime.slice(0, 7);
    let group = groups[groups.length - 1];
    if (!group || group.month !== month) {
      group = {
        month,
        label: new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(f.matchtime)),
        fixtures: [],
      };
      groups.push(group);
    }
    group.fixtures.push(f);
  }
  return groups;
}
