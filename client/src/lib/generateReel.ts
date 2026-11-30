/**
 * Reels: a short video drawn on a canvas one moment at a time. It opens on the maker's hook,
 * builds a league chart (every team's crest by two numbers from the topic), reveals a
 * spotlight team, then moves through scenes about that team. The topics and their numbers
 * come from shared/reelGames.ts; this file only draws them.
 *
 * The finished chart doubles as the still card (4:5 post). The reel is 9:16 with the
 * backdrop filling the whole frame and the content set a little above centre, clear of a
 * reel's caption and buttons.
 */

import swishLogoSrc from "@/assets/Swish Assistant Logo.png";
import type { WeeklyCardBrand } from "@/types/weeklyAwards";
import type { CompareBlock, GameRow, ReelChart, ReelScene, ReelTeam } from "@shared/reelGames";
import { spreadPoints, tickValues } from "@/lib/landscapeLayout";
import {
  INK,
  cleanTeamLabel,
  drawBackdrop,
  drawCrest,
  drawHeader,
  drawSpaced,
  drawVignette,
  fitLines,
  spacedWidth,
  themeFor,
  type CardStyle,
  type Theme,
} from "@/lib/cardStyle";
import { CARD_H, CARD_W, capHeight, drawFooter, drawTextTop, ensureDisplayFont, fetchImg, initialsOf, withAlpha, type TextOpts } from "@/lib/generateWeeklyCards";

export type ReelFormat = "post" | "reel";

export const FORMAT_SIZE: Record<ReelFormat, { w: number; h: number }> = {
  post: { w: CARD_W, h: CARD_H },
  reel: { w: CARD_W, h: 1920 },
};

export type ReelOptions = {
  style?: CardStyle;
  title: string;
  banner: string;
  brand: WeeklyCardBrand;
  chart: ReelChart;
  teams: ReelTeam[];
  /** Each team's club logo, in the same order as `teams`. */
  teamLogoUrls?: (string | null)[];
  spotlightId?: string | null;
  /** Shows the spotlight team as a "?" until it is revealed. */
  mystery?: boolean;
  /** Shades the top row of a count chart. */
  showBand?: boolean;
  /** Stretches (above 1) or squeezes the animation, to fit a voiceover. */
  pace?: number;
  /** Opening line, full screen, before the chart; animation only. */
  hook?: string;
  /** The spotlight team's scenes, in order, after the chart. */
  scenes?: ReelScene[];
};

const PLOT_L = 150;
const PLOT_R = 1000;
const PLOT_T = 300;
const PLOT_B = 1040;
/** Seconds two scenes overlap as one fades into the next. */
const CROSSFADE = 0.6;
const WORST_RED = "#ff8f7d";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (p: number) => 1 - Math.pow(1 - clamp01(p), 3);
const easeInOut = (p: number) => {
  const x = clamp01(p);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
/** Overshoots a touch before settling, for things popping in. */
const easeBack = (p: number) => {
  const x = clamp01(p);
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};

function crestRadius(count: number): number {
  if (count <= 10) return 42;
  if (count <= 14) return 38;
  if (count <= 20) return 34;
  return 30;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawPill(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, fill: string, o: TextOpts, scale = 1) {
  const w = spacedWidth(ctx, text, 1.5, o) - 1.5 + 28;
  const h = 38;
  const x = Math.max(PLOT_L + 8, Math.min(PLOT_R - 8 - w, cx - w / 2));
  ctx.save();
  ctx.translate(x + w / 2, cy);
  ctx.scale(scale, scale);
  roundedRect(ctx, -w / 2, -h / 2, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  drawSpaced(ctx, text, 0, -capHeight(ctx, o) / 2, 1.5, { ...o, align: "center" });
  ctx.restore();
}

// ── scenes after the chart ───────────────────────────────────────────────────

const SL = 90;
const SR = 1000;
const ST = 290;
const SB = 1060;

/** "2026-10-10T19:00:00" → "10 Oct"; matchtime is UK wall-clock, read as written. */
const shortDate = (iso: string | null) => {
  const m = iso && /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "";
  return `${Number(m[3])} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1]}`;
};

/**
 * Seconds between one item and the next within a scene: room to say a line over each.
 * Each movement itself stays quick; only the gaps between them are long.
 */
const STEP = { game: 3.4, block: 4.2, blockRow: 1.4, mix: 2.2, quarter: 2.4, ranked: 2.0 };
/** Seconds a finished scene stays up before the next one fades in. */
const SCENE_HOLD = 3.2;

/** How long a scene runs at normal pace, before its hold. */
function sceneLength(s: ReelScene): number {
  if (s.kind === "games") return 2.6 + Math.min(5, s.rows.length) * STEP.game;
  if (s.kind === "compare") return 1.5 + s.blocks.length * STEP.block;
  if (s.kind === "mix") return 2 + s.rows.length * STEP.mix;
  if (s.kind === "quarters") return 2 + s.rows.length * STEP.quarter;
  return 2 + s.rows.length * STEP.ranked;
}

function drawGames(ctx: CanvasRenderingContext2D, rows: GameRow[], theme: Theme, t: number, pace: number) {
  const games = rows.slice(0, 5);
  if (games.length === 0) return;
  const gap = 26;
  const headH = 40;
  const rowH = Math.min(250, (SB - ST - gap * (games.length - 1) - 40) / games.length);
  const maxAbs = Math.max(8, ...games.flatMap((g) => g.flow.map(([, m]) => Math.abs(m))));
  const longest = Math.max(40, ...games.map((g) => g.length));
  const toX = (min: number) => SL + (min / longest) * (SR - SL);

  games.forEach((g, n) => {
    const start = (0.4 + n * STEP.game) * pace;
    const appear = easeOut((t - start) / (0.5 * pace));
    if (appear <= 0) return;
    const top = ST + n * (rowH + gap);
    const chartTop = top + headH;
    const chartH = rowH - headH;
    const zero = chartTop + chartH / 2;
    const toY = (m: number) => zero - (m / maxAbs) * (chartH / 2);

    ctx.save();
    ctx.globalAlpha = appear;
    const head: TextOpts = { size: 23, weight: 600, alpha: 0.85 };
    const vs = `VS ${cleanTeamLabel(g.opponent).toUpperCase()}`;
    drawSpaced(ctx, vs, SL, top + 4, 1.5, head);
    const date = shortDate(g.date);
    if (date) drawSpaced(ctx, date.toUpperCase(), SL + spacedWidth(ctx, vs, 1.5, head) + 14, top + 4, 1.5, { ...head, alpha: 0.45 });
    drawSpaced(ctx, g.result, SR, top + 4, 1.5, { ...head, alpha: 1, color: g.won ? theme.accent : WORST_RED, align: "right" });

    ctx.fillStyle = "rgba(255,255,255,0.07)";
    for (let q = 10; q < longest; q += 10) ctx.fillRect(Math.round(toX(q)), chartTop, 1.5, chartH);
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    ctx.fillRect(SL, Math.round(zero), SR - SL, 1.5);

    const draw = easeOut((t - start - 0.2 * pace) / (1.5 * pace));
    const upTo = g.length * draw;

    if (g.window && upTo > g.window[0]) {
      const x0 = toX(g.window[0]);
      const x1 = toX(Math.min(upTo, g.window[1]));
      ctx.fillStyle = withAlpha(theme.accent, 0.14);
      ctx.fillRect(x0, chartTop, x1 - x0, chartH);
    }

    // Steps, not slopes: the margin holds until the next score.
    const pts: [number, number][] = [];
    for (let i = 0; i < g.flow.length; i += 1) {
      const [m0, v] = g.flow[i];
      if (m0 > upTo) {
        if (i > 0) pts.push([upTo, g.flow[i - 1][1]]);
        break;
      }
      if (i > 0) pts.push([m0, g.flow[i - 1][1]]);
      pts.push([m0, v]);
      if (i === g.flow.length - 1) pts.push([upTo, v]);
    }
    if (pts.length > 1) {
      const path = new Path2D();
      path.moveTo(toX(pts[0][0]), zero);
      pts.forEach(([m, v]) => path.lineTo(toX(m), toY(v)));
      path.lineTo(toX(pts[pts.length - 1][0]), zero);
      path.closePath();
      ctx.save();
      ctx.beginPath();
      ctx.rect(SL, chartTop - 4, SR - SL, zero - chartTop + 4);
      ctx.clip();
      ctx.fillStyle = withAlpha(theme.accent, 0.42);
      ctx.fill(path);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(SL, zero, SR - SL, chartH / 2 + 4);
      ctx.clip();
      ctx.fillStyle = withAlpha(WORST_RED, 0.38);
      ctx.fill(path);
      ctx.restore();
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach(([m, v], i) => (i ? ctx.lineTo(toX(m), toY(v)) : ctx.moveTo(toX(m), toY(v))));
      ctx.stroke();
    }

    for (const mk of g.markers) {
      if (upTo < mk.t) continue;
      const pop = easeOut((upTo - mk.t) / 2);
      const colour = mk.tone === "good" ? theme.accent : WORST_RED;
      const x = toX(mk.t);
      const y = mk.onZero ? zero : toY(mk.m);
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, 7 * pop, 0, Math.PI * 2);
      ctx.fill();
      const o: TextOpts = { size: mk.onZero ? 18 : 19, weight: 700, color: colour, alpha: pop };
      const w = spacedWidth(ctx, mk.label, 1, o);
      if (mk.onZero) {
        // Opposite the game's high or low point, so the two labels never meet.
        const peakAbove = g.markers.some((other) => !other.onZero && other.m > 0);
        const ly = peakAbove ? chartTop + chartH - capHeight(ctx, o) - 2 : chartTop + 2;
        drawSpaced(ctx, mk.label, Math.min(SR - w, Math.max(SL, x - w / 2)), ly, 1, o);
      } else {
        const below = mk.m < 0;
        const ly = below ? Math.min(y + 10, chartTop + chartH - capHeight(ctx, o) - 2) : Math.max(chartTop + 2, y - 10 - capHeight(ctx, o));
        drawSpaced(ctx, mk.label, Math.min(SR - w, Math.max(SL, x + 12)), ly, 1, o);
      }
    }
    ctx.restore();
  });

  const q = easeOut((t - 0.4 * pace) / (0.6 * pace));
  if (q > 0) {
    const y = ST + games.length * (rowH + gap) - gap + 14;
    const o: TextOpts = { size: 18, weight: 600, alpha: 0.45 * q, align: "center" };
    for (let n = 0; n < 4; n += 1) drawTextTop(ctx, `Q${n + 1}`, toX(n * 10 + 5), y, o);
    for (let n = 0; 40 + n * 5 < longest - 0.5; n += 1) drawTextTop(ctx, n ? `OT${n + 1}` : "OT", toX(42.5 + n * 5), y, o);
  }
}

const fmtValue = (v: number, unit?: "pct") => `${v.toFixed(1)}${unit === "pct" ? "%" : ""}`;

function drawCompare(ctx: CanvasRenderingContext2D, blocks: CompareBlock[], note: string | undefined, theme: Theme, t: number, pace: number) {
  // Fewer blocks get bigger type; four still fit above the footer.
  const k =
    blocks.length <= 2
      ? { title: 26, titleGap: 56, num: 84, lab: 22, rowGap: 52, bar: 14, blockGap: 30 }
      : blocks.length === 3
        ? { title: 23, titleGap: 46, num: 54, lab: 19, rowGap: 38, bar: 10, blockGap: 18 }
        : { title: 21, titleGap: 40, num: 44, lab: 18, rowGap: 30, bar: 8, blockGap: 14 };
  const max = Math.max(1, ...blocks.flatMap((b) => b.rows.map((r) => r.value))) * 1.08;
  let y = ST + 10;
  blocks.forEach((b, n) => {
    const at = (0.3 + n * STEP.block) * pace;
    const a = easeOut((t - at) / (0.5 * pace));
    if (a <= 0) return;
    drawSpaced(ctx, b.title, SL, y, 3, { size: k.title, weight: 700, alpha: 0.9 * a });
    y += k.titleGap;
    const bMax = b.unit === "pct" ? 100 : max;
    b.rows.forEach((r, i) => {
      const p = (t - at - (0.4 + i * STEP.blockRow) * pace) / (1.2 * pace);
      const colour = r.highlight ? theme.accent : "rgba(255,255,255,0.72)";
      const num: TextOpts = { size: k.num, weight: 700, color: r.highlight ? theme.accent : "#ffffff", alpha: clamp01(p * 3) };
      const cap = capHeight(ctx, num);
      if (p > 0) {
        drawTextTop(ctx, fmtValue(r.value * easeOut(p), b.unit), SL, y, num);
        const lab: TextOpts = { size: k.lab, weight: 600, alpha: 0.75 * clamp01(p * 3), align: "right" };
        drawSpaced(ctx, r.label, SR, y + cap - capHeight(ctx, lab), 2, lab);
        const barY = y + cap + 14;
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(SL, barY, SR - SL, k.bar);
        ctx.fillStyle = colour;
        ctx.fillRect(SL, barY, (SR - SL) * (r.value / bMax) * easeOut(p), k.bar);
      }
      y += cap + k.rowGap;
    });
    y += k.blockGap;
  });
  const done = (0.3 + blocks.length * STEP.block) * pace;
  const nIn = easeOut((t - done) / (0.6 * pace));
  if (note && nIn > 0) drawSpaced(ctx, note.toUpperCase(), SL, Math.min(SB - 20, y + 4), 1.5, { size: 18, weight: 600, alpha: 0.5 * nIn });
}

function drawMix(ctx: CanvasRenderingContext2D, s: Extract<ReelScene, { kind: "mix" }>, theme: Theme, t: number, pace: number) {
  if (s.rows.length === 0) return;
  const a = easeOut((t - 0.3 * pace) / (0.5 * pace));
  drawSpaced(ctx, s.title, SL, ST + 10, 3, { size: 26, weight: 700, alpha: 0.9 * a });
  const key: TextOpts = { size: 19, weight: 600, alpha: 0.75 * a };
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = theme.accent;
  ctx.fillRect(SL, ST + 62, 22, 14);
  drawSpaced(ctx, s.legend[0], SL + 32, ST + 62, 1.5, key);
  const second = SL + 32 + spacedWidth(ctx, s.legend[0], 1.5, key) + 40;
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(second, ST + 62, 22, 14);
  drawSpaced(ctx, s.legend[1], second + 32, ST + 62, 1.5, key);
  ctx.restore();

  const max = Math.max(...s.rows.flatMap((r) => [r.a, r.b])) * 1.05;
  const rowH = Math.min(150, (SB - ST - 130) / s.rows.length);
  const barW = SR - SL - 110;
  s.rows.forEach((r, n) => {
    const p = (t - (1 + n * STEP.mix) * pace) / (0.9 * pace);
    if (p <= 0) return;
    const y = ST + 120 + n * rowH;
    drawSpaced(ctx, r.label, SL, y, 2, { size: 22, weight: 700, alpha: 0.9 * clamp01(p * 3) });
    const grow = easeOut(p);
    const bar = (yy: number, v: number, lit: boolean, h: number) => {
      ctx.fillStyle = lit ? theme.accent : "rgba(255,255,255,0.45)";
      ctx.fillRect(SL, yy, barW * (v / max) * grow, h);
      const size = Math.round(Math.min(20, Math.max(14, rowH * 0.17)));
      drawTextTop(ctx, `${Math.round(v)}%`, SL + barW * (v / max) * grow + 12, yy + h / 2 - capHeight(ctx, { size, weight: 700 }) / 2, {
        size,
        weight: 700,
        alpha: clamp01(p * 2),
        color: lit ? theme.accent : "#ffffff",
      });
    };
    bar(y + rowH * 0.3, r.a, true, rowH * 0.19);
    bar(y + rowH * 0.55, r.b, false, rowH * 0.11);
    const up = r.a - r.b;
    if (Math.abs(up) >= 3 && p > 1) {
      drawTextTop(ctx, `${up > 0 ? "+" : "−"}${Math.round(Math.abs(up))}`, SR, y, { size: 24, weight: 700, align: "right", alpha: easeOut(p - 1), color: "#ffffff" });
    }
  });
}

function drawQuarters(ctx: CanvasRenderingContext2D, s: Extract<ReelScene, { kind: "quarters" }>, theme: Theme, t: number, pace: number) {
  const a = easeOut((t - 0.3 * pace) / (0.5 * pace));
  drawSpaced(ctx, s.title, SL, ST + 10, 3, { size: 26, weight: 700, alpha: 0.9 * a });
  const top = ST + 110;
  const bottom = SB - 90;
  // The zero line sits where the values need it, keeping room either side for the labels;
  // both sides share one scale.
  const pos = Math.max(0, ...s.rows.map((r) => r.margin));
  const neg = Math.max(0, ...s.rows.map((r) => -r.margin));
  const zero = top + (bottom - top) * Math.min(0.78, Math.max(0.22, pos / Math.max(1, pos + neg)));
  const unit = Math.min(pos > 0 ? (zero - top) / pos : Infinity, neg > 0 ? (bottom - zero) / neg : Infinity, (bottom - top) / 4) / 1.18;
  const colW = (SR - SL) / s.rows.length;
  ctx.fillStyle = `rgba(255,255,255,${0.35 * a})`;
  ctx.fillRect(SL, zero, SR - SL, 2);
  s.rows.forEach((r, n) => {
    const p = (t - (1 + n * STEP.quarter) * pace) / (0.9 * pace);
    const cx = SL + colW * (n + 0.5);
    drawTextTop(ctx, r.label, cx, bottom + 30, { size: 34, weight: 700, align: "center", alpha: 0.85 * a });
    if (p <= 0) return;
    const h = unit * Math.abs(r.margin) * easeOut(p);
    const good = r.margin >= 0;
    ctx.fillStyle = good ? theme.accent : WORST_RED;
    const w = colW * 0.56;
    if (good) ctx.fillRect(cx - w / 2, zero - h, w, h);
    else ctx.fillRect(cx - w / 2, zero + 2, w, h);
    const v = r.margin * easeOut(p);
    const label = `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
    const o: TextOpts = { size: 44, weight: 700, align: "center", color: good ? theme.accent : WORST_RED, alpha: clamp01(p * 3) };
    const cap = capHeight(ctx, o);
    drawTextTop(ctx, label, cx, good ? zero - h - cap - 14 : zero + h + 16, o);
    const sub: TextOpts = { size: 18, weight: 600, align: "center", alpha: 0.6 * clamp01(p * 2) };
    drawSpaced(ctx, `WON ${r.won} OF ${r.played}`, cx, good ? zero + 18 : zero - 18 - capHeight(ctx, sub), 1.5, sub);
  });
}

function drawRanked(ctx: CanvasRenderingContext2D, s: Extract<ReelScene, { kind: "ranked" }>, theme: Theme, t: number, pace: number) {
  const a = easeOut((t - 0.3 * pace) / (0.5 * pace));
  drawSpaced(ctx, s.title, SL, ST + 10, 3, { size: 26, weight: 700, alpha: 0.9 * a });
  const rowH = Math.min(140, (SB - ST - 90) / Math.max(1, s.rows.length));
  s.rows.forEach((r, n) => {
    // Bottom of the list first, so the leader comes in last.
    const order = s.rows.length - 1 - n;
    const p = (t - (1 + order * STEP.ranked) * pace) / (0.6 * pace);
    if (p <= 0) return;
    const y = ST + 80 + n * rowH;
    const slide = (1 - easeOut(p)) * 40;
    ctx.save();
    ctx.globalAlpha = clamp01(p * 2);
    ctx.translate(slide, 0);
    // Equal values share a rank, and a shared lead is lit for each of them.
    const rank = s.rows.findIndex((x) => x.value === r.value) + 1;
    const lead = rank === 1;
    drawTextTop(ctx, String(rank), SL, y, { size: 40, weight: 700, alpha: 0.45 });
    const nameO: TextOpts = { size: lead ? 40 : 34, weight: 700, color: lead ? theme.accent : "#ffffff" };
    const { lines, size } = fitLines(ctx, r.label, SR - SL - 260, nameO.size, 22, 700);
    drawTextTop(ctx, lines.join(" "), SL + 60, y, { ...nameO, size });
    drawSpaced(ctx, r.note, SL + 60, y + capHeight(ctx, { ...nameO, size }) + 14, 1.5, { size: 18, weight: 600, alpha: 0.55 });
    drawTextTop(ctx, r.value, SR, y - 4, { size: lead ? 64 : 52, weight: 700, align: "right", color: lead ? theme.accent : "#ffffff" });
    ctx.restore();
  });
}

function drawScene(ctx: CanvasRenderingContext2D, s: ReelScene, theme: Theme, t: number, pace: number) {
  if (s.kind === "games") drawGames(ctx, s.rows, theme, t, pace);
  else if (s.kind === "compare") drawCompare(ctx, s.blocks, s.note, theme, t, pace);
  else if (s.kind === "mix") drawMix(ctx, s, theme, t, pace);
  else if (s.kind === "quarters") drawQuarters(ctx, s, theme, t, pace);
  else drawRanked(ctx, s, theme, t, pace);
}

// ── preparing and drawing a reel ─────────────────────────────────────────────

type Segment = { scene: ReelScene | null; start: number; end: number; still: HTMLCanvasElement };
type Timeline = { grid: number; crestStart: number; crestStep: number; line: number; band: number; reveal: number; end: number };

export type ReelScenePlan = {
  opts: ReelOptions;
  theme: Theme;
  backdrops: Record<ReelFormat, HTMLCanvasElement>;
  hookEnd: number;
  logos: (HTMLImageElement | null)[];
  at: { x: number; y: number }[];
  r: number;
  order: number[];
  toX: (v: number) => number;
  toY: (v: number) => number;
  xTicks: number[];
  yTicks: number[];
  spotlight: number;
  times: Timeline;
  segments: Segment[];
  scratch: HTMLCanvasElement;
  pace: number;
  /** Seconds the whole reel runs, including a hold at the end. */
  duration: number;
};

/** The card's backdrop drawn just big enough to fill a format's frame, centred, never stretched. */
function backdropFor(format: ReelFormat, theme: Theme, leagueLogo: HTMLImageElement | null): HTMLCanvasElement {
  const { w, h } = FORMAT_SIZE[format];
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const k = Math.max(w / CARD_W, h / CARD_H);
  ctx.translate((w - CARD_W * k) / 2, (h - CARD_H * k) / 2);
  ctx.scale(k, k);
  drawBackdrop(ctx, theme, leagueLogo, { x: CARD_W / 2, y: PLOT_T - 150 });
  drawVignette(ctx, theme);
  return c;
}

const contentOffset = (format: ReelFormat) => (format === "reel" ? 240 : 0);

/** Loads the logos and works out where everything goes; draw moments with `drawReelFrame`. */
export async function prepareReel(opts: ReelOptions): Promise<ReelScenePlan> {
  const { style = "league", teams, brand, chart, teamLogoUrls = [] } = opts;
  await ensureDisplayFont();
  const [logo, leagueLogo, ...logos] = await Promise.all([
    fetchImg(swishLogoSrc),
    fetchImg(brand.leagueLogoUrl),
    ...teams.map((_, i) => fetchImg(teamLogoUrls[i])),
  ]);
  const theme = themeFor(style, brand.primaryHex);
  const backdrops = { post: backdropFor("post", theme, leagueLogo), reel: backdropFor("reel", theme, leagueLogo) };
  const footer = [chart.footnote, brand.leagueName].filter(Boolean).join("  ·  ");
  const overlay = (title: string, banner: string) => {
    const c = document.createElement("canvas");
    c.width = CARD_W;
    c.height = CARD_H;
    const cctx = c.getContext("2d")!;
    drawHeader(cctx, title.toUpperCase(), banner, brand.leagueName, theme);
    drawFooter(cctx, [logo, "statsthread", leagueLogo], footer);
    return c;
  };

  // ── scales ──
  const r = crestRadius(teams.length);
  const pad = r + 10;
  let toX: (v: number) => number;
  let toY: (v: number) => number;
  let xTicks: number[];
  let yTicks: number[];
  if (chart.counts) {
    const xMax = Math.max(4, ...teams.map((t) => t.x)) + 1;
    const yMax = Math.max(3, ...teams.map((t) => t.y)) + 1;
    toX = (v) => PLOT_L + pad + (v / xMax) * (PLOT_R - PLOT_L - pad * 2);
    toY = (v) => PLOT_B - pad - (v / yMax) * (PLOT_B - PLOT_T - pad * 2);
    const step = (m: number) => (m <= 8 ? 1 : m <= 16 ? 2 : 5);
    xTicks = Array.from({ length: Math.floor(xMax / step(xMax)) + 1 }, (_, i) => i * step(xMax));
    yTicks = Array.from({ length: Math.floor(yMax / step(yMax)) + 1 }, (_, i) => i * step(yMax));
  } else {
    // Centred on the reference figure, reaching the furthest team either way.
    const cx = chart.ref.kind === "cross" ? chart.ref.x : 0;
    const cy = chart.ref.kind === "cross" ? chart.ref.y : 0;
    const halfX = Math.max(1, ...teams.map((t) => Math.abs(t.x - cx))) * 1.05;
    const halfY = Math.max(1, ...teams.map((t) => Math.abs(t.y - cy))) * 1.05;
    const midX = (PLOT_L + PLOT_R) / 2;
    const midY = (PLOT_T + PLOT_B) / 2;
    const reachX = (PLOT_R - PLOT_L) / 2 - pad;
    const reachY = (PLOT_B - PLOT_T) / 2 - pad;
    toX = (v) => midX + ((v - cx) / halfX) * reachX;
    toY = (v) => midY - ((v - cy) / halfY) * reachY;
    xTicks = tickValues(cx, halfX * ((PLOT_R - PLOT_L) / 2 / reachX)).filter((v) => toX(v) > PLOT_L + 20 && toX(v) < PLOT_R - 20);
    yTicks = tickValues(cy, halfY * ((PLOT_B - PLOT_T) / 2 / reachY)).filter((v) => toY(v) > PLOT_T + 20 && toY(v) < PLOT_B - 20);
  }
  const truth = teams.map((t) => ({ x: toX(t.x), y: toY(t.y) }));
  const at = spreadPoints(truth, r, { left: PLOT_L, top: PLOT_T, right: PLOT_R, bottom: PLOT_B }, 4);
  // Least interesting first, so the teams worth talking about land last.
  const order = teams.map((_, i) => i).sort((a, b) => teams[a].interest - teams[b].interest);
  const spotlight = opts.spotlightId ? teams.findIndex((t) => t.id === opts.spotlightId) : -1;

  // ── timeline ──
  const pace = opts.pace && opts.pace > 0 ? opts.pace : 1;
  const hookWords = (opts.hook ?? "").trim().split(/\s+/).filter(Boolean).length;
  // Long enough to read twice over at a glance: about a third of a second a word.
  const hookEnd = hookWords ? Math.max(1.8, 0.9 + hookWords * 0.32) * pace : 0;
  const grid = hookEnd + 0.4 * pace;
  const crestStart = grid + 1.0 * pace;
  const crestStep = Math.min(0.24, 3.4 / Math.max(1, teams.length)) * pace;
  const line = crestStart + crestStep * teams.length + 2.2 * pace;
  const band = line + 3.2 * pace;
  const reveal = spotlight >= 0 ? band + 3 * pace : band;
  const end = reveal + (spotlight >= 0 ? 2 * pace : 1 * pace);
  const times = { grid, crestStart, crestStep, line, band, reveal, end };

  const segments: Segment[] = [{ scene: null, start: 0, end: end + 3.5 * pace, still: overlay(opts.title, opts.banner) }];
  const team = spotlight >= 0 ? teams[spotlight] : null;
  for (const s of team ? (opts.scenes ?? []) : []) {
    const start = segments[segments.length - 1].end - CROSSFADE;
    segments.push({ scene: s, start, end: start + sceneLength(s) * pace + SCENE_HOLD * pace, still: overlay(cleanTeamLabel(team!.name), s.banner) });
  }
  const scratch = document.createElement("canvas");
  scratch.width = CARD_W;
  scratch.height = CARD_H;

  return {
    opts,
    theme,
    backdrops,
    hookEnd,
    logos,
    at,
    r,
    order,
    toX,
    toY,
    xTicks,
    yTicks,
    spotlight,
    times,
    segments,
    scratch,
    pace,
    duration: segments.length > 1 ? segments[segments.length - 1].end + 1.6 : end + 4,
  };
}

/** Paints the reel as it stands `t` seconds in; Infinity gives the finished chart (the still card). */
export function drawReelFrame(ctx: CanvasRenderingContext2D, plan: ReelScenePlan, t: number, format: ReelFormat) {
  const { w, h } = FORMAT_SIZE[format];
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(plan.backdrops[format], 0, 0);
  ctx.translate(0, contentOffset(format));
  if (!Number.isFinite(t)) {
    drawSegment(ctx, plan, plan.segments[0], Infinity);
  } else {
    const { segments } = plan;
    let k = 0;
    segments.forEach((seg, n) => t >= seg.start && (k = n));
    const fade = k > 0 ? clamp01((t - segments[k].start) / CROSSFADE) : 1;
    if (fade >= 1) drawSegment(ctx, plan, segments[k], t);
    else {
      drawSegment(ctx, plan, segments[k - 1], t);
      const sctx = plan.scratch.getContext("2d")!;
      sctx.clearRect(0, 0, CARD_W, CARD_H);
      drawSegment(sctx, plan, segments[k], t);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.drawImage(plan.scratch, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
  if (plan.hookEnd > 0 && t < plan.hookEnd + 0.45) drawHook(ctx, plan, t, w, h);
}

function drawSegment(ctx: CanvasRenderingContext2D, plan: ReelScenePlan, seg: Segment, t: number) {
  ctx.drawImage(seg.still, 0, 0);
  if (!seg.scene) drawChart(ctx, plan, t);
  else drawScene(ctx, seg.scene, plan.theme, t - seg.start, plan.pace);
}

const fmtAxis = (v: number, f: ReelChart["xFormat"]) => (f === "signed" ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}` : f === "pct" ? `${v}%` : String(v));

function drawChart(ctx: CanvasRenderingContext2D, plan: ReelScenePlan, t: number) {
  const { opts, theme, logos, at, r, order, toX, toY, spotlight, times } = plan;
  const { teams, chart } = opts;
  ctx.save();

  // ── frame, gridlines, corner words and axis words ──
  const gridIn = easeOut((t - times.grid) / 0.9);
  if (gridIn > 0) {
    ctx.save();
    ctx.globalAlpha = gridIn;
    roundedRect(ctx, PLOT_L, PLOT_T, PLOT_R - PLOT_L, PLOT_B - PLOT_T, 20);
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const tick: TextOpts = { size: 21, weight: 500, alpha: 0.55 };
    const tickCap = capHeight(ctx, tick);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    for (const v of plan.xTicks) {
      const x = toX(v);
      const len = (PLOT_B - PLOT_T) * gridIn;
      ctx.fillRect(Math.round(x), PLOT_B - len, 1.5, len);
      drawTextTop(ctx, fmtAxis(v, chart.xFormat), x, PLOT_B + 14, { ...tick, align: "center" });
    }
    for (const v of plan.yTicks) {
      const y = toY(v);
      const len = (PLOT_R - PLOT_L) * gridIn;
      ctx.fillRect(PLOT_L, Math.round(y), len, 1.5);
      drawTextTop(ctx, fmtAxis(v, chart.yFormat), PLOT_L - 16, y - tickCap / 2, { ...tick, align: "right" });
    }
    if (chart.corners) {
      const inset = 26;
      const spots: [number, number, CanvasTextAlign, boolean][] = [
        [PLOT_L + inset, PLOT_T + inset, "left", false],
        [PLOT_R - inset, PLOT_T + inset, "right", false],
        [PLOT_L + inset, PLOT_B - inset, "left", true],
        [PLOT_R - inset, PLOT_B - inset, "right", true],
      ];
      chart.corners.forEach((word, i) => {
        const [x, y, align, bottom] = spots[i];
        const o: TextOpts = { size: 30, weight: 700, alpha: 0.16, align };
        drawSpaced(ctx, word, x, bottom ? y - capHeight(ctx, o) : y, 2, o);
      });
    }
    const axis: TextOpts = { size: 23, weight: 600, alpha: 0.82 };
    drawSpaced(ctx, chart.xLabel, (PLOT_L + PLOT_R) / 2, PLOT_B + 62, 3, { ...axis, align: "center" });
    ctx.translate(76, (PLOT_T + PLOT_B) / 2);
    ctx.rotate(-Math.PI / 2);
    drawSpaced(ctx, chart.yLabel, 0, -capHeight(ctx, axis) / 2, 3, { ...axis, align: "center" });
    ctx.restore();
  }

  // ── the leaders' band, under the crests ──
  const top = teams.length ? Math.max(...teams.map((tm) => tm.y)) : 0;
  const bandIn = chart.band && opts.showBand !== false && chart.counts && top > 0 ? easeOut((t - times.band) / 0.8) : 0;
  if (bandIn > 0) {
    const y0 = Math.max(PLOT_T, (toY(top) + toY(top - 1)) / 2);
    ctx.save();
    roundedRect(ctx, PLOT_L, PLOT_T, PLOT_R - PLOT_L, PLOT_B - PLOT_T, 20);
    ctx.clip();
    ctx.globalAlpha = bandIn;
    ctx.fillStyle = withAlpha(theme.accent, 0.2);
    ctx.fillRect(PLOT_L, PLOT_T, PLOT_R - PLOT_L, y0 - PLOT_T);
    ctx.fillStyle = withAlpha(theme.accent, 0.7);
    ctx.fillRect(PLOT_L, y0 - 1, PLOT_R - PLOT_L, 2);
    ctx.restore();
  }

  /** Of some places for a label, the first one with no crest under it (or the least crowded). */
  const clearest = (spots: { x: number; y: number }[]) => {
    const room = (p: { x: number; y: number }) => Math.min(...at.map((c) => Math.max(Math.abs(c.x - p.x) - 70 - r, Math.abs(c.y - p.y) - 19 - r)));
    return spots.find((p) => room(p) > 0) ?? spots.reduce((best, p) => (room(p) > room(best) ? p : best), spots[0]);
  };

  // ── the reference: a rate line from the corner, or cross lines at the league's figures ──
  const lineIn = easeInOut((t - times.line) / 1.2);
  const pills: { text: string; x: number; y: number }[] = [];
  if (lineIn > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.setLineDash([2, 12]);
    ctx.beginPath();
    if (chart.ref.kind === "rate" && chart.ref.rate > 0) {
      const rate = chart.ref.rate;
      // Run to whichever edge the line meets first.
      const xEnd = Math.max(...plan.xTicks);
      const yEnd = Math.max(...plan.yTicks);
      const endX = Math.min(xEnd, yEnd / rate);
      ctx.moveTo(toX(0), toY(0));
      ctx.lineTo(toX(endX * lineIn), toY(rate * endX * lineIn));
      const along = clearest([0.85, 0.75, 0.95, 0.65, 0.55, 0.45].map((f) => ({ x: toX(endX * f), y: toY(rate * endX * f) - 34 })));
      pills.push({ text: chart.ref.label, ...along });
    } else if (chart.ref.kind === "cross") {
      const x = toX(chart.ref.x);
      const y = toY(chart.ref.y);
      const midY = (PLOT_T + PLOT_B) / 2;
      const midX = (PLOT_L + PLOT_R) / 2;
      ctx.moveTo(x, midY - ((PLOT_B - PLOT_T) / 2) * lineIn);
      ctx.lineTo(x, midY + ((PLOT_B - PLOT_T) / 2) * lineIn);
      ctx.moveTo(midX - ((PLOT_R - PLOT_L) / 2) * lineIn, y);
      ctx.lineTo(midX + ((PLOT_R - PLOT_L) / 2) * lineIn, y);
      pills.push({ text: chart.ref.xLabel, ...clearest([PLOT_T + 26, PLOT_B - 26, midY].map((py) => ({ x, y: py }))) });
      pills.push({ text: chart.ref.yLabel, ...clearest([PLOT_R - 90, PLOT_L + 90, midX + 200, midX - 200].map((px) => ({ x: px, y: y - 26 }))) });
    }
    ctx.stroke();
    ctx.restore();
  }

  // ── crests, one after another ──
  const mystery = !!opts.mystery && spotlight >= 0;
  const flip = mystery ? clamp01((t - times.reveal) / 0.7) : 1;
  order.forEach((i, n) => {
    const p = (t - (times.crestStart + n * times.crestStep)) / 0.5;
    if (p <= 0) return;
    const s = easeBack(p);
    const drop = (1 - easeOut(p)) * -46;
    const team = teams[i];
    ctx.save();
    ctx.translate(at[i].x, at[i].y + drop);
    ctx.globalAlpha = clamp01(p * 2.5);
    if (i === spotlight && mystery) {
      ctx.scale(s * Math.max(0.02, Math.abs(Math.cos(Math.PI * flip))), s);
      if (flip < 0.5) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 2;
        ctx.stroke();
        const q: TextOpts = { size: Math.round(r * 1.2), weight: 700, align: "center" };
        drawTextTop(ctx, "?", 0, -capHeight(ctx, q) / 2, q);
      } else {
        drawCrest(ctx, 0, 0, r, logos[i] ?? null, initialsOf(cleanTeamLabel(team.name)), theme);
      }
    } else {
      ctx.scale(s, s);
      drawCrest(ctx, 0, 0, r, logos[i] ?? null, initialsOf(cleanTeamLabel(team.name)), theme);
    }
    ctx.restore();
  });

  // Reference labels sit over the crests so they can always be read.
  const pop = easeBack((t - times.line - 1.0) / 0.4);
  if (pop > 0) for (const p of pills) if (p.text) drawPill(ctx, p.text, p.x, p.y, "rgba(8,8,10,0.86)", { size: 20, weight: 700 }, pop);

  // ── the spotlight: a ring and its numbers ──
  if (spotlight >= 0) {
    const show = easeBack((t - (times.reveal + (mystery ? 0.6 : 0))) / 0.5);
    if (show > 0) {
      const p = at[spotlight];
      const team = teams[spotlight];
      ctx.save();
      ctx.globalAlpha = clamp01(show);
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 6;
      ctx.shadowColor = withAlpha(theme.accent, 0.8);
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (r + 8) * show, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      const text = `${cleanTeamLabel(team.name).toUpperCase()}  ${team.pill}`;
      const below = p.y + r + 30 + 38 < PLOT_B - 8;
      const o: TextOpts = { size: 21, weight: 700, color: INK };
      while (o.size > 13 && spacedWidth(ctx, text, 1.5, o) + 28 > (PLOT_R - PLOT_L) * 0.92) o.size -= 1;
      drawPill(ctx, text, p.x, below ? p.y + r + 34 : p.y - r - 34, theme.accent, o, show);
    }
  }
  ctx.restore();
}

/** Breaks a line into rows of at most `maxWidth`, largest type that fits in `maxRows`. */
function wrapHook(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxRows: number): { rows: string[]; size: number } {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = 118; size >= 52; size -= 4) {
    ctx.font = `700 ${size}px "Oswald", Impact, "Arial Narrow", sans-serif`;
    const rows: string[] = [];
    let row = "";
    for (const word of words) {
      const next = row ? `${row} ${word}` : word;
      if (ctx.measureText(next).width <= maxWidth || !row) row = next;
      else {
        rows.push(row);
        row = word;
      }
    }
    if (row) rows.push(row);
    if (rows.length <= maxRows && rows.every((x) => ctx.measureText(x).width <= maxWidth)) return { rows, size };
  }
  return { rows: [text], size: 52 };
}

/** The opening line, full screen, which then lifts away to show the chart. */
function drawHook(ctx: CanvasRenderingContext2D, plan: ReelScenePlan, t: number, w: number, h: number) {
  const out = clamp01((t - plan.hookEnd) / 0.45);
  const text = (plan.opts.hook ?? "").trim().toUpperCase();
  ctx.save();
  ctx.globalAlpha = 1 - easeOut(out);
  ctx.drawImage(h > CARD_H ? plan.backdrops.reel : plan.backdrops.post, 0, 0);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, 0, w, h);
  const { rows, size } = wrapHook(ctx, text, w - 150, 5);
  const o: TextOpts = { size, weight: 700, align: "center" };
  const cap = capHeight(ctx, o);
  const gap = Math.round(size * 0.32);
  const blockH = rows.length * cap + (rows.length - 1) * gap;
  const lift = -easeInOut(out) * 120;
  rows.forEach((row, n) => {
    const p = easeOut((t - 0.12 - n * 0.14) / 0.45);
    if (p <= 0) return;
    ctx.save();
    ctx.globalAlpha *= p;
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 30;
    drawTextTop(ctx, row, w / 2, (h - blockH) / 2 + n * (cap + gap) + (1 - p) * 40 + lift, o);
    ctx.restore();
  });
  ctx.restore();
}
