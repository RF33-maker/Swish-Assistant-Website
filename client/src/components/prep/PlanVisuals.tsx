import { useState } from "react";
import {
  BASKET_CY, BB_HALF, BB_Y, CENTER_X, CORNER_END_Y, CORNER_LINE_X_L, CORNER_LINE_X_R, CW, FT_RADIUS, PAINT_BOT, PAINT_L, PAINT_W, RA_R, RIM_R, TP_R,
} from "@shared/shotZones";
import type { PlanCourt, PlanLine, PlanZoneKey } from "@/lib/playerScout";

/**
 * The individual report's pictures: shot courts by zone, the player's minutes
 * as a bar, and where each team ranks. Colours come from --plan-* (set by
 * PLAN_COLORS on the wrapper): red above the league, blue below, grey level.
 * Every zone also carries its number, so colour is never the only signal.
 */

export const PLAN_COLORS =
  "[--plan-hot:#e34948] [--plan-cold:#2a78d6] [--plan-mid:#e6e8ec] dark:[--plan-hot:#e66767] dark:[--plan-cold:#3987e5] dark:[--plan-mid:#2c3138]";

const ZONES: PlanZoneKey[] = ["above3", "corner3", "mid", "paint", "rim"];
export const ZONE_NAME: Record<PlanZoneKey, string> = {
  rim: "At the rim", paint: "Paint, away from the rim", mid: "Mid-range", corner3: "Corner threes", above3: "Threes above the break",
};

const H = 372;
const CORNER_H = 100; // 3 m from the baseline, as the server cuts it
const ARC = `M ${CORNER_LINE_X_L} 0 L ${CORNER_LINE_X_L} ${CORNER_END_Y} A ${TP_R} ${TP_R} 0 0 0 ${CORNER_LINE_X_R} ${CORNER_END_Y} L ${CORNER_LINE_X_R} 0 Z`;
/** Where each zone's number sits. */
const LABEL_AT: Record<PlanZoneKey, Array<[number, number]>> = {
  rim: [[CENTER_X, BASKET_CY + 5]], paint: [[CENTER_X, 152]], mid: [[106, 150]], corner3: [[8, 48]], above3: [[CENTER_X, 334]],
};

/** Points above or below the league to a colour: full strength at 10. */
const edgeFill = (edge: number | null) => {
  if (edge == null) return "var(--plan-mid)";
  const p = Math.round(Math.min(1, Math.abs(edge) / 10) * 85);
  return `color-mix(in srgb, ${edge >= 0 ? "var(--plan-hot)" : "var(--plan-cold)"} ${p}%, var(--plan-mid))`;
};
/** Share of shots to one colour, pale to full. */
const shareFill = (share: number | null) => `color-mix(in srgb, var(--ch-accent) ${Math.round(Math.min(1, (share ?? 0) / 0.6) * 90)}%, var(--plan-mid))`;

export function ZoneCourt({ court, mode, label, selected, onSelect }: {
  court: PlanCourt;
  /** edge: FG% against the league. share: where the shots come from. */
  mode: "edge" | "share";
  label: string;
  selected?: PlanZoneKey | null;
  onSelect?: (z: PlanZoneKey) => void;
}) {
  const fill = (z: PlanZoneKey) => (mode === "edge" ? edgeFill(court[z].edge) : shareFill(court[z].share));
  const value = (z: PlanZoneKey) => {
    const c = court[z];
    if (mode === "share") return `${Math.round((c.share ?? 0) * 100)}%`;
    return c.edge == null || c.pct == null ? "–" : `${Math.round(c.pct)}%`;
  };
  const say = (z: PlanZoneKey) => `${ZONE_NAME[z]}: ${court[z].fgm} of ${court[z].fga}${court[z].pct != null ? `, ${Math.round(court[z].pct!)}%` : ""}${mode === "share" ? `, ${Math.round((court[z].share ?? 0) * 100)}% of their shots` : ""}`;
  const on = (z: PlanZoneKey) => ({
    fill: fill(z),
    stroke: "var(--ch-bg)",
    strokeWidth: 3,
    onClick: onSelect ? () => onSelect(z) : undefined,
    onMouseEnter: onSelect ? () => onSelect(z) : undefined,
    style: onSelect ? { cursor: "pointer" } : undefined,
  });
  const shape: Record<PlanZoneKey, JSX.Element> = {
    above3: <rect x={0} y={0} width={CW} height={H} {...on("above3")} />,
    corner3: <g><rect x={0} y={0} width={CORNER_LINE_X_L} height={CORNER_H} {...on("corner3")} /><rect x={CORNER_LINE_X_R} y={0} width={CORNER_LINE_X_L} height={CORNER_H} {...on("corner3")} /></g>,
    mid: <path d={ARC} {...on("mid")} />,
    paint: <rect x={PAINT_L} y={0} width={PAINT_W} height={PAINT_BOT} {...on("paint")} />,
    rim: <circle cx={CENTER_X} cy={BASKET_CY} r={RA_R} {...on("rim")} />,
  };
  // The picked zone's outline goes on last, so no neighbour covers it.
  const outline: Record<PlanZoneKey, JSX.Element> = {
    above3: <path d={`M 3 ${CORNER_H} H ${CORNER_LINE_X_L} V ${CORNER_END_Y} A ${TP_R} ${TP_R} 0 0 0 ${CORNER_LINE_X_R} ${CORNER_END_Y} V ${CORNER_H} H ${CW - 3} V ${H - 3} H 3 Z`} />,
    corner3: <g><rect x={3} y={3} width={CORNER_LINE_X_L - 3} height={CORNER_H - 3} /><rect x={CORNER_LINE_X_R} y={3} width={CORNER_LINE_X_L - 3} height={CORNER_H - 3} /></g>,
    mid: <path d={ARC} />,
    paint: <rect x={PAINT_L} y={3} width={PAINT_W} height={PAINT_BOT - 3} />,
    rim: <circle cx={CENTER_X} cy={BASKET_CY} r={RA_R} />,
  };
  const line = "color-mix(in srgb, var(--ch-text) 38%, transparent)";
  return (
    <svg viewBox={`0 0 ${CW} ${H}`} className="block h-auto w-full overflow-hidden rounded-[8px]" role="img" aria-label={`${label}. ${[...ZONES].reverse().map(say).join(". ")}`}>
      {ZONES.map((z) => <g key={z}><title>{say(z)}</title>{shape[z]}</g>)}
      <g fill="none" stroke={line} strokeWidth={2.5} pointerEvents="none">
        <path d={`M ${CENTER_X - FT_RADIUS} ${PAINT_BOT} A ${FT_RADIUS} ${FT_RADIUS} 0 0 0 ${CENTER_X + FT_RADIUS} ${PAINT_BOT}`} />
        <line x1={CENTER_X - BB_HALF} y1={BB_Y - 14} x2={CENTER_X + BB_HALF} y2={BB_Y - 14} strokeWidth={4} />
        <circle cx={CENTER_X} cy={BASKET_CY - 24} r={RIM_R} />
      </g>
      {selected && <g fill="none" stroke="var(--ch-text)" strokeWidth={6} strokeLinejoin="round" pointerEvents="none">{outline[selected]}</g>}
      <g pointerEvents="none" textAnchor="middle" fontWeight={700} fill="var(--ch-text)" stroke="var(--ch-bg)" strokeWidth={7} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>
        {ZONES.map((z) => LABEL_AT[z].map(([x, y]) => (
          <text key={`${z}${x}`} x={x} y={y + 13} fontSize={z === "corner3" ? 31 : 36} textAnchor={z === "corner3" ? "start" : "middle"}>{value(z)}</text>
        )))}
      </g>
    </svg>
  );
}

/** You and them, side by side, with a line under them that reads out the picked zone. */
export function CourtPair({ courts, them, first }: { courts: { mine: PlanCourt; them: PlanCourt; league: Record<PlanZoneKey, number | null> }; them: string; first: PlanZoneKey }) {
  const [zone, setZone] = useState<PlanZoneKey>(first);
  const m = courts.mine[zone], t = courts.them[zone], lg = courts.league[zone];
  const n = (c: { pct: number | null; fgm: number; fga: number }) => (c.pct == null ? "no shots" : `${Math.round(c.pct)}% (${c.fgm}/${c.fga})`);
  return (
    <div className="mt-3" data-testid="plan-courts">
      <div className="grid grid-cols-2 gap-3 md:gap-6">
        <figure><figcaption className="mb-1.5 text-[13px] font-semibold text-[color:var(--ch-text)]">What you make</figcaption><ZoneCourt court={courts.mine} mode="edge" label="Your shooting by zone" selected={zone} onSelect={setZone} /></figure>
        <figure><figcaption className="mb-1.5 truncate text-[13px] font-semibold text-[color:var(--ch-text)]">What they give up</figcaption><ZoneCourt court={courts.them} mode="edge" label={`What ${them} give up by zone`} selected={zone} onSelect={setZone} /></figure>
      </div>
      <div className="mt-2.5 flex items-center gap-2 text-[12px] text-[color:var(--ch-text-2)]">
        <span>Below league</span>
        <span className="h-2 w-24 rounded-full" style={{ background: "linear-gradient(to right, var(--plan-cold), var(--plan-mid), var(--plan-hot))" }} aria-hidden />
        <span>Above league</span>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1" role="group" aria-label="Pick a zone">
        {[...ZONES].reverse().map((z) => (
          <button key={z} type="button" aria-pressed={zone === z} onClick={() => setZone(z)}
            className={`min-h-[32px] text-[13px] ${zone === z ? "font-bold text-[color:var(--ch-text)] underline underline-offset-4" : "text-[color:var(--ch-text-2)]"}`}>
            {{ rim: "Rim", paint: "Paint", mid: "Mid-range", corner3: "Corner", above3: "Above the break" }[z]}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[14px] text-[color:var(--ch-text)]" aria-live="polite" data-testid="plan-court-readout">
        <strong>{ZONE_NAME[zone]}.</strong> You make {n(m)}. They give up {n(t)}.{lg != null ? ` League ${Math.round(lg)}%.` : ""}{m.fga < 10 ? " Too few of your shots to judge." : ""}
      </p>
    </div>
  );
}

/** Minutes shared, out of the player's own. */
export function SharedBar({ shared, mine }: { shared: number; mine: number }) {
  return (
    <div className="mt-1.5 flex items-center gap-2.5">
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-[color:var(--plan-mid)]" aria-hidden>
        <span className="block h-full rounded-full bg-[color:var(--ch-accent)]" style={{ width: `${Math.min(100, (100 * shared) / Math.max(1, mine))}%` }} />
      </span>
      <span className="shrink-0 text-[12.5px] font-semibold text-[color:var(--ch-text)]">{Math.round(shared)} of your {Math.round(mine)} min</span>
    </div>
  );
}

const SPELL = /^Q(\d), (\d+):(\d+) to (\d+):(\d+)$/;
/** The 40 minutes, with one spell filled in. */
export function SpellBar({ label }: { label: string }) {
  const m = SPELL.exec(label);
  if (!m) return null;
  const q = Number(m[1]);
  const from = 10 - (Number(m[2]) + Number(m[3]) / 60), to = 10 - (Number(m[4]) + Number(m[5]) / 60);
  return (
    <span className="grid w-[132px] shrink-0 grid-cols-4 gap-[2px]" aria-hidden>
      {[1, 2, 3, 4].map((k) => (
        <span key={k} className="relative h-2 overflow-hidden rounded-[2px] bg-[color:var(--plan-mid)]">
          {k === q && <span className="absolute inset-y-0 rounded-[2px] bg-[color:var(--ch-accent)]" style={{ left: `${from * 10}%`, width: `${(to - from) * 10}%` }} />}
        </span>
      ))}
    </span>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** "3rd highest", "lowest", from whichever end is nearer. */
const place = (rank: number, of: number) => {
  const low = rank > of / 2;
  const n = low ? of + 1 - rank : rank;
  return `${n === 1 ? "" : `${ordinal(n)} `}${low ? "lowest" : "highest"}`;
};

/** Every team in the league as a tick, most on the right, with this side's marked. */
export function RankStrip({ ranks, them }: { ranks: NonNullable<PlanLine["ranks"]>; them: string }) {
  const rows = [{ who: them, r: ranks.them, color: "var(--ch-text)" }, ...(ranks.us ? [{ who: "Us", r: ranks.us, color: "var(--ch-accent)" }] : [])];
  return (
    <div className="mt-2 space-y-1.5" data-testid="plan-ranks">
      {rows.map(({ who, r, color }) => (
        <div key={who} role="img" aria-label={`${who}, ${r.doing}: ${place(r.rank, ranks.of)} of ${ranks.of} teams`}>
          <div className="flex items-baseline justify-between gap-3 text-[12.5px] text-[color:var(--ch-text-2)]">
            <span className="min-w-0 truncate"><strong className="text-[color:var(--ch-text)]">{who}</strong> · {r.doing}</span>
            <span className="shrink-0 font-semibold text-[color:var(--ch-text)]">{place(r.rank, ranks.of)} of {ranks.of}</span>
          </div>
          <div className="mt-1 flex h-3 items-center gap-[3px]" aria-hidden>
            {Array.from({ length: ranks.of }, (_, i) => {
              const on = i === ranks.of - r.rank;
              return <span key={i} className={`flex-1 rounded-[2px] ${on ? "h-3" : "h-1.5"}`} style={{ background: on ? color : "var(--plan-mid)" }} />;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
