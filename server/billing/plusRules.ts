/**
 * Who may use a Swish+ feature on the server.
 *
 *   full    members, coaches (Coach includes Swish+) and admins
 *   locked  Swish+ is on sale and this person doesn't have it
 *   hidden  Swish+ isn't on sale yet, so only admins see its features. That way nothing appears
 *           free and is later taken away.
 *
 * A grant made by hand (a `manual` plus row in user_entitlements, e.g. a tester) is full access
 * before launch as well as after: that's how testers get Swish+ ahead of the sale.
 *
 * "On sale" is the same switch the client reads (VITE_SWISH_PLUS_LIVE), or SWISH_PLUS_LIVE where
 * the server's environment is set apart from the build's.
 */
export type PlusAccess = "full" | "locked" | "hidden";

export const plusLive = (): boolean =>
  (process.env.SWISH_PLUS_LIVE ?? process.env.VITE_SWISH_PLUS_LIVE) === "true";

export type Caller = { id: string; role: string | null } | null;

export function decidePlusAccess(live: boolean, who: Caller, hasPlus: boolean, granted = false): PlusAccess {
  if (who?.role === "admin") return "full";
  if (who && granted) return "full";
  if (!live) return "hidden";
  if (who?.role === "coach" || hasPlus) return "full";
  return "locked";
}
