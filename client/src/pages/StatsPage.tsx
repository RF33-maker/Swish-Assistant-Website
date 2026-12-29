import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Helmet } from "react-helmet-async";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, Search, SlidersHorizontal, Star, Trophy, X } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { TeamLogo } from "@/components/TeamLogo";
import PlayerQuickView, { type QuickViewPlayer } from "@/components/game/app/PlayerQuickView";
import { useStoredState } from "@/hooks/useStoredState";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { ensureContrast } from "@/lib/colorContrast";
import { extractTeamColors } from "@/lib/colorExtractor";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { useMyGames } from "@/lib/myGames";
import { isNativeApp } from "@/lib/nativeApp";
import { usePrefetchQuickViewPhotos, warmQuickViewPhoto } from "@/lib/playerQuickView";
import { normalizeTeamName } from "@/lib/teamUtils";
import {
  useLineups, usePlayerLines, useStatsCatalogue, useTeamLines,
  type CountKey, type StatLine, type StatsCompetition, type StatsLeague,
} from "@/lib/statsHub";
import { playerPath, teamPath } from "@shared/seo";
import { clubSlug } from "@shared/teamIdentity";
import { foldName } from "@shared/playerNameKey";
import type { LineupMetric } from "@/types/lineups";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * /stats — the app's Stats tab, laid out like the NBA's stats pages: Players,
 * Teams or Lineups, a row of labelled filters, then one long table you can
 * sort by any column. We host more than one league, so a League picker sits
 * on top; it opens on the league you follow (or a followed team's league).
 * Everything is in the URL, so back from a player returns to the same table.
 * The last table is also kept for the session: the tab links to a bare /stats,
 * which reopens it. Only a fresh start of the app goes back to your league.
 */

type View = "players" | "teams" | "lineups";
type Mode = "pg" | "tot" | "p40";

/** Rows shown at first; "Show more" adds the same again (the URL's page counts the blocks). */
const PAGE_SIZE = 20;

const MODES: { value: Mode; label: string }[] = [
  { value: "pg", label: "Per game" },
  { value: "tot", label: "Totals" },
  { value: "p40", label: "Per 40 minutes" },
];

const LINEUP_SORTS: { value: LineupMetric; label: string }[] = [
  { value: "net", label: "Net rating" },
  { value: "plusminus", label: "Plus-minus" },
  { value: "minutes", label: "Minutes" },
];

// ── Columns ──────────────────────────────────────────────────────────────────

interface Col {
  key: string;
  label: string;
  title: string;
  value: (l: StatLine, mode: Mode) => number | null;
  format: (v: number, mode: Mode) => string;
  lowerIsBetter?: boolean;
  /** Percentages: the attempts behind them, and how many a game a leader needs. */
  attempts?: { key: CountKey; perGame: number };
}

const oneDp = (v: number) => v.toFixed(1);
const counting = (v: number, mode: Mode) => (mode === "tot" ? String(Math.round(v)) : oneDp(v));
const signed = (v: number, mode: Mode) => {
  const s = counting(v, mode);
  return v > 0 ? `+${s}` : s;
};

function stat(key: CountKey, label: string, title: string, opts: Partial<Col> = {}): Col {
  return {
    key,
    label,
    title,
    value: (l, mode) =>
      mode === "tot" ? l.sums[key] : mode === "p40" ? (l.min > 0 ? (l.sums[key] / l.min) * 40 : null) : l.gp > 0 ? l.sums[key] / l.gp : null,
    format: counting,
    ...opts,
  };
}

function pct(key: string, label: string, title: string, made: CountKey, att: CountKey, perGame: number): Col {
  return {
    key,
    label,
    title,
    value: (l) => (l.sums[att] > 0 ? (l.sums[made] / l.sums[att]) * 100 : null),
    format: oneDp,
    attempts: { key: att, perGame },
  };
}

const GP: Col = { key: "gp", label: "GP", title: "Games played", value: (l) => l.gp, format: (v) => String(v) };
const MIN: Col = {
  key: "min",
  label: "MIN",
  title: "Minutes (a game, in per-40 mode)",
  value: (l, mode) => (l.min > 0 ? (mode === "tot" ? l.min : l.min / l.gp) : null),
  format: counting,
};
const SHOOTING: Col[] = [
  stat("fgm", "FGM", "Field goals made"),
  stat("fga", "FGA", "Field goals attempted"),
  pct("fg_pct", "FG%", "Field goal percentage", "fgm", "fga", 4),
  stat("tpm", "3PM", "3-pointers made"),
  stat("tpa", "3PA", "3-pointers attempted"),
  pct("tp_pct", "3P%", "3-point percentage", "tpm", "tpa", 3),
  stat("ftm", "FTM", "Free throws made"),
  stat("fta", "FTA", "Free throws attempted"),
  pct("ft_pct", "FT%", "Free throw percentage", "ftm", "fta", 2),
  stat("oreb", "OREB", "Offensive rebounds"),
  stat("dreb", "DREB", "Defensive rebounds"),
  stat("reb", "REB", "Rebounds"),
  stat("ast", "AST", "Assists"),
  stat("stl", "STL", "Steals"),
  stat("blk", "BLK", "Blocks"),
  stat("tov", "TOV", "Turnovers"),
  stat("pf", "PF", "Personal fouls"),
];

const PLAYER_COLS: Col[] = [
  GP,
  MIN,
  stat("pts", "PTS", "Points"),
  ...SHOOTING,
  stat("pm", "+/-", "Plus-minus: the score while on the court", { format: signed }),
];

const TEAM_COLS: Col[] = [
  GP,
  { key: "w", label: "W", title: "Wins", value: (l) => l.wins ?? 0, format: (v) => String(v) },
  { key: "l", label: "L", title: "Losses", value: (l) => l.losses ?? 0, format: (v) => String(v), lowerIsBetter: true },
  {
    key: "win_pct",
    label: "WIN%",
    title: "Winning percentage",
    value: (l) => ((l.wins ?? 0) + (l.losses ?? 0) > 0 ? (l.wins ?? 0) / ((l.wins ?? 0) + (l.losses ?? 0)) : null),
    format: (v) => (v >= 1 ? "1.000" : v.toFixed(3).replace(/^0/, "")),
  },
  stat("pts", "PTS", "Points scored"),
  {
    key: "opp",
    label: "OPP",
    title: "Points allowed",
    value: (l, mode) => (mode === "tot" ? l.opp ?? 0 : l.gp > 0 ? (l.opp ?? 0) / l.gp : null),
    format: counting,
    lowerIsBetter: true,
  },
  stat("pm", "+/-", "Point differential", { format: signed }),
  ...SHOOTING,
];

const GLOSSARY: [string, string][] = [
  ["GP", "Games played"],
  ["MIN", "Minutes"],
  ["PTS", "Points"],
  ["FGM / FGA / FG%", "Field goals made, attempted, and the percentage made"],
  ["3PM / 3PA / 3P%", "3-pointers made, attempted, and the percentage made"],
  ["FTM / FTA / FT%", "Free throws made, attempted, and the percentage made"],
  ["OREB / DREB / REB", "Offensive, defensive and total rebounds"],
  ["AST", "Assists"],
  ["STL", "Steals"],
  ["BLK", "Blocks"],
  ["TOV", "Turnovers"],
  ["PF", "Personal fouls"],
  ["+/-", "Plus-minus: points scored minus points allowed (for a player, while on the court)"],
  ["W / L / WIN%", "Wins, losses and the share of games won"],
  ["OPP", "Points allowed"],
  ["ORTG / DRTG / NET", "Points scored and allowed per 100 possessions, and the difference"],
  ["Per 40 minutes", "A player's numbers scaled to a full 40-minute game"],
  ["Qualified", "Played at least half as many games as the most anyone has; percentages also need enough attempts a game (4 shots, 3 threes, 2 free throws)"],
];

// ── Small pieces ─────────────────────────────────────────────────────────────

function LeagueMark({ league, size = 28 }: { league: Pick<StatsLeague, "logoUrl">; size?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-1 ring-black/5" style={{ height: size, width: size }}>
      {league.logoUrl ? <img src={league.logoUrl} alt="" className="h-full w-full object-contain p-0.5" /> : <Trophy className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />}
    </span>
  );
}

/** A labelled dropdown, NBA style: the label small on top, the choice under it. A native select, so iOS shows its wheel. */
function FilterSelect({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const current = options.find((o) => o.value === value)?.label ?? options[0]?.label ?? "";
  return (
    <label className="relative flex min-h-[52px] min-w-0 flex-col justify-center rounded-xl border border-[color:var(--ch-border-strong)] px-3 py-1.5 focus-within:border-orange-500">
      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-muted)]">{label}</span>
      <span className="flex items-center gap-1 text-[14px] font-semibold leading-tight text-[color:var(--ch-text)]">
        <span className="min-w-0 flex-1 break-words">{current}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        disabled={options.length < 2}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

function Pager({ page, pages, rows, onPage, note }: { page: number; pages: number; rows: number; onPage: (p: number) => void; note?: ReactNode }) {
  const arrow = "h-9 w-9 grid place-items-center rounded-full border border-[color:var(--ch-border-strong)] text-[color:var(--ch-text)] disabled:opacity-30";
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-[12px] leading-snug text-[color:var(--ch-muted)]">
        <span className="font-semibold text-[color:var(--ch-text-2)]">{rows} {rows === 1 ? "row" : "rows"}</span>
        {pages > 1 && <> · Page {page} of {pages}</>}
        {note}
      </p>
      {pages > 1 && (
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className={arrow} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <label className="relative">
            <span className="sr-only">Page</span>
            <select
              value={page}
              onChange={(e) => onPage(Number(e.target.value))}
              className="h-9 appearance-none rounded-full border border-[color:var(--ch-border-strong)] bg-transparent pl-3 pr-7 text-[13px] font-semibold tabular-nums text-[color:var(--ch-text)]"
            >
              {Array.from({ length: pages }, (_, i) => (
                <option key={i + 1} value={i + 1}>{i + 1}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--ch-muted)]" aria-hidden="true" />
          </label>
          <button type="button" className={arrow} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

const thBase = "border-b border-[color:var(--ch-border-strong)] py-2 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap";
const stickyCell = "sticky left-0 z-[1] bg-[color:var(--ch-bg)] border-r border-[color:var(--ch-border-strong)]";

function Empty({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 py-14 text-center">
      <p className="font-semibold text-[color:var(--ch-text)]">{title}</p>
      {detail && <p className="max-w-[18rem] text-sm text-[color:var(--ch-text-2)]">{detail}</p>}
    </div>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────

export default function StatsPage() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const [lastSearch, setLastSearch] = useStoredState("sa_stats_last_search", "", "session");
  useEffect(() => {
    if (search) setLastSearch(search);
  }, [search, setLastSearch]);
  const params = new URLSearchParams(search || lastSearch);
  const view: View = params.get("view") === "teams" ? "teams" : params.get("view") === "lineups" ? "lineups" : "players";
  const mode: Mode = params.get("mode") === "tot" ? "tot" : params.get("mode") === "p40" && view === "players" ? "p40" : "pg";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const showAll = params.get("q") === "all";
  const teamParam = params.get("team") || "";

  const [leaguePicker, setLeaguePicker] = useState(false);
  const [glossary, setGlossary] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);

  const { data: catalogue, isLoading: catalogueLoading, isError: catalogueError } = useStatsCatalogue();
  const { user, isLoading: authLoading } = useAuth();
  const { data: follows = [], isFetched: followsFetched } = useFollows();
  const my = useMyGames();

  // Your leagues first: the ones you follow, then the leagues of teams you follow.
  const leagues = catalogue?.leagues ?? [];
  const mineKeys = useMemo(() => {
    if (!catalogue) return [] as string[];
    const keys = [
      ...follows.filter((f) => f.kind === "league").map((f) => f.key),
      ...follows.filter((f) => f.kind === "team" && f.league_id).map((f) => catalogue.keyOfCompetition(f.league_id!)),
    ].filter((k): k is string => !!k && catalogue.leagues.some((l) => l.key === k));
    return Array.from(new Set(keys));
  }, [catalogue, follows]);
  const mineLeagues = mineKeys.map((k) => leagues.find((l) => l.key === k)!);
  const otherLeagues = leagues.filter((l) => !mineKeys.includes(l.key));
  const prefsReady = !authLoading && (!user || followsFetched);

  const league = leagues.find((l) => l.key === params.get("league")) ?? (prefsReady ? mineLeagues[0] ?? otherLeagues[0] : undefined);
  const season = league?.seasons.find((s) => s.key === params.get("season")) ?? league?.seasons[0];
  const competition: StatsCompetition | null = season?.competitions.find((c) => c.id === params.get("comp")) ?? season?.competitions[0] ?? null;

  const cols = view === "teams" ? TEAM_COLS : PLAYER_COLS;
  const sortKey = cols.some((c) => c.key === params.get("sort")) ? params.get("sort")! : "pts";
  const sortCol = cols.find((c) => c.key === sortKey)!;
  const ascending = params.get("dir") === "asc" ? true : params.get("dir") === "desc" ? false : !!sortCol.lowerIsBetter;

  /** Change the URL: a new league starts its own season, a new season its own competition, and any change goes back to page 1. */
  const go = (next: Record<string, string | null>) => {
    const q = new URLSearchParams(params);
    const reset = (...keys: string[]) => keys.forEach((k) => q.delete(k));
    if ("league" in next) reset("season", "comp", "team");
    if ("season" in next) reset("comp", "team");
    if ("comp" in next) reset("team");
    if ("view" in next) reset("sort", "dir", "team", "mode");
    if ("sort" in next) reset("dir");
    if (!("page" in next)) reset("page");
    for (const [k, v] of Object.entries(next)) {
      if (v == null || v === "") q.delete(k);
      else q.set(k, v);
    }
    if (q.get("view") === "players") q.delete("view");
    if (q.get("page") === "1") q.delete("page");
    const s = q.toString();
    setLastSearch(s);
    setLocation(s ? `/stats?${s}` : "/stats", { replace: true });
  };

  const tabs: { id: View; label: string }[] = [
    { id: "players", label: "Players" },
    { id: "teams", label: "Teams" },
    { id: "lineups", label: "Lineups" },
  ];

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Stats | Swish Assistant</title>
      </Helmet>
      <SiteHeader />

      <main className={`max-w-5xl padw:max-w-6xl mx-auto px-4 pad:px-6 ${isNativeApp ? "pt-1" : "pt-5"} pb-28 flex flex-col gap-4`}>
        <div className="clear-clock [--edge:16px] flex items-end justify-between gap-3">
          <h1 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.6rem] text-[color:var(--ch-text)]">Stats</h1>
          <button
            type="button"
            onClick={() => setGlossary(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[color:var(--ch-border-strong)] px-3 text-[12px] font-semibold text-[color:var(--ch-text-2)]"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Glossary
          </button>
        </div>

        <div className="clear-clock-sm [--edge:16px] flex border-b border-[color:var(--ch-border)]" role="tablist" aria-label="Stats for">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={view === t.id}
              onClick={() => view !== t.id && go({ view: t.id })}
              className={`relative flex-1 pb-2.5 pt-1 text-[15px] font-semibold transition-colors ${
                view === t.id ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"
              }`}
            >
              {t.label}
              {view === t.id && <span className="absolute inset-x-6 -bottom-px h-[3px] rounded-full bg-orange-500" aria-hidden="true" />}
            </button>
          ))}
        </div>

        {/* On an iPad the league and filters share rows instead of each running the full width. */}
        <div className="flex flex-col gap-4 pad:grid pad:grid-cols-6 pad:gap-2.5 pad:[&>button]:col-span-2 padw:grid-cols-[1.6fr_1fr_1fr_1fr_1fr] padw:[&>button]:col-span-1">
        {/* League: we host several, so it comes first, opening on yours. */}
        <button
          type="button"
          onClick={() => setLeaguePicker(true)}
          disabled={!league}
          className="flex min-h-[56px] items-center gap-3 rounded-xl border border-[color:var(--ch-border-strong)] px-3 py-2 text-left"
        >
          {league ? <LeagueMark league={league} size={34} /> : <span className="ch-skel h-[34px] w-[34px] rounded-full" />}
          <span className="min-w-0 flex-1">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-muted)]">League</span>
            <span className="flex items-center gap-2 text-[15px] font-bold leading-tight text-[color:var(--ch-text)]">
              {league ? league.label : catalogueError ? "Leagues couldn't load" : "Loading leagues…"}
              {league && mineKeys.includes(league.key) && <Star className="h-3.5 w-3.5 shrink-0 fill-orange-500 text-orange-500" aria-label="You follow this league" />}
            </span>
          </span>
          <ChevronDown className="h-5 w-5 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
        </button>

        {league && season && competition && (
          <div className="grid grid-cols-2 gap-2.5 pad:contents pad:[&>:nth-child(-n+2)]:col-span-2 pad:[&>:nth-child(n+3)]:col-span-3 padw:[&>*]:!col-span-1">
            <FilterSelect
              label="Season"
              value={season.key}
              options={league.seasons.map((s) => ({ value: s.key, label: s.key }))}
              onChange={(v) => go({ season: v })}
            />
            <FilterSelect
              label={season.competitions.every((c) => /^(\d{1,2}\s*[U+]|U\s*\d{1,2})$/i.test(c.label)) ? "Age group" : "Season type"}
              value={competition.id}
              options={season.competitions.map((c) => ({ value: c.id, label: c.label }))}
              onChange={(v) => go({ comp: v })}
            />
            {view !== "lineups" && (
              <>
                <FilterSelect
                  label="Per mode"
                  value={mode}
                  options={view === "players" ? MODES : MODES.filter((m) => m.value !== "p40")}
                  onChange={(v) => go({ mode: v === "pg" ? null : v })}
                />
                <FilterSelect
                  label="Stat category"
                  value={sortKey}
                  options={cols.map((c) => ({ value: c.key, label: c.label }))}
                  onChange={(v) => go({ sort: v })}
                />
              </>
            )}
          </div>
        )}
        </div>

        {!league && !catalogueLoading && !catalogueError && prefsReady && <Empty title="No stats yet" />}
        {(catalogueLoading || (!league && !prefsReady)) && <SwishLoader size="lg" label="Loading stats" className="min-h-[40dvh]" />}

        {competition && view === "players" && (
          <PlayersTable
            competition={competition}
            heading={`${league!.label} ${season!.key} · ${competition.label}`}
            mode={mode}
            sortCol={sortCol}
            ascending={ascending}
            page={page}
            showAll={showAll}
            team={teamParam}
            moreFilters={moreFilters || showAll || !!teamParam}
            onMoreFilters={() => setMoreFilters((v) => !v)}
            isMyTeam={my.isMyTeam}
            followedPlayerIds={new Set(follows.filter((f) => f.kind === "player").flatMap((f) => f.player_ids ?? []))}
            go={go}
          />
        )}
        {competition && view === "teams" && (
          <TeamsTable competition={competition} mode={mode} sortCol={sortCol} ascending={ascending} isMyTeam={my.isMyTeam} go={go} />
        )}
        {competition && view === "lineups" && (
          <LineupsTable competition={competition} team={teamParam} metric={(params.get("sort") as LineupMetric) || "net"} isMyTeam={my.isMyTeam} go={go} />
        )}
      </main>

      <Sheet open={leaguePicker} onOpenChange={setLeaguePicker}>
        <SheetContent side="bottom" className="sa-pro z-[60] rounded-t-2xl border-t border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[75vh] overflow-y-auto">
          <SheetTitle className="text-[15px] font-bold text-[color:var(--ch-text)]">League</SheetTitle>
          {[
            { title: "Following", list: mineLeagues },
            { title: mineLeagues.length > 0 ? "All leagues" : "", list: otherLeagues },
          ].map(({ title, list }) =>
            list.length === 0 ? null : (
              <div key={title || "all"} className="mt-3">
                {title && <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-accent)]">{title}</p>}
                <div className="flex flex-col">
                  {list.map((l) => {
                    const on = l.key === league?.key;
                    return (
                      <button
                        key={l.key}
                        type="button"
                        onClick={() => { go({ league: l.key }); setLeaguePicker(false); }}
                        className="flex items-center gap-3 py-2.5 text-left border-b border-[color:var(--ch-border)] last:border-b-0"
                      >
                        <LeagueMark league={l} size={32} />
                        <span className="min-w-0 flex-1">
                          <span className={`block text-[15px] leading-tight text-[color:var(--ch-text)] ${on ? "font-bold" : "font-medium"}`}>{l.label}</span>
                          <span className="block text-[12px] text-[color:var(--ch-muted)]">
                            {l.seasons[0].key} · {l.seasons.length} {l.seasons.length === 1 ? "season" : "seasons"}
                          </span>
                        </span>
                        {on && <Check className="h-4 w-4 shrink-0 text-[color:var(--ch-accent)]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ),
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={glossary} onOpenChange={setGlossary}>
        <SheetContent side="bottom" className="sa-pro z-[60] rounded-t-2xl border-t border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[75vh] overflow-y-auto">
          <SheetTitle className="text-[15px] font-bold text-[color:var(--ch-text)]">Glossary</SheetTitle>
          <dl className="mt-2">
            {GLOSSARY.map(([term, meaning]) => (
              <div key={term} className="flex gap-3 py-2 border-b border-[color:var(--ch-border)] last:border-b-0">
                <dt className="w-[7.5rem] shrink-0 text-[13px] font-bold text-[color:var(--ch-text)]">{term}</dt>
                <dd className="min-w-0 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{meaning}</dd>
              </div>
            ))}
          </dl>
        </SheetContent>
      </Sheet>
    </div>
  );
}

// ── Tables ───────────────────────────────────────────────────────────────────

type Go = (next: Record<string, string | null>) => void;

/** Sorted, with nothing to show (a percentage with no attempts) always last. */
function sortLines(lines: StatLine[], col: Col, mode: Mode, ascending: boolean) {
  return [...lines].sort((a, b) => {
    const va = col.value(a, mode);
    const vb = col.value(b, mode);
    if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
    return (ascending ? va - vb : vb - va) || b.gp - a.gp || a.name.localeCompare(b.name);
  });
}

function HeaderRow({ first, cols, sortCol, ascending, go }: { first: string; cols: Col[]; sortCol: Col; ascending: boolean; go: Go }) {
  return (
    <tr>
      <th className={`${thBase} ${stickyCell} z-[2] pl-4 pr-2 text-left text-[color:var(--ch-muted)]`}>{first}</th>
      {cols.map((c) => {
        const on = c.key === sortCol.key;
        return (
          <th key={c.key} className={`${thBase} !py-0 text-right ${on ? "bg-orange-500/[0.07] text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>
            <button
              type="button"
              title={c.title}
              onClick={() => go(on ? { sort: c.key, dir: ascending ? "desc" : "asc" } : { sort: c.key })}
              className="w-full px-2 py-2 text-right uppercase"
            >
              {c.label}
              {on && <span aria-hidden="true">{ascending ? " ▲" : " ▼"}</span>}
            </button>
          </th>
        );
      })}
    </tr>
  );
}

function NumberCells({ line, cols, sortCol, mode }: { line: StatLine; cols: Col[]; sortCol: Col; mode: Mode }) {
  return (
    <>
      {cols.map((c) => {
        const v = c.value(line, mode);
        const on = c.key === sortCol.key;
        return (
          <td
            key={c.key}
            className={`tabular-nums border-b border-[color:var(--ch-border)] px-2 py-2 text-right whitespace-nowrap ${
              on ? "bg-orange-500/[0.07] font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text)]"
            }`}
          >
            {v == null ? <span className="text-[color:var(--ch-muted)]">–</span> : c.format(v, mode)}
          </td>
        );
      })}
    </>
  );
}

function PlayersTable({ competition, heading, mode, sortCol, ascending, page, showAll, team, moreFilters, onMoreFilters, isMyTeam, followedPlayerIds, go }: {
  competition: StatsCompetition;
  /** "NBL Division 1 2026-27 · Regular Season", for the player sheet. */
  heading: string;
  mode: Mode;
  sortCol: Col;
  ascending: boolean;
  page: number;
  showAll: boolean;
  team: string;
  moreFilters: boolean;
  onMoreFilters: () => void;
  isMyTeam: (team: string) => boolean;
  followedPlayerIds: Set<string>;
  go: Go;
}) {
  const { data: lines, isLoading, isError } = usePlayerLines(competition);
  // In the app a player's row opens the quick view over the table.
  const [quick, setQuick] = useState<StatLine | null>(null);
  // Find a player by name: searches everyone in the competition, qualified or not.
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [competition.id]);
  const words = foldName(query).split(/\s+/).filter(Boolean);

  const teams = useMemo(() => {
    const byClub = new Map<string, string>();
    for (const l of lines ?? []) if (l.team) byClub.set(clubSlug(l.team), normalizeTeamName(l.team) || l.team);
    return Array.from(byClub.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => Number(isMyTeam(b.label)) - Number(isMyTeam(a.label)) || a.label.localeCompare(b.label));
  }, [lines, isMyTeam]);

  // Leaders, like the official ones: half the most games anyone has played,
  // and for a percentage enough attempts a game too.
  const maxGames = Math.max(0, ...(lines ?? []).map((l) => l.gp));
  const minGames = Math.max(1, Math.ceil(maxGames * 0.5));
  const minAttempts = sortCol.attempts ? Math.max(5, Math.ceil(maxGames * sortCol.attempts.perGame)) : 0;

  const rows = useMemo(() => {
    let list = lines ?? [];
    if (team) list = list.filter((l) => clubSlug(l.team) === team);
    if (!showAll) list = list.filter((l) => l.gp >= minGames && (!sortCol.attempts || l.sums[sortCol.attempts.key] >= minAttempts));
    return sortLines(list, sortCol, mode, ascending);
  }, [lines, team, showAll, minGames, minAttempts, sortCol, mode, ascending]);

  // Matches keep their place on the board above (their rank), or a dash if they don't qualify.
  const searchKey = words.join(" ");
  const matches = useMemo(() => {
    if (!searchKey) return null;
    const terms = searchKey.split(" ");
    let list = (lines ?? []).filter((l) => {
      const hay = foldName(`${l.name} ${normalizeTeamName(l.team) || l.team}`);
      return terms.every((t) => hay.includes(t));
    });
    if (team) list = list.filter((l) => clubSlug(l.team) === team);
    return sortLines(list, sortCol, mode, ascending);
  }, [lines, searchKey, team, sortCol, mode, ascending]);
  const rankOf = useMemo(() => new Map(rows.map((l, i) => [l.key, i + 1])), [rows]);

  const blocks = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, blocks);
  const shown = matches ?? rows.slice(0, current * PAGE_SIZE);

  // In the app, look up the page's team colours ahead of a tap (they're kept
  // once found), so a player's sheet opens in their team's colour.
  // Their headshots, looked up ahead of a tap so the sheet opens with the photo.
  usePrefetchQuickViewPhotos(isNativeApp ? shown.map((l) => l.id).filter((id): id is string => !!id) : []);
  const queryClient = useQueryClient();

  const shownTeams = isNativeApp ? Array.from(new Set(shown.map((l) => l.team).filter(Boolean))).join("|") : "";
  const leagueKey = competition.leagueIds.join(",");
  useEffect(() => {
    if (!shownTeams || !leagueKey) return;
    const [leagueId, ...extra] = leagueKey.split(",");
    let live = true;
    const timer = window.setTimeout(async () => {
      for (const team of shownTeams.split("|")) {
        if (!live) return;
        await extractTeamColors(team, leagueId, extra.length ? extra : undefined).catch(() => null);
      }
    }, 600);
    return () => { live = false; window.clearTimeout(timer); };
  }, [shownTeams, leagueKey]);

  if (isLoading) return <SwishLoader size="lg" label="Loading stats" className="min-h-[40dvh]" />;
  if (isError) return <Empty title="Stats couldn't load" detail="Check your connection and try again." />;

  const qualifierNote = !showAll && (
    <> · Qualified: {minGames}+ games{sortCol.attempts ? `, ${minAttempts}+ ${PLAYER_COLS.find((c) => c.key === sortCol.attempts!.key)?.label ?? ""}` : ""}</>
  );

  return (
    <div className="flex flex-col gap-3">
      <label className="flex h-11 pad:max-w-[420px] items-center gap-2 rounded-xl border border-[color:var(--ch-border-strong)] px-3">
        <Search className="h-4 w-4 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a player or team"
          aria-label="Find a player or team"
          autoCorrect="off"
          autoCapitalize="words"
          enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-[color:var(--ch-text)] placeholder:text-[color:var(--ch-muted)] outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="-mr-1 grid h-7 w-7 place-items-center rounded-full text-[color:var(--ch-muted)]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </label>

      <button type="button" onClick={onMoreFilters} className="-mt-1 inline-flex items-center gap-1.5 self-start text-[13px] font-semibold text-[color:var(--ch-accent)]">
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        {moreFilters ? "Fewer filters" : "More filters"}
      </button>
      {moreFilters && (
        <div className="grid grid-cols-2 gap-2.5">
          <FilterSelect label="Team" value={team} options={[{ value: "", label: "All teams" }, ...teams]} onChange={(v) => go({ team: v })} />
          <FilterSelect
            label="Players"
            value={showAll ? "all" : ""}
            options={[{ value: "", label: "Qualified" }, { value: "all", label: "All players" }]}
            onChange={(v) => go({ q: v })}
          />
        </div>
      )}

      {matches ? (
        <p className="text-[12px] text-[color:var(--ch-muted)]">
          {matches.length === 0 ? "No players match" : `${matches.length} ${matches.length === 1 ? "player" : "players"} found`}
          {matches.some((l) => !rankOf.has(l.key)) && " · – means not qualified for the board"}
        </p>
      ) : (
        <Pager page={1} pages={1} rows={rows.length} onPage={() => {}} note={qualifierNote} />
      )}

      {matches?.length === 0 ? (
        <Empty title="No players match" detail="Check the spelling, or try a different season or competition." />
      ) : !matches && rows.length === 0 ? (
        <Empty title="No players to show" detail={showAll ? undefined : "Nobody qualifies yet. Try All players under More filters."} />
      ) : (
        <div className="-mx-4 overflow-x-auto overscroll-x-contain">
          <table className="min-w-full border-separate border-spacing-0 text-[13px]">
            <thead>
              <HeaderRow first="Player" cols={PLAYER_COLS} sortCol={sortCol} ascending={ascending} go={go} />
            </thead>
            <tbody>
              {shown.map((l, i) => {
                const href = playerPath({ slug: l.slug, id: l.id, name: l.name });
                const starred = (!!l.id && followedPlayerIds.has(l.id)) || isMyTeam(l.team);
                return (
                  <tr
                    key={l.key}
                    onPointerDown={isNativeApp ? () => warmQuickViewPhoto(queryClient, l.id) : undefined}
                    onClick={isNativeApp ? () => setQuick(l) : undefined}
                  >
                    <td className={`${stickyCell} border-b border-b-[color:var(--ch-border)] py-2 pl-4 pr-2`}>
                      <div className="flex w-[150px] items-start gap-2">
                        <span className="w-6 shrink-0 pt-px text-right text-[12px] text-[color:var(--ch-muted)]">{matches ? rankOf.get(l.key) ?? "–" : i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-1">
                            {isNativeApp ? (
                              <button type="button" className="break-words text-left font-semibold leading-tight text-[color:var(--ch-text)]">{l.name}</button>
                            ) : href ? (
                              <Link href={href} className="break-words font-semibold leading-tight text-[color:var(--ch-text)]">{l.name}</Link>
                            ) : (
                              <span className="break-words font-semibold leading-tight text-[color:var(--ch-text)]">{l.name}</span>
                            )}
                            {starred && <Star className="mt-0.5 h-3 w-3 shrink-0 fill-orange-500 text-orange-500" aria-label="Yours" />}
                          </span>
                          <span className="block break-words text-[11px] leading-tight text-[color:var(--ch-muted)]">{normalizeTeamName(l.team) || l.team}</span>
                        </span>
                      </div>
                    </td>
                    <NumberCells line={l} cols={PLAYER_COLS} sortCol={sortCol} mode={mode} />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!matches && current < blocks && (
        <button
          type="button"
          onClick={() => go({ page: String(current + 1) })}
          className="mx-auto mt-1 h-10 rounded-full border border-[color:var(--ch-border-strong)] px-5 text-[13px] font-semibold text-[color:var(--ch-text)]"
        >
          Show {Math.min(PAGE_SIZE, rows.length - shown.length)} more
          <span className="font-normal text-[color:var(--ch-muted)]"> · {shown.length} of {rows.length}</span>
        </button>
      )}

      {isNativeApp && <StatsQuickView line={quick} competition={competition} heading={heading} onClose={() => setQuick(null)} />}
    </div>
  );
}

/**
 * The player sheet over the Stats tab: their headshot, their numbers in this
 * competition and their career. "Back to stats" closes it on the same table;
 * "Full profile" goes on to their page.
 */
function StatsQuickView({ line, competition, heading, onClose }: {
  line: StatLine | null;
  competition: StatsCompetition;
  heading: string;
  onClose: () => void;
}) {
  const [, navigate] = useLocation();
  // Held while the sheet slides away, so its colour doesn't drop mid-close.
  const [held, setHeld] = useState<StatLine | null>(line);
  useEffect(() => { if (line) setHeld(line); }, [line]);

  const [leagueId, ...extraLeagueIds] = competition.leagueIds;
  const brand = useTeamBranding({
    teamName: held?.team ?? "",
    leagueId: leagueId ?? "",
    extraLeagueIds: extraLeagueIds.length ? extraLeagueIds : undefined,
    enabled: !!held?.team && !!leagueId,
  });
  const fill = ensureContrast(brand.colors?.primary || "#334155", "#ffffff", 3);

  const player = useMemo<QuickViewPlayer | null>(() => line ? {
    playerId: line.id,
    name: line.name,
    team: line.team,
    side: "home",
    line: null,
    summary: { label: competition.label, heading, leagueIds: competition.leagueIds, gp: line.gp, min: line.min, sums: line.sums },
  } : null, [line, competition, heading]);

  const href = held ? playerPath({ slug: held.slug, id: held.id, name: held.name }) : null;
  return (
    <PlayerQuickView
      player={player}
      game={null}
      fills={{ home: fill, away: fill }}
      onClose={onClose}
      backLabel="Back to stats"
      onOpenProfile={href ? () => { onClose(); window.setTimeout(() => navigate(href), 260); } : null}
    />
  );
}

function TeamsTable({ competition, mode, sortCol, ascending, isMyTeam, go }: {
  competition: StatsCompetition;
  mode: Mode;
  sortCol: Col;
  ascending: boolean;
  isMyTeam: (team: string) => boolean;
  go: Go;
}) {
  const { data: lines, isLoading, isError } = useTeamLines(competition);
  const rows = useMemo(() => sortLines(lines ?? [], sortCol, mode, ascending), [lines, sortCol, mode, ascending]);

  if (isLoading) return <SwishLoader size="lg" label="Loading stats" className="min-h-[40dvh]" />;
  if (isError) return <Empty title="Stats couldn't load" detail="Check your connection and try again." />;
  if (rows.length === 0) return <Empty title="No team stats yet" />;

  return (
    <div className="flex flex-col gap-3">
      <Pager page={1} pages={1} rows={rows.length} onPage={() => {}} />
      <div className="-mx-4 overflow-x-auto overscroll-x-contain">
        <table className="min-w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <HeaderRow first="Team" cols={TEAM_COLS} sortCol={sortCol} ascending={ascending} go={go} />
          </thead>
          <tbody>
            {rows.map((l, i) => {
              const href = teamPath(l.name, competition.slug);
              const name = normalizeTeamName(l.name) || l.name;
              return (
                <tr key={l.key}>
                  <td className={`${stickyCell} border-b border-b-[color:var(--ch-border)] py-2 pl-4 pr-2`}>
                    <div className="flex w-[160px] items-center gap-2">
                      <span className="w-5 shrink-0 text-right text-[12px] text-[color:var(--ch-muted)]">{i + 1}</span>
                      <TeamLogo teamName={l.name} leagueId={competition.leagueIds[0]} size="xs" />
                      <span className="flex min-w-0 flex-1 items-start gap-1">
                        {href ? (
                          <Link href={href} className="break-words font-semibold leading-tight text-[color:var(--ch-text)]">{name}</Link>
                        ) : (
                          <span className="break-words font-semibold leading-tight text-[color:var(--ch-text)]">{name}</span>
                        )}
                        {isMyTeam(l.name) && <Star className="mt-0.5 h-3 w-3 shrink-0 fill-orange-500 text-orange-500" aria-label="Your team" />}
                      </span>
                    </div>
                  </td>
                  <NumberCells line={l} cols={TEAM_COLS} sortCol={sortCol} mode={mode} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function LineupsTable({ competition, team, metric, isMyTeam, go }: {
  competition: StatsCompetition;
  team: string;
  metric: LineupMetric;
  isMyTeam: (team: string) => boolean;
  go: Go;
}) {
  const sort = LINEUP_SORTS.some((s) => s.value === metric) ? metric : "net";
  // Opens on your team when it has lineups; the service picks one otherwise.
  const { data: first } = useLineups(competition.slug, "", sort);
  const mineId = !team ? first?.teams.find((t) => isMyTeam(t.name))?.team_id ?? "" : "";
  const teamId = team || mineId;
  const { data, isLoading, isError } = useLineups(competition.slug, teamId, sort);

  const teams = (data?.teams ?? first?.teams ?? [])
    .map((t) => ({ value: t.team_id, label: normalizeTeamName(t.name) || t.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const selected = data?.team?.team_id ?? teamId;
  // Minutes and points as whole numbers, ratings to one place, so a column lines up.
  const fmt = (v: number | null, signedValue = false, places = 0) =>
    v == null ? "–" : `${signedValue && v > 0 ? "+" : ""}${v.toFixed(places)}`;

  const cols: { key: string; label: string; title: string; value: (u: NonNullable<typeof data>["units"][number]) => string }[] = [
    { key: "minutes", label: "MIN", title: "Minutes together", value: (u) => fmt(u.minutes) },
    { key: "games", label: "GP", title: "Games they played together in", value: (u) => String(u.games) },
    { key: "plusminus", label: "+/-", title: "Points scored minus allowed together", value: (u) => fmt(u.plusMinus, true) },
    { key: "ortg", label: "ORTG", title: "Points scored per 100 possessions", value: (u) => fmt(u.ortg, false, 1) },
    { key: "drtg", label: "DRTG", title: "Points allowed per 100 possessions", value: (u) => fmt(u.drtg, false, 1) },
    { key: "net", label: "NET", title: "Net rating", value: (u) => fmt(u.net, true, 1) },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5">
        <FilterSelect label="Team" value={selected} options={teams.length ? teams : [{ value: "", label: data?.team?.name ?? (isLoading ? "Loading…" : "—") }]} onChange={(v) => go({ team: v })} />
        <FilterSelect label="Sort by" value={sort} options={LINEUP_SORTS} onChange={(v) => go({ sort: v })} />
      </div>

      {isLoading ? (
        <SwishLoader size="lg" label="Loading stats" className="min-h-[40dvh]" />
      ) : isError ? (
        <Empty title="Lineups couldn't load" detail="Check your connection and try again." />
      ) : !data || data.units.length === 0 ? (
        <Empty title="No lineups yet" detail="Lineups come from play-by-play, and need 8 minutes together to count." />
      ) : (
        <>
          <p className="text-[12px] text-[color:var(--ch-muted)]">
            <span className="font-semibold text-[color:var(--ch-text-2)]">Top {data.units.length} lineups</span> · 8+ minutes together
          </p>
          <div className="-mx-4 overflow-x-auto overscroll-x-contain">
            <table className="min-w-full border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr>
                  <th className={`${thBase} ${stickyCell} z-[2] pl-4 pr-2 text-left text-[color:var(--ch-muted)]`}>Lineup</th>
                  {cols.map((c) => {
                    const on = c.key === sort;
                    return (
                      <th key={c.key} title={c.title} className={`${thBase} px-2 text-right ${on ? "bg-orange-500/[0.07] text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>
                        {c.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.units.map((u) => (
                  <tr key={u.players.map((p) => p.key).join("|")}>
                    <td className={`${stickyCell} border-b border-b-[color:var(--ch-border)] py-2 pl-4 pr-2`}>
                      <div className="flex w-[190px] items-start gap-2">
                        <span className="w-5 shrink-0 pt-px text-right text-[12px] text-[color:var(--ch-muted)]">{u.rank}</span>
                        <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-[color:var(--ch-text)]">
                          {u.players.map((p) => p.name).join(" · ")}
                        </span>
                      </div>
                    </td>
                    {cols.map((c) => (
                      <td
                        key={c.key}
                        className={`tabular-nums border-b border-[color:var(--ch-border)] px-2 py-2 text-right whitespace-nowrap text-[color:var(--ch-text)] ${
                          c.key === sort ? "bg-orange-500/[0.07] font-bold" : ""
                        }`}
                      >
                        {c.value(u)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
