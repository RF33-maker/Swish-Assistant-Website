/**
 * Holds usage events and sends them to PostHog in small batches. Written by
 * hand rather than with their library, so only what is listed in
 * usageEvents.ts leaves the phone: no page addresses, titles, device details
 * or recordings. No browser globals here, so scripts/usage.test.ts can run it.
 *
 * Nothing is stored or sent until setAllowed(true). Events wait until
 * setPerson() says who is signed in (or that nobody is).
 */

export interface UsageSenderOptions {
  key: string;
  host: string;
  /** Sent with every event. */
  context: Record<string, string>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  post: (url: string, body: string, leaving: boolean) => Promise<{ status: number }>;
  now?: () => number;
  /** Calls back once after this many ms. */
  later?: (run: () => void, ms: number) => void;
}

interface Queued {
  uuid: string;
  event: string;
  distinct_id: string | null;
  timestamp: string;
  properties: Record<string, unknown>;
}

const VISITOR_KEY = "swish_usage_visitor";
const SESSION_KEY = "swish_usage_session";
const NO_SESSION = { id: "", started: 0, last: 0 };
const SESSION_GAP = 30 * 60_000;
const SESSION_MAX = 24 * 60 * 60_000;
const BATCH = 50;
const FULL = 20;
const MOST_HELD = 200;
const WAIT = 10_000;
const RETRY = 60_000;

/** A time-ordered random id (UUID v7), which PostHog needs for its sessions. */
export function uuidv7(now: number): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 5, t = now; i >= 0; i--, t = Math.floor(t / 256)) b[i] = t % 256;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createUsageSender(options: UsageSenderOptions) {
  const now = options.now ?? Date.now;
  const later = options.later ?? ((run, ms) => void setTimeout(run, ms));
  const context = { ...options.context };

  let allowed = false;
  /** undefined: not known yet. null: signed out. */
  let person: string | null | undefined;
  let role = "visitor";
  let queue: Queued[] = [];
  let sending = false;
  let waiting = false;
  // Kept in storage too, so a page reload carries on the same visit.
  let session = NO_SESSION;
  let sessionRead = false;
  let visitorInMemory: string | null = null;

  const readVisitor = () => {
    try {
      return options.storage.getItem(VISITOR_KEY) ?? visitorInMemory;
    } catch {
      return visitorInMemory;
    }
  };
  const forgetVisitor = () => {
    visitorInMemory = null;
    try {
      options.storage.removeItem(VISITOR_KEY);
    } catch {
      // storage blocked: it was only in memory
    }
  };
  const visitor = () => {
    const known = readVisitor();
    if (known) return known;
    visitorInMemory = uuidv7(now());
    try {
      options.storage.setItem(VISITOR_KEY, visitorInMemory);
    } catch {
      // storage blocked: the id lasts until the page closes
    }
    return visitorInMemory;
  };

  const endSession = () => {
    session = NO_SESSION;
    try {
      options.storage.removeItem(SESSION_KEY);
    } catch {
      // storage blocked: it was only in memory
    }
  };
  const sessionId = () => {
    const t = now();
    if (!sessionRead) {
      sessionRead = true;
      try {
        session = { ...NO_SESSION, ...JSON.parse(options.storage.getItem(SESSION_KEY) ?? "{}") };
      } catch {
        // unreadable: start a new one
      }
    }
    if (!session.id || t - session.last > SESSION_GAP || t - session.started > SESSION_MAX) {
      session = { id: uuidv7(t), started: t, last: t };
    }
    session.last = t;
    try {
      options.storage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // storage blocked: the visit ends with the page
    }
    return session.id;
  };

  const add = (event: string, properties: Record<string, unknown>) => {
    queue.push({
      uuid: uuidv7(now()),
      event,
      distinct_id: person === undefined ? null : person ?? visitor(),
      timestamp: new Date(now()).toISOString(),
      properties: {
        ...properties,
        ...context,
        role,
        $session_id: sessionId(),
        // No location from the network address, and no address kept.
        $geoip_disable: true,
        $ip: "0.0.0.0",
      },
    });
    if (queue.length > MOST_HELD) queue = queue.slice(-MOST_HELD);
  };

  const schedule = (ms: number) => {
    if (waiting) return;
    waiting = true;
    later(() => {
      waiting = false;
      void flush();
    }, ms);
  };

  async function flush(leaving = false): Promise<void> {
    if (!allowed || person === undefined || sending || !queue.length) return;
    sending = true;
    const batch = queue.slice(0, BATCH);
    queue = queue.slice(BATCH);
    let retry = false;
    try {
      const { status } = await options.post(`${options.host}/batch/`, JSON.stringify({ api_key: options.key, batch }), leaving);
      // Refused outright (a wrong key, say): sending it again wouldn't help.
      retry = status >= 500 || status === 429;
    } catch {
      retry = true;
    }
    sending = false;
    if (retry && allowed) queue = [...batch, ...queue].slice(-MOST_HELD);
    if (queue.length) schedule(retry ? RETRY : 0);
  }

  return {
    track(event: string, properties: Record<string, unknown> = {}) {
      if (!allowed) return;
      add(event, properties);
      if (queue.length >= FULL) void flush();
      else schedule(WAIT);
    },

    /** The person's answer. "No" drops anything unsent and forgets this browser's id. */
    setAllowed(next: boolean) {
      if (allowed === next) return;
      allowed = next;
      if (next) return;
      queue = [];
      endSession();
      forgetVisitor();
    },

    /** Who is signed in (their account id, never an email), or null for nobody. */
    setPerson(id: string | null, nextRole: string) {
      const changed = person !== id;
      role = nextRole;
      if (!changed) return;
      const before = person;
      person = id;
      if (!allowed) return;
      // Someone else on the same phone starts a session of their own.
      if (before) endSession();
      if (id) {
        // Joins what they did signed out to their account, once.
        const was = readVisitor();
        if (was) {
          add("$identify", { $anon_distinct_id: was });
          forgetVisitor();
        }
      }
      for (const item of queue) if (item.distinct_id === null) Object.assign(item, { distinct_id: id ?? visitor(), properties: { ...item.properties, role } });
      if (queue.length) schedule(WAIT);
    },

    addContext(extra: Record<string, string>) {
      Object.assign(context, extra);
    },

    flush,
  };
}

export type UsageSender = ReturnType<typeof createUsageSender>;
