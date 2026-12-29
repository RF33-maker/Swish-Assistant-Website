import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { track } from "@/lib/usage";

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

/**
 * Save your picks in one go when you press Submit. Submitted picks are final
 * (the database refuses changes), so only games without a pick are sent. Games that have tipped off since
 * are left out (the database would refuse them anyway).
 */
export function useSubmitPicks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (changes: Map<string, { side: Side | null; matchTime: string }>) => {
      const open = Array.from(changes.entries()).filter(([, c]) => !isLocked(c.matchTime));
      const upserts = open.filter(([, c]) => c.side).map(([gameKey, c]) => ({ game_key: gameKey, pick: c.side as Side }));
      const removals = open.filter(([, c]) => !c.side).map(([gameKey]) => gameKey);
      if (upserts.length) {
        // Submitted picks are final, so these are always new rows.
        const { error } = await supabase.from("pickem_picks").insert(upserts);
        if (error) throw error;
      }
      if (removals.length) {
        const { error } = await supabase.from("pickem_picks").delete().in("game_key", removals);
        if (error) throw error;
      }
      if (upserts.length) track("picks_made", { where: "pickem", count: upserts.length });
      return { saved: open.length, skipped: changes.size - open.length };
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["pickem-picks"] });
      qc.invalidateQueries({ queryKey: ["pickem-split"] });
      qc.invalidateQueries({ queryKey: ["pickem-table"] });
    },
  });
}

/** How many picked each side, for games you've picked or that have started. */
export function useSplit(gameKeys: string[]) {
  return useQuery({
    queryKey: ["pickem-split", gameKeys.join(",")],
    // Keep the last numbers on screen while new ones load, so rows don't jump.
    placeholderData: (prev) => prev,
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
  /** "First L." from the profile or sign-up name; null if they haven't given one. */
  name: string | null;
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

/** Your profile name: the one the leaderboard (and Home's greeting) uses. */
export function useProfileName() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile-name", user?.id],
    enabled: !!user,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase.from("profiles").select("name").eq("id", user!.id).maybeSingle();
      return (data?.name as string | null) ?? null;
    },
  });
}

export function useSaveProfileName() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { error } = await supabase.from("profiles").upsert({ id: user!.id, name: name.trim() || null, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["profile-name"] });
      qc.invalidateQueries({ queryKey: ["pickem-table"] });
    },
  });
}
