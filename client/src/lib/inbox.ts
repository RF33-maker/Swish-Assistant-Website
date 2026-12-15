import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { authHeaders } from "@/lib/billingApi";
import type { PrepPlayer, PrepTip } from "@/lib/prep";
import type { PlayerScoutReport } from "@/lib/playerScout";

/**
 * The inbox in the app (server/inbox.ts). The first kind of item is the
 * Wednesday prep from Swish+ Pro for players: the next opponent's top five,
 * kept as it was that week.
 */

export interface InboxListItem {
  id: string;
  kind: "prep" | "player_scout";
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
  teamTips?: Array<PrepTip | string>;
  tipsBy?: "phrasebook" | "ai";
}

export type InboxItem =
  | (InboxListItem & { kind: "prep"; body: PrepInboxBody })
  | (InboxListItem & { kind: "player_scout"; body: PlayerScoutReport });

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

// ---------------------------------------------------------------------------
// Learning from the prep (server/prep/prepLearnRoutes.ts)

export type TipVote = 1 | -1;
/** "<subject>|<tip key>", where the subject is the opponent player's name or "team". */
export const voteKey = (subject: string, tipKey: string) => `${subject}|${tipKey}`;

/** The signed-in player's votes on one prep's cues. `enabled` is false until the votes table exists. */
export function useTipVotes(itemId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["prep-votes", user?.id ?? null, itemId],
    queryFn: async () => {
      const out = await getJson<{ votes: Array<{ subject: string; tipKey: string; vote: TipVote }>; enabled: boolean }>(`/api/prep/feedback?item=${encodeURIComponent(itemId!)}`);
      return { enabled: out.enabled, votes: Object.fromEntries(out.votes.map((v) => [voteKey(v.subject, v.tipKey), v.vote])) as Record<string, TipVote> };
    },
    enabled: !!user && !!itemId,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

/** Useful (1), Not for me (-1), or take it back (0). Shows straight away; puts it back if the save fails. */
export function useVoteTip(itemId: string | null) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ["prep-votes", user?.id ?? null, itemId];
  return useMutation({
    mutationFn: async (v: { subject: string; tipKey: string; vote: TipVote | 0 }) => {
      const res = await fetch("/api/prep/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ item: itemId, ...v }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't save that");
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<{ enabled: boolean; votes: Record<string, TipVote> }>(key);
      const votes = { ...(before?.votes ?? {}) };
      if (v.vote === 0) delete votes[voteKey(v.subject, v.tipKey)];
      else votes[voteKey(v.subject, v.tipKey)] = v.vote;
      qc.setQueryData(key, { enabled: before?.enabled ?? true, votes });
      return { before };
    },
    onError: (_err, _v, ctx) => qc.setQueryData(key, ctx?.before),
  });
}

/** How one strength or weakness looked in the game (prepLearn.ts). */
export interface NoteCheck {
  key: string;
  side: "strength" | "weakness";
  game: string;
  trend: "up" | "down" | "same" | null;
  /** Whether that went your team's way. */
  yourWay: boolean | null;
}

export interface AfterPlayer {
  name: string;
  played: boolean;
  line: { min: number; pts: number; reb: number; ast: number; tov: number; pf: number; fgm: number; fga: number; threem: number; threea: number; ftm: number; fta: number } | null;
  checks: NoteCheck[];
}

/** After the game: the prep's top five, their lines and every read checked. */
export function useAfterGame(itemId: string | null, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["prep-after", user?.id ?? null, itemId],
    queryFn: () => getJson<{ played: boolean; players: AfterPlayer[] }>(`/api/prep/after?item=${encodeURIComponent(itemId!)}`),
    enabled: !!user && !!itemId && enabled,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}
