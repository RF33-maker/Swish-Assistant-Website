import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { formatTipOff, liveLabel, useScores, type ScoreGame } from "@/lib/scores";
import { withoutSeason } from "@/lib/leagueKeys";
import { TeamLogo } from "@/components/TeamLogo";
import { clubDisplayName, clubSlug, isSameTeam } from "@shared/teamIdentity";

/**
 * The app's Home: the next game for the player who claimed this account or a
 * team they follow — the live score while it's on, else the tip-off and a
 * countdown, linking to the game's preview.
 */

/** Match times are UK wall-clock stored as UTC, so compare them as UK dates. */
const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
const dayDiff = (iso: string) =>
  Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(ukToday())) / 86_400_000);

function whenLabel(iso: string): string {
  const d = dayDiff(iso);
  const day =
    d <= 0 ? "Today" : d === 1 ? "Tomorrow"
    : new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(new Date(iso));
  return `${day} · ${formatTipOff(iso)}`;
}

function countdown(iso: string): string | null {
  const d = dayDiff(iso);
  if (d <= 0) return "Tonight";
  if (d === 1) return "Tomorrow";
  return `In ${d} days`;
}

export default function UpNextCard() {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: scores } = useScores();
  if (!user || !scores) return null;

  const mine = claim?.status === "approved" ? claim.team_name : null;
  const teams = follows.filter((f) => f.kind === "team");
  const ours = (t: string) => (!!mine && isSameTeam(t, mine)) || teams.some((f) => t === f.label || clubSlug(t) === f.key || isSameTeam(t, f.label));
  const plays = (g: ScoreGame) => ours(g.home_team) || ours(g.away_team);

  const live = scores.live.find(plays);
  const next = live ?? scores.upcoming.games.find(plays);
  if (!next) return null;

  const side = (team: string) => (
    <div className="min-w-0 flex flex-col items-center gap-2 text-center">
      <TeamLogo teamName={team} leagueId={next.league_id} size="lg" />
      <div className={`line-clamp-2 leading-tight text-[14px] ${ours(team) ? "font-bold text-[color:var(--ch-text)]" : "font-medium text-[color:var(--ch-text-2)]"}`}>
        {clubDisplayName(team)}
      </div>
    </div>
  );

  return (
    <section className="max-w-7xl mx-auto w-full px-5 md:px-8 pt-4" aria-label="Up next">
      <Link href={`/game/${encodeURIComponent(next.game_key)}`} className="block rounded-2xl border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] p-4">
        <div className="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-[0.14em]">
          {live ? (
            <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
              </span>
              Live now
            </span>
          ) : (
            <span className="text-[color:var(--ch-accent)]">Up next · {countdown(next.match_time)}</span>
          )}
          <span className="truncate text-[color:var(--ch-muted)] normal-case tracking-normal font-medium text-[12px]">{withoutSeason(next.league_name)}</span>
        </div>

        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          {side(next.home_team)}
          <div className="text-center">
            {live ? (
              <>
                <div className="ch-display text-[30px] leading-none tabular-nums text-[color:var(--ch-text)]">
                  {next.home_score ?? 0}–{next.away_score ?? 0}
                </div>
                <div className="mt-1 text-[12px] font-semibold text-red-600 dark:text-red-400">{liveLabel(next.status)}</div>
              </>
            ) : (
              <>
                <div className="ch-display text-[26px] leading-none tabular-nums text-[color:var(--ch-text)]">{formatTipOff(next.match_time)}</div>
                <div className="mt-1 text-[12px] text-[color:var(--ch-muted)]">{whenLabel(next.match_time).split(" · ")[0]}</div>
              </>
            )}
          </div>
          {side(next.away_team)}
        </div>

        <div className="mt-4 flex items-center justify-center gap-1 text-[13px] font-semibold text-[color:var(--ch-accent)]">
          {live ? "Follow it live" : "See the preview"} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
      </Link>
    </section>
  );
}
