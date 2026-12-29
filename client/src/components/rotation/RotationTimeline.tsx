import { useState } from "react";
import { pct, slotClock, type RotationScout } from "@/lib/rotationScout";

/**
 * Swim lane timeline: one row per player across the 40 minutes, one cell a
 * minute, shaded by how often they're on court in that minute (faint =
 * occasionally, bold = almost always). The player's own row is pinned on top in
 * their team colour, with their usual windows marked down every row, so the eye
 * can run straight down to who lights up underneath.
 */

const ME = "var(--rot-me, var(--ch-accent))";
const THEM = "var(--rot-them, #3b5bdb)";

// Faint for "sometimes", full for "almost always": a power curve spreads the middle of the range.
const shade = (hue: string, v: number) =>
  v < 0.05 ? "var(--ch-surface-3)" : `color-mix(in srgb, ${hue} ${Math.round(10 + Math.pow(Math.min(1, v), 1.6) * 90)}%, var(--ch-surface))`;

type Hover = { name: string; slot: number; share: number; games: number | null; of: number; mine: boolean } | null;

export function RotationTimeline({ data, rows = 12 }: { data: RotationScout; rows?: number }) {
  const [hover, setHover] = useState<Hover>(null);
  const [focus, setFocus] = useState(true);
  const me = data.me;
  const usual = new Set<number>();
  for (const w of data.windows) for (let k = w.window.fromSlot; k <= w.window.toSlot; k++) usual.add(k);
  const opp = data.opponents.filter((p) => p.mpg >= 2).slice(0, rows);

  const Row = ({ name, sub, values, games, of, mine }: { name: string; sub: string; values: number[]; games?: number[]; of: number; mine: boolean }) => (
    <div className={`flex items-center ${mine ? "pb-2 mb-2 border-b border-[color:var(--ch-border-strong)]" : ""}`} role="row">
      <div className="w-[104px] md:w-[180px] shrink-0 pr-2 min-w-0" role="rowheader">
        <div className={`truncate text-[12px] md:text-[13px] ${mine ? "font-bold" : "font-medium"} text-[color:var(--ch-text)]`}>{name}</div>
        <div className="truncate text-[10.5px] text-[color:var(--ch-muted)]">{sub}</div>
      </div>
      <div className="flex-1 grid gap-[1px]" style={{ gridTemplateColumns: "repeat(40, minmax(0, 1fr))" }}>
        {values.map((v, k) => (
          <div
            key={k}
            role="cell"
            aria-label={`${name}, ${slotClock(k)}: on court ${pct(v)}`}
            onMouseEnter={() => setHover({ name, slot: k, share: v, games: games ? Math.round(games[k] * of) : null, of, mine })}
            onMouseLeave={() => setHover(null)}
            className={`h-[18px] md:h-[22px] ${k % 10 === 0 && k ? "ml-[3px]" : ""} ${hover?.slot === k ? "outline outline-1 outline-[color:var(--ch-text)]" : ""}`}
            style={{
              background: shade(mine ? ME : THEM, v),
              borderRadius: 2,
              opacity: !mine && focus && usual.size && !usual.has(k) ? 0.28 : 1,
            }}
          />
        ))}
      </div>
    </div>
  );

  return (
    <div className="relative" role="table" aria-label={`When ${data.player.name} plays, and who from ${data.opponent.name} is usually on court`}>
      <div className="flex items-end mb-1" aria-hidden>
        <div className="w-[104px] md:w-[180px] shrink-0" />
        <div className="flex-1 grid text-[10.5px] text-[color:var(--ch-muted)]" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
          {["Q1", "Q2", "Q3", "Q4"].map((q) => (
            <div key={q} className="pl-[3px]">{q}</div>
          ))}
        </div>
      </div>
      {me && (
        <Row
          name={data.player.name}
          sub={`You · ${me.mpg} min in ${me.gamesPlayed} games`}
          values={me.slotsWhenPlaying}
          of={me.gamesPlayed}
          mine
        />
      )}
      <div className="space-y-[3px]">
        {opp.map((p) => (
          <Row key={p.playerId} name={p.name} sub={`${p.mpg} min · ${p.gamesPlayed}/${p.gamesLooked} games`} values={p.slots} games={p.slotGames} of={p.gamesLooked} mine={false} />
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[color:var(--ch-text-2)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex">{[0.15, 0.5, 0.95].map((v) => <span key={v} className="w-3 h-3" style={{ background: shade(ME, v), borderRadius: 2 }} />)}</span>
          You (when you play)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex">{[0.15, 0.5, 0.95].map((v) => <span key={v} className="w-3 h-3" style={{ background: shade(THEM, v), borderRadius: 2 }} />)}</span>
          {data.opponent.name}: faint = sometimes, bold = almost always
        </span>
        {usual.size > 0 && (
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} className="accent-[color:var(--ch-accent)]" />
            Fade the minutes you're usually off
          </label>
        )}
      </div>

      {hover && (
        <div className="pointer-events-none absolute right-0 -top-2 -translate-y-full rounded-lg border border-[color:var(--ch-border-strong)] bg-[color:var(--ch-surface)] px-3 py-2 text-[12px] shadow-[var(--ch-shadow-lg)]" role="status">
          <div className="font-semibold text-[color:var(--ch-text)]">{hover.name}</div>
          <div className="text-[color:var(--ch-text-2)]">
            {slotClock(hover.slot)} to {slotClock(hover.slot + 1).replace(/^Q\d /, "") === "10:00" ? "end of quarter" : slotClock(hover.slot + 1).replace(/^Q\d /, "")}
            {": "}on court {pct(hover.share)} of the time{hover.mine ? " when you play" : ""}
            {hover.games != null ? ` (30s+ in ${hover.games} of ${hover.of} games)` : ""}
          </div>
        </div>
      )}
    </div>
  );
}
