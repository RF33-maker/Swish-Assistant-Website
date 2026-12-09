import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";

/**
 * Pick'em (supabase/migrations/20261211_pickem.sql): pick the winner of each
 * game in the leagues you follow, week by week. A pick can change until
 * tip-off; the database holds the lock. You see only your own picks, the
 * crowd as totals, and the table as ranks with no names.
 */

export type Side = "home" | "away";

/**
 * When a game really tips off. matchtime holds the UK wall-clock time written
 * as if it were UTC, so 15:00 in summer is 14:00 UTC.
 */
export function tipOffInstant(iso: string): number {
  const d = new Date(iso);
  const asLondon = new Date(d.toLocaleString("en-US", { timeZone: "Europe/London" })).getTime();
  const asUtc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return d.getTime() - (asLondon - asUtc);
}

export const isLocked = (iso: string, now = Date.now()) => tipOffInstant(iso) <= now;

const picksKey = (userId: string | undefined, keys: string[]) => ["pickem-picks", userId, keys.join(",")];

/** Your picks for these games, by game key. */
export function useMyPicks(gameKeys: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: picksKey(user?.id, gameKeys),
    enabled: !!user && gameKeys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.from("pickem_picks").select("game_key, pick").in("game_key", gameKeys);
      if (error) throw error;
      return new Map((data ?? []).map((r) => [r.game_key as string, r.pick as Side]));
    },
  });
}

/** Pick a side, change it, or (side null) take the pick back. */
export function useSetPick(gameKeys: string[]) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = picksKey(user?.id, gameKeys);
  return useMutation({
    mutationFn: async ({ gameKey, side }: { gameKey: string; side: Side | null }) => {
      const { error } = side
        ? await supabase.from("pickem_picks").upsert({ game_key: gameKey, pick: side }, { onConflict: "user_id,game_key" })
        : await supabase.from("pickem_picks").delete().eq("game_key", gameKey);
      if (error) throw error;
    },
    onMutate: async ({ gameKey, side }) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<Map<string, Side>>(key);
      const next = new Map(before ?? []);
      if (side) next.set(gameKey, side);
      else next.delete(gameKey);
      qc.setQueryData(key, next);
      return { before };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx?.before),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["pickem-split"] });
    },
  });
}

/** How many picked each side, for games you've picked or that have started. */
export function useSplit(gameKeys: string[], picksVersion: string) {
  return useQuery({
    queryKey: ["pickem-split", gameKeys.join(","), picksVersion],
    enabled: gameKeys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pickem_split", { p_game_keys: gameKeys });
      if (error) throw error;
      return new Map(((data ?? []) as Array<{ game_key: string; home: number; away: number }>).map((r) => [r.game_key, r]));
    },
  });
}

export interface TableRow {
  rank: number;
  correct: number;
  settled: number;
  fewer: number;
  pickers: number;
  is_me: boolean;
}

/** The table for a league: a week (from/to) or, without them, the season. */
export function usePickemTable(leagueIds: string[], from?: string, to?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["pickem-table", user?.id, leagueIds.join(","), from ?? "", to ?? ""],
    enabled: leagueIds.length > 0,
    staleTime: 2 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pickem_table", {
        p_league_ids: leagueIds,
        p_from: from ?? null,
        p_to: to ?? null,
      });
      if (error) throw error;
      return (data ?? []) as TableRow[];
    },
  });
}

/** The winning side of a finished game, or null. */
export function winnerOf(g: { home_score: number | null; away_score: number | null }): Side | null {
  if (g.home_score == null || g.away_score == null || g.home_score === g.away_score) return null;
  return g.home_score > g.away_score ? "home" : "away";
}
