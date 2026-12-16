import type Stripe from "stripe";
import { PRO_NAME, accessStatusFromSubscription, isPlanKey } from "./plans";
import { subscriptionPeriodEnd, type SubscriptionLike } from "./handlers";
import type { EntitlementStore, GrantPatch } from "./entitlements";

/**
 * Bought on the website without a team: what each Stripe event means for the
 * entitlement rows. Two products come this way:
 *
 *   product "plus"        Swish+: one "plus" row (source stripe)
 *   product "pro_player"  Swish+ Pro for a player with a claimed profile: a "coach" row
 *                         (source stripe) and the Swish+ it includes ("plus", source
 *                         coach_bundle), both keyed by the subscription. No coach_access
 *                         row and no coach role: the player gets prep reports, not the
 *                         Coaches Hub.
 *
 * Coach events are left to handlers.ts (they carry a team_id); this returns
 * null for anything that isn't one of these purchases so the webhook can hand
 * it on.
 *
 *   checkout.session.completed      paid: grant to the end of the first period
 *   invoice.paid                    renewal: push the end date out
 *   invoice.payment_failed          nothing changes; access holds while Stripe retries
 *   customer.subscription.updated   end date, cancel-at-period-end, or ended
 *   customer.subscription.deleted   ends now
 *   charge.refunded                 a full refund ends it now
 */

export const PRO_PLAYER_PRODUCT = "pro_player";

export type PlusPlan = "monthly" | "annual";
export const PLUS_PLANS: Record<PlusPlan, { lookupKey: string; interval: "month" | "year"; label: string }> = {
  monthly: { lookupKey: "plus_monthly", interval: "month", label: "Monthly" },
  annual: { lookupKey: "plus_annual", interval: "year", label: "Annual" },
};
export const isPlusPlan = (v: unknown): v is PlusPlan => v === "monthly" || v === "annual";

export interface PlusDeps {
  entitlements: EntitlementStore;
  retrieveSubscription(id: string): Promise<SubscriptionLike>;
  /** The subscription a charge paid for, when it paid for one. */
  subscriptionForCharge(charge: Stripe.Charge): Promise<string | null>;
  /** Tells the admin about a new Swish+ Pro player. */
  notify?(subject: string, text: string): Promise<void>;
  /** Pro includes Swish+: stops the person's own Swish+ from renewing. Answers what it did, or null. */
  endPlusRenewal?(userId: string): Promise<string | null>;
  now?: () => Date;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (!v ? null : typeof v === "string" ? v : v.id);
const subIdOfInvoice = (inv: any): string | null => idOf(inv.subscription ?? inv.parent?.subscription_details?.subscription);

/** Stripe subscription ids; coach_access mirror rows carry that row's uuid instead. */
export const isSubscriptionRef = (ref: string | null | undefined): ref is string => !!ref && ref.startsWith("sub_");

/** Every row one subscription pays for: the paid row, and the Swish+ bundled with Pro. */
async function updateSubscriptionRows(store: EntitlementStore, subId: string, patch: GrantPatch): Promise<void> {
  await store.updateByRef(subId, "stripe", patch);
  await store.updateByRef(subId, "coach_bundle", patch);
}

const productName = (row: { entitlement: string }) => (row.entitlement === "coach" ? PRO_NAME : "Swish+");

export async function handlePlusEvent(event: Stripe.Event, deps: PlusDeps): Promise<string | null> {
  const { entitlements } = deps;
  const now = deps.now?.() ?? new Date();

  switch (event.type) {
    case "checkout.session.completed": {
      const s = event.data.object as Stripe.Checkout.Session;
      const md = s.metadata || {};
      if (md.product === PRO_PLAYER_PRODUCT) return grantProPlayer(event, s, deps, now);
      if (md.product !== "plus") return null;
      const userId = md.user_id || s.client_reference_id;
      if (!userId || !isPlusPlan(md.plan)) return "ignored: Swish+ checkout without a user or plan";
      if (s.payment_status !== "paid" && s.payment_status !== "no_payment_required") return "ignored: not paid yet";
      const subscriptionId = idOf(s.subscription as any);
      if (!subscriptionId) throw new Error(`subscription missing on Swish+ checkout ${s.id}`);
      const end = subscriptionPeriodEnd(await deps.retrieveSubscription(subscriptionId));
      await entitlements.upsert(userId, "plus", "stripe", {
        external_ref: subscriptionId,
        expires_at: (end ?? new Date(now.getTime() + 86_400_000)).toISOString(),
        plan: md.plan,
        founding: md.founding === "1",
        cancel_at_period_end: false,
        stripe_customer_id: idOf(s.customer as any),
        livemode: !!event.livemode,
      });
      return `Swish+ ${md.plan} for ${userId}${md.founding === "1" ? " (founding price)" : ""}`;
    }

    case "invoice.paid": {
      const subId = subIdOfInvoice(event.data.object);
      if (!subId) return null;
      const row = await entitlements.byRef(subId, "stripe");
      if (!row) return null;
      const ends = ((event.data.object as any).lines?.data || []).map((l: any) => l.period?.end).filter((n: unknown): n is number => typeof n === "number").sort((a: number, b: number) => b - a)[0];
      if (ends) await updateSubscriptionRows(entitlements, subId, { expires_at: new Date(ends * 1000).toISOString() });
      return `${productName(row)} renewed for ${row.user_id}`;
    }

    case "invoice.payment_failed": {
      const subId = subIdOfInvoice(event.data.object);
      const row = subId ? await entitlements.byRef(subId, "stripe") : null;
      return row ? `${productName(row)} payment failed for ${row.user_id}; access holds while Stripe retries` : null;
    }

    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = event.data.object as unknown as SubscriptionLike;
      const row = await entitlements.byRef(sub.id, "stripe");
      if (!row) return sub.metadata?.product === "plus" || sub.metadata?.product === PRO_PLAYER_PRODUCT ? "ignored: subscription not granted yet" : null;
      const status = event.type === "customer.subscription.deleted" ? "canceled" : accessStatusFromSubscription(sub.status);
      if (status === "pending") return "ignored: subscription not settled";
      if (status === "canceled") {
        await updateSubscriptionRows(entitlements, sub.id, { expires_at: now.toISOString(), cancel_at_period_end: false });
        return `${productName(row)} ended for ${row.user_id}`;
      }
      const end = subscriptionPeriodEnd(sub);
      await updateSubscriptionRows(entitlements, sub.id, {
        cancel_at_period_end: !!sub.cancel_at_period_end,
        ...(end ? { expires_at: end.toISOString() } : {}),
      });
      return `${productName(row)} updated for ${row.user_id}${sub.cancel_at_period_end ? " (cancels at period end)" : ""}`;
    }

    case "charge.refunded": {
      const ch = event.data.object as Stripe.Charge;
      if (!ch.refunded) return null;
      const subId = await deps.subscriptionForCharge(ch);
      const row = subId ? await entitlements.byRef(subId, "stripe") : null;
      if (!row || !subId) return null;
      await updateSubscriptionRows(entitlements, subId, { expires_at: now.toISOString(), cancel_at_period_end: false });
      return `${productName(row)} refunded for ${row.user_id}`;
    }

    default:
      return null;
  }
}

/**
 * Daily: Swish+ and player Pro rows whose end date passed in the last week
 * without a renewal event. Asks Stripe, so a missed webhook neither gives nor
 * takes access. Coach Pro rows that mirror coach_access are re-checked by
 * expireAccess (handlers.ts) instead, and are skipped here.
 */
export async function resyncLapsedPlus(deps: PlusDeps): Promise<{ resynced: number; ended: number }> {
  const now = deps.now?.() ?? new Date();
  let resynced = 0, ended = 0;
  for (const row of await deps.entitlements.recentlyLapsed(new Date(now.getTime() - 7 * 86_400_000), now)) {
    if (!isSubscriptionRef(row.external_ref)) continue;
    const sub = await deps.retrieveSubscription(row.external_ref);
    const status = accessStatusFromSubscription(sub.status);
    const end = subscriptionPeriodEnd(sub);
    if (status !== "canceled" && end && end.getTime() > now.getTime()) {
      await updateSubscriptionRows(deps.entitlements, row.external_ref, { expires_at: end.toISOString(), cancel_at_period_end: !!sub.cancel_at_period_end });
      resynced++;
    } else {
      ended++; // already past its end date, so it has already stopped
    }
  }
  return { resynced, ended };
}

/**
 * A paid Swish+ Pro checkout from a player's claimed profile: the "coach"
 * entitlement (Pro) and the Swish+ it includes, both to the end of the first
 * period. The team is never stored: prep reports read it from the claimed
 * profile each time, so a player who moves club follows their new team.
 */
async function grantProPlayer(event: Stripe.Event, s: Stripe.Checkout.Session, deps: PlusDeps, now: Date): Promise<string> {
  const md = s.metadata || {};
  const userId = md.user_id || s.client_reference_id;
  if (!userId || !isPlanKey(md.plan)) return "ignored: Pro player checkout without a user or plan";
  if (s.payment_status !== "paid" && s.payment_status !== "no_payment_required") return "ignored: not paid yet";
  const subscriptionId = idOf(s.subscription as any);
  if (!subscriptionId) throw new Error(`subscription missing on Pro player checkout ${s.id}`);
  const end = subscriptionPeriodEnd(await deps.retrieveSubscription(subscriptionId));
  const patch: GrantPatch = {
    external_ref: subscriptionId,
    expires_at: (end ?? new Date(now.getTime() + 86_400_000)).toISOString(),
    plan: md.plan,
    founding: false,
    cancel_at_period_end: false,
    stripe_customer_id: idOf(s.customer as any),
    livemode: !!event.livemode,
  };
  await deps.entitlements.upsert(userId, "coach", "stripe", patch);
  await deps.entitlements.upsert(userId, "plus", "coach_bundle", patch);
  // Access is already granted, so a hiccup from here on is reported, not retried (a retry would email twice).
  const plusNote = deps.endPlusRenewal
    ? await deps.endPlusRenewal(userId).catch((err: any) => `Could not stop their own Swish+ from renewing (${err?.message ?? err}): do it in Stripe.`)
    : null;
  const who = s.customer_details?.email || s.customer_email || userId;
  await deps.notify?.(
    `New ${PRO_NAME} player: ${md.player_name || who} (${md.plan})`,
    `${who} now has ${PRO_NAME} as a player${md.player_name ? ` (${md.player_name}` : ""}${md.team_name ? `, ${md.team_name})` : md.player_name ? ")" : ""}.\n` +
      `Plan: ${md.plan}. Access until ${patch.expires_at!.slice(0, 10)}.\n` +
      `${event.livemode ? "" : "TEST MODE payment.\n"}${plusNote ? `${plusNote}\n` : ""}` +
      `It gives prep reports on their team's next opponent, not the Coaches Hub. To end it, cancel the subscription in Stripe.`,
  ).catch((err: any) => console.error("[billing] Pro player email failed:", err?.message));
  return `${PRO_NAME} player ${md.plan} for ${userId}`;
}
