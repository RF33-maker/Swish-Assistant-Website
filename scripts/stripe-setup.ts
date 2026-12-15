/**
 * One-off Stripe setup for Swish+ and Swish+ Pro. Safe to run again: it only creates
 * what is missing. Reads STRIPE_SECRET_KEY from .env, so run it with a TEST key
 * (sk_test_...) first, and again with the live key when you go live.
 *
 *   npx tsx scripts/stripe-setup.ts
 *   npx tsx scripts/stripe-setup.ts --webhook-url https://swishassistant.com/api/stripe/webhook
 *
 * Creates:
 *   - the product "Swish+ Pro" (the coach product: one team's Coaches Hub and scouting, Swish+ included)
 *   - Pro monthly       (lookup key pro_monthly)    default GBP 9.99 a month
 *   - Pro annual        (lookup key pro_annual)     default GBP 79.99 a year
 *     and archives the old coach prices (coach_monthly, coach_season) it replaces
 *   - the product "Swish+"
 *   - Swish+ monthly    (lookup key plus_monthly)   default GBP 4.99 a month
 *   - Swish+ annual     (lookup key plus_annual)    default GBP 39.99 a year
 *   - the founding coupon swish_plus_founding_20: 20% off for as long as the
 *     subscription lasts, applied at checkout to accounts made before launch
 *   - a Customer portal configuration (change card, see invoices, cancel at period end)
 *   - with --webhook-url, the webhook endpoint (its signing secret is shown once)
 *
 * Change the amounts with PRO_MONTHLY_PENCE, PRO_ANNUAL_PENCE, PLUS_MONTHLY_PENCE and PLUS_ANNUAL_PENCE, e.g. PRO_MONTHLY_PENCE=1200.
 * Prices can also be changed later in the Stripe dashboard: the site finds them by lookup key.
 */
import "dotenv/config";
import Stripe from "stripe";

const EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  "checkout.session.completed",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "charge.refunded",
];

const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set in .env. Add your test key (sk_test_...) and run this again.");
  process.exit(1);
}
const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
const stripe = new Stripe(key);
const proMonthly = Number(process.env.PRO_MONTHLY_PENCE || 999);
const proAnnual = Number(process.env.PRO_ANNUAL_PENCE || 7999);
const plusMonthly = Number(process.env.PLUS_MONTHLY_PENCE || 499);
const plusAnnual = Number(process.env.PLUS_ANNUAL_PENCE || 3999);
const hook = process.argv.includes("--webhook-url") ? process.argv[process.argv.indexOf("--webhook-url") + 1] : null;

async function main() {
  console.log(`Stripe ${live ? "LIVE" : "test"} mode`);
  if (live) console.log("This is a live key: real prices will be created.");

  // Swish+ Pro: the coach product, found by its metadata so the rename from "coach access" keeps the same product.
  const PRO = { name: "Swish+ Pro", description: "Your team's Coaches Hub, an AI scouting report on every opponent and printable game plans, with Swish+ included." };
  const found = await stripe.products.search({ query: "metadata['swish']:'coach-access' AND active:'true'" });
  let product = found.data[0];
  if (!product) product = await stripe.products.create({ ...PRO, metadata: { swish: "coach-access" } });
  else if (product.name !== PRO.name) product = await stripe.products.update(product.id, PRO);
  console.log(`product ${product.id}${found.data[0] ? " (existing)" : " (created)"} ${product.name}`);

  const proPrices = await stripe.prices.list({ lookup_keys: ["pro_monthly", "pro_annual", "coach_monthly", "coach_season"], active: true, limit: 10 });
  for (const [lookup, amount, interval, nickname] of [["pro_monthly", proMonthly, "month", "Swish+ Pro, monthly"], ["pro_annual", proAnnual, "year", "Swish+ Pro, annual"]] as const) {
    const have = proPrices.data.find((p) => p.lookup_key === lookup);
    if (have) {
      console.log(`price ${lookup}: ${have.id} (existing, ${(have.unit_amount ?? 0) / 100} ${have.currency.toUpperCase()})${have.unit_amount !== amount ? `  note: differs from ${amount / 100}; change it in the dashboard` : ""}`);
      continue;
    }
    const price = await stripe.prices.create({ product: product.id, currency: "gbp", unit_amount: amount, lookup_key: lookup, nickname, recurring: { interval } });
    console.log(`price ${lookup}: ${price.id} (created, ${amount / 100} GBP a ${interval})`);
  }
  // The coach prices Pro replaced: archived (not deleted), so nothing new is sold on them.
  for (const old of proPrices.data.filter((p) => p.lookup_key === "coach_monthly" || p.lookup_key === "coach_season")) {
    await stripe.prices.update(old.id, { active: false });
    console.log(`price ${old.lookup_key}: ${old.id} (archived, replaced by Swish+ Pro)`);
  }

  // Swish+
  const foundPlus = await stripe.products.search({ query: "metadata['swish']:'plus' AND active:'true'" });
  const plusProduct = foundPlus.data[0] ?? await stripe.products.create({
    name: "Swish+",
    description: "Every season and career total, advanced splits and on/off, shot zones, comparisons, and more Ask Swish questions.",
    metadata: { swish: "plus" },
  });
  console.log(`product ${plusProduct.id}${foundPlus.data[0] ? " (existing)" : " (created)"} Swish+`);
  const plusPrices = await stripe.prices.list({ lookup_keys: ["plus_monthly", "plus_annual"], active: true, limit: 10 });
  for (const [lookup, amount, interval, nickname] of [["plus_monthly", plusMonthly, "month", "Swish+, monthly"], ["plus_annual", plusAnnual, "year", "Swish+, annual"]] as const) {
    const have = plusPrices.data.find((p) => p.lookup_key === lookup);
    if (have) {
      console.log(`price ${lookup}: ${have.id} (existing, ${(have.unit_amount ?? 0) / 100} ${have.currency.toUpperCase()})${have.unit_amount !== amount ? `  note: differs from ${amount / 100}; change it in the dashboard` : ""}`);
      continue;
    }
    const price = await stripe.prices.create({ product: plusProduct.id, currency: "gbp", unit_amount: amount, lookup_key: lookup, nickname, recurring: { interval } });
    console.log(`price ${lookup}: ${price.id} (created, ${amount / 100} GBP a ${interval})`);
  }
  const coupon = await stripe.coupons.retrieve("swish_plus_founding_20").catch(() => null);
  if (coupon) console.log(`coupon swish_plus_founding_20 (existing, ${coupon.percent_off}% off, ${coupon.duration})`);
  else {
    await stripe.coupons.create({ id: "swish_plus_founding_20", name: "Founding member", percent_off: 20, duration: "forever", applies_to: { products: [plusProduct.id] } });
    console.log("coupon swish_plus_founding_20 (created, 20% off Swish+ for as long as the subscription lasts)");
  }

  // Customer portal
  const portals = await stripe.billingPortal.configurations.list({ is_default: true, limit: 1 });
  if (portals.data.length === 0 || !portals.data[0].features?.subscription_cancel?.enabled) {
    const cfg = await stripe.billingPortal.configurations.create({
      business_profile: { headline: "Manage your Swish Assistant plan" },
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ["email", "address"] },
        subscription_cancel: { enabled: true, mode: "at_period_end", cancellation_reason: { enabled: true, options: ["too_expensive", "missing_features", "switched_service", "unused", "other"] } },
      },
    });
    console.log(`customer portal: ${cfg.id} (created)`);
  } else {
    console.log(`customer portal: ${portals.data[0].id} (existing, cancellation already on)`);
  }

  // Webhook
  if (hook) {
    const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
    const have = endpoints.data.find((e) => e.url === hook);
    if (have) {
      console.log(`webhook ${have.id} already points at ${hook}. Its signing secret was shown only when it was created: copy it from the dashboard if you need it.`);
    } else {
      const ep = await stripe.webhookEndpoints.create({ url: hook, enabled_events: EVENTS, description: "Swish Assistant billing (Swish+ and Swish+ Pro)" });
      console.log(`webhook ${ep.id} created for ${hook}`);
      console.log(`  STRIPE_WEBHOOK_SECRET=${ep.secret}   <- add this to .env / Vercel now, it is not shown again`);
    }
  } else {
    console.log("\nWebhook: for local testing run `stripe listen --forward-to localhost:<port>/api/stripe/webhook` and use the whsec_ it prints.");
    console.log("For a deployed site run this script again with --webhook-url https://<your-site>/api/stripe/webhook");
  }
  console.log("\nEvents the webhook must receive:\n  " + EVENTS.join("\n  "));
}

main().catch((err) => {
  console.error("Stripe setup failed:", err?.message || err);
  process.exit(1);
});
