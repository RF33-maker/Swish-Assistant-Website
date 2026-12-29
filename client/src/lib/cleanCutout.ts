import { useEffect, useState } from "react";

/**
 * Some saved cut-outs still carry a pale line of the old studio backdrop round
 * the player, which shows as a jagged white outline on a dark or team-coloured
 * card. This finds that line and replaces it with the player's own colour from
 * just inside, then softens the mask. A clean cut-out is left exactly as it is,
 * and the saved photo is never changed.
 */

/** The outer ring this much brighter (0–255) than the player just inside it is backdrop, not the player. */
const HALO = 25;
/** How far in from the edge the backdrop's colour can reach, in working pixels. */
const BAND = 4;
/** The longest side the cleaning works at: three times the size a card shows it. */
const WORK_SIZE = 480;

/** Cleans RGBA pixels in place. False when there was no halo and nothing was touched. */
export function cleanCutoutPixels(data: Uint8ClampedArray, w: number, h: number): boolean {
  const n = w * h;
  // How many pixels in from the outline each pixel is, as far as it matters. The
  // picture's own border isn't outline: a body that runs off the foot stays whole.
  const deep = BAND + 5;
  const depth = new Uint8Array(n).fill(deep);
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 128) { depth[i] = 0; front.push(i); }
  if (!front.length || front.length === n) return false;
  const rings: number[][] = [];
  const around = (i: number, visit: (j: number) => void) => {
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) visit(i + dy * w + dx);
    }
  };
  for (let d = 1; d < deep; d++) {
    const next: number[] = [];
    for (const i of front) around(i, (j) => { if (depth[j] > d) { depth[j] = d; next.push(j); } });
    rings[d] = next;
    front = next;
  }

  const brightness = (from: number, to: number) => {
    let sum = 0;
    let count = 0;
    for (let d = from; d <= to; d++) for (const i of rings[d]) {
      sum += 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
      count++;
    }
    return count ? sum / count : 0;
  };
  if (brightness(1, 1) - brightness(BAND + 1, BAND + 3) < HALO) return false;

  // From the inside out, each pixel in the band takes the colour of its deeper neighbours.
  for (let d = BAND; d >= 1; d--) for (const i of rings[d]) {
    let r = 0, g = 0, b = 0, c = 0;
    around(i, (j) => {
      if (depth[j] <= d) return;
      r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; c++;
    });
    if (!c) continue;
    data[i * 4] = r / c; data[i * 4 + 1] = g / c; data[i * 4 + 2] = b / c;
  }

  // Bring the mask in by a pixel and soften it, so the outline is smooth instead of stepped.
  const hard = new Uint8Array(n);
  for (let i = 0; i < n; i++) hard[i] = depth[i] > 1 ? 255 : 0;
  for (let d = 1; d <= 3; d++) for (const i of rings[d]) {
    let sum = hard[i] * 4;
    let weight = 4;
    around(i, (j) => { const near = Math.abs(j - i) === 1 || Math.abs(j - i) === w ? 2 : 1; sum += hard[j] * near; weight += near; });
    data[i * 4 + 3] = sum / weight;
  }
  for (let i = 0; i < n; i++) if (depth[i] === 0) data[i * 4 + 3] = 0;
  return true;
}

const cache = new Map<string, Promise<string>>();

function clean(url: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scale = Math.min(1, WORK_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(url);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (!cleanCutoutPixels(pixels.data, canvas.width, canvas.height)) return resolve(url);
        ctx.putImageData(pixels, 0, 0);
        canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : url), "image/png");
      } catch {
        resolve(url); // The host doesn't let the page read it: show it as it is.
      }
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
}

/** A cut-out's address with any pale outline cleaned off, or null while it is being checked. */
export function useCleanCutout(url: string | null, isCutout: boolean): string | null {
  const [done, setDone] = useState<{ from: string; url: string } | null>(null);
  useEffect(() => {
    if (!url || !isCutout) return;
    let live = true;
    let hit = cache.get(url);
    if (!hit) cache.set(url, (hit = clean(url)));
    void hit.then((cleaned) => { if (live) setDone({ from: url, url: cleaned }); });
    return () => { live = false; };
  }, [url, isCutout]);
  if (!url || !isCutout) return url;
  return done?.from === url ? done.url : null;
}
