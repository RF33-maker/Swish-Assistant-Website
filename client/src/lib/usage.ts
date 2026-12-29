import { App } from "@capacitor/app";
import { registerPlugin } from "@capacitor/core";
import { isNativeApp, nativePlatform } from "@/lib/nativeApp";
import { createNativeUsage } from "@/lib/nativeUsage";
import { CONSENT_EVENT, readChoice, usageConfigured } from "@/lib/usageConsent";
import type { UsageEventName, UsageEvents } from "@/lib/usageEvents";
import { createUsageSender, type UsageSender } from "@/lib/usageSender";

/**
 * Usage analytics: which screens and features people use, for the site and
 * the app. Off unless the build has VITE_POSTHOG_KEY and the person said yes
 * (lib/usageConsent.ts). Set-up and what is counted: docs/usage-analytics.md.
 */

let sender: UsageSender | null = null;

// Only the iPhone app has a side of its own that reports anything.
const Device = registerPlugin<{ setUsage(answer: { allowed: boolean; person?: string }): Promise<void> }>("Device");
const native =
  nativePlatform === "ios"
    ? createNativeUsage((answer) => void Device.setUsage(answer).catch((err) => console.error("[usage] telling the app failed", err)))
    : null;

/** Counts one thing somebody did. Safe to call anywhere: it does nothing without their yes. */
export function track<E extends UsageEventName>(event: E, ...rest: UsageEvents[E] extends Record<string, never> ? [] : [UsageEvents[E]]) {
  sender?.track(event, rest[0] ?? {});
}

/** Who is signed in, once that's known. */
export function setUsagePerson(id: string | null, role: "visitor" | "member" | "coach" | "admin") {
  sender?.setPerson(id, role);
  native?.setPerson(id);
}

/** Run once at start-up. */
export function installUsage() {
  if (!usageConfigured) native?.setAllowed(false);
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
  const setAllowed = (allowed: boolean) => {
    created.setAllowed(allowed);
    native?.setAllowed(allowed);
  };
  setAllowed(readChoice() === "all");

  window.addEventListener(CONSENT_EVENT, (e) => setAllowed(((e as CustomEvent).detail ?? readChoice()) === "all"));
  // Answered in another tab.
  window.addEventListener("storage", () => setAllowed(readChoice() === "all"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void created.flush(true);
  });
  if (isNativeApp) {
    void App.getInfo()
      .then((info) => created.addContext({ app_version: `${info.version} (${info.build})` }))
      .catch(() => {});
  }
}
