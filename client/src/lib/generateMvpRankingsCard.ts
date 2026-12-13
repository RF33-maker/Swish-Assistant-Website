/**
 * MVP Power Rankings: ten players on one staircase that climbs from a small number 10 to a tall
 * number 1 across two Instagram slides (1080×1350 each). Both slides are drawn as one wide
 * picture, so the wall, the steps and any player standing over the join line up when swiped.
 *
 * Loading (`prepareMvpRankings`) is separate from drawing (`drawMvpRankings`), so a player can
 * be dragged about the card without waiting for anything.
 */
import swishLogoSrc from "@/assets/Swish Assistant Logo.png";
import { body, display, drawGrain, ensureCardFonts, fitText, hexToRgb } from "@/lib/cardCanvasKit";
import { readLogo } from "@/lib/cardStyle";
import { sticker, solidShape, trimmedLayer } from "@/lib/generateGroupPerformanceCard";
import { CARD_H, CARD_W, drawTextTop, fetchImg, initialsOf, type TextOpts } from "@/lib/generateWeeklyCards";
import { teamCardColour } from "@/lib/generateTeamLeadersDesigns";

export const MVP_SPOTS = 10;
export const MVP_W = CARD_W * 2;
export const MVP_H = CARD_H;

/** Where a picture sits. The moves are fractions of the player's height, so they hold when the player changes spot. */
export type MvpFraming = { zoom: number; x: number; y: number; flip: boolean; front: boolean };
export const MVP_REST: MvpFraming = { zoom: 1, x: 0, y: 0, flip: false, front: false };

export type MvpPicture = {
  url: string;
  /** The part of the file that stands on the step (pixels); worked out from the picture when missing. */
  base?: { x: number; y: number; w: number; h: number };
  nudge?: number;
};

export type MvpSpot = {
  firstName: string;
  surname: string;
  team: string;
  pts: string;
  reb: string;
  ast: string;
  record: string;
  logoUrl?: string | null;
  /** A colour picked by hand for the step; the club's own otherwise. */
  colour?: string | null;
  picture: MvpPicture | null;
};

export type MvpCard = {
  title: string;
  competition: string;
  season: string;
  note: string;
  competitionLogoUrl?: string | null;
  /** Number 1 first. */
  spots: MvpSpot[];
};

/** Clubs whose step colour reads better than the one their logo would give. */
const CLUB_COLOURS: Record<string, string> = {
  "Reading Rockets": "#c8102e",
  "Newcastle Knights": "#123f69",
  "Worthing Thunder": "#0f6ba6",
  "Birmingham Rockets": "#33286f",
  "Essex Rebels": "#24242a",
};
/** Logos that already hold their own edge on the step's colour. */
const NO_KEYLINE = new Set(["Reading Rockets", "Essex Rebels"]);

type Figure = {
  img: HTMLImageElement;
  art: HTMLCanvasElement;
  base: { x: number; y: number; w: number; h: number };
  nudge: number;
  /** Where the body's weight is across the picture (0 to 1): the line it is flipped about, so the player turns on the spot. */
  centre: number;
  cut: boolean;
};

type Ready = {
  card: MvpCard;
  swish: HTMLImageElement | null;
  league: HTMLImageElement | null;
  ghost: HTMLCanvasElement | null;
  spots: { colour: string; key: HTMLCanvasElement | null; tonal: HTMLCanvasElement | null; figure: Figure | null }[];
};

const INK = "#15161a";
const STEP_W = MVP_W / MVP_SPOTS;
/** How tall each player stands, number 1 first. */
export const MVP_HEIGHTS = [505, 440, 380, 312, 312, 300, 285, 275, 268, 262];
/** Back to front: the order that keeps every face clear at rest. */
const ORDER = [8, 9, 7, 6, 5, 1, 2, 3, 4, 0];
const stepX = (i: number) => (MVP_SPOTS - 1 - i) * STEP_W;
const stepTop = (i: number) => 520 + 33 * i;

type Ctx = CanvasRenderingContext2D;

function mix(hex: string, to: number, k: number): string {
  return `rgb(${hexToRgb(hex).map((v) => Math.round(v + (to - v) * k)).join(",")})`;
}

function canvasOf(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const x = c.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  return [c, x];
}

/** How far across a cut-out its body sits: the average of everything drawn on, above the step. */
function bodyCentre(art: HTMLCanvasElement, baseBottom: number): number {
  const n = 96;
  const [, x] = canvasOf(n, n);
  x.drawImage(art, 0, 0, art.width, baseBottom, 0, 0, n, n);
  let sum = 0;
  let weight = 0;
  try {
    const { data } = x.getImageData(0, 0, n, n);
    for (let i = 3; i < data.length; i += 4) {
      sum += data[i] * (((i >> 2) % n) + 0.5);
      weight += data[i];
    }
  } catch {
    return 0.5;
  }
  return weight ? sum / weight / n : 0.5;
}

/**
 * Reads a picture once. A cut-out stands on its step in its own outline; a plain photo has no
 * outline, so it is shown in a window the width of the step.
 */
async function loadFigure(p: MvpPicture): Promise<Figure | null> {
  const img = await fetchImg(p.url);
  if (!img) return null;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (p.base) {
    const [art, x] = canvasOf(iw, ih);
    x.drawImage(img, 0, 0);
    return { img, art, base: p.base, nudge: p.nudge ?? 0, centre: bodyCentre(art, p.base.y + p.base.h), cut: true };
  }
  const r = readLogo(img);
  if (r.boxed) {
    const k = Math.min(1, 1800 / Math.max(iw, ih));
    const [art, x] = canvasOf(iw * k, ih * k);
    x.drawImage(img, 0, 0, art.width, art.height);
    return { img, art, base: { x: 0, y: 0, w: art.width, h: art.height }, nudge: 0, centre: 0.5, cut: false };
  }
  const art = trimmedLayer(img, 1500, 1500);
  // A full-length figure stands on its step from about the thigh, like the others.
  const h = art.height > art.width * 1.7 ? art.height * 0.6 : art.height;
  const x = art.getContext("2d")!;
  // Falls into shade at the foot, so a straight crop does not look like one.
  x.globalCompositeOperation = "source-atop";
  const g = x.createLinearGradient(0, h * 0.84, 0, h);
  g.addColorStop(0, "rgba(10,8,8,0)");
  g.addColorStop(1, "rgba(10,8,8,0.42)");
  x.fillStyle = g;
  x.fillRect(0, h * 0.84, art.width, art.height);
  return { img, art, base: { x: 0, y: 0, w: art.width, h }, nudge: 0, centre: bodyCentre(art, h), cut: true };
}

const figures = new Map<string, Promise<Figure | null>>();
function figureFor(p: MvpPicture | null): Promise<Figure | null> {
  if (!p) return Promise.resolve(null);
  let known = figures.get(p.url);
  if (!known) {
    known = loadFigure(p).then((f) => {
      if (!f) figures.delete(p.url);
      return f;
    });
    figures.set(p.url, known);
  }
  return known;
}

type ClubArt = { colour: string; key: HTMLCanvasElement | null; tonal: HTMLCanvasElement | null };
const clubs = new Map<string, Promise<ClubArt>>();
function clubArt(team: string, logoUrl: string | null | undefined): Promise<ClubArt> {
  const id = `${team}|${logoUrl || ""}`;
  let known = clubs.get(id);
  if (!known) {
    known = (async () => {
      const logo = await fetchImg(logoUrl);
      const colour = CLUB_COLOURS[team] ?? (await teamCardColour(logoUrl));
      if (!logo) return { colour, key: null, tonal: null };
      const plain = trimmedLayer(logo, 400, 400);
      return {
        colour,
        key: NO_KEYLINE.has(team) || readLogo(logo).boxed ? plain : sticker(plain, 9),
        // The mark in greys, for the big faint copy on the step.
        tonal: greyed(plain),
      };
    })();
    clubs.set(id, known);
  }
  return known;
}

function greyed(src: HTMLCanvasElement): HTMLCanvasElement {
  const [c, x] = canvasOf(src.width, src.height);
  x.drawImage(src, 0, 0);
  try {
    const d = x.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.min(255, (0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2]) * 1.5);
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    }
    x.putImageData(d, 0, 0);
  } catch {
    // a logo the canvas can't read back stays in colour; at this strength it barely shows
  }
  return c;
}

/** Loads everything the card needs. */
export async function prepareMvpRankings(card: MvpCard): Promise<Ready> {
  const [, swish, league, spots] = await Promise.all([
    ensureCardFonts(),
    fetchImg(swishLogoSrc),
    fetchImg(card.competitionLogoUrl),
    Promise.all(
      card.spots.map(async (s) => {
        const [club, figure] = await Promise.all([clubArt(s.team, s.logoUrl), figureFor(s.picture)]);
        return { ...club, colour: s.colour || club.colour, figure };
      }),
    ),
  ]);
  return { card, swish, league, spots, ghost: swish ? solidShape(trimmedLayer(swish, 1000, 1000), "#4a4640", 2) : null };
}
export type MvpReady = Ready;

export type MvpBox = { x: number; y: number; w: number; h: number };

/** Where a player's picture lands on the two-slide picture. */
export function mvpFigureBox(ready: Ready, i: number, f: MvpFraming): MvpBox | null {
  const fig = ready.spots[i]?.figure;
  if (!fig) return null;
  const h = MVP_HEIGHTS[i];
  const cx = stepX(i) + STEP_W / 2 + (fig.nudge + f.x) * h;
  if (!fig.cut) {
    // The photo fills its window at 100%; the window itself is drawn by the card.
    const k = Math.max(STEP_W / fig.base.w, h / fig.base.h) * f.zoom;
    const w = fig.art.width * k;
    const ph = fig.art.height * k;
    const left = Math.min(stepX(i), Math.max(stepX(i) + STEP_W - w, cx - w / 2));
    const top = Math.min(stepTop(i) - h, Math.max(stepTop(i) - ph, stepTop(i) - h + (h - ph) * 0.25 + f.y * h));
    return { x: left, y: top, w, h: ph };
  }
  // A wide picture (a head-and-shoulders, mostly) is held to the width of its step and a bit, so heads stay of a size.
  const wide = fig.base.w / fig.base.h > 0.95 && fig.nudge === 0 && !ready.card.spots[i].picture?.base;
  const k = Math.min(h / fig.base.h, wide ? (STEP_W * (1.02 + (MVP_SPOTS - i) * 0.025)) / fig.base.w : Infinity) * f.zoom;
  return {
    x: cx - (fig.base.x + fig.base.w / 2) * k + (f.flip ? (2 * fig.centre - 1) * fig.art.width * k : 0),
    y: stepTop(i) + 2 - (fig.base.y + fig.base.h) * k + f.y * h,
    w: fig.art.width * k,
    h: fig.art.height * k,
  };
}

/** The part of a picture that can be seen: its photo window, or all of it above the foot of the card. */
export function mvpVisibleBox(ready: Ready, i: number, f: MvpFraming): MvpBox | null {
  const fig = ready.spots[i]?.figure;
  const b = mvpFigureBox(ready, i, f);
  if (!fig || !b) return null;
  if (!fig.cut) return { x: stepX(i), y: stepTop(i) - MVP_HEIGHTS[i], w: STEP_W, h: MVP_HEIGHTS[i] };
  return { ...b, h: Math.max(40, Math.min(b.h, stepTop(i) - b.y)) };
}

const drawOrder = (framings: MvpFraming[]) => [...ORDER.filter((i) => !framings[i]?.front), ...ORDER.filter((i) => framings[i]?.front)];

/** The spot under a point: the picture on top there, or the step itself. */
export function mvpSpotAt(ready: Ready, framings: MvpFraming[], x: number, y: number): number | null {
  const step = MVP_SPOTS - 1 - Math.floor(x / STEP_W);
  if (step < 0 || step >= ready.spots.length) return null;
  if (y >= stepTop(step)) return step;
  for (const i of drawOrder(framings).reverse()) {
    const fig = ready.spots[i]?.figure;
    const f = framings[i] ?? MVP_REST;
    const b = mvpFigureBox(ready, i, f);
    const seen = mvpVisibleBox(ready, i, f);
    if (!fig || !b || !seen || x < seen.x || x > seen.x + seen.w || y < seen.y || y > seen.y + seen.h) continue;
    if (!fig.cut) return i;
    const u = (x - b.x) / b.w;
    const px = Math.floor((f.flip ? 1 - u : u) * fig.art.width);
    const py = Math.floor(((y - b.y) / b.h) * fig.art.height);
    try {
      if (fig.art.getContext("2d")!.getImageData(px, py, 1, 1).data[3] > 40) return i;
    } catch {
      return i;
    }
  }
  return null;
}

const T = drawTextTop;

function fitArt(ctx: Ctx, art: HTMLCanvasElement | HTMLImageElement, cx: number, cy: number, w: number, h: number) {
  const aw = art instanceof HTMLImageElement ? art.naturalWidth : art.width;
  const ah = art instanceof HTMLImageElement ? art.naturalHeight : art.height;
  const k = Math.min(w / aw, h / ah);
  ctx.drawImage(art, cx - (aw * k) / 2, cy - (ah * k) / 2, aw * k, ah * k);
}

/** The Swish and competition marks with a cross between them. */
function lockUp(ctx: Ctx, d: Ready, x: number, cy: number) {
  if (d.swish) fitArt(ctx, d.swish, x + 30, cy, 60, 68);
  if (!d.league) return;
  if (d.swish) {
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x + 77, cy - 6);
    ctx.lineTo(x + 89, cy + 6);
    ctx.moveTo(x + 89, cy - 6);
    ctx.lineTo(x + 77, cy + 6);
    ctx.stroke();
    ctx.restore();
  }
  fitArt(ctx, d.league, x + (d.swish ? 138 : 34), cy, 68, 68);
}

const heavy = (size: number): TextOpts => display(size, 900, { color: INK });

/** Sets lines of heavy type, one size, from a cap top; returns the bottom of the last. */
function headline(ctx: Ctx, lines: string[], x: number, top: number, maxW: number, size: number): number {
  const s = Math.min(...lines.map((l) => fitText(ctx, l, maxW, size, 40, heavy)));
  const track = `${-0.025 * s}px`;
  ctx.save();
  if ("letterSpacing" in ctx) (ctx as any).letterSpacing = track;
  lines.forEach((l, i) => T(ctx, l, x, top + i * s * 0.79, heavy(s)));
  ctx.restore();
  return top + (lines.length - 1) * s * 0.79 + s * 0.7;
}

function drawWall(ctx: Ctx, d: Ready) {
  const g = ctx.createLinearGradient(0, 0, MVP_W, 0);
  g.addColorStop(0, "#dcd8cf");
  g.addColorStop(0.45, "#ebe7df");
  g.addColorStop(1, "#e4dfd5");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, MVP_W, MVP_H);
  ctx.save();
  ctx.translate(1620, 250);
  ctx.scale(1, 900 / 1250);
  const l = ctx.createRadialGradient(0, 0, 0, 0, 0, 875);
  l.addColorStop(0, "rgba(255,253,248,1)");
  l.addColorStop(1, "rgba(255,253,248,0)");
  ctx.fillStyle = l;
  ctx.fillRect(-1620, -2000, MVP_W, 4000);
  ctx.restore();
  if (d.ghost) {
    ctx.save();
    ctx.globalAlpha = 0.075;
    fitArt(ctx, d.ghost, 1200, 315, 1010, 1010);
    ctx.restore();
  }
}

function drawFigure(ctx: Ctx, d: Ready, i: number, f: MvpFraming, scale: number) {
  const spot = d.spots[i];
  const h = MVP_HEIGHTS[i];
  const x = stepX(i);
  const top = stepTop(i);
  const b = mvpFigureBox(d, i, f);
  if (!spot.figure || !b) {
    // Nobody on file: their initials on the step, so the gap is plain to see.
    T(ctx, initialsOf(`${d.card.spots[i].firstName} ${d.card.spots[i].surname}`), x + STEP_W / 2, top - 130, display(110, 800, { align: "center", color: INK, alpha: 0.18 }));
    return;
  }
  ctx.save();
  if (!spot.figure.cut) {
    ctx.beginPath();
    ctx.rect(x, top - h, STEP_W, h + 2);
    ctx.clip();
  } else {
    // Shadows ignore the canvas scale, so they are sized for it here.
    ctx.shadowColor = "rgba(30,22,14,0.36)";
    ctx.shadowBlur = 26 * scale;
    ctx.shadowOffsetX = -7 * scale;
    ctx.shadowOffsetY = 9 * scale;
  }
  if (f.flip) {
    ctx.translate(b.x * 2 + b.w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(spot.figure.art, b.x, b.y, b.w, b.h);
  ctx.restore();
}

function drawStep(ctx: Ctx, d: Ready, i: number) {
  const spot = d.spots[i];
  const s = d.card.spots[i];
  const x = stepX(i);
  const top = stepTop(i);
  const h = MVP_H - top;
  const mid = x + STEP_W / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, top, STEP_W, h);
  ctx.clip();
  const g = ctx.createLinearGradient(0, top, 0, MVP_H);
  g.addColorStop(0, mix(spot.colour, 255, 0.13));
  g.addColorStop(0.34, spot.colour);
  g.addColorStop(1, mix(spot.colour, 0, 0.34));
  ctx.fillStyle = g;
  ctx.fillRect(x, top, STEP_W, h);
  if (spot.tonal) {
    ctx.globalAlpha = 0.08;
    fitArt(ctx, spot.tonal, x + STEP_W * 0.78, top + h * 0.4, 400, 400);
    ctx.globalAlpha = 1;
  }
  // The taller step beside it throws a shadow down its right edge.
  const sh = ctx.createLinearGradient(x + STEP_W, 0, x + STEP_W - 44, 0);
  sh.addColorStop(0, `rgba(0,0,0,${i ? 0.34 : 0.12})`);
  sh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = sh;
  ctx.fillRect(x, top, STEP_W, h);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(x, top, 1, h);
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fillRect(x, top, STEP_W, 3);
  ctx.restore();

  // The rank, growing towards number 1.
  const size = 124 + (MVP_SPOTS - 1 - i) * 9.5;
  T(ctx, String(i + 1), mid, top + 26, display(size, 900, { align: "center", color: "#ffffff" }));
  const logoTop = top + 16 + size * 0.8 + 6;
  if (spot.key) {
    ctx.save();
    fitArt(ctx, spot.key, mid, (logoTop + 1046) / 2, 150, Math.min(148, 1046 - logoTop - 4));
    ctx.restore();
  }

  T(ctx, s.firstName, mid, 1053, display(28, 600, { align: "center", color: "#ffffff" }));
  const last = s.surname.toUpperCase();
  const ls = fitText(ctx, last, STEP_W - 14, 45, 20, (z) => display(z, 800));
  T(ctx, last, mid, 1100 - ls * 0.35, display(ls, 800, { align: "center", color: "#ffffff" }));

  [["PTS", s.pts], ["REB", s.reb], ["AST", s.ast], ["W–L", s.record]].forEach(([label, value], r) => {
    const y = 1134 + r * 46;
    ctx.fillStyle = "rgba(255,255,255,0.32)";
    ctx.fillRect(x + 30, y, STEP_W - 60, 1);
    T(ctx, label, x + 30, y + 16, display(23, 600, { color: "#ffffff" }));
    T(ctx, value, x + STEP_W - 30, y + 11, display(37, 800, { align: "right", color: "#ffffff" }));
  });
}

/** Draws both slides, side by side, onto a canvas of any scale. */
export function drawMvpRankings(canvas: HTMLCanvasElement, d: Ready, framings: MvpFraming[], scale: number) {
  const w = Math.round(MVP_W * scale);
  const h = Math.round(MVP_H * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = "high";

  drawWall(ctx, d);
  const n = d.spots.length;
  drawOrder(framings).filter((i) => i < n).forEach((i) => drawFigure(ctx, d, i, framings[i] ?? MVP_REST, scale));
  for (let i = n - 1; i >= 0; i -= 1) drawStep(ctx, d, i);

  const words = d.card.title.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const stacked = words.length <= 3 ? words : [words.slice(0, -2).join(" "), ...words.slice(-2)];
  if (words.length) headline(ctx, stacked, 58, 67, 620, 160);
  const sub = display(32, 700, { color: INK });
  T(ctx, d.card.competition, 60, 448, { ...sub, size: fitText(ctx, d.card.competition, 600, 32, 18, (z) => display(z, 700)) });
  T(ctx, d.card.season, 60, 484, sub);
  lockUp(ctx, d, 852, 96);

  const two = words.length > 1 ? [words.slice(0, -1).join(" "), words[words.length - 1]] : words;
  lockUp(ctx, d, CARD_W + 58, 76);
  if (two.length) headline(ctx, two, CARD_W + 57, 123, 430, 98);
  d.card.note.split("\n").slice(0, 3).forEach((l, i) => T(ctx, l, CARD_W + 60, 282 + i * 20, body(15, 500, { color: "#45474e" })));

  // Grain, a card at a time.
  drawGrain(ctx, 0.07);
  ctx.save();
  ctx.translate(CARD_W, 0);
  drawGrain(ctx, 0.07);
  ctx.restore();
}

/** One finished slide (0: numbers 10 to 6, 1: numbers 5 to 1) at twice Instagram's size. */
export function mvpSlide(d: Ready, framings: MvpFraming[], slide: 0 | 1): HTMLCanvasElement {
  const scale = 2;
  const both = document.createElement("canvas");
  drawMvpRankings(both, d, framings, scale);
  const [c, x] = canvasOf(CARD_W * scale, CARD_H * scale);
  x.drawImage(both, -slide * CARD_W * scale, 0);
  both.width = both.height = 0;
  return c;
}
