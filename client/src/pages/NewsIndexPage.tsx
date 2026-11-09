import { Helmet } from "react-helmet-async";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { NewsStories } from "@/components/news/NewsStories";

const SITE_URL = "https://swishassistant.com";

/**
 * /news — every published story, laid out like the homepage's news: the
 * newest as the lead with the next few as headlines beside it, then the rest
 * as a grid.
 */
export default function NewsIndexPage() {
  const canonical = `${SITE_URL}/news`;
  const description =
    "Basketball news, league updates, and stories from competitions on Swish Assistant.";

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Latest News | Swish Assistant</title>
        <meta name="description" content={description} />
        <meta property="og:title" content="Latest News | Swish Assistant" />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={canonical} />
        <meta property="og:type" content="website" />
        <link rel="canonical" href={canonical} />
      </Helmet>
      <SiteHeader />

      <main className="max-w-6xl mx-auto px-4 md:px-6 pt-6 md:pt-9 pb-16">
        <header className="ch-rise mb-6 md:mb-8">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">News</div>
          <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.25rem] md:text-[3.25rem] text-[color:var(--ch-text)]">
            Latest news
          </h1>
          <p className="mt-2 text-sm md:text-[15px] text-[color:var(--ch-text-2)] max-w-2xl">
            Stories, updates and headlines across the leagues we host.
          </p>
        </header>

        <NewsStories />
      </main>
    </div>
  );
}
