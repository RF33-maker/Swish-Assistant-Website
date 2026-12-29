import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { IN_PLAY_HOURS, scheduleSearchTerms, scheduleSideKey, teamFixtures, type ScheduleCompetition, type ScheduleRow, type TeamFixture } from "@shared/teamSchedule";

export interface TeamScheduleData {
  fixtures: TeamFixture[];
  /** The club side the page is about (teamClubKey). */
  sideKey: string;
}

/**
 * Every game a side has coming up, whichever competition it is in.
 * `names` are the club's spellings across competitions, so a fixture filed
 * under another one ("MK Breakers") is still found.
 */
export function useTeamSchedule({ team, names, leagueIds }: { team: string | null | undefined; names: string[]; leagueIds: string[] }) {
  const terms = scheduleSearchTerms([team, ...names]).sort();
  return useQuery<TeamScheduleData>({
    queryKey: ["team-schedule", team, terms.join("|"), leagueIds.join(",")],
    queryFn: async () => {
      // An hour's slack: stored times run an hour ahead of the clock in summer.
      const since = new Date(Date.now() - (IN_PLAY_HOURS + 1) * 3_600_000).toISOString();
      const { data: rows, error } = await supabase
        .from("game_schedule")
        .select("game_key, league_id, hometeam, awayteam, matchtime, status")
        .gte("matchtime", since)
        .not("league_id", "is", null)
        .or(terms.flatMap((t) => [`hometeam.ilike."%${t}%"`, `awayteam.ilike."%${t}%"`]).join(","))
        .order("matchtime", { ascending: true })
        .limit(500);
      if (error) throw error;

      const ids = Array.from(new Set([...(rows || []).map((r) => r.league_id as string), ...leagueIds]));
      const { data: competitions, error: compError } = await supabase
        .from("competitions")
        .select("league_id, name, slug, gender, is_public")
        .in("league_id", ids);
      if (compError) throw compError;

      const comps = (competitions || []) as ScheduleCompetition[];
      return {
        fixtures: teamFixtures({ team: team!, leagueIds, rows: (rows || []) as ScheduleRow[], competitions: comps }),
        sideKey: scheduleSideKey(team!, leagueIds, comps),
      };
    },
    enabled: !!team && terms.length > 0 && leagueIds.length > 0,
    staleTime: 60_000,
    placeholderData: (previous, query) => (query?.queryKey[1] === team ? previous : undefined),
  });
}
