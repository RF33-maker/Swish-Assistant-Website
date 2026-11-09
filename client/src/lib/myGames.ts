import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow } from "@/lib/leagueKeys";
import { clubSlug, isSameTeam } from "@shared/teamIdentity";

/**
 * Which games are "yours" in the app: any game in a league you follow, or one
 * played by a team you follow or the team on your approved player claim.
 * A game's competition id is mapped to the same league key a follow stores.
 */

interface GameLike { league_id: string; home_team: string; away_team: string }

function useLeagueKeyOf() {
  return useQuery({
    queryKey: ["league-key-of"],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const [{ data: comps }, { data: brands }] = await Promise.all([
        supabase.from("competitions").select(COMP_COLUMNS),
        supabase.from("leagues").select(BRAND_COLUMNS),
      ]);
      const lk = leagueKeys((comps ?? []) as LeagueCompRow[], (brands ?? []) as LeagueBrandRow[]);
      return (leagueId: string) => lk.keyOf(lk.compById.get(leagueId));
    },
  });
}

export function useMyGames() {
  const { user } = useAuth();
  const { data: follows = [], isFetched } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const { data: keyOf } = useLeagueKeyOf();

  const leagueKeys = new Set(follows.filter((f) => f.kind === "league").map((f) => f.key));
  const teams = follows.filter((f) => f.kind === "team");
  const mine = claim?.status === "approved" ? claim.team_name : null;
  const hasFollows = leagueKeys.size > 0 || teams.length > 0 || !!mine;

  const isMyTeam = (t: string) =>
    (!!mine && isSameTeam(t, mine)) || teams.some((f) => t === f.label || clubSlug(t) === f.key || isSameTeam(t, f.label));
  const isMine = (g: GameLike) => {
    if (isMyTeam(g.home_team) || isMyTeam(g.away_team)) return true;
    const key = keyOf?.(g.league_id);
    return !!key && leagueKeys.has(key);
  };

  return { ready: !!user && isFetched && !!keyOf, hasFollows, isMine, isMyTeam };
}
