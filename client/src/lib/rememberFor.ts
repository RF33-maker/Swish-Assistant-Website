/**
 * Remembers the answer to a lookup for a while, so a screen that refreshes
 * every few minutes doesn't ask the database the same question each time.
 * Callers asking at once share one request, and a failure is never kept.
 */
export function rememberFor<T>(ms: number, now: () => number = Date.now) {
  const kept = new Map<string, { until: number; answer: Promise<T> }>();
  return (key: string, ask: () => Promise<T>): Promise<T> => {
    const t = now();
    kept.forEach((entry, k) => { if (entry.until <= t) kept.delete(k); });
    const hit = kept.get(key);
    if (hit) return hit.answer;
    const entry = { until: t + ms, answer: ask() };
    kept.set(key, entry);
    entry.answer.catch(() => { if (kept.get(key) === entry) kept.delete(key); });
    return entry.answer;
  };
}
