import { supabase } from "@/lib/supabase";
import { seasonOf } from "@/lib/statsHub";

/**
 * The team a player played for in their most recent game: newest season
 * first, then the latest tip-off within it. A player can be on two teams in
 * one season (a BCB club and an SLB club, say), so "the last team seen" isn't
 * enough. Search and the player card both use this, so they agree.
 */
export interface LatestTeam {
  team: string;
  leagueId: string;
  /** The season's sort order, then the tip-off time (ms); for comparing. */
  order: number;
  at: number;
}

export interface TeamGameRow {
  player_id?: string;
  team_name: string | null;
  league_id: string | null;
  game_key: string | null;
}

/** Newer first: season, then tip-off. */
export const newer = (a: LatestTeam | undefined, b: LatestTeam | undefined) =>
  !a ? b : !b ? a : b.order > a.order || (b.order === a.order && b.at > a.at) ? b : a;

/** Tip-off times for these games (UK wall-clock stored as UTC; only compared). */
async function tipOffs(gameKeys: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < gameKeys.length; i += 200) {
    const { data } = await supabase.from("game_schedule").select("game_key, matchtime").in("game_key", gameKeys.slice(i, i + 200));
    for (const g of (data ?? []) as Array<{ game_key: string; matchtime: string | null }>) {
      if (g.matchtime) out.set(g.game_key, new Date(g.matchtime).getTime());
    }
  }
  return out;
}

/** Each competition's season order. */
async function seasonOrders(leagueIds: string[]): Promise<Map<string, number>> {
  if (!leagueIds.length) return new Map();
  const { data } = await supabase.from("competitions").select("league_id, season, name, slug, created_at").in("league_id", leagueIds);
  return new Map((data ?? []).map((c: any) => [String(c.league_id), seasonOf(c).order]));
}

/**
 * Latest team per key (a player id, or anything rows are grouped by), from
 * game rows already loaded. Only the newest season's games are dated.
 */
export async function latestTeams(rows: TeamGameRow[], keyOf: (r: TeamGameRow) => string): Promise<Map<string, LatestTeam>> {
  const usable = rows.filter((r) => r.team_name && r.league_id);
  const orders = await seasonOrders(Array.from(new Set(usable.map((r) => String(r.league_id)))));
  // The newest season for each key, and its games.
  const newest = new Map<string, number>();
  for (const r of usable) {
    const k = keyOf(r), o = orders.get(String(r.league_id)) ?? -1;
    if (o > (newest.get(k) ?? -Infinity)) newest.set(k, o);
  }
  const recent = usable.filter((r) => (orders.get(String(r.league_id)) ?? -1) === newest.get(keyOf(r)));
  const times = await tipOffs(Array.from(new Set(recent.map((r) => r.game_key).filter(Boolean) as string[])));
  const out = new Map<string, LatestTeam>();
  for (const r of recent) {
    const k = keyOf(r);
    const pick: LatestTeam = { team: String(r.team_name), leagueId: String(r.league_id), order: newest.get(k) ?? -1, at: (r.game_key && times.get(r.game_key)) || 0 };
    out.set(k, newer(out.get(k), pick)!);
  }
  return out;
}
