import { useCallback, useEffect, useState } from "react";
import { registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/lib/supabase";
import { isNativeApp } from "@/lib/nativeApp";

/**
 * Push notifications in the iOS app.
 *
 * - The phone's token is saved with register_push_token
 *   (supabase/migrations/20261209_push_tokens.sql), against whoever is signed
 *   in, and removed on sign-out, so alerts follow the account, not the phone.
 * - iOS asks for permission only when someone acts on notifications: the
 *   "Allow" row or an alert switch on /notifications. Never at launch.
 * - Tapping an alert opens the page in its payload's `url` (a site path such
 *   as "/game/…"), so the sender decides where each alert lands.
 *
 * Which alerts a user wants lives in notification_settings; the sender
 * (not built yet, see docs/notifications.md) reads both tables.
 */

export type PushPermission = "unsupported" | "prompt" | "granted" | "denied";

// The app's own plugin, in ios/App/App/AppViewController.swift.
const Device = registerPlugin<{
  pushEnvironment(): Promise<{ environment: "development" | "production" }>;
  openSettings(): Promise<void>;
}>("Device");

const TOKEN_KEY = "swish.pushToken";
let currentToken: string | null = localStorage.getItem(TOKEN_KEY);
let installed = false;

async function saveToken(token: string) {
  currentToken = token;
  localStorage.setItem(TOKEN_KEY, token);
  const { data } = await supabase.auth.getSession();
  if (!data.session) return; // saved when they sign in
  const { environment } = await Device.pushEnvironment().catch(() => ({ environment: "production" as const }));
  const { error } = await supabase.rpc("register_push_token", { p_token: token, p_platform: "ios", p_environment: environment });
  if (error) console.error("[push] saving the device token failed", error);
}

async function forgetToken(token: string) {
  const { error } = await supabase.rpc("unregister_push_token", { p_token: token });
  if (error) console.error("[push] removing the device token failed", error);
}

export async function getPushPermission(): Promise<PushPermission> {
  if (!isNativeApp) return "unsupported";
  const { receive } = await PushNotifications.checkPermissions();
  if (receive === "granted") return "granted";
  if (receive === "denied") return "denied";
  return "prompt";
}

/**
 * Asks iOS for permission if it hasn't been asked yet, then registers the
 * phone. Safe to call often: once answered, iOS never shows the prompt again.
 */
export async function enablePush(): Promise<PushPermission> {
  if (!isNativeApp) return "unsupported";
  let permission = await getPushPermission();
  if (permission === "prompt") {
    const { receive } = await PushNotifications.requestPermissions();
    permission = receive === "granted" ? "granted" : receive === "denied" ? "denied" : "prompt";
  }
  if (permission === "granted") await PushNotifications.register();
  return permission;
}

export function openAppSettings() {
  if (isNativeApp) void Device.openSettings();
}

/** Run once at start-up, in the app only. */
export function installPush() {
  if (!isNativeApp || installed) return;
  installed = true;

  void PushNotifications.addListener("registration", ({ value }) => void saveToken(value));
  void PushNotifications.addListener("registrationError", (err) => console.error("[push] registration failed", err));

  // Tapped alert: go to the page it names, inside the app.
  void PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const url = (notification.data as { url?: unknown } | undefined)?.url;
    if (typeof url === "string" && url.startsWith("/")) {
      window.history.pushState(null, "", url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  });

  // Signed in: (re)register so the token is tied to this account. Tokens can
  // change after an iOS update or reinstall, so this also runs at each launch.
  // Signed out: stop this phone getting the last account's alerts.
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
      void getPushPermission().then((p) => {
        if (p === "granted") void PushNotifications.register();
      });
    } else if (event === "SIGNED_OUT" && currentToken) {
      void forgetToken(currentToken);
    }
  });
}

/** Permission state for the Notifications screen, re-checked when the app comes back from Settings. */
export function usePushPermission() {
  const [permission, setPermission] = useState<PushPermission>(isNativeApp ? "prompt" : "unsupported");
  const refresh = useCallback(() => void getPushPermission().then(setPermission), []);

  useEffect(() => {
    if (!isNativeApp) return;
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const enable = useCallback(async () => {
    const next = await enablePush();
    setPermission(next);
    return next;
  }, []);

  return { permission, enable };
}
