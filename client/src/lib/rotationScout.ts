import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { authHeaders } from "@/lib/billingApi";

/**
 * Rotation-based lineup scouting (server/rotationScoutService.ts). Types mirror
 * server/rotationScout.ts.
 */

export type Zone = "rim" | "paint" | "mid" | "corner3" | "above3";
export const ZONES: Zone[] = ["rim", "paint", "mid", "corner3", "above3"];
export const ZONE_SHORT: Record<Zone, string> = { rim: "Rim", paint: "Paint (not rim)", mid: "Mid-range", corner3: "Corner three", above3: "Above-the-break three" };

export interface RotationProfile {
  playerId: string;
  name: string;
  gamesPlayed: number;
  gamesLooked: number;
  mpg: number;
  slots: number[];
  slotsWhenPlaying: number[];
  slotGames: number[];
}

export interface UsualWindow {
  fromSlot: number;
  toSlot: number;
  fromSec: number;
  toSec: number;
  label: string;
  share: number;
  starts: boolean;
}

export interface WindowPresence {
  playerId: string;
  name: string;
  share: number;
  gameShare: number;
}

export interface ZoneLine {
  fga: number;
  fgm: number;
  share: number | null;
  pct: number | null;
}

export interface DefenseProfile {
  stints: number;
  games: number;
  secs: number;
  possessions: number;
  pointsAllowed: number;
  drtg: number | null;
  oppFga: number;
  oppEfg: number | null;
  oppFtRate: number | null;
  oppOrebPct: number | null;
  tovPct: number | null;
  zones: Record<Zone, ZoneLine>;
  sample: "ok" | "small" | "very small";
}

export interface TacticalNote {
  kind: "attack" | "respect";
  text: string;
  unit: number;
  team: number | null;
  league: number | null;
  weight: number;
}

export interface ScoutUnit {
  key: string;
  members: Array<{ playerId: string; name: string }>;
  secs: number;
  timeShare: number;
  games: number;
  nearGames: number;
  confidence: number;
  nearConfidence: number;
  defense: DefenseProfile;
  nearDefense: DefenseProfile | null;
  notesFrom: "exact" | "near";
  notes: TacticalNote[];
  sampleNote: string;
}

export interface StintCardData {
  window: UsualWindow;
  gamesLooked: number;
  settled: boolean;
  headline: string;
  likely: ScoutUnit | null;
  units: ScoutUnit[];
  core: WindowPresence[];
  presence: WindowPresence[];
  matchups: Array<{ playerId: string; name: string; position: string | null; positionSource: "profile" | "likely" | null; share: number }>;
  positions?: Record<string, { position: string; source: "profile" | "likely" }>;
}

export interface RotationScout {
  player: { id: string; name: string; teamId: string; teamName: string; position: string | null; positionSource: "profile" | "likely" | null };
  opponent: { id: string; name: string };
  leagueIds: string[];
  n: number;
  threshold: number;
  games: { mine: number; theirs: number; mineIncomplete: number; theirsIncomplete: number; myPlayed: number };
  me: RotationProfile | null;
  opponents: Array<RotationProfile & { overlap: number }>;
  windows: StintCardData[];
  teamDefense: DefenseProfile;
  leagueDefense: DefenseProfile;
  caveats: string[];
}

export interface RotationScoutParams {
  player: string;
  opponent: string;
  league: string;
  n?: number;
}

export function useRotationScout(p: RotationScoutParams | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["rotation-scout", user?.id ?? null, p],
    queryFn: async () => {
      const q = new URLSearchParams({ player: p!.player, opponent: p!.opponent, league: p!.league, n: String(p!.n ?? 15) });
      const res = await fetch(`/api/rotation-scout?${q}`, { headers: await authHeaders() });
      if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || "Couldn't load the rotation scout"), { status: res.status });
      return (await res.json()) as RotationScout;
    },
    enabled: !!user && !!p,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}

/** "Q1 3:00" for the start of a 1-minute slot. */
export function slotClock(slot: number): string {
  const q = Math.floor(slot / 10) + 1;
  const left = 10 - (slot % 10);
  return `Q${q} ${left}:00`;
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
