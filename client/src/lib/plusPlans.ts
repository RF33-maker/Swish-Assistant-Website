/**
 * What each plan gives, for the app's Swish+ page (pages/SwishPlusPage.tsx).
 * The split and prices come from docs/pricing-and-entitlements.md.
 */

export type PlanId = "free" | "plus" | "performance";
export type Billing = "monthly" | "yearly";

export interface SwishPlan {
  id: PlanId;
  name: string;
  tab: string;
  blurb: string;
  /** In pounds. Once the App Store products exist, show Apple's own price instead. */
  price: Record<Billing, number>;
}

/** Turn on once Swish+ can be bought through the App Store. */
export const PLUS_ON_SALE = false;

export const SWISH_PLANS: SwishPlan[] = [
  { id: "free", name: "Free", tab: "Free", blurb: "Every score, box score and player profile, at no cost.", price: { monthly: 0, yearly: 0 } },
  { id: "plus", name: "Swish+", tab: "Swish+", blurb: "For the fans who want more data and to be up to date on all the leagues they love.", price: { monthly: 4.99, yearly: 39.99 } },
  { id: "performance", name: "Performance", tab: "Performance", blurb: "For players and coaches. Everything in Swish+, plus your next opponent scouted before you play them.", price: { monthly: 9.99, yearly: 79.99 } },
];

/** true: included. false: not included. Text: how much of it. */
export type Included = boolean | string;

export interface PlanFeature {
  label: string;
  detail?: string;
  in: Record<PlanId, Included>;
}

const PLUS = { free: false, plus: true, performance: true };
const PERFORMANCE = { free: false, plus: false, performance: true };
const ALL = { free: true, plus: true, performance: true };

/** One list for all three plans, so flipping between them lights rows up or dims them in place. */
export const PLAN_FEATURES: Array<{ title: string; features: PlanFeature[] }> = [
  {
    title: "Swish+",
    features: [
      { label: "Live game alerts", detail: "Tip-off, quarter scores, big runs, close finishes and game-winners.", in: PLUS },
      { label: "Player alerts", detail: "When your players hit 20, 30 or 40, or a triple-double.", in: PLUS },
      { label: "Every lineup", detail: "How each five, three and pair does together, for every team.", in: PLUS },
      { label: "Clutch stats", detail: "Who scores in the last five minutes of close games.", in: PLUS },
      { label: "On/off numbers", detail: "How a team changes when a player sits down.", in: PLUS },
      // Times the free allowance of one a day (server/askSwish/limits.ts): keep the two in step.
      { label: "Ask Swish questions", in: { free: "1 a day", plus: "10x", performance: "20x" } },
      { label: "No ads", in: PLUS },
    ],
  },
  {
    title: "Performance",
    features: [
      { label: "Opponent scouting report", detail: "Sent to your inbox to prep you for your next game: how they play and where they can be beaten.", in: PERFORMANCE },
      { label: "Five players to stop", detail: "What each one does well, what they don't, and where they shoot from.", in: PERFORMANCE },
      { label: "Your matchup", detail: "For players: your opponent's weaknesses, and how to attack them.", in: PERFORMANCE },
      { label: "Coaches Hub", detail: "For coaches: post-game summaries, lineups, trends and printable reports, on the Swish website.", in: PERFORMANCE },
    ],
  },
  {
    title: "On every plan",
    features: [
      { label: "Live scores, box scores and play-by-play", in: ALL },
      { label: "Standings, stats and league leaders", in: ALL },
      { label: "Player and team profiles", in: ALL },
      { label: "Half time, full time and top performer alerts", in: ALL },
    ],
  },
];

export const pounds = (n: number) => (n === 0 ? "£0" : `£${n.toFixed(2)}`);

/** How much a year costs less than twelve months, as a whole percentage. */
export const yearlySaving = (p: SwishPlan) => Math.round((1 - p.price.yearly / (p.price.monthly * 12)) * 100);

/** The Swish+ page, opened on one plan. */
export const plusPath = (plan: PlanId = "plus") => (plan === "plus" ? "/plus" : `/plus?plan=${plan}`);
