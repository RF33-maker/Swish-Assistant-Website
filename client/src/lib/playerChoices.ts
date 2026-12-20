import { supabase } from "@/lib/supabase";
import type { NewFollow } from "@/lib/follows";
import type { LeagueCompRow } from "@/lib/leagueKeys";
import type { LeagueDirectory } from "@/lib/leagueDirectory";
import { clubDisplayName, clubSlug } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";
import { foldName } from "@shared/playerNameKey";
import { playerPath } from "@shared/seo";
import { namesMatch } from "@/lib/fuzzyMatch";
import { isInitialOnlyName } from "@/lib/profileMatches";

/**
 * Players offered to follow in the app's first-run setup, one per person:
 * search, plus suggestions from the leagues just picked. A person is followed
 * the way /preferences does it (same rules, copied from there), under the key
 * their player page uses and with every record of theirs, so every game counts.
 */

export interface Rec { full_name: string; team_name: string | null }
export interface PlayerChoice { key: string; name: string; members: Rec[]; team: string | null; leagueId: string | null; ids: string[]; photo: string | null }

export const isCup = (c: LeagueCompRow | undefined) => /\b(cup|trophy|play-?offs?)\b/i.test(c?.name ?? "");

/** A name folded for comparison: case, accents and punctuation ignored. */
const personKey = (name: string) => foldName(name).replace(/[^a-z0-9]+/g, " ").trim();
const surnameOf = (name: string) => personKey(name).split(" ").pop() ?? "";
const firstOf = (name: string) => personKey(name).split(" ")[0] ?? "";

/**
 * Whether two records are the same person, by the rule their player page
 * uses to combine records (fuzzyMatch's namesMatch), held tighter for a list:
 * the same surname always; the same first name ("Marlee Ann Ball" is "Marlee
 * Ball"), or a different spelling of it only on the same club ("Tom" and
 * "Thomas" Browne together, but never "Nathan" and "Jonathan" Brown from
 * different teams). Abbreviated names ("M. Ball") only join an exact match;
 * the list hides them beside the full name.
 */
export const samePerson = (a: Rec, b: Rec) => {
  if (personKey(a.full_name) === personKey(b.full_name)) return true;
  if (isInitialOnlyName(a.full_name) || isInitialOnlyName(b.full_name)) return false;
  if (surnameOf(a.full_name) !== surnameOf(b.full_name) || !namesMatch(a.full_name, b.full_name)) return false;
  if (firstOf(a.full_name) === firstOf(b.full_name)) return true;
  return !!a.team_name && !!b.team_name && clubSlug(a.team_name) === clubSlug(b.team_name);
};

/** The key their player page is found under, so this follow and the page's Follow button agree. */
export const pageKey = (p: { slug: string | null; full_name: string; id: string }) => {
  const path = playerPath(p);
  return path ? decodeURIComponent(path.replace(/^\/player\//, "")) : p.id;
};

type PlayerRow = {
  id: string;
  slug: string | null;
  full_name: string | null;
  team_name: string | null;
  league_id: string | null;
  photo_path: string | null;
  photo_path_bg_removed: string | null;
};
const PLAYER_COLUMNS = "id, slug, full_name, team_name, league_id, photo_path, photo_path_bg_removed";

const photoUrl = (p: PlayerRow) => {
  const path = p.photo_path_bg_removed || p.photo_path;
  return path ? supabase.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;
};

/**
 * Records grouped into people. Which record speaks for a person: one from a
 * league playing now, then a cup playing now, then anything older.
 */
function groupPeople(rows: PlayerRow[], directory: LeagueDirectory): Array<PlayerChoice & { active: boolean }> {
  const activeIds = new Set(directory.active.map((c) => c.league_id));
  const rank = (leagueId: string) => {
    const c = directory.compById.get(leagueId);
    return (activeIds.has(leagueId) ? 0 : 2) + (isCup(c) ? 1 : 0);
  };
  const groups: Array<{ recs: Array<PlayerRow & { full_name: string; league_id: string }>; photo: string | null }> = [];
  for (const p of rows) {
    const comp = p.league_id ? directory.compById.get(p.league_id) : undefined;
    if (!comp || isYouthCompetition(comp) || !p.full_name || !p.league_id) continue;
    const rec = p as PlayerRow & { full_name: string; league_id: string };
    let g = groups.find((x) => x.recs.some((r) => samePerson(r, rec)));
    if (!g) groups.push((g = { recs: [], photo: null }));
    g.recs.push(rec);
    if (!g.photo) g.photo = photoUrl(p);
  }
  return groups.map(({ recs, photo }) => {
    const best = [...recs].sort((a, b) => rank(a.league_id) - rank(b.league_id) || Number(!a.slug) - Number(!b.slug))[0];
    return {
      key: pageKey(best),
      name: best.full_name,
      members: recs.map((r) => ({ full_name: r.full_name, team_name: r.team_name })),
      team: best.team_name ? clubDisplayName(best.team_name) : null,
      leagueId: best.league_id,
      ids: recs.map((r) => r.id),
      photo,
      active: rank(best.league_id) < 2,
    };
  });
}

/** Up to 25 people whose name contains `query`, those playing now first. */
export async function searchPlayers(query: string, directory: LeagueDirectory): Promise<PlayerChoice[]> {
  const { data } = await supabase.from("players").select(PLAYER_COLUMNS).ilike("full_name", `%${query}%`).limit(200);
  const all = groupPeople((data ?? []) as PlayerRow[], directory);
  // The feed leaves "B. Dinkins" rows beside "Brittany Dinkins"; offer only the real one.
  const shadowed = (g: PlayerChoice) => {
    const m = g.name.match(/^([A-Z])\.\s*(.+)$/i);
    if (!m) return false;
    const [, initial, surname] = m;
    return all.some(
      (o) =>
        o !== g &&
        o.team === g.team &&
        o.name.toLowerCase().startsWith(initial.toLowerCase()) &&
        o.name.toLowerCase().endsWith(` ${surname.toLowerCase()}`) &&
        !/^[A-Z]\./i.test(o.name),
    );
  };
  return all
    .filter((g) => !shadowed(g))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
    .slice(0, 25);
}

/**
 * The leading scorers of these leagues this season, a few from each in turn,
 * faces first: the people a new follower most likely came for.
 */
export async function suggestedPlayers(leagueKeys: string[], directory: LeagueDirectory, perLeague = 6): Promise<PlayerChoice[]> {
  const compsByKey = new Map<string, string[]>();
  for (const c of directory.active) {
    if (isCup(c)) continue;
    const k = directory.lk.keyOf(c);
    if (!k || !leagueKeys.includes(k)) continue;
    compsByKey.set(k, [...(compsByKey.get(k) ?? []), c.league_id]);
  }
  const leagueIds = Array.from(compsByKey.values()).flat();
  if (!leagueIds.length) return [];

  const { data: avgs } = await supabase
    .from("v_player_season_averages")
    .select("player_name, team_name, league_id, games_played, avg_pts")
    .in("league_id", leagueIds)
    .gte("games_played", 3)
    .order("avg_pts", { ascending: false })
    .limit(leagueIds.length * 14);
  const leaders = ((avgs ?? []) as Array<{ player_name: string | null; team_name: string | null; league_id: string }>).filter(
    (r) => r.player_name && !isInitialOnlyName(r.player_name),
  );
  if (!leaders.length) return [];

  const { data: rows } = await supabase
    .from("players")
    .select(PLAYER_COLUMNS)
    .in("league_id", leagueIds)
    .in("full_name", Array.from(new Set(leaders.map((r) => r.player_name!))));
  const people = groupPeople((rows ?? []) as PlayerRow[], directory);
  const personFor = (r: (typeof leaders)[number]) =>
    people.find((p) => p.members.some((m) => samePerson(m, { full_name: r.player_name!, team_name: r.team_name })));

  // Per league: its top scorers in order, one entry per person, faces first.
  const perKey = Array.from(compsByKey.entries()).map(([, ids]) => {
    const seen = new Set<string>();
    const list: PlayerChoice[] = [];
    for (const r of leaders) {
      if (!ids.includes(r.league_id)) continue;
      const p = personFor(r);
      if (!p || seen.has(p.key)) continue;
      seen.add(p.key);
      list.push(p);
      if (list.length >= perLeague + 4) break;
    }
    return list
      .map((p, i) => ({ p, order: i + (p.photo ? 0 : 6) }))
      .sort((a, b) => a.order - b.order)
      .slice(0, perLeague)
      .map((x) => x.p);
  });

  // Taken in turn, so each league picked shows up near the top.
  const out: PlayerChoice[] = [];
  const keys = new Set<string>();
  for (let i = 0; i < perLeague; i++) {
    for (const list of perKey) {
      const p = list[i];
      if (p && !keys.has(p.key)) {
        keys.add(p.key);
        out.push(p);
      }
    }
  }
  return out;
}

/**
 * The follow for a person, with every record of theirs in every competition
 * (a search only sees the first couple of hundred name matches): everyone
 * with their surname, kept when they are the same person as any name this
 * choice already stands for.
 */
export async function playerFollowFor(p: PlayerChoice): Promise<NewFollow> {
  const surname = (p.name.trim().split(/\s+/).pop() ?? p.name).replace(/[,()*%\\]/g, "");
  const { data } = await supabase
    .from("players")
    .select("id, full_name, team_name")
    .or(`full_name.ilike.${surname},full_name.ilike.% ${surname}`)
    .limit(500);
  const same = (data ?? []).filter((r) => r.full_name && p.members.some((m) => samePerson(m, r))).map((r) => r.id);
  const ids = Array.from(new Set([...p.ids, ...same]));
  return { kind: "player", key: p.key, label: p.name, subtitle: p.team, image_url: p.photo, league_id: p.leagueId, player_ids: ids };
}
