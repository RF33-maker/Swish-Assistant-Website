/**
 * Says whether the advanced stats beside it are for one game or a whole season.
 * Use it wherever they appear: eFG% for a night and eFG% for a season look alike.
 */
export function StatScope({ scope, period, list = false, className = "" }: {
  scope: "game" | "season";
  /** The stretch a season view is filtered to, e.g. "Round 2" or "March 2027". */
  period?: string;
  /** A list of performances, each from a different game. */
  list?: boolean;
  className?: string;
}) {
  const label = scope === "game" ? "Single game" : period || "Season";
  const note = scope === "game" ? (list ? "Each line is one game" : "This game only") : period ? "Every game in this period" : "Every game played, taken together";
  return (
    <p className={`text-xs md:text-[13px] text-[color:var(--ch-text-2)] ${className}`} data-testid={`stat-scope-${scope}`}>
      <span className="font-semibold text-[color:var(--ch-text)]">{label}</span>
      <span className="mx-1.5" aria-hidden="true">·</span>
      {note}
    </p>
  );
}
