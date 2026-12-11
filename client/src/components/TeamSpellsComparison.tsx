import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { normalizeTeamName } from "@/lib/teamUtils";
import { TEAM_STAT_SELECT, toStatLine, type FormGame } from "@shared/teamForm";
import {
  compareSpells,
  currentRun,
  describeRun,
  pairTeamGames,
  resultOf,
  runsOf,
  shiftSentence,
  sliceOf,
  spellBefore,
  type Run,
  type SpellRange,
  type SpellRow,
} from "@shared/teamSpells";
import {
  ChipRow,
  CompareEmpty,
  CompareError,
  CompareHeader,
  CompareLoading,
  ComparePicker,
  CompareRows,
  CopyLinkButton,
  readCompareParam,
  shortTeamName,
  Suggestions,
  writeCompareParams,
  type Suggestion,
} from "@/components/compare/compareUi";

/**
 * One team against itself: a streak (or any run of games) set against the games before it.
 * It opens on the team's current streak against the same number of games before it, and
 * both spells can then be moved game by game for a more specific view.
 */

interface Props {
  leagueId: string;
  allTeams: any[];
  brandColor?: string;
  scopedLeagueIds?: string[];
  preselectTeam?: string | null;
}

type Group = "All" | "Results" | "Shooting" | "Possessions" | "Scoring sources";
const GROUPS: { value: Group; label: string }[] = [
  { value: "All", label: "All" },
  { value: "Results", label: "Results" },
  { value: "Shooting", label: "Shooting" },
  { value: "Possessions", label: "Possessions" },
  { value: "Scoring sources", label: "Scoring" },
];

type Editing = "during" | "before";

async function pagedRows(build: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const shortDate = (raw: string) => {
  const d = new Date(raw);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

const rangeLabel = (games: FormGame[], r: SpellRange) => {
  const a = shortDate(games[r.start]?.date);
  const b = shortDate(games[r.end]?.date);
  return a ? `${a}${b && b !== a ? ` – ${b}` : ""}` : "";
};

/** The spell's record in the round badge, where a player's headshot or a club's crest goes elsewhere. */
const recordBadge = (w: { wins: number; losses: number }) => (
  <span className="ch-num text-lg font-black text-[color:var(--ch-text)] md:text-2xl">
    {w.wins}-{w.losses}
  </span>
);

export function TeamSpellsComparison({ leagueId, allTeams, brandColor, scopedLeagueIds, preselectTeam }: Props) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [dates, setDates] = useState<Map<string, string>>(new Map());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [team, setTeam] = useState<string>("");
  const [search, setSearch] = useState("");
  const [during, setDuring] = useState<SpellRange | null>(null);
  const [before, setBefore] = useState<SpellRange | null>(null);
  const [editing, setEditing] = useState<Editing>("during");
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  const [group, setGroup] = useState<Group>("All");

  const ids = scopedLeagueIds && scopedLeagueIds.length > 0 ? scopedLeagueIds : [leagueId];
  const idsKey = ids.slice().sort().join(",");

  // Every side of every game in the competition, so each game's opponent is to hand, and the dates.
  useEffect(() => {
    if (!ids[0]) return;
    let cancelled = false;
    setRows(null);
    setLoadError(null);
    (async () => {
      try {
        const [stats, schedule] = await Promise.all([
          pagedRows((from, to) => supabase.from("team_stats").select(TEAM_STAT_SELECT).in("league_id", ids).range(from, to)),
          pagedRows((from, to) => supabase.from("game_schedule").select("game_key, matchtime").in("league_id", ids).range(from, to)),
        ]);
        if (cancelled) return;
        setDates(new Map(schedule.filter((s) => s.game_key && s.matchtime).map((s) => [String(s.game_key), String(s.matchtime)])));
        setRows(stats);
      } catch (error) {
        console.error("Error loading team games:", error);
        if (!cancelled) setLoadError("We couldn't load this competition's games. Please try again.");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, reload]);

  const gamesFor = useMemo(() => {
    const cache = new Map<string, FormGame[]>();
    return (teamName: string): FormGame[] => {
      if (!rows || !teamName) return [];
      const norm = normalizeTeamName(teamName);
      let games = cache.get(norm);
      if (!games) {
        games = pairTeamGames(
          rows,
          {
            gameKey: (r) => r.game_key,
            name: (r) => r.name,
            date: (r) => dates.get(r.game_key) || r.created_at || "",
            side: (r) => Number(r.side),
            line: toStatLine,
          },
          (r) => normalizeTeamName(r.name) === norm,
        );
        cache.set(norm, games);
      }
      return games;
    };
  }, [rows, dates]);

  const games = useMemo(() => gamesFor(team), [gamesFor, team]);
  const runs = useMemo(() => runsOf(games, 3), [games]);

  // A new team opens on its current streak (two games or more) against the same number before it;
  // with no streak on, its latest three games against the three before.
  const resetTo = (run: Pick<Run, "start" | "end"> | null, list = games) => {
    const n = list.length;
    const d = run ? { start: run.start, end: run.end } : n >= 2 ? { start: Math.max(1, n - 3), end: n - 1 } : null;
    setDuring(d);
    setBefore(d ? spellBefore(d) : null);
    setPendingStart(null);
    setEditing("during");
  };
  useEffect(() => {
    resetTo(currentRun(games, 2), games);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games]);

  // The team can arrive in the address (?t1=) or from a team's page.
  useEffect(() => {
    const wanted = preselectTeam ?? readCompareParam("t1");
    if (!wanted || team) return;
    const norm = normalizeTeamName(wanted);
    const found = allTeams.find((t) => t.teamName === wanted || normalizeTeamName(t.teamName) === norm);
    if (found) pick(found.teamName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTeams]);

  useEffect(() => {
    writeCompareParams({ section: "comparison", compare: "form", t1: team || null, t2: null, view: null, cat: null });
  }, [team]);
  useEffect(() => () => writeCompareParams({ t1: null }), []);

  const pick = (name: string) => {
    setTeam(name);
    setSearch(shortTeamName(name) || name);
  };

  const options = useMemo(() => {
    const text = search.toLowerCase().trim();
    const selected = (shortTeamName(team) || team).toLowerCase();
    const matches = !text || selected === text ? allTeams : allTeams.filter((t) => t.teamName?.toLowerCase().includes(text));
    return matches.slice(0, 12).map((t) => {
      const run = currentRun(gamesFor(t.teamName), 2);
      return {
        key: String(t.teamName),
        title: shortTeamName(t.teamName) || t.teamName,
        sub: run ? `On a ${describeRun(run)}` : undefined,
      };
    });
  }, [search, team, allTeams, gamesFor]);

  // Teams on a run of three or more right now, longest first: the one-tap starting points.
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!rows) return [];
    return allTeams
      .map((t) => ({ t, run: currentRun(gamesFor(t.teamName), 3) }))
      .filter((x): x is { t: any; run: Run } => !!x.run && x.run.start > 0)
      .sort((a, b) => b.run.length - a.run.length)
      .slice(0, 6)
      .map(({ t, run }) => ({
        label: describeRun(run),
        detail: `${shortTeamName(t.teamName) || t.teamName} · vs the ${Math.min(run.length, run.start)} before`,
        first: t.teamName,
        second: "",
      }));
  }, [rows, allTeams, gamesFor]);

  const cmp = useMemo(
    () => (during && before ? compareSpells(sliceOf(games, before), sliceOf(games, during)) : null),
    [games, during, before],
  );

  // Tapping a game: the first tap starts the spell being edited, the second ends it.
  const tapGame = (i: number) => {
    const set = editing === "during" ? setDuring : setBefore;
    if (pendingStart == null) {
      setPendingStart(i);
      set({ start: i, end: i });
      return;
    }
    const range = { start: Math.min(pendingStart, i), end: Math.max(pendingStart, i) };
    set(range);
    setPendingStart(null);
    // Moving the streak keeps "before" the same length just ahead of it, until "before" is set by hand.
    if (editing === "during") setBefore(spellBefore(range));
  };

  const nudgeBefore = (delta: number) => {
    if (!during) return;
    const len = before ? before.end - before.start + 1 : during.end - during.start + 1;
    const next = Math.max(1, Math.min(during.start, len + delta));
    setBefore(spellBefore(during, next));
  };

  const short = shortTeamName(team) || team;
  const currentStreak = currentRun(games, 2);
  const spellName = during && currentStreak && during.start === currentStreak.start && during.end === currentStreak.end ? "Streak" : "Spell";
  const visibleRows: SpellRow[] = cmp ? cmp.rows.filter((r) => group === "All" || r.group === group) : [];

  return (
    <div className="min-w-0" data-testid="team-spells-comparison">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-[color:var(--ch-text)] md:text-base">Streaks &amp; spells</h2>
          <p className="mt-0.5 text-xs text-[color:var(--ch-text-2)]">A team's run of games against the games before it.</p>
        </div>
        {team && cmp && <CopyLinkButton testId="button-spells-link" />}
      </div>

      <div className="mb-4 max-w-md">
        <ComparePicker
          label="Team"
          search={search}
          onSearch={setSearch}
          options={options}
          onSelect={pick}
          onClear={() => setTeam("")}
          placeholder="Search for a team..."
          testId="spells-team"
        />
      </div>

      {loadError ? (
        <CompareError message={loadError} onRetry={() => setReload((n) => n + 1)} testId="error-spells" />
      ) : !rows ? (
        <CompareLoading />
      ) : !team ? (
        <Suggestions
          intro={suggestions.length ? "Pick a team, or start with a side on a run right now." : "Pick a team to compare its spells."}
          suggestions={suggestions}
          onPick={(s) => pick(s.first)}
        />
      ) : games.length < 2 ? (
        <CompareEmpty title="Not enough games yet">{short} needs at least two completed games to compare.</CompareEmpty>
      ) : (
        <>
          {/* Starting points: the current streak, and any earlier run of three or more */}
          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Streaks">
            {currentStreak && (
              <button
                type="button"
                className="ch-chip inline-flex h-8 items-center px-3 text-xs"
                data-active={during?.start === currentStreak.start && during?.end === currentStreak.end}
                onClick={() => resetTo(currentStreak)}
                data-testid="spells-current"
              >
                Now: {describeRun(currentStreak)}
              </button>
            )}
            {runs
              .filter((r) => !currentStreak || r.start !== currentStreak.start)
              .slice()
              .reverse()
              .map((r) => (
                <button
                  key={`${r.start}-${r.end}`}
                  type="button"
                  className="ch-chip inline-flex h-8 items-center px-3 text-xs"
                  data-active={during?.start === r.start && during?.end === r.end}
                  onClick={() => resetTo(r)}
                >
                  {r.result}
                  {r.length} · {shortDate(games[r.start].date)}
                </button>
              ))}
            <button
              type="button"
              className="ch-chip inline-flex h-8 items-center px-3 text-xs"
              onClick={() => resetTo(null)}
            >
              Last 3 vs 3 before
            </button>
          </div>

          {/* The season, game by game: tap to move either spell */}
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[color:var(--ch-text-2)]">
            <span>Adjust:</span>
            <ChipRow
              label="Spell to move"
              options={[
                { value: "during" as Editing, label: "Spell" },
                { value: "before" as Editing, label: "Before" },
              ]}
              value={editing}
              onChange={(v) => {
                setEditing(v);
                setPendingStart(null);
              }}
              testIdPrefix="spells-edit"
            />
            <span className="text-[color:var(--ch-muted)]">
              {pendingStart != null ? "Now tap the last game." : "Tap the first game, then the last."}
            </span>
            <span className="ml-auto inline-flex items-center gap-1">
              Before:
              <button type="button" className="ch-chip h-7 w-7 justify-center" onClick={() => nudgeBefore(-1)} aria-label="One fewer game before">−</button>
              <span className="ch-num w-5 text-center">{before ? before.end - before.start + 1 : 0}</span>
              <button type="button" className="ch-chip h-7 w-7 justify-center" onClick={() => nudgeBefore(1)} aria-label="One more game before">+</button>
            </span>
          </div>
          <div className="mb-5 flex gap-1 overflow-x-auto pb-2" data-testid="spells-strip">
            {games.map((g, i) => {
              const result = resultOf(g);
              const inDuring = !!during && i >= during.start && i <= during.end;
              const inBefore = !!before && i >= before.start && i <= before.end;
              return (
                <button
                  key={g.gameKey}
                  type="button"
                  onClick={() => tapGame(i)}
                  title={`${shortDate(g.date)} · ${result ?? "T"} ${g.own.pts}–${g.opp.pts} v ${shortTeamName(g.opponent) || g.opponent}`}
                  className="flex w-11 flex-none flex-col items-center rounded-md py-1.5 text-[10px] leading-tight transition"
                  style={{
                    backgroundColor: inDuring ? brandColor || "var(--ch-accent)" : inBefore ? "var(--ch-surface-3)" : "transparent",
                    color: inDuring ? "#fff" : undefined,
                    outline: pendingStart === i ? "2px solid var(--ch-text)" : undefined,
                  }}
                >
                  <span className={`text-xs font-bold ${!inDuring ? (result === "W" ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]") : ""}`}>
                    {result ?? "T"}
                  </span>
                  <span className="ch-num">{g.own.pts}-{g.opp.pts}</span>
                  <span className={inDuring ? "opacity-80" : "text-[color:var(--ch-muted)]"}>{shortDate(g.date).split(" ")[0]}</span>
                </button>
              );
            })}
          </div>

          {cmp && during && before ? (
            <div className="mx-auto max-w-4xl">
              <CompareHeader
                caption={short}
                accent={brandColor}
                left={{ name: "Before", sub: rangeLabel(games, before), games: cmp.before.games, media: recordBadge(cmp.before) }}
                right={{ name: spellName, sub: rangeLabel(games, during), games: cmp.during.games, media: recordBadge(cmp.during) }}
              />

              <div className="mb-5" data-testid="spells-shifts">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[color:var(--ch-muted)]">What changed</p>
                {cmp.shifts.length === 0 ? (
                  <p className="text-sm text-[color:var(--ch-text-2)]">No stat moved far enough between the two spells to stand out.</p>
                ) : (
                  <ul className="space-y-1 text-sm text-[color:var(--ch-text)]">
                    {cmp.shifts.slice(0, 4).map((r) => (
                      <li key={r.key} className="flex gap-2">
                        <span
                          className={r.improved == null ? "text-[color:var(--ch-muted)]" : r.improved ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}
                          aria-hidden
                        >
                          {r.improved == null ? "•" : r.improved ? "▲" : "▼"}
                        </span>
                        <span>{shiftSentence(r)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mb-4">
                <ChipRow label="Stat group" options={GROUPS} value={group} onChange={setGroup} testIdPrefix="spells-group" />
              </div>
              <CompareRows
                rows={visibleRows.map((r) => ({
                  label: r.label,
                  value1: r.beforeText,
                  value2: r.duringText,
                  lowerIsBetter: r.lowerIsBetter,
                }))}
                leftName="Before"
                rightName={spellName}
                accent={brandColor}
              />
            </div>
          ) : (
            <CompareEmpty title="Nothing before this spell">Move the spell later in the season, or pick the games before it by hand.</CompareEmpty>
          )}
        </>
      )}
    </div>
  );
}
