import { App } from "@capacitor/app";
import { isNativeApp, nativePlatform } from "@/lib/nativeApp";
import { CONSENT_EVENT, readChoice, usageConfigured } from "@/lib/usageConsent";
import type { UsageEventName, UsageEvents } from "@/lib/usageEvents";
import { createUsageSender, type UsageSender } from "@/lib/usageSender";

/**
 * Usage analytics: which screens and features people use, for the site and
 * the app. Off unless the build has VITE_POSTHOG_KEY and the person said yes
 * (lib/usageConsent.ts). Set-up and what is counted: docs/usage-analytics.md.
 */

let sender: UsageSender | null = null;

/** Counts one thing somebody did. Safe to call anywhere: it does nothing without their yes. */
export function track<E extends UsageEventName>(event: E, ...rest: UsageEvents[E] extends Record<string, never> ? [] : [UsageEvents[E]]) {
  sender?.track(event, rest[0] ?? {});
}

/** Who is signed in, once that's known. */
export function setUsagePerson(id: string | null, role: "visitor" | "member" | "coach" | "admin") {
  sender?.setPerson(id, role);
}

/** Run once at start-up. */
export function installUsage() {
  if (!usageConfigured || sender) return;
  const created = createUsageSender({
    key: import.meta.env.VITE_POSTHOG_KEY,
    host: (import.meta.env.VITE_POSTHOG_HOST || "https://eu.i.posthog.com").replace(/\/+$/, ""),
    context: { platform: nativePlatform },
    // Reached only when used: a browser that blocks storage throws on the first touch.
    storage: {
      getItem: (k) => window.localStorage.getItem(k),
      setItem: (k, v) => window.localStorage.setItem(k, v),
      removeItem: (k) => window.localStorage.removeItem(k),
    },
    // keepalive lets the last batch finish as the page closes.
    post: (url, body, leaving) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: leaving }),
  });
  sender = created;
  created.setAllowed(readChoice() === "all");

  window.addEventListener(CONSENT_EVENT, (e) => created.setAllowed(((e as CustomEvent).detail ?? readChoice()) === "all"));
  // Answered in another tab.
  window.addEventListener("storage", () => created.setAllowed(readChoice() === "all"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void created.flush(true);
  });
  if (isNativeApp) {
    void App.getInfo()
      .then((info) => created.addContext({ app_version: `${info.version} (${info.build})` }))
      .catch(() => {});
  }
}
