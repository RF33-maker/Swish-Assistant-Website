import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import { BadgeCheck, Check, Lock, Minus, ShieldCheck } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { isNativeShell, money, openPlanPortal, startPlusCheckout, useMyPlan, useRefreshPlan, type MyPlan } from "@/lib/plus";
import { fetchBillingConfig } from "@/lib/billingApi";
import { track } from "@/lib/usage";

/**
 * /plus: the two paid plans side by side. Swish+ (fans and players) is
 * bought here, at the founding price for accounts made before launch; Swish+
 * Pro (coaches: the Coaches Hub and scouting, with Swish+ included) goes on
 * to /coach-access, where the coach picks their team, and a player with a
 * claimed profile goes to /plus/pro-player instead. Payment switches a plan
 * on through the Stripe webhook (server/billing); this page never grants
 * anything itself, it only waits for the plan to show up after checkout.
 *
 * In the iOS app the page lists what each plan includes but shows no price or
 * button: App Store rules forbid pointing at web checkout.
 */

type Value = string | boolean;
type Row = { label: string; free: Value; plus: Value; pro: Value };

const ROWS: Array<{ group: string; rows: Row[] }> = [
  {
    group: "Free, as it is today",
    rows: [
      { label: "Live scores, box scores, play-by-play, game flow and shot charts", free: true, plus: true, pro: true },
      { label: "Standings, leaders, team pages and game On/Off", free: true, plus: true, pro: true },
      { label: "Player profiles: every season, splits, shot zones, rankings", free: true, plus: true, pro: true },
      { label: "Player comparison and the league landscape", free: true, plus: true, pro: true },
      { label: "Follow teams and players, your For You feed, shareable cards", free: true, plus: true, pro: true },
    ],
  },
  {
    group: "Swish+ adds",
    rows: [
      { label: "Lineups for every team: best five-man units and pairs, season long", free: false, plus: true, pro: true },
      { label: "Clutch and competitive minutes, with garbage time taken out", free: false, plus: true, pro: true },
      { label: "Deeper numbers: on-court four factors, shot profile against league average", free: false, plus: true, pro: true },
      { label: "Alerts on your players and teams: tip-off, big lines, close finishes", free: "Final scores", plus: "Live", pro: "Live" },
      { label: "Ask Swish questions", free: "1 a day", plus: "10 a day", pro: "20 a day" },
    ],
  },
  {
    group: "Swish+ Pro adds",
    rows: [
      { label: "Your team's Coaches Hub: standings, lineups, trends and every game", free: false, plus: false, pro: true },
      { label: "An AI scouting report on every opponent, with the game plan and who to stop", free: false, plus: false, pro: true },
      { label: "Printable reports in your club's colours, with your own notes", free: false, plus: false, pro: true },
      { label: "Players with a claimed profile: a report on the next opponent before every game", free: false, plus: false, pro: true },
    ],
  },
];

const COLS = "grid grid-cols-[1fr_3.5rem_3.5rem_3.5rem] sm:grid-cols-[1fr_5.5rem_5.5rem_5.5rem] gap-x-2";

function Cell({ value }: { value: Value }) {
  if (value === true) return <Check className="mx-auto h-4 w-4 text-[color:var(--ch-accent)]" strokeWidth={2.5} aria-label="Included" />;
  if (value === false) return <Minus className="mx-auto h-4 w-4 text-[color:var(--ch-muted)]" aria-label="Not included" />;
  return <span className="text-[12.5px] font-medium leading-tight text-[color:var(--ch-text)]">{value}</span>;
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function Status({ plan }: { plan: MyPlan }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const native = isNativeShell();
  const pro = plan.coach;
  const forPlayer = plan.proFor === "player";
  const manage = async () => {
    setBusy(true);
    setError(null);
    try { window.location.assign(await openPlanPortal("/plus")); } catch (err: any) { setError(err?.message); setBusy(false); }
  };
  const renews = plan.expiresAt
    ? `${plan.plan === "annual" ? "Annual" : "Monthly"}${!pro && plan.founding ? ", founding price" : ""}. ${plan.cancelsAtPeriodEnd ? "Ends" : "Renews"} ${dateOf(plan.expiresAt)}.`
    : null;
  return (
    <div className="mt-8 text-center" data-testid="plus-status">
      <BadgeCheck className="mx-auto h-8 w-8 text-[color:var(--ch-accent)]" />
      <p className="mt-2 text-lg font-semibold text-[color:var(--ch-text)]">{pro ? "You have Swish+ Pro" : "You have Swish+"}</p>
      <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">
        {plan.plusSource === "role" ? "It comes with your coach or admin access." : forPlayer ? `A report on your next opponent before every game, and everything in Swish+. ${renews ?? ""}` : pro ? `Your Coaches Hub, scouting and everything in Swish+. ${renews ?? ""}` : renews}
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-3">
        {forPlayer ? (
          <Link href="/prep" className="ch-btn ch-btn-primary h-10 px-5 inline-flex">Your next opponent</Link>
        ) : pro && <Link href="/coaches-hub" className="ch-btn ch-btn-primary h-10 px-5 inline-flex">Open your Coaches Hub</Link>}
        {plan.canManageBilling && !native && plan.plusSource !== "role" && (
          <button type="button" onClick={manage} disabled={busy} className="ch-btn ch-btn-ghost h-10 px-5 inline-flex" data-testid="plus-manage">
            {busy ? "Opening…" : "Manage billing"}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-[color:var(--ch-loss)]" role="alert">{error}</p>}
      {!pro && !native && (
        <p className="mt-6 text-[13.5px] text-[color:var(--ch-text-2)]">
          Coaching a team? <Link href="/coach-access" className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Swish+ Pro</Link> adds your team's Coaches Hub and a scouting report on every opponent.
          {" "}Playing? <Link href="/plus/pro-player" className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Swish+ Pro for players</Link> adds a report on your next opponent before every game.
        </p>
      )}
    </div>
  );
}

/** One plan in the two-plan chooser: no box of its own, the two sit side by side with a rule between. */
function Tier({ name, who, blurb, price, children, testId }: { name: string; who: string; blurb: string; price: ReactNode; children: ReactNode; testId: string }) {
  return (
    <div className="flex flex-col py-6 first:pt-0 last:pb-0 sm:py-0 sm:px-6 sm:first:pl-0 sm:last:pr-0" data-testid={testId}>
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">{who}</div>
      <h2 className="mt-1 ch-display text-[1.6rem] font-bold leading-none text-[color:var(--ch-text)]">{name}</h2>
      <p className="mt-2 text-[13.5px] leading-snug text-[color:var(--ch-text-2)]">{blurb}</p>
      <div className="mt-4">{price}</div>
      <div className="mt-auto pt-5">{children}</div>
    </div>
  );
}

function Price({ amount, was, per, note }: { amount: string; was?: string; per: string; note: ReactNode }) {
  return (
    <>
      <div className="flex items-baseline gap-2">
        {was && <span className="text-lg text-[color:var(--ch-muted)] line-through tabular-nums">{was}</span>}
        <span className="ch-display text-[2.6rem] leading-none font-bold tabular-nums text-[color:var(--ch-text)]">{amount}</span>
        <span className="text-sm text-[color:var(--ch-text-2)]">a {per}</span>
      </div>
      <p className="mt-1.5 min-h-[2.5em] text-[13px] leading-snug text-[color:var(--ch-text-2)]">{note}</p>
    </>
  );
}

export default function PlusPage() {
  const { user, isLoading: authLoading } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const from = params.get("from");
  const back = from && from.startsWith("/") && !from.startsWith("//") ? from : null;
  const welcome = params.get("welcome") === "1";
  const native = isNativeShell();
  const [interval, setInterval_] = useState<"annual" | "monthly">("annual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = useMyPlan();
  const refresh = useRefreshPlan();
  // Swish+ Pro's prices (the coach plans), shared with /coach-access.
  const pro = useQuery({ queryKey: ["billing-config"], queryFn: fetchBillingConfig, staleTime: 5 * 60_000, enabled: !native });

  // Back from checkout: the webhook may land a moment after the browser does.
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (!welcome || plan.data?.plus || waited >= 10) return;
    const t = window.setTimeout(() => { refresh(); setWaited((n) => n + 1); }, 1500);
    return () => window.clearTimeout(t);
  }, [welcome, plan.data?.plus, waited, refresh]);

  const prices = plan.data?.prices ?? [];
  const chosen = prices.find((p) => p.key === interval);
  const founding = !!plan.data?.foundingEligible && !!chosen && chosen.yourAmount < chosen.amount;
  const proPlans = pro.data?.configured ? pro.data.plans : [];
  const proChosen = proPlans.find((p) => p.key === interval);
  // What a year saves against twelve months; both plans are priced the same way, so either answers it.
  const saving = (() => {
    const m = prices.find((p) => p.key === "monthly"), a = prices.find((p) => p.key === "annual");
    if (m && a) return Math.round((1 - a.yourAmount / (m.yourAmount * 12)) * 100);
    const pm = proPlans.find((p) => p.key === "monthly"), pa = proPlans.find((p) => p.key === "annual");
    return pm && pa ? Math.round((1 - pa.amount / (pm.amount * 12)) * 100) : 0;
  })();
  const returnTo = `/plus${back ? `?from=${encodeURIComponent(back)}` : ""}`;
  const per = interval === "annual" ? "year" : "month";
  const perMonth = (pence: number, currency: string) => `That's ${money(Math.round(pence / 12), currency)} a month, billed once a year.`;

  const checkout = async () => {
    setBusy(true);
    setError(null);
    track("checkout_started", { plan: `plus_${interval}` });
    try { window.location.assign(await startPlusCheckout(interval, back ?? "/plus")); } catch (err: any) { setError(err?.message || "Something went wrong. Please try again."); setBusy(false); }
  };

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Swish+ | Swish Assistant</title>
        <meta name="description" content="Swish+ adds lineups, clutch numbers, deeper stats and live alerts across British basketball. Swish+ Pro adds your team's Coaches Hub and an AI scouting report on every opponent." />
      </Helmet>
      <SiteHeader />

      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-8 md:pt-14 pb-20">
        <div className="ch-rise text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">Swish+</div>
          <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.4rem] md:text-[3.4rem] text-[color:var(--ch-text)]">Go deeper than the box score</h1>
          <p className="mt-3 text-[15px] text-[color:var(--ch-text-2)] max-w-xl mx-auto">Everything on Swish today stays free. Swish+ adds what you can't get anywhere else: lineups, clutch numbers, deeper stats and live alerts. Swish+ Pro adds your team's Coaches Hub and a scouting report on every opponent.</p>
        </div>

        {welcome && (
          <p className="mt-6 text-center text-[15px] font-semibold text-[color:var(--ch-text)]" role="status" data-testid="plus-welcome">
            {plan.data?.plus ? "Welcome to Swish+. Everything is unlocked." : waited >= 10 ? "Payment received. Swish+ can take a minute to switch on: refresh this page shortly." : "Payment received. Switching Swish+ on…"}
          </p>
        )}
        {welcome && plan.data?.plus && back && (
          <p className="mt-2 text-center"><Link href={back} className="ch-btn ch-btn-primary h-10 px-5 inline-flex">Back to where you were</Link></p>
        )}

        {plan.data?.testMode && plan.data?.configured && !native && !plan.data?.plus && (
          <div className="mt-6 rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-[13px] text-amber-900 dark:text-amber-200" data-testid="test-mode-banner">
            <strong>Test mode.</strong> Nothing is charged. Pay with card <span className="font-mono">4242 4242 4242 4242</span>, any future expiry and any 3-digit CVC.
          </div>
        )}

        {plan.isLoading || authLoading ? (
          <div className="mt-8 h-32 rounded-2xl bg-[color:var(--ch-surface-2)] animate-pulse" />
        ) : plan.data?.plus ? (
          <Status plan={plan.data} />
        ) : native ? null : !plan.data?.configured ? (
          <div className="mt-8 text-center" data-testid="plus-soon">
            <Lock className="mx-auto h-6 w-6 text-[color:var(--ch-muted)]" />
            <p className="mt-2 font-semibold text-[color:var(--ch-text)]">Swish+ opens soon</p>
            <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">{user ? "Your account is already set for the founding price." : "Make a free account now and you'll get the founding price: 20% off Swish+ for as long as you stay."}</p>
            {!user && <Link href={`/auth?tab=register&next=${encodeURIComponent(returnTo)}`} className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Create free account</Link>}
          </div>
        ) : (
          <section className="mt-8" aria-label="Choose a plan">
            <div className="flex justify-center">
              <div role="radiogroup" aria-label="Billing" className="inline-flex rounded-full border border-[color:var(--ch-border)] p-1">
                {(["annual", "monthly"] as const).map((k) => (
                  <button
                    key={k} type="button" role="radio" aria-checked={interval === k} onClick={() => setInterval_(k)} data-testid={`plus-${k}`}
                    className={`h-9 rounded-full px-4 text-sm font-semibold transition-colors ${interval === k ? "bg-[color:var(--ch-accent)] text-white" : "text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)]"}`}
                  >
                    {k === "annual" ? "Annual" : "Monthly"}
                    {k === "annual" && saving > 0 && <span className={`ml-1.5 text-[11px] font-bold ${interval === k ? "text-white/85" : "text-[color:var(--ch-accent)]"}`}>Save {saving}%</span>}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 sm:divide-x divide-[color:var(--ch-border)]">
              <Tier
                testId="tier-plus" name="Swish+" who="For fans and players"
                blurb="Lineups, clutch numbers, deeper stats, live alerts and 10 Ask Swish questions a day."
                price={chosen && (
                  <Price
                    amount={money(chosen.yourAmount, chosen.currency)} was={founding ? money(chosen.amount, chosen.currency) : undefined} per={per}
                    note={founding
                      ? <><span className="font-semibold text-[color:var(--ch-accent)]">Founding price, {plan.data?.foundingPercentOff}% off</span> for as long as you stay subscribed.</>
                      : interval === "annual" ? perMonth(chosen.yourAmount, chosen.currency) : "Billed every month. Cancel any time."}
                  />
                )}
              >
                {user ? (
                  <button type="button" onClick={checkout} disabled={!chosen || busy} className="ch-btn ch-btn-primary w-full h-12 justify-center text-[15px] disabled:opacity-50" data-testid="plus-checkout">
                    {busy ? "Taking you to checkout…" : "Get Swish+"}
                  </button>
                ) : (
                  <Link href={`/auth?tab=register&next=${encodeURIComponent(returnTo)}`} className="ch-btn ch-btn-primary w-full h-12 justify-center text-[15px]" data-testid="plus-register">Get Swish+</Link>
                )}
              </Tier>
              <Tier
                testId="tier-pro" name="Swish+ Pro" who="For coaches and players"
                blurb="Everything in Swish+. Coaches get their team's Coaches Hub and an AI scouting report on every opponent; players get a report on their next opponent before every game."
                price={proChosen ? (
                  <Price
                    amount={money(proChosen.amount, proChosen.currency)} per={per}
                    note={interval === "annual" ? perMonth(proChosen.amount, proChosen.currency) : "Billed every month. Cancel any time."}
                  />
                ) : pro.isLoading ? <div className="h-[4.6rem] rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /> : (
                  <p className="text-[13.5px] text-[color:var(--ch-text-2)]">Opening soon. Tell us about your team and we'll set you up.</p>
                )}
              >
                {proChosen ? (
                  <div className="space-y-2">
                    <Link href={`/coach-access?plan=${interval}`} className="ch-btn ch-btn-primary w-full h-12 justify-center text-[15px]" data-testid="pro-choose">Get Swish+ Pro for your team</Link>
                    <p className="text-center text-[13px] text-[color:var(--ch-text-2)]">
                      Playing, not coaching? <Link href={`/plus/pro-player?plan=${interval}`} className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline" data-testid="pro-player-choose">Get it for your player profile</Link>
                    </p>
                  </div>
                ) : (
                  <Link href="/contact-sales?topic=coach" className="ch-btn ch-btn-ghost w-full h-12 justify-center text-[15px]">Talk to us</Link>
                )}
              </Tier>
            </div>

            <div className="mt-6 space-y-2 text-center">
              {!user && (
                <p className="text-[13.5px] text-[color:var(--ch-text-2)]">Already have an account? <Link href={`/auth?next=${encodeURIComponent(returnTo)}`} className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Sign in</Link></p>
              )}
              {error && <p className="text-sm text-[color:var(--ch-loss)]" role="alert">{error}</p>}
              {params.get("plus_cancelled") && <p className="text-sm text-[color:var(--ch-text-2)]">Payment cancelled. Nothing was charged.</p>}
              <p className="text-xs text-[color:var(--ch-muted)]"><ShieldCheck className="mr-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />Cancel any time. Card details go straight to our payment provider.</p>
            </div>
          </section>
        )}

        <section className="mt-12" aria-label="What each plan includes">
          <div className={`${COLS} items-end border-b border-[color:var(--ch-border)] pb-2`}>
            <span />
            <span className="text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-muted)]">Free</span>
            <span className="text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-accent)]">Swish+</span>
            <span className="text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-accent)]">Pro</span>
          </div>
          {ROWS.map(({ group, rows }) => (
            <div key={group}>
              <h2 className="pt-6 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-text)]">{group}</h2>
              {rows.map((r) => (
                <div key={r.label} className={`${COLS} items-center border-b border-[color:var(--ch-border)] py-2.5`}>
                  <span className="text-[13.5px] sm:text-[14px] text-[color:var(--ch-text-2)]">{r.label}</span>
                  <span className="text-center"><Cell value={r.free} /></span>
                  <span className="text-center"><Cell value={r.plus} /></span>
                  <span className="text-center"><Cell value={r.pro} /></span>
                </div>
              ))}
            </div>
          ))}
        </section>

        {!native && (
          <p className="mt-10 text-center text-[13.5px] text-[color:var(--ch-text-2)]">
            Buying for a whole club or a league? <Link href="/contact-sales?topic=coach" className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Talk to us</Link>.
          </p>
        )}
      </main>
    </div>
  );
}
