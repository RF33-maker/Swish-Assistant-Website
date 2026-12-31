import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { newsLeague, withoutRepeats, type LeagueNewsStory } from "@shared/leagueNews";

/**
 * Headlines from the leagues' own sites and Hoopsfix (public.league_news),
 * for the News tab, the Feed and /admin/league-news. The rules on what's
 * shown live in shared/leagueNews.ts; the collector is server/leagueNews.ts.
 */

const STORY_COLUMNS = "id, source, url, title, summary, published_at, league_key, league_id, teams, lead_team";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The last `days` of stories, one of each, newest first. None if they can't be read: our own news still shows. */
export async function fetchLeagueNews(days: number, limit = 80): Promise<LeagueNewsStory[]> {
  const { data, error } = await supabase
    .from("league_news")
    .select(STORY_COLUMNS)
    .gte("published_at", new Date(Date.now() - days * DAY_MS).toISOString())
    .order("published_at", { ascending: false })
    .limit(limit);
  return error ? [] : withoutRepeats((data ?? []) as LeagueNewsStory[]);
}

export type LeagueNewsItem = LeagueNewsStory & { leagueLogo: string | null };

/** Stories for the News tab, each with its league's logo. */
export function useLeagueNews(days = 30) {
  return useQuery({
    queryKey: ["league-news", days],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<LeagueNewsItem[]> => {
      const [stories, { data: brands }] = await Promise.all([
        fetchLeagueNews(days),
        supabase.from("leagues").select("slug, logo_url"),
      ]);
      const logos = new Map((brands ?? []).map((b) => [b.slug as string, b.logo_url as string | null]));
      return stories.map((s) => {
        const league = newsLeague(s.league_key);
        return { ...s, leagueLogo: league ? logos.get(league.brand) ?? null : null };
      });
    },
  });
}

// ── Admin ──────────────────────────────────────────────────────────────────

export interface NewsSourceState {
  source: string;
  enabled: boolean;
  last_checked_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
}
export type AdminNewsStory = LeagueNewsStory & { hidden: boolean };

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch(`/api/admin/league-news${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Something went wrong. Try again in a moment.");
  return json as T;
}

const ADMIN_KEY = ["admin-league-news"] as const;

export function useAdminLeagueNews(enabled: boolean) {
  return useQuery({ queryKey: ADMIN_KEY, enabled, queryFn: () => send<{ sources: NewsSourceState[]; stories: AdminNewsStory[] }>("GET", "") });
}

export function useManageLeagueNews() {
  const qc = useQueryClient();
  const onSuccess = () => {
    void qc.invalidateQueries({ queryKey: ADMIN_KEY });
    void qc.invalidateQueries({ queryKey: ["league-news"] });
    void qc.invalidateQueries({ queryKey: ["feed"] });
  };
  return {
    refresh: useMutation({ mutationFn: () => send("POST", "/refresh", {}), onSuccess }),
    setSource: useMutation({ mutationFn: (i: { source: string; enabled: boolean }) => send("PATCH", `/sources/${i.source}`, { enabled: i.enabled }), onSuccess }),
    setHidden: useMutation({ mutationFn: (i: { id: string; hidden: boolean }) => send("PATCH", `/stories/${i.id}`, { hidden: i.hidden }), onSuccess }),
  };
}
