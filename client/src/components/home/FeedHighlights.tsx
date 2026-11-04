import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { tidyTeamNames, useFeed, type FeedPost } from "@/lib/feed";
import { withoutSeason } from "@/lib/leagueKeys";
import { TeamLogo } from "@/components/TeamLogo";
import SectionHeader from "@/components/home/SectionHeader";

/** The app's Home: the latest three posts from your Following feed, with a way into the Feed tab. */

const kindLabel: Record<FeedPost["kind"], string> = { final: "Final", performance: "Big game", streak: "Win streak", hot: "On a run", preview: "Preview", news: "News" };

export default function FeedHighlights() {
  const { user } = useAuth();
  const { posts } = useFeed("following");
  const top = posts.slice(0, 3);
  if (!user || !top.length) return null;

  return (
    <section className="max-w-7xl mx-auto w-full px-5 md:px-8 pt-8 pb-2" aria-labelledby="feed-highlights-heading">
      <SectionHeader
        id="feed-highlights-heading"
        eyebrow="From your Feed"
        title="Latest for you"
        action={<Link href="/feed" className="inline-flex items-center gap-1 text-sm font-semibold text-orange-600 dark:text-orange-400">Open Feed <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>}
      />
      {/* A solid card, like the others, so the hanging hoop stays behind it. */}
      <div className="mt-3 rounded-2xl border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] dark:bg-[color:var(--ch-bg)] px-3.5 divide-y divide-[color:var(--ch-border)]">
        {top.map((p) => (
          <Link key={p.key} href={p.href} className="flex gap-3 py-3">
            <span className="shrink-0 pt-0.5">
              {p.team && p.leagueId ? <TeamLogo teamName={p.team} leagueId={p.leagueId} size="sm" /> : <span className="block h-8 w-8" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] text-[color:var(--ch-muted)]">
                <span className="font-semibold text-[color:var(--ch-accent)]">{p.badge ?? kindLabel[p.kind]}</span>
                {p.competition ? ` · ${withoutSeason(p.competition)}` : ""}
              </span>
              <span className="mt-0.5 block text-[15px] font-bold leading-snug text-[color:var(--ch-text)]">
                {p.kind === "news" ? p.headline : tidyTeamNames(p.headline)}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
