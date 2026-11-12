import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Helmet } from "react-helmet-async";
import { BadgeCheck, Check, Lock, ShieldCheck } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { fetchBillingConfig, formatMoney, type PlanOffer } from "@/lib/billingApi";
import { isNativeShell, useMyPlan } from "@/lib/plus";
import { fixtureWhen, startProPlayerCheckout, usePrep } from "@/lib/prep";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * /plus/pro-player: Swish+ Pro for a player with a claimed profile. The team is
 * the one on their profile (the team in their latest game), so there is no
 * team search, and buying it gives no coach role and no Coaches Hub: it gives a
 * quick report on the next opponent before every game, with Swish+ included.
 * Payment switches it on through the Stripe webhook (server/billing/plusHandlers.ts).
 *
 * In the iOS app the page only lists what Pro includes: App Store rules forbid
 * prices and web checkout there.
 */

const INCLUDES = [
  "A report on your next opponent before every game, on your prep page and in your inbox every Wednesday",
  "Their top five players: each one's numbers, strengths and weaknesses, measured against the rest of the league",
  "How the team plays: what it's good at and where it struggles, ranked against the league",
  "Their shot profile: where their shots come from, how well they make them, and what they give up",
  "Everything in Swish+: lineups, clutch numbers, deeper stats and more Ask Swish questions",
];

function PlanChoice({ offer, selected, onSelect, note, badge }: { offer: PlanOffer; selected: boolean; onSelect: () => void; note: string; badge?: string }) {
  return (
    <button
      type="button" role="radio" aria-checked={selected} onClick={onSelect} data-testid={`pro-player-${offer.key}`}
      className={`relative text-left rounded-2xl border p-4 transition-all ${selected ? "border-[color:var(--ch-accent)] ring-2 ring-[color:var(--ch-accent)]" : "border-[color:var(--ch-border)] hover:border-[color:var(--ch-border-strong)]"}`}
    >
      {badge && <span className="absolute -top-2.5 right-4 rounded-full bg-[color:var(--ch-accent)] px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white">{badge}</span>}
      <span className="text-sm font-semibold text-[color:var(--ch-text)]">{offer.label}</span>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="ch-display text-[2rem] font-bold leading-none tabular-nums text-[color:var(--ch-text)]">{formatMoney(offer.amount, offer.currency)}</span>
        <span className="text-sm text-[color:var(--ch-text-2)]">{offer.interval === "month" ? "a month" : "a year"}</span>
      </div>
      <p className="mt-1.5 text-[12.5px] leading-snug text-[color:var(--ch-text-2)]">{note}</p>
    </button>
  );
}

export default function ProPlayerPage() {
  const { user, isLoading: authLoading } = useAuth();
  const native = isNativeShell();
  const params = new URLSearchParams(window.location.search);
  const [plan, setPlan] = useState<"monthly" | "annual">(params.get("plan") === "monthly" ? "monthly" : "annual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const config = useQuery({ queryKey: ["billing-config"], queryFn: fetchBillingConfig, staleTime: 5 * 60_000, enabled: !native });
  const myPlan = useMyPlan(!!user);
  const prep = usePrep({ lite: true });
  const offers = config.data?.configured ? config.data.plans : [];
  const monthly = offers.find((o) => o.key === "monthly");
  const annual = offers.find((o) => o.key === "annual");
  const selected = plan === "monthly" ? monthly : annual;
  const saving = monthly && annual ? Math.round((1 - annual.amount / (monthly.amount * 12)) * 100) : 0;
  const ownPlus = myPlan.data?.plusSource === "stripe";
  const d = prep.data;
  const returnTo = `/plus/pro-player?plan=${plan}`;

  const checkout = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign(await startProPlayerCheckout(plan));
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Please try again.");
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (authLoading || (user && (prep.isLoading || myPlan.isLoading))) {
    body = <div className="mt-8 h-32 rounded-2xl bg-[color:var(--ch-surface-2)] animate-pulse" />;
  } else if (d?.pro || myPlan.data?.coach) {
    body = (
      <div className="mt-8 text-center" data-testid="pro-player-have">
        <BadgeCheck className="mx-auto h-7 w-7 text-[color:var(--ch-accent)]" />
        <p className="mt-2 font-semibold text-[color:var(--ch-text)]">You have Swish+ Pro</p>
        {d?.claim ? (
          <Link href="/prep" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Open your prep report</Link>
        ) : (
          <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">Claim your player profile and your prep report appears here.</p>
        )}
      </div>
    );
  } else if (native) {
    body = null;
  } else if (!user) {
    body = (
      <div className="mt-8 space-y-3 text-center" data-testid="pro-player-signin">
        <p className="text-sm text-[color:var(--ch-text-2)]">Sign in with the account your player profile is claimed on.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link href={`/auth?next=${encodeURIComponent(returnTo)}`} className="ch-btn ch-btn-primary h-11 px-5">Sign in</Link>
          <Link href={`/auth?tab=register&next=${encodeURIComponent("/claim")}`} className="ch-btn ch-btn-ghost h-11 px-5">Create an account</Link>
        </div>
      </div>
    );
  } else if (!d?.claim) {
    body = (
      <div className="mt-8 text-center" data-testid="pro-player-claim-first">
        <p className="font-semibold text-[color:var(--ch-text)]">Claim your player profile first</p>
        <p className="mt-1 text-sm text-[color:var(--ch-text-2)] max-w-md mx-auto">The report follows the team on your profile, so it needs a claimed profile to know which games are yours.</p>
        <Link href="/claim" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Claim your profile</Link>
      </div>
    );
  } else if (config.isLoading) {
    body = <div className="mt-8 h-32 rounded-2xl bg-[color:var(--ch-surface-2)] animate-pulse" />;
  } else if (!offers.length) {
    body = (
      <div className="mt-8 text-center" data-testid="pro-player-soon">
        <Lock className="mx-auto h-6 w-6 text-[color:var(--ch-muted)]" />
        <p className="mt-2 font-semibold text-[color:var(--ch-text)]">Swish+ Pro opens soon</p>
        <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">We are finishing payments.</p>
      </div>
    );
  } else {
    const team = d.team ? clubDisplayName(d.team.name) : null;
    body = (
      <section className="mt-8 space-y-7" aria-label="Choose a plan">
        <div data-testid="pro-player-team">
          <h2 className="ch-section-title">Your team</h2>
          {team ? (
            <p className="mt-2 text-[15px] text-[color:var(--ch-text)]">
              <span className="font-semibold">{team}</span>
              {d.team?.competition && <span className="text-[color:var(--ch-text-2)]"> · {d.team.competition}</span>}
            </p>
          ) : (
            <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">We can't see a team on your profile yet.</p>
          )}
          <p className="mt-1 text-[13px] text-[color:var(--ch-text-2)]">
            {d.fixture
              ? <>Next game: {d.fixture.home ? "v" : "at"} {clubDisplayName(d.fixture.opponent)}, {fixtureWhen(d.fixture.matchtime)}.</>
              : "No game on the schedule in the next three weeks."}{" "}
            From your profile ({d.claim.playerName}), the team in your latest game.
          </p>
        </div>

        <div>
          <h2 className="ch-section-title">Choose a plan</h2>
          <div role="radiogroup" aria-label="Plan" className="mt-3 grid sm:grid-cols-2 gap-3">
            {annual && <PlanChoice offer={annual} selected={plan === "annual"} onSelect={() => setPlan("annual")} badge={saving > 0 ? `Save ${saving}%` : undefined} note={`That's ${formatMoney(Math.round(annual.amount / 12), annual.currency)} a month, billed once a year.`} />}
            {monthly && <PlanChoice offer={monthly} selected={plan === "monthly"} onSelect={() => setPlan("monthly")} note="Renews every month. Cancel any time." />}
          </div>
        </div>

        <div className="space-y-3">
          {config.data?.testMode && (
            <p className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-[13px] text-amber-900 dark:text-amber-200" data-testid="test-mode-banner">
              <strong>Test mode.</strong> Nothing is charged. Pay with card <span className="font-mono">4242 4242 4242 4242</span>, any future expiry and any 3-digit CVC.
            </p>
          )}
          <button
            type="button" onClick={checkout} disabled={!selected || !team || busy} data-testid="pro-player-checkout"
            className="ch-btn ch-btn-primary w-full h-12 justify-center text-[15px] disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {busy ? "Taking you to checkout…" : `Continue to payment: ${selected ? formatMoney(selected.amount, selected.currency) : ""} ${plan === "monthly" ? "a month" : "a year"}`}
          </button>
          {error && <p className="text-sm text-[color:var(--ch-loss)]" role="alert">{error}</p>}
          {params.get("cancelled") && <p className="text-sm text-[color:var(--ch-text-2)]">Payment cancelled. Nothing was charged.</p>}
          {ownPlus && (
            <p className="text-[13px] text-[color:var(--ch-text-2)]" data-testid="own-plus-note">
              You pay for Swish+ already. Pro includes it, so your Swish+ stops renewing when Pro starts. You keep it until the time you've paid for runs out.
            </p>
          )}
          <p className="flex items-center justify-center gap-1.5 text-xs text-[color:var(--ch-muted)]"><ShieldCheck className="h-3.5 w-3.5" /> Cancel any time. Card details go straight to our payment provider.</p>
        </div>
      </section>
    );
  }

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Swish+ Pro for players | Swish Assistant</title>
        <meta name="description" content="Swish+ Pro for players: a quick report on your next opponent before every game, with their top five players' strengths and weaknesses, how the team plays and their shot profile. Swish+ included." />
      </Helmet>
      <SiteHeader />
      <main className="max-w-2xl mx-auto px-4 md:px-6 pt-8 md:pt-14 pb-20">
        <div className="ch-rise">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">Swish+ Pro · For players</div>
          <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.2rem] md:text-[3rem] text-[color:var(--ch-text)]">Know who you're playing next</h1>
          <p className="mt-3 text-[15px] text-[color:var(--ch-text-2)] max-w-xl">A short read on your next opponent before every game, built from their numbers.</p>
        </div>
        <ul className="ch-rise mt-6 border-t border-[color:var(--ch-border)]" style={{ animationDelay: "40ms" }}>
          {INCLUDES.map((text) => (
            <li key={text} className="flex items-start gap-2.5 border-b border-[color:var(--ch-border)] py-2.5 text-[14px] text-[color:var(--ch-text-2)]">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--ch-accent)]" strokeWidth={2.5} />
              {text}
            </li>
          ))}
        </ul>
        {body}
        {!native && (
          <p className="mt-10 text-[13.5px] text-[color:var(--ch-text-2)]">
            Coaching a team? <Link href="/coach-access" className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Swish+ Pro for coaches</Link> adds your team's Coaches Hub and a scouting report on every opponent.
          </p>
        )}
      </main>
    </div>
  );
}
