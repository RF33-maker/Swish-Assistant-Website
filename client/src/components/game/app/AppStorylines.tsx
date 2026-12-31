import { useEffect, useState } from "react";
import EntityLink from "@/components/EntityLink";
import { TeamLogo } from "@/components/TeamLogo";
import { useHeadshotUrl } from "@/components/PlayerHeadshot";
import { SwishLoader } from "@/components/ui/swish-loader";
import type { MatchupColors } from "@/components/game/GameScoreHero";
import type { Storyline } from "@/lib/gameStorylines";
import { useCleanCutout } from "@/lib/cleanCutout";
import { useStoryPhoto } from "@/lib/playerQuickView";

/**
 * The app's storylines before a game: a few words, the numbers behind them,
 * and the player's photo (or the club's badge) blended into the right of the
 * card. Every card uses the same type sizes and the same picture width, so the
 * words line up down the page. The whole card is the link.
 */

// The picture fades out towards the words.
const FADE = "linear-gradient(to left, #000 42%, rgba(0,0,0,0.72) 62%, rgba(0,0,0,0.25) 83%, transparent 100%)";

function StoryPicture({ story, teams, leagueId }: {
  story: Storyline;
  teams: { home: string; away: string };
  leagueId: string;
}) {
  const { data: photo } = useStoryPhoto(story.player?.playerIds);
  const url = useCleanCutout(useHeadshotUrl(photo?.url ?? null, "web"), !!photo?.cutout);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => setState("loading"), [url]);
  const showPhoto = !!url && state !== "failed";

  if (showPhoto) {
    return (
      <img
        src={url!}
        alt=""
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        className={`absolute inset-y-0 right-0 h-full w-[136px] max-w-none object-cover object-top transition-opacity duration-300 ${state === "ready" ? "opacity-100" : "opacity-0"}`}
        style={{ maskImage: FADE, WebkitMaskImage: FADE }}
      />
    );
  }
  // Badges sit on white discs, as in the banner above, so a black one stays crisp on the dark theme.
  const sides = story.side === "both" ? (["home", "away"] as const) : ([story.side] as const);
  const disc = sides.length > 1 ? 52 : 76;
  return (
    <span className="absolute inset-y-0 right-4 flex items-center gap-1.5">
      {sides.map((side) => (
        <span
          key={side}
          className="flex shrink-0 items-center justify-center rounded-full bg-white shadow-[0_8px_20px_-10px_rgba(0,0,0,0.6)]"
          style={{ width: disc, height: disc, padding: Math.round(disc * 0.14) }}
        >
          <TeamLogo teamName={teams[side]} leagueId={leagueId} size="lg" className="!h-full !w-full" />
        </span>
      ))}
    </span>
  );
}

export default function AppStorylines({ storylines, loading, colors, teams, leagueId, note, hrefFor }: {
  storylines: Storyline[];
  loading?: boolean;
  colors: MatchupColors;
  teams: { home: string; away: string };
  leagueId: string;
  /** Only when the ranks need qualifying, e.g. "Ranks from the previous season". */
  note?: string | null;
  /** Where a card goes: the player, the team, or the league. */
  hrefFor: (s: Storyline) => string | null;
}) {
  if (loading) return <SwishLoader label="Loading storylines" className="min-h-[220px]" />;
  const shown = storylines.filter((s) => s.card);
  if (!shown.length) return null;

  // The team's colour sits behind the picture; both teams' for a card about the two of them.
  const wash = (s: Storyline) =>
    s.side === "both"
      ? `linear-gradient(100deg, var(--ch-surface) 34%, color-mix(in srgb, ${colors.homeFill} 40%, var(--ch-surface)) 70%, color-mix(in srgb, ${colors.awayFill} 40%, var(--ch-surface)) 100%)`
      : `linear-gradient(260deg, color-mix(in srgb, ${s.side === "home" ? colors.homeFill : colors.awayFill} 48%, var(--ch-surface)) 0%, var(--ch-surface) 72%)`;

  return (
    <section aria-labelledby="storylines-heading">
      <h2 id="storylines-heading" className="ch-section-title">Storylines</h2>
      {note && <p className="mt-1.5 text-[12px] text-[color:var(--ch-text-2)]">{note}</p>}
      <div className="mt-4 grid gap-3 pad:grid-cols-2">
        {shown.map((s) => {
          const card = s.card!;
          return (
            <EntityLink
              key={s.id}
              href={hrefFor(s)}
              className="ch-card relative block min-h-[128px] overflow-hidden transition-opacity active:opacity-75"
              style={{ background: wash(s), backgroundOrigin: "border-box" }}
              data-testid="storyline"
            >
              <span className="absolute inset-y-0 right-0 w-[124px]" aria-hidden="true">
                <StoryPicture story={s} teams={teams} leagueId={leagueId} />
              </span>
              <span className="relative flex min-h-[128px] flex-col justify-center py-3.5 pl-4 pr-[132px]">
                <span className="truncate text-[13px] font-medium leading-tight text-[color:var(--ch-text-2)]">{card.subject}</span>
                <span className="ch-display mt-1 text-[21px] font-bold leading-[1.08] text-[color:var(--ch-text)] [text-wrap:balance]">{card.headline}</span>
                <span className="mt-2.5 flex gap-5">
                  {card.figures.map((f) => (
                    <span key={f.label} className="min-w-0">
                      <span className="ch-num block whitespace-nowrap text-[17px] font-semibold leading-none text-[color:var(--ch-text)]">{f.value}</span>
                      <span className="mt-1 block truncate text-[11px] leading-tight text-[color:var(--ch-text-2)]">{f.label}</span>
                    </span>
                  ))}
                </span>
              </span>
            </EntityLink>
          );
        })}
      </div>
    </section>
  );
}
