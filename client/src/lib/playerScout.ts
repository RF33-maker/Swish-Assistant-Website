import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { authHeaders } from "@/lib/billingApi";
import { supabase } from "@/lib/supabase";

/**
 * Swish+ Pro for players: the individual scouting report
 * (server/prep/playerReportRoutes.ts). Types mirror server/prep/playerReportRules.ts
 * and matchups.ts; the inbox keeps the same shape as the item's body.
 */

export interface PrepNoteLite {
  key: string;
  label: string;
  value: string;
  compare: string | null;
}

export interface PositionRead {
  position: "Guard" | "Forward" | "Centre";
  scale: number;
  source: "profile" | "likely";
  stored: string | null;
  basis: string | null;
}

export interface SideNumber {
  metric: string;
  value: string;
  compare: string;
  n: number;
}

export interface MatchupPoint {
  key: string;
  label: string;
  you: SideNumber;
  them: SideNumber;
  score: number;
}

export interface ReportLine {
  gp: number;
  mpg: number | null;
  ppg: number;
  rebPg: number;
  astPg: number;
  stlPg: number;
  blkPg: number;
  tovPg: number;
  foulsPg: number;
  fgPct: number | null;
  threePct: number | null;
  threePaPg: number;
  ftaPg: number;
}

export interface ReportMatchup {
  playerId: string;
  name: string;
  shirt: string | null;
  position: PositionRead;
  line: ReportLine;
  sample: string;
  availability: string | null;
  fit: number;
  why: string;
  edges: MatchupPoint[];
  risks: MatchupPoint[];
  strengths: PrepNoteLite[];
  weaknesses: PrepNoteLite[];
}

export interface PlayerCue {
  key: string;
  text: string;
  about: string;
}

export interface PlanLine {
  key: string;
  text: string;
  why: string;
  small?: boolean;
  ranks?: { of: number; them: { rank: number; doing: string }; us: { rank: number; doing: string } | null };
}

export type PlanZoneKey = "rim" | "paint" | "mid" | "corner3" | "above3";
export interface PlanZone { fgm: number; fga: number; pct: number | null; share: number | null; edge: number | null }
export type PlanCourt = Record<PlanZoneKey, PlanZone>;

export interface PlanSpell {
  label: string;
  share: number;
  settled: boolean;
  group: Array<{ playerId: string; name: string }>;
  seen: { games: number; of: number };
  matchups: string[];
  lines: PlanLine[];
}

/** The four-part plan (server/prep/playerPlan.ts). */
export interface PlayerPlan {
  rotation: { mins: number; slots: number[]; myGames: number; theirGames: number; always: PlanLine[]; spells: PlanSpell[] } | null;
  rotationFailed?: boolean;
  courts?: { mine: PlanCourt; them: PlanCourt; league: Record<PlanZoneKey, number | null> } | null;
  strengths: Array<{ key: string; label: string; value: string; against: string | null; verdict: "opens up" | "tougher" | "even" | null; small?: boolean }>;
  matchups: Record<string, { sharedMins: number | null; spells: string[]; slots: number[] | null; court?: PlanCourt | null; lines: PlanLine[] }>;
  team: { withBall: PlanLine[]; withoutBall: PlanLine[]; keyPlayers: string | null; basis: string | null };
}

export interface PlayerScoutReport {
  version: 1;
  player: { playerId: string; name: string; position: PositionRead | null; line: ReportLine; sample: string; strengths: PrepNoteLite[]; weaknesses: PrepNoteLite[] };
  fixture: { gameKey: string; leagueId: string; opponent: string; teamName: string; home: boolean; matchtime: string; competition: string | null };
  matchups: ReportMatchup[];
  cues: PlayerCue[];
  cuesBy: "phrasebook" | "ai";
  comparedWith: string | null;
  /** Reports sent before the plan existed don't have one. */
  plan?: PlayerPlan | null;
  positionsNote: string;
  empty: string | null;
  builtAt: string;
}

export interface PlayerScoutResponse {
  signedIn: boolean;
  pro: boolean;
  claim: { playerName: string; profileSlug: string | null } | null;
  team: { name: string; leagueId: string } | null;
  fixture: { gameKey: string; leagueId: string; matchtime: string; home: boolean; opponent: string; teamName: string; competition: string | null } | null;
  report: PlayerScoutReport | null;
}

/** The signed-in player's individual report (admins: ?player=<slug> to see a player's). */
export function usePlayerScout(asPlayer: string | null = null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["player-scout", user?.id ?? null, asPlayer],
    queryFn: async () => {
      const res = await fetch(`/api/prep/player-scout${asPlayer ? `?player=${encodeURIComponent(asPlayer)}` : ""}`, { headers: await authHeaders() });
      if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || "Couldn't load your report"), { status: res.status });
      return (await res.json()) as PlayerScoutResponse;
    },
    enabled: !!user,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}

/** Headshots for these players, by id, the cut-out first. Players without one are left out. */
export function usePlanPhotos(ids: string[]) {
  return useQuery({
    queryKey: ["plan-photos", [...ids].sort().join(",")],
    enabled: ids.length > 0,
    staleTime: 60 * 60_000,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data } = await supabase.from("players").select("id, photo_path, photo_path_bg_removed").in("id", ids);
      const out: Record<string, string> = {};
      for (const p of data ?? []) {
        const path = (p.photo_path_bg_removed || p.photo_path) as string | null;
        if (path) out[p.id] = supabase.storage.from("player-photos").getPublicUrl(path).data.publicUrl;
      }
      return out;
    },
  });
}

export const positionText = (p: PositionRead | null) =>
  !p ? "Position not known" : p.source === "profile" ? p.stored ?? p.position : `Likely ${p.position}`;
