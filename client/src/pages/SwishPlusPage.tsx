import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Check, Minus, X } from "lucide-react";
import HoopStage from "@/components/plus/HoopStage";
import type { HoopLook } from "@/components/plus/hoopScene";
import { useTheme } from "@/components/ThemeProvider";
import { useAuth } from "@/hooks/use-auth";
import { goBack } from "@/lib/appHistory";
import { claimEntry, useMyClaim } from "@/lib/playerClaims";
import { usePlusAccess } from "@/lib/plus";
import { track } from "@/lib/usage";
import {
  PLAN_FEATURES, PLUS_ON_SALE, SWISH_PLANS, pounds, yearlySaving,
  type Billing, type Included, type PlanFeature, type PlanId,
} from "@/lib/plusPlans";

/**
 * /plus — what Swish+ adds, shown by flipping between plans. The Swish hoop is
 * grey on Free, orange with silver blocks on Swish+ and all orange on
 * Performance (players and coaches). The list underneath stays put
 * and its rows light up or dim, so the difference is what moves. Opens over
 * the whole app from anywhere that mentions Swish+.
 *
 * Nothing is sold here yet (PLUS_ON_SALE): that needs Apple's in-app purchase,
 * and the app may never send anyone to pay on the website.
 */

const ORANGE = "#f9730c";

function looksFor(dark: boolean): HoopLook[] {
  return [
    { outside: dark ? "#565b64" : "#8a909b", blocks: dark ? "#565b64" : "#8a909b", metalness: 0.25, roughness: 0.62, shine: 0.15 },
    { outside: ORANGE, blocks: dark ? "#eef1f5" : "#c9ced6", metalness: 0.35, roughness: 0.28, shine: 1 },
    { outside: ORANGE, blocks: ORANGE, metalness: 0.4, roughness: 0.22, shine: 1 },
  ];
}

const GLOW: Record<PlanId, string> = { free: "#8b93a1", plus: "#ff9d4d", performance: "#ff6a00" };

function Mark({ value }: { value: Included }) {
  if (value === true) {
    return (
      <span className="plus-mark grid h-6 w-6 place-items-center rounded-full bg-[color:var(--ch-accent)] text-white">
        <Check className="h-3.5 w-3.5" strokeWidth={3} aria-label="Included" />
      </span>
    );
  }
  if (value === false) return <Minus className="h-4 w-4 text-[color:var(--ch-muted)]" aria-label="Not included" />;
  return <span key={value} className="plus-mark text-[16px] font-bold text-[color:var(--ch-text)]">{value}</span>;
}

function FeatureRow({ feature, plan, order }: { feature: PlanFeature; plan: PlanId; order: number }) {
  const value = feature.in[plan];
  return (
    <li
      className="flex items-center gap-4 border-b border-[color:var(--ch-border)] py-3 last:border-b-0"
      style={{ "--row-delay": `${value ? order * 35 : 0}ms` } as CSSProperties}
    >
      <div className={`plus-row min-w-0 flex-1 ${value ? "" : "opacity-40"}`}>
        <div className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{feature.label}</div>
        {feature.detail && <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{feature.detail}</div>}
      </div>
      <span className="flex min-w-[2rem] shrink-0 justify-center"><Mark value={value} /></span>
    </li>
  );
}

const isPlan = (v: string | null): v is PlanId => SWISH_PLANS.some((p) => p.id === v);

export default function SwishPlusPage() {
  const [location, setLocation] = useLocation();
  const asked = new URLSearchParams(useSearch()).get("plan");
  const [planId, setPlanId] = useState<PlanId>(isPlan(asked) ? asked : "plus");
  const [billing, setBilling] = useState<Billing>("yearly");
  const [celebrate, setCelebrate] = useState(0);
  const [tapped, setTapped] = useState<PlanId | null>(null);
  const { theme } = useTheme();
  const { user } = useAuth();
  const { hasPlus } = usePlusAccess();
  const { data: claim } = useMyClaim(user?.id);
  const claimed = claimEntry(claim).state === "approved";

  const index = SWISH_PLANS.findIndex((p) => p.id === planId);
  const plan = SWISH_PLANS[index];
  const have = planId === "plus" && hasPlus;
  const close = () => goBack(location, setLocation);
  const pick = (i: number) => setPlanId(SWISH_PLANS[i].id);

  const onKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (index + dir + SWISH_PLANS.length) % SWISH_PLANS.length;
    pick(next);
    e.currentTarget.querySelectorAll<HTMLButtonElement>("[role='radio']")[next]?.focus();
  };

  const onMain = () => {
    if (planId === "free" || have) return close();
    setCelebrate((n) => n + 1);
    setTapped(planId);
    track("plan_tapped", { plan: planId });
  };

  return (
    <div className="sa-pro fixed inset-0 z-[60] flex flex-col" data-testid="swish-plus-page" data-plan={planId}>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="relative mx-auto max-w-[480px] px-5 pb-8 pt-[max(12px,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute right-4 max-[699px]:right-[max(1rem,env(safe-area-inset-right))] top-[max(12px,env(safe-area-inset-top))] z-10 grid h-10 w-10 place-items-center rounded-full bg-[color:var(--ch-surface-3)] text-[color:var(--ch-text)]"
            data-testid="plus-close"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>

          <h1 key={planId} className="plus-rise ch-display pt-1.5 text-center text-[2.1rem] font-bold leading-none tracking-tight text-[color:var(--ch-text)]" aria-live="polite">
            {plan.name}
          </h1>

          <div className="relative -mx-5 mt-1 h-[min(300px,36vh)]">
            {SWISH_PLANS.map((p) => (
              <span
                key={p.id}
                aria-hidden="true"
                className="plus-glow pointer-events-none absolute left-1/2 top-1/2 aspect-square h-[112%]"
                style={{
                  opacity: p.id === planId ? (p.id === "free" ? 0.35 : 1) : 0,
                  background: `radial-gradient(closest-side, color-mix(in srgb, ${GLOW[p.id]} 42%, transparent), color-mix(in srgb, ${GLOW[p.id]} 13%, transparent) 55%, transparent)`,
                }}
              />
            ))}
            <HoopStage
              looks={looksFor(theme === "dark")}
              active={index}
              celebrate={celebrate}
              onPick={pick}
              flatFilter={planId === "free" ? "grayscale(1)" : undefined}
            />
          </div>

          <div
            role="radiogroup"
            aria-label="Plan"
            onKeyDown={onKeys}
            className="relative grid grid-cols-3 rounded-full bg-[color:var(--ch-surface-3)] p-1"
          >
            <span
              aria-hidden="true"
              className="plus-thumb pointer-events-none absolute bottom-1 left-1 top-1 w-[calc((100%-8px)/3)] rounded-full bg-[color:var(--ch-surface)] shadow-[0_1px_4px_rgba(0,0,0,.2)] dark:bg-white/15"
              style={{ transform: `translateX(${index * 100}%)` }}
            />
            {SWISH_PLANS.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={i === index}
                tabIndex={i === index ? 0 : -1}
                onClick={() => pick(i)}
                className={`relative z-10 h-11 rounded-full text-[14.5px] font-semibold transition-colors duration-300 ${i === index ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}
                data-testid={`plus-tab-${p.id}`}
              >
                {p.tab}
              </button>
            ))}
          </div>

          {/* Same height on every plan, so the list below never moves as you flip. */}
          <div className="mt-5 flex min-h-[58px] items-start justify-between gap-3">
            <div key={`${planId}-${billing}`} className="plus-rise">
              <div className="flex items-baseline gap-1.5">
                <span className="ch-display text-[2.1rem] font-bold leading-none tracking-tight text-[color:var(--ch-text)]">{pounds(plan.price[billing])}</span>
                {planId !== "free" && <span className="text-[14px] text-[color:var(--ch-text-2)]">a {billing === "yearly" ? "year" : "month"}</span>}
              </div>
              {planId !== "free" && billing === "yearly" && (
                <div className="mt-1.5 text-[13px] text-[color:var(--ch-text-2)]">
                  {pounds(plan.price.yearly / 12)} a month, saves {yearlySaving(plan)}%
                </div>
              )}
            </div>
            {planId !== "free" && (
              <div role="radiogroup" aria-label="Billing" className="flex shrink-0 gap-4 pt-1">
                {(["monthly", "yearly"] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    role="radio"
                    aria-checked={billing === b}
                    onClick={() => setBilling(b)}
                    className={`relative pb-1.5 text-[14px] font-semibold before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] ${
                      billing === b ? "border-b-2 border-[color:var(--ch-accent)] text-[color:var(--ch-text)]" : "border-b-2 border-transparent text-[color:var(--ch-text-2)]"
                    }`}
                  >
                    {b === "monthly" ? "Monthly" : "Yearly"}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p key={`${planId}-blurb`} className="plus-rise mt-3 min-h-[42px] text-[15px] leading-snug text-[color:var(--ch-text-2)]">{plan.blurb}</p>

          {PLAN_FEATURES.map(({ title, features }, g) => (
            <section key={title} className={g === 0 ? "mt-6" : "mt-7"}>
              <h2 className="ch-section-title border-b border-[color:var(--ch-border)] pb-2">{title}</h2>
              <ul>
                {features.map((f, i) => <FeatureRow key={f.label} feature={f} plan={planId} order={i} />)}
              </ul>
              {title === "Performance" && planId === "performance" && !claimed && (
                <p className="mt-3 text-[13.5px] leading-snug text-[color:var(--ch-text-2)]">
                  Players: claim your profile first, so we know who you play for.{" "}
                  <Link href={user ? "/claim" : "/auth"} className="font-semibold text-[color:var(--ch-accent)]">Claim it</Link>
                </p>
              )}
            </section>
          ))}
        </div>
      </div>

      <div className="border-t border-[color:var(--ch-border)] bg-[color:var(--ch-bg)] px-5 pb-[max(14px,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto max-w-[480px]">
          <button
            type="button"
            onClick={onMain}
            className={`h-[52px] w-full rounded-full text-[16px] font-semibold transition-[background-color,color,transform] duration-300 active:scale-[0.98] ${
              planId === "free" || have ? "bg-[color:var(--ch-surface-3)] text-[color:var(--ch-text)]" : "bg-[color:var(--ch-accent)] text-white"
            }`}
            data-testid="plus-main"
          >
            {planId === "free" ? "Stay on Free" : have ? "You have Swish+" : `Get ${plan.name}`}
          </button>
          <p className="mt-2 min-h-[18px] text-center text-[12.5px] text-[color:var(--ch-text-2)]" role="status">
            {planId === "free" || have || PLUS_ON_SALE ? "" : tapped === planId ? `${plan.name} isn't on sale yet. Nothing has been charged.` : "Opening soon"}
          </p>
        </div>
      </div>
    </div>
  );
}
