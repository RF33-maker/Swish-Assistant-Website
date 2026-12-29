import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import { setUsagePerson, track } from "@/lib/usage";
import { screenFor } from "@/lib/usageEvents";

/** Counts the screens people open, and says who is signed in. Mounted once, in App. */
export function UsageTracker() {
  const { user, isLoading, isRealAdmin, isCoach } = useAuth();
  const [path] = useLocation();
  const search = useSearch();
  const allowed = useAnalyticsConsent();
  const id: string | null = user?.id ?? null;
  const role = !id ? "visitor" : isRealAdmin ? "admin" : isCoach ? "coach" : "member";

  useEffect(() => {
    if (!isLoading) setUsagePerson(id, role);
  }, [isLoading, id, role]);

  // Only the parts of the address that name a different screen, so a changed
  // filter in the address isn't another view.
  const { screen, section, league } = screenFor(path, search) ?? {};
  useEffect(() => {
    if (!allowed || !screen) return;
    // Addresses that only redirect are gone before this runs.
    const timer = window.setTimeout(() => track("screen_viewed", { screen, ...(section && { section }), ...(league && { league }) }), 700);
    return () => window.clearTimeout(timer);
  }, [allowed, path, screen, section, league]);

  return null;
}
