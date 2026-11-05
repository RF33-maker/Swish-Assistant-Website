import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { TeamLogo } from "@/components/TeamLogo";
import SectionHeader from "@/components/home/SectionHeader";
import { clubDisplayName, clubSlug, isSameTeam } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";

/**
 * The app's Home: the full table for each league you follow, from this
 * season's results, with your own teams in bold.
 */

interface TableRow { team: string; w: number; l: number; diff: number }
interface LeagueTable { key: string; label: string; pool: string | null; leagueId: string; href: string; rows: TableRow[] }

const isCup = (name: string) => /\b(cup|trophy|shield|plate|play-?offs?|finals?)\b/i.test(name);

/**
 * A game's group, from its pool tag: "A" and "0(Pool A)" are both Pool A,
 * named groups (North, South 1) keep their names. Knockout tags (Playoffs,
 * SF1, Final, 5th Place) and blanks ("0") aren't groups.
 */
function poolOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const inner = (raw.match(/\(([^)]+)\)/)?.[1] ?? raw).trim();
  if (!inner || /^\d+$/.test(inner)) return null;
  if (/play-?offs?|final|semi|quarter|\bsf\d|\bqf\d|place|class|round/i.test(inner)) return null;
  const letter = inner.match(/^(?:pool|group)?\s*([a-z])$/i);
  return letter ? `Pool ${letter[1].toUpperCase()}` : inner;
}

async function loadTables(keys: string[]): Promise<LeagueTable[]> {
  const [{ data: comps }, { data: brands }] = await Promise.all([
    supabase.from("competitions").select(COMP_COLUMNS).eq("is_public", true),
    supabase.from("leagues").select(BRAND_COLUMNS),
  ]);
  const lk = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);
  const all = (comps ?? []) as LeagueCompRow[];

  // Each followed league's competitions, without youth sides or cups.
  const candidates = new Map<string, LeagueCompRow[]>();
  for (const c of all) {
    const key = lk.keyOf(c);
    if (!key || !keys.includes(key) || isYouthCompetition(c) || isCup(c.name)) continue;
    (candidates.get(key) ?? candidates.set(key, []).get(key)!).push(c);
  }
  const ids = Array.from(candidates.values()).flat().map((c) => c.league_id);
  if (!ids.length) return [];

  // The current season is the competition with the latest result.
  const { data: recent } = await supabase
    .from("game_schedule")
    .select("league_id, matchtime")
    .eq("status", "final")
    .in("league_id", ids)
    .order("matchtime", { ascending: false })
    .limit(300);
  const chosen = new Map<string, LeagueCompRow>();
  for (const g of recent ?? []) {
    for (const [key, list] of Array.from(candidates.entries())) {
      if (chosen.has(key)) continue;
      const c = list.find((x) => x.league_id === g.league_id);
      if (c) chosen.set(key, c);
    }
  }
  const leagueIds = Array.from(chosen.values()).map((c) => c.league_id);
  if (!leagueIds.length) return [];

  const [{ data: games }, { data: sides }, { data: pools }] = await Promise.all([
    supabase.from("game_schedule").select("game_key, league_id").eq("status", "final").in("league_id", leagueIds).limit(2000),
    supabase.from("team_stats").select("game_key, name, tot_spoints, league_id").in("league_id", leagueIds).limit(4000),
    supabase.from("v_game_results").select("game_key, pool").in("league_id", leagueIds).not("pool", "is", null).limit(2000),
  ]);
  const finals = new Set((games ?? []).map((g) => g.game_key));
  const poolByGame = new Map<string, string>();
  for (const g of pools ?? []) {
    const pool = poolOf(g.pool);
    if (pool) poolByGame.set(g.game_key, pool);
  }
  const byGame = new Map<string, Array<{ name: string; pts: number; league_id: string }>>();
  for (const s of sides ?? []) {
    if (!finals.has(s.game_key) || s.tot_spoints == null) continue;
    (byGame.get(s.game_key) ?? byGame.set(s.game_key, []).get(s.game_key)!).push({ name: s.name, pts: s.tot_spoints, league_id: s.league_id });
  }

  // A league split into pools (NBL Division One's A and B) gets a table per
  // pool, from that pool's games only; crossover and knockout games are left out.
  const poolsIn = new Map<string, Set<string>>();
  byGame.forEach((pair, gameKey) => {
    const pool = poolByGame.get(gameKey);
    if (pool) (poolsIn.get(pair[0].league_id) ?? poolsIn.set(pair[0].league_id, new Set()).get(pair[0].league_id)!).add(pool);
  });
  const pooled = (leagueId: string) => (poolsIn.get(leagueId)?.size ?? 0) >= 2;

  const tables = new Map<string, Map<string, TableRow>>(); // by `${league_id}|${pool}`
  byGame.forEach((pair, gameKey) => {
    if (pair.length !== 2 || pair[0].pts === pair[1].pts) return;
    const lid = pair[0].league_id;
    const pool = pooled(lid) ? poolByGame.get(gameKey) : "";
    if (pool === undefined) return;
    const tk = `${lid}|${pool}`;
    const table = tables.get(tk) ?? tables.set(tk, new Map()).get(tk)!;
    for (const [me, them] of [[pair[0], pair[1]], [pair[1], pair[0]]]) {
      const key = Array.from(table.keys()).find((k) => isSameTeam(k, me.name)) ?? me.name;
      const row = table.get(key) ?? { team: key, w: 0, l: 0, diff: 0 };
      if (me.pts > them.pts) row.w++; else row.l++;
      row.diff += me.pts - them.pts;
      table.set(key, row);
    }
  });

  const options = new Map(lk.options(Array.from(chosen.values())).map((o) => [o.key, o]));
  return keys.flatMap((key) => {
    const comp = chosen.get(key);
    if (!comp) return [];
    const label = options.get(key)?.label ?? comp.name;
    const groups = pooled(comp.league_id)
      ? Array.from(poolsIn.get(comp.league_id)!).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      : [""];
    return groups.flatMap((pool) => {
      const rows = Array.from(tables.get(`${comp.league_id}|${pool}`)?.values() ?? []);
      if (rows.length < 2) return [];
      rows.sort((a, b) => b.w / (b.w + b.l) - a.w / (a.w + a.l) || b.diff - a.diff || b.w - a.w);
      return [{ key: `${key}|${pool}`, label, pool: pool || null, leagueId: comp.league_id, href: `/competition/${comp.slug}`, rows }];
    });
  });
}

export default function YourLeaguesSection() {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const keys = follows.filter((f) => f.kind === "league").map((f) => f.key);
  const { data: loaded = [] } = useQuery({
    queryKey: ["home-league-tables", keys.join("|")],
    enabled: keys.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: () => loadTables(keys),
  });
  const teams = follows.filter((f) => f.kind === "team");
  const mine = claim?.status === "approved" ? claim.team_name : null;
  const isMine = (t: string) => (!!mine && isSameTeam(t, mine)) || teams.some((f) => clubSlug(t) === f.key || isSameTeam(t, f.label));
  // Within a league, the pool your team plays in comes first.
  const tables = loaded
    .map((t, i) => ({ t, i, yours: t.pool && t.rows.some((r) => isMine(r.team)) ? 0 : 1 }))
    .sort((a, b) => (a.t.label === b.t.label ? a.yours - b.yours : 0) || a.i - b.i)
    .map((x) => x.t);
  if (!user || !tables.length) return null;

  return (
    <section className="max-w-7xl mx-auto w-full px-5 md:px-8 pt-8 pb-2" aria-labelledby="your-leagues-heading">
      <SectionHeader id="your-leagues-heading" eyebrow="Your leagues" title="The table" />
      <div className="mt-3 -mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto scrollbar-hide snap-x snap-mandatory scroll-px-5">
        <div className="flex gap-3 w-max pb-1">
          {tables.map((t) => {
            const line = (r: TableRow, i: number) => (
              <div key={r.team} className={`flex items-center gap-2.5 py-1.5 text-[14px] ${isMine(r.team) ? "-mx-2 px-2 rounded-lg bg-orange-500/10 font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>
                <span className="w-4 text-right text-[12px] tabular-nums text-[color:var(--ch-muted)]">{i + 1}</span>
                <TeamLogo teamName={r.team} leagueId={t.leagueId} size="xs" />
                <span className="flex-1 min-w-0 leading-tight [overflow-wrap:anywhere]">{clubDisplayName(r.team)}</span>
                <span className="w-10 text-right tabular-nums">{r.w}–{r.l}</span>
                <span className="w-9 text-right tabular-nums text-[12px] text-[color:var(--ch-muted)]">{r.diff > 0 ? `+${r.diff}` : r.diff}</span>
              </div>
            );
            return (
              <Link key={t.key} href={t.href} className={`snap-start shrink-0 ${tables.length === 1 ? "w-[calc(100vw-40px)] md:w-[420px]" : "w-[min(340px,calc(100vw-56px))]"} rounded-2xl border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] p-3.5`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-[color:var(--ch-text)]">
                    {t.label}
                    {t.pool && <span className="text-[color:var(--ch-muted)] font-medium"> · {t.pool}</span>}
                  </span>
                  <span className="shrink-0 inline-flex items-center gap-1 text-[12px] font-semibold text-[color:var(--ch-accent)]">
                    League <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-muted)]">
                  <span className="flex-1 pl-[calc(1rem+0.625rem+20px+0.625rem)]">Team</span>
                  <span className="w-10 text-right">W–L</span>
                  <span className="w-9 text-right">+/−</span>
                </div>
                <div className="mt-1">{t.rows.map((r, i) => line(r, i))}</div>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
