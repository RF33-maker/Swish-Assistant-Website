import type { FollowKind } from "@/lib/follows";

/**
 * Every usage event the site and app can send, and nothing else: track()
 * (lib/usage.ts) only accepts these names and properties. Keep personal data
 * out: no names, emails, search text, Ask Swish questions, player or game ids.
 * What each one is for: docs/usage-analytics.md.
 */
export interface UsageEvents {
  screen_viewed: { screen: string; section?: string; league?: string };
  game_tab_opened: { tab: string };
  shot_filter_used: { filter: string };
  question_asked: { from: "site" | "coaches-hub" | "page"; about: "everything" | "one_page" };
  follow_added: { kind: FollowKind };
  follow_removed: { kind: FollowKind };
  post_liked: Record<string, never>;
  picks_made: { where: "feed" | "pickem"; count: number };
  shared: { what: "link" | "image" };
  ticket_link_opened: { where: "game" | "schedule" };
  alert_opened: Record<string, never>;
  setup_finished: { completed: boolean; last_step: string };
  plan_tapped: { plan: string };
  checkout_started: { plan: string };
}

export type UsageEventName = keyof UsageEvents;

export interface Screen {
  screen: string;
  section?: string;
  league?: string;
}

// First match wins. null: never counted (admin tools, widgets on other
// people's sites, links that carry a private code).
const SCREENS: Array<[RegExp, string | null]> = [
  [/^\/$/, "home"],
  [/^\/(competition|league)\/[^/]+\/game\//, "game"],
  [/^\/(competition|league)\/[^/]+\/player\//, "player"],
  [/^\/(competition|league)\/[^/]+\/team\//, "team"],
  [/^\/(competition|league)\/[^/]+\/team-logos$/, null],
  [/^\/(competition|league)\/[^/]+$/, "league"],
  [/^\/game\//, "game"],
  [/^\/player\//, "player"],
  [/^\/players$/, "players"],
  [/^\/team\//, "team"],
  [/^\/teams$/, "teams"],
  [/^\/scores$/, "scores"],
  [/^\/stats$/, "stats"],
  [/^\/feed$/, "feed"],
  [/^\/explore$/, "explore"],
  [/^\/ask$/, "ask"],
  [/^\/pickem$/, "pickem"],
  [/^\/preferences$/, "preferences"],
  [/^\/notifications$/, "notifications"],
  [/^\/plus$/, "plus"],
  [/^\/plus\/pro-player$/, "plus_pro_player"],
  [/^\/coach-access(\/success)?$/, "coach_access"],
  [/^\/prep$/, "prep"],
  [/^\/scout$/, "player_scout"],
  [/^\/inbox(\/|$)/, "inbox"],
  [/^\/news$/, "news"],
  [/^\/news\//, "news_article"],
  [/^\/media\/claim\//, null],
  [/^\/media\/dashboard$/, "creator_dashboard"],
  [/^\/media(\/|$)/, "media"],
  [/^\/british-basketball-history$/, "history"],
  [/^\/swish-score$/, "swish_score"],
  [/^\/p\//, "public_profile"],
  [/^\/coaches-hub$/, "coaches_hub"],
  [/^\/dashboard$/, "dashboard"],
  [/^\/profile$/, "account"],
  [/^\/my-profile\/edit$/, "edit_profile"],
  [/^\/claim$/, "claim_profile"],
  [/^\/auth$/, "sign_in"],
  [/^\/(privacy|terms|cookies)$/, "legal"],
  [/^\/contact-sales$/, "contact"],
];

/** A short code such as "leaders" or "super-league-men", never free text. */
const code = (value: string | null | undefined) => (value && /^[a-z0-9_-]{1,80}$/i.test(value) ? value.toLowerCase() : undefined);

/** The screen a page address stands for, with ids and private codes left out. Null: don't count it. */
export function screenFor(path: string, search = ""): Screen | null {
  const clean = path.replace(/\/+$/, "") || "/";
  const name = SCREENS.find(([pattern]) => pattern.test(clean))?.[1];
  if (!name) return null;
  const out: Screen = { screen: name };
  const params = new URLSearchParams(search);
  const section = name === "league" ? code(params.get("section")) : name === "feed" ? code(params.get("view")) : undefined;
  if (section) out.section = section;
  const league = code(clean.match(/^\/(?:competition|league)\/([^/]+)/)?.[1]);
  if (league) out.league = league;
  return out;
}
