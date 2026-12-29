import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "wouter";
import { Ban, MousePointerClick, UserRoundX } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useConsentChoice } from "@/hooks/use-analytics-consent";
import { appOnboardingQueued } from "@/lib/appOnboarding";
import { appTourQueued } from "@/lib/appTour";
import { storeChoice, usageConfigured, type ConsentChoice } from "@/lib/usageConsent";

/**
 * "May we count how you use Swish?" in the app. New accounts are asked in the
 * first-run setup (AppOnboarding's usage step); this sheet asks accounts that
 * were set up before the question existed, or skipped past it. Once only:
 * closing it any other way counts as no.
 */

export const USAGE_TITLE = "Help us improve Swish?";
export const USAGE_TEXT = "Let us count which screens and features you use, so we know what to work on next.";

const POINTS = [
  { icon: MousePointerClick, title: "What we count", text: "Screens you open, actions like following, sharing and making picks, and crash reports on iPhone." },
  { icon: UserRoundX, title: "What we leave out", text: "Your name, your email and the questions you ask. Counts are linked to your account by a code." },
  { icon: Ban, title: "Never for adverts", text: "We don't sell it or use it to target you." },
];

export function UsagePoints() {
  return (
    <ul className="space-y-4">
      {POINTS.map(({ icon: Icon, title, text }) => (
        <li key={title} className="flex items-start gap-3.5">
          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[color:var(--ch-accent)]" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold">{title}</span>
            <span className="block text-[14px] leading-snug text-[color:var(--ch-text-2)]">{text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Yes and no the same size, so saying no is as easy as saying yes. */
export function UsageAnswers({ onAnswer }: { onAnswer: (choice: ConsentChoice) => void }) {
  const answer = (choice: ConsentChoice) => {
    storeChoice(choice);
    onAnswer(choice);
  };
  const button = "h-[52px] w-full justify-center rounded-2xl text-[16px] font-semibold";
  return (
    <div className="grid grid-cols-2 gap-3">
      <button type="button" onClick={() => answer("essential")} className={`ch-btn ch-btn-ghost ${button}`}>
        No thanks
      </button>
      <button type="button" onClick={() => answer("all")} className={`ch-btn ch-btn-primary ${button}`}>
        Yes, that's fine
      </button>
    </div>
  );
}

/** Something else has the screen: the opening, the first-run setup or the walkthrough. */
const busy = () =>
  document.documentElement.matches(".app-intro-open, .onboarding-open") || !!document.querySelector(".app-tour") || appOnboardingQueued() || appTourQueued();

export default function AppUsagePrompt() {
  const { user } = useAuth();
  const [location] = useLocation();
  const choice = useConsentChoice();
  const [open, setOpen] = useState(false);
  const due = usageConfigured && !!user && choice === null && location === "/";

  // A moment after Home settles, waiting for anything else on screen to finish.
  useEffect(() => {
    if (!due) return setOpen(false);
    const timer = window.setInterval(() => {
      if (busy()) return;
      window.clearInterval(timer);
      setOpen(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [due]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[91] flex items-end" role="dialog" aria-modal="true" aria-labelledby="usage-title">
      <button type="button" aria-label="No thanks, close" onClick={() => storeChoice("essential")} className="absolute inset-0 touch-none bg-black/55 animate-in fade-in duration-300" />
      <div
        className="sa-pro relative mx-auto w-full max-w-[480px] rounded-t-[28px] bg-[color:var(--ch-bg)] px-6 pt-7 text-[color:var(--ch-text)] animate-in slide-in-from-bottom duration-300 motion-reduce:animate-none"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
      >
        <h2 id="usage-title" className="ch-display text-[28px] font-bold leading-[1.05] tracking-tight">{USAGE_TITLE}</h2>
        <p className="mb-6 mt-2 text-[15px] leading-relaxed text-[color:var(--ch-text-2)]">{USAGE_TEXT}</p>
        <UsagePoints />
        <p className="mb-5 mt-6 text-[13px] leading-snug text-[color:var(--ch-muted)]">
          You can change this any time in Explore.{" "}
          <Link href="/cookies" className="font-medium underline underline-offset-2">Cookie policy</Link>
        </p>
        <UsageAnswers onAnswer={() => setOpen(false)} />
      </div>
    </div>,
    document.body,
  );
}
