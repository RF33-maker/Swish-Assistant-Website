// Run with: npx tsx --test scripts/leagueNews.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { parseNewsFeed, shortSummary, tagStory, type FeedItem, type NewsTeam } from "../server/leagueNewsFeed";
import { cappedPerDay, LEAGUE_NEWS_SOURCES, NEWS_LEAGUES, withoutRepeats, type LeagueNewsStory } from "../shared/leagueNews";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const source = (key: string) => LEAGUE_NEWS_SOURCES.find((s) => s.key === key)!;
const feed = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>League</title>${items}</channel></rss>`;
const entry = (over: Record<string, string> = {}) => {
  const v = { title: "Eagles win", link: "https://www.hoopsfix.com/p/eagles-win", pubDate: "Sun, 27 Dec 2026 21:16:00 +0000", guid: "g1", description: "They won.", ...over };
  return `<item>${Object.entries(v).map(([k, x]) => `<${k}>${x}</${k}>`).join("")}</item>`;
};

const team = (name: string, leagueKey: string, leagueId: string): NewsTeam => ({ name, leagueKey, leagueId });
const TEAMS = [
  ...["B. Braun Sheffield Sharks", "Newcastle Eagles", "Manchester Basketball", "London Lions", "Surrey 89ers"].map((n) => team(n, NEWS_LEAGUES.slbMen.key, "men")),
  ...["B. Braun Sheffield Hatters", "Newcastle Eagles", "London Lions"].map((n) => team(n, NEWS_LEAGUES.slbWomen.key, "women")),
  ...["Anwil Wloclawek", "BC Dubrava", "Bristol Flyers"].map((n) => team(n, NEWS_LEAGUES.enbl.key, "enbl")),
];
const item = (over: Partial<FeedItem>): FeedItem => ({ guid: "g", url: "https://x", title: "", excerpt: "", publishedAt: "2026-12-27T10:00:00.000Z", categories: [], ...over });

test("reads CDATA and escaped text, and keeps a tag with attributes", () => {
  const [a, b] = parseNewsFeed(
    feed(entry({ title: "<![CDATA[Women&#8217;s cup &amp; more]]>" }) + entry({ guid: "g2", description: "&lt;p&gt;Don&amp;#39;t &lt;b&gt;miss&lt;/b&gt; it&lt;/p&gt;" })).replace("<guid>g1", '<guid isPermaLink="false">g1'),
    source("hoopsfix"), NOW);
  assert.equal(a.title, "Women’s cup & more");
  assert.equal(a.guid, "g1");
  assert.equal(b.excerpt, "Don't miss it");
});

test("a feed with one story still reads as a list, and an empty one as no stories", () => {
  assert.equal(parseNewsFeed(feed(entry()), source("hoopsfix"), NOW).length, 1);
  assert.equal(parseNewsFeed(feed(""), source("hoopsfix"), NOW).length, 0);
});

test("an error page isn't a feed", () => {
  assert.throws(() => parseNewsFeed("<!DOCTYPE html><html><body>Forbidden</body></html>", source("hoopsfix"), NOW));
});

test("drops links to other sites, unsafe links, old stories and undated ones", () => {
  const bad = [
    { link: "https://evil.example/x" }, { link: "javascript:alert(1)" }, { link: "https://nothoopsfix.com/x" },
    { pubDate: "Tue, 25 Aug 2026 10:00:00 +0000" }, { pubDate: "soon" }, { title: "" },
  ];
  assert.deepEqual(parseNewsFeed(feed(bad.map((b) => entry(b)).join("")), source("hoopsfix"), NOW), []);
});

test("a story dated in the future is treated as published now", () => {
  const [a] = parseNewsFeed(feed(entry({ pubDate: "Thu, 31 Dec 2026 10:00:00 +0000" })), source("hoopsfix"), NOW);
  assert.equal(a.publishedAt, new Date(NOW).toISOString());
});

test("summaries stop at a sentence, drop a cut-off one, and never run long", () => {
  assert.equal(shortSummary("They won by ten. The next game is on Fri …", "x"), "They won by ten.");
  assert.equal(shortSummary("B. Braun Sheffield Sharks won. Then they rested.", "x"), "B. Braun Sheffield Sharks won. Then they rested.");
  assert.equal(shortSummary("Same words", "Same words!"), null);
  assert.equal(shortSummary("", "x"), null);
  const long = shortSummary("word ".repeat(80), "x")!;
  assert.ok(long.length <= 171 && long.endsWith("word…"));
});

test("a league's own story takes its league, and cities alone name its clubs", () => {
  const s = tagStory(item({ title: "Newcastle defeat Manchester in thriller; Surrey take down London" }), source("slb-men"), TEAMS)!;
  assert.equal(s.league_key, "league:super-league-basketball");
  assert.deepEqual(s.teams, ["Newcastle Eagles", "Manchester Basketball", "London Lions", "Surrey 89ers"]);
  assert.equal(s.lead_team, null);
});

test("the one club in a headline leads, whatever other labels it carries", () => {
  const s = tagStory(item({ title: "Newcastle win again", categories: ["Newcastle Eagles", "B Braun Sheffield Sharks"] }), source("slb-men"), TEAMS)!;
  assert.equal(s.lead_team, "Newcastle Eagles");
  assert.equal(s.teams.length, 2);
});

test("women's stories tag the women's sides", () => {
  const s = tagStory(item({ title: "Newcastle hold on", categories: ["Sheffield Hatters"] }), source("slb-women"), TEAMS)!;
  assert.deepEqual(s.teams, ["B. Braun Sheffield Hatters Women", "Newcastle Eagles Women"]);
  assert.equal(s.league_id, "women");
});

test("accents and club prefixes don't stop a match", () => {
  const s = tagStory(item({ title: "Anwil Włocławek beat Dubrava Zagreb" }), source("enbl"), TEAMS)!;
  assert.deepEqual(s.teams, ["Anwil Wloclawek", "BC Dubrava"]);
});

test("general news finds its league from the words, then from a club, and doesn't read a city as a club", () => {
  const hoopsfix = (over: Partial<FeedItem>) => tagStory(item(over), source("hoopsfix"), TEAMS)!;
  assert.equal(hoopsfix({ title: "SLB appoints a new chair" }).league_key, NEWS_LEAGUES.slbMen.key);
  assert.equal(hoopsfix({ title: "London Lions women sign a guard" }).league_key, NEWS_LEAGUES.slbWomen.key);
  assert.equal(hoopsfix({ title: "London Lions miss out on EuroLeague" }).league_key, NEWS_LEAGUES.slbMen.key);
  const city = hoopsfix({ title: "NBA to play in London and Manchester" });
  assert.equal(city.league_key, null);
  assert.deepEqual(city.teams, []);
});

test("youth stories are left out", () => {
  assert.equal(tagStory(item({ title: "U16 finals", categories: ["Junior"] }), source("hoopsfix"), TEAMS), null);
});

const story = (id: string, src: string, title: string, published_at: string): LeagueNewsStory =>
  ({ id, source: src, title, published_at, url: "https://x", summary: null, league_key: null, league_id: null, teams: [], lead_team: null });

test("one story from two sources shows once, from the league", () => {
  const out = withoutRepeats([
    story("h", "hoopsfix", "SLB appoints Tom Gribbin as Independent Chair", "2026-12-23T12:00:00Z"),
    story("l", "slb-men", "Super League Basketball appoints Tom Gribbin as Independent Chair", "2026-12-23T10:00:00Z"),
  ]);
  assert.deepEqual(out.map((s) => s.id), ["l"]);
});

test("similar headlines from one source, or weeks apart, are different stories", () => {
  const a = "Newcastle Eagles beat London Lions in overtime";
  assert.equal(withoutRepeats([story("1", "slb-men", a, "2026-12-23T12:00:00Z"), story("2", "slb-men", a, "2026-12-22T12:00:00Z")]).length, 2);
  assert.equal(withoutRepeats([story("1", "slb-men", a, "2026-12-23T12:00:00Z"), story("2", "hoopsfix", a, "2026-11-22T12:00:00Z")]).length, 2);
});

test("the Feed takes the newest two a day from each source", () => {
  const at = (h: number) => `2026-12-16T${String(h).padStart(2, "0")}:00:00Z`;
  const out = cappedPerDay([story("1", "enbl", "a", at(9)), story("2", "enbl", "b", at(11)), story("3", "enbl", "c", at(10)), story("4", "hoopsfix", "d", at(8))]);
  assert.deepEqual(out.map((s) => s.id), ["2", "3", "4"]);
});
