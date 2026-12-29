import { useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useLocation, useSearch } from "wouter";
import { CalendarClock, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Trophy } from "lucide-react";
import SiteHeader from "@/components/layout/SiteHeader";
import ScoreGameCard from "@/components/scores/ScoreGameCard";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { addDays, ukToday, useDayGames, usePrefetchNeighbourWeeks, useWeekCounts, weekStart, type DayGame, type DayLeague } from "@/lib/dayScores";
import { useMyGames } from "@/lib/myGames";
import { shownViewers, useViewerCounts } from "@/lib/gameViewers";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's Scores tab: a week calendar over the chosen day's games, grouped
 * by league (yours first) rather than filtered by a row of pills. A single
 * "All leagues" button opens a sheet to narrow it to one. ?date= and
 * ?league= keep the place, so back from a game returns to the same day.
 */

const dayFmt = (key: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(new Date(`${key}T12:00:00Z`));

function WeekStrip({ selected, onSelect }: { selected: string; onSelect: (d: string) => void }) {
  const today = ukToday();
  const start = weekStart(selected);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const { data: counts } = useWeekCounts(start);

  // A sideways swipe moves a week, like flicking a page.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = t.clientX > 24 ? { x: t.clientX, y: t.clientY } : null; // the left edge is "back"
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    if (Math.abs(dx) > 50 && Math.abs(t.clientY - s.y) < 40) onSelect(addDays(selected, dx < 0 ? 7 : -7));
  };

  const month = dayFmt(selected, { month: "long", year: "numeric" });

  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} className="clear-clock-sm [--edge:16px] mx-auto w-full max-w-[600px] select-none">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onSelect(addDays(selected, -7))} aria-label="Previous week" className="h-9 w-9 -ml-2 flex items-center justify-center rounded-full text-[color:var(--ch-text-2)] active:bg-[color:var(--ch-surface-2)]">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-[15px] font-semibold text-[color:var(--ch-text)]">
          <CalendarDays className="h-4 w-4 text-[color:var(--ch-accent)]" aria-hidden="true" />
          {month}
        </div>
        <button type="button" onClick={() => onSelect(addDays(selected, 7))} aria-label="Next week" className="h-9 w-9 -mr-2 flex items-center justify-center rounded-full text-[color:var(--ch-text-2)] active:bg-[color:var(--ch-surface-2)]">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-2 grid grid-cols-7" role="tablist" aria-label="Day">
        {days.map((d) => {
          const isSel = d === selected;
          const isToday = d === today;
          const info = counts?.[d];
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={isSel}
              aria-label={`${dayFmt(d, { weekday: "long", day: "numeric", month: "long" })}${info ? `, ${info.games} ${info.games === 1 ? "game" : "games"}` : ""}`}
              onClick={() => onSelect(d)}
              className="flex flex-col items-center gap-1.5 py-1"
            >
              <span className={`text-[11px] font-semibold uppercase tracking-[0.12em] ${isSel ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>
                {dayFmt(d, { weekday: "short" }).slice(0, 1)}
              </span>
              <span
                className={`ch-display flex h-10 w-10 items-center justify-center rounded-full text-[19px] font-bold tabular-nums transition-colors ${
                  isSel
                    ? "bg-orange-500 text-white shadow-[0_6px_18px_-6px_rgba(249,115,22,0.7)]"
                    : isToday
                      ? "text-[color:var(--ch-accent)] ring-[1.5px] ring-inset ring-orange-500/60"
                      : info
                        ? "text-[color:var(--ch-text)]"
                        : "text-[color:var(--ch-muted)]"
                }`}
              >
                {Number(d.slice(8))}
              </span>
              <span className={`h-1.5 w-1.5 rounded-full ${info?.live ? "bg-red-500 animate-pulse" : info ? (isSel ? "bg-orange-500" : "bg-[color:var(--ch-muted)]") : "bg-transparent"}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LeagueMark({ league, size = 28 }: { league: Pick<DayLeague, "logoUrl" | "name">; size?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-1 ring-black/5" style={{ height: size, width: size }}>
      {league.logoUrl ? <img src={league.logoUrl} alt="" className="h-full w-full object-contain p-0.5" /> : <Trophy className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />}
    </span>
  );
}

const ORDER: Record<DayGame["kind"], number> = { live: 0, upcoming: 1, result: 2 };

export default function AppScores() {
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(useSearch());
  const today = ukToday();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") || "") ? params.get("date")! : today;
  const leagueParam = params.get("league") || "";
  const [picker, setPicker] = useState(false);

  const { data: games, isLoading, isError, leagues } = useDayGames(date);
  const { data: weekCounts } = useWeekCounts(weekStart(date));
  const { data: nextWeekCounts } = useWeekCounts(addDays(weekStart(date), 7));
  usePrefetchNeighbourWeeks(weekStart(date));
  // An empty day points at the next one with games (this week or next).
  const nextDay = Object.entries({ ...(weekCounts ?? {}), ...(nextWeekCounts ?? {}) })
    .filter(([d, c]) => d > date && c.games > 0)
    .map(([d]) => d)
    .sort()[0];
  const my = useMyGames();
  const viewerCounts = useViewerCounts((games ?? []).filter((g) => g.kind === "live").map((g) => g.game_key));

  const go = (next: { date?: string; league?: string }) => {
    const d = next.date ?? date;
    const l = next.league ?? leagueParam;
    const q = new URLSearchParams();
    if (d !== today) q.set("date", d);
    if (l) q.set("league", l);
    const s = q.toString();
    setLocation(s ? `/scores?${s}` : "/scores", { replace: true });
  };

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [date]);

  // The day's leagues, yours first, then in the site's trending order.
  const groups = useMemo(() => {
    const by = new Map<string, DayGame[]>();
    for (const g of games ?? []) (by.get(g.league_id) ?? by.set(g.league_id, []).get(g.league_id)!).push(g);
    return Array.from(by.entries())
      .map(([id, list]) => ({
        league: leagues?.get(id) ?? { league_id: id, name: list[0].league_name, slug: list[0].league_slug, logoUrl: null, order: 1e9 },
        games: list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.match_time.localeCompare(b.match_time) || a.home_team.localeCompare(b.home_team)),
        mine: my.ready && list.some((g) => my.isMine(g)),
        live: list.some((g) => g.kind === "live"),
      }))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.live) - Number(a.live) || a.league.order - b.league.order);
  }, [games, leagues, my.ready, my.isMine]);

  const active = groups.some((g) => g.league.slug === leagueParam) ? leagueParam : "";
  const shown = active ? groups.filter((g) => g.league.slug === active) : groups;
  const activeLeague = groups.find((g) => g.league.slug === active)?.league;
  const total = games?.length ?? 0;
  const shownGames = shown.flatMap((g) => g.games);
  const shownCount = shownGames.length;
  const liveCount = shownGames.filter((g) => g.kind === "live").length;

  return (
    <div className="sa-pro min-h-screen">
      <Helmet>
        <title>Scores | Swish Assistant</title>
      </Helmet>
      <SiteHeader />

      <main className="mx-auto w-full max-w-[1040px] px-4 pad:px-6 pt-1 pb-16 flex flex-col gap-5 pad:gap-7">
        <WeekStrip selected={date} onSelect={(d) => go({ date: d })} />

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.6rem] text-[color:var(--ch-text)]">
              {date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : date === addDays(today, -1) ? "Yesterday" : dayFmt(date, { weekday: "long", day: "numeric", month: "short" })}
            </h1>
            <p className="mt-1 text-[12px] text-[color:var(--ch-muted)]">
              {isLoading ? "Loading games…" : shownCount === 0 ? "No games" : `${shownCount} ${shownCount === 1 ? "game" : "games"}${active ? ` of ${total}` : ""}`}
              {liveCount > 0 && <span className="font-semibold text-red-600 dark:text-red-400"> · {liveCount} live</span>}
              {date !== today && (
                <button type="button" onClick={() => go({ date: today })} className="ml-2 font-semibold text-[color:var(--ch-accent)]">
                  Back to today
                </button>
              )}
            </p>
          </div>

          {groups.length > 1 && (
            <button
              type="button"
              onClick={() => setPicker(true)}
              className={`shrink-0 inline-flex items-center gap-2 h-9 max-w-[52%] rounded-full border pl-1.5 pr-3 text-[13px] font-semibold ${
                activeLeague ? "border-orange-500/60 text-[color:var(--ch-text)]" : "border-[color:var(--ch-border)] text-[color:var(--ch-text)]"
              }`}
            >
              {activeLeague ? <LeagueMark league={activeLeague} size={24} /> : <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-500/15"><Trophy className="h-3.5 w-3.5 text-[color:var(--ch-accent)]" aria-hidden="true" /></span>}
              <span className="truncate">{activeLeague ? activeLeague.name : "All leagues"}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
            </button>
          )}
        </div>

        {isLoading && (
          <SwishLoader size="lg" label="Loading games" className="min-h-[40dvh]" />
        )}

        {isError && !games && (
          <p className="py-8 text-center text-sm text-[color:var(--ch-text-2)]">Scores couldn't load. They'll retry automatically.</p>
        )}

        {!isLoading && total === 0 && !isError && (
          <div className="flex flex-col items-center text-center gap-2 py-14">
            <CalendarClock className="w-9 h-9 text-[color:var(--ch-accent)]" />
            <p className="font-semibold text-[color:var(--ch-text)]">No games on this day</p>
            {nextDay ? (
              <button type="button" onClick={() => go({ date: nextDay })} className="mt-2 inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-orange-500 text-white text-[14px] font-semibold">
                Next games: {nextDay === addDays(today, 1) ? "tomorrow" : dayFmt(nextDay, { weekday: "long", day: "numeric", month: "short" })}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <p className="text-sm text-[color:var(--ch-text-2)]">Pick another day above, or swipe to another week.</p>
            )}
          </div>
        )}

        {shown.map((g) => (
          <section key={g.league.league_id} className="flex flex-col gap-2.5" aria-label={g.league.name}>
            <div className="flex items-center gap-2.5">
              <LeagueMark league={g.league} />
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-bold text-[color:var(--ch-text)]">{g.league.name}</h2>
              {g.mine && <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-accent)]">Following</span>}
              <span className="shrink-0 text-[12px] tabular-nums text-[color:var(--ch-muted)]">{g.games.length}</span>
            </div>
            <div className="flex flex-col gap-2.5 pad:grid pad:grid-cols-2 pad:gap-3">
              {g.games.map((game) => <ScoreGameCard key={game.game_key} game={game} kind={game.kind} hideLeague viewers={shownViewers(viewerCounts?.get(game.game_key))} />)}
            </div>
          </section>
        ))}
      </main>

      <Sheet open={picker} onOpenChange={setPicker}>
        <SheetContent side="bottom" className="sa-pro z-[60] rounded-t-2xl border-t border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[75vh] overflow-y-auto">
          <SheetTitle className="text-[15px] font-bold text-[color:var(--ch-text)]">Leagues playing {date === today ? "today" : dayFmt(date, { weekday: "long" })}</SheetTitle>
          <div className="mt-3 flex flex-col">
            {[{ league: null as DayLeague | null, count: total, mine: false }, ...groups.map((g) => ({ league: g.league as DayLeague | null, count: g.games.length, mine: g.mine }))].map(({ league, count, mine }) => {
              const slug = league?.slug ?? "";
              const on = slug === active;
              return (
                <button
                  key={slug || "all"}
                  type="button"
                  onClick={() => { go({ league: slug }); setPicker(false); }}
                  className="flex items-center gap-3 py-2.5 text-left border-b border-[color:var(--ch-border)] last:border-b-0"
                >
                  {league ? <LeagueMark league={league} size={32} /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500/15"><Trophy className="h-4 w-4 text-[color:var(--ch-accent)]" aria-hidden="true" /></span>}
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[15px] leading-tight ${on ? "font-bold text-[color:var(--ch-text)]" : "font-medium text-[color:var(--ch-text)]"}`}>{league ? league.name : "All leagues"}</span>
                    <span className="block text-[12px] text-[color:var(--ch-muted)]">{count} {count === 1 ? "game" : "games"}{mine ? " · Following" : ""}</span>
                  </span>
                  {on && <Check className="h-5 w-5 shrink-0 text-[color:var(--ch-accent)]" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
