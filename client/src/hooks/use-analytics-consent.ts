/**
 * useAnalyticsConsent: true only when the person has said yes to analytics
 * (cookie banner on the site, first-run setup in the app). Updates as soon as
 * they answer or change their mind, in this tab or another.
 */
import { useEffect, useState } from "react";
import { CONSENT_EVENT, readChoice, type ConsentChoice } from "@/lib/usageConsent";

/** Their answer, or null when they haven't been asked yet. */
export function useConsentChoice(): ConsentChoice | null {
  const [choice, setChoice] = useState<ConsentChoice | null>(readChoice);

  useEffect(() => {
    // The event carries the answer, so it counts even if storage fails.
    const onChoice = (e: Event) => setChoice((e as CustomEvent<ConsentChoice>).detail ?? readChoice());
    const onStorage = () => setChoice(readChoice());
    window.addEventListener(CONSENT_EVENT, onChoice);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CONSENT_EVENT, onChoice);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return choice;
}

export function useAnalyticsConsent(): boolean {
  return useConsentChoice() === "all";
}

/**
 * True once the visitor has answered the cookie banner either way, so the
 * banner has gone. Things pinned to the foot of the screen (the Ask Swish
 * pill) wait for this so they never sit on top of the banner's buttons.
 */
export function useCookieChoiceMade(): boolean {
  return useConsentChoice() !== null;
}
