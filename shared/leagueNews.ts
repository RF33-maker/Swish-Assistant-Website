/**
 * League news from outside sources: which feeds we read, and the rules for
 * showing their stories next to our own. Shared by the collector
 * (server/leagueNews.ts), the News tab, the Feed and the admin page.
 */

export interface NewsLeague {
  /** As people follow it (client/src/lib/leagueKeys.ts). */
  key: string;
  label: string;
  /** The brand's slug in public.leagues, and which side of it. */
  brand: string;
  gender: "Men" | "Women";
}

export const NEWS_LEAGUES = {
  slbMen: { key: "league:super-league-basketball", label: "Super League Basketball", brand: "super-league-basketball", gender: "Men" },
  slbWomen: { key: "league:super-league-basketball:women", label: "Super League Basketball Women", brand: "super-league-basketball", gender: "Women" },
  enbl: { key: "league:enbl", label: "ENBL", brand: "enbl", gender: "Men" },
} as const satisfies Record<string, NewsLeague>;

export interface NewsSource {
  key: string;
  /** Credited on every story: "From Hoopsfix". */
  name: string;
  feedUrl: string;
  /** A story's link must be on one of these sites. */
  hosts: string[];
  /** The league, for a league's own feed. Null for general news, where each story is matched. */
  league: NewsLeague | null;
  /** The publisher's own labels for stories we leave out (youth basketball stays out of the Feed). */
  skipCategories?: string[];
}

/** In order of preference: when two carry the same story, the earlier source's is shown. */
export const LEAGUE_NEWS_SOURCES: NewsSource[] = [
  { key: "slb-men", name: "Super League Basketball", feedUrl: "https://www.superleaguebasketballm.co.uk/feed/", hosts: ["superleaguebasketballm.co.uk"], league: NEWS_LEAGUES.slbMen },
  { key: "slb-women", name: "Super League Basketball Women", feedUrl: "https://www.superleaguebasketballw.co.uk/feed/", hosts: ["superleaguebasketballw.co.uk"], league: NEWS_LEAGUES.slbWomen },
  { key: "enbl", name: "ENBL", feedUrl: "https://www.enbleague.eu/blog-feed.xml", hosts: ["enbleague.eu"], league: NEWS_LEAGUES.enbl },
  { key: "hoopsfix", name: "Hoopsfix", feedUrl: "https://www.hoopsfix.com/feed/", hosts: ["hoopsfix.com"], league: null, skipCategories: ["Junior", "Hoopsfix Select"] },
];

const sourceRank = new Map(LEAGUE_NEWS_SOURCES.map((s, i) => [s.key, i]));
const sourceByKey = new Map(LEAGUE_NEWS_SOURCES.map((s) => [s.key, s]));
const leagueByKey = new Map<string, NewsLeague>(Object.values(NEWS_LEAGUES).map((l) => [l.key, l]));

export const newsSourceName = (key: string): string => sourceByKey.get(key)?.name ?? key;
export const newsLeague = (key: string | null): NewsLeague | null => (key ? leagueByKey.get(key) ?? null : null);

/** A row of public.league_news, as the browser reads it. */
export interface LeagueNewsStory {
  id: string;
  source: string;
  url: string;
  title: string;
  summary: string | null;
  published_at: string;
  league_key: string | null;
  league_id: string | null;
  teams: string[];
  lead_team: string | null;
}

/** Lower-case words only, accents dropped, so names and headlines compare however they're typed. */
export function newsWords(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[łŁ]/g, "l")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const FILLER = new Set("a an and as at by for from in into is of on the their to with".split(" "));
const headlineWords = (title: string) =>
  new Set(newsWords(title).replace(/\bsuper league basketball\b/g, "slb").split(" ").filter((w) => w && !FILLER.has(w)));

const SAME_STORY_MS = 3 * 24 * 60 * 60 * 1000;

/** Two sources, a few days apart at most, with most of the shorter headline's words in common. */
function sameStory(a: LeagueNewsStory, b: LeagueNewsStory): boolean {
  if (a.source === b.source) return false;
  if (Math.abs(Date.parse(a.published_at) - Date.parse(b.published_at)) > SAME_STORY_MS) return false;
  const x = headlineWords(a.title);
  const y = headlineWords(b.title);
  let shared = 0;
  x.forEach((w) => { if (y.has(w)) shared += 1; });
  return shared >= 4 && shared / Math.min(x.size, y.size) >= 0.7;
}

const newestFirst = <T extends { published_at: string }>(a: T, b: T) => Date.parse(b.published_at) - Date.parse(a.published_at);

/** One of each story, newest first. The league's own version wins over someone reporting it. */
export function withoutRepeats<T extends LeagueNewsStory>(stories: T[]): T[] {
  const rank = (s: T) => sourceRank.get(s.source) ?? 99;
  const kept: T[] = [];
  for (const s of [...stories].sort((a, b) => rank(a) - rank(b) || newestFirst(a, b))) {
    if (!kept.some((k) => sameStory(k, s))) kept.push(s);
  }
  return kept.sort(newestFirst);
}

const ukDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

/** The newest few from each source each day, so a busy league site can't bury the Feed's own posts. */
export function cappedPerDay<T extends LeagueNewsStory>(stories: T[], perDay = 2): T[] {
  const seen = new Map<string, number>();
  return [...stories].sort(newestFirst).filter((s) => {
    const key = `${s.source}|${ukDay(s.published_at)}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n <= perDay;
  });
}
