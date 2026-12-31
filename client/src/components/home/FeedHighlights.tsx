import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFeed, useFeedLikes, useFeedPicks, useSetPick, useToggleLike, type FeedPost, type PickSide } from "@/lib/feed";
import { useCommentCounts } from "@/lib/feedComments";
import { CommentsSheet } from "@/components/feed/FeedComments";
import SectionHeader from "@/components/home/SectionHeader";
import { Post } from "@/pages/FeedPage";

/**
 * The app's Home: the Feed's two trending posts, drawn exactly as the Feed
 * draws them (likes, comments and picks work here too), the second fading
 * into a way through to the rest. Tapping a post opens it in the Feed.
 */

const TRENDING = "/feed?tab=popular";
const inFeed = (key: string) => `${TRENDING}&post=${encodeURIComponent(key)}`;
/** How much of the second post shows before it fades. */
const PEEK = 300;

/** Cuts a post off at PEEK with a fade that opens it in the Feed, only when it's taller than that. */
function Peek({ href, children }: { href: string; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    // Its pictures load after it does, so keep checking as it grows.
    const check = () => setCut(el.offsetHeight > PEEK);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="relative overflow-hidden" style={cut ? { maxHeight: PEEK } : undefined}>
      <div ref={inner}>{children}</div>
      {cut && (
        <Link
          href={href}
          aria-label="Read the rest in the Feed"
          className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-b from-transparent to-[color:var(--ch-bg)]"
        />
      )}
    </div>
  );
}

export default function FeedHighlights() {
  const { user } = useAuth();
  const { posts } = useFeed("popular");
  const top = useMemo(() => posts.slice(0, 2), [posts]);
  const keys = useMemo(() => top.map((p) => p.key), [top]);
  const previewKeys = useMemo(() => top.filter((p) => p.kind === "preview").map((p) => p.key), [top]);
  const { data: likes } = useFeedLikes(keys);
  const toggleLike = useToggleLike(keys);
  const { data: picks } = useFeedPicks(previewKeys);
  const setPick = useSetPick(previewKeys);
  const { data: commentCounts } = useCommentCounts(keys);
  const [commentsFor, setCommentsFor] = useState<FeedPost | null>(null);
  if (!top.length) return null;

  const onLike = (key: string) => {
    if (!user) {
      toast({ title: "Log in to like posts" });
      return;
    }
    toggleLike.mutate({ postKey: key, liked: !!likes?.[key]?.mine });
  };
  const onPick = (key: string, side: PickSide) => {
    if (!user) {
      toast({ title: "Log in to pick a winner" });
      return;
    }
    setPick.mutate({ postKey: key, pick: side });
  };
  const post = (p: FeedPost) => (
    <Post
      post={p}
      open={inFeed(p.key)}
      like={likes?.[p.key]}
      onLike={() => onLike(p.key)}
      pick={picks?.[p.key]}
      onPick={(side) => onPick(p.key, side)}
      comments={commentCounts?.[p.key]}
      onComments={() => setCommentsFor(p)}
    />
  );
  const [first, second] = top;

  return (
    // A solid background with a soft top edge, so the hanging hoop stays
    // behind the posts, which have no box of their own.
    <section
      className="relative bg-[color:var(--ch-bg)] before:pointer-events-none before:absolute before:inset-x-0 before:-top-10 before:h-10 before:bg-gradient-to-b before:from-transparent before:to-[color:var(--ch-bg)] pad:before:hidden max-w-7xl mx-auto w-full px-5 md:px-8 pt-8 pb-6"
      aria-labelledby="feed-trending-heading"
    >
      <SectionHeader
        id="feed-trending-heading"
        eyebrow="From the Feed"
        title="Trending"
        action={
          <Link href={TRENDING} className="inline-flex items-center gap-1 text-sm font-semibold text-orange-600 dark:text-orange-400">
            Open Feed <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      />
      <div className="divide-y divide-[color:var(--ch-border)]">
        {post(first)}
        {second && <Peek href={inFeed(second.key)}>{post(second)}</Peek>}
      </div>
      <Link
        href={TRENDING}
        className="mt-2 flex h-12 items-center justify-center gap-2 rounded-full bg-orange-500 text-[15px] font-bold text-white"
      >
        Keep reading in the Feed <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
      <CommentsSheet postKey={commentsFor?.key ?? null} headline={commentsFor?.headline ?? ""} onClose={() => setCommentsFor(null)} />
    </section>
  );
}
