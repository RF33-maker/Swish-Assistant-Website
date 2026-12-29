/**
 * CookieBanner
 *
 * A PECR/UK GDPR-aligned consent banner. It distinguishes:
 *   - Strictly necessary cookies (always active, no consent required)
 *   - Analytics (optional, opt-in): page counts, and usage analytics
 *     (lib/usage.ts) once that is switched on
 *
 * The answer is kept by lib/usageConsent.ts, so the banner does not reappear
 * on later visits, and everything that waits for it hears at once.
 * The app never shows this: it asks in its first-run setup instead.
 */

import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { useConsentChoice } from "@/hooks/use-analytics-consent";
import { storeChoice, usageConfigured } from "@/lib/usageConsent";

export function CookieBanner() {
  if (useConsentChoice() !== null) return null;

  return (
    // Above the Ask Swish layer (z-9000) so nothing floating can cover the buttons.
    <div
      className="fixed bottom-0 left-0 right-0 z-[9500] bg-white border-t border-gray-200 shadow-lg px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8 md:py-5"
      role="dialog"
      aria-label="Cookie consent"
      aria-modal="false"
    >
      <div className="max-w-5xl mx-auto flex flex-col md:flex-row md:items-center gap-4">
        <div className="flex-1 text-sm text-gray-700">
          <p>
            <strong>We use cookies</strong> to keep you signed in and to
            understand how the site is used. Strictly necessary cookies are
            always active.{" "}
            {usageConfigured
              ? "With your permission, we also count which pages and features you use, linked to your account if you're signed in, to improve Swish."
              : "With your permission, we also use analytics cookies to improve the experience."}{" "}
            <Link href="/cookies" className="text-orange-600 hover:underline">
              Cookie Policy
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => storeChoice("essential")}
            className="border-gray-300 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-700"
            data-testid="cookie-essential-only"
          >
            Essential only
          </Button>
          <Button
            size="sm"
            onClick={() => storeChoice("all")}
            className="bg-orange-500 hover:bg-orange-600 text-white"
            data-testid="cookie-accept-all"
          >
            Accept all
          </Button>
        </div>
      </div>
    </div>
  );
}
