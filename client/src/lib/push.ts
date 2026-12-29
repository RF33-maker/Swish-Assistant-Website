import { useCallback, useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/lib/supabase";
import { toast } from "@/hooks/use-toast";
import { isNativeApp, nativePlatform } from "@/lib/nativeApp";
import { track } from "@/lib/usage";
import { cleanTicketUrl } from "@shared/ticketLinks";

/**
 * Push notifications in the app.
 *
 * - Android goes through Firebase: android/app/google-services.json in the
 *   build, FCM_SERVICE_ACCOUNT on the server (server/fcm.ts). A build without
 *   that file treats push as unsupported, since registering would crash it.
 *
 * - The phone's token is saved with register_push_token
 *   (supabase/migrations/20261209_push_tokens.sql), against whoever is signed
 *   in, and removed on sign-out, so alerts follow the account, not the phone.
 * - iOS asks for permission only when someone acts on notifications: the
 *   "Allow" row or an alert switch on /notifications. Never at launch.
 * - Tapping an alert opens the page in its payload's `url` (a site path such
 *   as "/game/…"), so the sender decides where each alert lands.
 *   One with a `link` as well (ticket reminders) then opens that outside page
 *   in the phone's browser, with the app's page waiting behind it.
 *
 * Which alerts a user wants lives in notification_settings; the sender
 * (not built yet, see docs/notifications.md) reads both tables.
 */

export type PushPermission = "unsupported" | "prompt" | "granted" | "denied";

// The app's own plugin (AppViewController.swift / DevicePlugin.java).
const Device = registerPlugin<{
  pushEnvironment(): Promise<{ environment: "development" | "production" }>;
  openSettings(): Promise<void>;
  pushAvailable(): Promise<{ available: boolean }>;
}>("Device");

const TOKEN_KEY = "swish.pushToken";

let supportedCheck: Promise<boolean> | null = null;
/** iPhones always; Android only when the build has Firebase. */
function pushSupported(): Promise<boolean> {
  if (!isNativeApp) return Promise.resolve(false);
  if (nativePlatform === "ios") return Promise.resolve(true);
  supportedCheck ??= Device.pushAvailable()
    .then((r) => r.available)
    .catch(() => false);
  return supportedCheck;
}
let currentToken: string | null = localStorage.getItem(TOKEN_KEY);
let installed = false;

async function saveToken(token: string) {
  currentToken = token;
  localStorage.setItem(TOKEN_KEY, token);
  const { data } = await supabase.auth.getSession();
  if (!data.session) return; // saved when they sign in
  const { environment } = await Device.pushEnvironment().catch(() => ({ environment: "production" as const }));
  const { error } = await supabase.rpc("register_push_token", { p_token: token, p_platform: nativePlatform, p_environment: environment });
  if (error) console.error("[push] saving the device token failed", error);
}

async function forgetToken(token: string) {
  const { error } = await supabase.rpc("unregister_push_token", { p_token: token });
  if (error) console.error("[push] removing the device token failed", error);
}

export async function getPushPermission(): Promise<PushPermission> {
  if (!(await pushSupported())) return "unsupported";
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
  if (!(await pushSupported())) return "unsupported";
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

/**
 * Opens a page outside the app. Both shells hand a move to another site to the
 * phone's browser and leave the app where it was, but iOS drops it unless the
 * app is already in front, and a tapped alert arrives just before that.
 */
async function openOutside(link: string) {
  const open = () => window.setTimeout(() => window.location.assign(link), 300);
  if ((await CapacitorApp.getState()).isActive) return void open();
  const listener = await CapacitorApp.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) return;
    void listener.remove();
    open();
  });
}

/** Run once at start-up, in the app only. */
export async function installPush() {
  if (installed || !(await pushSupported())) return;
  installed = true;

  if (nativePlatform === "android") {
    // Android 8+ files every alert under a channel, which people can mute in Settings.
    // server/fcm.ts sends to "alerts".
    void PushNotifications.createChannel({
      id: "alerts",
      name: "Game alerts",
      description: "Scores, finals and big games for who you follow",
      importance: 4,
      visibility: 1,
      sound: "default",
    }).catch(() => {});
    // Android doesn't show an alert while the app is open, so say it in the app.
    void PushNotifications.addListener("pushNotificationReceived", (n) => {
      if (n.title || n.body) toast({ title: n.title ?? "Swish Assistant", description: n.body });
    });
  }

  void PushNotifications.addListener("registration", ({ value }) => void saveToken(value));
  void PushNotifications.addListener("registrationError", (err) => console.error("[push] registration failed", err));

  // Tapped alert: go to the page it names, inside the app.
  void PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    track("alert_opened");
    const { url, link } = (notification.data ?? {}) as { url?: unknown; link?: unknown };
    if (typeof url === "string" && url.startsWith("/")) {
      window.history.pushState(null, "", url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    const outside = typeof link === "string" ? cleanTicketUrl(link) : null;
    if (outside) void openOutside(outside);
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
