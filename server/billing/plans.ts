/**
 * Swish+ Pro plans: one team's Coaches Hub and scouting, with Swish+ included.
 * People see "Swish+ Pro"; inside, the billing record keeps its first name
 * (the coach_access table, the "coach" entitlement and the coach role).
 *
 * Both plans are subscriptions. The prices live in Stripe, found by lookup
 * key, so changing a price is a change in Stripe and not in code.
 * scripts/stripe-setup.ts creates them (in test mode first).
 */

export const PRO_NAME = "Swish+ Pro";

export type PlanKey = "monthly" | "annual";

export const PLANS: Record<PlanKey, { lookupKey: string; interval: "month" | "year"; label: string }> = {
  monthly: { lookupKey: "pro_monthly", interval: "month", label: "Monthly" },
  annual: { lookupKey: "pro_annual", interval: "year", label: "Annual" },
};

export function isPlanKey(value: unknown): value is PlanKey {
  return value === "monthly" || value === "annual";
}

/** What a Stripe subscription's status means for access. "pending" leaves things as they are. */
export function accessStatusFromSubscription(status: string): "active" | "past_due" | "canceled" | "pending" {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return "pending"; // incomplete, paused
  }
}

/** Whether a coach_access row should currently unlock the coach role. */
export function accessIsLive(row: { status: string; access_until: string | null }, now: Date = new Date()): boolean {
  if (row.status !== "active" && row.status !== "past_due") return false;
  return !row.access_until || new Date(row.access_until).getTime() > now.getTime();
}
