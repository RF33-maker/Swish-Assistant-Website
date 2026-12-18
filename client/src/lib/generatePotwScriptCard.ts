/**
 * Player of the Week in the script look (1080×1350): a brush-script "Player of the" over a
 * heavy condensed "WEEK" across the player's chest, the Swish mark and the competition's logo
 * hung off the K, the player's name as a signature (surname big, first name faded behind it),
 * then the box score in two rows. The player is either the full game photo, darkened towards
 * the edges, or their cut-out standing on the stacked look's dark ground.
 */

import swishLogoSrc from "@/assets/Swish Assistant Logo.png";
import type { WeeklyAward, WeeklyCardBrand } from "@/types/weeklyAwards";
import { CARD_H, CARD_W, drawContain, drawStatsThreadMark, fetchImg, type PhotoFraming } from "@/lib/generateWeeklyCards";
import { cleanTeamLabel } from "@/lib/cardStyle";
import { DEFAULT_ACCENT, drawGrain, ellipseGlow, ensureFonts, placeCutout, withAlpha, type Box } from "@/lib/generatePerformanceStyles";
import { drawFigure, drawMottle, drawStackedGround, framingOf, scores, shortDate } from "@/lib/generatePotwStackCard";

export const SCRIPT_FONTS = ["Mr Dafoe", "Yellowtail", "Kaushan Script"] as const;
export type ScriptFont = (typeof SCRIPT_FONTS)[number];

export type ScriptOptions = {
  accent?: string;
  script?: ScriptFont;
  teamLogoUrl?: string | null;
  framing?: PhotoFraming;
};

const BLOCK = '"Barlow Condensed", "Oswald", Impact, "Arial Narrow", sans-serif';
const BODY = '"Inter", Arial, Helvetica, sans-serif';
const SCRIPT_HREF = "https://fonts.googleapis.com/css2?family=Mr+Dafoe&family=Yellowtail&family=Kaushan+Script&display=swap";
const GROUND = "#0e0c11";
const FIGURE: Box = { x: 330, y: 96, w: 420, h: 1010 };

let scriptReady: Promise<void> | null = null;

/** The brush scripts load on demand, alongside the card's other faces. */
export function ensureScriptFonts(): Promise<void> {
  if (scriptReady) return scriptReady;
  scriptReady = (async () => {
    if (typeof document === "undefined") return;
    if (!document.querySelector(`link[href="${SCRIPT_HREF}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = SCRIPT_HREF;
      const loaded = new Promise<void>((resolve) => {
        link.onload = () => resolve();
        link.onerror = () => resolve();
        window.setTimeout(resolve, 4000);
      });
      document.head.appendChild(link);
      await loaded;
    }
    try {
      await Promise.all(SCRIPT_FONTS.map((f) => document.fonts.load(`400 60px "${f}"`)));
    } catch {
      /* the system cursive stands in */
    }
  })();
  return scriptReady;
}

export const scriptFace = (font: ScriptFont, size: number) => `400 ${size}px "${font}", cursive`;
export const blockFace = (size: number, weight = 800) => `${weight} ${size}px ${BLOCK}`;
export const bodyFace = (size: number, weight = 700) => `${weight} ${size}px ${BODY}`;

/** Text with the card's soft drop shadow, as the title and numbers have. */
export function shadowed(ctx: CanvasRenderingContext2D, draw: () => void, blur = 22, offset = 6, alpha = 0.55) {
  ctx.save();
  ctx.shadowColor = `rgba(0,0,0,${alpha})`;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = offset;
  draw();
  ctx.restore();
}

/** Tracked capitals, centred on x, baseline at y. */
export function tracked(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, font: string, colour: string, spacingEm: number, size: number) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = colour;
  ctx.textAlign = "left";
  const gap = size * spacingEm;
  const chars = Array.from(text);
  const width = chars.reduce((w, c) => w + ctx.measureText(c).width, 0) + gap * (chars.length - 1);
  let x = cx - width / 2;
  for (const c of chars) {
    ctx.fillText(c, x, y);
    x += ctx.measureText(c).width + gap;
  }
  ctx.restore();
}

/** The largest size, down to `min`, at which `text` set in `face(size)` fits `maxWidth`. */
export function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number, min: number, face: (s: number) => string): number {
  let s = size;
  ctx.save();
  for (; s > min; s -= 2) {
    ctx.font = face(s);
    if (ctx.measureText(text).width <= maxWidth) break;
  }
  ctx.restore();
  return s;
}

/** The game photo over the whole card, placed by the framing sliders, darkened towards its edges. */
function drawPhoto(ctx: CanvasRenderingContext2D, img: HTMLImageElement, fr: PhotoFraming | undefined, accent: string) {
  const zoom = Math.max(0.4, Math.min(3, fr?.zoom ?? 1));
  const scale = Math.max(CARD_W / img.naturalWidth, CARD_H / img.naturalHeight) * Math.max(1, zoom);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  // Right moves the player right and Down moves them down, as on the other cards. With no
  // framing set, the photo sits a little above its middle, where a player's head usually is.
  const xPct = Math.max(0, Math.min(100, 50 + (fr?.x ?? 0)));
  const yPct = Math.max(0, Math.min(100, 70 + (fr?.y ?? 0)));
  const left = (CARD_W - dw) * ((100 - xPct) / 100);
  const top = (CARD_H - dh) * ((100 - yPct) / 100);
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.save();
  if (typeof (ctx as { filter?: unknown }).filter === "string") ctx.filter = "contrast(1.08) saturate(0.8) brightness(0.9)";
  ctx.drawImage(img, left, top, dw, dh);
  ctx.restore();
  // Darker towards the edges, so the player in the middle holds the eye.
  ellipseGlow(ctx, CARD_W * 0.51, CARD_H * 0.4, CARD_W * 0.36 * 1.45, CARD_H * 0.62 * 1.45, [
    [0, "rgba(14,12,17,0)"],
    [0.6 / 1.45, "rgba(14,12,17,0)"],
    [1 / 1.45, "rgba(14,12,17,0.62)"],
    [1, "rgba(14,12,17,0.8)"],
  ]);
  ellipseGlow(ctx, CARD_W * 0.5, CARD_H * 0.45, CARD_W * 0.6, CARD_H * 0.5, [[0, withAlpha(accent, 0.2)], [0.75, "rgba(0,0,0,0)"]], "screen");
}

/** Shade over the top (the photo's ceiling) and a deep fade under the name and the numbers. */
function drawShades(ctx: CanvasRenderingContext2D) {
  const top = ctx.createLinearGradient(0, 0, 0, 220);
  top.addColorStop(0, "rgba(14,12,17,0.7)");
  top.addColorStop(1, "rgba(14,12,17,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, CARD_W, 220);
  const foot = ctx.createLinearGradient(0, 640, 0, CARD_H);
  foot.addColorStop(0, "rgba(14,12,17,0)");
  foot.addColorStop(0.34, "rgba(14,12,17,0.86)");
  foot.addColorStop(1, "rgba(14,12,17,0.95)");
  ctx.fillStyle = foot;
  ctx.fillRect(0, 640, CARD_W, CARD_H - 640);
}

/** "Player of the" in the script over a heavy "WEEK", the marks hung off the K. */
function drawLockup(ctx: CanvasRenderingContext2D, font: ScriptFont, swish: HTMLImageElement | null, league: HTMLImageElement | null) {
  const weekSize = 330;
  ctx.font = blockFace(weekSize);
  const weekW = ctx.measureText("WEEK").width;
  const weekTop = 527;
  const weekBase = weekTop + weekSize * 0.8 - weekSize * 0.06;
  const right = CARD_W / 2 + weekW / 2;
  shadowed(ctx, () => {
    ctx.font = blockFace(weekSize);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText("WEEK", CARD_W / 2, weekBase);
  });
  // The marks sit on the K's corners: the Swish mark at the top, the competition's at the foot.
  const capTop = weekBase - weekSize * 0.7;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  if (swish) {
    ctx.save();
    ctx.translate(right, capTop + 26);
    ctx.rotate((8 * Math.PI) / 180);
    drawContain(ctx, swish, -54, -54, 108, 108);
    ctx.restore();
  }
  if (league) {
    ctx.save();
    ctx.translate(right, weekBase - 16);
    ctx.rotate((-6 * Math.PI) / 180);
    drawContain(ctx, league, -50, -50, 100, 100);
    ctx.restore();
  }
  ctx.restore();
  // The script last, so it crosses in front of the block letters.
  shadowed(ctx, () => {
    ctx.save();
    ctx.translate(CARD_W / 2 - 40, weekTop + 6);
    ctx.rotate((-6 * Math.PI) / 180);
    ctx.font = scriptFace(font, 130);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText("Player of the", 0, 0);
    ctx.restore();
  });
}

/** The name as a signature: the surname big, the first name smaller, tucked behind it. */
function drawSignature(ctx: CanvasRenderingContext2D, fullName: string, font: ScriptFont) {
  const words = fullName.trim().split(/\s+/);
  const last = words.length > 1 ? words[words.length - 1] : words[0] || "";
  const first = words.length > 1 ? words.slice(0, -1).join(" ") : "";
  const lastSize = fit(ctx, last, 900, 124, 70, (s) => scriptFace(font, s));
  const baseY = 960;
  if (first) {
    ctx.save();
    ctx.translate(CARD_W / 2, baseY - lastSize * 0.55);
    ctx.rotate((-5 * Math.PI) / 180);
    ctx.font = scriptFace(font, Math.round(lastSize * 0.5));
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
    ctx.fillText(first, 0, 0);
    ctx.restore();
  }
  shadowed(ctx, () => {
    ctx.translate(CARD_W / 2, baseY);
    ctx.rotate((-4 * Math.PI) / 180);
    ctx.font = scriptFace(font, lastSize);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(last, 0, 0);
  }, 16, 4, 0.5);
}

const WEBSITE = "swishassistant.com";

/**
 * The script cards' footer: StatsThread on the left, Swish Assistant's mark and web
 * address on the right, and `label` centred between them, shrunk to fit.
 * `lead` is an optional crest drawn just before the label.
 */
export function drawScriptFooter(ctx: CanvasRenderingContext2D, label: string, swish: HTMLImageElement | null, lead: HTMLImageElement | null = null) {
  const cy = CARD_H - 30 - 20;
  const side = 48;
  const mark = 34;
  ctx.save();
  ctx.font = bodyFace(15, 700);
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.textBaseline = "middle";
  drawStatsThreadMark(ctx, side, cy - mark / 2, mark);
  ctx.textAlign = "left";
  ctx.fillText("StatsThread", side + mark + 10, cy + 1);
  const leftW = mark + 10 + ctx.measureText("StatsThread").width;
  if (swish) drawContain(ctx, swish, CARD_W - side - mark, cy - mark / 2, mark, mark);
  ctx.textAlign = "right";
  ctx.fillText(WEBSITE, CARD_W - side - mark - 10, cy + 1);
  const rightW = mark + 10 + ctx.measureText(WEBSITE).width;
  ctx.restore();
  if (!label) return;
  const room = CARD_W - 2 * (side + Math.max(leftW, rightW) + 20);
  const leadW = lead ? 30 : 0;
  const spaced = (s: number) => {
    ctx.font = bodyFace(s, 600);
    return ctx.measureText(label).width + s * 0.22 * (label.length - 1);
  };
  let size = 12;
  while (size > 8 && spaced(size) + leadW > room) size -= 0.5;
  const w = spaced(size);
  const start = CARD_W / 2 - (w + leadW) / 2;
  if (lead) drawContain(ctx, lead, start, cy - 11, 22, 22);
  tracked(ctx, label, start + leadW + w / 2, cy + size * 0.36, bodyFace(size, 600), "rgba(255,255,255,0.5)", 0.22, size);
}

type Cell = { value: string; label: string; accent?: boolean };

const minutesOf = (m: string | number | null): string | null => {
  if (m == null || m === "") return null;
  const whole = typeof m === "number" ? Math.round(m) : parseInt(String(m).split(":")[0], 10);
  return Number.isFinite(whole) && whole > 0 ? String(whole) : null;
};
const split = (made: number | null, att: number | null) => (made == null || att == null || att === 0 ? null : `${made}/${att}`);

/** One row of numbers spread evenly across the card, each over its label. */
function drawRow(ctx: CanvasRenderingContext2D, cells: Cell[], top: number, size: number, labelSize: number, labelGap: number, accent: string) {
  if (cells.length === 0) return;
  const colW = (CARD_W - 120) / cells.length;
  cells.forEach((c, i) => {
    const cx = 60 + colW * (i + 0.5);
    const base = top + size * 0.74;
    shadowed(ctx, () => {
      ctx.font = blockFace(size, size > 80 ? 800 : 700);
      ctx.fillStyle = c.accent ? accent : "#ffffff";
      ctx.textAlign = "center";
      ctx.fillText(c.value, cx, base);
    });
    tracked(ctx, c.label, cx, base + labelGap + labelSize, bodyFace(labelSize, size > 80 ? 800 : 700), size > 80 ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.6)", 0.17, labelSize);
  });
}

export async function renderPotwScript(winner: WeeklyAward, brand: WeeklyCardBrand, options: ScriptOptions = {}): Promise<HTMLCanvasElement> {
  const { accent = DEFAULT_ACCENT, script = "Mr Dafoe", teamLogoUrl, framing } = options;
  await Promise.all([ensureFonts(), ensureScriptFonts()]);
  const [cutout, photo, swish, crest, leagueLogo] = await Promise.all([
    fetchImg(winner.cutoutUrl),
    winner.cutoutUrl ? Promise.resolve(null) : fetchImg(winner.photoUrl),
    fetchImg(swishLogoSrc),
    fetchImg(teamLogoUrl),
    fetchImg(brand.leagueLogoUrl),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";

  // ── the player ──
  if (cutout) {
    drawStackedGround(ctx, accent, CARD_W * 0.5, CARD_H * 0.4);
    drawFigure(ctx, cutout, placeCutout(cutout, FIGURE, framingOf(framing)), accent);
  } else if (photo) {
    drawPhoto(ctx, photo, framing, accent);
  } else {
    drawStackedGround(ctx, accent, CARD_W * 0.5, CARD_H * 0.4);
  }
  drawShades(ctx);

  // ── title, name ──
  drawLockup(ctx, script, swish, leagueLogo);
  drawSignature(ctx, winner.full_name, script);

  // ── the numbers: the counting stats big, the shooting and minutes under a rule ──
  const n = (v: number | null) => (v == null ? "0" : String(v));
  drawRow(
    ctx,
    [
      { value: n(winner.pts), label: "POINTS", accent: true },
      { value: n(winner.reb), label: "REBOUNDS" },
      { value: n(winner.ast), label: "ASSISTS" },
      { value: n(winner.stl), label: "STEALS" },
    ],
    1010,
    120,
    15,
    12,
    accent,
  );
  const lower: Cell[] = [
    { value: split(winner.fgm, winner.fga), label: "FIELD GOALS" },
    { value: split(winner.tpm, winner.tpa), label: "THREES" },
    { value: split(winner.ftm, winner.fta), label: "FREE THROWS" },
    { value: minutesOf(winner.minutes), label: "MINUTES" },
  ].filter((c): c is Cell => !!c.value);
  if (lower.length) {
    ctx.fillStyle = withAlpha(accent, 0.7);
    ctx.fillRect(120, 1150, CARD_W - 240, 1);
    drawRow(ctx, lower, 1176, 46, 12, 8, accent);
  }

  // ── footer: StatsThread and Swish Assistant in the corners, the crest and the game between ──
  const sc = scores(winner.game_result);
  const club = cleanTeamLabel(winner.team_name).toUpperCase();
  const opp = cleanTeamLabel(winner.opponent_name).toUpperCase();
  const footer = [sc && opp ? `${club} ${sc[0]} – ${sc[1]} ${opp}` : club, shortDate(winner.game_date)].filter(Boolean).join(" · ");
  drawScriptFooter(ctx, footer, swish, crest);

  drawMottle(ctx);
  drawGrain(ctx, 0.3);
  return canvas;
}
