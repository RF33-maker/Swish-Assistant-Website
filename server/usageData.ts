/**
 * Removes one account's usage analytics from PostHog when the account is
 * deleted (a step in server/accountData.ts). Set-up: docs/usage-analytics.md.
 *
 * Needs POSTHOG_PERSONAL_API_KEY (scope person:write) and POSTHOG_PROJECT_ID.
 * If the site is collecting usage (VITE_POSTHOG_KEY) without them, deletion
 * stops with an error rather than quietly leaving the data behind.
 */

export interface UsageData {
  /** Deletes the person and their events. Returns how many people matched (0 or 1). */
  deletePerson(userId: string): Promise<number>;
}

/** Null when usage analytics isn't switched on: there is nothing to delete. */
export function liveUsageData(env: Record<string, string | undefined> = process.env, request: typeof fetch = fetch): UsageData | null {
  const { POSTHOG_PERSONAL_API_KEY: key, POSTHOG_PROJECT_ID: project } = env;
  if (!env.VITE_POSTHOG_KEY && !key) return null;
  const host = (env.POSTHOG_API_HOST || "https://eu.posthog.com").replace(/\/+$/, "");

  return {
    async deletePerson(userId) {
      if (!key || !project) {
        throw new Error("Usage analytics is on, but POSTHOG_PERSONAL_API_KEY or POSTHOG_PROJECT_ID isn't set, so this account's usage data can't be deleted.");
      }
      const res = await request(`${host}/api/projects/${encodeURIComponent(project)}/persons/bulk_delete/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ distinct_ids: [userId], delete_events: true, delete_recordings: true }),
      });
      if (!res.ok) throw new Error(`Usage data wasn't deleted (${res.status}). Try again.`);
      const result = (await res.json()) as { persons_found?: number; deletion_errors?: unknown[] };
      // A failure part-way comes back here, not as an error status.
      if (result.deletion_errors?.length) throw new Error("Usage data was only partly deleted. Try again.");
      return result.persons_found ?? 0;
    },
  };
}
