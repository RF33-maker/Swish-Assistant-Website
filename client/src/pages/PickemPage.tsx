import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Check, ChevronLeft, ChevronRight, Lock, X } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { TeamLogo } from "@/components/TeamLogo";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFollows } from "@/lib/follows";
import { useLeagueDirectory } from "@/lib/leagueDirectory";
import { addDays, ukToday, useWeekGames, weekStart, type DayGame } from "@/lib/dayScores";
import { dayLabel, formatTipOff } from "@/lib/scores";
import { normalizeTeamName } from "@/lib/teamUtils";
import { isNativeApp } from "@/lib/nativeApp";
import { isLocked, useMyPicks, usePickemTable, useSubmitPicks, useSplit, useProfileName, useSaveProfileName, winnerOf, type Side, type TableRow } from "@/lib/pickem";
import { isYouthCompetition } from "@shared/youth";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * /pickem — pick the winner of every game this week in the leagues you
 * follow. Each game locks at its own tip-off, so midweek leagues work too.
 * Free, no prizes. Signed out, you can look but not pick.
 */

const shortDate = (key: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));

const weekLabel = (start: string) => {
  const end = addDays(start, 6);
  const [a, b] = [shortDate(start), shortDate(end)];
  // "14–20 Dec", or "28 Dec–3 Jan" across a month.
  return a.split(" ")[1] === b.split(" ")[1] ? `${a.split(" ")[0]}–${b}` : `${a}–${b}`;
};

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

interface Slate {
  key: string;
  label: string;
  leagueIds: string[];
  games: DayGame[];
}

function TeamButton({
  name, leagueId, side, picked, saved, share, locked, result, onPick,
}: {
  name: string;
  leagueId: string;
  side: Side;
  picked: boolean;
  /** Picked and submitted, rather than a change waiting for Submit. */
  saved: boolean;
  share: number | null;
  locked: boolean;
  result: "won" | "lost" | null;
  onPick: () => void;
}) {
  // Picking only changes colours and fades the tick in: nothing in the button
  // changes size, so the row never jumps.
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={picked}
      aria-label={`${normalizeTeamName(name)}${picked ? (saved ? ", your pick" : ", picked, not submitted") : ""}${locked ? ", locked" : ""}`}
      className={`relative flex min-w-0 flex-1 items-center gap-2 rounded-[12px] border px-2.5 py-2 text-left text-[color:var(--ch-text)] transition-[background-color,border-color,transform,opacity] duration-200 ease-out active:scale-[0.97] [-webkit-tap-highlight-color:transparent] ${
        side === "away" ? "flex-row-reverse text-right" : ""
      } ${picked ? "border-orange-500 bg-orange-500/15" : "border-[color:var(--ch-border)] bg-transparent"} ${locked && !picked ? "opacity-60" : "opacity-100"}`}
    >
      <TeamLogo teamName={name} leagueId={leagueId} size="sm" />
      <span className="min-w-0 flex-1">
        <span className={`block text-[14px] leading-tight ${result === "won" ? "font-bold" : "font-semibold"}`}>{normalizeTeamName(name)}</span>
        {/* Always takes its line, so the share appearing doesn't move anything. */}
        <span className="block h-[15px] text-[11px] leading-[15px] text-[color:var(--ch-text-2)] transition-opacity duration-300" style={{ opacity: share != null ? 1 : 0 }}>
          {share != null ? `${share}% picked` : "\u00a0"}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={`absolute -top-1.5 ${side === "home" ? "-right-1.5" : "-left-1.5"} grid h-5 w-5 place-items-center rounded-full bg-orange-500 text-white transition-[opacity,transform] duration-200 ease-out ${
          picked && saved ? "scale-100 opacity-100" : "scale-50 opacity-0"
        }`}
      >
        <Check className="h-3 w-3" strokeWidth={3} />
      </span>
    </button>
  );
}

function GameRow({
  game, pick, savedPick, split, signedIn, onPick,
}: {
  game: DayGame;
  pick: Side | null | undefined;
  savedPick: Side | undefined;
  split: { home: number; away: number } | undefined;
  signedIn: boolean;
  onPick: (side: Side | null) => void;
}) {
  const locked = isLocked(game.match_time) || game.kind !== "upcoming";
  const total = split ? split.home + split.away : 0;
  const share = (side: Side) => (total > 0 && split ? Math.round((100 * split[side]) / total) : null);
  const winner = game.kind === "result" ? winnerOf(game) : null;
  const outcome = pick && winner ? (pick === winner ? "right" : "wrong") : null;

  const tap = (side: Side) => {
    if (!signedIn) return onPick(side); // the page sends you to log in
    if (locked) {
      toast({ title: "This game has started", description: "Picks lock at tip-off." });
      return;
    }
    if (savedPick) {
      toast({ title: "Your pick is in", description: "Submitted picks are final." });
      return;
    }
    onPick(pick === side ? null : side);
  };

  return (
    <div className="flex items-center gap-2 py-2.5 border-b border-[color:var(--ch-border)] last:border-b-0">
      <TeamButton
        name={game.home_team} leagueId={game.league_id} side="home" picked={pick === "home"} saved={savedPick === "home"} share={share("home")}
        locked={locked} result={winner ? (winner === "home" ? "won" : "lost") : null} onPick={() => tap("home")}
      />
      <div className="w-[52px] shrink-0 text-center">
        {game.kind === "upcoming" ? (
          <span className="text-[12px] font-semibold text-[color:var(--ch-text-2)]">{formatTipOff(game.match_time)}</span>
        ) : game.home_score != null && game.away_score != null ? (
          <span className="text-[13px] font-bold tabular-nums text-[color:var(--ch-text)]">{game.home_score}–{game.away_score}</span>
        ) : (
          <span className="text-[12px] font-semibold text-orange-500">Live</span>
        )}
        <span className="mt-0.5 flex h-4 justify-center">
          {outcome === "right" && <Check className="h-4 w-4 text-green-600" aria-label="You got it right" />}
          {outcome === "wrong" && <X className="h-4 w-4 text-red-500" aria-label="You got it wrong" />}
          {!outcome && locked && game.kind === "upcoming" && <Lock className="h-3.5 w-3.5 text-[color:var(--ch-muted)]" aria-label="Locked" />}
        </span>
      </div>
      <TeamButton
        name={game.away_team} leagueId={game.league_id} side="away" picked={pick === "away"} saved={savedPick === "away"} share={share("away")}
        locked={locked} result={winner ? (winner === "away" ? "won" : "lost") : null} onPick={() => tap("away")}
      />
    </div>
  );
}

function TableBlock({ title, rows, empty }: { title: string; rows: TableRow[] | undefined; empty: string }) {
  const me = rows?.find((r) => r.is_me);
  const top = (rows ?? []).filter((r) => r.rank <= 5 || r.is_me);
  return (
    <section className="pt-6">
      <h2 className="text-[15px] font-bold text-[color:var(--ch-text)] pb-2 border-b border-[color:var(--ch-border)]">{title}</h2>
      {!rows?.length ? (
        <p className="py-3 text-[14px] text-[color:var(--ch-text-2)]">{empty}</p>
      ) : (
        <>
          {me && (
            <p className="pt-3 text-[14px] text-[color:var(--ch-text)]">
              You're <span className="font-bold">{ordinal(me.rank)}</span> of {me.pickers} with {me.correct} of {me.settled} right
              {me.pickers > 1 && <span className="text-[color:var(--ch-text-2)]">, ahead of {Math.round((100 * me.fewer) / me.pickers)}% of pickers</span>}.
            </p>
          )}
          <div className="mt-2">
            {top.map((r, i) => (
              <div
                key={`${r.rank}-${i}`}
                className={`flex items-center gap-3 py-2 border-b border-[color:var(--ch-border)] last:border-b-0 text-[14px] ${r.is_me ? "font-bold text-orange-600 dark:text-orange-400" : "text-[color:var(--ch-text)]"}`}
              >
                <span className="w-10 tabular-nums">{ordinal(r.rank)}</span>
                <span className="min-w-0 flex-1">
                  {r.name ?? (r.is_me ? "You" : "Picker")}
                  {r.is_me && r.name && <span className="font-semibold text-[color:var(--ch-text-2)]"> (you)</span>}
                </span>
                <span className="tabular-nums">{r.correct} of {r.settled}</span>
                <span className="w-11 text-right font-bold tabular-nums">{Math.round((100 * r.correct) / r.settled)}%</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Set the name shown for you on the leaderboard (your profile name). */
function LeaderboardName() {
  const { data: name, isFetched } = useProfileName();
  const save = useSaveProfileName();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  if (!isFetched) return null;
  const start = () => { setValue(name ?? ""); setEditing(true); };
  const submit = () => {
    const v = value.trim().replace(/\s+/g, " ");
    if (v.length > 40 || v.includes("@")) {
      toast({ title: "Try a shorter name", description: "Your first and last name works best." });
      return;
    }
    save.mutate(v, {
      onSuccess: () => { setEditing(false); toast({ title: "Name saved" }); },
      onError: () => toast({ title: "Couldn't save your name", description: "Try again in a moment." }),
    });
  };
  return (
    <div className="mt-4 border-y border-[color:var(--ch-border)] py-3">
      {editing ? (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="First and last name"
            autoCapitalize="words"
            className="min-w-0 flex-1 rounded-full border border-[color:var(--ch-border-strong)] bg-transparent px-3.5 py-2 text-[16px] text-[color:var(--ch-text)] outline-none placeholder:text-[color:var(--ch-muted)]"
          />
          <button type="submit" disabled={save.isPending} className="shrink-0 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-80">
            {save.isPending ? "Saving…" : "Save"}
          </button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px] text-[color:var(--ch-text)]">
            {name ? <>You show as <span className="font-bold">{shortName(name)}</span></> : "Add your name to show on the leaderboard."}
          </span>
          <button type="button" onClick={start} className="shrink-0 text-[14px] font-semibold text-orange-500">
            {name ? "Edit" : "Add name"}
          </button>
        </div>
      )}
    </div>
  );
}

/** "Rhys Farrell" → "Rhys F.", as the leaderboard shows it. */
const shortName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
};

export default function PickemPage() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [start, setStart] = useState(() => weekStart(ukToday()));
  const { data: week, isLoading } = useWeekGames(start);
  const { data: directory } = useLeagueDirectory();
  const { data: follows = [] } = useFollows();

  // Group the week's games by league (the same key a follow stores), leaving
  // out youth competitions. Your followed leagues first; if you follow none
  // playing this week, every league, busiest first.
  const { slates, onlyFollowed } = useMemo(() => {
    const byKey = new Map<string, Slate>();
    if (!week || !directory) return { slates: [] as Slate[], onlyFollowed: false };
    for (const g of week.games) {
      const comp = directory.compById.get(g.league_id);
      if (!comp || isYouthCompetition(comp)) continue;
      const key = directory.lk.keyOf(comp);
      if (!key) continue;
      let s = byKey.get(key);
      if (!s) {
        const label = directory.options.find((o) => o.key === key)?.label ?? week.leagues.get(g.league_id)?.name ?? g.league_name;
        s = { key, label, leagueIds: [], games: [] };
        byKey.set(key, s);
      }
      if (!s.leagueIds.includes(g.league_id)) s.leagueIds.push(g.league_id);
      s.games.push(g);
    }
    const followed = new Set(follows.filter((f) => f.kind === "league").map((f) => f.key));
    const all = Array.from(byKey.values()).sort((a, b) => b.games.length - a.games.length);
    const mine = all.filter((s) => followed.has(s.key));
    return mine.length ? { slates: mine, onlyFollowed: true } : { slates: all, onlyFollowed: false };
  }, [week, directory, follows]);

  const [chosen, setChosen] = useState<string | null>(null);
  const slate = slates.find((s) => s.key === chosen) ?? slates[0];
  useEffect(() => {
    if (chosen && !slates.some((s) => s.key === chosen)) setChosen(null);
  }, [slates, chosen]);

  const gameKeys = useMemo(() => (slate?.games ?? []).map((g) => g.game_key), [slate]);
  const { data: picks = new Map<string, Side>() } = useMyPicks(gameKeys);
  const { data: split } = useSplit(gameKeys);
  const submit = useSubmitPicks();

  // Taps change a draft; nothing is saved until Submit, and a submitted pick
  // is final. The draft carries across league tabs and weeks so one Submit
  // saves everything.
  const [draft, setDraft] = useState<Map<string, { side: Side | null; matchTime: string }>>(new Map());
  const pickOf = (key: string): Side | null => {
    const d = draft.get(key);
    return d ? d.side : picks.get(key) ?? null;
  };
  const { data: weekTable } = usePickemTable(slate?.leagueIds ?? [], `${start}T00:00:00Z`, `${addDays(start, 7)}T00:00:00Z`);
  const { data: seasonTable } = usePickemTable(slate?.leagueIds ?? []);

  const open = (slate?.games ?? []).filter((g) => g.kind === "upcoming" && !isLocked(g.match_time));
  const toPick = open.filter((g) => !pickOf(g.game_key)).length;
  const decided = (slate?.games ?? []).filter((g) => picks.has(g.game_key) && g.kind === "result" && winnerOf(g));
  const right = decided.filter((g) => picks.get(g.game_key) === winnerOf(g)).length;

  const byDay = useMemo(() => {
    const days = new Map<string, DayGame[]>();
    for (const g of [...(slate?.games ?? [])].sort((a, b) => a.match_time.localeCompare(b.match_time))) {
      const d = g.match_time.slice(0, 10);
      days.set(d, [...(days.get(d) ?? []), g]);
    }
    return Array.from(days.entries());
  }, [slate]);

  const onPick = (game: DayGame, side: Side | null) => {
    if (!user) {
      navigate("/auth?tab=register");
      return;
    }
    setDraft((prev) => {
      const next = new Map(prev);
      if (side === (picks.get(game.game_key) ?? null)) next.delete(game.game_key);
      else next.set(game.game_key, { side, matchTime: game.match_time });
      return next;
    });
  };

  const changes = draft.size;
  const onSubmit = () => {
    submit.mutate(draft, {
      onSuccess: ({ saved, skipped }) => {
        setDraft(new Map());
        toast({
          title: saved === 1 ? "Pick locked in" : `${saved} picks locked in`,
          description: skipped ? `${skipped} had already tipped off, so ${skipped === 1 ? "it wasn't" : "they weren't"} saved.` : "Good luck. Check the leaderboard after the games.",
        });
      },
      onError: () => toast({ title: "Couldn't save your picks", description: "A game may have just tipped off. Try again." }),
    });
  };

  const [view, setView] = useState<"picks" | "leaderboard">("picks");
  const thisWeek = weekStart(ukToday());
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader />
      <main className={`max-w-2xl mx-auto px-4 ${isNativeApp ? "pt-0" : "pt-5"} pb-28`}>
        <div className="flex items-end justify-between gap-3 pt-2">
          <h1 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.6rem] text-[color:var(--ch-text)]">Pick'em</h1>
          <div className="flex items-center gap-1 text-[14px] font-semibold text-[color:var(--ch-text)]">
            <button type="button" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week" className="p-1.5">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="min-w-[7.5rem] text-center">{start === thisWeek ? "This week" : weekLabel(start)}</span>
            <button type="button" onClick={() => setStart(addDays(start, 7))} aria-label="Next week" className="p-1.5">
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-[14px] text-[color:var(--ch-text-2)]">
          Pick the winner of every game, then submit. Submitted picks are final.
        </p>

        <div role="tablist" aria-label="Pick'em" className="mt-4 grid grid-cols-2 rounded-full border border-[color:var(--ch-border-strong)] p-1">
          {(["picks", "leaderboard"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded-full py-2 text-[14px] font-semibold transition-colors duration-200 ${
                view === v ? "bg-orange-500 text-white" : "text-[color:var(--ch-text)]"
              }`}
            >
              {v === "picks" ? "Your picks" : "Leaderboard"}
            </button>
          ))}
        </div>

        {!user && (
          <div className="mt-4 flex items-center justify-between gap-3 border-y border-[color:var(--ch-border)] py-3">
            <span className="text-[14px] text-[color:var(--ch-text)]">Log in to make your picks and join the table.</span>
            <Link href="/auth?tab=register" className="shrink-0 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
          </div>
        )}

        {slates.length > 1 && (
          <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {slates.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setChosen(s.key)}
                aria-pressed={s.key === slate?.key}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold ${
                  s.key === slate?.key
                    ? "border-orange-500 bg-orange-500 text-white"
                    : "border-[color:var(--ch-border-strong)] text-[color:var(--ch-text)]"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
        {user && !onlyFollowed && slates.length > 0 && (
          <p className="mt-2 text-[12px] text-[color:var(--ch-muted)]">
            None of the leagues you follow play this week, so here's every league. <Link href="/preferences#leagues" className="underline">Follow leagues</Link>
          </p>
        )}

        {isLoading || !directory ? (
          <SwishLoader size="lg" label="Loading this week's games" className="min-h-[40dvh]" />
        ) : !slate ? (
          <p className="py-10 text-center text-[14px] text-[color:var(--ch-text-2)]">No games this week. Try next week.</p>
        ) : view === "leaderboard" ? (
          <>
            {user && <LeaderboardName />}
            <TableBlock
              title={`${slate.label} · ${start === thisWeek ? "this week" : weekLabel(start)}`}
              rows={weekTable}
              empty="Fills in once this week's picked games finish."
            />
            <TableBlock title={`${slate.label} · season`} rows={seasonTable} empty="Starts once the first picked game finishes." />
            <p className="pt-5 text-[12px] text-[color:var(--ch-muted)]">
              One point for each winner you call. Just for fun: no prizes and nothing to pay. Forfeits don't count.
            </p>
          </>
        ) : (
          <>
            <div className="pt-4">
              <div className="text-[17px] font-bold text-[color:var(--ch-text)]">{slate.label}</div>
              <p className="text-[13px] text-[color:var(--ch-text-2)]">
                {decided.length > 0 ? `${right} of ${decided.length} right so far` : `${slate.games.length} games`}
                {user && open.length > 0 && (toPick > 0 ? ` · ${toPick} still to pick` : " · all picked")}
              </p>
            </div>
            {byDay.map(([day, games]) => (
              <section key={day} className="pt-4">
                <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[color:var(--ch-text-2)] pb-1 border-b border-[color:var(--ch-border)]">
                  {dayLabel(day, day === ukToday())}
                </h2>
                {games.map((g) => (
                  <GameRow
                    key={g.game_key}
                    game={g}
                    pick={pickOf(g.game_key)}
                    savedPick={picks.get(g.game_key)}
                    split={split?.get(g.game_key)}
                    signedIn={!!user}
                    onPick={(side) => onPick(g, side)}
                  />
                ))}
              </section>
            ))}

            {user && (changes > 0 || submit.isPending) && (
              <div className="sticky z-30 pt-4" style={{ bottom: "calc(var(--app-tab-bar-height, 0px) + 12px)" }}>
                <button
                  type="button"
                  onClick={onSubmit}
                  disabled={submit.isPending}
                  className="w-full rounded-full bg-orange-500 py-2.5 text-white shadow-lg shadow-black/30 transition-transform duration-150 active:scale-[0.98] disabled:opacity-80"
                >
                  <span className="block text-[15px] font-bold leading-tight">
                    {submit.isPending ? "Saving…" : changes === 1 ? "Submit 1 pick" : `Submit ${changes} picks`}
                  </span>
                  <span className="block text-[11px] leading-tight text-white/85">Picks are final once submitted</span>
                </button>
              </div>
            )}

            <p className="pt-5 text-[12px] text-[color:var(--ch-muted)]">
              Just for fun: no prizes and nothing to pay. Forfeits don't count.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
