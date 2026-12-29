import fs from "node:fs";
import { GoogleAuth } from "google-auth-library";
import type { ApnsMessage, ApnsResult } from "./apns";

/**
 * Sends push notifications to Android phones through Firebase Cloud Messaging
 * (the HTTP v1 API), signed in as a Firebase service account.
 *
 * Settings (server environment):
 *   FCM_SERVICE_ACCOUNT       the service account's JSON key file contents
 *                             (Firebase console › Project settings › Service accounts ›
 *                             Generate new private key). Pasted as it is, or base64.
 *   FCM_SERVICE_ACCOUNT_FILE  instead, a path to that file (for running locally)
 *
 * Firebase has no sandbox: every Android token is a production one.
 */

export function fcmConfigured(): boolean {
  return !!(process.env.FCM_SERVICE_ACCOUNT || process.env.FCM_SERVICE_ACCOUNT_FILE);
}

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

let auth: { client: GoogleAuth; projectId: string } | null = null;
function config() {
  if (auth) return auth;
  const file = process.env.FCM_SERVICE_ACCOUNT_FILE;
  let raw = (process.env.FCM_SERVICE_ACCOUNT || "").trim();
  if (!raw && file) raw = fs.readFileSync(file, "utf8");
  if (!raw) throw new Error("FCM_SERVICE_ACCOUNT isn't set.");
  if (!raw.startsWith("{")) raw = Buffer.from(raw, "base64").toString("utf8");
  let creds: ServiceAccount;
  try {
    creds = JSON.parse(raw);
  } catch {
    throw new Error("FCM_SERVICE_ACCOUNT isn't the service account's JSON. Paste the whole key file again.");
  }
  // A settings box can turn the key's line breaks into "\n" written out.
  creds.private_key = creds.private_key.replace(/\\n/g, "\n");
  auth = {
    client: new GoogleAuth({ credentials: creds, scopes: ["https://www.googleapis.com/auth/firebase.messaging"] }),
    projectId: creds.project_id,
  };
  return auth;
}

function body(token: string, m: ApnsMessage) {
  return {
    message: {
      token,
      notification: { title: m.title, body: m.body, ...(m.imageUrl ? { image: m.imageUrl } : {}) },
      // Read by the app when the alert is tapped (push.ts, pushNotificationActionPerformed).
      data: { url: m.url, ...(m.link ? { link: m.link } : {}) },
      android: {
        priority: "HIGH",
        // An hour unless the alert says otherwise, as on iOS.
        ttl: `${m.ttlSeconds ?? 3600}s`,
        notification: {
          channel_id: "alerts",
          icon: "ic_stat_swish",
          color: "#F97316",
          sound: "default",
        },
      },
    },
  };
}

async function sendOne(token: string, m: ApnsMessage, accessToken: string, projectId: string): Promise<ApnsResult> {
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(body(token, m)),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { token, ok: true, status: res.status, unregistered: false };
    const err = (await res.json().catch(() => null)) as any;
    const code: string | undefined = err?.error?.details?.find((d: any) => d?.errorCode)?.errorCode ?? err?.error?.status;
    // UNREGISTERED: the app was removed or the token replaced. Firebase says 404 for that.
    const unregistered = res.status === 404 || code === "UNREGISTERED";
    return { token, ok: false, status: res.status, reason: code ?? err?.error?.message, unregistered };
  } catch (e: any) {
    return { token, ok: false, status: 0, reason: e?.message ?? "No response", unregistered: false };
  }
}

/** Sends each message to its phones, a few at a time. */
export async function sendFcmPushes(jobs: Array<{ token: string; message: ApnsMessage }>): Promise<ApnsResult[]> {
  if (!jobs.length) return [];
  const { client, projectId } = config();
  const accessToken = await client.getAccessToken();
  if (!accessToken) throw new Error("Firebase gave no access token: check FCM_SERVICE_ACCOUNT.");
  const results: ApnsResult[] = [];
  for (let i = 0; i < jobs.length; i += 20) {
    const batch = jobs.slice(i, i + 20);
    results.push(...(await Promise.all(batch.map((j) => sendOne(j.token, j.message, accessToken, projectId)))));
  }
  return results;
}
