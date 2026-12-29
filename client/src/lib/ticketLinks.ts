import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { teamClubKey, sideName } from "@shared/teamIdentity";
import { isWomenCompetition } from "@shared/teamSchedule";
import { cleanTicketUrl } from "@shared/ticketLinks";
import { supabase } from "@/lib/supabase";

const LINKS = ["club-ticket-links"];

/** Every club's ticket page, by club side (teamClubKey). A short list, so it is read whole. */
export function useTicketLinks() {
  return useQuery<Map<string, string>>({
    queryKey: LINKS,
    queryFn: async () => {
      const { data, error } = await supabase.from("club_ticket_links").select("club_key, url");
      if (error) throw error;
      const links = new Map<string, string>();
      for (const row of data || []) {
        const url = cleanTicketUrl(row.url);
        if (url) links.set(row.club_key, url);
      }
      return links;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The home side's ticket page for one game; the competition says whether it is the women's side. */
export function useGameTicketUrl(homeTeam: string, leagueId: string | null | undefined): string | null {
  const { data: links } = useTicketLinks();
  const { data: competition } = useQuery({
    queryKey: ["competition-side", leagueId],
    queryFn: async () => {
      const { data, error } = await supabase.from("competitions").select("name, gender").eq("league_id", leagueId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!leagueId && !!links?.size,
    staleTime: 60 * 60_000,
  });
  if (!links?.size || !competition) return null;
  return links.get(teamClubKey(sideName(homeTeam, isWomenCompetition(competition) ? "Women" : null))) ?? null;
}

/** Admins only (the database checks): set a club side's ticket page, or clear it with null. */
export function useSaveTicketLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ clubKey, clubName, url }: { clubKey: string; clubName: string; url: string | null }) => {
      const { error } = url
        ? await supabase.from("club_ticket_links").upsert({ club_key: clubKey, club_name: clubName, url })
        : await supabase.from("club_ticket_links").delete().eq("club_key", clubKey);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LINKS }),
  });
}
