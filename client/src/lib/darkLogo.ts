import { useEffect, useState } from "react";

/**
 * Is this logo mostly dark ink? A black or navy crest disappears on the dark
 * theme, so TeamLogo gives those (and only those) a faint white glow there —
 * the same lift the league landscape uses. The check samples the image once
 * on a small canvas and is cached per URL for the session. An image that
 * can't be read (no CORS) counts as not dark, so it simply isn't lifted.
 */

const cache = new Map<string, Promise<boolean>>();

function measure(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(false);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        // A logo on its own filled tile (opaque corners) already has an edge;
        // a glow would only outline the square, so leave those alone.
        const alphaAt = (x: number, y: number) => data[(y * size + x) * 4 + 3];
        const corners = [alphaAt(0, 0), alphaAt(size - 1, 0), alphaAt(0, size - 1), alphaAt(size - 1, size - 1)];
        if (corners.filter((a) => a > 200).length >= 3) return resolve(false);
        let solid = 0;
        let dark = 0;
        let light = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          solid++;
          // Relative luminance, 0–255.
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (lum < 70) dark++;
          else if (lum > 170) light++;
        }
        if (solid < 20) return resolve(false);
        // Mostly dark ink with little light in it to carry the shape.
        resolve(dark / solid > 0.45 && light / solid < 0.25);
      } catch {
        resolve(false); // tainted canvas: the host doesn't allow reading it
      }
    };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

export function isDarkLogo(url: string): Promise<boolean> {
  let hit = cache.get(url);
  if (!hit) {
    hit = measure(url);
    cache.set(url, hit);
  }
  return hit;
}

export function useIsDarkLogo(url: string | null | undefined): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(false);
    if (!url) return;
    let live = true;
    void isDarkLogo(url).then((d) => {
      if (live) setDark(d);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return dark;
}

/** The dark theme's lift for a dark logo; nothing in the light theme. */
export const DARK_LOGO_LIFT =
  "dark:[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.75))_drop-shadow(0_0_7px_rgba(255,255,255,0.32))]";
