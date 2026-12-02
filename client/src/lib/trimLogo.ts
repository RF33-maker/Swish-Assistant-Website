/**
 * Crops a logo to its artwork so every logo in a card's footer fills the same box.
 *
 * Uploaded logos often carry empty margins (transparent padding, a white JPG
 * square, a black banner around a small badge). The footer sizes each logo by
 * its file, so padded ones looked smaller than the rest. This clears a flat
 * background that touches the edges, then trims to what is left.
 */
const cache = new Map<string, Promise<string>>();

const ALPHA_FLOOR = 16;
const COLOUR_TOLERANCE = 28;
const MAX_SIDE = 600;

export function trimLogo(url?: string): Promise<string> {
  if (!url) return Promise.resolve("");
  if (url.startsWith("data:")) return Promise.resolve(url);
  const cached = cache.get(url);
  if (cached) return cached;

  const job = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        resolve(trimImage(img) || url);
      } catch {
        // Tainted canvas (no CORS): keep the original file.
        resolve(url);
      }
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
  cache.set(url, job);
  return job;
}

function trimImage(img: HTMLImageElement): string | null {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h);
  const px = frame.data;

  clearEdgeBackground(px, w, h);

  let top = h, left = w, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] >= ALPHA_FLOOR) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return null;

  ctx.putImageData(frame, 0, 0);
  const cw = right - left + 1;
  const ch = bottom - top + 1;
  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  out.getContext("2d")?.drawImage(canvas, left, top, cw, ch, 0, 0, cw, ch);
  return out.toDataURL("image/png");
}

/**
 * An opaque logo whose four corners share one colour sits on a flat background
 * (white JPG, black banner). Flood-fill that colour inwards from the edges and
 * make it transparent; colour inside the artwork is not reached.
 */
function clearEdgeBackground(px: Uint8ClampedArray, w: number, h: number) {
  const corners = [0, w - 1, (h - 1) * w, (h - 1) * w + w - 1];
  if (corners.some((i) => px[i * 4 + 3] < 250)) return;
  const [r, g, b] = [px[0], px[1], px[2]];
  const near = (i: number) =>
    px[i * 4 + 3] >= 250 &&
    Math.abs(px[i * 4] - r) <= COLOUR_TOLERANCE &&
    Math.abs(px[i * 4 + 1] - g) <= COLOUR_TOLERANCE &&
    Math.abs(px[i * 4 + 2] - b) <= COLOUR_TOLERANCE;
  if (!corners.every(near)) return;

  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i] || !near(i)) continue;
    seen[i] = 1;
    px[i * 4 + 3] = 0;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
}
