import { ExternalLink, Newspaper } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import { formatNewsDate } from "@/components/news/NewsCards";
import type { LeagueNewsItem } from "@/lib/leagueNews";
import { newsSourceName } from "@shared/leagueNews";
import { feedName } from "@shared/teamIdentity";

/**
 * A story from someone else's site: its headline, who published it, and a
 * link straight there. No pictures of theirs, so the club's or league's logo
 * stands in, on the page's own background.
 */

/** The club it's about, else its league, else a plain newspaper. */
export function StoryMark({ story, size }: { story: LeagueNewsItem; size: number }) {
  if (story.lead_team && story.league_id) return <TeamLogo teamName={feedName(story.lead_team)} leagueId={story.league_id} size={size} />;
  if (story.leagueLogo) return <img src={story.leagueLogo} alt="" loading="lazy" className="object-contain" style={{ width: size, height: size }} />;
  return <Newspaper className="text-[color:var(--ch-muted)]" style={{ width: size * 0.6, height: size * 0.6 }} aria-hidden="true" />;
}

/** Who published it and when. The logo already says which league, so that isn't repeated in words. */
const Credit = ({ story }: { story: LeagueNewsItem }) => (
  <span className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-[color:var(--ch-muted)]">
    <span className="font-semibold text-[color:var(--ch-accent)]">{newsSourceName(story.source)}</span>
    <span>· {formatNewsDate(story.published_at)}</span>
    <ExternalLink className="h-3 w-3" aria-label="Opens their site" />
  </span>
);

const outside = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The newest story, when it isn't ours: led by its headline, as there's no picture. */
export function OutsideLead({ story }: { story: LeagueNewsItem }) {
  return (
    <a href={story.url} {...outside} className="group flex items-start gap-4 md:gap-6 border-b border-[color:var(--ch-border-strong)] pb-5" data-testid={`link-league-news-${story.id}`}>
      <span className="grid h-16 w-16 shrink-0 place-items-center md:h-24 md:w-24 [&>*]:max-h-full [&>*]:max-w-full">
        <StoryMark story={story} size={96} />
      </span>
      <span className="min-w-0 flex-1">
        <Credit story={story} />
        <span className="ch-display mt-1.5 block text-[1.6rem] font-bold uppercase leading-[0.98] tracking-tight text-[color:var(--ch-text)] decoration-2 underline-offset-4 group-hover:underline sm:text-[2rem] md:text-[2.25rem]">
          {story.title}
        </span>
        {story.summary && <span className="mt-2.5 block text-sm text-[color:var(--ch-text-2)] md:text-[15px]">{story.summary}</span>}
      </span>
    </a>
  );
}

/** A story in the list, lined up with our own articles' rows. */
export function OutsideRow({ story, summary = false }: { story: LeagueNewsItem; summary?: boolean }) {
  return (
    <a href={story.url} {...outside} className="group -mx-3 flex gap-3.5 rounded-xl p-3 transition-colors hover:bg-[color:var(--ch-surface-2)]" data-testid={`link-league-news-${story.id}`}>
      <span className="grid h-14 w-14 shrink-0 place-items-center md:h-[68px] md:w-[92px]">
        <StoryMark story={story} size={56} />
      </span>
      <span className="min-w-0 flex-1">
        <Credit story={story} />
        <span className="mt-0.5 text-[15px] font-semibold leading-snug text-[color:var(--ch-text)] underline-offset-2 line-clamp-3 group-hover:underline">
          {story.title}
        </span>
        {summary && story.summary && <span className="mt-1 text-[13px] leading-snug text-[color:var(--ch-text-2)] line-clamp-2">{story.summary}</span>}
      </span>
    </a>
  );
}
