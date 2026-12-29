/**
 * Is the Basketball England data falling behind? Worked out from what is saved, so it also
 * catches a job that never ran at all, not only one that ran and failed. The failure emails
 * (server/jobAlerts.ts) are the other half.
 */

/** A weekend job that hasn't saved anything in this long has missed at least one weekend. */
export const SCORES_QUIET_DAYS = 9;

export type FeedSnapshot = {
  /** Today in the UK, as YYYY-MM-DD. */
  today: string;
  /** When any Division Two score was last saved, or null if none ever was. */
  scoresReadAt: string | null;
  /** Match dates of National Cup games before today that still have no score. */
  unscoredCupDates: string[];
};

const dayMonth = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

export function feedProblems({ today, scoresReadAt, unscoredCupDates }: FeedSnapshot): string[] {
  const problems: string[] = [];

  if (unscoredCupDates.length > 0) {
    const oldest = [...unscoredCupDates].sort()[0];
    const n = unscoredCupDates.length;
    problems.push(`${n} National Cup game${n === 1 ? " has" : "s have"} no score, the oldest from ${dayMonth(oldest)}.`);
  }

  // Nothing is played from June to September, so a quiet job means nothing then.
  const month = Number(today.slice(5, 7));
  const inSeason = month >= 10 || month <= 5;
  if (inSeason && scoresReadAt) {
    const read = scoresReadAt.slice(0, 10);
    const quietDays = Math.round((Date.parse(today) - Date.parse(read)) / 86_400_000);
    if (quietDays > SCORES_QUIET_DAYS) problems.push(`No Division Two scores have been saved since ${dayMonth(read)}.`);
  }

  return problems;
}
