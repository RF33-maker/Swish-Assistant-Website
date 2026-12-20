/**
 * The JSON the home-screen Team widget reads (server/teamWidget.ts).
 * The Swift side decodes the same names: ios/App/GameActivity/TeamWidget.swift.
 */

export interface TeamWidgetSide {
  /** "Bristol Flyers" */
  name: string;
  /** "BRI" */
  code: string;
  /** A small logo URL, if the team has one. */
  logo: string | null;
  /** Points, once the game has started. */
  score: number | null;
  /** League record, "5-2"; null in cups. */
  record: string | null;
  /** The followed team. */
  isUs: boolean;
}

export interface TeamWidgetGame {
  gameKey: string;
  /** Tip-off, ISO. */
  time: string | null;
  state: "final" | "live" | "upcoming";
  /** The followed team is at home. */
  isHome: boolean;
  /** "SLB", "WNBL Cup". */
  competition: string | null;
  home: TeamWidgetSide;
  away: TeamWidgetSide;
  /** The followed team's result, for finals. */
  result: "W" | "L" | null;
}

export interface TeamWidgetPayload {
  team: { name: string; code: string; logo: string | null };
  /** "5-2" in the current league; null before its first game. */
  record: string | null;
  /** Last five, oldest first: "WWLWW". */
  form: string;
  standing: {
    position: number;
    of: number;
    gamesBehind: number;
    /** "SLB" or "Group B". */
    label: string;
    competition: string | null;
    /** "W3" */
    streak: string;
  } | null;
  /** Newest first. */
  last: TeamWidgetGame[];
  /** Soonest first; a live game comes first. */
  next: TeamWidgetGame[];
  performers: {
    gameKey: string;
    isHome: boolean;
    opponent: { code: string; logo: string | null };
    players: Array<{ first: string; last: string; pts: number; reb: number; ast: number }>;
  } | null;
  updatedAt: string;
}
