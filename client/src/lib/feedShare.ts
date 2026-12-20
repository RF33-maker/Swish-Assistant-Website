import SwishMark from "@/assets/swish-mark-512.png";

/**
 * A Feed post as a picture to save and share: the post as it looks on screen
 * (its theme, the slide that's showing), with the Swish mark and site name in
 * the top right. Loaded only when someone taps Save.
 *
 * In the post's markup, `data-share-skip` leaves an element out of the picture
 * (the like and comment row, "20h ago"), `data-share-only` puts a hidden one in
 * (the date), and `data-slide-index` on a row of slides says which one is showing.
 */

/** Space around the post, and the strip the watermark sits in, in CSS pixels. */
const PAD = 16;
const STRIP = 34;
/** The mark's file has clear space around the hoop, so it's drawn larger than it reads. */
const MARK = 34;
const SITE = "swishassistant.com";

/** Wide enough to stay sharp on a phone screen or an Instagram story. */
const TARGET_WIDTH = 1200;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The Swish mark didn't load"));
    img.src = src;
  });
}

/** A theme colour as the page has it right now. */
function themeColour(el: HTMLElement, value: string, property: "color" | "backgroundColor"): string {
  const probe = document.createElement("span");
  probe.style[property] = value;
  probe.style.display = "none";
  el.appendChild(probe);
  const out = getComputedStyle(probe)[property];
  probe.remove();
  return out;
}

/** The colour behind the post: the first ancestor that paints one. */
function backdropOf(el: HTMLElement): string {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor;
    if (bg && bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg) && !/\/\s*0\)$/.test(bg)) return bg;
  }
  return themeColour(el, "var(--ch-bg, #ffffff)", "backgroundColor");
}

// ── Making the copy safe for the capture ───────────────────────────────────

/** Colour functions the capture can't read; browsers report color-mix() as color(srgb …). */
const MODERN_COLOUR = /\b(?:color|oklch|oklab|lab|lch)\([^()]*\)/g;
const hasModernColour = (value: string) => /\b(?:color|oklch|oklab|lab|lch)\(/.test(value);
/** Every style the capture reads a colour from. */
const COLOUR_PROPS = [
  "color", "background-color", "background-image", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "outline-color", "text-decoration-color", "box-shadow", "text-shadow", "-webkit-text-stroke-color",
];
const SVG_PROPS = ["color", "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "opacity", "fill-opacity", "stroke-opacity", "font-size", "font-weight", "text-anchor"];

/** Any CSS colour as plain rgba(), by painting it and reading the pixel back. */
function legacyColour(colour: string): string {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "transparent";
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = Array.from(ctx.getImageData(0, 0, 1, 1).data);
  if (a === 0) return "transparent";
  // The pixel is premultiplied by the canvas; un-multiply it for the colour itself.
  const alpha = a / 255;
  const un = (v: number) => Math.min(255, Math.round(v / alpha));
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${un(r)}, ${un(g)}, ${un(b)}, ${Math.round(alpha * 1000) / 1000})`;
}

/** A font's x-height as a share of its size, measured once per family and weight. */
const xHeights = new Map<string, number | null>();
function xHeightOf(family: string, weight: string): number | null {
  const key = `${weight} ${family}`;
  if (!xHeights.has(key)) {
    const ctx = document.createElement("canvas").getContext("2d");
    let ratio: number | null = null;
    if (ctx) {
      ctx.font = `${weight} 100px ${family}`;
      const rise = ctx.measureText("x").actualBoundingBoxAscent;
      ratio = rise > 20 && rise < 90 ? rise / 100 : null;
    }
    xHeights.set(key, ratio);
  }
  return xHeights.get(key) ?? null;
}

function prepareCopy(doc: Document, copy: HTMLElement) {
  const view = doc.defaultView;
  if (!view) return;

  copy.querySelectorAll("[data-share-skip]").forEach((n) => n.remove());
  copy.querySelectorAll<HTMLElement>("[data-share-only]").forEach((n) => { n.hidden = false; });

  // A row of slides becomes the one that's showing.
  copy.querySelectorAll<HTMLElement>("[data-slide-index]").forEach((track) => {
    const showing = Number(track.dataset.slideIndex) || 0;
    Array.from(track.children).forEach((slide, i) => { if (i !== showing) slide.remove(); });
    track.style.overflow = "visible";
    track.scrollLeft = 0;
  });

  // Nothing is mid-animation in a picture. And where the canvas can't draw the
  // condensed number font, the copy is laid out at the width it will be drawn.
  const still = doc.createElement("style");
  still.textContent =
    "*, *::before, *::after { animation: none !important; transition: none !important; }" +
    (CAN_CONDENSE ? "" : " * { font-stretch: 100% !important; }");
  doc.head.appendChild(still);

  // The site sizes its fonts by x-height (font-size-adjust), which a canvas
  // ignores, so each element gets the size its letters really are on screen.
  const sized = [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))].flatMap((el) => {
    const style = view.getComputedStyle(el);
    const adjust = parseFloat(style.getPropertyValue("font-size-adjust"));
    if (!Number.isFinite(adjust) || adjust <= 0) return [];
    const natural = xHeightOf(style.fontFamily, style.fontWeight);
    return natural ? [{ el, size: (parseFloat(style.fontSize) * adjust) / natural }] : [];
  });
  for (const { el, size } of sized) {
    el.style.setProperty("font-size-adjust", "none");
    el.style.fontSize = `${Math.round(size * 100) / 100}px`;
  }

  // A cut-off line ("League · Competition · …") is drawn a touch low and loses its feet, so it wraps instead.
  copy.querySelectorAll<HTMLElement>("[data-share-wrap]").forEach((n) => {
    n.style.overflow = "visible";
    n.style.whiteSpace = "normal";
    n.style.textOverflow = "clip";
  });

  // Other one-line, cut-off text (team names beside a score) keeps its width but
  // gets room above and below, inside its own box so nothing around it moves.
  const SLACK = 4;
  copy.querySelectorAll<HTMLElement>("*").forEach((n) => {
    if (n.dataset.shareWrap != null) return;
    const style = view.getComputedStyle(n);
    // Text held to two or three lines loses half its first line in the capture, so it's shown whole.
    const clamp = style.getPropertyValue("-webkit-line-clamp");
    if (clamp && clamp !== "none") {
      n.style.setProperty("-webkit-line-clamp", "unset");
      n.style.display = "block";
      n.style.overflow = "visible";
      return;
    }
    if (style.whiteSpace !== "nowrap" || (style.overflowX !== "hidden" && style.overflowX !== "clip")) return;
    for (const side of ["Top", "Bottom"] as const) {
      n.style[`padding${side}`] = `${parseFloat(style[`padding${side}`]) + SLACK}px`;
      n.style[`margin${side}`] = `${parseFloat(style[`margin${side}`]) - SLACK}px`;
    }
  });

  // The capture stretches a cropped <img> to its box, so a cropped one becomes a background, which it draws properly.
  copy.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
    const style = view.getComputedStyle(img);
    const fit = style.objectFit;
    const box = img.getBoundingClientRect();
    if ((fit !== "cover" && fit !== "contain") || !img.naturalWidth || !box.width || !box.height) return;
    if (Math.abs(img.naturalWidth / img.naturalHeight - box.width / box.height) < 0.02) return;
    const div = doc.createElement("div");
    div.className = img.className;
    div.style.cssText = img.style.cssText;
    div.style.width = `${box.width}px`;
    div.style.height = `${box.height}px`;
    div.style.display = style.display === "inline" ? "inline-block" : style.display;
    div.style.backgroundImage = `url("${img.currentSrc || img.src}")`;
    div.style.backgroundSize = fit;
    div.style.backgroundPosition = style.objectPosition || "50% 50%";
    div.style.backgroundRepeat = "no-repeat";
    img.replaceWith(div);
  });

  // An inline SVG is drawn on its own, away from the stylesheet, so its colours go inline.
  copy.querySelectorAll<SVGElement>("svg, svg *").forEach((el) => {
    const style = view.getComputedStyle(el);
    for (const prop of SVG_PROPS) {
      const value = style.getPropertyValue(prop);
      if (value) el.style.setProperty(prop, value);
    }
    for (const attr of ["fill", "stroke", "stop-color"]) {
      const value = el.getAttribute(attr);
      if (value?.includes("var(")) el.setAttribute(attr, style.getPropertyValue(attr === "stop-color" ? "stop-color" : attr) || value);
    }
  });

  // Newer colour functions, anywhere the capture will read a colour.
  for (const el of [doc.documentElement, doc.body, copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))]) {
    const style = view.getComputedStyle(el);
    for (const prop of COLOUR_PROPS) {
      const value = style.getPropertyValue(prop);
      if (value && hasModernColour(value)) el.style.setProperty(prop, value.replace(MODERN_COLOUR, legacyColour));
    }
  }
}

// ── The condensed number font ──────────────────────────────────────────────

/**
 * The site's numbers are Martian Mono at three-quarter width (`font-stretch:
 * 75%` in index.css). The capture sets a canvas font from the family, size and
 * weight alone, which draws them full width into space measured for the narrow
 * ones. Where the canvas has `fontStretch`, it's set alongside every font the
 * capture picks.
 */
const CONDENSED_FAMILY = /Martian Mono/i;
const fontSlot = typeof CanvasRenderingContext2D === "undefined" ? undefined : Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "font");
const CAN_CONDENSE = !!fontSlot?.set && !!fontSlot.get && "fontStretch" in CanvasRenderingContext2D.prototype;

/** Runs the capture with the condensed font drawn condensed, then puts the canvas back as it was. */
async function withCondensedNumbers<T>(run: () => Promise<T>): Promise<T> {
  if (!CAN_CONDENSE || !fontSlot) return run();
  Object.defineProperty(CanvasRenderingContext2D.prototype, "font", {
    configurable: true,
    enumerable: fontSlot.enumerable,
    get: fontSlot.get,
    set(this: CanvasRenderingContext2D, value: string) {
      fontSlot.set!.call(this, value);
      (this as CanvasRenderingContext2D & { fontStretch: string }).fontStretch = CONDENSED_FAMILY.test(value.split(",")[0]) ? "condensed" : "normal";
    },
  });
  try {
    return await run();
  } finally {
    Object.defineProperty(CanvasRenderingContext2D.prototype, "font", fontSlot);
  }
}

// ── The picture ────────────────────────────────────────────────────────────

/** The post element as a PNG, watermarked. */
export async function postImage(el: HTMLElement): Promise<Blob> {
  const width = el.offsetWidth;
  const scale = Math.min(3, Math.max(2, TARGET_WIDTH / (width + PAD * 2)));
  const background = legacyColour(backdropOf(el));
  const ink = legacyColour(themeColour(el, "var(--ch-text-2, #475569)", "color"));
  const fontFamily = getComputedStyle(el).fontFamily;

  const { default: html2canvas } = await import("html2canvas");
  const [shot, mark] = await Promise.all([
    withCondensedNumbers(() =>
      html2canvas(el, {
        backgroundColor: null,
        scale,
        useCORS: true,
        logging: false,
        onclone: (doc, copy) => prepareCopy(doc, copy),
      })),
    loadImage(SwishMark),
    document.fonts?.ready,
  ]);

  const out = document.createElement("canvas");
  out.width = Math.round((width + PAD * 2) * scale);
  out.height = Math.round(shot.height + (PAD + STRIP + PAD) * scale);
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("No canvas to draw on");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(shot, Math.round(PAD * scale), Math.round((PAD + STRIP) * scale));

  // Top right: the mark, then the site's name.
  ctx.scale(scale, scale);
  const right = width + PAD;
  const middle = PAD + STRIP / 2 - 2;
  ctx.font = `600 13px ${fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = ink;
  ctx.fillText(SITE, right, middle + 0.5);
  const textWidth = ctx.measureText(SITE).width;
  ctx.drawImage(mark, right - textWidth - 2 - MARK, middle - MARK / 2, MARK, MARK);

  return new Promise((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture didn't save"))), "image/png"));
}

/** "swish-derby-trailblazers-55-from-three.png" */
export function postImageName(headline: string): string {
  const slug = headline.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `swish-${slug || "post"}.png`;
}
