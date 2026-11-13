import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { authHeaders } from "@/lib/billingApi";

/**
 * Swish+ Pro for players: the quick, numbers-only report on a claimed player's
 * next opponent (server/prep). The shapes mirror server/prep/prepRules.ts.
 */

export interface PrepNumber {
  key: string;
  label: string;
  value: string;
  leagueAvg: string | null;
  rank: number | null;
  of: number | null;
}

export interface PrepZone {
  zone: string;
  label: string;
  share: number | null;
  fgPct: number | null;
  attempts: number;
}

/** One strength or weakness: what, the player's number, and how it compares with the league's regulars. */
export interface PrepNote {
  key: string;
  label: string;
  value: string;
  compare: string | null;
  /** The season number itself, for checking it against a game. */
  n?: number | null;
}

export interface PrepPlayer {
  name: string;
  shirt: string | null;
  gp: number;
  starts: number;
  mpg: number | null;
  ppg: number;
  rebPg: number;
  astPg: number;
  fgPct: number | null;
  threePct: number | null;
  threePaPg: number;
  ftPct: number | null;
  ftaPg: number;
  usageSharePct: number | null;
  assistedShareOfMakes: number | null;
  topZone: { label: string; share: number } | null;
  leans: { side: "left" | "right"; pct: number } | null;
  gamesWith4PlusFouls: number;
  strengths: PrepNote[];
  weaknesses: PrepNote[];
  /** "What you can do": short cues against them, each with the key of the note it answers. Plain strings on early test items. */
  tips?: Array<PrepTip | string>;
}

export interface PrepReport {
  opponent: string;
  competition: string | null;
  record: string;
  avgMargin: number | null;
  gamesAnalysed: number;
  dataThrough: string | null;
  sampleNote: string | null;
  rankNote: string | null;
  comparedWith: string | null;
  lastGames: Array<{ date: string; opponent: string; score: string | null; result: string | null }>;
  expect: PrepNumber[];
  goodAt: PrepNumber[];
  struggle: PrepNumber[];
  shots: { charted: number; zones: PrepZone[]; allowed: PrepZone[] | null } | null;
  players: PrepPlayer[];
  startingFive: { players: string[]; started: number; of: number } | null;
  closeGames: { games: number; record: string } | null;
  quarters: Array<{ quarter: number; net: number | null }>;
  turnoversForcedPerGame: number | null;
  fastBreakPointsPerGame: number | null;
  /** "What you can do" against the team. */
  teamTips?: Array<PrepTip | string>;
  /** Who wrote the cues: the fixed phrasebook or AI, from these numbers either way. */
  tipsBy?: "phrasebook" | "ai";
}

/** One cue and what it answers ("s:threePct", "w:tovPg", "topZone", "team:orebPct"). */
export interface PrepTip {
  key: string;
  text: string;
}

/** Cues as objects, whatever shape they were stored in (early test items kept plain strings, with no key to vote on). */
export const tipList = (tips: Array<PrepTip | string> | undefined): PrepTip[] =>
  (tips ?? []).map((t) => (typeof t === "string" ? { key: "", text: t } : t)).filter((t) => !!t?.text);

/** Said under a report whose cues AI wrote. */
export const AI_TIPS_NOTE = "AI writes the “What you can do” cues from these numbers.";

export interface PrepResponse {
  signedIn: boolean;
  pro: boolean;
  proFor: "team" | "player" | null;
  claim: { playerName: string; profileSlug: string | null } | null;
  team: { name: string; leagueId: string; competition: string | null } | null;
  fixture: { gameKey: string; leagueId: string; matchtime: string; home: boolean; opponent: string; teamName: string; competition: string | null } | null;
  report: PrepReport | null;
  reportError?: string | null;
}

/** `lite` skips the report: just the profile, team and next game (for links and the buy page). */
export async function fetchPrep(opts: { asPlayer?: string | null; lite?: boolean } = {}): Promise<PrepResponse | null> {
  const qs = new URLSearchParams();
  if (opts.asPlayer) qs.set("player", opts.asPlayer);
  if (opts.lite) qs.set("lite", "1");
  const query = qs.toString();
  const res = await fetch(`/api/prep${query ? `?${query}` : ""}`, { headers: await authHeaders() });
  if (res.status === 401) return { signedIn: false, pro: false, proFor: null, claim: null, team: null, fixture: null, report: null };
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Could not load your prep report");
  return res.json();
}

/** The signed-in player's prep: their claimed profile, team, next game and (with Pro) the report. */
export function usePrep(opts: { asPlayer?: string | null; lite?: boolean; enabled?: boolean } = {}) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["prep", user?.id ?? null, opts.asPlayer ?? null, !!opts.lite],
    queryFn: () => fetchPrep({ asPlayer: opts.asPlayer, lite: opts.lite }),
    enabled: (opts.enabled ?? true) && !!user,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

/** Starts Stripe Checkout for Swish+ Pro on the player's own claimed profile. */
export async function startProPlayerCheckout(plan: "monthly" | "annual"): Promise<string> {
  const res = await fetch("/api/billing/pro/player/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify({ plan }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.url) throw new Error(json.error || "Could not start checkout. Please try again.");
  return json.url;
}

/** "Sat 14 Nov, 7:30pm". matchtime is UK wall-clock stored as +00, so it is read in UTC. */
export function fixtureWhen(matchtime: string): string {
  const d = new Date(matchtime);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" }).replace(" ", "").toLowerCase();
  return `${day}, ${time}`;
}

export const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
