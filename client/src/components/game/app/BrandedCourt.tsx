import { useEffect, useId, useMemo, useState } from "react";
import { TeamLogo } from "@/components/TeamLogo";
import type { ShotData } from "@/components/ShotChart";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { logoWithoutWhiteBackdrop } from "@/lib/logoKnockout";
import { normalizeHex } from "@/lib/colorContrast";
import {
  BASKET_CY, BB_HALF, BB_Y, CORNER_END_Y, CORNER_LINE_X_L, FT_RADIUS, PAINT_BOT, PAINT_W, RA_R, RIM_R, TP_R,
} from "@shared/shotZones";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's game shot chart: the whole floor, dressed as the home team's
 * court. Paint and apron in their colour, their logo at centre court, home
 * shots at the left basket and away shots at the right, like a broadcast.
 *
 * Shots arrive as x,y in 0-100 across the full court with the baskets near
 * x=5 and x=95. Teams change ends at half time, so each side's shots are
 * turned through 180° onto its own half when they were taken at the other
 * basket (a turn, not a flip, keeps a left-corner three in the left corner).
 */

const L = 940; // court length, the half-court drawing's 470 twice
const W = 500; // court width
const APRON = 22;
const MID_Y = W / 2;
const CENTRE_R = FT_RADIUS; // the centre circle is the free-throw circle's size
const LOGO = 168;
const DOT_R = 11;

function rgbDistance(a: string, b: string) {
  const pa = parseInt(normalizeHex(a).slice(1), 16);
  const pb = parseInt(normalizeHex(b).slice(1), 16);
  const dr = ((pa >> 16) & 0xff) - ((pb >> 16) & 0xff);
  const dg = ((pa >> 8) & 0xff) - ((pb >> 8) & 0xff);
  const db = (pa & 0xff) - (pb & 0xff);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** One end's markings, drawn for the left basket; the right end is its mirror. */
function CourtEnd({ paint, line, mirror }: { paint: string; line: string; mirror?: boolean }) {
  const bx = BASKET_CY; // the basket's distance from the baseline
  const paintTop = MID_Y - PAINT_W / 2;
  const lw = 3;
  return (
    <g transform={mirror ? `translate(${L} 0) scale(-1 1)` : undefined}>
      <rect x={0} y={paintTop} width={PAINT_BOT} height={PAINT_W} fill={paint} stroke={line} strokeWidth={lw} />
      {/* Free-throw circle: solid towards half court, dashed inside the key. */}
      <path d={`M ${PAINT_BOT} ${MID_Y - FT_RADIUS} A ${FT_RADIUS} ${FT_RADIUS} 0 0 1 ${PAINT_BOT} ${MID_Y + FT_RADIUS}`} fill="none" stroke={line} strokeWidth={lw} />
      <path d={`M ${PAINT_BOT} ${MID_Y - FT_RADIUS} A ${FT_RADIUS} ${FT_RADIUS} 0 0 0 ${PAINT_BOT} ${MID_Y + FT_RADIUS}`} fill="none" stroke={line} strokeWidth={lw} strokeDasharray="9 9" opacity={0.7} />
      {/* Three-point line: straight in the corners, then the arc. */}
      <line x1={0} y1={CORNER_LINE_X_L} x2={CORNER_END_Y} y2={CORNER_LINE_X_L} stroke={line} strokeWidth={lw} />
      <line x1={0} y1={W - CORNER_LINE_X_L} x2={CORNER_END_Y} y2={W - CORNER_LINE_X_L} stroke={line} strokeWidth={lw} />
      <path d={`M ${CORNER_END_Y} ${CORNER_LINE_X_L} A ${TP_R} ${TP_R} 0 0 1 ${CORNER_END_Y} ${W - CORNER_LINE_X_L}`} fill="none" stroke={line} strokeWidth={lw} />
      {/* Restricted area, backboard and rim. */}
      <path d={`M ${bx} ${MID_Y - RA_R} A ${RA_R} ${RA_R} 0 0 1 ${bx} ${MID_Y + RA_R}`} fill="none" stroke={line} strokeWidth={lw} />
      <line x1={BB_Y} y1={MID_Y - BB_HALF} x2={BB_Y} y2={MID_Y + BB_HALF} stroke={line} strokeWidth={lw + 1.5} />
      <circle cx={bx} cy={MID_Y} r={RIM_R + 1} fill="none" stroke="#f97316" strokeWidth={3.5} />
    </g>
  );
}

type Period = "all" | number;

export default function BrandedCourt({
  shots, loading, homeTeam, awayTeam, leagueId, homeFill, awayFill,
}: {
  shots: ShotData[];
  loading?: boolean;
  homeTeam: string;
  awayTeam: string;
  leagueId?: string | null;
  /** The banner's team colours: strong enough for white lines and rings on them. */
  homeFill: string;
  awayFill: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [period, setPeriod] = useState<Period>("all");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLogoUrl(null);
    if (!homeTeam || !leagueId) return;
    // On the floor a logo's white backdrop would show as a white patch, so it's taken out.
    void getTeamLogoCached({ leagueId, teamName: homeTeam })
      .then((u) => (u ? logoWithoutWhiteBackdrop(u) : null))
      .then((u) => { if (!cancelled) setLogoUrl(u); });
    return () => { cancelled = true; };
  }, [homeTeam, leagueId]);

  // Two sides in near enough the same colour can't be told apart on the floor:
  // the away side then goes dark.
  const awayDot = rgbDistance(homeFill, awayFill) < 80 ? "#1f2937" : awayFill;
  const paint = `color-mix(in srgb, ${homeFill} 82%, #000)`;

  const periods = useMemo(() => {
    const set = new Set<number>();
    for (const s of shots) if (s.period) set.add(Math.min(s.period, 5));
    return Array.from(set).sort((a, b) => a - b);
  }, [shots]);
  useEffect(() => {
    if (period !== "all" && !periods.includes(period)) setPeriod("all");
  }, [period, periods]);

  const placed = useMemo(() => {
    return shots
      .filter((s) => (s.team_no === 1 || s.team_no === 2) && (period === "all" || Math.min(s.period ?? 0, 5) === period))
      .map((s) => {
        const home = s.team_no === 1;
        // Home attacks the left basket on this drawing, away the right.
        const wrongEnd = home ? s.x > 50 : s.x < 50;
        const x = wrongEnd ? 100 - s.x : s.x;
        const y = wrongEnd ? 100 - s.y : s.y;
        return { key: `${s.id ?? s.action_number ?? `${s.x},${s.y}`}-${s.team_no}`, home, made: !!s.success, cx: (x / 100) * L, cy: (y / 100) * W };
      })
      // Misses first, so a make is never hidden under one.
      .sort((a, b) => Number(a.made) - Number(b.made));
  }, [shots, period]);

  const tally = (home: boolean) => {
    const side = placed.filter((s) => s.home === home);
    const made = side.filter((s) => s.made).length;
    return { made, att: side.length, pct: side.length ? Math.round((made / side.length) * 100) : null };
  };
  const homeTally = tally(true);
  const awayTally = tally(false);

  if (!loading && shots.length === 0) return null;

  return (
    <section className="min-w-0" data-testid="branded-court">
      <h3 className="ch-section-title mb-3">Shot chart</h3>
      <div className="relative">
        <svg
          viewBox={`${-APRON} ${-APRON} ${L + APRON * 2} ${W + APRON * 2}`}
          className="block h-auto w-full rounded-[10px]"
          role="img"
          aria-label={`Shot chart: ${homeTeam} at the left basket, ${awayTeam} at the right`}
        >
          <defs>
            <pattern id={`planks-${uid}`} width={L} height={42} patternUnits="userSpaceOnUse">
              <rect width={L} height={14} fill="#e8c697" />
              <rect y={14} width={L} height={14} fill="#e2bd8b" />
              <rect y={28} width={L} height={14} fill="#ebcca2" />
              <path d={`M 0 14 H ${L} M 0 28 H ${L} M 0 42 H ${L}`} stroke="rgba(120,72,24,0.10)" strokeWidth={1} />
            </pattern>
            <linearGradient id={`sheen-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
              <stop offset="1" stopColor="#5b3510" stopOpacity="0.12" />
            </linearGradient>
          </defs>

          {/* The floor dims a little in dark mode; the logo and the shots don't. */}
          <g className="dark:[filter:brightness(0.8)_saturate(0.95)]">
            <rect x={-APRON} y={-APRON} width={L + APRON * 2} height={W + APRON * 2} fill={homeFill} />
            <rect x={0} y={0} width={L} height={W} fill={`url(#planks-${uid})`} />
            <rect x={0} y={0} width={L} height={W} fill={`url(#sheen-${uid})`} />
            <rect x={0} y={0} width={L} height={W} fill="none" stroke="#fff" strokeWidth={4} />
            <line x1={L / 2} y1={0} x2={L / 2} y2={W} stroke="#fff" strokeWidth={3} />
            <circle cx={L / 2} cy={MID_Y} r={CENTRE_R} fill="none" stroke="#fff" strokeWidth={3} />
            <CourtEnd paint={paint} line="#fff" />
            <CourtEnd paint={paint} line="#fff" mirror />
          </g>

          {logoUrl && (
            <image
              href={logoUrl}
              x={L / 2 - LOGO / 2}
              y={MID_Y - LOGO / 2}
              width={LOGO}
              height={LOGO}
              preserveAspectRatio="xMidYMid meet"
              onError={() => setLogoUrl(null)}
            />
          )}

          {placed.map((s) => {
            const color = s.home ? homeFill : awayDot;
            return s.made ? (
              <circle key={s.key} cx={s.cx} cy={s.cy} r={DOT_R} fill={color} stroke="#fff" strokeWidth={3} />
            ) : (
              <circle key={s.key} cx={s.cx} cy={s.cy} r={DOT_R - 1} fill="rgba(255,255,255,0.92)" stroke={color} strokeWidth={4} />
            );
          })}
        </svg>
        {loading && shots.length === 0 && <SwishLoader label="Loading shots" className="absolute inset-0 rounded-[10px] bg-[color:var(--ch-surface-2)]" />}
      </div>

      {/* Each side's shooting under its own end. */}
      <div className="mt-3 grid grid-cols-2 gap-4">
        {[
          { team: homeTeam, t: homeTally, color: homeFill, align: "items-start text-left" },
          { team: awayTeam, t: awayTally, color: awayDot, align: "items-end text-right" },
        ].map(({ team, t, color, align }) => (
          <div key={team} className={`flex min-w-0 flex-col gap-1.5 ${align}`}>
            <div className={`flex items-center gap-2 ${align.startsWith("items-end") ? "flex-row-reverse" : ""}`}>
              {leagueId && <TeamLogo teamName={team} leagueId={leagueId} size="xs" />}
              <span className="ch-num text-[15px] font-semibold text-[color:var(--ch-text)]">
                {t.made} of {t.att}
              </span>
              {t.pct != null && <span className="ch-num text-[13px] text-[color:var(--ch-text-2)]">{t.pct}%</span>}
            </div>
            <div className={`flex items-center gap-3 text-[12px] text-[color:var(--ch-text-2)] ${align.startsWith("items-end") ? "flex-row-reverse" : ""}`}>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full ring-2 ring-white dark:ring-white/80" style={{ background: color }} aria-hidden="true" />
                Made
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full bg-white" style={{ boxShadow: `inset 0 0 0 2.5px ${color}` }} aria-hidden="true" />
                Missed
              </span>
            </div>
          </div>
        ))}
      </div>

      {periods.length > 1 && (
        <div className="mt-4 flex gap-1" role="group" aria-label="Quarter">
          {(["all", ...periods] as Period[]).map((p) => (
            <button
              key={String(p)}
              type="button"
              onClick={() => setPeriod(p)}
              aria-pressed={period === p}
              className={`flex-1 rounded-full py-1.5 text-[13px] font-semibold transition-colors ${
                period === p
                  ? "bg-[color:var(--ch-text)] text-[color:var(--ch-bg)]"
                  : "text-[color:var(--ch-text-2)] ring-1 ring-inset ring-[color:var(--ch-border-strong)]"
              }`}
            >
              {p === "all" ? "All" : p === 5 ? "OT" : `Q${p}`}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
