import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { isYouthCompetition } from "@shared/youth";

/**
 * The leagues a user can pick on /preferences and /notifications: public,
 * not youth, and playing now (60 days back, 30 ahead), busiest first. Keys
 * are the league follow keys (lib/leagueKeys.ts).
 */

const day = 24 * 60 * 60 * 1000;

export function useLeagueDirectory() {
  return useQuery({
    queryKey: ["league-directory"],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const [{ data: comps }, { data: brands }] = await Promise.all([
        supabase.from("competitions").select(COMP_COLUMNS).eq("is_public", true),
        supabase.from("leagues").select(BRAND_COLUMNS),
      ]);
      const games: Array<{ league_id: string }> = [];
      for (let page = 0; page < 5; page++) {
        const { data } = await supabase
          .from("game_schedule")
          .select("league_id")
          .gte("matchtime", new Date(Date.now() - 60 * day).toISOString())
          .lte("matchtime", new Date(Date.now() + 30 * day).toISOString())
          .order("game_key")
          .range(page * 1000, page * 1000 + 999);
        games.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const gamesByComp = new Map<string, number>();
      for (const g of games) gamesByComp.set(g.league_id, (gamesByComp.get(g.league_id) ?? 0) + 1);

      const all = (comps ?? []) as LeagueCompRow[];
      const lk = leagueKeys(all, (brands ?? []) as LeagueBrandRow[]);
      const active = all.filter((c) => gamesByComp.has(c.league_id) && !isYouthCompetition(c));
      // Busiest leagues first.
      const weight = new Map<string, number>();
      for (const c of active) {
        const k = lk.keyOf(c);
        if (k) weight.set(k, (weight.get(k) ?? 0) + (gamesByComp.get(c.league_id) ?? 0));
      }
      const options = lk.options(active).sort((a, b) => (weight.get(b.key) ?? 0) - (weight.get(a.key) ?? 0));
      // Youth leagues (EABL, WEABL, …) stay out of the public picker; admins can
      // still follow them, e.g. to test alerts on a youth game day.
      const youthActive = all.filter((c) => gamesByComp.has(c.league_id) && isYouthCompetition(c));
      const youthOptions = lk.options(youthActive, { includeYouth: true })
        .filter((o) => !options.some((m) => m.key === o.key))
        .sort((a, b) => a.label.localeCompare(b.label));
      return { lk, active, options, youthOptions, compById: lk.compById };
    },
  });
}

export type LeagueDirectory = NonNullable<ReturnType<typeof useLeagueDirectory>["data"]>;
