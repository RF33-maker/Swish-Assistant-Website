/**
 * Does our fixture list still match the league's?
 *
 * Fixtures are uploaded once, but leagues move games all season. A game stored on the
 * wrong date is never polled for stats (the worker only looks around the listed tip-off),
 * so on 2026-12-29 a live SLB game was missing because it had been swapped with one in
 * April. This compares the official schedule page with `game_schedule` and lists what
 * differs. It only reads: server/fixtureCheck.ts saves the findings, and an admin
 * approves each one.
 *
 * Times on both sides are UK wall-clock ("YYYY-MM-DDTHH:mm"), see shared/gameTime.ts.
 */

export type FixtureCompetition = {
  /** `game_schedule.competitionname`, which is how our rows for it are found. */
  name: string;
  /** The league's code in webcast links, e.g. /u/SLB/2882607/. */
  org: string;
  /** The competition's number on the official schedule site. */
  competitionId: number;
};

/** Add the new season's competitions here. The number is in the schedule page's address. */
export const CHECKED_COMPETITIONS: FixtureCompetition[] = [
  { name: "SLB Championship 26-27", org: "SLB", competitionId: 49597 },
  { name: "Cup 26-27", org: "SLB", competitionId: 49599 },
  { name: "SLB Women Championship 2026-27", org: "WBBL", competitionId: 49542 },
  { name: "Betty Codona Cup 2026-27", org: "WBBL", competitionId: 49543 },
];

export const scheduleUrl = (c: FixtureCompetition) =>
  `https://hosted.dcd.shared.geniussports.com/${c.org}/en/competition/${c.competitionId}/schedule?roundNumber=-1`;

export const webcastUrl = (org: string, id: string) => `https://fibalivestats.dcd.shared.geniussports.com/u/${org}/${id}/`;

export type OfficialFixture = {
  id: string;
  /** UK wall-clock, "YYYY-MM-DDTHH:mm". */
  time: string;
  /** Null until the league knows who is playing (later cup rounds). */
  home: string | null;
  away: string | null;
  /** The league says it has finished. */
  played: boolean;
};

export type OurFixture = {
  gameKey: string;
  webcastId: string | null;
  time: string;
  home: string;
  away: string;
  status: string;
};

export type FixtureFindingKind = "moved" | "teams" | "missing" | "dropped";

export type FixtureFinding = {
  kind: FixtureFindingKind;
  /** Our key for the game, or the webcast id for one we don't have yet. */
  gameKey: string;
  ours: { time: string; home: string; away: string; status: string } | null;
  official: { time: string; home: string; away: string; played: boolean } | null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "Dec 29, 2026, 7:30 PM" → "2026-12-29T19:30" */
export function parseOfficialTime(text: string): string | null {
  const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d{2}) ([AP])M$/.exec(text.replace(/\s+/g, " ").trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]) + 1;
  const hour = (Number(m[4]) % 12) + (m[6] === "P" ? 12 : 0);
  return month ? `${m[3]}-${pad(month)}-${pad(Number(m[2]))}T${pad(hour)}:${m[5]}` : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ENTITIES[n])
    .replace(/\s+/g, " ")
    .trim();

const teamOrNull = (name: string | undefined) => {
  const clean = decode(name ?? "");
  return !clean || /^(to be determined|tbd|tbc)$/i.test(clean) ? null : clean;
};

/**
 * Every fixture on an official schedule page. Throws if a game can't be read, or none
 * are there: a changed page must fail loudly, not look like a league with no games.
 */
export function parseOfficialSchedule(html: string): OfficialFixture[] {
  const blocks = html.split(/<div class="match-wrap (?=STATUS_)/).slice(1);
  if (blocks.length === 0) throw new Error("The official schedule page had no games on it.");
  return blocks.map((block) => {
    const id = /id\s*=\s*"extfix_(\d+)"/.exec(block)?.[1];
    const timeText = /class="match-time">[\s\S]*?<span>([^<]*)<\/span>/.exec(block)?.[1];
    const time = timeText ? parseOfficialTime(timeText) : null;
    const names = Array.from(block.matchAll(/class="team-name-full">([^<]*)</g), (m) => m[1]);
    if (!id || !time || names.length < 2) throw new Error(`Couldn't read a game on the official schedule page (${id ?? "no id"}).`);
    return { id, time, home: teamOrNull(names[0]), away: teamOrNull(names[1]), played: block.startsWith("STATUS_COMPLETE") };
  });
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** More upcoming games than this vanishing at once means the page is incomplete, not that they were called off. */
export const MAX_DROPPED = 5;

/**
 * What differs between the two lists.
 *
 *   ours     every game we hold in this competition
 *   now      the current UK wall-clock time
 *
 * Games already live or final are left alone, and so are ones both sides agree are in
 * the past. A postponed game counts only once the league lists it at a new time.
 */
export function compareFixtures(official: OfficialFixture[], ours: OurFixture[], now: string): FixtureFinding[] {
  const today = now.slice(0, 10);
  const upcoming = (time: string) => time.slice(0, 10) >= today;
  const byId = new Map<string, OurFixture>();
  for (const g of ours) byId.set(g.webcastId ?? g.gameKey, g);

  const findings: FixtureFinding[] = [];
  for (const o of official) {
    const g = byId.get(o.id);
    if (!g) {
      if ((upcoming(o.time) || o.played) && o.home && o.away) {
        findings.push({ kind: "missing", gameKey: o.id, ours: null, official: { time: o.time, home: o.home, away: o.away, played: o.played } });
      }
      continue;
    }
    if (g.status === "live" || g.status === "final") continue;
    if (!upcoming(o.time) && !upcoming(g.time)) continue;

    const home = o.home ?? g.home;
    const away = o.away ?? g.away;
    const teamsDiffer = !sameName(home, g.home) || !sameName(away, g.away);
    if (!teamsDiffer && o.time === g.time) continue;
    findings.push({
      kind: teamsDiffer ? "teams" : "moved",
      gameKey: g.gameKey,
      ours: { time: g.time, home: g.home, away: g.away, status: g.status },
      official: { time: o.time, home, away, played: o.played },
    });
  }

  const listed = new Set(official.map((o) => o.id));
  const dropped = ours.filter((g) => g.status === "scheduled" && g.webcastId && upcoming(g.time) && !listed.has(g.webcastId));
  if (dropped.length > MAX_DROPPED) {
    throw new Error(`${dropped.length} of our upcoming games aren't on the official schedule page, so it looks incomplete.`);
  }
  for (const g of dropped) {
    findings.push({ kind: "dropped", gameKey: g.gameKey, ours: { time: g.time, home: g.home, away: g.away, status: g.status }, official: null });
  }
  return findings;
}

/** The same difference always gets the same key, so a daily run doesn't raise it twice and an ignored one stays ignored. */
export function findingKey(f: FixtureFinding): string {
  return [f.kind, f.gameKey, f.ours?.time ?? "", f.ours?.status ?? "", f.official?.time ?? "", f.official?.home ?? "", f.official?.away ?? ""].join("|");
}

/** "2026-12-29T19:30" → "Tue 29 Dec, 19:30" */
export function showWallClock(time: string): string {
  const d = new Date(`${time}:00Z`);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(",", "");
  return `${day}, ${time.slice(11, 16)}`;
}

/** One line per finding, for the email. */
export function describeFinding(f: FixtureFinding): string {
  const game = f.ours ?? f.official!;
  const name = `${game.home} v ${game.away}`;
  if (f.kind === "missing") return `${name}: on the official schedule for ${showWallClock(f.official!.time)}, but we don't have it.`;
  if (f.kind === "dropped") return `${name}: we list it on ${showWallClock(f.ours!.time)}, but it's no longer on the official schedule.`;
  if (f.kind === "teams") return `${name}: officially ${f.official!.home} v ${f.official!.away}, ${showWallClock(f.official!.time)}.`;
  return `${name}: we have ${showWallClock(f.ours!.time)}${f.ours!.status === "postponed" ? " (postponed)" : ""}, officially ${showWallClock(f.official!.time)}.`;
}
