import { Capacitor } from "@capacitor/core";

const SITE_ORIGIN = "https://swishassistant.com";

export const isNativeApp = Capacitor.isNativePlatform();

// The site calls its API by relative path, which in the app would resolve to
// the local bundle, so send those calls to the live site instead.
export function installNativeFetch() {
  if (!isNativeApp) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input === "string" && input.startsWith("/")) {
      return originalFetch(`${SITE_ORIGIN}${input}`, init);
    }
    return originalFetch(input, init);
  };
}
