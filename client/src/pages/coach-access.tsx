import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Helmet } from "react-helmet-async";
import { BadgeCheck, Check, FileText, Lock, Plus, Search, ShieldCheck, Sparkles, Users, X } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { fetchBillingConfig, fetchMyAccess, formatMoney, startCheckout, type PlanOffer } from "@/lib/billingApi";
import { isNativeApp } from "@/lib/nativeApp";
import { SwishLoader } from "@/components/ui/swish-loader";
import { useMyPlan } from "@/lib/plus";
import { newestSeasonFirst } from "@shared/competitionSeason";

/**
 * /coach-access: Swish+ Pro for coaches. A coach picks their team and monthly
 * or annual, signs in (or makes a free account), and pays on Stripe's own
 * checkout page. Payment turns the coach role on through the Stripe webhook
 * (server/billing), so this page never grants anything itself.
 */

interface TeamChoice { team_id: string; name: string; competition: string; season: string | null }

const WHAT_YOU_GET = [
  { icon: Users, text: "Your team's Coaches Hub: standings, lineups, trends and every game" },
  { icon: Sparkles, text: "An AI scouting report on every opponent, with the game plan and who to stop" },
  { icon: FileText, text: "Printable reports in your club's colours, with your own notes added" },
  { icon: Plus, text: "Swish+ included at no extra cost: lineups for every team, clutch numbers, live alerts and more Ask Swish questions" },
];

function useTeamSearch(query: string) {
  return useQuery<TeamChoice[]>({
    queryKey: ["coach-team-search", query],
    enabled: query.trim().length >= 2,
    staleTime: 60_000,
    queryFn: async () => {
      const { data: teams } = await supabase.from("teams").select("team_id, name, league_id").ilike("name", `%${query.trim().replace(/[%_,]/g, "")}%`).limit(40);
      const ids = Array.from(new Set((teams || []).map((t: any) => t.league_id).filter(Boolean)));
      const { data: comps } = ids.length ? await supabase.from("competitions").select("league_id, name, season, is_public").in("league_id", ids) : { data: [] as any[] };
      const byId = new Map((comps || []).map((c: any) => [c.league_id, c]));
      return (teams || [])
        .map((t: any) => ({ t, c: byId.get(t.league_id) as any }))
        .filter(({ c }) => c && c.is_public)
        .map(({ t, c }) => ({ team_id: t.team_id, name: t.name, competition: c.name, season: c.season ?? null }))
        .sort((a, b) =>
          newestSeasonFirst({ season: a.season, name: a.competition }, { season: b.season, name: b.competition }) ||
          a.name.localeCompare(b.name))
        .slice(0, 10);
    },
  });
}

function PlanCard({ offer, selected, onSelect, badge, note }: { offer: PlanOffer; selected: boolean; onSelect: () => void; badge?: string; note: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      data-testid={`plan-${offer.key}`}
      className={`relative text-left rounded-2xl border p-5 transition-all ${selected ? "border-[color:var(--ch-accent)] bg-[color:var(--ch-accent-soft)] ring-2 ring-[color:var(--ch-accent)]" : "border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] hover:border-[color:var(--ch-border-strong)]"}`}
    >
      {badge && <span className="absolute -top-2.5 right-4 rounded-full bg-[color:var(--ch-accent)] px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white">{badge}</span>}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-[color:var(--ch-text)]">{offer.label}</span>
        <span className={`h-5 w-5 rounded-full border flex items-center justify-center ${selected ? "bg-[color:var(--ch-accent)] border-transparent text-white" : "border-[color:var(--ch-border-strong)]"}`}>
          {selected && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="ch-display text-[2.4rem] font-bold leading-none tabular-nums text-[color:var(--ch-text)]">{formatMoney(offer.amount, offer.currency)}</span>
        <span className="text-sm text-[color:var(--ch-muted)]">{offer.interval === "month" ? "a month" : "a year"}</span>
      </div>
      <p className="mt-2 text-[13px] text-[color:var(--ch-text-2)]">{note}</p>
    </button>
  );
}

/**
 * In the app: Apple doesn't allow selling these outside its own in-app
 * purchase, or pointing people to where they're sold, so the app only says
 * where a plan you already have lives.
 */
function NotInTheApp() {
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Coach access | Swish Assistant</title>
      </Helmet>
      <SiteHeader />
      <main className="max-w-xl mx-auto px-5 pt-8 pb-20">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">For coaches</div>
        <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] text-[color:var(--ch-text)]">Coach plans</h1>
        <p className="mt-3 text-[15px] text-[color:var(--ch-text-2)]">Coach plans can't be bought in the app. If your team already has one, your scouting reports are in the Coaches Hub.</p>
        <Link href="/coaches-hub" className="mt-5 inline-flex h-11 items-center rounded-full bg-orange-500 px-5 text-sm font-semibold text-white">
          Open the Coaches Hub
        </Link>
      </main>
    </div>
  );
}

export default function CoachAccessPage() {
  return isNativeApp ? <NotInTheApp /> : <CoachAccess />;
}

function CoachAccess() {
  const { user, isLoading: authLoading } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const [plan, setPlan] = useState<"monthly" | "annual">(params.get("plan") === "monthly" ? "monthly" : "annual");
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState<TeamChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const config = useQuery({ queryKey: ["billing-config"], queryFn: fetchBillingConfig, staleTime: 5 * 60_000 });
  const mine = useQuery({ queryKey: ["billing-mine", user?.id], queryFn: fetchMyAccess, enabled: !!user, staleTime: 30_000 });
  // Someone paying for Swish+ themselves: Pro includes it, so that subscription stops renewing (handlers.ts).
  const myPlan = useMyPlan(!!user);
  const ownPlus = myPlan.data?.plusSource === "stripe";
  const results = useTeamSearch(search);

  // A team picked before signing in (or before a cancelled payment) comes back in the address.
  useEffect(() => {
    const id = params.get("team");
    if (!id || team) return;
    (async () => {
      const { data: t } = await supabase.from("teams").select("team_id, name, league_id").eq("team_id", id).maybeSingle();
      if (!t) return;
      const { data: c } = await supabase.from("competitions").select("name, season, is_public").eq("league_id", t.league_id).maybeSingle();
      if (c?.is_public) setTeam({ team_id: t.team_id, name: t.name, competition: c.name, season: c.season ?? null });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const offers = config.data?.plans ?? [];
  const monthly = offers.find((o) => o.key === "monthly");
  const annual = offers.find((o) => o.key === "annual");
  const selected = plan === "monthly" ? monthly : annual;
  // What a year costs against twelve months.
  const saving = monthly && annual ? Math.round((1 - annual.amount / (monthly.amount * 12)) * 100) : 0;

  const returnTo = `/coach-access?plan=${plan}${team ? `&team=${team.team_id}` : ""}`;
  const live = mine.data?.access?.live;

  const checkout = async () => {
    if (!team || !selected) return;
    setBusy(true);
    setError(null);
    try {
      window.location.assign(await startCheckout(plan, team.team_id));
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Swish+ Pro for coaches | Swish Assistant</title>
        <meta name="description" content="Swish+ Pro gives your team the Coaches Hub and an AI scouting report on every opponent, with Swish+ included. Monthly or annual." />
      </Helmet>
      <SiteHeader />

      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-8 md:pt-14 pb-20">
        <div className="ch-rise text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">Swish+ Pro · For coaches</div>
          <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.4rem] md:text-[3.4rem] text-[color:var(--ch-text)]">Know every opponent before tip-off</h1>
          <p className="mt-3 text-[15px] text-[color:var(--ch-text-2)] max-w-xl mx-auto">Your team's own Coaches Hub and an AI scouting report for every game, in your club's colours, with everything in Swish+ included. Set up in about two minutes.</p>
        </div>

        {config.data?.testMode && (
          <div className="mt-6 rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-[13px] text-amber-900 dark:text-amber-200" data-testid="test-mode-banner">
            <strong>Test mode.</strong> Nothing is charged. Pay with card <span className="font-mono">4242 4242 4242 4242</span>, any future expiry and any 3-digit CVC.
          </div>
        )}

        <ul className="ch-rise mt-8 grid gap-2.5" style={{ animationDelay: "40ms" }}>
          {WHAT_YOU_GET.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-3 text-[14px] text-[color:var(--ch-text-2)]">
              <span className="mt-0.5 h-6 w-6 shrink-0 rounded-lg flex items-center justify-center bg-[color:var(--ch-accent-soft)] text-[color:var(--ch-accent)]"><Icon className="h-3.5 w-3.5" /></span>
              {text}
            </li>
          ))}
        </ul>

        {config.isLoading ? (
          <SwishLoader label="Loading plans" className="mt-8 min-h-[160px]" />
        ) : !config.data?.configured ? (
          <div className="ch-card mt-8 p-6 text-center">
            <Lock className="mx-auto h-6 w-6 text-[color:var(--ch-muted)]" />
            <p className="mt-2 font-semibold text-[color:var(--ch-text)]">Swish+ Pro opens soon</p>
            <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">We are finishing payments. Get in touch and we will set your team up.</p>
            <Link href="/contact-sales?topic=coach" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Talk to us</Link>
          </div>
        ) : live ? (
          <div className="ch-card mt-8 p-6 text-center" data-testid="already-subscribed">
            <BadgeCheck className="mx-auto h-7 w-7 text-[color:var(--ch-win)]" />
            <p className="mt-2 font-semibold text-[color:var(--ch-text)]">You already have Swish+ Pro for {mine.data?.access?.teamName}</p>
            <Link href="/coaches-hub" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Open your Coaches Hub</Link>
          </div>
        ) : (
          <section className="mt-8 space-y-7" aria-label="Choose your plan and team">
            <div>
              <h2 className="text-sm font-semibold text-[color:var(--ch-text)] mb-3"><span className="text-[color:var(--ch-accent)] mr-1.5">1</span> Choose a plan</h2>
              <div role="radiogroup" aria-label="Plan" className="grid sm:grid-cols-2 gap-3.5">
                {annual && (
                  <PlanCard
                    offer={annual} selected={plan === "annual"} onSelect={() => setPlan("annual")}
                    badge={saving > 0 ? `Save ${saving}%` : undefined}
                    note={`That's ${formatMoney(Math.round(annual.amount / 12), annual.currency)} a month, billed once a year. Cancel any time and keep access to the end of the year.`}
                  />
                )}
                {monthly && <PlanCard offer={monthly} selected={plan === "monthly"} onSelect={() => setPlan("monthly")} note="Renews every month. Cancel any time and keep access to the end of the month." />}
              </div>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-[color:var(--ch-text)] mb-3"><span className="text-[color:var(--ch-accent)] mr-1.5">2</span> Find your team</h2>
              {team ? (
                <div className="ch-tile flex items-center justify-between gap-3 px-4 py-3" data-testid="chosen-team">
                  <div className="min-w-0">
                    <p className="font-semibold text-[color:var(--ch-text)] truncate">{team.name}</p>
                    <p className="text-xs text-[color:var(--ch-muted)] truncate">{team.competition}{team.season ? ` · ${team.season}` : ""}</p>
                  </div>
                  <button type="button" onClick={() => setTeam(null)} className="ch-btn ch-btn-ghost h-8 px-2.5 text-xs" aria-label="Choose a different team"><X className="h-3.5 w-3.5" /> Change</button>
                </div>
              ) : (
                <div>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[color:var(--ch-muted)]" />
                    <input
                      value={search} onChange={(e) => setSearch(e.target.value)} type="search" autoComplete="off" data-testid="team-search"
                      placeholder="Search your team, for example Valur" className="ch-input h-11 w-full pl-9 pr-3 text-sm"
                    />
                  </div>
                  {search.trim().length >= 2 && (
                    <ul className="mt-2 divide-y divide-[color:var(--ch-border)] rounded-xl border border-[color:var(--ch-border)] overflow-hidden bg-[color:var(--ch-surface)]">
                      {(results.data ?? []).map((t) => (
                        <li key={t.team_id}>
                          <button type="button" onClick={() => { setTeam(t); setSearch(""); }} className="w-full text-left px-4 py-2.5 hover:bg-[color:var(--ch-surface-2)] flex items-center justify-between gap-3" data-testid="team-result">
                            <span className="font-medium text-[color:var(--ch-text)] truncate">{t.name}</span>
                            <span className="text-xs text-[color:var(--ch-muted)] truncate">{t.competition}{t.season ? ` · ${t.season}` : ""}</span>
                          </button>
                        </li>
                      ))}
                      {!results.isLoading && (results.data ?? []).length === 0 && <li className="px-4 py-3 text-sm text-[color:var(--ch-muted)]">No team found. Can't see yours? <Link href="/contact-sales?topic=coach" className="underline">Tell us</Link>.</li>}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-[color:var(--ch-muted)]">Pick the team in the league you coach in. Your access opens straight into that league.</p>
                </div>
              )}
            </div>

            <div>
              <h2 className="text-sm font-semibold text-[color:var(--ch-text)] mb-3"><span className="text-[color:var(--ch-accent)] mr-1.5">3</span> Pay securely</h2>
              {authLoading ? null : !user ? (
                <div className="ch-card p-5 space-y-3" data-testid="signin-first">
                  <p className="text-sm text-[color:var(--ch-text-2)]">Create a free account (or sign in) so your access is tied to you. You will come straight back here.</p>
                  <div className="flex flex-wrap gap-3">
                    <Link href={`/auth?tab=register&next=${encodeURIComponent(returnTo)}`} className="ch-btn ch-btn-primary h-11 px-5">Create free account</Link>
                    <Link href={`/auth?next=${encodeURIComponent(returnTo)}`} className="ch-btn ch-btn-ghost h-11 px-5">I already have one</Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button" disabled={!team || !selected || busy} onClick={checkout} data-testid="checkout-button"
                    className="ch-btn ch-btn-primary w-full h-12 justify-center text-[15px] disabled:opacity-50"
                  >
                    <Lock className="h-4 w-4" />
                    {busy ? "Taking you to checkout…" : !team ? "Choose your team to continue" : `Continue to payment: ${selected ? formatMoney(selected.amount, selected.currency) : ""}${plan === "monthly" ? " a month" : " a year"}`}
                  </button>
                  {error && <p className="text-sm text-[color:var(--ch-loss)]" role="alert" data-testid="checkout-error">{error}</p>}
                  {ownPlus && (
                    <p className="text-[13px] text-[color:var(--ch-text-2)]" data-testid="own-plus-note">
                      You pay for Swish+ already. Pro includes it, so your Swish+ stops renewing when Pro starts. You keep it until the time you've paid for runs out.
                    </p>
                  )}
                  <p className="flex items-center justify-center gap-1.5 text-xs text-[color:var(--ch-muted)]"><ShieldCheck className="h-3.5 w-3.5" /> Card details go straight to our payment provider. We never see or store them.</p>
                </div>
              )}
              {params.get("cancelled") && <p className="mt-3 text-sm text-[color:var(--ch-text-2)]">Payment cancelled. Nothing was charged. You can pick up where you left off.</p>}
            </div>

            <p className="text-xs text-[color:var(--ch-muted)]">Questions, coaching more than one team, or buying for a whole club? <Link href="/contact-sales?topic=coach" className="underline">Talk to us</Link>.</p>
          </section>
        )}
      </main>
    </div>
  );
}
