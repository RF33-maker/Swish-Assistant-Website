/**
 * The order of the faces in Home's Following row: whatever has an update comes
 * first. Live games lead, then new results with the most recent at the front,
 * then everyone else in their usual order (you, leagues, teams, players).
 */

export interface FaceUpdate {
  live: boolean;
  /** When the update nobody has opened yet was played; null when there's nothing new. */
  newSince: string | null;
}

const rank = (u: FaceUpdate | undefined) => (u?.live ? 0 : u?.newSince ? 1 : 2);

export function updatesFirst<T extends { id: string }>(items: T[], updates: Record<string, FaceUpdate | undefined>): T[] {
  // Array.sort keeps ties in the order they came in, which is the usual order.
  return [...items].sort((a, b) => {
    const ua = updates[a.id];
    const ub = updates[b.id];
    const byRank = rank(ua) - rank(ub);
    if (byRank || rank(ua) !== 1) return byRank;
    return Date.parse(ub!.newSince!) - Date.parse(ua!.newSince!);
  });
}
