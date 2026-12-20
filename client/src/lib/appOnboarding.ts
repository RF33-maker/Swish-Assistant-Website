import { supabase } from "@/lib/supabase";
import { queueAppTour } from "@/lib/appTour";

/**
 * The app's first-run setup (components/app/AppOnboarding.tsx): welcome,
 * light or dark, leagues, players, then notifications. A sign-in on the app's
 * sign-in screen queues it; it runs over Home, and when it ends the Home
 * walkthrough (lib/appTour.ts) takes over.
 *
 * Done is kept on the phone and on the account (user_metadata
 * app_onboarded_at), so signing in on a second phone skips it but still gets
 * the walkthrough. `?welcome` on Home runs it again. App only.
 */
const QUEUED = "swish-app-onboarding-queued";
const DONE = "swish-app-onboarding-done";
export const ONBOARDING_DONE_EVENT = "swish:onboarding-done";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // private mode: it just won't be remembered
  }
}

/** After a sign-in on this phone: run the setup, unless this account has done it. */
export function queueAppOnboarding(user: { user_metadata?: Record<string, unknown> } | null | undefined) {
  if (user?.user_metadata?.app_onboarded_at) {
    write(DONE, "1");
    queueAppTour();
    return;
  }
  if (!read(DONE)) write(QUEUED, "1");
  else queueAppTour();
}

export function appOnboardingQueued(): boolean {
  return read(QUEUED) === "1" && !read(DONE);
}

/** Ends the setup and hands over to the Home walkthrough. */
export function finishAppOnboarding({ signedIn }: { signedIn: boolean }) {
  write(QUEUED, null);
  write(DONE, "1");
  if (signedIn) {
    void supabase.auth.updateUser({ data: { app_onboarded_at: new Date().toISOString() } }).catch(() => {});
  }
  queueAppTour();
  window.dispatchEvent(new Event(ONBOARDING_DONE_EVENT));
}
