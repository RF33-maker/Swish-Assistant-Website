/**
 * Team of the Week in the script look (1080×1350), the Player of the Week script card's
 * partner. "Team of the" in brush script over a heavy "WEEK" with the Swish mark and the
 * competition's logo hung off the K; the five photos side by side, their bottom edge an
 * arch, each player's full name written up the side of their photo. No numbers: the
 * stats go in the post's caption. Under the arch, the league's own emblem (NBL's lions,
 * BCB's roundel lines, otherwise the light line work of its logo) rises faded, with an
 * optional sponsor's logo on it. StatsThread and Swish Assistant share the footer.
 */

import swishLogoSrc from "@/assets/Swish Assistant Logo.png";
import nblLionsSrc from "@/assets/totw-emblems/nbl-lions.png";
import bcbLinesSrc from "@/assets/totw-emblems/bcb-lines.png";
import type { WeeklyAward, WeeklyCardBrand } from "@/types/weeklyAwards";
import {
  CARD_H,
  CARD_W,
  DEFAULT_FRAMING,
  DEFAULT_HEAD_LINE,
  GUESSED_HEAD,
  drawContain,
  drawStatsThreadMark,
  fetchImg,
  initialsOf,
  placeInFrame,
  type FramingMap,
  type HeadMap,
} from "@/lib/generateWeeklyCards";
import { DEFAULT_ACCENT, drawGrain, ellipseGlow, ensureFonts, withAlpha } from "@/lib/generatePerformanceStyles";
import { drawMottle } from "@/lib/generatePotwStackCard";
import {
  blockFace,
  bodyFace,
  ensureScriptFonts,
  scriptFace,
  shadowed,
  tracked,
  type ScriptFont,
} from "@/lib/generatePotwScriptCard";

export type TotwScriptOptions = {
  accent?: string;
  script?: ScriptFont;
  framing?: FramingMap;
  heads?: HeadMap;
  alignHeads?: boolean;
  headLine?: number;
  /** Shown in the footer after the competition, e.g. "2 Nov – 8 Nov". */
  weekLabel?: string;
  /** A sponsor's logo for the space under the arch; with none the space shows only the emblem. */
  sponsorLogoUrl?: string | null;
  /** Club logos by player_id, shown in place of a photo the player doesn't have. */
  teamLogoUrls?: Record<string, string | null | undefined>;
};

const GROUND = "#0e0c11";
// The photo band: its top, its height at the edges, and the arch's control point (both from TOP).
const TOP = 330;
const BASE = 880;
const CTRL = 680;
const WEBSITE = "swishassistant.com";

type Box = { x: number; y: number; w: number; h: number };

/** The emblems drawn from a league's own design, matched by its logo file. */
const EMBLEMS: { match: RegExp; src: string; box: Box }[] = [
  { match: /\/nbl-league-logo\.png/i, src: nblLionsSrc, box: { x: 180, y: 1150, w: 720, h: 373 } },
  { match: /\/bcb-league-logo\.png/i, src: bcbLinesSrc, box: { x: 318, y: 1140, w: 444, h: 440 } },
];
const LOGO_EMBLEM_BOX: Box = { x: 318, y: 1140, w: 444, h: 440 };

/** The arch's height (from the top of the band) at a share t of the card's width. */
const archAt = (t: number) => BASE + 2 * (CTRL - BASE) * t * (1 - t);

function archPath(ctx: CanvasRenderingContext2D, offset: number) {
  ctx.moveTo(0, TOP + BASE + offset);
  ctx.quadraticCurveTo(CARD_W / 2, TOP + CTRL + offset, CARD_W, TOP + BASE + offset);
}

/**
 * The light line work of a logo as white on clear (its white or pale strokes kept, its
 * colours dropped), for leagues without a drawn emblem. Null if the logo can't be read.
 */
function lineWorkOf(img: HTMLImageElement): HTMLCanvasElement | null {
  const size = 600;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d")!;
  drawContain(g, img, 0, 0, size, size);
  try {
    const data = g.getImageData(0, 0, size, size);
    const px = data.data;
    // A logo on a solid light background would come out as a block, not line work.
    const lightAt = (x: number, y: number) => {
      const i = (y * size + x) * 4;
      return px[i + 3] > 200 && Math.min(px[i], px[i + 1], px[i + 2]) > 200;
    };
    const corners = [lightAt(2, 2), lightAt(size - 3, 2), lightAt(2, size - 3), lightAt(size - 3, size - 3)];
    if (corners.filter(Boolean).length >= 2) return null;
    let kept = 0;
    for (let i = 0; i < px.length; i += 4) {
      const light = Math.min(px[i], px[i + 1], px[i + 2]);
      const a = Math.max(0, Math.min(1, (light - 150) / 80)) * (px[i + 3] / 255);
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.round(a * 255);
      if (a > 0.5) kept++;
    }
    // A logo with almost no light strokes has no line work to show.
    if (kept < size * size * 0.01) return null;
    g.putImageData(data, 0, 0);
    return c;
  } catch {
    return null;
  }
}

/** The card's dark ground, the accent's glow behind the title and under the arch, a vignette. */
function drawGround(ctx: CanvasRenderingContext2D, accent: string) {
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ellipseGlow(ctx, CARD_W / 2, CARD_H * 0.2, CARD_W * 0.6, CARD_H * 0.4, [[0, withAlpha(accent, 0.22)], [0.72, withAlpha(accent, 0)]]);
  ellipseGlow(ctx, CARD_W / 2, CARD_H * 0.88, CARD_W * 0.7, CARD_H * 0.3, [[0, withAlpha(accent, 0.12)], [0.75, withAlpha(accent, 0)]]);
}

function drawVignette(ctx: CanvasRenderingContext2D) {
  ellipseGlow(ctx, CARD_W / 2, CARD_H * 0.35, CARD_W * 0.85, CARD_H * 0.75, [[0, "rgba(0,0,0,0)"], [0.45, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.32)"]]);
}

/** The emblem under the arch, faded out before the footer. */
function drawEmblem(ctx: CanvasRenderingContext2D, emblem: CanvasImageSource & { width: number; height: number }, box: Box) {
  const layer = document.createElement("canvas");
  layer.width = CARD_W;
  layer.height = CARD_H;
  const l = layer.getContext("2d")!;
  const scale = Math.min(box.w / emblem.width, box.h / emblem.height);
  const dw = emblem.width * scale;
  const dh = emblem.height * scale;
  l.globalAlpha = 0.22;
  l.drawImage(emblem, box.x + (box.w - dw) / 2, box.y, dw, dh);
  l.globalAlpha = 1;
  l.globalCompositeOperation = "destination-in";
  const fade = l.createLinearGradient(0, 1205, 0, 1290);
  fade.addColorStop(0, "#000");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  l.fillStyle = fade;
  l.fillRect(0, 0, CARD_W, CARD_H);
  ctx.save();
  ctx.beginPath();
  archPath(ctx, 18);
  ctx.lineTo(CARD_W, CARD_H);
  ctx.lineTo(0, CARD_H);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/** "Team of the" in the script over a heavy "WEEK", the marks hung off the K. */
function drawLockup(ctx: CanvasRenderingContext2D, font: ScriptFont, swish: HTMLImageElement | null, league: HTMLImageElement | null) {
  const weekSize = 290;
  const weekTop = 83;
  const weekBase = weekTop + weekSize * 0.74;
  ctx.font = blockFace(weekSize);
  const right = CARD_W / 2 + ctx.measureText("WEEK").width / 2;
  shadowed(ctx, () => {
    ctx.font = blockFace(weekSize);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText("WEEK", CARD_W / 2, weekBase);
  });
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  if (swish) {
    ctx.save();
    ctx.translate(right, weekTop + 23);
    ctx.rotate((8 * Math.PI) / 180);
    drawContain(ctx, swish, -46, -46, 92, 92);
    ctx.restore();
  }
  if (league) {
    ctx.save();
    ctx.translate(right, weekTop + weekSize * 0.8 - 12);
    ctx.rotate((-6 * Math.PI) / 180);
    drawContain(ctx, league, -42, -42, 84, 84);
    ctx.restore();
  }
  ctx.restore();
  // The script last, so it crosses in front of the block letters.
  shadowed(ctx, () => {
    ctx.translate(CARD_W / 2 - 30, 124);
    ctx.rotate((-6 * Math.PI) / 180);
    ctx.font = scriptFace(font, 110);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText("Team of the", 0, 0);
  });
}

/** One player's full name in white script, written up the side of their photo from the arch. */
function drawSideName(ctx: CanvasRenderingContext2D, name: string, x: number, cw: number, font: ScriptFont) {
  const anchor = x + 44 * (cw / 216);
  const startY = TOP + archAt(anchor / CARD_W) - 30;
  // Script faces set words close, so each gap is widened, as the design has it.
  const words = name.split(/\s+/);
  const widthAt = (s: number) => {
    ctx.font = scriptFace(font, s);
    return words.reduce((w, word) => w + ctx.measureText(word).width, 0) + (words.length - 1) * s * 0.5;
  };
  let size = Math.round(54 * Math.min(1, cw / 216 + 0.15));
  while (size > 30 && widthAt(size) > startY - 40) size -= 2;
  const layers: [number, number, number][] = [
    [2, 1, 0.8],
    [8, 3, 0.75],
    [22, 6, 0.7],
    [40, 0, 0.45],
  ];
  for (const [blur, offset, alpha] of layers) {
    ctx.save();
    ctx.translate(x + 12 * (cw / 216) + size * 0.85, startY);
    ctx.rotate(-Math.PI / 2);
    ctx.font = scriptFace(font, size);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.shadowColor = `rgba(0,0,0,${alpha})`;
    ctx.shadowBlur = blur;
    // The shadow falls the way it would on the turned name: to the right on the card.
    ctx.shadowOffsetX = offset;
    let along = 0;
    for (const word of words) {
      ctx.fillText(word, along, 0);
      along += ctx.measureText(word).width + size * 0.5;
    }
    ctx.restore();
  }
}

/** StatsThread on the left, the competition and week centred, Swish Assistant on the right. */
function drawFooter(ctx: CanvasRenderingContext2D, label: string, swish: HTMLImageElement | null) {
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
  const spaced = (s: number) => {
    ctx.font = bodyFace(s, 600);
    return ctx.measureText(label).width + s * 0.22 * (label.length - 1);
  };
  let size = 12;
  while (size > 8 && spaced(size) > room) size -= 0.5;
  tracked(ctx, label, CARD_W / 2, cy + size * 0.36, bodyFace(size, 600), "rgba(255,255,255,0.5)", 0.22, size);
}

export async function renderTotwScript(
  awards: WeeklyAward[],
  brand: WeeklyCardBrand,
  options: TotwScriptOptions = {},
): Promise<{ canvas: HTMLCanvasElement; unaligned: string[] }> {
  const {
    accent = DEFAULT_ACCENT,
    script = "Mr Dafoe",
    framing = {},
    heads = {},
    alignHeads = true,
    headLine = DEFAULT_HEAD_LINE,
    weekLabel = "",
    sponsorLogoUrl,
    teamLogoUrls = {},
  } = options;
  const drawn = EMBLEMS.find((e) => brand.leagueLogoUrl && e.match.test(brand.leagueLogoUrl));
  await Promise.all([ensureFonts(), ensureScriptFonts()]);
  const [swish, leagueLogo, emblemImg, sponsor, ...images] = await Promise.all([
    fetchImg(swishLogoSrc),
    fetchImg(brand.leagueLogoUrl),
    drawn ? fetchImg(drawn.src) : Promise.resolve(null),
    fetchImg(sponsorLogoUrl),
    ...awards.map((a) => fetchImg(a.photoUrl)),
    ...awards.map((a) => fetchImg(teamLogoUrls[a.player_id])),
  ]);
  const photos = images.slice(0, awards.length);
  const crests = images.slice(awards.length);
  const unaligned: string[] = [];

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";

  drawGround(ctx, accent);

  // ── under the arch: the league's emblem ──
  if (drawn && emblemImg) {
    drawEmblem(ctx, emblemImg, drawn.box);
  } else if (leagueLogo) {
    const lines = lineWorkOf(leagueLogo);
    if (lines) drawEmblem(ctx, lines, LOGO_EMBLEM_BOX);
  }

  // ── the photos, side by side, their bottom edge an arch ──
  const count = Math.max(1, awards.length);
  const cw = CARD_W / count;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, TOP);
  ctx.lineTo(CARD_W, TOP);
  ctx.lineTo(CARD_W, TOP + BASE);
  ctx.quadraticCurveTo(CARD_W / 2, TOP + CTRL, 0, TOP + BASE);
  ctx.closePath();
  ctx.clip();
  awards.forEach((a, i) => {
    const x = i * cw;
    const photo = photos[i];
    ctx.save();
    ctx.beginPath();
    ctx.rect(Math.round(x), TOP, Math.round(x + cw) - Math.round(x), BASE);
    ctx.clip();
    if (photo) {
      const placed = placeInFrame(photo, cw, BASE, {
        framing: framing[a.player_id] ?? DEFAULT_FRAMING,
        head: alignHeads ? heads[a.player_id] ?? GUESSED_HEAD : null,
        headLine,
        focusY: a.photoFocusY ?? 50,
      });
      if (!placed.aligned) unaligned.push(a.player_id);
      if (typeof (ctx as { filter?: unknown }).filter === "string") ctx.filter = "contrast(1.06) saturate(0.8) brightness(0.9)";
      ctx.drawImage(photo, x + placed.left, TOP + placed.top, photo.naturalWidth * placed.scale, photo.naturalHeight * placed.scale);
      ctx.filter = "none";
    } else {
      // No photo yet: the club's crest, else the player's initials, on a slightly lifted ground.
      ctx.fillStyle = withAlpha("#ffffff", 0.04);
      ctx.fillRect(x, TOP, cw, BASE);
      const crest = crests[i];
      const cy = TOP + BASE * 0.42;
      if (crest) {
        drawContain(ctx, crest, x + cw / 2 - cw * 0.3, cy - cw * 0.3, cw * 0.6, cw * 0.6, 0.85);
      } else {
        ctx.font = blockFace(Math.round(cw * 0.36));
        ctx.fillStyle = "rgba(255,255,255,0.3)";
        ctx.textAlign = "center";
        ctx.fillText(initialsOf(a.full_name), x + cw / 2, cy + cw * 0.12);
      }
    }
    ctx.restore();
  });
  // The band's top melts into the ground under the title.
  const topFade = ctx.createLinearGradient(0, TOP, 0, TOP + 70);
  topFade.addColorStop(0, GROUND);
  topFade.addColorStop(1, withAlpha(GROUND, 0));
  ctx.fillStyle = topFade;
  ctx.fillRect(0, TOP, CARD_W, 70);
  ctx.restore();

  // ── the accent line following the arch ──
  ctx.save();
  ctx.beginPath();
  archPath(ctx, 16);
  ctx.strokeStyle = withAlpha(accent, 0.75);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  drawVignette(ctx);
  drawLockup(ctx, script, swish, leagueLogo);
  awards.forEach((a, i) => drawSideName(ctx, a.full_name.trim(), i * cw, cw, script));

  // ── the sponsor, on the emblem under the arch ──
  if (sponsor) {
    tracked(ctx, "IN ASSOCIATION WITH", CARD_W / 2, 1161, bodyFace(11, 700), "rgba(255,255,255,0.5)", 0.28, 11);
    drawContain(ctx, sponsor, CARD_W / 2 - 130, 1176, 260, 64);
  }

  const label = [brand.leagueName, weekLabel].filter(Boolean).join(" · ").toUpperCase();
  drawFooter(ctx, label, swish);

  drawMottle(ctx);
  drawGrain(ctx, 0.3);
  return { canvas, unaligned };
}
