import { useState, type ReactNode } from "react";
import { takeSkipEntrance } from "@/components/home/HomeModeToggle";
import { Link } from "wouter";
import { ArrowRight, Trophy } from "lucide-react";
import { useScores } from "@/lib/scores";
import { useNavLeagues } from "@/lib/navLeagues";
import HomeSearch from "@/components/home/HomeSearch";
import { isNativeApp } from "@/lib/nativeApp";
import { useGreeting } from "@/lib/greeting";
import { usePrep } from "@/lib/prep";
import { formatTipOff, liveLabel } from "@/lib/scores";
import { clubDisplayName, isSameTeam } from "@shared/teamIdentity";

/**
 * The top of the homepage: a compact "today" bar rather than a marketing
 * hero, so the scores, leagues and news underneath are what a visitor sees
 * first. Today's date and a live-games badge, a search-first box
 * (StatMuse-style) and one-tap shortcuts to every league in the nav.
 */
/**
 * Home's date line and greeting. Ask Swish mode on the app's Home shows the
 * same header, so the bar under it stays exactly where it is when you switch.
 */
export function HomeGreeting() {
  const { data: scores } = useScores();
  const liveCount = scores?.live.length ?? 0;
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const greeting = useGreeting();
  const game = isNativeApp ? greeting.gameday : null;
  const live = !!game && !!scores?.live.some((g) => g.game_key === game.game_key);
  const opponent = game && greeting.team ? (isSameTeam(game.home_team, greeting.team) ? game.away_team : game.home_team) : null;
  // A Swish+ Pro player's scout on today's opponent, until tip-off.
  const prep = usePrep({ lite: true, enabled: !!game });
  const scout = !!game && !live && !!prep.data?.pro && prep.data.fixture?.gameKey === game.game_key;

  return (
    <>
    <div className="ch-rise flex items-center justify-center gap-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-muted)]">
      <span>{today}</span>
      {liveCount > 0 && (
        <Link href="/scores" className="inline-flex items-center gap-1.5 normal-case tracking-normal text-[12px] font-semibold text-red-600 dark:text-red-400 hover:underline underline-offset-2">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
          </span>
          {liveCount} live now
        </Link>
      )}
    </div>
    <h1 className="ch-rise ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.25rem] md:text-[3.25rem] mt-1.5 text-center text-[color:var(--ch-text)]" style={{ animationDelay: "80ms" }}>
      {!isNativeApp ? (
        <>
          Today on SwishAssistant
          <span className="sr-only"> — basketball stats, league insights and AI-powered scouting</span>
        </>
      ) : game ? (
        <>
          It's <span className="text-[color:var(--ch-accent)]">gameday</span>{greeting.name ? `, ${greeting.name}` : ""}
        </>
      ) : (
        `Good ${greeting.part}${greeting.name ? `, ${greeting.name}` : ""}`
      )}
    </h1>
    {game && opponent && (
      <Link
        href={`/game/${encodeURIComponent(game.game_key)}`}
        className="ch-rise mt-2 flex items-center justify-center gap-1.5 text-[14px] font-semibold text-[color:var(--ch-text-2)] hover:underline underline-offset-2"
        style={{ animationDelay: "140ms" }}
      >
        {live ? (
          <span className="text-red-600 dark:text-red-400">{liveLabel(game.status)}</span>
        ) : (
          <span>Tip-off {formatTipOff(game.match_time)}</span>
        )}
        <span aria-hidden="true">·</span>
        <span>v {clubDisplayName(opponent)}</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    )}
    {scout && opponent && (
      <Link
        href="/scout"
        className="ch-rise mt-1.5 flex items-center justify-center gap-1.5 text-[14px] font-semibold text-[color:var(--ch-accent)] hover:underline underline-offset-2"
        style={{ animationDelay: "180ms" }}
      >
        Your scouting report for {clubDisplayName(opponent)}
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    )}
    </>
  );
}

/** `noSearch`: the app's docked bar (HomeDock) has taken the search. */
export default function HomeTodayBar({ searchLeading, noSearch = false }: { searchLeading?: ReactNode; noSearch?: boolean } = {}) {
  const { data: leagues = [] } = useNavLeagues();
  // Back from Ask Swish: the bar has already glided into place, so nothing replays its entrance.
  const [still] = useState(takeSkipEntrance);

  return (
    <div data-story="top" className={`${still ? "home-still " : ""}relative w-full max-w-7xl mx-auto px-5 md:px-8 ${noSearch ? "-mt-5 pt-0 pb-2" : isNativeApp ? "pt-1 pb-6 md:pb-8" : "pt-6 md:pt-9 pb-6 md:pb-8"}`}>

      <HomeGreeting />

      {/* relative z-30: keeps the suggestion list above the chips and
          scores below, despite the entrance animation's stacking context. */}
      {/* data-story-search: the scroll story measures this box — the balls
          land on its top edge and it's what morphs into the hoop. The extra
          top margin is the shelf the resting balls sit on, clear of the
          headline. */}
      {!noSearch && (
        <div data-story-search className="ch-search-in relative z-30 mt-10 md:mt-14 max-w-3xl mx-auto">
          <HomeSearch leading={searchLeading} />
        </div>
      )}

      {/* The app reaches leagues from Explore; its Home keeps the search clear. */}
      {!isNativeApp && leagues.length > 0 && (
        <nav aria-label="Leagues" className="ch-rise mt-4 -mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto scrollbar-hide" style={{ animationDelay: "240ms" }}>
          {/* Centred while the chips fit; scrolls from the left edge once they don't. */}
          <div className="flex items-center gap-2 w-max mx-auto">
            {leagues.map((l) => (
              <Link
                key={l.key}
                href={l.href}
                className="ch-dribble-on-hover inline-flex items-center gap-2 h-9 pl-1.5 pr-3.5 rounded-full border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] hover:border-[color:var(--ch-border-strong)] text-[13px] font-medium text-[color:var(--ch-text)] whitespace-nowrap transition-colors"
              >
                <span className="ch-dribble-target h-6 w-6 rounded-full bg-white ring-1 ring-black/5 overflow-hidden flex items-center justify-center shrink-0">
                  {l.logoUrl
                    ? <img src={l.logoUrl} alt="" className="h-full w-full object-contain" />
                    : <Trophy className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />}
                </span>
                {l.label}
              </Link>
            ))}
            <Link
              href="/scores"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-[13px] font-semibold text-[color:var(--ch-accent)] hover:underline underline-offset-2 whitespace-nowrap"
            >
              All scores <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </nav>
      )}
    </div>
  );
}
