/**
 * Bakes the historic overlay's archive look (warm monochrome) into a photo.
 * html2canvas ignores CSS `filter`, so exported PNGs need the pixels changed;
 * the on-screen card uses the matching CSS filter instead.
 */
const cache = new Map<string, Promise<string>>();

export function bakeArchivePhoto(url?: string): Promise<string | undefined> {
  if (!url) return Promise.resolve(url);
  const cached = cache.get(url);
  if (cached) return cached;

  const job = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(url);
        ctx.drawImage(img, 0, 0);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const px = frame.data;
        for (let i = 0; i < px.length; i += 4) {
          // Luminance, then a little contrast and a slight darken.
          let y = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          y = ((y / 255 - 0.5) * 1.08 + 0.5) * 255 * 0.94;
          // Faint warm tint so it reads as archive rather than plain grey.
          px[i] = Math.min(255, Math.max(0, y * 1.04 + 4));
          px[i + 1] = Math.min(255, Math.max(0, y * 1.0 + 1));
          px[i + 2] = Math.min(255, Math.max(0, y * 0.9));
        }
        ctx.putImageData(frame, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        // Tainted canvas (no CORS) — fall back to the original photo.
        resolve(url);
      }
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
  cache.set(url, job);
  return job;
}
