import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/**
 * How many people have a live game open right now. While a live game is on
 * screen, watch_game is called every 30 seconds; the database counts everyone
 * heard from in the last 75 (supabase/migrations/20261229_live_game_viewers.sql).
 * The app and the website both count; the app shows the number.
 */
const BEAT_MS = 30_000;

/** Below this the count stays hidden: "1 watching" is only ever yourself. */
const MIN_SHOWN = 2;

function randomId(): string {
  // randomUUID is missing where the page isn't a secure context, which can include the app's WebView.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// New each time the app or page is opened, and never stored on the device.
let viewerId: string | null = null;

/** The count to show, or null when it's unknown or too small to mean anything. */
export const shownViewers = (n: number | null | undefined): number | null =>
  typeof n === "number" && n >= MIN_SHOWN ? n : null;

/** 128, 1.2K, 14K. Rounded down, so it never claims more than there are. */
export function formatViewers(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k < 10 ? Math.floor(k * 10) / 10 : Math.floor(k)}K`;
}

const polling = {
  refetchInterval: BEAT_MS,
  refetchIntervalInBackground: false, // the screen is off or another app is open: not watching
  refetchOnWindowFocus: "always" as const,
  retry: false,
  staleTime: 0,
};

/** Counts this viewer in while a live game is open, and says how many are watching. */
export function useGameViewers(gameKey: string | null | undefined, isLive: boolean): number | null {
  const { data, isError } = useQuery({
    queryKey: ["game-viewers", gameKey],
    queryFn: async () => {
      viewerId ??= randomId();
      const { data, error } = await supabase.rpc("watch_game", { p_game_key: gameKey, p_viewer_id: viewerId });
      if (error) throw error;
      return data as number;
    },
    enabled: !!gameKey && isLive,
    ...polling,
  });
  return isLive && !isError ? shownViewers(data) : null;
}

/** How many are watching each of these live games, without counting this viewer in. */
export function useViewerCounts(liveGameKeys: string[]): Map<string, number> | undefined {
  const keys = [...liveGameKeys].sort();
  const { data, isError } = useQuery({
    queryKey: ["game-viewer-counts", keys],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("game_viewer_counts", { p_game_keys: keys });
      if (error) throw error;
      return (data ?? []) as Array<{ game_key: string; viewers: number }>;
    },
    enabled: keys.length > 0,
    select: toCounts,
    ...polling,
  });
  return isError ? undefined : data;
}

const toCounts = (rows: Array<{ game_key: string; viewers: number }>) => new Map(rows.map((r) => [r.game_key, r.viewers]));
