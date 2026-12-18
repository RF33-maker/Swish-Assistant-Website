import type { SupabaseClient } from "@supabase/supabase-js";

/** Rows fetched from the top of a league's all-time list for one stat. */
const RECORD_FETCH = 40;
const PAGE = 1000;
const NAMES_AT_ONCE = 10;

export type RecordColumn = "spoints" | "sreboundstotal" | "sassists";
export type RecordRow = { player_id: string | null; full_name: string | null; game_key: string; league_id: string } & Record<string, any>;
export interface RecordLookup {
  /** The best games in the league at this number or above, highest first, at most RECORD_FETCH. */
  top: RecordRow[];
  matchedBefore: boolean;
  careerGames: number;
}
export interface RecordQuestion {
  gameKey: string;
  playerId: string;
  name: string;
  column: RecordColumn;
  value: number;
  /** Every season and cup of the league. */
  familyIds: string[];
}

type Page = { data: any[] | null; error: any; count: number | null };

/** Every row: the first page says how many there are, the rest come together. */
export async function everyRow(page: (from: number, to: number, counted: boolean) => PromiseLike<Page>): Promise<any[]> {
  const first = await page(0, PAGE - 1, true);
  if (first.error) throw first.error;
  const starts: number[] = [];
  for (let at = PAGE; at < (first.count ?? 0); at += PAGE) starts.push(at);
  const rest = await Promise.all(starts.map((at) => page(at, at + PAGE - 1, false)));
  for (const r of rest) if (r.error) throw r.error;
  return [...(first.data ?? []), ...rest.flatMap((r) => r.data ?? [])];
}

async function answerAll(db: SupabaseClient, questions: RecordQuestion[]): Promise<Array<Promise<RecordLookup>>> {
  const lowest = (qs: RecordQuestion[]) => Math.min(...qs.map((q) => q.value));

  // One sorted list per league and stat. Any question's own list is the part of
  // it at that value or above, so asking once from the lowest value is enough.
  const listKey = (q: RecordQuestion) => `${q.column}|${q.familyIds.join(",")}`;
  const lists = new Map<string, RecordQuestion[]>();
  const byColumn = new Map<RecordColumn, RecordQuestion[]>();
  for (const q of questions) {
    lists.set(listKey(q), [...(lists.get(listKey(q)) ?? []), q]);
    byColumn.set(q.column, [...(byColumn.get(q.column) ?? []), q]);
  }
  const best = new Map<string, Promise<RecordRow[]>>();
  lists.forEach((qs, key) => {
    const { column, familyIds } = qs[0];
    best.set(key, (async () => {
      const { data, error } = await db.from("player_stats").select(`player_id, full_name, game_key, league_id, ${column}`)
        .in("league_id", familyIds).gte(column, lowest(qs)).order(column, { ascending: false }).limit(RECORD_FETCH);
      if (error) throw error;
      return (data ?? []) as unknown as RecordRow[];
    })());
  });

  // Every named player's games, once, for the career count and earlier matches.
  const names = Array.from(new Set(questions.map((q) => q.name)));
  // A few names at a time: each group fits on one page, so none waits for a second.
  const groups = Array.from({ length: Math.ceil(names.length / NAMES_AT_ONCE) }, (_, i) => names.slice(i * NAMES_AT_ONCE, (i + 1) * NAMES_AT_ONCE));
  const gamesByName = Promise.all(groups.map((group) => everyRow((from, to, counted) =>
    db.from("player_stats").select("full_name, game_key, spoints, sreboundstotal, sassists", counted ? { count: "exact" } : undefined)
      .in("full_name", group).order("id").range(from, to)))).then((lists) => lists.flat());

  // The same player under another spelling: only games at the numbers that matter.
  const gamesById = new Map<RecordColumn, Promise<any[]>>();
  byColumn.forEach((qs, column) => {
    const ids = Array.from(new Set(qs.map((q) => q.playerId)));
    gamesById.set(column, everyRow((from, to, counted) =>
      db.from("player_stats").select(`player_id, game_key, ${column}`, counted ? { count: "exact" } : undefined)
        .in("player_id", ids).gte(column, lowest(qs)).order("id").range(from, to)));
  });

  return questions.map(async (q) => {
    const [list, named, byId] = await Promise.all([best.get(listKey(q))!, gamesByName, gamesById.get(q.column)!]);
    const mine = named.filter((r) => r.full_name === q.name);
    const matches = (r: any) => r[q.column] != null && Number(r[q.column]) >= q.value && r.game_key !== q.gameKey;
    return {
      top: list.filter((r) => Number(r[q.column]) >= q.value),
      matchedBefore: mine.some(matches) || byId.some((r) => r.player_id === q.playerId && matches(r)),
      careerGames: mine.length,
    };
  });
}

/**
 * Answers "where does this game rank?" for many games at once. Questions asked
 * in the same breath go to the database together: the Feed used to send four
 * queries for every big game, over 150 in all, before it could show a post.
 * A failed query rejects the questions that needed it.
 */
export function recordLookups(db: SupabaseClient) {
  let waiting: Array<{ q: RecordQuestion; resolve: (a: Promise<RecordLookup>) => void; reject: (e: unknown) => void }> = [];
  return (q: RecordQuestion): Promise<RecordLookup> =>
    new Promise((resolve, reject) => {
      waiting.push({ q, resolve, reject });
      if (waiting.length > 1) return;
      queueMicrotask(() => {
        const batch = waiting;
        waiting = [];
        answerAll(db, batch.map((w) => w.q)).then((answers) => batch.forEach((w, i) => w.resolve(answers[i])), (e) => batch.forEach((w) => w.reject(e)));
      });
    });
}

export { RECORD_FETCH };
