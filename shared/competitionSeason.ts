/**
 * Which season a competition belongs to, and which of two is newer.
 *
 * The `season` column can't be ordered on by itself: it is empty for some
 * competitions (both men's SLB rows) and Postgres puts those first when sorting
 * newest-first, so the season often has to come from the name instead.
 */

type SeasonFields = { season?: string | null; name?: string | null };

/** "2026/27" from the season field and name, else the season field, else the name. */
export function competitionSeasonLabel({ season, name }: SeasonFields): string {
  const text = `${season || ""} ${name || ""}`;

  // "2026/27", "2026-2027"
  const long = text.match(/\b(20\d{2})\s*[-/]\s*(?:20)?(\d{2})\b/);
  if (long) return `${long[1]}/${long[2]}`;

  // "26-27": only two recent years in a row, so "U12-13" isn't read as a season.
  const short = text.match(/\b(\d{2})\s*[-/]\s*(\d{2})\b/);
  if (short && Number(short[1]) >= 20 && Number(short[2]) === Number(short[1]) + 1) return `20${short[1]}/${short[2]}`;

  return season || name || "";
}

function seasonRank(label: string): number {
  const year = label.match(/\b20\d{2}\b/);
  // "2026/27" starts later in the year than a summer "2026".
  if (year) return Number(year[0]) + (label.includes("/") ? 0.5 : 0);
  // "Season 2" (REBA SL)
  const ordinal = label.match(/\bseason\s+(\d{1,2})\b/i);
  return ordinal ? Number(ordinal[1]) : 0;
}

/** Sort comparator: newest season first, competitions with no season to be read last. */
export function newestSeasonFirst(a: SeasonFields, b: SeasonFields): number {
  return seasonRank(competitionSeasonLabel(b)) - seasonRank(competitionSeasonLabel(a));
}
