import http2 from "node:http2";
import crypto from "node:crypto";
import fs from "node:fs";

/**
 * Sends push notifications to iPhones through Apple's push service (APNs),
 * signed with the team's .p8 auth key. No library: one HTTP/2 connection per
 * Apple host, one request per phone.
 *
 * Settings (server environment):
 *   APNS_KEY       the .p8 file's contents. Required. However it was pasted
 *                  (on one line, with "\n" written out, in quotes, with or
 *                  without the BEGIN/END lines) it is rebuilt by normaliseP8Key.
 *   APNS_KEY_FILE  instead of APNS_KEY, a path to the .p8 file (for running locally)
 *   APNS_KEY_ID    the key's ID on developer.apple.com (default 5BG79YUC95)
 *   APNS_TEAM_ID   the Apple team (default R7VHCJXG49, Automated Athlete Ltd)
 *   APNS_TOPIC     the app's bundle ID (default com.swishassistant.app)
 *
 * Apple keeps two services: sandbox for builds run from Xcode, production for
 * TestFlight and the App Store. A phone's token only works on its own one;
 * push_tokens.environment says which.
 */

export type ApnsEnvironment = "development" | "production";

export interface ApnsMessage {
  title: string;
  body: string;
  /** Site path the app opens when the alert is tapped. */
  url: string;
  /**
   * A page outside the app to open on top of `url`, such as a club's ticket
   * seller. App builds from before it existed just open `url`.
   */
  link?: string;
  /** How long to keep trying a phone that is off. An hour unless set: a game moment is old news by then. */
  ttlSeconds?: number;
  /** Alerts with the same thread are grouped on the lock screen (one per game). */
  threadId?: string;
  /**
   * A picture shown on the right of the alert (headshot or logo). The app's
   * notification service extension downloads it as the alert arrives; without
   * it, or if the download fails, the alert shows without a picture.
   */
  imageUrl?: string;
}

export interface ApnsResult {
  token: string;
  ok: boolean;
  status: number;
  reason?: string;
  /** Apple says this token is dead: remove it. */
  unregistered: boolean;
}

const HOSTS: Record<ApnsEnvironment, string> = {
  development: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};

export function apnsConfigured(): boolean {
  return !!(process.env.APNS_KEY || process.env.APNS_KEY_FILE);
}

/**
 * Rebuilds a .p8 key's exact shape from however it was pasted. A settings box
 * often turns the file's line breaks into spaces, which Node can't read
 * ("DECODER routines::unsupported"). The key itself is the base64 between the
 * BEGIN and END lines, so keep only that and wrap it as the file had it.
 */
export function normaliseP8Key(raw: string): string {
  const body = raw
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END)[A-Z ]*-----/g, "")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
}

let checkedKey: crypto.KeyObject | null = null;
function config() {
  const file = process.env.APNS_KEY_FILE;
  const raw = process.env.APNS_KEY || (file ? fs.readFileSync(file, "utf8") : "");
  if (!raw) throw new Error("APNS_KEY isn't set.");
  if (!checkedKey) {
    try {
      checkedKey = crypto.createPrivateKey(normaliseP8Key(raw));
    } catch {
      throw new Error("APNS_KEY isn't a readable .p8 key. Paste the whole AuthKey file's contents again.");
    }
  }
  return {
    key: checkedKey,
    keyId: process.env.APNS_KEY_ID || "5BG79YUC95",
    teamId: process.env.APNS_TEAM_ID || "R7VHCJXG49",
    topic: process.env.APNS_TOPIC || "com.swishassistant.app",
  };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

// Apple wants a token reused for up to an hour and not renewed more often than
// every 20 minutes, so one per server instance, renewed after 40.
let cachedJwt: { value: string; at: number } | null = null;
function providerToken(): string {
  const now = Date.now();
  if (cachedJwt && now - cachedJwt.at < 40 * 60 * 1000) return cachedJwt.value;
  const { key, keyId, teamId } = config();
  const head = b64url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) }));
  const signature = crypto.sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  cachedJwt = { value: `${head}.${claims}.${b64url(signature)}`, at: now };
  return cachedJwt.value;
}

function payload(m: ApnsMessage): string {
  return JSON.stringify({
    aps: {
      alert: { title: m.title, body: m.body },
      sound: "default",
      ...(m.threadId ? { "thread-id": m.threadId } : {}),
      ...(m.imageUrl ? { "mutable-content": 1 } : {}),
    },
    url: m.url,
    ...(m.link ? { link: m.link } : {}),
    ...(m.imageUrl ? { image: m.imageUrl } : {}),
  });
}

type SendHeaders = { pushType: "alert" | "liveactivity"; priority: 5 | 10; ttlSeconds?: number };

function sendOne(
  session: http2.ClientHttp2Session,
  token: string,
  body: string,
  topic: string,
  jwt: string,
  { pushType, priority, ttlSeconds = 3600 }: SendHeaders = { pushType: "alert", priority: 10 },
): Promise<ApnsResult> {
  return new Promise((resolve) => {
    const req = session.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      // Live Activity updates go to the app's topic with Apple's suffix.
      "apns-topic": pushType === "liveactivity" ? `${topic}.push-type.liveactivity` : topic,
      "apns-push-type": pushType,
      "apns-priority": String(priority),
      // Apple drops the alert if the phone is off until then.
      "apns-expiration": String(Math.floor(Date.now() / 1000) + ttlSeconds),
      "content-type": "application/json",
    });
    let status = 0;
    let text = "";
    req.setEncoding("utf8");
    req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on("response", (headers) => (status = Number(headers[":status"]) || 0));
    req.on("data", (chunk) => (text += chunk));
    req.on("close", () => {
      let reason: string | undefined;
      try {
        reason = text ? (JSON.parse(text).reason as string) : undefined;
      } catch {
        reason = text || undefined;
      }
      const unregistered = status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic";
      resolve({ token, ok: status === 200, status, reason: status === 0 ? reason ?? "No response" : reason, unregistered });
    });
    req.on("error", (err) => resolve({ token, ok: false, status: 0, reason: err.message, unregistered: false }));
    req.end(body);
  });
}

/** Sends each message to its phones, a few at a time per Apple host. */
export async function sendPushes(
  jobs: Array<{ token: string; environment: ApnsEnvironment; message: ApnsMessage }>,
): Promise<ApnsResult[]> {
  if (!jobs.length) return [];
  const { topic } = config();
  const jwt = providerToken();
  const results: ApnsResult[] = [];
  for (const env of ["production", "development"] as const) {
    const mine = jobs.filter((j) => j.environment === env);
    if (!mine.length) continue;
    const session = http2.connect(HOSTS[env]);
    session.on("error", () => {}); // each request reports its own failure
    try {
      for (let i = 0; i < mine.length; i += 20) {
        const batch = mine.slice(i, i + 20);
        results.push(...(await Promise.all(batch.map((j) => sendOne(session, j.token, payload(j.message), topic, jwt, { pushType: "alert", priority: 10, ttlSeconds: j.message.ttlSeconds })))));
      }
    } finally {
      session.close();
    }
  }
  return results;
}

/**
 * Live Activity updates: `aps` is sent as given ({ timestamp, event, "content-state", … }).
 * Priority 10 shows at once and Apple rations it; 5 is for changes that can wait.
 */
export async function sendLiveActivityPushes(
  jobs: Array<{ token: string; environment: ApnsEnvironment; aps: Record<string, unknown>; priority: 5 | 10 }>,
): Promise<ApnsResult[]> {
  if (!jobs.length) return [];
  const { topic } = config();
  const jwt = providerToken();
  const results: ApnsResult[] = [];
  for (const env of ["production", "development"] as const) {
    const mine = jobs.filter((j) => j.environment === env);
    if (!mine.length) continue;
    const session = http2.connect(HOSTS[env]);
    session.on("error", () => {});
    try {
      for (let i = 0; i < mine.length; i += 20) {
        const batch = mine.slice(i, i + 20);
        results.push(
          ...(await Promise.all(
            batch.map((j) => sendOne(session, j.token, JSON.stringify({ aps: j.aps }), topic, jwt, { pushType: "liveactivity", priority: j.priority })),
          )),
        );
      }
    } finally {
      session.close();
    }
  }
  return results;
}
