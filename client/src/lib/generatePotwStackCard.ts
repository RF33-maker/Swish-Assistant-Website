/**
 * Player of the Week in the stacked look (1080×1350): the player's cut-out right of
 * centre with a glow in the accent, a ladder of numbers down the left with the winning
 * row ringed by a hand-drawn ellipse, an italic line of context and a small footer.
 * Three readings of the same week share the layout: the winner's box score against
 * their season averages, the week's top five by Swish Score, or the game and then the
 * season behind it. Every number comes from the weekly-awards response.
 */

import swishLogoSrc from "@/assets/Swish Assistant Logo.png";
import type { WeeklyAward, WeeklyCardBrand } from "@/types/weeklyAwards";
import { CARD_H, CARD_W, capHeight, drawContain, fetchImg, type PhotoFraming } from "@/lib/generateWeeklyCards";
import { cleanTeamLabel, drawSpaced, spacedWidth } from "@/lib/cardStyle";
import {
  DEFAULT_ACCENT,
  body,
  drawGrain,
  drawItalic,
  drawText,
  ellipseGlow,
  ensureFonts,
  hexToRgb,
  italicWidth,
  layer,
  placeCutout,
  poster,
  withAlpha,
  type Box,
  type Framing,
  type ItalicOpts,
} from "@/lib/generatePerformanceStyles";

export type StackReading = "box" | "shortlist" | "season";

export const STACK_READINGS: { id: StackReading; label: string; hint: string }[] = [
  { id: "box", label: "Box score", hint: "The winner's line as the ladder, each stat against their season average" },
  { id: "shortlist", label: "Shortlist", hint: "The week's top five by Swish Score, the winner ringed" },
  { id: "season", label: "Season", hint: "The game and its Swish Score, then the season behind it" },
];

/** What sits behind a player who has no cut-out: the shot itself, blurred, or the dark ground with the accent as smoke. */
export type PhotoLook = "blur" | "smoke";

export const PHOTO_LOOKS: { id: PhotoLook; label: string; hint: string }[] = [
  { id: "blur", label: "Blur", hint: "The same shot, blurred and dimmed, runs under the whole card" },
  { id: "smoke", label: "Smoke", hint: "The stacked look's dark ground, with the accent drifting over the ladder's side like smoke" },
];

export type StackOptions = {
  reading?: StackReading;
  accent?: string;
  /** The backdrop when the player has no cut-out; `blur` unless the studio says otherwise. */
  photoLook?: PhotoLook;
  /** "2 Nov – 8 Nov", shown after the competition in the header. */
  weekLabel?: string;
  teamLogoUrl?: string | null;
  framing?: PhotoFraming;
  showGameScore?: boolean;
  /** The hand-drawn ring around the top row; on unless the studio turns it off. */
  ring?: boolean;
};

const RIGHT = 470; // the ladder and header hang off this edge
const LADDER_TOP = 452;
const ROW_GAP = 22;
const FIGURE: Box = { x: 536, y: 112, w: 401, h: 1050 };
const INTER_ITALIC = '"Inter", Arial, Helvetica, sans-serif';

type Row = { label: string; sub: string; subShort?: string; value: string; opacity: number; accent?: boolean };
const LEFT = 24; // nothing on the ladder side runs closer to the edge than this

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const split = (made: number | null, att: number | null) => (made == null || att == null ? null : `${made}/${att}`);

function ordinal(rank: number): string {
  if (rank === 1) return "BEST";
  const tens = rank % 100;
  const suffix = tens >= 11 && tens <= 13 ? "TH" : rank % 10 === 1 ? "ST" : rank % 10 === 2 ? "ND" : rank % 10 === 3 ? "RD" : "TH";
  return `${rank}${suffix}-BEST`;
}

export function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase();
}

function shorterDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toUpperCase();
}

/** "Birmingham City University" → "BCU" when the full name will not fit beside the numbers. */
function clubInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  return words.length >= 2 ? words.map((w) => w[0].toUpperCase()).join("") : name;
}

/** The largest size, stepping down to `min`, at which tracked text fits `maxWidth`.
 *  `min` is a readability floor, not a licence to overflow: if the text still does not
 *  fit there it keeps shrinking (to 8px) rather than run off the card. */
function fitTracked(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number, spacingEm: number, make: (size: number) => TextOptsLike, min: number): number {
  const fits = (s: number) => spacedWidth(ctx, text, s * spacingEm, make(s)) - s * spacingEm <= maxWidth;
  let s = size;
  while (s > min && !fits(s)) s -= 1;
  while (s > 8 && !fits(s)) s -= 1;
  return s;
}

type TextOptsLike = ReturnType<typeof body>;

export function competitionShort(name: string): string {
  return name
    .replace(/\s*\(?\d{4}\s*[-/–]\s*\d{2,4}\)?\s*$/, "")
    .replace(/\s+\d{2}[-/–]\d{2}$/, "")
    .trim()
    .toUpperCase();
}

/** "W 128-127" → [128, 127, true]. */
export function scores(result: string | null): [number, number, boolean] | null {
  const m = /^([WLT])\s+(\d+)-(\d+)/.exec(result || "");
  return m ? [Number(m[2]), Number(m[3]), m[1] === "W"] : null;
}

function statSentence(a: WeeklyAward): string {
  const parts = [`${n(a.pts)} PTS`, `${n(a.reb)} REB`, `${n(a.ast)} AST`];
  if (n(a.stl) >= 2 || n(a.blk) < 2) parts.push(`${n(a.stl)} STL`);
  else parts.push(`${n(a.blk)} BLK`);
  const line = `${parts.slice(0, -1).join(", ")} AND ${parts[parts.length - 1]}`;
  const sc = scores(a.game_result);
  const opp = cleanTeamLabel(a.opponent_name).toUpperCase();
  if (!sc || !opp) return `${line}.`;
  return `${line} IN A ${sc[0]}–${sc[1]} ${sc[2] ? "WIN OVER" : "LOSS TO"} ${opp}.`;
}

function splitsSentence(a: WeeklyAward): string {
  const parts = [
    split(a.fgm, a.fga) && `${split(a.fgm, a.fga)} FG`,
    split(a.tpm, a.tpa) && `${split(a.tpm, a.tpa)} 3PT`,
    split(a.ftm, a.fta) && `${split(a.ftm, a.fta)} FT`,
  ].filter(Boolean) as string[];
  const mins = typeof a.minutes === "number" ? a.minutes : Number(String(a.minutes || "").split(":")[0]);
  if (Number.isFinite(mins) && mins > 0) parts.push(`${Math.round(mins)} MINUTES`);
  return parts.length ? `${parts.join(" · ")}.` : "";
}

function marginSentence(awards: WeeklyAward[], showGameScore: boolean): string {
  const [best, next] = awards;
  if (!showGameScore || best?.game_score == null) return "";
  if (next?.game_score == null) return `SWISH SCORE ${one(n(best.game_score))}, THE BEST GAME IN THE DIVISION THIS WEEK.`;
  const gap = n(best.game_score) - n(next.game_score);
  return `SWISH SCORE ${one(n(best.game_score))}, ${one(gap)} CLEAR OF THE NEXT BEST GAME IN THE DIVISION THIS WEEK.`;
}

function rowsFor(reading: StackReading, awards: WeeklyAward[], showGameScore: boolean): Row[] {
  const a = awards[0];
  const s = a.season;
  if (reading === "shortlist") {
    const fade = [1, 0.5, 0.36, 0.26, 0.18];
    return awards.slice(0, 5).map((w, i) => {
      const extras = [`${n(w.pts)} PTS`];
      if (n(w.reb) >= 10) extras.push(`${n(w.reb)} REB`);
      else if (n(w.ast) >= 10) extras.push(`${n(w.ast)} AST`);
      const club = cleanTeamLabel(w.team_name).toUpperCase();
      return {
        label: w.full_name.toUpperCase(),
        sub: [club, ...extras].filter(Boolean).join(" · "),
        // the same line with the club abbreviated, for when the full name will not fit
        subShort: [clubInitials(club), ...extras].filter(Boolean).join(" · "),
        value: w.game_score == null ? "—" : one(n(w.game_score)),
        opacity: fade[i],
      };
    });
  }
  if (reading === "season" && s) {
    const opp = cleanTeamLabel(a.opponent_name).toUpperCase();
    return [
      { label: "POINTS", sub: [shorterDate(a.game_date), opp && `V ${opp}`].filter(Boolean).join(" · "), value: String(n(a.pts)), opacity: 1 },
      ...(showGameScore && a.game_score != null
        ? [{ label: "SWISH SCORE", sub: `${ordinal(s.score_rank)} GAME OF THE SEASON`, value: one(n(a.game_score)), opacity: 0.72 }]
        : []),
      { label: "POINTS PER GAME", sub: `${s.games} GAME${s.games === 1 ? "" : "S"} THIS SEASON`, value: one(s.ppg), opacity: 0.58 },
      { label: "POINTS THIS SEASON", sub: `${s.games} GAME${s.games === 1 ? "" : "S"}`, value: String(s.total_pts), opacity: 0.46 },
      { label: "REBOUNDS PER GAME", sub: `${n(a.reb)} IN THIS ONE`, value: one(s.rpg), opacity: 0.34 },
    ].slice(0, 5);
  }
  const avg = (v: number | undefined) => (s && v != null ? `SEASON AVERAGE ${one(v)}` : "THIS GAME");
  const rows: Row[] = [
    { label: "POINTS", sub: avg(s?.ppg), value: String(n(a.pts)), opacity: 1 },
    { label: "REBOUNDS", sub: avg(s?.rpg), value: String(n(a.reb)), opacity: 0.72 },
    { label: "ASSISTS", sub: avg(s?.apg), value: String(n(a.ast)), opacity: 0.58 },
    { label: "STEALS", sub: avg(s?.spg), value: String(n(a.stl)), opacity: 0.46 },
  ];
  if (showGameScore && a.game_score != null) {
    rows.push({ label: "SWISH SCORE", sub: "BEST IN THE DIVISION THIS WEEK", value: one(n(a.game_score)), opacity: 1, accent: true });
  } else {
    rows.push({ label: "BLOCKS", sub: avg(s?.bpg), value: String(n(a.blk)), opacity: 0.34 });
  }
  return rows;
}

function contextLines(reading: StackReading, awards: WeeklyAward[], showGameScore: boolean): string[] {
  const a = awards[0];
  const margin = marginSentence(awards, showGameScore);
  if (reading === "box") return [splitsSentence(a), margin].filter(Boolean);
  if (reading === "shortlist") return [statSentence(a), margin].filter(Boolean);
  return [statSentence(a), splitsSentence(a)].filter(Boolean);
}

/** The two-pass hand-drawn ring from the mock-up, in a 380×150 box, stretched to `w`. */
function drawRing(ctx: CanvasRenderingContext2D, right: number, cy: number, w: number, accent: string) {
  const outer = new Path2D("M 56 30 C 140 2, 290 0, 350 36 C 392 64, 370 120, 286 136 C 200 152, 80 150, 36 112 C 4 84, 16 46, 82 26");
  const inner = new Path2D("M 84 22 C 170 4, 306 8, 360 48 C 386 72, 362 112, 304 128");
  ctx.save();
  ctx.translate(right + 36 - w, cy - 75);
  ctx.scale(w / 380, 1);
  ctx.strokeStyle = accent;
  ctx.lineCap = "round";
  ctx.lineWidth = 5 * (380 / w);
  ctx.stroke(outer);
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 3 * (380 / w);
  ctx.stroke(inner);
  ctx.restore();
}

/** A glow in the accent that hugs the figure's silhouette, then its cast shadow, then the figure. */
export function drawFigure(ctx: CanvasRenderingContext2D, img: HTMLImageElement, placement: { left: number; top: number; dw: number; dh: number }, accent: string) {
  const { left, top, dw, dh } = placement;
  const off = 10000;
  const glow = (blur: number, alpha: number) => {
    ctx.save();
    ctx.shadowColor = withAlpha(accent, alpha);
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = -off;
    ctx.drawImage(img, left + off, top, dw, dh);
    ctx.restore();
  };
  glow(3, 0.7);
  glow(24, 0.45);
  glow(72, 0.22);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetX = -off;
  ctx.shadowOffsetY = 40;
  ctx.drawImage(img, left + off, top, dw, dh);
  ctx.restore();
  ctx.save();
  if (typeof (ctx as { filter?: unknown }).filter === "string") ctx.filter = "contrast(1.05) saturate(0.92)";
  ctx.drawImage(img, left, top, dw, dh);
  ctx.restore();
}

/** Multiplies a layer's alpha by a ramp between two points, `a` to `b`, from `fromAlpha` to `toAlpha`. */
function rampAlpha(c: CanvasRenderingContext2D, a: [number, number], b: [number, number], fromAlpha: number, toAlpha: number) {
  const g = c.createLinearGradient(a[0], a[1], b[0], b[1]);
  g.addColorStop(0, `rgba(0,0,0,${fromAlpha})`);
  g.addColorStop(1, `rgba(0,0,0,${toAlpha})`);
  c.save();
  c.globalCompositeOperation = "destination-in";
  c.fillStyle = g;
  c.fillRect(0, 0, CARD_W, CARD_H);
  c.restore();
}

const canBlur = (ctx: CanvasRenderingContext2D) => typeof (ctx as { filter?: unknown }).filter === "string";

/**
 * Smoke in the accent over the ladder's side of the ground: the grain tile blown up and blurred
 * into slow blotches, tinted, and screened on inside a soft circle around (cx, cy). It gives the
 * dark ground the warmth a cut-out's glow gives it, without a figure to glow around.
 */
function drawSmoke(ctx: CanvasRenderingContext2D, accent: string, cx: number, cy: number) {
  const [noise, n] = layer();
  drawGrain(n, 1, "source-over");
  const [soft, f] = layer();
  f.save();
  if (canBlur(f)) f.filter = "blur(34px)";
  f.drawImage(noise, 0, 0, CARD_W / 6, CARD_H / 6, -80, -80, CARD_W + 160, CARD_H + 160);
  f.restore();
  f.globalCompositeOperation = "multiply";
  f.fillStyle = accent;
  f.fillRect(0, 0, CARD_W, CARD_H);
  const mask = f.createRadialGradient(cx, cy, 0, cx, cy, 820);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.55, "rgba(0,0,0,0.55)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  f.globalCompositeOperation = "destination-in";
  f.fillStyle = mask;
  f.fillRect(0, 0, CARD_W, CARD_H);
  // A smooth warmth under the blotches, then the blotches.
  ellipseGlow(ctx, cx, cy, 560, 680, [[0, withAlpha(accent, 0.16)], [1, "rgba(0,0,0,0)"]], "screen");
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = 0.34;
  ctx.drawImage(soft, 0, 0);
  ctx.restore();
}

/**
 * Where a full photo (no cut-out) sits. It fills the card's height and covers the right of the
 * card; the sliders move it the way they read, as they do a cut-out: Right moves the player
 * right, Down moves them down, and zoom grows the photo about its middle. Right can take the
 * photo's left edge well into the fade, so a player can stand as far right as the shot allows.
 */
function placePhoto(img: HTMLImageElement, fr: Framing): { left: number; top: number; dw: number; dh: number } {
  const box: Box = { x: 440, y: 0, w: CARD_W - 440, h: CARD_H };
  const scale = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight) * Math.max(1, fr.zoom);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  // Furthest left: the photo's right edge on the card's. Furthest right: its left edge deep in the fade.
  const minLeft = CARD_W - dw;
  const maxLeft = Math.max(minLeft, 620);
  const mid = Math.max(minLeft, Math.min(maxLeft, box.x + (box.w - dw) / 2));
  const t = (fr.x - 50) / 50;
  const left = t >= 0 ? mid + t * (maxLeft - mid) : mid + t * (mid - minLeft);
  const top = box.y + (box.h - dh) * ((100 - fr.y) / 100);
  return { left, top, dw, dh };
}

/**
 * Without a cut-out: the sharp game photo fills the right of the card, top to bottom, so the
 * player lands right of centre, and melts in from the middle. It reaches the top edge (the
 * marks sit on a soft darkening, not a band) and thins out at the foot, where the context line
 * and footer sit. What it melts into is the `look`: the same shot blurred and dimmed in the very
 * same place (so it never shows a second player), or the dark ground with the accent drifting
 * over the ladder's side as smoke.
 */
function drawPhotoFallback(ctx: CanvasRenderingContext2D, img: HTMLImageElement, fr: Framing, accent: string, look: PhotoLook) {
  const p = placePhoto(img, fr);
  const [sheet, s] = layer();
  // Any left edge of the photo that comes into view feathers away instead of standing as a line.
  const featherLeft = (c: CanvasRenderingContext2D) => {
    if (p.left > 0) rampAlpha(c, [p.left, 0], [p.left + 220, 0], 0, 1);
  };

  if (look === "blur") {
    // The bed: the same shot, in the same place as the sharp one, blurred and dimmed, so where the
    // sharp photo fades the picture goes soft rather than turning into another copy of it.
    // Built on a sheet wider than the card, so the photo carries on past the card's edges and
    // the blur never pulls the ground in around the rim.
    const pad = 90;
    const bed = document.createElement("canvas");
    bed.width = CARD_W + pad * 2;
    bed.height = CARD_H + pad * 2;
    const b = bed.getContext("2d")!;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const edge = Math.max(1, Math.round(iw * 0.01));
    const soften = (radius: number) => {
      const soft = document.createElement("canvas");
      soft.width = bed.width;
      soft.height = bed.height;
      const so = soft.getContext("2d")!;
      if (canBlur(so)) so.filter = `blur(${radius}px)`;
      so.drawImage(bed, 0, 0);
      return soft;
    };
    // Where the photo stops short of the ladder's side, the gap is filled with the photo's own
    // light. Stretching its edge sideways leaves streaks, so the photo is mirrored about that
    // edge instead (the colours carry on the way they were going) and that side is blurred far
    // more heavily than the rest, until nothing in it can be made out.
    const gap = p.left > -pad;
    const mirror = gap && canBlur(b);
    if (gap) b.drawImage(img, 0, 0, edge, ih, 0, pad + p.top, pad + p.left + 4, p.dh);
    if (mirror) {
      b.save();
      b.translate(pad + p.left + 2, 0);
      b.scale(-1, 1);
      b.drawImage(img, 0, pad + p.top, p.dw, p.dh);
      b.restore();
    }
    b.drawImage(img, pad + p.left, pad + p.top, p.dw, p.dh);
    s.drawImage(soften(30), -pad, -pad);
    if (mirror && p.left > 0) {
      const [far, f] = layer();
      f.drawImage(soften(120), -pad, -pad);
      // The heavy blur owns the gap and eases off across the photo's edge, so there is no seam.
      rampAlpha(f, [p.left - 60, 0], [p.left + 220, 0], 1, 0);
      s.drawImage(far, 0, 0);
    }
    s.fillStyle = "rgba(14,12,17,0.58)";
    s.fillRect(0, 0, CARD_W, CARD_H);
    // ...and the whole bed thins out towards the card's left edge, into the ground.
    if (p.left > 0) rampAlpha(s, [0, 0], [Math.min(p.left + 120, 600), 0], 0.45, 1);
  } else {
    drawSmoke(ctx, accent, 300, 720);
  }

  // The sharp photo, melting in from the middle of the card.
  const [sharp, h] = layer();
  h.drawImage(img, p.left, p.top, p.dw, p.dh);
  // Dim it a little so the type and the ladder stay in charge.
  h.fillStyle = "rgba(14,12,17,0.2)";
  h.fillRect(0, 0, CARD_W, CARD_H);
  rampAlpha(h, [430, 0], [750, 0], 0, 1);
  featherLeft(h);
  s.drawImage(sharp, 0, 0);
  if (look !== "blur") featherLeft(s);

  // Into the ground at the top (the marks) and the foot (the context line, the footer).
  rampAlpha(s, [0, 0], [0, 250], 0.4, 1);
  rampAlpha(s, [0, 880], [0, 1250], 1, look === "blur" ? 0.3 : 0.06);
  ctx.drawImage(sheet, 0, 0);

  if (look === "blur") {
    // A trace of the accent's warmth on the ladder's side, as the ground has behind a cut-out.
    ellipseGlow(ctx, 260, 640, 520, 600, [[0, withAlpha(accent, 0.12)], [1, "rgba(0,0,0,0)"]], "screen");
    ellipseGlow(ctx, CARD_W * 0.66, CARD_H * 0.4, CARD_W * 0.46, CARD_H * 0.42, [[0, "rgba(255,255,255,0.08)"], [0.7, "rgba(0,0,0,0)"]], "screen");
  } else {
    // The photo's edge smokes into the ground, as a cut-out's glow does.
    ellipseGlow(ctx, Math.max(600, p.left + 110), 640, 230, 640, [[0, withAlpha(accent, 0.2)], [1, "rgba(0,0,0,0)"]], "screen");
  }
}

/**
 * The stacked look's ground: near-black warmed by a trace of the accent, a soft white haze
 * and an accent haze around (cx, cy), and a darkening towards the foot of the card.
 */
export function drawStackedGround(ctx: CanvasRenderingContext2D, accent: string, cx: number, cy: number) {
  const [ar, ag, ab] = hexToRgb(accent);
  ctx.fillStyle = `rgb(${Math.round(14 + (ar - 14) * 0.04)},${Math.round(12 + (ag - 12) * 0.04)},${Math.round(17 + (ab - 17) * 0.04)})`;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const haze = (x: number, y: number, rx: number, ry: number, colour: string, edge: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, colour);
    g.addColorStop(edge, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
  };
  haze(cx, cy, CARD_W * 0.46, CARD_H * 0.42, "rgba(255,255,255,0.14)", 0.7);
  haze(cx + CARD_W * 0.04, cy + CARD_H * 0.08, CARD_W * 0.6, CARD_H * 0.52, withAlpha(accent, 0.16), 0.72);
  const foot = ctx.createLinearGradient(0, CARD_H * 0.6, 0, CARD_H);
  foot.addColorStop(0, "rgba(0,0,0,0)");
  foot.addColorStop(1, "rgba(0,0,0,0.35)");
  ctx.fillStyle = foot;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
}

/** A slow, cloudy mottle: the grain tile drawn big and soft under the fine grain. */
export function drawMottle(ctx: CanvasRenderingContext2D) {
  const [sheet, s] = layer();
  drawGrain(s, 1, "source-over");
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.globalCompositeOperation = "soft-light";
  if (typeof (ctx as { filter?: unknown }).filter === "string") ctx.filter = "blur(26px)";
  ctx.drawImage(sheet, 0, 0, CARD_W / 7, CARD_H / 7, -40, -40, CARD_W + 80, CARD_H + 80);
  ctx.restore();
}

export function framingOf(fr: PhotoFraming | undefined): Framing {
  return {
    zoom: Math.max(0.4, Math.min(3, fr?.zoom ?? 1)),
    x: Math.max(0, Math.min(100, 50 + (fr?.x ?? 0))),
    y: Math.max(0, Math.min(100, 50 + (fr?.y ?? 0))),
    focusY: 50,
  };
}

export async function renderPotwStack(
  awards: WeeklyAward[],
  brand: WeeklyCardBrand,
  options: StackOptions = {},
): Promise<HTMLCanvasElement> {
  const { accent = DEFAULT_ACCENT, weekLabel = "", teamLogoUrl, showGameScore = true, ring = true, photoLook = "blur" } = options;
  const winner = awards[0];
  if (!winner) throw new Error("No player for this week");
  const reading: StackReading = options.reading === "season" && !winner.season ? "box" : options.reading || "box";
  await ensureFonts();
  const [cutout, photo, swish, crest, leagueLogo] = await Promise.all([
    fetchImg(winner.cutoutUrl),
    fetchImg(winner.photoUrl),
    fetchImg(swishLogoSrc),
    fetchImg(teamLogoUrl),
    fetchImg(brand.leagueLogoUrl),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";

  // ── ground ──
  drawStackedGround(ctx, accent, CARD_W * 0.66, CARD_H * 0.4);

  // ── the player ──
  const fr = framingOf(options.framing);
  if (cutout) {
    drawFigure(ctx, cutout, placeCutout(cutout, FIGURE, fr), accent);
  } else if (photo) {
    drawPhotoFallback(ctx, photo, fr, accent, photoLook);
  }

  // ── marks ──
  if (swish) drawContain(ctx, swish, 60, 56, 64, 64);
  if (leagueLogo) drawContain(ctx, leagueLogo, CARD_W - 60 - 64, 56, 64, 64);

  // ── header, hanging off the ladder's right edge ──
  const competition = competitionShort(brand.leagueName);
  const headerLine = [competition, weekLabel.toUpperCase()].filter(Boolean).join(" · ");
  const headWidth = RIGHT - LEFT;
  const headerColour = "rgba(255,255,255,0.62)";
  // A long name ("BRITISH CHAMPIONSHIP BASKETBALL") gets its own line instead of shrinking to a
  // whisper; the block then starts one line higher so everything under it keeps its place.
  const splitHeader =
    Boolean(competition && weekLabel) &&
    fitTracked(ctx, headerLine, headWidth, 19, 0.24, (s) => body(s, 700), 8) < 16;
  let y = reading === "shortlist" ? 286 : 228;
  const tracked = (text: string, top: number, size: number, weight: number, spacingEm: number, colour: string) => {
    const fitted = fitTracked(ctx, text, headWidth, size, spacingEm, (s) => body(s, weight), 13);
    const o = body(fitted, weight, { color: colour, align: "right" });
    drawSpaced(ctx, text, RIGHT, top, fitted * spacingEm, o);
    return capHeight(ctx, o);
  };
  if (splitHeader) {
    const competitionSize = fitTracked(ctx, competition, headWidth, 19, 0.24, (s) => body(s, 700), 13);
    y -= capHeight(ctx, body(competitionSize, 700)) + 10;
    y += tracked(competition, y, 19, 700, 0.24, headerColour) + 10;
    y += tracked(weekLabel.toUpperCase(), y, 19, 700, 0.24, headerColour) + 16;
  } else {
    y += tracked(headerLine, y, 19, 700, 0.24, headerColour) + 16;
  }
  const titleSize = fitTracked(ctx, "PLAYER OF THE WEEK", headWidth, 58, 0.02, (s) => poster(s), 40);
  const title = poster(titleSize, { color: "#ffffff", align: "right" });
  drawSpaced(ctx, "PLAYER OF THE WEEK", RIGHT, y, titleSize * 0.02, title);
  y += capHeight(ctx, title) + 18;
  ctx.fillStyle = accent;
  ctx.fillRect(RIGHT - 56, y, 56, 3);
  y += 3 + 18;
  if (reading === "shortlist") {
    tracked("THE WEEK'S TOP FIVE BY SWISH SCORE", y - 2, 18, 600, 0.16, "rgba(255,255,255,0.5)");
  } else {
    y += tracked(winner.full_name.toUpperCase(), y, 28, 700, 0.1, "#ffffff") + 10;
    const club = cleanTeamLabel(winner.team_name).toUpperCase();
    tracked([club, winner.shirt && `#${winner.shirt}`].filter(Boolean).join(" · "), y, 19, 600, 0.14, "rgba(255,255,255,0.72)");
  }

  // ── the ladder ──
  const rows = rowsFor(reading, awards, showGameScore);
  const numSize = reading === "shortlist" ? 88 : 92;
  const numOpts = poster(numSize, { align: "right" });
  const numCap = capHeight(ctx, numOpts);
  const rowH = Math.max(numCap, 25 + 9 + 19);
  const subOpts = body(19, 600, { color: "rgba(255,255,255,0.72)", align: "right" });
  let top = LADDER_TOP;
  rows.forEach((row, i) => {
    const cy = top + rowH / 2;
    ctx.save();
    ctx.globalAlpha = row.opacity;
    // the number, at least 100 wide, right-aligned on the edge
    const numW = Math.max(100, spacedWidth(ctx, row.value, 0, numOpts));
    drawText(ctx, row.value, RIGHT, cy - numCap / 2, { ...numOpts, color: row.accent ? accent : "#ffffff" });
    // the label block to its left, shrunk (and the club abbreviated) when a long name would run off the card
    const labelRight = RIGHT - numW - ROW_GAP;
    const labelWidth = labelRight - LEFT;
    const labelSize = fitTracked(ctx, row.label, labelWidth, 25, 0.1, (s) => body(s, 700), 16);
    let sub = row.sub;
    if (row.subShort && spacedWidth(ctx, sub, 19 * 0.12, subOpts) - 19 * 0.12 > labelWidth) sub = row.subShort;
    const subSize = fitTracked(ctx, sub, labelWidth, 19, 0.12, (s) => body(s, 600), 14);
    const labelO = body(labelSize, 700, { color: "#ffffff", align: "right" });
    const subO = body(subSize, 600, { color: "rgba(255,255,255,0.72)", align: "right" });
    const blockH = capHeight(ctx, labelO) + 9 + capHeight(ctx, subO);
    const blockTop = cy - blockH / 2;
    drawSpaced(ctx, row.label, labelRight, blockTop, labelSize * 0.1, labelO);
    drawSpaced(ctx, sub, labelRight, blockTop + capHeight(ctx, labelO) + 9, subSize * 0.12, subO);
    ctx.restore();
    if (i === 0 && ring) drawRing(ctx, RIGHT, cy, reading === "box" ? 380 : 440, accent);
    top += rowH + ROW_GAP;
  });

  // ── context ──
  const italic: ItalicOpts = { size: 25, weight: 500, family: INTER_ITALIC, color: "rgba(255,255,255,0.92)", align: "center" };
  const maxWidth = CARD_W - 120;
  const lines: string[] = [];
  contextLines(reading, awards, showGameScore).forEach((sentence) => {
    let line = "";
    sentence.split(/\s+/).forEach((word) => {
      const next = line ? `${line} ${word}` : word;
      if (line && italicWidth(ctx, next, italic, 25 * 0.03) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    });
    if (line) lines.push(line);
  });
  // Bottom-anchored, so two lines or three both end clear of the footer.
  const shown = lines.slice(0, 3);
  let ly = 1226 - (shown.length - 1) * 25 * 1.6;
  shown.forEach((line) => {
    drawItalic(ctx, line, CARD_W / 2, ly, italic, 25 * 0.03);
    ly += 25 * 1.6;
  });

  // ── footer ──
  const sc = scores(winner.game_result);
  const club = cleanTeamLabel(winner.team_name).toUpperCase();
  const opp = cleanTeamLabel(winner.opponent_name).toUpperCase();
  const footer = [sc && opp ? `${club} ${sc[0]} – ${sc[1]} ${opp}` : club, shortDate(winner.game_date)].filter(Boolean).join(" · ");
  const footSize = fitTracked(ctx, footer, CARD_W - 120 - 44, 18, 0.14, (s) => body(s, 600), 13);
  const footOpts = body(footSize, 600, { color: "rgba(255,255,255,0.58)" });
  const footW = spacedWidth(ctx, footer, footSize * 0.14, footOpts) - footSize * 0.14;
  const crestW = crest ? 32 + 12 : 0;
  let fx = (CARD_W - footW - crestW) / 2;
  const fcy = CARD_H - 34 - 16;
  if (crest) {
    drawContain(ctx, crest, fx, fcy - 16, 32, 32);
    fx += crestW;
  }
  drawSpaced(ctx, footer, fx, fcy - capHeight(ctx, footOpts) / 2, footSize * 0.14, footOpts);

  drawMottle(ctx);
  drawGrain(ctx, 0.3);
  return canvas;
}
