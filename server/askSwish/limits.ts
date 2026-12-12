import type { AskTier } from "@shared/askSwish";

/**
 * How many questions each plan gets. Every answer costs real money (about 2p
 * on the everyday model), so Free is one a day and Swish+ is ten times that.
 * Coach and admin accounts ("pro") keep enough for a working week of prep.
 *
 * 0 means the window isn't limited. A day runs midnight to midnight, UK time,
 * so "one a day" means what it says rather than 24 hours since the last one.
 *
 * Override with ASK_SWISH_LIMITS_FREE / _PLUS / _PRO as "hour,day,week,month".
 */
export type Window = "hour" | "day" | "week" | "month";
export type Limits = Record<Window, number>;
export const WINDOWS: Window[] = ["hour", "day", "week", "month"];

export function parseLimits(raw: string | undefined, fallback: Limits): Limits {
  const parts = (raw ?? "").split(",").map((n) => (n.trim() === "" ? NaN : Number(n)));
  // All zeros would mean no limit at all, which is never what a typo should do.
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0) || parts.every((n) => n === 0)) return fallback;
  return { hour: parts[0], day: parts[1], week: parts[2], month: parts[3] };
}

export const LIMITS: Record<AskTier, Limits> = {
  free: parseLimits(process.env.ASK_SWISH_LIMITS_FREE, { hour: 0, day: 1, week: 0, month: 0 }),
  plus: parseLimits(process.env.ASK_SWISH_LIMITS_PLUS, { hour: 0, day: 10, week: 0, month: 0 }),
  pro: parseLimits(process.env.ASK_SWISH_LIMITS_PRO, { hour: 150, day: 0, week: 1500, month: 5000 }),
};

const ROLLING_MS = { hour: 3600e3, week: 7 * 86400e3, month: 30 * 86400e3 } as const;

const londonClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hourCycle: "h23",
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
});

/** Midnight in London, `addDays` days from the day `now` falls on. Right through the clock changes. */
export function londonMidnight(now: number, addDays = 0): number {
  const read = (t: number) => {
    const p = Object.fromEntries(londonClock.formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  const wall = new Date(read(now));
  const target = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + addDays);
  // London is UTC or an hour ahead; the clocks never change at midnight itself.
  return read(target) === target ? target : target - 3600e3;
}

/** When a window that is open now began. */
export const windowStart = (window: Window, now: number): number =>
  window === "day" ? londonMidnight(now) : now - ROLLING_MS[window];

/** When a full window frees a question. `oldest` is the earliest question still counted in it. */
export const windowReset = (window: Window, now: number, oldest: number): number =>
  window === "day" ? londonMidnight(now, 1) : oldest + ROLLING_MS[window];

/** The first window that is full. */
export const fullWindow = (counts: Limits, limits: Limits): Window | null =>
  WINDOWS.find((w) => limits[w] > 0 && counts[w] >= limits[w]) ?? null;

const LABEL: Record<Window, string> = { hour: "this hour", day: "today", week: "this week", month: "this month" };

/** What someone reads when they run out. */
export function limitMessage(tier: AskTier, window: Window, resetAt: string | null): string {
  const max = LIMITS[tier][window];
  const free = tier === "free" ? "free " : "";
  const used = max === 1 ? `You've used your ${free}question for ${window === "day" ? "today" : LABEL[window]}.` : `You've used your ${max} ${free}questions ${window === "day" ? "for today" : LABEL[window]}.`;
  const when = resetAt ? new Date(resetAt).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit" }) : null;
  const next = window === "day" ? "You can ask again tomorrow" : when ? `The next one opens ${when}` : "You can ask again later";
  return tier === "free" ? `${used} ${next}, or Swish+ gives you ${LIMITS.plus.day} a day.` : `${used} ${next}.`;
}
