import { Link } from "wouter";
import { Star } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import { normalizeTeamName } from "@/lib/teamUtils";
import { formatTipOff, liveLabel, type ScoreGame } from "@/lib/scores";
import { LiveDot } from "@/components/ui/live-dot";
import { ViewerCount } from "@/components/game/ViewerCount";

function TeamRow({
  name, leagueId, score, muted, starred,
}: { name: string; leagueId: string; score: number | null; muted?: boolean; starred?: boolean }) {
  // Logos are looked up by the raw feed name; only the displayed text is
  // tidied, so "Gloucester City Kings Senior Men I" reads as the club.
  return (
    <div className={`flex items-center gap-3 ${muted ? "text-slate-400 dark:text-neutral-500" : "text-slate-900 dark:text-white"}`}>
      <TeamLogo teamName={name} leagueId={leagueId} size="sm" />
      <span className="flex-1 min-w-0 flex items-center gap-1.5">
        <span className="min-w-0 truncate text-[15px] font-medium">{normalizeTeamName(name) || name}</span>
        {starred && <Star className="h-3.5 w-3.5 shrink-0 fill-orange-500 text-orange-500" aria-label="Your team" />}
      </span>
      {score != null && <span className="text-lg font-bold tabular-nums">{score}</span>}
    </div>
  );
}

/**
 * "Today", "Tomorrow" or the weekday ("Sat") of a tip-off in the coming week,
 * for cards shown without a day heading above them. Match times are UK
 * wall-clock stored as UTC, so the date is read in UTC, as formatTipOff does.
 */
function tipOffDay(iso: string): string {
  const key = new Date(iso).toISOString().slice(0, 10);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (key === today) return "Today";
  if (key === tomorrow.toISOString().slice(0, 10)) return "Tomorrow";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" }).format(new Date(iso));
}

/** One game as a small scoreboard: league and status on top, a line per team. */
export default function ScoreGameCard({ game, kind, hideLeague = false, isStarred, withDay = false, viewers }: {
  game: ScoreGame;
  kind: "live" | "upcoming" | "result";
  /** Under a league heading, the card needn't name it again. */
  hideLeague?: boolean;
  /** Teams that get a small star by their name (the app Home marks the teams you follow). */
  isStarred?: (team: string) => boolean;
  /** Upcoming games outside a day heading say which day as well as the time. */
  withDay?: boolean;
  /** Live games: how many people have the game open, when there are enough to show. */
  viewers?: number | null;
}) {
  const hasScores = game.home_score != null && game.away_score != null;
  const homeWon = kind === "result" && hasScores && game.home_score! > game.away_score!;
  const awayWon = kind === "result" && hasScores && game.away_score! > game.home_score!;

  return (
    <Link
      href={`/competition/${game.league_slug}/game/${encodeURIComponent(game.game_key)}`}
      className="block ch-tile dark:!bg-transparent ch-hover px-4 py-3 active:scale-[0.99] hover:border-orange-300 dark:hover:border-neutral-600 transition"
    >
      <div className="flex items-center justify-between gap-3 mb-2.5 text-xs">
        <span className="truncate text-slate-500 dark:text-neutral-400">{hideLeague ? (kind === "upcoming" ? "Tip-off" : "") : game.league_name}</span>
        {kind === "live" ? (
          <span className="flex items-center gap-1.5 shrink-0 font-semibold text-red-600 dark:text-red-400">
            {viewers != null && <ViewerCount count={viewers} className="mr-1.5 text-slate-500 dark:text-neutral-400" />}
            <LiveDot />
            {liveLabel(game.status)}
          </span>
        ) : kind === "upcoming" ? (
          <span className="shrink-0 font-semibold text-slate-700 dark:text-neutral-200 tabular-nums">{withDay ? `${tipOffDay(game.match_time)} · ` : ""}{formatTipOff(game.match_time)}</span>
        ) : (
          <span className="shrink-0 text-slate-500 dark:text-neutral-400">Final</span>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <TeamRow name={game.home_team} leagueId={game.league_id} score={kind === "upcoming" ? null : game.home_score} muted={awayWon} starred={isStarred?.(game.home_team)} />
        <TeamRow name={game.away_team} leagueId={game.league_id} score={kind === "upcoming" ? null : game.away_score} muted={homeWon} starred={isStarred?.(game.away_team)} />
      </div>
    </Link>
  );
}
