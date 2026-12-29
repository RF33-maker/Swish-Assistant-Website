import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { headshotVariantUrl } from "@/components/PlayerHeadshot";
import { supabase } from "@/lib/supabase";
import { usePlayerIdentity, nameCase } from "@/lib/followStory";
import { seasonOf } from "@/lib/statsHub";
import { latestTeams } from "@/lib/latestTeam";
import { parseMinutesPlayed, playedInGame } from "@/lib/gamesPlayed";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * Data for the app's player quick view (the sheet that opens from a game's box
 * score): who they are from the player records, and their career by season.
 * Only what the records hold is returned; there are no guesses for height or
 * age. Age comes from the public details call, which only answers for verified
 * adults.
 */

export interface QuickViewBio {
  first: string | null;
  last: string | null;
  position: string | null;
  shirt: string | null;
  heightCm: number | null;
  age: number | null;
  /** A cut-out headshot when there is one, else the plain photo. */
  photoUrl: string | null;
  cutout: boolean;
  slug: string | null;
}

export interface CareerSeason {
  key: string;
  order: number;
  teams: string[];
  /** Each team's name as stored and a competition it played in, for finding its badge. */
  teamRefs?: Record<string, { name: string; leagueId: string }>;
  /** The newest season only: the team of the most recent game (two teams in a season happens). */
  latest?: { team: string; ref: { name: string; leagueId: string } };
  gp: number;
  min: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  fgm: number;
  fga: number;
}

const PHOTO_BUCKET = "player-photos";

function ageFrom(dob: string | null | undefined): number | null {
  if (!dob) return null;
  const born = new Date(`${dob.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const beforeBirthday = now.getMonth() < born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() < born.getDate());
  if (beforeBirthday) age -= 1;
  return age > 0 && age < 80 ? age : null;
}

async function loadBio(playerId: string, ids: string[]): Promise<QuickViewBio> {
  const [{ data: rows }, { data: details }] = await Promise.all([
    supabase
      .from("players")
      .select("id, slug, firstname, familyname, position, shirtNumber, height_cm, photo_path, photo_path_bg_removed")
      .in("id", ids),
    supabase.rpc("get_player_public_details", { p_player_id: playerId }).maybeSingle(),
  ]);
  const list = (rows ?? []) as Array<Record<string, any>>;
  // The row the box score points at first, then its linked records.
  list.sort((a, b) => Number(b.id === playerId) - Number(a.id === playerId));
  const pick = <T,>(get: (r: Record<string, any>) => T | null | undefined): T | null => {
    for (const r of list) {
      const v = get(r);
      if (v != null && v !== "") return v;
    }
    return null;
  };
  const cutoutPath = pick((r) => r.photo_path_bg_removed as string | null);
  const photoPath = cutoutPath ?? pick((r) => r.photo_path as string | null);
  const shirt = pick((r) => r.shirtNumber as string | number | null);
  return {
    first: pick((r) => r.firstname as string | null),
    last: pick((r) => r.familyname as string | null),
    position: pick((r) => r.position as string | null),
    shirt: shirt != null ? String(shirt) : null,
    heightCm: pick((r) => (Number(r.height_cm) > 0 ? Number(r.height_cm) : null)),
    age: ageFrom((details as { date_of_birth?: string | null } | null)?.date_of_birth),
    photoUrl: photoPath ? supabase.storage.from(PHOTO_BUCKET).getPublicUrl(photoPath).data.publicUrl : null,
    cutout: !!cutoutPath,
    slug: list.find((r) => r.id === playerId)?.slug ?? pick((r) => r.slug as string | null),
  };
}

const CAREER_COLUMNS =
  "game_key, league_id, team_name, sminutes, spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, sfoulspersonal, sfieldgoalsmade, sfieldgoalsattempted, sfreethrowsattempted";

async function loadCareer(ids: string[]): Promise<CareerSeason[]> {
  const rows: Array<Record<string, any>> = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await supabase
      .from("player_stats")
      .select(CAREER_COLUMNS)
      .in("player_id", ids)
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  // Each game once (linked records can both carry it), and only games played.
  const seen = new Set<string>();
  const games = rows.filter((r) => {
    if (!r.game_key || seen.has(r.game_key) || !playedInGame(r)) return false;
    seen.add(r.game_key);
    return true;
  });
  if (!games.length) return [];

  const leagueIds = Array.from(new Set(games.map((r) => r.league_id).filter(Boolean))) as string[];
  const { data: comps } = await supabase
    .from("competitions")
    .select("league_id, season, name, slug, created_at")
    .in("league_id", leagueIds);
  const seasonByLeague = new Map((comps ?? []).map((c: any) => [c.league_id, seasonOf(c)]));

  const bySeason = new Map<string, CareerSeason>();
  for (const r of games) {
    const s = seasonByLeague.get(r.league_id) ?? { key: "Other", order: -1 };
    let line = bySeason.get(s.key);
    if (!line) {
      line = { key: s.key, order: s.order, teams: [], gp: 0, min: 0, pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, fgm: 0, fga: 0 };
      bySeason.set(s.key, line);
    }
    const team = clubDisplayName(String(r.team_name || ""));
    if (team && !line.teams.includes(team)) {
      line.teams.push(team);
      (line.teamRefs ??= {})[team] = { name: String(r.team_name), leagueId: String(r.league_id) };
    }
    line.gp += 1;
    line.min += parseMinutesPlayed(r);
    line.pts += Number(r.spoints) || 0;
    line.reb += Number(r.sreboundstotal) || 0;
    line.ast += Number(r.sassists) || 0;
    line.stl += Number(r.ssteals) || 0;
    line.blk += Number(r.sblocks) || 0;
    line.fgm += Number(r.sfieldgoalsmade) || 0;
    line.fga += Number(r.sfieldgoalsattempted) || 0;
  }
  const seasons = Array.from(bySeason.values()).sort((a, b) => b.order - a.order || b.key.localeCompare(a.key));
  if (seasons[0] && seasons[0].teams.length > 1) {
    const last = (await latestTeams(games as any, () => "me")).get("me");
    if (last) seasons[0].latest = { team: clubDisplayName(last.team), ref: { name: last.team, leagueId: last.leagueId } };
  }
  return seasons;
}

// ── The headshot, fast ──────────────────────────────────────────────────────
// The bio waits for the player's linked records (a call to the site) before it
// reads the players table, so the photo would arrive last. This reads the
// tapped record's own photo straight away, and lists (the Stats tab) fill it in
// for the rows on screen ahead of a tap.

export interface QuickViewPhoto {
  url: string;
  cutout: boolean;
}

const photoOf = (r: { photo_path?: string | null; photo_path_bg_removed?: string | null }): QuickViewPhoto | null => {
  const path = r.photo_path_bg_removed || r.photo_path;
  return path ? { url: supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl, cutout: !!r.photo_path_bg_removed } : null;
};

const photoKey = (playerId: string) => ["quick-view-photo", playerId];

/** The photo on this player record, or null when it has none (the bio then looks at their linked records). */
export function useQuickViewPhoto(playerId: string | null | undefined) {
  return useQuery({
    queryKey: photoKey(playerId ?? ""),
    enabled: !!playerId,
    staleTime: 30 * 60 * 1000,
    queryFn: async (): Promise<QuickViewPhoto | null> => {
      const { data } = await supabase.from("players").select("photo_path, photo_path_bg_removed").eq("id", playerId!).maybeSingle();
      return data ? photoOf(data) : null;
    },
  });
}

/** A storyline's player can sit under several ids: the first of them that has a photo, cut-outs before plain photos. */
export function useStoryPhoto(playerIds: string[] | undefined) {
  const ids = playerIds ?? [];
  return useQuery({
    queryKey: ["story-photo", ...ids],
    enabled: ids.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: async (): Promise<QuickViewPhoto | null> => {
      const { data, error } = await supabase.from("players").select("photo_path, photo_path_bg_removed").in("id", ids);
      if (error) throw error;
      const photos = (data ?? []).map(photoOf).filter((p): p is QuickViewPhoto => !!p);
      return photos.find((p) => p.cutout) ?? photos[0] ?? null;
    },
  });
}

/** Look up the photos for the rows on screen in one request, so a tap finds them ready. */
export function usePrefetchQuickViewPhotos(playerIds: string[]) {
  const client = useQueryClient();
  const key = playerIds.join(",");
  useEffect(() => {
    const missing = key.split(",").filter((id) => id && client.getQueryData(photoKey(id)) === undefined);
    if (!missing.length) return;
    let live = true;
    void supabase
      .from("players")
      .select("id, photo_path, photo_path_bg_removed")
      .in("id", missing)
      .then(({ data, error }) => {
        if (!live || error) return;
        const byId = new Map((data ?? []).map((r) => [r.id as string, r]));
        for (const id of missing) client.setQueryData(photoKey(id), byId.has(id) ? photoOf(byId.get(id)!) : null);
      });
    return () => { live = false; };
  }, [client, key]);
}

/** On a finger down: start loading the photo the sheet will show, before the tap lands. */
export function warmQuickViewPhoto(client: QueryClient, playerId: string | null | undefined) {
  if (!playerId) return;
  const photo = client.getQueryData<QuickViewPhoto | null>(photoKey(playerId));
  if (!photo) return;
  const img = new Image();
  img.src = headshotVariantUrl(photo.url, "web") ?? photo.url;
}

export function usePlayerQuickView(playerId: string | null | undefined) {
  const identity = usePlayerIdentity(playerId ?? undefined);
  const ids = identity.data ?? (identity.isError && playerId ? [playerId] : null);
  const idsKey = ids ? [...ids].sort().join(",") : "";

  const bio = useQuery({
    queryKey: ["quick-view-bio", playerId, idsKey],
    enabled: !!playerId && !!ids,
    staleTime: 30 * 60 * 1000,
    queryFn: () => loadBio(playerId!, ids!),
  });
  const career = useQuery({
    queryKey: ["quick-view-career", idsKey],
    enabled: !!ids && ids.length > 0,
    staleTime: 10 * 60 * 1000,
    queryFn: () => loadCareer(ids!),
  });
  return { bio: bio.data ?? null, bioLoading: !!playerId && (identity.isLoading || bio.isLoading), career: career.data ?? null, careerLoading: !!playerId && (identity.isLoading || career.isLoading) };
}

/** "6'8\" · 203 cm" */
export function heightLabel(cm: number | null | undefined): string | null {
  if (!cm) return null;
  const inches = Math.round(cm / 2.54);
  return `${Math.floor(inches / 12)}'${inches % 12}" · ${cm} cm`;
}

export { nameCase };
