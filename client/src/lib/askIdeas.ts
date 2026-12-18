import { useMemo } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useFollows, type Follow } from "@/lib/follows";
import { useMyGames } from "@/lib/myGames";
import { useScores, type ScoreGame } from "@/lib/scores";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * Three questions to try on Home's Ask screen, written like the NBA app's:
 * specific, about real games and people, the kind a fan would actually ask.
 *   1. A game coming up: "How do Worthing and Reading match up on Saturday?"
 *   2. A game just played, or someone you follow: "Who led Kings past Arrows?"
 *   3. The past, always: "Who led the BBL in scoring in 2017-18?"
 * Your teams and leagues come first. They change every day: the pick is
 * shuffled with today's UK date and who you are, so the same three stay all
 * day and new ones come tomorrow. Built from data the app already loads.
 */
export type AskIdea = string;

const ukDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });

/** A small seeded random, so a day's shuffle is stable. */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
const pickOne = <T,>(list: T[], rnd: () => number): T | undefined => list[Math.floor(rnd() * list.length)];

const club = (name: string) => clubDisplayName(name);
/** "Saturday" this week, else "December 19"; match times are UK wall-clock stored as UTC. */
const when = (iso: string) => {
  const d = new Date(iso);
  const days = (d.getTime() - Date.now()) / 86400000;
  if (d.toISOString().slice(0, 10) === ukDay()) return "tonight";
  if (days < 6) return `on ${d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}`;
  return `on ${d.toLocaleDateString("en-GB", { month: "long", day: "numeric", timeZone: "UTC" })}`;
};
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

// The leagues most people will know, for when you follow nothing.
const BIG = ["SLB", "WSLB", "Super League", "NBL", "WNBL", "BCB", "Basketball Championship", "ENBL"];
const YOUTH = /\bU\d{2}\b|college|academy|junior|youth/i;
const bigness = (g: ScoreGame) => {
  const i = BIG.findIndex((b) => g.league_name.includes(b));
  return i === -1 ? BIG.length : i;
};

function upcomingIdeas(games: ScoreGame[]): string[] {
  return games.slice(0, 3).flatMap((g) => {
    const h = club(g.home_team), a = club(g.away_team), t = when(g.match_time);
    return [`How do ${h} and ${a} match up ${t}?`, `Who are the players to watch in ${h} v ${a} ${t}?`];
  });
}

function resultIdeas(games: ScoreGame[]): string[] {
  return games
    .filter((g) => g.home_score != null && g.away_score != null && g.home_score !== g.away_score)
    .slice(0, 3)
    .flatMap((g) => {
      const homeWon = (g.home_score ?? 0) > (g.away_score ?? 0);
      const w = club(homeWon ? g.home_team : g.away_team), l = club(homeWon ? g.away_team : g.home_team);
      const day = dayOf(g.match_time);
      return [
        `Who led ${w} past ${l} on ${day}?`,
        `What did ${w}'s bench contribute against ${l}?`,
        `Where did ${l} lose the game against ${w}?`,
      ];
    });
}

function followIdeas(follows: Follow[]): string[] {
  return follows.flatMap((f) => {
    if (f.kind === "player") return [`How has ${f.label} played over the last five games?`, `What has been ${f.label}'s best game this season?`];
    if (f.kind === "team") {
      const t = club(f.label);
      return [`How have ${t} played since the start of December?`, `Which ${t} lineup has been the best this season?`];
    }
    return [];
  });
}

// Seasons with full box scores in the archive.
// With a non-breaking hyphen, so "2018-19" never splits across two lines.
const BBL_SEASONS = ["2015-16", "2016-17", "2017-18", "2018-19", "2019-20", "2020-21", "2021-22", "2022-23", "2023-24"].map((x) => x.replace("-", "\u2011"));
function historyIdeas(rnd: () => number, follows: Follow[]): string[] {
  const s = pickOne(BBL_SEASONS, rnd)!;
  const teams = follows.filter((f) => f.kind === "team").map((f) => club(f.label));
  return [
    `Who led the BBL in scoring in ${s}?`,
    `What was the highest-scoring BBL game of ${s}?`,
    `Who were the best rebounders in the WBBL in ${s}?`,
    `Which BBL team had the best defence in ${s}?`,
    "Who has scored the most points in a single BBL game?",
    "Who has the most career assists in WBBL history?",
    ...teams.map((t) => `Who is ${t}'s all-time leading scorer?`),
  ];
}

export function useAskIdeas(count = 3): AskIdea[] {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: scores } = useScores();
  const { isMine, isMyTeam, hasFollows } = useMyGames();
  const day = ukDay();

  // Scores poll every 30s; key the pick on today's games, not each poll.
  const upcoming = scores?.upcoming.games ?? [];
  const results = scores?.results ?? [];
  const gamesKey = [...upcoming.slice(0, 8), ...results.slice(0, 8)].map((g) => g.game_key).join(",");
  const followsKey = follows.map((f) => f.id).join(",");

  return useMemo(() => {
    const rnd = seeded(`${day}|${user?.id ?? "guest"}`);
    // Your games first; otherwise only the bigger senior leagues (no
    // college or youth games unless you follow them).
    const order = (list: ScoreGame[]) => {
      const mine = hasFollows ? list.filter(isMine) : [];
      const rest = list
        .filter((g) => !mine.includes(g) && bigness(g) < BIG.length && !YOUTH.test(`${g.home_team} ${g.away_team} ${g.league_name}`))
        .sort((a, b) => bigness(a) - bigness(b));
      return [...mine, ...rest];
    };
    const slots: string[][] = [
      upcomingIdeas(order(upcoming)),
      // The players and teams you follow (and your teams' results) first,
      // then results from leagues you follow, then the bigger leagues'.
      (() => {
        const teamGames = results.filter((g) => isMyTeam(g.home_team) || isMyTeam(g.away_team));
        const yours = [...followIdeas(follows), ...resultIdeas(teamGames)];
        return yours.length ? yours : resultIdeas(order(results));
      })(),
      historyIdeas(rnd, follows),
    ];
    const out: string[] = [];
    for (const pool of slots) {
      const q = pickOne(pool.filter((t) => !out.includes(t)), rnd);
      if (q) out.push(q);
    }
    // Topped up from history when there are no games to talk about.
    const spare = slots[2].filter((t) => !out.includes(t));
    while (out.length < count && spare.length) out.splice(out.length - 1, 0, spare.splice(Math.floor(rnd() * spare.length), 1)[0]);
    return out.slice(0, count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, user?.id, gamesKey, followsKey, hasFollows, count]);
}
