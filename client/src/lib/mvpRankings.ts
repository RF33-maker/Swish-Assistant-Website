/**
 * The numbers behind the MVP Power Rankings card: every player's season averages in a
 * competition, their club's record, and a starting order.
 */
import { supabase } from "@/lib/supabase";
import { EXCLUDE_LIVE_GAMES } from "@/lib/gameResults";

export type MvpPlayer = {
  id: string;
  name: string;
  team: string;
  games: number;
  pts: number;
  reb: number;
  ast: number;
  wins: number;
  losses: number;
  /** Average Swish Score, plus up to ten points for the club's share of games won. */
  score: number;
  cutoutPath: string | null;
  photoPath: string | null;
};

export type MvpSeason = { players: MvpPlayer[]; lastGame: string | null };

const PAGE = 1000;

async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data || []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

type Line = { game_key: string; game_date: string | null; player_id: string | null; full_name: string | null; team_name: string | null; pts: number | null; reb: number | null; ast: number | null; game_score: number | null };
type Result = { game_key: string; home_team: string | null; away_team: string | null; home_score: number | null; away_score: number | null };

export async function loadMvpSeason(leagueId: string): Promise<MvpSeason> {
  const [lines, results] = await Promise.all([
    allRows<Line>((a, b) =>
      supabase
        .from("vw_player_game_scores")
        .select("game_key, game_date, player_id, full_name, team_name, pts, reb, ast, game_score")
        .eq("league_id", leagueId)
        .order("game_key")
        .order("player_id")
        .range(a, b),
    ),
    allRows<Result>((a, b) =>
      supabase
        .from("v_game_results")
        .select("game_key, home_team, away_team, home_score, away_score")
        .eq("league_id", leagueId)
        .or(EXCLUDE_LIVE_GAMES)
        .order("game_key")
        .range(a, b),
    ),
  ]);

  const record = new Map<string, [number, number]>();
  const finished = new Set<string>();
  results.forEach((g) => {
    if (!g.home_team || !g.away_team || g.home_score == null || g.away_score == null || g.home_score === g.away_score || finished.has(g.game_key)) return;
    finished.add(g.game_key);
    const homeWon = g.home_score > g.away_score;
    [[g.home_team, homeWon], [g.away_team, !homeWon]].forEach(([team, won]) => {
      const r = record.get(team as string) ?? [0, 0];
      r[won ? 0 : 1] += 1;
      record.set(team as string, r);
    });
  });

  type Sum = { id: string; name: string; team: string; last: string; games: number; pts: number; reb: number; ast: number; score: number };
  const sums = new Map<string, Sum>();
  let lastGame: string | null = null;
  lines.forEach((l) => {
    if (!l.player_id || !l.full_name || !l.team_name || !finished.has(l.game_key)) return;
    const day = l.game_date || "";
    if (day && (!lastGame || day > lastGame)) lastGame = day;
    const s = sums.get(l.player_id) ?? { id: l.player_id, name: l.full_name, team: l.team_name, last: day, games: 0, pts: 0, reb: 0, ast: 0, score: 0 };
    // A player who has moved is shown at the club they played for last.
    if (day >= s.last) {
      s.team = l.team_name;
      s.last = day;
    }
    s.games += 1;
    s.pts += l.pts ?? 0;
    s.reb += l.reb ?? 0;
    s.ast += l.ast ?? 0;
    s.score += Number(l.game_score ?? 0);
    sums.set(l.player_id, s);
  });

  const ids = Array.from(sums.keys());
  const photos = new Map<string, { photo_path: string | null; photo_path_bg_removed: string | null }>();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  await Promise.all(
    chunks.map(async (chunk) => {
      const { data } = await supabase.from("players").select("id, photo_path, photo_path_bg_removed").in("id", chunk);
      (data || []).forEach((p: any) => photos.set(p.id, p));
    }),
  );

  const players = Array.from(sums.values()).map((s): MvpPlayer => {
    const [wins, losses] = record.get(s.team) ?? [0, 0];
    return {
      id: s.id,
      name: s.name,
      team: s.team,
      games: s.games,
      pts: s.pts / s.games,
      reb: s.reb / s.games,
      ast: s.ast / s.games,
      wins,
      losses,
      score: s.score / s.games + (wins + losses ? (10 * wins) / (wins + losses) : 0),
      cutoutPath: photos.get(s.id)?.photo_path_bg_removed ?? null,
      photoPath: photos.get(s.id)?.photo_path ?? null,
    };
  });
  players.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { players, lastGame };
}

/** "Tre Baumgardner III" -> ["Tre", "Baumgardner"]: the numeral is dropped, as the step is narrow. */
export function stepName(name: string): [string, string] {
  const parts = name.trim().split(/\s+/).filter((p, i) => i === 0 || !/^(jr|sr|ii|iii|iv)\.?$/i.test(p));
  return parts.length < 2 ? ["", name.trim()] : [parts[0], parts.slice(1).join(" ")];
}
