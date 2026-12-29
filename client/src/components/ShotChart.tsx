import { useState, useMemo, useEffect, useRef, type ChangeEvent } from "react";
import { Target } from "lucide-react";
import { analyseDistribution } from "@/lib/shotDistribution";

export interface ShotData {
  id?: number | string;
  x: number;
  y: number;
  success: boolean;
  player_name?: string | null;
  player_id?: string | null;
  period?: number | null;
  team_no?: number | null;
  shot_type?: string | null;
  sub_type?: string | null;
  game_key?: string | null;
  action_number?: number | null;
  created_at?: string | null;
}

interface ShotChartFilters {
  showPlayerFilter?: boolean;
  showQuarterFilter?: boolean;
  showTeamFilter?: boolean;
  showResultFilter?: boolean;
  showShotTypeFilter?: boolean;
  showSubTypeFilter?: boolean;
  showZoneFilter?: boolean;
  teamNames?: { home?: string; away?: string };
}

interface ShotChartProps {
  shots: ShotData[];
  filters?: ShotChartFilters;
  /**
   * Called with the shots left after the chart's own filters, and a short
   * label for them ("Mid-Range · Makes Only"; empty when nothing is filtered),
   * so a share image can show what the visitor is looking at.
   */
  onFilteredChange?: (shots: ShotData[], label: string) => void;
  title?: string;
  loading?: boolean;
  emptyMessage?: string;
  compact?: boolean;
  pulseRecent?: boolean;
  /** Strips interactive chrome and forces a horizontal layout for share-card capture. */
  shareMode?: boolean;
  /** Sits on the page under the caller's own heading: no panels and no second title. The default; pass false for the boxed look. */
  flat?: boolean;
}

import {
  CW, CH, CENTER_X, BASKET_CY, RIM_R, BB_HALF, BB_Y, RA_R, PAINT_W, PAINT_TOP, PAINT_BOT, PAINT_L,
  FT_RADIUS, TP_R, CORNER_LINE_X_L, CORNER_LINE_X_R, CORNER_END_Y, projectShot, shotZone,
} from "@shared/shotZones";
import { SwishLoader } from "@/components/ui/swish-loader";
import { track } from "@/lib/usage";
export { CW, CH, projectShot, shotZone };

// Court geometry lives in shared/shotZones.ts, so Ask Swish zones shots the same way.

/** The half court's measurements in viewBox units, for anything that draws the same court off the page (the download card). */
export const COURT_GEOMETRY = {
  width: CW, height: CH, centerX: CENTER_X, basketY: BASKET_CY, rimR: RIM_R, backboardHalf: BB_HALF, backboardY: BB_Y,
  restrictedR: RA_R, paintLeft: PAINT_L, paintWidth: PAINT_W, paintBottom: PAINT_BOT, freeThrowR: FT_RADIUS,
  threeR: TP_R, cornerLeftX: CORNER_LINE_X_L, cornerRightX: CORNER_LINE_X_R, cornerEndY: CORNER_END_Y,
} as const;

const PPP_BASELINE_KEY = "shot-chart-ppp-baseline";

export const COLOR_MADE = "#f59e3b";
const COLOR_AVG = "#7a8b9c";
export const COLOR_MISSED = "#5b9fbf";

// Court line/paint colors are CSS custom properties defined in index.css
// (`--court-line`, `--court-line-soft`, `--court-paint`,
// `--court-made-stroke`) that flip on the `.dark` class. Driving them via
// CSS — instead of via a JS theme hook — means the share/download flow in
// ShareableCard, which strips `.dark` from the cloned document before
// html2canvas captures it, will also flip these SVG colors at capture time.
const LINE = "var(--court-line)";
const LINE_SOFT = "var(--court-line-soft)";
const PAINT_FILL = "var(--court-paint)";
export const MADE_STROKE = "var(--court-made-stroke)";

export function HalfCourt() {
  const halfCourtY = CH;
  const lw = 1.5;

  return (
    <>
      {/* Outer boundary */}
      <rect
        x="1"
        y="1"
        width={CW - 2}
        height={CH - 2}
        fill="none"
        stroke={LINE}
        strokeWidth={lw}
        rx="6"
      />

      {/* Half court line */}
      <line x1="0" y1={halfCourtY - 1} x2={CW} y2={halfCourtY - 1} stroke={LINE} strokeWidth={lw} />

      {/* Half-court arc (top half visible from below) */}
      <path
        d={`M ${CENTER_X - 60} ${halfCourtY} A 60 60 0 0 1 ${CENTER_X + 60} ${halfCourtY}`}
        fill="none"
        stroke={LINE_SOFT}
        strokeWidth={lw}
      />

      {/* Paint */}
      <rect
        x={PAINT_L}
        y={PAINT_TOP}
        width={PAINT_W}
        height={PAINT_BOT - PAINT_TOP}
        fill={PAINT_FILL}
        stroke={LINE}
        strokeWidth={lw}
      />

      {/* Free throw circle (top arc - solid) */}
      <path
        d={`M ${CENTER_X - FT_RADIUS} ${PAINT_BOT} A ${FT_RADIUS} ${FT_RADIUS} 0 0 1 ${CENTER_X + FT_RADIUS} ${PAINT_BOT}`}
        fill={PAINT_FILL}
        stroke={LINE}
        strokeWidth={lw}
      />
      {/* Free throw circle (bottom arc - dashed) */}
      <path
        d={`M ${CENTER_X - FT_RADIUS} ${PAINT_BOT} A ${FT_RADIUS} ${FT_RADIUS} 0 0 0 ${CENTER_X + FT_RADIUS} ${PAINT_BOT}`}
        fill="none"
        stroke={LINE_SOFT}
        strokeWidth={lw}
        strokeDasharray="4,4"
      />

      {/* Three point line - corners */}
      <line x1={CORNER_LINE_X_L} y1={0} x2={CORNER_LINE_X_L} y2={CORNER_END_Y} stroke={LINE} strokeWidth={lw} />
      <line x1={CORNER_LINE_X_R} y1={0} x2={CORNER_LINE_X_R} y2={CORNER_END_Y} stroke={LINE} strokeWidth={lw} />

      {/* Three point arc */}
      <path
        d={`M ${CORNER_LINE_X_L} ${CORNER_END_Y} A ${TP_R} ${TP_R} 0 0 0 ${CORNER_LINE_X_R} ${CORNER_END_Y}`}
        fill="none"
        stroke={LINE}
        strokeWidth={lw}
      />

      {/* Backboard */}
      <line x1={CENTER_X - BB_HALF} y1={BB_Y} x2={CENTER_X + BB_HALF} y2={BB_Y} stroke={LINE} strokeWidth={lw + 1} />

      {/* Rim */}
      <circle cx={CENTER_X} cy={BASKET_CY} r={RIM_R} fill="none" stroke={LINE} strokeWidth={lw} />

      {/* Restricted area */}
      <path
        d={`M ${CENTER_X - RA_R} ${BASKET_CY} A ${RA_R} ${RA_R} 0 0 0 ${CENTER_X + RA_R} ${BASKET_CY}`}
        fill="none"
        stroke={LINE_SOFT}
        strokeWidth={lw}
      />
    </>
  );
}

interface ZoneInfo {
  key: string;
  label: string;
}

const ZONES: ZoneInfo[] = [
  { key: "ra", label: "Restricted" },
  { key: "paint", label: "Paint (non-RA)" },
  { key: "mid", label: "Mid-range" },
  { key: "lw3", label: "L Wing 3" },
  { key: "rw3", label: "R Wing 3" },
  { key: "lc3", label: "L Corner 3" },
  { key: "rc3", label: "R Corner 3" },
];

/** Points a make is worth in this zone — every zone here is either all-2 or all-3. */
const ZONE_POINTS: Record<string, number> = {
  ra: 2,
  paint: 2,
  mid: 2,
  lw3: 3,
  rw3: 3,
  lc3: 3,
  rc3: 3,
};

/**
 * Court-area filter groups, keyed to the zones projectShot already assigns.
 * These sit alongside the 2PT/3PT filter rather than duplicating it: the
 * shot-type filter answers "how much is it worth", this answers "where on the
 * floor", which is the split a coach actually wants (corner threes and
 * above-the-break threes are different shots at the same value).
 */
const ZONE_FILTER_OPTIONS: Array<{ value: string; label: string; zones: string[] }> = [
  { value: "ra", label: "Restricted Area", zones: ["ra"] },
  { value: "paint", label: "Paint (non-RA)", zones: ["paint"] },
  { value: "mid", label: "Mid-Range", zones: ["mid"] },
  { value: "corner3", label: "Corner 3s", zones: ["lc3", "rc3"] },
  { value: "abovebreak3", label: "Above the Break 3s", zones: ["lw3", "rw3"] },
  { value: "left", label: "Left Side", zones: ["lc3", "lw3"] },
  { value: "right", label: "Right Side", zones: ["rc3", "rw3"] },
];

const ZONE_FILTER_MAP: Record<string, string[]> = Object.fromEntries(
  ZONE_FILTER_OPTIONS.map((o) => [o.value, o.zones])
);

// The feed writes sub types as lowercase run-together words ("drivinglayup"),
// so the generic camelCase splitter alone renders "Drivinglayup". Spell out
// the ones we actually receive and let anything new fall back to the splitter.
const SUB_TYPE_LABELS: Record<string, string> = {
  jumpshot: "Jump Shot",
  layup: "Layup",
  drivinglayup: "Driving Layup",
  tipinlayup: "Tip-In Layup",
  reverselayup: "Reverse Layup",
  floatingjumpshot: "Floater",
  pullupjumpshot: "Pull-Up Jumper",
  turnaroundjumpshot: "Turnaround Jumper",
  stepbackjumpshot: "Step-Back Jumper",
  fadeaway: "Fadeaway",
  hookshot: "Hook Shot",
  dunk: "Dunk",
  tipindunk: "Tip-In Dunk",
  alleyoopdunk: "Alley-Oop Dunk",
  alleyoop: "Alley-Oop",
  eurostep: "Euro Step",
};

export { ZONES as SHOT_ZONES, ZONE_POINTS as SHOT_ZONE_POINTS };

export default function ShotChart({
  shots,
  filters = {},
  title,
  loading = false,
  emptyMessage = "No shot data available",
  compact = false,
  pulseRecent = false,
  shareMode = false,
  flat = true,
  onFilteredChange,
}: ShotChartProps) {
  const {
    showPlayerFilter = false,
    showQuarterFilter = false,
    showTeamFilter = false,
    showResultFilter = false,
    showShotTypeFilter = false,
    showSubTypeFilter = false,
    showZoneFilter = false,
    teamNames,
  } = filters;

  const [playerFilter, setPlayerFilter] = useState("all");
  const [quarterFilter, setQuarterFilter] = useState("all");
  const [teamFilter, setTeamFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [shotTypeFilter, setShotTypeFilter] = useState("all");
  const [subTypeFilter, setSubTypeFilter] = useState("all");
  const [zoneFilter, setZoneFilter] = useState("all");
  const [hovered, setHovered] = useState<{ shot: ShotData; sx: number; sy: number } | null>(null);

  const players = useMemo(() => {
    const map = new Map<string, string>();
    shots.forEach((s) => {
      if (s.player_id && s.player_name) {
        map.set(s.player_id, s.player_name);
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [shots]);

  // Regulation is periods 1-4; overtime is 5+ (OT1 = 5). Only list the overtimes
  // that actually appear in these shots.
  const overtimePeriods = useMemo(() => {
    const set = new Set<number>();
    shots.forEach((s) => {
      if (s.period != null && s.period > 4) set.add(s.period);
    });
    return Array.from(set).sort((x, y) => x - y);
  }, [shots]);

  const subTypes = useMemo(() => {
    const set = new Set<string>();
    shots.forEach((s) => {
      if (s.sub_type) set.add(s.sub_type);
    });
    return Array.from(set).sort();
  }, [shots]);

  // Zones are fixed per shot: work them out once, not on every filter change.
  const zoneOf = useMemo(() => new Map(shots.map((s) => [s, projectShot(s).zone] as const)), [shots]);

  const filteredShots = useMemo(() => {
    return shots.filter((shot) => {
      if (playerFilter !== "all" && shot.player_id !== playerFilter) return false;
      if (quarterFilter !== "all" && shot.period?.toString() !== quarterFilter) return false;
      if (teamFilter !== "all" && shot.team_no?.toString() !== teamFilter) return false;
      if (resultFilter === "makes" && !shot.success) return false;
      if (resultFilter === "misses" && shot.success) return false;
      if (shotTypeFilter !== "all" && shot.shot_type !== shotTypeFilter) return false;
      if (subTypeFilter !== "all" && shot.sub_type !== subTypeFilter) return false;
      if (zoneFilter !== "all") {
        const allowed = ZONE_FILTER_MAP[zoneFilter];
        if (allowed && !allowed.includes(zoneOf.get(shot) ?? projectShot(shot).zone)) return false;
      }
      return true;
    });
  }, [shots, zoneOf, playerFilter, quarterFilter, teamFilter, resultFilter, shotTypeFilter, subTypeFilter, zoneFilter]);

  // Tell the page what is showing (for its share image). A ref keeps an inline
  // callback from re-running this on every render.
  const onFilteredChangeRef = useRef(onFilteredChange);
  onFilteredChangeRef.current = onFilteredChange;
  useEffect(() => {
    if (!onFilteredChangeRef.current) return;
    const parts: string[] = [];
    if (zoneFilter !== "all") parts.push(ZONE_FILTER_OPTIONS.find((z) => z.value === zoneFilter)?.label ?? zoneFilter);
    if (shotTypeFilter !== "all") parts.push(shotTypeFilter === "3pt" ? "3PT" : "2PT");
    if (subTypeFilter !== "all") parts.push(formatSubType(subTypeFilter));
    if (quarterFilter !== "all") parts.push(Number(quarterFilter) > 4 ? `OT${Number(quarterFilter) - 4}` : `Q${quarterFilter}`);
    if (resultFilter !== "all") parts.push(resultFilter === "makes" ? "Makes Only" : "Misses Only");
    onFilteredChangeRef.current(filteredShots, parts.join(" · "));
  }, [filteredShots, zoneFilter, shotTypeFilter, subTypeFilter, quarterFilter, resultFilter]);

  const activeFilterCount = [
    playerFilter,
    quarterFilter,
    teamFilter,
    resultFilter,
    shotTypeFilter,
    subTypeFilter,
    zoneFilter,
  ].filter((v) => v !== "all").length;

  const choose = (filter: string, set: (value: string) => void) => (e: ChangeEvent<HTMLSelectElement>) => {
    set(e.target.value);
    if (e.target.value !== "all") track("shot_filter_used", { filter });
  };

  const resetFilters = () => {
    setPlayerFilter("all");
    setQuarterFilter("all");
    setTeamFilter("all");
    setResultFilter("all");
    setShotTypeFilter("all");
    setSubTypeFilter("all");
    setZoneFilter("all");
  };

  const projected = useMemo(
    () =>
      filteredShots.map((shot, idx) => ({
        shot,
        idx,
        ...projectShot(shot),
      })),
    [filteredShots]
  );

  const recentIds = useMemo(() => {
    if (!pulseRecent || filteredShots.length === 0) return new Set<number | string>();
    const sorted = [...filteredShots]
      .filter((s) => s.action_number != null || s.created_at != null)
      .sort((a, b) => {
        if (a.action_number != null && b.action_number != null) return b.action_number - a.action_number;
        if (a.created_at && b.created_at) return b.created_at.localeCompare(a.created_at);
        return 0;
      });
    const top = sorted.slice(0, Math.max(5, Math.ceil(sorted.length * 0.1)));
    return new Set(top.map((s) => s.id!).filter(Boolean));
  }, [filteredShots, pulseRecent]);

  const makes = filteredShots.filter((s) => s.success).length;
  const total = filteredShots.length;
  const percentage = total > 0 ? ((makes / total) * 100).toFixed(1) : "0.0";

  // Points per shot — the standard stand-in for "points per possession" when
  // only shot-level data is available (no play-by-play to link and-1 free
  // throws or offensive-rebound continuations back to the original shot).
  // 1.1+ is the widely-used baseline for "a shot worth running again";
  // pppBaseline lets a coach nudge that up or down to taste.
  const [pppBaseline, setPppBaseline] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(PPP_BASELINE_KEY);
      const n = saved ? Number(saved) : NaN;
      return Number.isFinite(n) && n > 0 ? n : 1.1;
    } catch {
      return 1.1;
    }
  });
  const updatePppBaseline = (v: number) => {
    setPppBaseline(v);
    try {
      localStorage.setItem(PPP_BASELINE_KEY, String(v));
    } catch {
      // remembering the preference is a convenience only
    }
  };

  const zoneStats = useMemo(() => {
    const totals: Record<string, { made: number; total: number; points: number }> = {};
    ZONES.forEach((z) => (totals[z.key] = { made: 0, total: 0, points: 0 }));
    projected.forEach((p) => {
      const z = totals[p.zone];
      if (!z) return;
      z.total += 1;
      if (p.shot.success) {
        z.made += 1;
        z.points += ZONE_POINTS[p.zone] ?? 2;
      }
    });
    return totals;
  }, [projected]);

  // Volume alongside efficiency: the zone panel answers "how good are these
  // shots", this answers "where do the shots actually come from", plus the
  // written read so a coach doesn't have to decode seven numbers.
  const distribution = useMemo(() => analyseDistribution(zoneStats, ZONES), [zoneStats]);

  const hasFilters =
    showPlayerFilter || showQuarterFilter || showTeamFilter || showResultFilter || showShotTypeFilter || showSubTypeFilter || showZoneFilter;

  if (loading) {
    return (
      <SwishLoader label="Loading shots" className="min-h-[260px]" />
    );
  }

  if (shots.length === 0) {
    return (
      <div className="p-8 md:p-12 text-center bg-gradient-to-br from-gray-50 to-gray-100 dark:from-neutral-800 dark:to-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-700">
        <Target className="w-16 h-16 text-gray-400 dark:text-gray-600 mx-auto mb-4" />
        <h3 className="text-xl font-semibold text-slate-800 dark:text-white mb-2">No Shot Data Available</h3>
        <p className="text-slate-600 dark:text-slate-400 max-w-md mx-auto">{emptyMessage}</p>
      </div>
    );
  }

  const formatSubType = (st: string) =>
    SUB_TYPE_LABELS[st] ??
    st.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).trim();

  const dotR = shareMode ? 5 : compact ? 4 : 5;

  // ── Share-mode: a clean, fixed-layout capture surface ──────────────────
  if (shareMode) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* Summary line */}
        <div
          style={{
            fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
            fontSize: 15,
            color: "#64748b",
            fontWeight: 500,
          }}
        >
          <span style={{ fontWeight: 700, color: "#ea580c" }}>{makes}/{total}</span> FG ({percentage}%)
        </div>

        {/* Court + zone stats side-by-side */}
        <div style={{ display: "flex", flexDirection: "row", gap: 28, alignItems: "flex-start" }}>
          {/* Court SVG */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <svg viewBox={`0 0 ${CW} ${CH}`} style={{ width: "100%", height: "auto", display: "block" }}>
              <defs>
                <filter id="shotGlowMadeSM" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="1.2" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <HalfCourt />
              {projected.map(({ shot, sx, sy, idx }) => {
                const fill = shot.success ? COLOR_MADE : COLOR_MISSED;
                return (
                  <g key={shot.id ?? idx} transform={`translate(${sx} ${sy}) rotate(45)`}>
                    <rect
                      x={-dotR} y={-dotR} width={dotR * 2} height={dotR * 2}
                      fill={fill}
                      opacity={shot.success ? 0.92 : 0.78}
                      stroke={shot.success ? MADE_STROKE : "transparent"}
                      strokeWidth={shot.success ? 0.4 : 0}
                      filter={shot.success ? "url(#shotGlowMadeSM)" : undefined}
                    />
                  </g>
                );
              })}
            </svg>
            {/* Legend */}
            <div style={{ display: "flex", justifyContent: "center", gap: 20, marginTop: 10, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: 12, color: "#64748b" }}>
              {[{ color: COLOR_MISSED, label: "Missed" }, { color: COLOR_MADE, label: "Made" }].map(({ color, label }) => (
                <div key={label} style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <span style={{ display: "inline-block", width: 10, height: 10, background: color, transform: "rotate(45deg)" }} />
                  {label}
                </div>
              ))}
            </div>
          </div>

          {/* Zone breakdown — single column */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 18, flexShrink: 0, width: 148, paddingTop: 8, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
            {ZONES.map((z) => {
              const s = zoneStats[z.key];
              const pps = s.total > 0 ? s.points / s.total : null;
              const pct = s.total > 0 ? (s.made / s.total) * 100 : null;
              const color =
                pps === null
                  ? "#94a3b8"
                  : pps >= pppBaseline
                  ? "#f97316"
                  : pps <= pppBaseline - 0.3
                  ? "#0284c7"
                  : "#334155";
              return (
                <div key={z.key} style={{ lineHeight: 1.2 }}>
                  <div style={{ fontWeight: 700, fontSize: 24, color, fontVariantNumeric: "tabular-nums" }}>
                    {pps === null ? "—" : pps.toFixed(2)}
                    {pps !== null && <span style={{ fontSize: 12, fontWeight: 600 }}> PPS</span>}
                  </div>
                  <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "#94a3b8", marginTop: 3 }}>
                    {z.label}
                    {s.total > 0 && (
                      <span style={{ color: "#cbd5e1", textTransform: "none", letterSpacing: 0 }}> · {s.made}-{s.total} ({pct!.toFixed(0)}%)</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {title && (
        <h3 className="ch-section-title flex items-baseline gap-2.5">
          <Target className="w-4 h-4 self-center text-[color:var(--ch-accent)]" />
          {title}
          {flat && (
            <span className="text-sm font-normal normal-case tracking-normal tabular-nums text-[color:var(--ch-text-2)]">
              {makes}-{total} FG ({percentage}%)
            </span>
          )}
        </h3>
      )}

      {hasFilters && (
        <div className={flat ? undefined : "bg-gray-50 dark:bg-neutral-800 rounded-lg p-3 md:p-4 border border-gray-200 dark:border-neutral-700"}>
          <div className="flex flex-col md:flex-row gap-3 md:gap-4 items-start md:items-center justify-between">
            <div className="shot-filter-row flex flex-wrap gap-2 md:gap-3 w-full md:w-auto">
              {showPlayerFilter && players.length > 0 && (
                <select
                  value={playerFilter}
                  data-active={playerFilter !== "all" || undefined}
                  onChange={choose("player", setPlayerFilter)}
                  className="shot-filter px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Players</option>
                  {players.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}

              {showQuarterFilter && (
                <select
                  value={quarterFilter}
                  data-active={quarterFilter !== "all" || undefined}
                  onChange={choose("quarter", setQuarterFilter)}
                  className="shot-filter px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Quarters</option>
                  <option value="1">Q1</option>
                  <option value="2">Q2</option>
                  <option value="3">Q3</option>
                  <option value="4">Q4</option>
                  {overtimePeriods.map((p) => (
                    <option key={p} value={p}>{`OT${p - 4}`}</option>
                  ))}
                </select>
              )}

              {showTeamFilter && (
                <select
                  value={teamFilter}
                  data-active={teamFilter !== "all" || undefined}
                  onChange={choose("team", setTeamFilter)}
                  className="shot-filter px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">Both Teams</option>
                  <option value="1">{teamNames?.home || "Home"}</option>
                  <option value="2">{teamNames?.away || "Away"}</option>
                </select>
              )}

              {showShotTypeFilter && (
                <select
                  value={shotTypeFilter}
                  data-active={shotTypeFilter !== "all" || undefined}
                  onChange={choose("shot_type", setShotTypeFilter)}
                  className="shot-filter shot-filter-type px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Shot Types</option>
                  <option value="2pt">2PT</option>
                  <option value="3pt">3PT</option>
                </select>
              )}

              {showZoneFilter && (
                <select
                  value={zoneFilter}
                  data-active={zoneFilter !== "all" || undefined}
                  onChange={choose("area", setZoneFilter)}
                  className="shot-filter shot-filter-zone px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Areas</option>
                  {ZONE_FILTER_OPTIONS.map((z) => (
                    <option key={z.value} value={z.value}>{z.label}</option>
                  ))}
                </select>
              )}

              {showSubTypeFilter && subTypes.length > 0 && (
                <select
                  value={subTypeFilter}
                  data-active={subTypeFilter !== "all" || undefined}
                  onChange={choose("sub_type", setSubTypeFilter)}
                  className="shot-filter px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Sub Types</option>
                  {subTypes.map((st) => (
                    <option key={st} value={st}>{formatSubType(st)}</option>
                  ))}
                </select>
              )}

              {showResultFilter && (
                <select
                  value={resultFilter}
                  data-active={resultFilter !== "all" || undefined}
                  onChange={choose("result", setResultFilter)}
                  className="shot-filter px-3 py-2 text-sm border border-gray-300 dark:border-neutral-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-white dark:bg-neutral-700 text-slate-800 dark:text-white"
                >
                  <option value="all">All Shots</option>
                  <option value="makes">Makes Only</option>
                  <option value="misses">Misses Only</option>
                </select>
              )}

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="shot-filter-reset px-3 py-2 text-sm font-medium rounded-lg text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-neutral-700 transition-colors"
                >
                  Reset{activeFilterCount > 1 ? ` (${activeFilterCount})` : ""}
                </button>
              )}
            </div>

            <div className="text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap font-medium">
              <span className="font-bold text-orange-600 dark:text-orange-400">{makes}/{total}</span>{" "}
              ({percentage}%)
            </div>
          </div>
        </div>
      )}

      {!hasFilters && (
        <div className="flex items-center justify-between px-1">
          <div className="text-sm text-slate-600 dark:text-slate-400 font-medium">
            <span className="font-bold text-orange-600 dark:text-orange-400">{makes}/{total}</span>{" "}
            ({percentage}%)
          </div>
        </div>
      )}

      <div className={flat ? undefined : "rounded-xl p-4 md:p-5 border bg-white border-slate-200 dark:bg-black dark:border-slate-700/50"}>
        {/* Header inside the panel */}
        {!flat && (
          <div className="flex items-baseline justify-between mb-3 md:mb-4">
            <div>
              <div className="text-slate-900 dark:text-white font-bold text-base md:text-lg leading-tight">Shot chart</div>
              <div className="text-slate-500 dark:text-slate-400 text-xs md:text-sm mt-0.5 tabular-nums">
                {makes}-{total} FG ({percentage}%)
              </div>
            </div>
          </div>
        )}

        <div className={`flex flex-col lg:flex-row gap-4 md:gap-6 ${flat ? "lg:justify-between" : ""}`}>
          {/* Court */}
          <div className={flat ? "w-full min-w-0 lg:max-w-[580px]" : "flex-1 min-w-0"}>
            <div className={`${flat ? "" : "mx-auto"} relative`} style={{ maxWidth: flat ? undefined : compact ? 420 : 560 }}>
              <svg viewBox={`0 0 ${CW} ${CH}`} className="w-full h-auto">
                <defs>
                  <filter id="shotGlowMade" x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation="1.2" result="b" />
                    <feMerge>
                      <feMergeNode in="b" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                <HalfCourt />

                {projected.map(({ shot, sx, sy, idx }) => {
                  const isRecent = pulseRecent && shot.id != null && recentIds.has(shot.id);
                  const fill = shot.success ? COLOR_MADE : COLOR_MISSED;
                  const r = dotR;

                  return (
                    <g
                      key={shot.id ?? idx}
                      transform={`translate(${sx} ${sy}) rotate(45)`}
                      style={{
                        animation: `shotFadeIn 0.4s ease-out ${Math.min(idx * 0.006, 1.4)}s both`,
                        cursor: "pointer",
                      }}
                      onMouseEnter={() => setHovered({ shot, sx, sy })}
                      onMouseLeave={() => setHovered((h) => (h?.shot === shot ? null : h))}
                      onClick={() => setHovered({ shot, sx, sy })}
                    >
                      {isRecent && (
                        <rect
                          x={-r - 3}
                          y={-r - 3}
                          width={(r + 3) * 2}
                          height={(r + 3) * 2}
                          fill="none"
                          stroke={fill}
                          strokeWidth="1.5"
                          opacity="0.55"
                          className="shot-pulse"
                        />
                      )}
                      <rect
                        x={-r}
                        y={-r}
                        width={r * 2}
                        height={r * 2}
                        fill={fill}
                        opacity={shot.success ? 0.92 : 0.78}
                        stroke={shot.success ? MADE_STROKE : "transparent"}
                        strokeWidth={shot.success ? 0.4 : 0}
                        filter={shot.success ? "url(#shotGlowMade)" : undefined}
                        className="shot-dot"
                      >
                        <title>
                          {[
                            shot.player_name,
                            shot.success ? "Made" : "Missed",
                            shot.shot_type?.toUpperCase(),
                            shot.sub_type ? formatSubType(shot.sub_type) : null,
                          ]
                            .filter(Boolean)
                            .join(" - ")}
                        </title>
                      </rect>
                    </g>
                  );
                })}
              </svg>

              {/* Hover/tap tooltip — player, make/miss, shot type, positioned
                  over the dot using the same viewBox-fraction coordinates
                  the SVG itself uses, so it tracks correctly at any render size. */}
              {hovered && (
                <div
                  className="absolute z-10 pointer-events-none bg-white dark:bg-neutral-900 border border-gray-200 dark:border-neutral-700 rounded-md shadow-lg px-2.5 py-1.5 text-xs leading-snug whitespace-nowrap"
                  style={{
                    left: `${(hovered.sx / CW) * 100}%`,
                    top: `${(hovered.sy / CH) * 100}%`,
                    transform: "translate(-50%, -130%)",
                  }}
                >
                  <div className="font-semibold text-slate-800 dark:text-white">
                    {hovered.shot.player_name || "Unknown player"}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    <span className={hovered.shot.success ? "text-orange-500 dark:text-orange-400 font-medium" : "text-sky-600 dark:text-sky-400 font-medium"}>
                      {hovered.shot.success ? "Made" : "Missed"}
                    </span>
                    {hovered.shot.shot_type && <> · {hovered.shot.shot_type.toUpperCase()}</>}
                    {hovered.shot.sub_type && <> · {formatSubType(hovered.shot.sub_type)}</>}
                  </div>
                </div>
              )}

              {/* Legend */}
              <div className="flex items-center justify-center gap-4 md:gap-6 mt-3 text-[11px] md:text-xs">
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5"
                    style={{ background: COLOR_MISSED, transform: "rotate(45deg)" }}
                  />
                  <span className="text-slate-600 dark:text-slate-300">Missed</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5"
                    style={{ background: COLOR_AVG, transform: "rotate(45deg)" }}
                  />
                  <span className="text-slate-600 dark:text-slate-300">Avg</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5"
                    style={{ background: COLOR_MADE, transform: "rotate(45deg)" }}
                  />
                  <span className="text-slate-600 dark:text-slate-300">Made</span>
                </div>
              </div>
            </div>
          </div>

          {/* Zone breakdown */}
          <div className={`${flat ? "lg:w-56" : "lg:w-48"} flex-shrink-0`}>
            {!shareMode && (
              <div className="mb-3 pb-3 border-b border-gray-200 dark:border-neutral-700">
                <label className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  <span>Good-shot baseline</span>
                  <span className="tabular-nums text-slate-700 dark:text-slate-200">{pppBaseline.toFixed(2)} PPS</span>
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={1.5}
                  step={0.05}
                  value={pppBaseline}
                  onChange={(e) => updatePppBaseline(Number(e.target.value))}
                  className="w-full accent-orange-500"
                  aria-label="Points-per-shot baseline"
                />
              </div>
            )}
            <div className="grid grid-cols-2 lg:grid-cols-1 gap-x-4 gap-y-3 lg:gap-y-4">
              {ZONES.map((z) => {
                const s = zoneStats[z.key];
                const pps = s.total > 0 ? s.points / s.total : null;
                const pct = s.total > 0 ? (s.made / s.total) * 100 : null;
                const color =
                  pps === null
                    ? "text-slate-400 dark:text-slate-500"
                    : pps >= pppBaseline
                    ? "text-orange-500 dark:text-orange-400"
                    : pps <= pppBaseline - 0.3
                    ? "text-sky-600 dark:text-sky-400"
                    : "text-slate-700 dark:text-slate-200";
                return (
                  <div key={z.key} className="leading-tight">
                    <div className={`font-bold tabular-nums text-xl md:text-2xl ${color}`}>
                      {pps === null ? "—" : pps.toFixed(2)}
                      {pps !== null && <span className="text-xs md:text-sm font-semibold"> PPS</span>}
                    </div>
                    <div className="text-[10px] md:text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 mt-0.5">
                      {z.label}
                      {s.total > 0 && (
                        <span className="text-slate-400 dark:text-slate-500 normal-case tracking-normal"> · {s.made}-{s.total} ({pct!.toFixed(0)}%)</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Distribution + written read. Hidden in shareMode, which is a fixed
          capture surface with no room for prose. */}
      {!shareMode && distribution.totalAttempts > 0 && (
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-neutral-700">
          <h4 className="text-sm font-semibold text-slate-800 dark:text-white mb-1">Shot distribution</h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Where these {distribution.totalAttempts} shots were taken from, and how they went in.
          </p>

          <div className="flex h-3 rounded-full overflow-hidden bg-gray-200 dark:bg-neutral-700">
            {distribution.groups
              .filter((g) => g.attempts > 0)
              .map((g) => (
                <div
                  key={g.key}
                  style={{ width: `${g.share}%`, backgroundColor: g.color }}
                  title={`${g.label}: ${g.attempts} attempts (${Math.round(g.share)}%)`}
                />
              ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 mb-4">
            {distribution.groups
              .filter((g) => g.attempts > 0)
              .map((g) => (
                <div key={g.key} className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: g.color }} />
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    {g.label}{" "}
                    <span className="font-semibold tabular-nums">{Math.round(g.share)}%</span>
                    {g.fgPct != null && (
                      <span className="text-slate-400 dark:text-slate-500"> · {g.fgPct.toFixed(0)}%</span>
                    )}
                  </span>
                </div>
              ))}
          </div>

          {/* Per-area share, so the busiest spots are visible at a glance. */}
          <div className="space-y-1.5 mb-4">
            {distribution.zones
              .filter((z) => z.attempts > 0)
              .sort((a, b) => b.attempts - a.attempts)
              .map((z) => {
                const isBest = distribution.bestZone?.key === z.key;
                const isWorst = distribution.weakestZone?.key === z.key;
                return (
                  <div key={z.key} className="flex items-center gap-2 text-[11px]">
                    <span className="w-28 md:w-32 shrink-0 text-slate-600 dark:text-slate-400 truncate">
                      {z.label}
                      {isBest && <span className="ml-1 text-orange-500 dark:text-orange-400 font-semibold">best</span>}
                      {isWorst && <span className="ml-1 text-sky-600 dark:text-sky-400 font-semibold">coldest</span>}
                    </span>
                    <div className="flex-1 h-1.5 rounded-full bg-gray-200 dark:bg-neutral-700 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${z.share}%`,
                          backgroundColor: isBest ? "#f59e3b" : isWorst ? "#5b9fbf" : "#94a3b8",
                        }}
                      />
                    </div>
                    <span className="w-24 shrink-0 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {z.made}/{z.attempts}
                      {z.fgPct != null && ` · ${z.fgPct.toFixed(0)}%`}
                    </span>
                  </div>
                );
              })}
          </div>

          {distribution.explanation.length > 0 && (
            <div className={flat ? undefined : "bg-gray-50 dark:bg-neutral-800/60 rounded-lg border border-gray-200 dark:border-neutral-700 p-3"}>
              <h5 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
                What this shows
              </h5>
              <ul className="space-y-1">
                {distribution.explanation.map((line, i) => (
                  <li key={i} className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <style>{`
        @keyframes shotFadeIn {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes shotPulse {
          0%, 100% { opacity: 0.55; }
          50% { opacity: 0.15; }
        }
        .shot-pulse {
          animation: shotPulse 2s ease-in-out infinite;
          transform-box: fill-box;
          transform-origin: center;
        }
      `}</style>
    </div>
  );
}
