/**
 * The one answer to "may we count how you use Swish?", asked by the cookie
 * banner on the site and by the first-run setup in the app, and changed later
 * with UsageSharingSwitch (Cookie Policy and account pages).
 *
 * Kept on the device. Turning on usage analytics (VITE_POSTHOG_KEY) asks for
 * more than the page counts people first agreed to, so it uses a new key:
 * those who said yes are asked again, and a no still stands.
 */

export type ConsentChoice = "all" | "essential";

/** Set once PostHog's project key is in the build. Without it nothing is asked or sent. */
export const usageConfigured = !!import.meta.env.VITE_POSTHOG_KEY;

const FIRST_KEY = "cookie_consent_v1";
const STORAGE_KEY = usageConfigured ? "cookie_consent_v2" : FIRST_KEY;
export const CONSENT_EVENT = "cookieConsentChanged";

export function readChoice(): ConsentChoice | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "all" || stored === "essential") return stored;
    return localStorage.getItem(FIRST_KEY) === "essential" ? "essential" : null;
  } catch {
    return null;
  }
}

export function storeChoice(choice: ConsentChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage unavailable: the question comes back on the next load.
  }
  // Tell this tab's listeners even if storage failed.
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: choice }));
}
