import type { ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { followHref, useFollows, type Follow } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { formatTipOff, liveLabel, useScores, type ScoreGame } from "@/lib/scores";
import { TeamLogo } from "@/components/TeamLogo";
import SectionHeader from "@/components/home/SectionHeader";
import { clubDisplayName, clubSlug, isSameTeam } from "@shared/teamIdentity";
import { withoutSeason } from "@/lib/leagueKeys";

/**
 * The app's home page starts with the people who opened it: the player's own
 * latest game when they've claimed a profile, then every player and team they
 * follow, each with the one line that matters now (a live score, the next
 * tip-off, or their last game).
 */

interface LatestGame {
  gameKey: string;
  date: string | null;
  opponent: string | null;
  result: string | null;
  line: string;
}

const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(iso));

const minutesPlayed = (raw: unknown) => {
  const m = String(raw ?? "").match(/^(\d+)/);
  return m ? Number(m[1]) : 0;
};

/** The latest game any of these player rows played in, read from the box scores. */
function useLatestGame(playerIds: string[]) {
  return useQuery({
    queryKey: ["following-latest-game", [...playerIds].sort().join(",")],
    enabled: playerIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<LatestGame | null> => {
      const { data: rows } = await supabase
        .from("player_stats")
        .select("game_key, team_name, sminutes, spoints, sreboundstotal, sassists")
        .in("player_id", playerIds)
        .order("created_at", { ascending: false })
        .limit(8);
      const played = (rows ?? []).filter((r) => r.game_key && minutesPlayed(r.sminutes) > 0);
      if (played.length === 0) return null;

      const keys = played.map((r) => r.game_key as string);
      const [{ data: games }, { data: teams }] = await Promise.all([
        supabase.from("game_schedule").select("game_key, matchtime, hometeam, awayteam").in("game_key", keys),
        supabase.from("team_stats").select("game_key, name, tot_spoints").in("game_key", keys),
      ]);
      const when = new Map((games ?? []).map((g) => [g.game_key, g]));
      // created_at is the order rows arrived, not the order games were played.
      const latest = [...played].sort((a, b) =>
        String(when.get(b.game_key)?.matchtime ?? "").localeCompare(String(when.get(a.game_key)?.matchtime ?? "")),
      )[0];
      const game = when.get(latest.game_key);
      const own = latest.team_name as string | null;
      const opponent = game ? (game.hometeam === own ? game.awayteam : game.hometeam) : null;
      const sides = (teams ?? []).filter((t) => t.game_key === latest.game_key);
      const ours = sides.find((t) => t.name === own)?.tot_spoints;
      const theirs = sides.find((t) => t.name !== own)?.tot_spoints;
      const result = ours != null && theirs != null ? `${ours > theirs ? "W" : "L"} ${ours}-${theirs}` : null;

      return {
        gameKey: latest.game_key as string,
        date: game?.matchtime ?? null,
        opponent,
        result,
        line: `${latest.spoints ?? 0} PTS · ${latest.sreboundstotal ?? 0} REB · ${latest.sassists ?? 0} AST`,
      };
    },
  });
}

/** The ids a profile groups together, the same way the player page does. */
function usePlayerIdentity(playerId: string | undefined) {
  return useQuery({
    queryKey: ["player-identity", playerId],
    enabled: !!playerId,
    staleTime: 60 * 60 * 1000,
    queryFn: async (): Promise<string[]> => {
      const res = await fetch(`/api/player-identities/for-player/${playerId}`);
      const ids: string[] = res.ok ? ((await res.json()).identity?.playerIds ?? []) : [];
      return Array.from(new Set([playerId!, ...ids]));
    },
  });
}

/** One followed player or team: a card in a row you swipe through. */
function Row({ href, image, title, detail, accent }: { href: string; image: ReactNode; title: string; detail: ReactNode; accent?: boolean }) {
  return (
    <Link
      href={href}
      className={`snap-start shrink-0 w-[240px] flex flex-col gap-2.5 rounded-2xl border bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] p-3.5 ${accent ? "border-orange-400/60" : "border-[color:var(--ch-border)]"}`}
    >
      <span className="flex items-center gap-2.5">
        <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-black/5 flex items-center justify-center">
          {image}
        </span>
        <span className={`min-w-0 flex-1 line-clamp-2 leading-tight font-semibold ${accent ? "text-orange-600 dark:text-orange-400" : "text-[color:var(--ch-text)]"}`}>{title}</span>
        <ChevronRight className="h-4 w-4 shrink-0 opacity-40" aria-hidden="true" />
      </span>
      <span className="text-[13px] leading-snug text-[color:var(--ch-text-2)]">{detail}</span>
    </Link>
  );
}

const initials = (name: string) =>
  name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

function PlayerPhoto({ follow }: { follow: Pick<Follow, "label" | "image_url"> }) {
  return follow.image_url
    ? <img src={follow.image_url} alt="" className="h-full w-full object-cover object-top" />
    : <span className="text-sm font-bold text-slate-500">{initials(follow.label)}</span>;
}

function latestDetail(game: LatestGame | null | undefined, loading: boolean): ReactNode {
  if (loading) return "Loading last game…";
  if (!game) return "No games yet this season";
  return [game.line, game.opponent && `vs ${clubDisplayName(game.opponent)}`, game.result, game.date && shortDate(game.date)]
    .filter(Boolean)
    .join(" · ");
}

function PlayerRow({ follow }: { follow: Follow }) {
  const { data, isLoading } = useLatestGame(follow.player_ids);
  return (
    <Row
      href={followHref(follow)}
      image={<PlayerPhoto follow={follow} />}
      title={follow.label}
      detail={latestDetail(data, isLoading)}
    />
  );
}

/** Whether a schedule's team name is this followed team ("X" and "X Senior Men I" are the same club). */
const isOurs = (follow: Follow, team: string) => team === follow.label || clubSlug(team) === follow.key || isSameTeam(team, follow.label);

/** A team's live game, else its next tip-off, else its latest result, from the week of scores the home page already loads. */
function teamGame(follow: Follow, scores: ReturnType<typeof useScores>["data"]): { game: ScoreGame; state: "live" | "next" | "result" } | null {
  if (!scores) return null;
  const plays = (g: ScoreGame) => [g.home_team, g.away_team].some((t) => isOurs(follow, t));
  const live = scores.live.find(plays);
  if (live) return { game: live, state: "live" };
  const next = scores.upcoming.days.flatMap((d) => d.games).find(plays);
  if (next) return { game: next, state: "next" };
  const result = scores.results.find(plays);
  return result ? { game: result, state: "result" } : null;
}

function TeamRow({ follow, scores }: { follow: Follow; scores: ReturnType<typeof useScores>["data"] }) {
  const found = teamGame(follow, scores);
  let detail: ReactNode = follow.subtitle ? withoutSeason(follow.subtitle) : "No games this week";
  let href = followHref(follow);
  if (found) {
    const { game, state } = found;
    href = `/game/${encodeURIComponent(game.game_key)}`;
    const matchup = `${clubDisplayName(game.home_team)} ${game.home_score ?? ""}–${game.away_score ?? ""} ${clubDisplayName(game.away_team)}`;
    detail =
      state === "live" ? <><span className="font-semibold text-red-600 dark:text-red-400">{liveLabel(game.status)}</span> · {matchup}</>
      : state === "next" ? `Next: vs ${clubDisplayName(isOurs(follow, game.home_team) ? game.away_team : game.home_team)} · ${shortDate(game.match_time)} ${formatTipOff(game.match_time)}`
      : `Final · ${matchup}`;
  }
  return (
    <Row
      href={href}
      image={<TeamLogo teamName={follow.label} leagueId={follow.league_id ?? ""} size="sm" />}
      title={clubDisplayName(follow.label)}
      detail={detail}
    />
  );
}

function MyLatestGame({ playerId, name }: { playerId: string; name: string }) {
  const { data: ids = [] } = usePlayerIdentity(playerId);
  const { data, isLoading } = useLatestGame(ids);
  return (
    <Row
      href={data ? `/game/${encodeURIComponent(data.gameKey)}` : `/player/${playerId}`}
      image={<PlayerPhoto follow={{ label: name, image_url: null }} />}
      title="Your latest game"
      detail={latestDetail(data, isLoading || ids.length === 0)}
      accent
    />
  );
}

export default function FollowingSection() {
  const { user } = useAuth();
  const { data: follows = [], isLoading } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: scores } = useScores();
  const approvedClaim = claim?.status === "approved" ? claim : null;

  const teams = follows.filter((f) => f.kind === "team");
  const players = follows.filter((f) => f.kind === "player");

  return (
    <section className="max-w-7xl mx-auto w-full px-5 md:px-8 pt-8 pb-6" aria-labelledby="following-heading">
      <SectionHeader
        id="following-heading"
        eyebrow="For you"
        title="Following"
        action={user ? <Link href="/preferences" className="text-sm font-semibold text-orange-600 dark:text-orange-400">Edit preferences</Link> : undefined}
      />

      {!user ? (
        <div className="mt-3">
          <p className="text-sm text-[color:var(--ch-text-2)]">
            Follow players and teams to see their live scores, next games and latest stat lines here.
          </p>
          <div className="mt-4 flex gap-2">
            <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
            <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          {(approvedClaim || teams.length > 0 || players.length > 0) && (
            <div className="-mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto scrollbar-hide snap-x snap-mandatory scroll-px-5">
              <div className="flex gap-3 w-max pb-1">
                {approvedClaim && <MyLatestGame playerId={approvedClaim.player_id} name={approvedClaim.player_name} />}
                {teams.map((f) => <TeamRow key={f.id} follow={f} scores={scores} />)}
                {players.map((f) => <PlayerRow key={f.id} follow={f} />)}
              </div>
            </div>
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
        </div>
      )}
    </section>
  );
}
