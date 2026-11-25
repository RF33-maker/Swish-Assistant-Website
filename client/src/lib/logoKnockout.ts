/**
 * A team logo with its white backdrop taken out, for drawing on a coloured
 * floor (the app's branded court). White joined to the image's outside edge
 * goes clear: a white square, or the white sticker outline round a badge.
 * White inside the artwork stays, such as letter fills or a ball's panels.
 * No colour is changed. If the image can't be read, or the logo itself is white
 * (nothing would be left), the original URL comes back.
 */

/** Every channel at least this counts as background white. */
const WHITE = 228;
/** Light pixels on the artwork's edge (anti-aliasing) fade out between SOFT and WHITE. */
const SOFT = 170;
/** Big source files are scaled down first; the court draws the logo far smaller. */
const MAX_SIDE = 640;

const cache = new Map<string, Promise<string>>();

export function logoWithoutWhiteBackdrop(url: string): Promise<string> {
  let hit = cache.get(url);
  if (!hit) {
    hit = knockout(url).catch(() => url);
    cache.set(url, hit);
  }
  return hit;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("logo did not load"));
    img.src = url;
  });
}

async function knockout(url: string): Promise<string> {
  const img = await loadImage(url);
  if (!img.naturalWidth || !img.naturalHeight) return url;
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return url;
  ctx.drawImage(img, 0, 0, w, h);
  // Throws when the image can't be read across origins; the caller falls back.
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;

  const isBackdrop = (i: number) =>
    px[i * 4 + 3] < 16 || Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) >= WHITE;

  // Flood in from the edges through clear and white pixels.
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const push = (i: number) => {
    if (!seen[i] && isBackdrop(i)) {
      seen[i] = 1;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  let cleared = 0;
  while (top) {
    const i = stack[--top];
    if (px[i * 4 + 3] >= 16) {
      px[i * 4 + 3] = 0;
      cleared++;
    }
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  if (!cleared) return url;
  // A white logo on a clear background would be wiped out entirely: keep it as it was.
  let kept = 0;
  for (let i = 0; i < w * h; i++) if (px[i * 4 + 3] >= 16) kept++;
  if (kept < w * h * 0.03) return url;

  // Soften the light fringe left round the artwork so no white halo shows.
  for (let i = 0; i < w * h; i++) {
    if (seen[i]) continue;
    const a = px[i * 4 + 3];
    if (!a) continue;
    const m = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    if (m <= SOFT) continue;
    const x = i % w;
    const nearBackdrop =
      (x > 0 && seen[i - 1]) || (x < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w]);
    if (nearBackdrop) px[i * 4 + 3] = Math.round((a * (WHITE - Math.min(m, WHITE))) / (WHITE - SOFT));
  }
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}
