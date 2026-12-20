import { apnsConfigured, sendPushes as sendApnsPushes, type ApnsEnvironment, type ApnsMessage, type ApnsResult } from "./apns";
import { fcmConfigured, sendFcmPushes } from "./fcm";

/**
 * One way to send an alert to a phone, whichever kind it is: iPhones through
 * Apple (apns.ts), Android phones through Firebase (fcm.ts). push_tokens.platform
 * says which. A platform whose service isn't set up is skipped, so its phones
 * neither get the alert nor have their tokens removed.
 */

export type PushPlatform = "ios" | "android";
export type PushMessage = ApnsMessage;
export type PushResult = ApnsResult;
export type PushPhone = { token: string; environment: ApnsEnvironment; platform?: PushPlatform | null };

export { type ApnsEnvironment };

/** At least one push service is set up. */
export function pushConfigured(): boolean {
  return apnsConfigured() || fcmConfigured();
}

export const PUSH_NOT_CONFIGURED = "Neither APNS_KEY nor FCM_SERVICE_ACCOUNT is set.";

export async function sendPushes(jobs: Array<PushPhone & { message: PushMessage }>): Promise<PushResult[]> {
  const android = jobs.filter((j) => j.platform === "android");
  const ios = jobs.filter((j) => j.platform !== "android");
  const skipped = (list: typeof jobs, reason: string): PushResult[] =>
    list.map((j) => ({ token: j.token, ok: false, status: 0, reason, unregistered: false }));
  // A service that fails as a whole (bad key, no access token) fails only its
  // own phones. It must not throw: the other platform's alerts may already be
  // on their way, and a throw makes the sender unclaim them and send them again
  // the next minute (iPhones got the same final every minute on 2026-12-20).
  const guard = async (list: typeof jobs, send: () => Promise<PushResult[]>, label: string): Promise<PushResult[]> => {
    try {
      return await send();
    } catch (err: any) {
      console.error(`[Push] ${label} failed:`, err?.message ?? err);
      return skipped(list, err?.message ?? `${label} failed`);
    }
  };
  const [a, b] = await Promise.all([
    ios.length ? (apnsConfigured() ? guard(ios, () => sendApnsPushes(ios), "APNs") : skipped(ios, "APNS_KEY isn't set.")) : [],
    android.length ? (fcmConfigured() ? guard(android, () => sendFcmPushes(android), "FCM") : skipped(android, "FCM_SERVICE_ACCOUNT isn't set.")) : [],
  ]);
  return [...a, ...b];
}
