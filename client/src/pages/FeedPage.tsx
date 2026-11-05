import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Heart, Newspaper } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { TeamLogo } from "@/components/TeamLogo";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFollows, useToggleFollow, type Follow } from "@/lib/follows";
import { FeedVisualView } from "@/components/feed/FeedVisuals";
import { FEED_KIND_LABEL as kindLabel, tidyTeamNames, markFeedSeen, useFeed, useFeedLikes, useFeedPicks, useSetPick, useToggleLike, type FeedLeague, type FeedMode, type FeedPost, type PickSide, type PickState } from "@/lib/feed";
import { clubDisplayName } from "@shared/teamIdentity";
import { withoutSeason } from "@/lib/leagueKeys";

/**
 * /feed — the app's Feed tab: final scores, big games and news, with the
 * players, teams and leagues you follow first and everything else after.
 */

const PAGE = 25;

const MODES: Array<{ mode: FeedMode; label: string }> = [
  { mode: "following", label: "Following" },
  { mode: "latest", label: "Latest" },
  { mode: "popular", label: "Popular" },
];
const MODE_STORE = "feed-mode";

function readMode(): FeedMode | null {
  try {
    const v = localStorage.getItem(MODE_STORE);
    return v === "following" || v === "latest" || v === "popular" ? v : null;
  } catch {
    return null;
  }
}

/** Following / Latest / Popular, underlined like X's tabs. */
function ModeTabs({ mode, onPick }: { mode: FeedMode; onPick: (m: FeedMode) => void }) {
  return (
    <div role="tablist" aria-label="Feed" className="-mx-4 px-4 flex border-b border-[color:var(--ch-border)]">
      {MODES.map((m) => {
        const on = m.mode === mode;
        return (
          <button
            key={m.mode}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(m.mode)}
            className={`flex-1 py-3 text-[15px] transition-colors ${on ? "font-bold text-[color:var(--ch-text)]" : "font-medium text-[color:var(--ch-muted)]"}`}
          >
            <span className="relative inline-block pb-2.5 -mb-3">
              {m.label}
              {on && <span className="absolute left-0 right-0 bottom-0 h-[3px] rounded-full bg-[color:var(--ch-accent)]" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function LeagueChips({ leagues }: { leagues: FeedLeague[] }) {
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const toggle = useToggleFollow();
  const followed = new Set(follows.filter((f) => f.kind === "league").map((f) => f.key));
  // Followed leagues first, so your picks stay in view.
  const ordered = [...leagues].sort((a, b) => Number(followed.has(b.key)) - Number(followed.has(a.key)));

  const onPick = (l: FeedLeague) => {
    if (!user) {
      toast({ title: "Log in to pick your leagues", description: "Your leagues come first in the Feed." });
      return;
    }
    toggle.mutate({
      following: followed.has(l.key),
      follow: { kind: "league", key: l.key, label: l.label, subtitle: null, image_url: null, league_id: l.leagueId, player_ids: [] },
    });
  };

  if (!leagues.length) return null;
  return (
    <div className="-mx-4 px-4 overflow-x-auto scrollbar-hide">
      <div className="flex gap-2 w-max pb-1">
        {ordered.map((l) => {
          const on = followed.has(l.key);
          return (
            <button
              key={l.key}
              type="button"
              onClick={() => onPick(l)}
              aria-pressed={on}
              className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold border transition-colors ${
                on
                  ? "bg-[color:var(--ch-accent)] border-[color:var(--ch-accent)] text-white"
                  : "border-[color:var(--ch-border)] text-[color:var(--ch-text-2)]"
              }`}
            >
              {l.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LikeButton({ like, onToggle }: { like: { count: number; mine: boolean } | undefined; onToggle: () => void }) {
  const mine = !!like?.mine;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={mine}
      aria-label={mine ? "Unlike" : "Like"}
      className={`inline-flex items-center gap-1.5 text-[13px] tabular-nums py-1 pr-2 ${
        mine ? "text-rose-500" : "text-[color:var(--ch-muted)]"
      }`}
    >
      <Heart className="h-[18px] w-[18px]" fill={mine ? "currentColor" : "none"} aria-hidden="true" />
      {like?.count ? like.count : ""}
    </button>
  );
}

/** "5m", "20h", "3d" */
function shortAgo(at: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}


/** "Fri 19:30" — match times are UK wall-clock, stored as UTC. */
const tipOff = (at: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at)).replace(",", "");

/**
 * "Who wins?" under a preview: two buttons, then once you've picked (or the
 * game has started) the split, with yours marked. You can change it until tip-off.
 */
function PickBar({ post, state, onPick }: { post: FeedPost; state: PickState | undefined; onPick: (side: PickSide) => void }) {
  if (post.visual?.type !== "preview") return null;
  const [home, away] = [post.visual.home.team, post.visual.away.team];
  const open = Date.parse(post.at) > Date.now();
  const mine = state?.mine ?? null;
  const total = (state?.home ?? 0) + (state?.away ?? 0);
  const reveal = !!mine || !open;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const side = (s: PickSide, team: string) => {
    const n = state?.[s] ?? 0;
    const chosen = mine === s;
    return (
      <button
        key={s}
        type="button"
        disabled={!open}
        onClick={() => onPick(s)}
        aria-pressed={chosen}
        className={`relative flex-1 min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-left text-[13px] leading-tight font-semibold transition-colors ${
          chosen ? "border-[color:var(--ch-accent)] text-[color:var(--ch-text)]" : "border-[color:var(--ch-border)] text-[color:var(--ch-text-2)]"
        }`}
      >
        {reveal && (
          <span
            className="absolute inset-y-0 left-0 transition-[width] duration-500"
            style={{ width: `${pct(n)}%`, background: chosen ? "color-mix(in srgb, var(--ch-accent) 22%, transparent)" : "color-mix(in srgb, var(--ch-text) 8%, transparent)" }}
            aria-hidden="true"
          />
        )}
        <span className="relative flex h-full items-center justify-between gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{clubDisplayName(team)}</span>
          {reveal && <span className="shrink-0 tabular-nums">{pct(n)}%</span>}
        </span>
      </button>
    );
  };
  return (
    <div className="mt-3">
      <div className="mb-1.5 text-[12px] text-[color:var(--ch-muted)]">
        {open ? (mine ? "Your pick is in. You can change it until tip-off." : "Who wins? Pick to see how everyone else called it.") : "Picks are closed."}
        {reveal && total > 0 ? ` ${total.toLocaleString("en-GB")} ${total === 1 ? "pick" : "picks"}.` : ""}
      </div>
      <div className="flex gap-2">{side("home", home)}{side("away", away)}</div>
    </div>
  );
}

function Post({ post, like, onLike, pick, onPick }: { post: FeedPost; like: { count: number; mine: boolean } | undefined; onLike: () => void; pick?: PickState; onPick?: (side: PickSide) => void }) {
  const ago = post.kind === "preview" ? tipOff(post.at) : shortAgo(post.at);
  return (
    <article className="py-4 flex gap-3">
      <div className="shrink-0 pt-0.5">
        {post.team && post.leagueId ? (
          <TeamLogo teamName={post.team} leagueId={post.leagueId} size="sm" />
        ) : (
          <div className="h-8 w-8 rounded-full bg-[color:var(--ch-surface-2)] grid place-items-center text-[color:var(--ch-accent)]">
            <Newspaper className="h-4 w-4" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-[color:var(--ch-muted)] truncate">
          <span className="font-semibold text-[color:var(--ch-accent)]">{post.badge ?? kindLabel[post.kind]}</span>
          {/* A preview's tip-off matters more than its league, so it comes first. */}
          {post.kind === "preview" ? ` · ${ago}` : ""}
          {post.competition ? ` · ${withoutSeason(post.competition)}` : ""}
          {post.kind === "preview" ? "" : ` · ${ago}`}
        </div>
        <Link href={post.href} className="block mt-1">
          {/* Our own posts are short and shown whole; an article's summary is a teaser. */}
          <h2 className="text-[16px] font-bold leading-snug text-[color:var(--ch-text)]">{post.kind === "news" ? post.headline : tidyTeamNames(post.headline)}</h2>
          {post.body && (
            <p className={`mt-1 text-[14px] leading-relaxed text-[color:var(--ch-text-2)] ${post.kind === "news" ? "line-clamp-4" : ""}`}>
              {post.kind === "news" ? post.body : tidyTeamNames(post.body)}
            </p>
          )}
          {post.imageUrl && (
            <img src={post.imageUrl} alt="" loading="lazy" className="mt-3 w-full aspect-[16/9] object-cover rounded-lg" />
          )}
        </Link>
        {post.kind === "preview" && onPick && <PickBar post={post} state={pick} onPick={onPick} />}
        {post.visual && (
          <div className="mt-3">
            <FeedVisualView visual={post.visual} />
          </div>
        )}
        <div className="mt-1.5 -ml-0.5">
          <LikeButton like={like} onToggle={onLike} />
        </div>
      </div>
    </article>
  );
}

export default function FeedPage() {
  // Clears the tab bar's badge on the way in, and again on the way out so
  // posts that arrived while reading don't come back as new.
  useEffect(() => {
    markFeedSeen();
    return markFeedSeen;
  }, []);
  const { user } = useAuth();
  const { data: follows = [] } = useFollows();
  const hasPicks = follows.some((f: Follow) => f.kind === "league" || f.kind === "team" || f.kind === "player");
  // Your last tab, else Following once you've picked something to follow, else Popular.
  const [picked, setPicked] = useState<FeedMode | null>(readMode);
  const mode: FeedMode = picked ?? (user && hasPicks ? "following" : "popular");
  const { posts, leagues, isLoading, isError } = useFeed(mode);
  const [shown, setShown] = useState(PAGE);
  const pickMode = (m: FeedMode) => {
    setPicked(m);
    setShown(PAGE);
    window.scrollTo({ top: 0 });
    try {
      localStorage.setItem(MODE_STORE, m);
    } catch {
      /* private mode: the tab just isn't remembered */
    }
  };
  const visible = posts.slice(0, shown);
  const keys = useMemo(() => visible.map((p) => p.key), [visible]);
  const { data: likes } = useFeedLikes(keys);
  const toggleLike = useToggleLike(keys);
  const previewKeys = useMemo(() => visible.filter((p) => p.kind === "preview").map((p) => p.key), [visible]);
  const { data: picks } = useFeedPicks(previewKeys);
  const setPick = useSetPick(previewKeys);
  const onPick = (key: string, side: PickSide) => {
    if (!user) {
      toast({ title: "Log in to pick a winner" });
      return;
    }
    setPick.mutate({ postKey: key, pick: side });
  };


  const onLike = (key: string) => {
    if (!user) {
      toast({ title: "Log in to like posts" });
      return;
    }
    toggleLike.mutate({ postKey: key, liked: !!likes?.[key]?.mine });
  };

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader />
      <main className="max-w-2xl mx-auto px-4 pt-5 pb-16">
        <header className="mb-4">
          <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] text-[color:var(--ch-text)]">Feed</h1>
        </header>

        <ModeTabs mode={mode} onPick={pickMode} />

        {mode === "following" && (
          <div className="pt-3">
            {!user ? (
              <div className="py-6">
                <p className="text-sm text-[color:var(--ch-text-2)]">Log in and follow players, teams and leagues to see just their games, streaks and previews here.</p>
                <div className="mt-4 flex gap-2">
                  <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
                  <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
                </div>
              </div>
            ) : (
              <>
                <p className="mb-2 text-sm text-[color:var(--ch-text-2)]">
                  {hasPicks ? "Your players, teams and leagues." : "Pick your leagues to fill this tab."}{" "}
                  <Link href="/preferences" className="font-semibold text-[color:var(--ch-accent)] whitespace-nowrap">
                    Edit preferences
                  </Link>
                </p>
                <LeagueChips leagues={leagues} />
              </>
            )}
          </div>
        )}

        {isLoading && <p className="py-10 text-center text-sm text-[color:var(--ch-muted)]">Loading the Feed…</p>}
        {isError && <p className="py-10 text-center text-sm text-[color:var(--ch-muted)]">The Feed didn't load. Try again in a moment.</p>}

        <div className="mt-2 divide-y divide-[color:var(--ch-border)]">
          {(mode !== "following" || user) &&
            visible.map((p) => (
              <div key={p.key}>
                <Post post={p} like={likes?.[p.key]} onLike={() => onLike(p.key)} pick={picks?.[p.key]} onPick={(side) => onPick(p.key, side)} />
              </div>
            ))}
        </div>

        {shown < posts.length && (
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE)}
            className="mt-4 w-full rounded-full border border-[color:var(--ch-border)] py-2.5 text-sm font-semibold text-[color:var(--ch-text)]"
          >
            Show more
          </button>
        )}
        {!isLoading && !posts.length && !isError && (mode !== "following" || (user && hasPicks)) && (
          <p className="py-10 text-center text-sm text-[color:var(--ch-muted)]">
            {mode === "following" ? "Nothing from who you follow in the last ten days. Follow more teams or leagues to fill this up." : "Nothing from the last ten days yet."}
          </p>
        )}
      </main>
    </div>
  );
}
