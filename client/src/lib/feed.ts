import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useFollows, type Follow } from "@/lib/follows";
import { useMyClaim } from "@/lib/playerClaims";
import { gameRecap } from "@shared/recaps";
import { clubSlug, isSameTeam } from "@shared/teamIdentity";
import { isYouthCompetition } from "@shared/youth";

/**
 * The app's Feed. Posts aren't stored: each is built from the data when the
 * Feed loads, written from the stats by template (like the game recaps), and
 * carries a stable key ("final:<game_key>", "perf:<game_key>:<player_id>",
 * "news:<id>") that likes hang off. Youth competitions are left out.
 *
 * Order: posts about players and teams you follow (or yourself, for a
 * claimed player), then your leagues, then everything else; newest first
 * within each.
 */

const WINDOW_DAYS = 10;

export type FeedPostKind = "final" | "performance" | "news";

export interface FeedPost {
  key: string;
  kind: FeedPostKind;
  at: string;
  /** The followable league this belongs to, as a nav key ("league:<slug>" / "competition:<slug>"). */
  leagueKey: string | null;
  leagueId: string | null;
  competition: string | null;
  teams: string[];
  playerIds: string[];
  /** Big text: "Final", "34 PTS", or the article's headline. */
  headline: string;
  body: string;
  /** Replaces the kind's label, e.g. "Triple-double". */
  badge?: string;
  href: string;
  /** Who the post is about, for its avatar. */
  team: string | null;
  imageUrl: string | null;
}

interface Competition {
  league_id: string;
  slug: string;
  name: string;
  age_group: string | null;
  competition_id: string | null;
  parent_league_id: string | null;
}

interface TeamRow {
  game_key: string;
  name: string;
  tot_spoints: number | null;
  p1_score: number | null;
  p2_score: number | null;
  p3_score: number | null;
  p4_score: number | null;
  game_leaders_json: { sPoints?: Record<string, { tot?: number; firstName?: string; familyName?: string; name?: string }> } | null;
}

const fullName = (p: { firstName?: string; familyName?: string; name?: string }) =>
  [p.firstName?.trim(), p.familyName?.trim()].filter(Boolean).join(" ") || p.name || "";

/** "a, b and c" */
const listJoin = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

const topScorer = (row: TeamRow | undefined) => {
  const p = row?.game_leaders_json?.sPoints?.["1"];
  return p?.tot != null ? { name: fullName(p), pts: p.tot } : null;
};

export interface FeedLeague {
  /** Nav key, as followed: "league:<slug>" or "competition:<slug>". */
  key: string;
  label: string;
  leagueId: string | null;
  posts: number;
}

async function loadFeed(): Promise<{ posts: FeedPost[]; leagues: FeedLeague[] }> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: comps }, { data: brands }, { data: games }, { data: articles }] = await Promise.all([
    supabase.from("competitions").select("league_id, slug, name, age_group, competition_id, parent_league_id").eq("is_public", true),
    supabase.from("leagues").select("id, slug, name"),
    supabase
      .from("game_schedule")
      .select("game_key, matchtime, hometeam, awayteam, league_id")
      .eq("status", "final")
      .gte("matchtime", since)
      .order("matchtime", { ascending: false })
      .limit(150),
    supabase
      .from("news_articles")
      .select("id, slug, title, summary, image_url, published_at, news_article_tags(kind, key, label)")
      .eq("is_published", true)
      .gte("published_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .order("published_at", { ascending: false })
      .limit(15),
  ]);

  const compById = new Map((comps ?? []).map((c) => [c.league_id, c as Competition]));
  const compBySlug = new Map((comps ?? []).map((c) => [c.slug, c as Competition]));
  const brandById = new Map((brands ?? []).map((b) => [b.id, b as { id: string; slug: string; name: string }]));
  const brandBySlug = new Map((brands ?? []).map((b) => [b.slug as string, b.name as string]));
  // A competition belongs to its brand's league when it has one ("league:nbl-division-one"),
  // else to its parent competition, else it is its own.
  const leagueKeyOf = (c: Competition | undefined): string | null => {
    if (!c) return null;
    const brand = c.competition_id ? brandById.get(c.competition_id) : undefined;
    if (brand) return `league:${brand.slug}`;
    const parent = c.parent_league_id ? compById.get(c.parent_league_id) : undefined;
    return parent && parent !== c ? leagueKeyOf(parent) : `competition:${c.slug}`;
  };

  // Public, senior games only.
  const senior = (games ?? []).filter((g) => {
    const c = compById.get(g.league_id);
    return c && !isYouthCompetition(c);
  });
  const keys = senior.map((g) => g.game_key);

  const [{ data: teamRows }, { data: big }] = keys.length
    ? await Promise.all([
        supabase
          .from("team_stats")
          .select("game_key, name, tot_spoints, p1_score, p2_score, p3_score, p4_score, game_leaders_json")
          .in("game_key", keys),
        supabase
          .from("player_stats")
          .select("game_key, player_id, full_name, team_name, spoints, sreboundstotal, sassists, sthreepointersmade")
          .in("game_key", keys)
          .or("spoints.gte.28,sreboundstotal.gte.16,sassists.gte.11,and(spoints.gte.20,sreboundstotal.gte.10),and(spoints.gte.20,sassists.gte.10)")
          .limit(400),
      ])
    : [{ data: [] }, { data: [] }];

  const teamsByGame = new Map<string, TeamRow[]>();
  for (const t of (teamRows ?? []) as TeamRow[]) {
    (teamsByGame.get(t.game_key) ?? teamsByGame.set(t.game_key, []).get(t.game_key)!).push(t);
  }

  const posts: FeedPost[] = [];
  const gameByKey = new Map(senior.map((g) => [g.game_key, g]));

  for (const g of senior) {
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const side = (name: string) => sides.find((t) => t.name === name) ?? sides.find((t) => isSameTeam(t.name, name));
    const home = side(g.hometeam);
    const away = side(g.awayteam);
    if (home?.tot_spoints == null || away?.tot_spoints == null) continue;
    const quarters = ([1, 2, 3, 4] as const).map((q) => ({
      home: Number(home[`p${q}_score`] ?? 0),
      away: Number(away[`p${q}_score`] ?? 0),
    }));
    const recap = gameRecap({
      home: g.hometeam,
      away: g.awayteam,
      homeScore: home.tot_spoints,
      awayScore: away.tot_spoints,
      competition: comp?.name,
      quarters,
      topHome: topScorer(home),
      topAway: topScorer(away),
    });
    posts.push({
      key: `final:${g.game_key}`,
      kind: "final",
      at: g.matchtime,
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [g.hometeam, g.awayteam],
      playerIds: [],
      headline: `${g.hometeam} ${home.tot_spoints}–${away.tot_spoints} ${g.awayteam}`,
      body: recap.slice(0, 3).join(" "),
      href: comp ? `/competition/${comp.slug}/game/${encodeURIComponent(g.game_key)}` : `/game/${encodeURIComponent(g.game_key)}`,
      team: home.tot_spoints >= away.tot_spoints ? g.hometeam : g.awayteam,
      imageUrl: null,
    });
  }

  for (const p of big ?? []) {
    const g = gameByKey.get(p.game_key);
    if (!g || !p.player_id) continue;
    const comp = compById.get(g.league_id);
    const sides = teamsByGame.get(g.game_key) ?? [];
    const own = sides.find((t) => t.name === p.team_name)?.tot_spoints;
    const opp = sides.find((t) => t.name !== p.team_name);
    const pts = p.spoints ?? 0, reb = p.sreboundstotal ?? 0, ast = p.sassists ?? 0, threes = p.sthreepointersmade ?? 0;
    const doubles = [pts, reb, ast].filter((n) => n >= 10).length;
    const extras = [
      reb >= 5 ? `${reb} rebounds` : null,
      ast >= 5 ? `${ast} assists` : null,
      threes >= 5 ? `${threes} threes` : null,
    ].filter(Boolean) as string[];
    const result = own != null && opp?.tot_spoints != null
      ? own > opp.tot_spoints ? `a ${own}–${opp.tot_spoints} win over ${opp.name}` : `a ${opp.tot_spoints}–${own} loss to ${opp.name}`
      : opp ? `the game against ${opp.name}` : "their latest game";
    const label = doubles >= 3 ? "Triple-double" : doubles === 2 ? "Double-double" : null;
    posts.push({
      key: `perf:${p.game_key}:${p.player_id}`,
      kind: "performance",
      at: g.matchtime,
      leagueKey: leagueKeyOf(comp),
      leagueId: g.league_id,
      competition: comp?.name ?? null,
      teams: [p.team_name].filter(Boolean),
      playerIds: [p.player_id],
      headline: `${p.full_name}: ${[`${pts} PTS`, reb >= 5 ? `${reb} REB` : null, ast >= 5 ? `${ast} AST` : null].filter(Boolean).join(" · ")}`,
      body: `${label ? `${label === "Triple-double" ? "A triple-double" : "A double-double"} for ${p.full_name}: ` : `${p.full_name} had `}${listJoin([`${pts} points`, ...extras])} for ${p.team_name} in ${result}.`,
      badge: label ?? undefined,
      href: `/player/${p.player_id}`,
      team: p.team_name,
      imageUrl: null,
    });
  }

  for (const a of articles ?? []) {
    const tags = (a.news_article_tags ?? []) as Array<{ kind: string; key: string; label: string }>;
    const leagueTag = tags.find((t) => t.kind === "league");
    const compTag = tags.find((t) => t.kind === "competition");
    posts.push({
      key: `news:${a.id}`,
      kind: "news",
      at: a.published_at,
      leagueKey: leagueTag ? `league:${leagueTag.key}` : compTag ? leagueKeyOf(compBySlug.get(compTag.key)) : null,
      leagueId: null,
      competition: leagueTag?.label ?? compTag?.label ?? null,
      teams: tags.filter((t) => t.kind === "team").map((t) => t.label),
      playerIds: [],
      headline: a.title,
      body: a.summary ?? "",
      href: `/news/${a.slug || a.id}`,
      team: null,
      imageUrl: a.image_url,
    });
  }

  // The leagues in the Feed, busiest first, for the pick-your-leagues chips.
  const leagues = new Map<string, FeedLeague>();
  for (const p of posts) {
    if (!p.leagueKey) continue;
    const [type, slug] = p.leagueKey.split(":");
    const label = (type === "league" ? brandBySlug.get(slug) : compBySlug.get(slug)?.name) ?? p.competition ?? slug;
    const l = leagues.get(p.leagueKey) ?? { key: p.leagueKey, label, leagueId: p.leagueId, posts: 0 };
    l.posts += 1;
    l.leagueId ??= p.leagueId;
    leagues.set(p.leagueKey, l);
  }

  return { posts, leagues: Array.from(leagues.values()).sort((a, b) => b.posts - a.posts) };
}

/** Lower comes first: 0 is about who you follow, 1 your leagues, 2 everything else. */
function tierOf(post: FeedPost, follows: Follow[], myPlayerId: string | null): number {
  const players = new Set(follows.filter((f) => f.kind === "player").flatMap((f) => f.player_ids));
  if (myPlayerId) players.add(myPlayerId);
  const teams = follows.filter((f) => f.kind === "team");
  if (post.playerIds.some((id) => players.has(id))) return 0;
  if (post.teams.some((t) => teams.some((f) => f.label === t || clubSlug(t) === f.key))) return 0;
  if (post.leagueKey && follows.some((f) => f.kind === "league" && f.key === post.leagueKey)) return 1;
  return 2;
}

export function useFeed() {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const { data: claim } = useMyClaim(user?.id);
  const query = useQuery({ queryKey: ["feed"], queryFn: loadFeed, staleTime: 2 * 60 * 1000, refetchInterval: 5 * 60 * 1000 });
  const myPlayerId = claim?.status === "approved" ? claim.player_id : null;

  const posts = useMemo(() => {
    const ranked = (query.data?.posts ?? []).map((p) => ({ p, tier: tierOf(p, follows, myPlayerId) }));
    ranked.sort((a, b) => a.tier - b.tier || b.p.at.localeCompare(a.p.at));
    return ranked.map((r) => ({ ...r.p, tier: r.tier }));
  }, [query.data, follows, myPlayerId]);

  return { ...query, posts, leagues: query.data?.leagues ?? [] };
}

const likesKey = (userId: string | undefined, keys: string[]) => ["feed-likes", userId ?? null, keys.join("|")] as const;

export interface LikeState { count: number; mine: boolean }

/** Like counts for these posts, and which of them the signed-in user liked. */
export function useFeedLikes(postKeys: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: likesKey(user?.id, postKeys),
    enabled: postKeys.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, LikeState>> => {
      const [{ data: counts }, mineRes] = await Promise.all([
        supabase.rpc("feed_like_counts", { keys: postKeys }),
        user
          ? supabase.from("feed_likes").select("post_key").in("post_key", postKeys)
          : Promise.resolve({ data: [] as { post_key: string }[] }),
      ]);
      const mine = new Set((mineRes.data ?? []).map((r) => r.post_key));
      const out: Record<string, LikeState> = {};
      for (const k of postKeys) out[k] = { count: 0, mine: mine.has(k) };
      for (const row of (counts ?? []) as Array<{ post_key: string; likes: number }>) {
        out[row.post_key] = { count: Number(row.likes), mine: mine.has(row.post_key) };
      }
      return out;
    },
  });
}

export function useToggleLike(postKeys: string[]) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = likesKey(user?.id, postKeys);
  return useMutation({
    mutationFn: async ({ postKey, liked }: { postKey: string; liked: boolean }) => {
      if (!user) throw new Error("Sign in to like posts");
      const { error } = liked
        ? await supabase.from("feed_likes").delete().match({ post_key: postKey, user_id: user.id })
        : await supabase.from("feed_likes").insert({ post_key: postKey, user_id: user.id });
      if (error) throw error;
    },
    onMutate: async ({ postKey, liked }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Record<string, LikeState>>(key);
      queryClient.setQueryData<Record<string, LikeState>>(key, (all = {}) => {
        const cur = all[postKey] ?? { count: 0, mine: false };
        return { ...all, [postKey]: { count: Math.max(0, cur.count + (liked ? -1 : 1)), mine: !liked } };
      });
      return { previous };
    },
    onError: (_e, _v, context) => queryClient.setQueryData(key, context?.previous),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}
