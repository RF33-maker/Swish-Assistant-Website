import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { formatTipOff, useScores, type ScoreGame, type ScoresPayload } from "@/lib/scores";
import { type FinalScore } from "@/lib/leagueTables";
import {
  isOurs, leagueResults, scoresGame, secondsOf, shortLeagueName, ukNowMs, useLeagueIds, useLeagueLatestFinal, usePlayerIdentity, usePlayerPhoto,
  type FollowItem, type Result,
} from "@/lib/followStory";
import { TeamLogo } from "@/components/TeamLogo";
import SectionHeader from "@/components/home/SectionHeader";
import FollowingStories from "@/components/home/FollowingStories";
import { updatesFirst, type FaceUpdate } from "@/lib/followOrder";
import { clubDisplayName, isSameTeam } from "@shared/teamIdentity";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's Home starts with the people who opened it: a row of faces, your
 * own profile first (when you've claimed one), then every league, team and
 * player you follow, each with the one number that matters now (last game's
 * points, a live score, the next tip-off). A red ring means live, an orange
 * one a game you haven't looked at yet, and ringed faces move to the front of
 * the row, newest first. Tap a face and its story plays full screen
 * (FollowingStories), then runs on through the rest of the row.
 */

const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });

function tipDay(iso: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const d = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : weekday.format(new Date(iso));
}

/* ------------------------------------------------------------------ players */

/** A player's latest game, for the caption under their face. */
function usePlayerLatest(playerIds: string[]) {
  return useQuery({
    queryKey: ["following-player-latest", [...playerIds].sort().join(",")],
    enabled: playerIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<{ gameKey: string; date: string | null; pts: number } | null> => {
      const { data: rows } = await supabase
        .from("player_stats")
        .select("game_key, sminutes, spoints")
        .in("player_id", playerIds)
        .order("created_at", { ascending: false })
        .limit(20);
      const played = (rows ?? []).filter((r) => r.game_key && secondsOf(r.sminutes) > 0);
      if (!played.length) return null;
      const { data: games } = await supabase.from("game_schedule").select("game_key, matchtime").in("game_key", played.map((r) => r.game_key));
      const when = new Map((games ?? []).map((g) => [g.game_key, String(g.matchtime ?? "")]));
      // created_at is the order rows arrived, not the order games were played.
      const latest = [...played].sort((a, b) => (when.get(b.game_key) ?? "").localeCompare(when.get(a.game_key) ?? ""))[0];
      return { gameKey: latest.game_key, date: when.get(latest.game_key) || null, pts: latest.spoints ?? 0 };
    },
  });
}

/* -------------------------------------------------------------------- teams */

interface TeamLatest {
  last: { gameKey: string; date: string; result: Result } | null;
  next: { gameKey: string; date: string; opponent: string; home: boolean } | null;
}

/** A followed team's last result and next game, in the competition it was followed in. */
function useTeamLatest(item: FollowItem) {
  const client = useQueryClient();
  const follow = item.kind === "team" ? item.follow : null;
  const leagueId = follow?.league_id ?? null;
  return useQuery({
    queryKey: ["following-team-latest", follow?.key, leagueId],
    enabled: !!follow && !!leagueId,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<TeamLatest> => {
      const [results, { data: games }] = await Promise.all([
        leagueResults(client, leagueId!),
        supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").eq("league_id", leagueId!).order("matchtime", { ascending: true }).limit(1000),
      ]);
      const ours = (team: string) => isOurs(follow!, team);
      const scores = new Map<string, FinalScore[]>();
      for (const s of results.scores) (scores.get(s.game_key) ?? scores.set(s.game_key, []).get(s.game_key)!).push(s);
      const mine = (games ?? []).filter((g) => ours(g.hometeam) || ours(g.awayteam));
      let last: TeamLatest["last"] = null;
      for (let i = mine.length - 1; i >= 0 && !last; i--) {
        const pair = scores.get(mine[i].game_key) ?? [];
        const us = pair.find((s) => ours(s.name));
        const them = pair.find((s) => s !== us);
        if (us && them && us.pts !== them.pts) last = { gameKey: mine[i].game_key, date: mine[i].matchtime, result: { won: us.pts > them.pts, ours: us.pts, theirs: them.pts } };
      }
      const now = ukNowMs();
      const upcoming = mine.find((g) => !scores.has(g.game_key) && Date.parse(g.matchtime) > now - 3 * 3_600_000);
      return {
        last,
        next: upcoming ? { gameKey: upcoming.game_key, date: upcoming.matchtime, opponent: ours(upcoming.hometeam) ? upcoming.awayteam : upcoming.hometeam, home: ours(upcoming.hometeam) } : null,
      };
    },
  });
}

/* --------------------------------------------------------------- the faces */

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

/** The latest game we've seen in each face's story, so a new one can be marked. */
const SEEN_KEY = "swish-following-seen";
function readSeen(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** A game counts as new for a week after it's played, until its story has been opened. */
const NEW_FOR_MS = 7 * 86_400_000;
const isFresh = (date: string | null | undefined) => !!date && ukNowMs() - Date.parse(date) < NEW_FOR_MS;

/** What one face shows under it, from light queries; the story loads the rest when it's opened. */
function useFaceData(item: FollowItem, scores: ScoresPayload | undefined) {
  const identity = usePlayerIdentity(item.kind === "you" ? item.playerId : undefined);
  const youIds = identity.data ?? [];
  const playerIds = item.kind === "you" ? youIds : item.kind === "player" ? item.follow.player_ids : [];
  const player = usePlayerLatest(playerIds);
  const photo = usePlayerPhoto(item.kind === "you" || (item.kind === "player" && !item.follow.image_url) ? playerIds : []).data;
  const team = useTeamLatest(item);
  const leagueFollow = item.kind === "league" ? item.follow : null;
  const leagueIds = useLeagueIds(leagueFollow);
  const leagueFinal = useLeagueLatestFinal(leagueFollow?.key, leagueIds);
  const leagueLatest = leagueFinal.data ?? null;

  if (item.kind === "league") {
    const inLeague = (g: ScoreGame) => leagueIds.includes(g.league_id);
    const liveGames = scores?.live.filter(inLeague) ?? [];
    const upcoming = scores?.upcoming.games.find(inLeague);
    return {
      loaded: leagueFinal.isFetched,
      pts: null,
      last: null,
      photo: item.follow.image_url,
      live: liveGames[0] ?? null,
      liveCount: liveGames.length,
      next: upcoming ? { date: upcoming.match_time } : null,
      // A league's "latest" is when it last finished a game.
      latest: leagueLatest ? { key: leagueLatest, date: leagueLatest } : null,
    };
  }

  let live: ScoreGame | null = null;
  let next: { date: string } | null = null;
  const teamName = item.kind === "you" ? item.team : null;
  const matches = item.kind === "team" ? (t: string) => isOurs(item.follow, t) : teamName ? (t: string) => isSameTeam(t, teamName) : null;
  if (matches) {
    const found = scoresGame(matches, scores);
    if (found?.live) live = found.game;
    else if (found) next = { date: found.game.match_time };
    // This week's scores know about cup games too; the competition's schedule covers later dates.
    if (!live && !next && item.kind === "team") next = team.data?.next ?? null;
  }

  const latest = item.kind === "team"
    ? team.data?.last ? { key: team.data.last.gameKey, date: team.data.last.date } : null
    : player.data ? { key: player.data.gameKey, date: player.data.date } : null;

  return {
    loaded: !identity.isLoading && !player.isLoading && !team.isLoading,
    pts: player.data?.pts ?? null,
    last: team.data?.last ?? null,
    photo: item.kind === "player" ? item.follow.image_url ?? photo : photo,
    live,
    liveCount: live ? 1 : 0,
    next,
    latest,
  };
}

const faceName = (item: FollowItem) =>
  item.kind === "you" ? "You" : item.kind === "team" ? clubDisplayName(item.follow.label) : item.kind === "league" ? shortLeagueName(item.follow.label) : item.follow.label;

/** One face on the rail: photo or crest, name, and the one number that matters now. */
function RailFace({ item, scores, seenKey, onOpen, onUpdate }: {
  item: FollowItem;
  scores: ScoresPayload | undefined;
  seenKey: string | undefined;
  onOpen: () => void;
  onUpdate: (id: string, update: FaceUpdate) => void;
}) {
  const data = useFaceData(item, scores);
  const { live, next, last, pts } = data;
  const isNew = !!data.latest && data.latest.key !== seenKey && isFresh(data.latest.date);
  // Tell the row what this face has, so it can put updates first.
  const isLive = !!live;
  const newSince = isNew ? data.latest!.date : null;
  useLayoutEffect(() => {
    if (data.loaded) onUpdate(item.id, { live: isLive, newSince });
  }, [item.id, data.loaded, isLive, newSince, onUpdate]);
  // Live beats everything; then something new.
  const ring = live
    ? "ring-2 ring-red-500 ring-offset-2 ring-offset-[color:var(--ch-bg)]"
    : isNew
      ? "ring-2 ring-[color:var(--ch-accent)] ring-offset-2 ring-offset-[color:var(--ch-bg)]"
      : "ring-1 ring-[color:var(--ch-border-strong)]";

  let caption: ReactNode = null;
  if (item.kind === "league") {
    caption = live
      ? <span className="text-red-600 dark:text-red-400">{data.liveCount} live</span>
      : next ? `${tipDay(next.date)} ${formatTipOff(next.date)}` : null;
  } else if (live) {
    const home = item.kind === "team" ? isOurs(item.follow, live.home_team) : item.kind === "you" && !!item.team && isSameTeam(live.home_team, item.team);
    caption = (
      <span className="text-red-600 dark:text-red-400">
        {home ? `${live.home_score ?? 0}–${live.away_score ?? 0}` : `${live.away_score ?? 0}–${live.home_score ?? 0}`}
      </span>
    );
  } else if (item.kind === "team") {
    caption = next
      ? `${tipDay(next.date)} ${formatTipOff(next.date)}`
      : last
        ? <span className={last.result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}>{last.result.won ? "W" : "L"} {last.result.ours}–{last.result.theirs}</span>
        : null;
  } else if (pts != null) {
    caption = `${pts} pts`;
  }

  const name = faceName(item);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${item.kind === "you" ? "Your" : `${name}'s`} latest`}
      onClick={onOpen}
      className="w-[76px] shrink-0 snap-start flex flex-col items-center gap-2 pt-1"
    >
      <span className={`h-[60px] w-[60px] overflow-hidden rounded-full flex items-center justify-center ${item.kind === "team" || (item.kind === "league" && data.photo) ? "bg-white" : "bg-[color:var(--ch-surface-3)]"} ${ring}`}>
        {item.kind === "team" ? (
          <TeamLogo teamName={item.follow.label} leagueId={item.follow.league_id ?? ""} size={40} />
        ) : item.kind === "league" && data.photo ? (
          <img src={data.photo} alt="" className="h-[42px] w-[42px] object-contain" />
        ) : data.photo ? (
          <img src={data.photo} alt="" className="h-full w-full object-cover object-top" />
        ) : (
          <span className="text-base font-bold text-[color:var(--ch-text-2)]">{initials(item.kind === "you" ? item.name : item.follow.label)}</span>
        )}
      </span>
      <span className="flex flex-col items-center gap-0.5 text-center">
        <span className="text-[12px] leading-tight font-semibold text-[color:var(--ch-text-2)]">{name}</span>
        {caption && (
          <span className={`tabular-nums text-[11px] leading-tight ${isNew && !live ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text-2)]"}`}>{caption}</span>
        )}
      </span>
    </button>
  );
}

/** How long the row waits for every face before putting updates first anyway. */
const ORDER_WAIT_MS = 2500;

export default function FollowingSection() {
  const { user } = useAuth();
  const { data: follows = [], isLoading } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: scores } = useScores();
  // The row as it was when a story was opened: reading one clears its ring, and
  // the faces mustn't change places under the story that's playing.
  const [story, setStory] = useState<{ items: FollowItem[]; at: number } | null>(null);
  const [seen, setSeen] = useState<Record<string, string>>(readSeen);
  const approvedClaim = claim?.status === "approved" ? claim : null;

  const usual: FollowItem[] = [
    ...(approvedClaim ? [{ id: "you", kind: "you" as const, playerId: approvedClaim.player_id, name: approvedClaim.player_name, team: approvedClaim.team_name }] : []),
    // Your leagues first: one tap from Home to the whole competition.
    ...follows.filter((f) => f.kind === "league").map((f) => ({ id: f.id, kind: "league" as const, follow: f })),
    ...follows.filter((f) => f.kind === "team").map((f) => ({ id: f.id, kind: "team" as const, follow: f })),
    ...follows.filter((f) => f.kind === "player").map((f) => ({ id: f.id, kind: "player" as const, follow: f })),
  ];

  // Ordered once every face has reported, so the row changes places once rather
  // than a face at a time; one slow face doesn't hold it up for long.
  const [updates, setUpdates] = useState<Record<string, FaceUpdate>>({});
  const onUpdate = useCallback((id: string, update: FaceUpdate) => {
    setUpdates((cur) => (cur[id]?.live === update.live && cur[id]?.newSince === update.newSince ? cur : { ...cur, [id]: update }));
  }, []);
  const [waited, setWaited] = useState(false);
  const hasFaces = usual.length > 0;
  useEffect(() => {
    if (!hasFaces) return;
    const timer = setTimeout(() => setWaited(true), ORDER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [hasFaces]);
  const items = story ? story.items : waited || usual.every((i) => updates[i.id]) ? updatesFirst(usual, updates) : usual;

  // Scroll snapping would follow the old first face to its new place, hiding
  // the update that just took over, so a row sitting at its start stays there.
  const rail = useRef<HTMLDivElement>(null);
  const atStart = useRef(true);
  const order = items.map((i) => i.id).join(",");
  useLayoutEffect(() => {
    if (rail.current && atStart.current) rail.current.scrollLeft = 0;
  }, [order]);

  const markSeen = useCallback((id: string, gameKey: string) => {
    setSeen((cur) => {
      if (cur[id] === gameKey) return cur;
      const nextSeen = { ...cur, [id]: gameKey };
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(nextSeen));
      } catch {
        /* private mode: the rings just come back next time */
      }
      return nextSeen;
    });
  }, []);
  const closeStory = useCallback(() => setStory(null), []);

  return (
    // A solid background, so the rail slides over the scroll story's hanging
    // hoop (drawn behind the page) the way cards do, rather than showing it
    // through; the soft edge above lets it fade in behind.
    <section className="home-following relative bg-[color:var(--ch-bg)] before:pointer-events-none before:absolute before:inset-x-0 before:-top-10 before:h-10 before:bg-gradient-to-b before:from-transparent before:to-[color:var(--ch-bg)] max-w-7xl mx-auto w-full px-5 md:px-8 pt-6 pb-2" aria-labelledby="following-heading">
      <SectionHeader
        id="following-heading"
        title="Following"
        action={user ? <Link href="/preferences" className="text-sm font-semibold text-orange-600 dark:text-orange-400">Edit</Link> : undefined}
      />

      {!user ? (
        <div>
          <p className="text-sm text-[color:var(--ch-text-2)]">
            Follow players and teams to see their live scores, next games and latest stat lines here.
          </p>
          <div className="mt-4 flex gap-2">
            <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
            <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
          </div>
        </div>
      ) : (
        <>
          {isLoading && items.length === 0 && <SwishLoader size="sm" label="Loading who you follow" className="h-[104px] py-0" />}
          {items.length > 0 && (
            <div
              ref={rail}
              onScroll={(e) => { atStart.current = e.currentTarget.scrollLeft < 8; }}
              className="-mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto scrollbar-hide snap-x scroll-px-5"
            >
              <div className="flex gap-2 w-max pb-1">
                {items.map((item, i) => (
                  <RailFace key={item.id} item={item} scores={scores} seenKey={seen[item.id]} onOpen={() => setStory({ items, at: i })} onUpdate={onUpdate} />
                ))}
                <Link href="/preferences" className="w-[76px] shrink-0 snap-start flex flex-col items-center gap-2 pt-1">
                  <span className="h-[60px] w-[60px] rounded-full border-[1.5px] border-dashed border-[color:var(--ch-border-strong)] flex items-center justify-center text-[color:var(--ch-text-2)]">
                    <Plus className="h-[22px] w-[22px]" aria-hidden="true" />
                  </span>
                  <span className="text-[12px] font-semibold leading-tight text-[color:var(--ch-text-2)]">Follow</span>
                </Link>
              </div>
            </div>
          )}
          {story && (
            <FollowingStories items={story.items} startIndex={story.at} scores={scores} onClose={closeStory} onSeen={markSeen} />
          )}
          {!isLoading && follows.length === 0 && (
            <div className="py-3">
              <p className="text-sm text-[color:var(--ch-text-2)]">
                Pick the leagues, teams and players you care about. They'll show here and come first in your Feed.
              </p>
              <Link href="/preferences" className="mt-3 inline-block rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">
                Pick your favourites
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
