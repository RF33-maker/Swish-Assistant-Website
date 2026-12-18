/**
 * Every box-score line for a league page's player tables.
 *
 * A row has 88 columns and a season has thousands of rows, so this asks for
 * the columns the page uses (about half) and fetches the pages side by side
 * once the first says how many there are.
 */

/** A column the league page starts reading has to be added here, or it arrives undefined. */
export const LEAGUE_PLAYER_STAT_COLUMNS = [
  "id", "league_id", "player_id", "game_key", "stop", "age_group",
  "full_name", "firstname", "familyname", "team_name", "shirtnumber",
  "sminutes", "spoints", "sreboundstotal", "sreboundsoffensive", "sreboundsdefensive",
  "sassists", "ssteals", "sblocks", "sblocksreceived", "sturnovers", "sfoulspersonal", "splusminuspoints",
  "sfieldgoalsmade", "sfieldgoalsattempted", "sfieldgoalspercentage",
  "stwopointersmade", "stwopointersattempted",
  "sthreepointersmade", "sthreepointersattempted", "sthreepointerspercentage",
  "sfreethrowsmade", "sfreethrowsattempted", "sfreethrowspercentage",
  "efg_percent", "ts_percent", "three_point_rate", "usage_percent", "ast_percent", "ast_to_ratio",
  "oreb_percent", "dreb_percent", "reb_percent", "tov_percent", "off_rating", "def_rating", "net_rating", "pie",
  "pts_percent_2pt", "pts_percent_3pt", "pts_percent_midrange", "pts_percent_pitp", "pts_percent_fastbreak",
  "player_possessions", "pts_percent_second_chance", "pts_percent_off_turnovers", "pts_percent_ft",
].join(", ");

const PAGE_SIZE = 1000;
const ATTEMPTS = 3;

type PageResult = { rows: any[]; total: number | null };

/**
 * `onFirstPage` gets the first thousand rows while the rest load, so the table
 * can show something early. It isn't called when one page holds everything.
 * If a page can't be loaded, the rows before it are returned.
 */
export async function fetchLeaguePlayerStats(
  db: { from: (table: string) => any },
  leagueIds: string[],
  onFirstPage?: (rows: any[]) => void,
): Promise<any[]> {
  const load = async (page: number): Promise<PageResult | null> => {
    for (let attempt = 1; ; attempt++) {
      let error: { message?: string } | null = null;
      try {
        const query = db.from("player_stats").select(LEAGUE_PLAYER_STAT_COLUMNS, page === 0 ? { count: "exact" } : undefined);
        const result = await (leagueIds.length === 1 ? query.eq("league_id", leagueIds[0]) : query.in("league_id", leagueIds))
          // player_id alone leaves a player's games in no fixed order, so a row
          // could land on two pages or on none. id settles it.
          .order("player_id", { ascending: true, nullsFirst: false })
          .order("id", { ascending: true })
          .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
        if (!result.error) return { rows: result.data ?? [], total: result.count ?? null };
        error = result.error;
      } catch (err) {
        error = err as Error;
      }
      if (attempt >= ATTEMPTS) {
        console.error("Error fetching player stats page", page, "after retries:", error);
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  };

  const first = await load(0);
  if (!first) return [];
  const pages = Math.ceil((first.total ?? first.rows.length) / PAGE_SIZE);
  if (pages <= 1) return first.rows;

  onFirstPage?.(first.rows);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => load(i + 1)));
  const rows = [...first.rows];
  for (const page of rest) {
    if (!page) break;
    rows.push(...page.rows);
  }
  return rows;
}
