/**
 * Reading an outside news feed: RSS text in, stories tagged to our leagues
 * and clubs out. No network or database here, so it can be tested on saved
 * feeds (scripts/leagueNews.test.ts). See server/leagueNews.ts for the job.
 */

import { XMLParser } from "fast-xml-parser";
import { sideName } from "../shared/teamIdentity";
import { NEWS_LEAGUES, newsWords, type NewsLeague, type NewsSource } from "../shared/leagueNews";

export interface FeedItem {
  guid: string;
  url: string;
  title: string;
  /** The publisher's excerpt, plain text, as long as they made it. */
  excerpt: string;
  publishedAt: string;
  categories: string[];
}

/** A club playing in one of the leagues we have news for, as the schedule spells it. */
export interface NewsTeam {
  name: string;
  leagueKey: string;
  leagueId: string;
}

export interface TaggedStory {
  source: string;
  guid: string;
  url: string;
  title: string;
  summary: string | null;
  published_at: string;
  league_key: string | null;
  league_id: string | null;
  teams: string[];
  lead_team: string | null;
}

const MAX_ITEMS = 40;
/** Older than this isn't news; some feeds carry an old story among the new ones. */
const MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000;
const SUMMARY_LENGTH = 170;

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", pound: "£", euro: "€",
};
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
const decode = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec, hex, name) =>
    dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : NAMED[name.toLowerCase()] ?? whole);

/** Plain text from a feed field, whether it was escaped HTML or CDATA. */
const plain = (text: string) => decode(decode(text).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const list = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);
/** A field's text: a string, or an object when the tag has attributes. */
const field = (value: unknown): string => {
  const v = list(value)[0];
  if (typeof v === "string") return v;
  return v && typeof v === "object" && "#text" in v ? String((v as Record<string, unknown>)["#text"] ?? "") : "";
};

function storyUrl(raw: string, hosts: string[]): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`)) ? url.href : null;
  } catch {
    return null;
  }
}

/** The stories in a feed. Throws when it isn't one, so an error page is reported rather than read as "no news". */
export function parseNewsFeed(xml: string, source: Pick<NewsSource, "hosts">, now = Date.now()): FeedItem[] {
  // Entities are decoded by `plain`, never expanded by the parser: the file is someone else's.
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false });
  const channel = parser.parse(xml)?.rss?.channel;
  if (!channel) throw new Error("That address didn't return an RSS feed.");

  const out: FeedItem[] = [];
  for (const raw of list(channel.item).slice(0, MAX_ITEMS)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const title = plain(field(item.title)).slice(0, 300);
    const url = storyUrl(decode(field(item.link)), source.hosts);
    const at = Date.parse(field(item.pubDate));
    if (!title || !url || url.length > 1000 || !Number.isFinite(at) || now - at > MAX_AGE_MS) continue;
    out.push({
      guid: (field(item.guid).trim() || url).slice(0, 500),
      url,
      title,
      excerpt: plain(field(item.description)),
      // A clock running ahead at their end shouldn't pin a story to the top here.
      publishedAt: new Date(Math.min(at, now)).toISOString(),
      categories: list(item.category).map((c) => plain(field(c))).filter(Boolean),
    });
  }
  return out;
}

/** The opening sentence or two of an excerpt: enough to know what the story is, not a substitute for it. */
export function shortSummary(excerpt: string, title: string): string | null {
  const text = excerpt.replace(/\s*(\[?(…|\.\.\.)\]?)\s*$/, "").trim();
  if (!text || newsWords(text) === newsWords(title)) return null;
  const cut = text !== excerpt.trim();
  // Not after an initial, or "B. Braun" would end a sentence.
  const sentences = text.split(/(?<![A-Z]\.)(?<=[.!?]["”’']?)\s+(?=["“‘']?[A-Z0-9])/);
  // The last one was cut off by the publisher; leave it out if there's anything before it.
  if (cut && sentences.length > 1) sentences.pop();
  let summary = sentences[0];
  for (const s of sentences.slice(1)) {
    if (summary.length + s.length + 1 > SUMMARY_LENGTH) break;
    summary += ` ${s}`;
  }
  if (summary.length > SUMMARY_LENGTH) return `${summary.slice(0, SUMMARY_LENGTH).replace(/\s+\S*$/, "").replace(/[\s,;:–—-]+$/, "")}…`;
  return cut && sentences.length === 1 && !/[.!?]["”’']?$/.test(summary) ? `${summary}…` : summary;
}

/** What a club is called in running text: its full name, that without a sponsor or "BC", and its first word. */
function clubNames(name: string): { full: string[]; short: string | null } {
  const whole = newsWords(name);
  const core = whole
    .replace(/^b braun /, "")
    .replace(/^(bc|bk|hkk|kk|cso) /, "")
    .replace(/ (b c|bc|(18|19|20)\d\d)$/, "");
  const first = core.split(" ")[0];
  return { full: Array.from(new Set([whole, core])), short: first.length >= 5 ? first : null };
}

const mentions = (words: string, name: string) => ` ${words} `.includes(` ${name} `);

/** Which clubs a story names. `shorts` also takes "Newcastle" or "Surrey" alone, safe only in a league's own headlines. */
function clubsIn(text: string, teams: NewsTeam[], shorts = false): NewsTeam[] {
  const words = newsWords(text);
  return teams.filter((t) => {
    const n = clubNames(t.name);
    return n.full.some((f) => mentions(words, f)) || (shorts && !!n.short && mentions(words, n.short));
  });
}

const WOMEN = /\bwom[ae]n(['’]?s)?\b/i;

/** The league a general story is about, from its own words and labels. */
function leagueOf(item: FeedItem): NewsLeague | null {
  const text = [item.title, item.excerpt, ...item.categories].join(" \n ");
  if (/\bENBL\b|european north basketball league/i.test(text)) return NEWS_LEAGUES.enbl;
  if (/\bW?SLB\b|super league basketball/i.test(text)) return WOMEN.test(item.title) ? NEWS_LEAGUES.slbWomen : NEWS_LEAGUES.slbMen;
  return null;
}

/** A feed's story, tagged with the league and clubs it's about. Null when it's one we leave out. */
export function tagStory(item: FeedItem, source: NewsSource, teams: NewsTeam[]): TaggedStory | null {
  const skip = new Set((source.skipCategories ?? []).map(newsWords));
  if (item.categories.some((c) => skip.has(newsWords(c)))) return null;

  let league = source.league ?? leagueOf(item);
  const everywhere = [item.title, item.excerpt, ...item.categories].join(" | ");
  if (!league) {
    // No league named, but it may name one of our clubs. The men's and women's sides share names.
    const club = clubsIn(everywhere, teams).find((t) => t.leagueKey.endsWith(":women") === WOMEN.test(item.title));
    league = Object.values(NEWS_LEAGUES).find((l) => l.key === club?.leagueKey) ?? null;
  }

  const inLeague = league ? teams.filter((t) => t.leagueKey === league!.key) : [];
  const inTitle = clubsIn(item.title, inLeague, !!source.league);
  const named = new Set([...inTitle, ...clubsIn(everywhere, inLeague)]);
  const clubs = inLeague.filter((t) => named.has(t));
  const lead = inTitle.length === 1 ? inTitle[0] : !inTitle.length && clubs.length === 1 ? clubs[0] : null;
  const side = (t: NewsTeam) => sideName(t.name, league?.gender);

  return {
    source: source.key,
    guid: item.guid,
    url: item.url,
    title: item.title,
    summary: shortSummary(item.excerpt, item.title),
    published_at: item.publishedAt,
    league_key: league?.key ?? null,
    league_id: (lead ?? clubs[0])?.leagueId ?? null,
    teams: clubs.map(side),
    lead_team: lead ? side(lead) : null,
  };
}
