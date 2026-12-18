import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { isNativeApp } from "@/lib/nativeApp";
import { BRAND_COLUMNS, COMP_COLUMNS, leagueKeys, type LeagueBrandRow, type LeagueCompRow, type LeagueOption } from "@/lib/leagueKeys";
import FollowButton from "@/components/FollowButton";
import type { NewFollow } from "@/lib/follows";

/**
 * Follow a league from its page, with its follower count. The key is the one
 * the preferences page and the Feed use (lib/leagueKeys.ts): a competition
 * page follows whatever league it belongs to; a brand page follows the side
 * (men's or women's) that is showing. Youth competitions have no follow.
 */
type Target = { compSlug: string } | { brandSlug: string; women: boolean };

function useLeagueOption(target: Target) {
  const id = "compSlug" in target ? `c:${target.compSlug}` : `b:${target.brandSlug}:${target.women ? "w" : "m"}`;
  return useQuery({
    queryKey: ["league-follow-option", id],
    enabled: isNativeApp,
    staleTime: 30 * 60 * 1000,
    queryFn: async (): Promise<LeagueOption | null> => {
      const { data: brandRows } = await supabase.from("leagues").select(BRAND_COLUMNS);
      const brands = (brandRows ?? []) as LeagueBrandRow[];
      if ("compSlug" in target) {
        const comps: LeagueCompRow[] = [];
        let next: { col: "slug" | "league_id"; value: string } | null = { col: "slug", value: target.compSlug };
        // The competition, then the parents its key may come from.
        for (let depth = 0; next && depth < 5; depth++) {
          const { data } = await supabase.from("competitions").select(COMP_COLUMNS).eq(next.col, next.value).maybeSingle();
          if (!data) break;
          const row = data as LeagueCompRow;
          comps.push(row);
          next = !row.competition_id && row.parent_league_id ? { col: "league_id", value: row.parent_league_id } : null;
        }
        if (!comps.length) return null;
        return leagueKeys(comps, brands).options([comps[0]])[0] ?? null;
      }
      const brand = brands.find((b) => b.slug === target.brandSlug);
      if (!brand) return null;
      const { data } = await supabase.from("competitions").select(COMP_COLUMNS).eq("competition_id", brand.id);
      const comps = (data ?? []) as LeagueCompRow[];
      const wanted = `league:${brand.slug}${target.women ? ":women" : ""}`;
      return leagueKeys(comps, brands).options(comps).find((o) => o.key === wanted) ?? null;
    },
  });
}

/** The follow a league page makes, for the app's round follow button; null for a league with no follow. */
export function useLeagueFollow(target: Target): NewFollow | null {
  const { data: option } = useLeagueOption(target);
  return useMemo<NewFollow | null>(
    () => option ? { kind: "league", key: option.key, label: option.label, subtitle: null, image_url: option.logoUrl, league_id: option.leagueId, player_ids: [] } : null,
    [option],
  );
}

export default function LeagueFollowButton({ target, tone = "photo", show = "both" }: { target: Target; tone?: "page" | "photo"; show?: "both" | "button" | "count" }) {
  const { data: option } = useLeagueOption(target);
  if (!isNativeApp || !option) return null;
  return (
    <FollowButton
      tone={tone}
      show={show}
      follow={{ kind: "league", key: option.key, label: option.label, subtitle: null, image_url: option.logoUrl, league_id: option.leagueId, player_ids: [] }}
    />
  );
}
