import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Newspaper } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { NewsArticle } from "@shared/schema";
import { FeatureStory, HeadlineRow, NEWS_COLUMNS } from "@/components/news/NewsCards";
import { OutsideLead, OutsideRow } from "@/components/news/OutsideStory";
import { useLeagueNews, type LeagueNewsItem } from "@/lib/leagueNews";
import { SwishLoader } from "@/components/ui/swish-loader";

/** Every published story, newest first (shared by /news and the Feed's News tab). */
export function usePublishedNews() {
  return useQuery<NewsArticle[]>({
    queryKey: ["supabase", "news_articles", "index"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("news_articles")
        .select(NEWS_COLUMNS)
        .eq("is_published", true)
        .order("published_at", { ascending: false });
      if (error) return [];
      return (data || []) as NewsArticle[];
    },
  });
}

type Story = { at: number; ours: NewsArticle } | { at: number; theirs: LeagueNewsItem };

/** How long one of our own articles keeps the picture spot at the top while newer outside headlines arrive. */
const OWN_LEAD_MS = 7 * 24 * 60 * 60 * 1000;
const FIRST_PAGE = 15;

const at = (value: string | Date) => new Date(value).getTime();

/**
 * Our articles and the leagues' own headlines in one list, newest first. Our
 * newest article leads for its first week, for its picture; after that the
 * newest story does, whoever wrote it. `narrow` keeps everything in one
 * column (the Feed tab), where the wide layout would put headlines beside
 * the lead.
 */
export function NewsStories({ narrow = false }: { narrow?: boolean }) {
  const { data: articles = [], isLoading } = usePublishedNews();
  const { data: outside = [], isLoading: outsideLoading } = useLeagueNews();
  const [shown, setShown] = useState(FIRST_PAGE);
  const wide = !narrow;

  const stories = useMemo<Story[]>(() => {
    const all: Story[] = [
      ...articles.map((ours) => ({ at: at(ours.published_at), ours })),
      ...outside.map((theirs) => ({ at: at(theirs.published_at), theirs })),
    ].sort((a, b) => b.at - a.at);
    const own = all.findIndex((s) => "ours" in s && Date.now() - s.at < OWN_LEAD_MS);
    return own > 0 ? [all[own], ...all.slice(0, own), ...all.slice(own + 1)] : all;
  }, [articles, outside]);

  if (isLoading || outsideLoading) {
    return (
      <SwishLoader label="Loading news" className="min-h-[320px]" />
    );
  }

  const [lead, ...rest] = stories;
  if (!lead) {
    return (
      <div className="py-12 text-center">
        <Newspaper className="h-9 w-9 text-[color:var(--ch-muted)] mx-auto mb-3" />
        <p className="font-medium text-[color:var(--ch-text)] text-lg">No news yet</p>
        <p className="text-sm text-[color:var(--ch-text-2)] mt-1">Check back soon. Fresh stories will land here.</p>
      </div>
    );
  }

  const row = (s: Story, summary = false) => (
    <div key={"ours" in s ? s.ours.id : s.theirs.id} className="py-1">
      {"ours" in s ? <HeadlineRow article={s.ours} /> : <OutsideRow story={s.theirs} summary={summary} />}
    </div>
  );
  // Beside our picture there's room for four headlines; a lead without one takes the full width.
  const beside = wide && "ours" in lead ? rest.slice(0, 4) : [];
  const below = rest.slice(beside.length, shown);

  return (
    <>
      <div className={`grid grid-cols-1 ${beside.length ? "lg:grid-cols-3" : ""} gap-4 md:gap-5`}>
        <div className={beside.length ? "lg:col-span-2" : ""}>
          {"ours" in lead ? <FeatureStory article={lead.ours} /> : <OutsideLead story={lead.theirs} />}
        </div>
        {beside.length > 0 && (
          <div className="flex flex-col">
            <div className="ch-section-title pb-2 border-b border-[color:var(--ch-border-strong)]">More headlines</div>
            <div className="divide-y divide-[color:var(--ch-border)] flex-1">{beside.map((s) => row(s))}</div>
          </div>
        )}
      </div>

      {below.length > 0 && (
        <section className={beside.length ? "mt-10 md:mt-12" : "mt-2"} aria-label="More stories">
          <div className={wide ? "grid grid-cols-1 gap-x-10 lg:grid-cols-2 [&>*]:border-b [&>*]:border-[color:var(--ch-border)]" : "divide-y divide-[color:var(--ch-border)]"}>
            {below.map((s) => row(s, true))}
          </div>
        </section>
      )}

      {shown < rest.length && (
        <button
          type="button"
          onClick={() => setShown((n) => n + FIRST_PAGE)}
          className="mt-4 w-full rounded-full border border-[color:var(--ch-border)] py-2.5 text-sm font-semibold text-[color:var(--ch-text)]"
        >
          Show more
        </button>
      )}
    </>
  );
}
