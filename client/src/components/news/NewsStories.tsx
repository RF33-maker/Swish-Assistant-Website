import { useQuery } from "@tanstack/react-query";
import { Newspaper } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { NewsArticle } from "@shared/schema";
import { FeatureStory, HeadlineRow, NewsCard, NEWS_COLUMNS } from "@/components/news/NewsCards";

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

/**
 * The newest story as the lead, the next four as headlines, then the rest as
 * cards. `narrow` keeps everything in one column (the Feed tab), where the
 * wide layout would put the headlines beside the lead.
 */
export function NewsStories({ narrow = false }: { narrow?: boolean }) {
  const { data: articles = [], isLoading } = usePublishedNews();
  const [lead, ...rest] = articles;
  const headlines = rest.slice(0, 4);
  const more = rest.slice(4);
  const wide = !narrow;

  if (isLoading) {
    return (
      <div className={`grid grid-cols-1 ${wide ? "lg:grid-cols-3" : ""} gap-4 md:gap-5`}>
        <div className={`ch-skel ${wide ? "lg:col-span-2 lg:h-[520px]" : ""} h-[420px] rounded-[14px]`} />
        <div className="space-y-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="ch-skel h-[68px]" />)}
        </div>
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="py-12 text-center">
        <Newspaper className="h-9 w-9 text-[color:var(--ch-muted)] mx-auto mb-3" />
        <p className="font-medium text-[color:var(--ch-text)] text-lg">No news yet</p>
        <p className="text-sm text-[color:var(--ch-text-2)] mt-1">Check back soon. Fresh stories will land here.</p>
      </div>
    );
  }

  return (
    <>
      <div className={`grid grid-cols-1 ${wide ? "lg:grid-cols-3" : ""} gap-4 md:gap-5`}>
        <div className={wide ? (headlines.length > 0 ? "lg:col-span-2" : "lg:col-span-3") : ""}>
          <FeatureStory article={lead} />
        </div>
        {headlines.length > 0 && (
          <div className="flex flex-col">
            <div className="ch-section-title pb-2 border-b border-[color:var(--ch-border-strong)]">More headlines</div>
            <div className="divide-y divide-[color:var(--ch-border)] flex-1">
              {headlines.map((a) => (
                <div key={a.id} className="py-1">
                  <HeadlineRow article={a} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {more.length > 0 && (
        <section className="mt-10 md:mt-12" aria-labelledby="more-stories-heading">
          <h2
            id="more-stories-heading"
            className="ch-display uppercase font-bold tracking-tight leading-none text-[1.5rem] md:text-[1.75rem] text-[color:var(--ch-text)] mb-4"
          >
            More stories
          </h2>
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${wide ? "lg:grid-cols-3" : ""} gap-4 md:gap-5`}>
            {more.map((a) => <NewsCard key={a.id} article={a} />)}
          </div>
        </section>
      )}
    </>
  );
}
