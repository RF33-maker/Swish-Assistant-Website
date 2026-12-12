import { supabaseAdmin as db } from "../supabaseServiceClient";
import type { AskQuota, AskTier, AskUsage } from "@shared/askSwish";
import { LIMITS, WINDOWS, fullWindow, windowReset, windowStart, type Limits, type Window } from "./limits";

/**
 * Ask Swish quotas: what an account has used against its plan (limits.ts).
 * Counts come from ask_swish_questions, so they survive deploys and are
 * shared across server instances; a question that can't be written there is
 * remembered in memory instead, so a database hiccup never lifts the limit.
 */

export type Tier = AskTier;
export { LIMITS };

/** Questions the table wouldn't take, per process. */
const memory = new Map<string, number[]>();

async function countSince(userId: string, since: number): Promise<number> {
  const { count, error } = await db
    .from("ask_swish_questions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    // A question that broke on our side doesn't use up the allowance.
    .neq("status", "failed")
    .gte("asked_at", new Date(since).toISOString());
  // A missing table answers 204 with a null count and no error, so a null count is also "unavailable".
  if (error || count == null) {
    console.warn("[ask-swish] couldn't count questions, limits in memory only:", error?.message ?? "no count returned");
    return 0;
  }
  return count;
}

/** The earliest question still counted in a window. */
async function oldestSince(userId: string, since: number): Promise<number | null> {
  const { data } = await db
    .from("ask_swish_questions")
    .select("asked_at")
    .eq("user_id", userId)
    .neq("status", "failed")
    .gte("asked_at", new Date(since).toISOString())
    .order("asked_at", { ascending: true })
    .limit(1);
  return data?.[0]?.asked_at ? new Date(data[0].asked_at).getTime() : null;
}

export async function quotaFor(userId: string, tier: Tier): Promise<AskQuota> {
  const limits = LIMITS[tier];
  const now = Date.now();
  const remembered = memory.get(userId) ?? [];
  const inMemory = (w: Window) => remembered.filter((t) => t >= windowStart(w, now));
  const counts: Limits = { hour: 0, day: 0, week: 0, month: 0 };
  await Promise.all(WINDOWS.filter((w) => limits[w] > 0).map(async (w) => {
    counts[w] = (await countSince(userId, windowStart(w, now))) + inMemory(w).length;
  }));
  const exhausted = fullWindow(counts, limits);
  let resetAt: string | null = null;
  if (exhausted) {
    const logged = exhausted === "day" ? null : await oldestSince(userId, windowStart(exhausted, now));
    const oldest = Math.min(logged ?? now, inMemory(exhausted)[0] ?? now);
    resetAt = new Date(windowReset(exhausted, now, oldest)).toISOString();
  }
  const window = (w: Window) => ({ used: counts[w], max: limits[w] });
  return { tier, hour: window("hour"), day: window("day"), week: window("week"), month: window("month"), exhausted, resetAt };
}

/** Records the question as it starts, so an abandoned stream still counts. Returns the row id, or null if it could only be remembered in memory. */
export async function recordQuestion(userId: string, tier: Tier, model: string, surface: string): Promise<number | null> {
  const { data, error } = await db.from("ask_swish_questions").insert({ user_id: userId, tier, model, surface }).select("id").single();
  if (error) { memory.set(userId, [...(memory.get(userId) ?? []), Date.now()]); return null; }
  return data.id as number;
}

export async function recordUsage(id: number | null, usage: AskUsage | null, status: "done" | "failed"): Promise<void> {
  if (id == null) return;
  await db.from("ask_swish_questions").update({
    status,
    rounds: usage?.rounds ?? null, input_tokens: usage?.input ?? null, cache_write_tokens: usage?.cacheWrite ?? null,
    cache_read_tokens: usage?.cacheRead ?? null, output_tokens: usage?.output ?? null,
  }).eq("id", id);
}
