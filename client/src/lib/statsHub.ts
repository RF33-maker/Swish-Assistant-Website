import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, withoutSeason, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { isYouthCompetition } from "@shared/youth";
import { clubSlug } from "@shared/teamIdentity";
import type { LineupMetric, LineupsResponse } from "@/types/lineups";

/**
 * Data for the Stats tab (/stats): which leagues, seasons and competitions
 * have stats to show, then a competition's player and team tables built from
 * its box scores, the same way the league leaders count them (a player
 * counts a game they got on the court or on the stat sheet in, once).
 *
 * A league is what a fan follows (lib/leagueKeys.ts), so the tab can open on
 * yours. Its competitions in a season are the "season types": the league
 * itself, a cup, a trophy, play-offs. A youth league's stops in one age group
 * count as one competition, so each age group has a single table.
 */

export interface StatsCompetition {
  /** The first of its competition ids, so it survives in the URL. */
  id: string;
  /** "Regular Season", "National Cup", "Trophy", "15U". */
  label: string;
  leagueIds: string[];
  /** Its own page's slug, for team links and lineups (the first stop's for an age group). */
  slug: string;
  games: number;
}

export interface StatsSeason {
  key: string;
  order: number;
  competitions: StatsCompetition[];
}

export interface StatsLeague {
  key: string;
  label: string;
  logoUrl: string | null;
  order: number;
  seasons: StatsSeason[];
}

interface CompRow extends LeagueCompRow {
  season: string | null;
  stop: number | null;
  created_at: string | null;
  trending_position: number | null;
}

interface BrandRow extends LeagueBrandRow {
  trending_position: number | null;
}

const num = (v: unknown) => Number(v) || 0;

/** Every row of a query, a page at a time (the API caps a response). */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) return out;
  }
}

/** "BCB Trophy 2026-2027" → "BCB Trophy"; "… D1 FIBA" → "… D1"; "… Division 1 2025" → "… Division 1". */
const cleanName = (name: string) => withoutSeason(name).replace(/\s+FIBA$/i, "").replace(/\s+20\d{2}$/, "").trim() || name;

/**
 * The season a competition belongs to, as "2026-27", "2026" (a summer) or
 * "Season 2", from its season field, name or slug, else the year it was made.
 */
export function seasonOf(c: Pick<CompRow, "season" | "name" | "slug" | "created_at">): { key: string; order: number } {
  const text = `${c.season ?? ""} ${c.name} ${c.slug}`;
  let m = text.match(/\b(20\d{2})\s*[-/–]\s*(?:20)?(\d{2})\b/);
  if (m) return { key: `${m[1]}-${m[2]}`, order: Number(m[1]) + 0.5 };
  m = text.match(/\b(20\d{2})(20\d{2})\b/);
  if (m && Number(m[2]) === Number(m[1]) + 1) return { key: `${m[1]}-${m[2].slice(2)}`, order: Number(m[1]) + 0.5 };
  m = text.match(/\b(\d{2})\s*[-/]\s*(\d{2})\b/);
  if (m && Number(m[2]) === Number(m[1]) + 1) return { key: `20${m[1]}-${m[2]}`, order: 2000 + Number(m[1]) + 0.5 };
  m = text.match(/\b(20\d{2})\b/);
  if (m) return { key: m[1], order: Number(m[1]) };
  m = (c.season ?? "").match(/season\s+(\d{1,2})/i);
  if (m) return { key: `Season ${m[1]}`, order: Number(m[1]) };
  const made = c.created_at ? new Date(c.created_at).getUTCFullYear() : NaN;
  return Number.isFinite(made) ? { key: String(made), order: made } : { key: "Other", order: 0 };
}

/** What sort of competition it is within its season, like the NBA's "season type". */
function typeOf(name: string): string {
  const n = name.toLowerCase();
  if (/national cup/.test(n)) return "National Cup";
  if (/\bcup\b/.test(n)) return "Cup";
  if (/trophy/.test(n)) return "Trophy";
  if (/all[- ]?star/.test(n)) return "All-Star";
  if (/\bfinals?\b|play-?offs?/.test(n)) return "Play-offs";
  return "Regular Season";
}

const TYPE_ORDER = ["Regular Season", "Play-offs", "National Cup", "Cup", "Trophy", "All-Star"];
const ageNumber = (label: string) => Number(label.match(/\d+/)?.[0] ?? 99);

export function useStatsCatalogue() {
  return useQuery({
    queryKey: ["stats-catalogue"],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const [compsRes, brandsRes, teamGames] = await Promise.all([
        supabase.from("competitions").select(`${COMP_COLUMNS}, season, stop, created_at, trending_position`).eq("is_public", true),
        supabase.from("leagues").select(`${BRAND_COLUMNS}, trending_position`),
        // One row per team per competition: enough to know which have games, and how many.
        fetchAll<{ league_id: string; games_played: number | null }>((from, to) =>
          supabase.from("v_team_season_averages").select("league_id, games_played").range(from, to),
        ),
      ]);
      const comps = (compsRes.data ?? []) as CompRow[];
      const brands = (brandsRes.data ?? []) as BrandRow[];
      const lk = leagueKeys(comps, brands);
      const brandBySlug = new Map(brands.map((b) => [b.slug, b]));

      const teamGameCount = new Map<string, number>();
      for (const r of teamGames) teamGameCount.set(r.league_id, (teamGameCount.get(r.league_id) ?? 0) + num(r.games_played));

      // League → season → its competitions with games.
      const byLeague = new Map<string, Map<string, { order: number; rows: CompRow[] }>>();
      for (const c of comps) {
        if (!c.slug || !(teamGameCount.get(c.league_id) ?? 0)) continue;
        const key = lk.keyOf(c);
        if (!key) continue;
        const season = seasonOf(c);
        const seasons = byLeague.get(key) ?? new Map();
        byLeague.set(key, seasons);
        const s = seasons.get(season.key) ?? { order: season.order, rows: [] };
        seasons.set(season.key, s);
        s.rows.push(c);
      }

      const leagues: StatsLeague[] = [];
      byLeague.forEach((seasonMap, key) => {
        const seasons: StatsSeason[] = [];
        seasonMap.forEach(({ order, rows }, seasonKey) => {
          const groups = new Map<string, StatsCompetition>();
          const typed = rows.filter((c) => !(c.age_group && (c.parent_league_id || c.stop != null)));
          const typeCount = new Map<string, number>();
          for (const c of typed) typeCount.set(typeOf(c.name), (typeCount.get(typeOf(c.name)) ?? 0) + 1);
          for (const c of rows) {
            const isStop = !!c.age_group && (!!c.parent_league_id || c.stop != null);
            const type = typeOf(c.name);
            // Two of a kind in one season (two divisions) go by their names instead.
            const label = isStop ? c.age_group!.trim() : (typeCount.get(type) ?? 0) > 1 ? cleanName(c.name) : type;
            const games = Math.round((teamGameCount.get(c.league_id) ?? 0) / 2);
            const g = groups.get(label);
            if (g) {
              g.leagueIds.push(c.league_id);
              g.games += games;
            } else {
              groups.set(label, { id: c.league_id, label, leagueIds: [c.league_id], slug: c.slug, games });
            }
          }
          const competitions = Array.from(groups.values()).sort((a, b) => {
            const ta = TYPE_ORDER.indexOf(a.label);
            const tb = TYPE_ORDER.indexOf(b.label);
            if (ta !== -1 || tb !== -1) return (ta === -1 ? 99 : ta) - (tb === -1 ? 99 : tb);
            return ageNumber(a.label) - ageNumber(b.label) || b.games - a.games || a.label.localeCompare(b.label);
          });
          seasons.push({ key: seasonKey, order, competitions });
        });
        seasons.sort((a, b) => b.order - a.order || b.key.localeCompare(a.key));

        // Named after its brand, else its latest main competition.
        const [type, slug, side] = key.split(":");
        const brand = type === "league" ? brandBySlug.get(slug) : undefined;
        const latest = seasonMap.get(seasons[0].key)!.rows;
        const rep = latest.find((c) => typeOf(c.name) === "Regular Season") ?? latest[0];
        const label = brand && !side ? brand.name : cleanName(rep.name);
        const youth = latest.every((c) => isYouthCompetition(c));
        const trending = brand?.trending_position ?? Math.min(...latest.map((c) => c.trending_position ?? 999));
        leagues.push({
          key,
          label,
          logoUrl: (brand && !side ? brand.logo_url : rep.logo_url) || brand?.logo_url || null,
          order: (youth ? 1000 : 0) + (trending ?? 999),
          seasons,
        });
      });
      // A brand's men's side, then its women's.
      leagues.sort((a, b) => a.order - b.order || Number(a.key.endsWith(":women")) - Number(b.key.endsWith(":women")) || a.label.localeCompare(b.label));

      return { leagues, keyOfCompetition: (leagueId: string) => lk.keyOf(lk.compById.get(leagueId)) };
    },
  });
}

// ── Players ──────────────────────────────────────────────────────────────────

export const PLAYER_STATS = {
  pts: "spoints",
  fgm: "sfieldgoalsmade",
  fga: "sfieldgoalsattempted",
  tpm: "sthreepointersmade",
  tpa: "sthreepointersattempted",
  ftm: "sfreethrowsmade",
  fta: "sfreethrowsattempted",
  oreb: "sreboundsoffensive",
  dreb: "sreboundsdefensive",
  reb: "sreboundstotal",
  ast: "sassists",
  stl: "ssteals",
  blk: "sblocks",
  tov: "sturnovers",
  pf: "sfoulspersonal",
  pm: "splusminuspoints",
} as const;
export type CountKey = keyof typeof PLAYER_STATS;

export interface StatLine {
  key: string;
  /** players.id (a player) or team_id (a team); null when there is none to link. */
  id: string | null;
  name: string;
  slug: string | null;
  team: string;
  gp: number;
  /** Minutes on court, summed. */
  min: number;
  sums: Record<CountKey, number>;
  /** Teams only. */
  wins?: number;
  losses?: number;
  opp?: number;
}

const zero = (): Record<CountKey, number> =>
  Object.fromEntries(Object.keys(PLAYER_STATS).map((k) => [k, 0])) as Record<CountKey, number>;

/** "32:15" → 32.25 minutes. */
const minutesOf = (v: unknown): number => {
  if (typeof v === "number") return v;
  const m = /^(\d+):(\d+)/.exec(String(v ?? ""));
  return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
};

/** "j smith" → "J. Smith", as the leaders do. */
const formatName = (name: string) => {
  const parts = name.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (parts.length > 1 && /^[A-Za-z]$/.test(parts[0])) parts[0] = `${parts[0].toUpperCase()}.`;
  return parts.join(" ");
};
const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

export function usePlayerLines(competition: StatsCompetition | null) {
  return useQuery({
    queryKey: ["stats-players", competition?.leagueIds],
    enabled: !!competition,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<StatLine[]> => {
      const ids = competition!.leagueIds;
      const cols = ["player_id", "full_name", "team_name", "game_key", "sminutes", ...Object.values(PLAYER_STATS)].join(",");
      const rows = await fetchAll<Record<string, any>>((from, to) =>
        supabase.from("player_stats").select(cols).in("league_id", ids).order("id").range(from, to),
      );
      // An age group's stops are separate competitions with their own player
      // records, so there a player is their name and club.
      const merged = ids.length > 1;
      const lines = new Map<string, StatLine & { ids: string[] }>();
      const seen = new Set<string>();
      for (const r of rows) {
        if (!r.player_id) continue;
        const playerGame = `${r.player_id}|${r.game_key}`;
        if (seen.has(playerGame)) continue;
        seen.add(playerGame);
        const min = minutesOf(r.sminutes);
        if (min <= 0 && !Object.values(PLAYER_STATS).some((c) => c !== "splusminuspoints" && num(r[c]) > 0)) continue;
        const team = String(r.team_name || "");
        const key = merged ? `${nameKey(String(r.full_name || ""))}|${clubSlug(team)}` : r.player_id;
        let line = lines.get(key);
        if (!line) {
          line = { key, id: r.player_id, ids: [], name: String(r.full_name || "Unknown"), slug: null, team, gp: 0, min: 0, sums: zero() };
          lines.set(key, line);
        }
        if (!line.ids.includes(r.player_id)) line.ids.push(r.player_id);
        line.gp += 1;
        line.min += min;
        if (team) line.team = team;
        for (const [k, c] of Object.entries(PLAYER_STATS)) line.sums[k as CountKey] += num(r[c]);
      }

      // Names and page links come from the player records.
      const playerIds = Array.from(lines.values()).map((l) => l.id!);
      const info = new Map<string, { slug: string | null; full_name: string | null }>();
      for (let i = 0; i < playerIds.length; i += 150) {
        const { data } = await supabase.from("players").select("id, slug, full_name").in("id", playerIds.slice(i, i + 150));
        for (const p of data ?? []) info.set(p.id, p);
      }
      return Array.from(lines.values()).map(({ ids: _ids, ...line }) => {
        const p = info.get(line.id!);
        return { ...line, name: formatName(p?.full_name || line.name), slug: p?.slug ?? null };
      });
    },
  });
}

// ── Teams ────────────────────────────────────────────────────────────────────

const TEAM_STATS: Record<CountKey, string | null> = {
  pts: "tot_spoints",
  fgm: "tot_sfieldgoalsmade",
  fga: "tot_sfieldgoalsattempted",
  tpm: "tot_sthreepointersmade",
  tpa: "tot_sthreepointersattempted",
  ftm: "tot_sfreethrowsmade",
  fta: "tot_sfreethrowsattempted",
  oreb: "tot_sreboundsoffensive",
  dreb: "tot_sreboundsdefensive",
  reb: "tot_sreboundstotal",
  ast: "tot_sassists",
  stl: "tot_ssteals",
  blk: "tot_sblocks",
  tov: "tot_sturnovers",
  pf: "tot_sfoulspersonal",
  pm: null,
};

export function useTeamLines(competition: StatsCompetition | null) {
  return useQuery({
    queryKey: ["stats-teams", competition?.leagueIds],
    enabled: !!competition,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<StatLine[]> => {
      const ids = competition!.leagueIds;
      const statCols = Object.values(TEAM_STATS).filter((c): c is string => !!c);
      const rows = await fetchAll<Record<string, any>>((from, to) =>
        supabase
          .from("team_stats")
          .select(["team_id", "name", "game_key", "source_type", ...statCols].join(","))
          .in("league_id", ids)
          .order("id")
          .range(from, to),
      );
      const merged = ids.length > 1;
      const teamKey = (r: Record<string, any>) => (merged || !r.team_id ? clubSlug(String(r.name || "")) : String(r.team_id));
      // A forfeit has a token score and no box score, so it isn't counted here.
      const played = rows.filter((r) => r.source_type !== "forfeit" && r.name);
      const byGame = new Map<string, Record<string, any>[]>();
      for (const r of played) byGame.set(r.game_key, [...(byGame.get(r.game_key) ?? []), r]);

      const lines = new Map<string, StatLine>();
      const seen = new Set<string>();
      for (const r of played) {
        const key = teamKey(r);
        if (!key || seen.has(`${key}|${r.game_key}`)) continue;
        seen.add(`${key}|${r.game_key}`);
        let line = lines.get(key);
        if (!line) {
          line = { key, id: r.team_id ?? null, name: String(r.name), slug: null, team: String(r.name), gp: 0, min: 0, sums: zero(), wins: 0, losses: 0, opp: 0 };
          lines.set(key, line);
        }
        line.gp += 1;
        for (const [k, c] of Object.entries(TEAM_STATS)) if (c) line.sums[k as CountKey] += num(r[c]);
        const opponent = (byGame.get(r.game_key) ?? []).find((o) => teamKey(o) !== key);
        if (opponent) {
          const pts = num(r.tot_spoints);
          const opp = num(opponent.tot_spoints);
          line.opp! += opp;
          line.sums.pm += pts - opp;
          if (pts > opp) line.wins! += 1;
          else if (opp > pts) line.losses! += 1;
        }
      }
      return Array.from(lines.values());
    },
  });
}

// ── Lineups ──────────────────────────────────────────────────────────────────

/** A team's best five-player units in a competition, from the site's lineups service. */
export function useLineups(slug: string | null, teamId: string, metric: LineupMetric) {
  return useQuery<LineupsResponse | null>({
    queryKey: ["stats-lineups", slug, teamId, metric],
    enabled: !!slug,
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const params = new URLSearchParams({ metric, limit: "10", minMinutes: "8" });
      if (teamId) params.set("team_id", teamId);
      const res = await fetch(`/api/league/${encodeURIComponent(slug!)}/lineups?${params}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return (await res.json()) as LineupsResponse;
    },
  });
}
