import type { AskQuota } from "@shared/askSwish";

/** "1 of 1 free question left today": the window closest to running out. */
export function quotaLine(quota: AskQuota | null): string | null {
  if (!quota || quota.exhausted) return null;
  const free = quota.tier === "free";
  const windows = [
    { label: "this hour", ...quota.hour },
    { label: "today", ...quota.day },
    { label: "this week", ...quota.week },
    { label: "this month", ...quota.month },
  ].filter((w) => w.max > 0).map((w) => ({ ...w, left: w.max - w.used, ratio: (w.max - w.used) / w.max })).sort((a, b) => a.ratio - b.ratio);
  const tightest = windows[0];
  if (!tightest) return null;
  // Paid accounts only hear about it when they are close.
  if (!free && tightest.ratio > 0.2) return null;
  return `${tightest.left} of ${tightest.max}${free ? " free" : ""} ${tightest.max === 1 ? "question" : "questions"} left ${tightest.label}`;
}
