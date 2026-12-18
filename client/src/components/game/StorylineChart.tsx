import { TeamLogo } from "@/components/TeamLogo";
import { clubDisplayName } from "@shared/teamIdentity";
import type { StorylineVisual } from "@/lib/gameStorylines";

/**
 * The small chart under a storyline: a results strip for a team's run, or
 * game-by-game bars for a player's, the games the story is about in full
 * colour and the ones before it set back. Used by the game preview's
 * storyline cards and the app feed's previews.
 */
export default function StorylineChart({ visual, accent, size = "sm" }: { visual: StorylineVisual; accent?: string | null; size?: "sm" | "lg" }) {
  return visual.type === "results"
    ? <ResultsStrip v={visual} size={size} />
    : <RunBars v={visual} accent={accent ?? "var(--ch-accent)"} size={size} />;
}

function ResultsStrip({ v, size }: { v: Extract<StorylineVisual, { type: "results" }>; size: "sm" | "lg" }) {
  const dot = size === "lg" ? "h-8 w-8 text-[14px]" : "h-6 w-6 text-[11px]";
  return (
    <div className="mt-3 flex gap-1" role="img" aria-label={`Results, oldest first: ${v.games.map((g) => `${g.won ? "won" : "lost"} ${g.score} v ${clubDisplayName(g.opponent)}`).join(", ")}`}>
      {v.games.map((g, i) => (
        <div key={i} className={`flex min-w-0 flex-1 flex-col items-center ${g.highlight ? "" : "opacity-45"}`} title={`${g.won ? "W" : "L"} ${g.score} v ${clubDisplayName(g.opponent)}`}>
          <span className={`grid place-items-center rounded-full font-bold text-white ${dot} ${g.won ? "bg-[color:var(--ch-win)]" : "bg-[color:var(--ch-loss)]"}`}>
            {g.won ? "W" : "L"}
          </span>
          <span className="mt-1 whitespace-nowrap text-[10.5px] tabular-nums text-[color:var(--ch-text-2)]">{g.score}</span>
          {v.leagueId && (
            <span className="mt-1">
              <TeamLogo teamName={g.opponent} leagueId={v.leagueId} size="xs" />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function RunBars({ v, accent, size }: { v: Extract<StorylineVisual, { type: "bars" }>; accent: string; size: "sm" | "lg" }) {
  const H = size === "lg" ? 96 : 60;
  const max = Math.max(...v.games.map((g) => g.value), v.line?.value ?? 0, 1);
  // The bars stand on a 16px date row.
  const base = 16;
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[10.5px] uppercase tracking-[0.08em] text-[color:var(--ch-muted)]">
        <span>{v.caption}</span>
        {v.line && <span className="normal-case tracking-normal">- - {v.line.label}</span>}
      </div>
      <div className="relative flex items-end gap-1" style={{ height: H + base + 16 }} role="img" aria-label={`${v.caption}, oldest first: ${v.games.map((g) => g.label).join(", ")}`}>
        {v.line && (
          <div
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[color:var(--ch-muted)] opacity-70"
            style={{ bottom: base + (v.line.value / max) * H }}
          />
        )}
        {v.games.map((g, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            <span className={`mb-0.5 whitespace-nowrap text-[10.5px] tabular-nums ${g.highlight ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"}`}>
              {g.label}
            </span>
            <span
              className="w-full max-w-[38px] rounded-t-[4px]"
              style={{ height: Math.max(3, (g.value / max) * H), background: g.highlight ? accent : "var(--ch-border-strong)" }}
            />
            <span className="flex h-4 items-end whitespace-nowrap text-[9.5px] text-[color:var(--ch-muted)]">{g.date}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
