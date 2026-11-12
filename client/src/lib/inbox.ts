import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { authHeaders } from "@/lib/billingApi";
import type { PrepPlayer } from "@/lib/prep";

/**
 * The inbox in the app (server/inbox.ts). The first kind of item is the
 * Wednesday prep from Swish+ Pro for players: the next opponent's top five,
 * kept as it was that week.
 */

export interface InboxListItem {
  id: string;
  kind: "prep";
  title: string;
  summary: string | null;
  created_at: string;
  read_at: string | null;
}

/** Mirrors PrepInboxBody in server/prep/prepInbox.ts. */
export interface PrepInboxBody {
  gameKey: string;
  leagueId: string;
  opponent: string;
  teamName: string | null;
  home: boolean;
  matchtime: string;
  competition: string | null;
  record: string;
  gamesAnalysed: number;
  dataThrough: string | null;
  comparedWith: string | null;
  players: PrepPlayer[];
  teamTips?: string[];
  tipsBy?: "phrasebook" | "ai";
}

export interface InboxItem extends InboxListItem {
  body: PrepInboxBody;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: await authHeaders() });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || "Couldn't load your inbox"), { status: res.status });
  return res.json();
}

/** The signed-in person's inbox, newest first, and how many items are unread. */
export function useInbox() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["inbox", user?.id ?? null],
    queryFn: () => getJson<{ items: InboxListItem[]; unread: number }>("/api/inbox"),
    enabled: !!user,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** One item. Opening it marks it read, so the list and the unread count are refreshed after. */
export function useInboxItem(id: string | null) {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["inbox-item", user?.id ?? null, id],
    queryFn: async () => {
      const out = await getJson<{ item: InboxItem }>(`/api/inbox/${encodeURIComponent(id!)}`);
      qc.invalidateQueries({ queryKey: ["inbox", user?.id ?? null] });
      return out.item;
    },
    enabled: !!user && !!id,
    staleTime: 5 * 60_000,
    retry: (n, err: any) => err?.status !== 404 && n < 1,
  });
}
