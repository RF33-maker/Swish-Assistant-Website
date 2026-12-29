import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "wouter";
import { ExternalLink, Newspaper } from "lucide-react";
import { HeartIcon } from "@/components/ui/animated-state-icons";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { TeamLogo } from "@/components/TeamLogo";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFollows, useToggleFollow, type Follow } from "@/lib/follows";
import { FeedVisualView } from "@/components/feed/FeedVisuals";
import { CommentButton, CommentsSheet } from "@/components/feed/FeedComments";
import { SavePostButton } from "@/components/feed/SavePostButton";
import { useCommentCounts } from "@/lib/feedComments";
import { HandleText, PhotographerAvatar } from "@/components/media/PhotographerBits";
import { NewsStories } from "@/components/news/NewsStories";
import { FEED_KIND_LABEL as kindLabel, tidyTeamNames, markFeedSeen, useFeed, useFeedLikes, useFeedPicks, useSetPick, useToggleLike, type FeedLeague, type FeedMode, type FeedPost, type PickSide, type PickState } from "@/lib/feed";
import { clubDisplayName } from "@shared/teamIdentity";
import { withoutSeason } from "@/lib/leagueKeys";
import { isNativeApp } from "@/lib/nativeApp";
import { extractTeamColors, type TeamColors } from "@/lib/colorExtractor";
import { SwishLoader } from "@/components/ui/swish-loader";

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

const isMode = (v: string | null): v is FeedMode => v === "following" || v === "latest" || v === "popular";

/** A link can open a tab (?tab=popular, from Home's Trending); otherwise your last one. */
function readMode(): FeedMode | null {
  try {
    const asked = new URLSearchParams(window.location.search).get("tab");
    if (isMode(asked)) return asked;
    const v = localStorage.getItem(MODE_STORE);
    return isMode(v) ? v : null;
  } catch {
    return null;
  }
}

/** The post a link asked for (?post=<key>), to scroll to once the Feed loads. */
function readTarget(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("post");
  } catch {
    return null;
  }
}

const postAnchor = (key: string) => `post-${key}`;

/**
 * Feed or News at the top of the tab. The Feed always opens first; News is a
 * tap away and kept in the address (?view=news) so coming back from a story
 * lands on News again.
 */
type View = "feed" | "news";

function readView(): View {
  try {
    return new URLSearchParams(window.location.search).get("view") === "news" ? "news" : "feed";
  } catch {
    return "feed";
  }
}

function ViewSwitch({ view, onPick }: { view: View; onPick: (v: View) => void }) {
  const views: Array<{ view: View; label: string }> = [
    { view: "feed", label: "Feed" },
    { view: "news", label: "News" },
  ];
  return (
    <div role="tablist" aria-label="Feed or News" className="flex items-baseline gap-5">
      {views.map((v) => {
        const on = v.view === view;
        return (
          <button
            key={v.view}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(v.view)}
            className={`ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] transition-colors ${on ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"}`}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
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
      <HeartIcon active={mine} size={18} weight={3.4} fillColor="currentColor" />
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


/** "22 Nov", for a saved picture: "20h" means nothing a week later. */
const dayOf = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });

/** "Fri 19:30" — match times are UK wall-clock, stored as UTC. */
const tipOff = (at: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at)).replace(",", "");

/**
 * "Who wins?" under a preview: two buttons, then once you've picked (or the
 * game has started) the split, with yours marked. You can change it until tip-off.
 */
type Rgb = { r: number; g: number; b: number };
const hex = ({ r, g, b }: Rgb) => `rgb(${r}, ${g}, ${b})`;
const lum = ({ r, g, b }: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const apart = (a: Rgb, b: Rgb) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
/** A navy or black that would vanish on the dark theme, mixed toward white just enough to read. */
function lift(c: Rgb): Rgb {
  const l = lum(c);
  if (l >= 95) return c;
  const t = (95 - l) / (255 - l);
  return { r: Math.round(c.r + (255 - c.r) * t), g: Math.round(c.g + (255 - c.g) * t), b: Math.round(c.b + (255 - c.b) * t) };
}
type SideColour = { light: string; dark: string };
const ORANGE: SideColour = { light: "#f97316", dark: "#fb923c" };
const SLATE: SideColour = { light: "#64748b", dark: "#94a3b8" };
const both = (c: Rgb): SideColour => ({ light: hex(c), dark: hex(lift(c)) });

/**
 * Each side's colour for the pick bar, read off the team's own logo (the
 * same extraction the team pages use). A side whose colour can't be read,
 * or is near-white, falls back to its second colour, then to orange (home)
 * or slate (away). When both teams wear the same colour, the away side
 * switches to its second colour so the bar still splits clearly.
 */
function usePickColours(home: string, away: string, leagueId: string | null | undefined): [SideColour, SideColour] {
  const [cols, setCols] = useState<[TeamColors | null, TeamColors | null]>([null, null]);
  useEffect(() => {
    if (!leagueId) return;
    let live = true;
    void Promise.all([extractTeamColors(home, leagueId).catch(() => null), extractTeamColors(away, leagueId).catch(() => null)]).then(
      (c) => live && setCols(c as [TeamColors | null, TeamColors | null]),
    );
    return () => {
      live = false;
    };
  }, [home, away, leagueId]);
  const pick = (c: TeamColors | null): Rgb[] =>
    c ? [c.primaryRgb, c.secondaryRgb].filter((x) => lum(x) < 235) : [];
  const h = pick(cols[0])[0] ?? null;
  const awayOptions = pick(cols[1]);
  const a = (h ? awayOptions.find((x) => apart(x, h) > 90) : awayOptions[0]) ?? null;
  return [h ? both(h) : ORANGE, a ? both(a) : SLATE];
}

function PickBar({ post, state, onPick }: { post: FeedPost; state: PickState | undefined; onPick: (side: PickSide) => void }) {
  const preview = post.visual?.type === "preview" ? post.visual : null;
  const [home, away] = preview ? [preview.home.team, preview.away.team] : ["", ""];
  const [homeColour, awayColour] = usePickColours(home, away, preview ? post.leagueId : null);
  const open = Date.parse(post.at) > Date.now();
  const mine = state?.mine ?? null;
  const total = (state?.home ?? 0) + (state?.away ?? 0);
  const reveal = !!mine || !open;
  const homePct = total ? Math.round(((state?.home ?? 0) / total) * 100) : 50;
  // The bar starts level and slides to the split once it's on screen, and
  // again whenever the split changes (your own pick moves it).
  const [shown, setShown] = useState(50);
  useEffect(() => {
    if (!reveal) return setShown(50);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(homePct)));
    return () => cancelAnimationFrame(id);
  }, [reveal, homePct]);
  if (!preview) return null;

  // Each side's colour rides in CSS variables so the dark theme can use its lifted shade.
  const vars = {
    "--pick-home": homeColour.light,
    "--pick-home-d": homeColour.dark,
    "--pick-away": awayColour.light,
    "--pick-away-d": awayColour.dark,
  } as CSSProperties;
  const fill = { home: "bg-[color:var(--pick-home)] dark:bg-[color:var(--pick-home-d)]", away: "bg-[color:var(--pick-away)] dark:bg-[color:var(--pick-away-d)]" };
  const ring = {
    home: "border-[color:var(--pick-home)] dark:border-[color:var(--pick-home-d)] ring-1 ring-inset ring-[color:var(--pick-home)] dark:ring-[color:var(--pick-home-d)]",
    away: "border-[color:var(--pick-away)] dark:border-[color:var(--pick-away-d)] ring-1 ring-inset ring-[color:var(--pick-away)] dark:ring-[color:var(--pick-away-d)]",
  };
  const side = (s: PickSide, team: string) => {
    const chosen = mine === s;
    const pct = s === "home" ? homePct : 100 - homePct;
    return (
      <button
        key={s}
        type="button"
        disabled={!open}
        onClick={() => onPick(s)}
        aria-pressed={chosen}
        className={`flex-1 min-w-0 rounded-xl border px-3 py-2 text-[13px] leading-tight font-semibold transition-colors ${
          chosen ? `text-[color:var(--ch-text)] ${ring[s]}` : "border-[color:var(--ch-border)] text-[color:var(--ch-text-2)]"
        } ${s === "away" ? "text-right" : "text-left"}`}
      >
        <span className={`flex h-full items-center gap-2 ${s === "away" ? "flex-row-reverse" : ""}`}>
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${fill[s]}`} aria-hidden="true" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{clubDisplayName(team)}</span>
          {reveal && total > 0 && <span className="shrink-0 tabular-nums">{pct}%</span>}
        </span>
      </button>
    );
  };
  return (
    <div className="mt-3" style={vars} data-share-skip>
      <div className="mb-1.5 text-[12px] text-[color:var(--ch-muted)]">
        {open ? (mine ? "Your pick is in. You can change it until tip-off." : "Who wins? Pick to see how everyone else called it.") : "Picks are closed."}
        {reveal && total > 0 ? ` ${total.toLocaleString("en-GB")} ${total === 1 ? "pick" : "picks"}.` : ""}
      </div>
      <div className="flex gap-2">{side("home", home)}{side("away", away)}</div>
      {reveal && total > 0 && (
        <div
          className="mt-2 flex h-2 gap-[3px] overflow-hidden rounded-full"
          role="img"
          aria-label={`${clubDisplayName(home)} ${homePct}%, ${clubDisplayName(away)} ${100 - homePct}%`}
        >
          <span className={`h-full rounded-full transition-[flex-grow] duration-700 ease-out ${fill.home}`} style={{ flexGrow: Math.max(shown, 0.001), flexBasis: 0 }} />
          <span className={`h-full rounded-full transition-[flex-grow] duration-700 ease-out ${fill.away}`} style={{ flexGrow: Math.max(100 - shown, 0.001), flexBasis: 0 }} />
        </div>
      )}
    </div>
  );
}

/** Where a post's text goes: its page here, or the publisher's site for a story of theirs. */
function PostLink({ post, open, children }: { post: FeedPost; open?: string; children: ReactNode }) {
  if (post.from && !open) return <a href={post.href} target="_blank" rel="noopener noreferrer" className="block mt-1">{children}</a>;
  return <Link href={open ?? post.href} className="block mt-1">{children}</Link>;
}

/** One post as the Feed draws it. Home's Trending reuses it, with `open` sending its text to the Feed rather than the game. */
export function Post({ post, like, onLike, pick, onPick, comments, onComments, open }: { post: FeedPost; like: { count: number; mine: boolean } | undefined; onLike: () => void; pick?: PickState; onPick?: (side: PickSide) => void; comments?: number; onComments: () => void; open?: string }) {
  const ago = post.kind === "preview" ? tipOff(post.at) : shortAgo(post.at);
  const article = useRef<HTMLElement>(null);
  return (
    <article ref={article} className="py-4 flex gap-3">
      <div className="shrink-0 pt-0.5">
        {post.author ? (
          <Link href={`/media/photographers/${post.author.slug}`} aria-label={post.author.display_name}>
            <PhotographerAvatar photographer={post.author} size={32} />
          </Link>
        ) : post.team && post.leagueId ? (
          <TeamLogo teamName={post.team} leagueId={post.leagueId} size="sm" />
        ) : post.leagueLogo ? (
          <img src={post.leagueLogo} alt="" loading="lazy" className="h-8 w-8 object-contain" />
        ) : (
          <div className="h-8 w-8 rounded-full bg-[color:var(--ch-surface-2)] grid place-items-center text-[color:var(--ch-accent)]">
            <Newspaper className="h-4 w-4" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-[color:var(--ch-muted)] truncate" data-share-wrap>
          <span className="font-semibold text-[color:var(--ch-accent)]">{post.badge ?? kindLabel[post.kind]}</span>
          {/* A preview's tip-off matters more than its league, so it comes first. */}
          {post.kind === "preview" ? ` · ${ago}` : ""}
          {post.competition ? ` · ${withoutSeason(post.competition)}` : ""}
          {post.kind !== "preview" && (
            <>
              <span data-share-skip>{` · ${ago}`}</span>
              {/* Only in the saved picture. */}
              <span data-share-only hidden>{` · ${dayOf(post.at)}`}</span>
            </>
          )}
        </div>
        <PostLink post={post} open={open}>
          {/* Our own posts are short and shown whole; an article's summary is a teaser. */}
          <h2 className="text-[16px] font-bold leading-snug text-[color:var(--ch-text)]">
            {post.kind === "news" ? post.headline : tidyTeamNames(post.headline)}
            {post.kind === "spotlight" && post.author?.handle && (
              <span className="ml-2 text-[14px] font-medium text-[color:var(--ch-muted)]">
                <HandleText handle={post.author.handle} />
              </span>
            )}
          </h2>
          {post.body && (
            <p className={`mt-1 text-[14px] leading-relaxed text-[color:var(--ch-text-2)] ${post.kind === "news" || post.kind === "spotlight" ? "line-clamp-4" : ""}`}>
              {post.kind === "news" || post.author ? post.body : tidyTeamNames(post.body)}
            </p>
          )}
          {post.imageUrl && (
            <img src={post.imageUrl} alt="" loading="lazy" className="mt-3 w-full aspect-[16/9] object-cover rounded-lg" />
          )}
          {post.from && (
            <span className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-[color:var(--ch-text-2)]">
              From {post.from}
              <ExternalLink className="h-3 w-3" aria-label="Opens their site" />
            </span>
          )}
        </PostLink>
        {post.kind === "preview" && onPick && <PickBar post={post} state={pick} onPick={onPick} />}
        {post.visual && (
          <div className="mt-3">
            <FeedVisualView visual={post.visual} />
          </div>
        )}
        <div className="mt-1.5 -ml-0.5 flex items-center gap-3" data-share-skip>
          <LikeButton like={like} onToggle={onLike} />
          <CommentButton count={comments} onOpen={onComments} />
          {/* A photographer's pictures, and another site's headline, are theirs: not ours to stamp and hand out. */}
          {!post.author && !post.from && <SavePostButton target={article} headline={post.headline} />}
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
  const [view, setView] = useState<View>(readView);
  // A post Home linked to: show enough of the list to include it, scroll to
  // it and light it up for a moment, then drop it from the address so going
  // back doesn't jump there again.
  const [target, setTarget] = useState(readTarget);
  const [lit, setLit] = useState<string | null>(null);
  useEffect(() => {
    if (!target || !posts.length) return;
    const at = posts.findIndex((p) => p.key === target);
    if (at >= shown) {
      setShown(at + 1);
      return;
    }
    if (at >= 0) {
      // After the tab bar's own scroll to the top of a new screen.
      const key = target;
      window.requestAnimationFrame(() => document.getElementById(postAnchor(key))?.scrollIntoView({ block: "start" }));
      setLit(key);
    }
    setTarget(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("post");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch {
      /* it just stays in the address */
    }
  }, [target, posts, shown]);
  useEffect(() => {
    if (!lit) return;
    const t = window.setTimeout(() => setLit(null), 1600);
    return () => window.clearTimeout(t);
  }, [lit]);
  const pickView = (v: View) => {
    if (v === view) return;
    setView(v);
    window.scrollTo({ top: 0 });
    try {
      const url = new URL(window.location.href);
      if (v === "news") url.searchParams.set("view", "news");
      else url.searchParams.delete("view");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch {
      /* the switch still works, it just isn't kept in the address */
    }
  };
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
  const { data: commentCounts } = useCommentCounts(keys);
  const [commentsFor, setCommentsFor] = useState<FeedPost | null>(null);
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
      <main className={`max-w-2xl mx-auto px-4 ${isNativeApp ? "pt-1" : "pt-5"} pb-16`}>
        <header className="mb-4">
          <h1 className="sr-only">{view === "news" ? "News" : "Feed"}</h1>
          <ViewSwitch view={view} onPick={pickView} />
        </header>

        {view === "news" ? (
          <NewsStories narrow />
        ) : (
        <>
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

        {isLoading && <SwishLoader size="lg" label="Loading the Feed" className="min-h-[50dvh]" />}
        {isError && <p className="py-10 text-center text-sm text-[color:var(--ch-muted)]">The Feed didn't load. Try again in a moment.</p>}

        <div className="mt-2 divide-y divide-[color:var(--ch-border)]">
          {(mode !== "following" || user) &&
            visible.map((p) => (
              <div
                key={p.key}
                id={postAnchor(p.key)}
                className={`scroll-mt-24 rounded-sm transition-[background-color,box-shadow] duration-700 ${lit === p.key ? "bg-orange-500/10 shadow-[0_0_0_12px_rgba(249,115,22,0.1)]" : "shadow-[0_0_0_12px_transparent]"}`}
              >
                <Post
                  post={p}
                  like={likes?.[p.key]}
                  onLike={() => onLike(p.key)}
                  pick={picks?.[p.key]}
                  onPick={(side) => onPick(p.key, side)}
                  comments={commentCounts?.[p.key]}
                  onComments={() => setCommentsFor(p)}
                />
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
        </>
        )}
      </main>
      <CommentsSheet postKey={commentsFor?.key ?? null} headline={commentsFor?.headline ?? ""} onClose={() => setCommentsFor(null)} />
    </div>
  );
}
