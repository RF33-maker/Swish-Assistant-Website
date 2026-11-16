/**
 * The app's first-time walkthrough (components/app/AppTour.tsx) runs once,
 * after the first sign-in on a phone. Signing in from the app's sign-in
 * screen queues it; it plays on Home and is then marked done for this phone.
 * Explore's "App tour" row replays it any time by opening Home with ?tour.
 *
 * Kept on the phone, not the account: a new phone gets the tour again on its
 * first sign-in, and nothing is written to the account.
 */
const QUEUED = "swish-app-tour-queued";
const DONE = "swish-app-tour-done";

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
    // private mode: the tour just won't be remembered
  }
}

/** After a sign-in on this phone: play the tour on Home, unless it has played here before. */
export function queueAppTour() {
  if (!read(DONE)) write(QUEUED, "1");
}

export function appTourQueued(): boolean {
  return read(QUEUED) === "1" && !read(DONE);
}

export function finishAppTour() {
  write(QUEUED, null);
  write(DONE, "1");
}
