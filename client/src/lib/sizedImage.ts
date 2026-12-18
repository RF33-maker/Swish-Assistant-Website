import { useEffect, useState } from "react";

/**
 * Logos and photos are stored at whatever size they were uploaded, so a 20px
 * icon could cost 650 kB. Vercel's image service (the "images" block in
 * vercel.json) serves a copy scaled to the size it's drawn at and keeps it on
 * the CDN. The originals are never touched.
 *
 * A replaced logo shows up once the kept copy expires: an hour, or the
 * original's own max-age when that's longer.
 *
 * Use it for images people look at. Anything drawn into a downloadable card
 * needs the original, at full size.
 */

/** Must match images.sizes in vercel.json: any other width is refused. */
const WIDTHS = [64, 128, 256, 640, 1080];
const QUALITY = 75;
/** Must match images.remotePatterns in vercel.json. */
const STORAGE = "https://omkwqpcgttrgvbhcxgqf.supabase.co/storage/v1/object/public/";

/** The app's pages are files on the phone, so there the image service needs the site's full address. */
const HOST = typeof location !== "undefined" && location.protocol === "capacitor:" ? "https://swishassistant.com" : "";

/** `px` is the size it's drawn at; the copy is at least twice that, for sharp screens. */
export function sizedImageUrl(url: string, px: number, enabled = import.meta.env.PROD): string {
  if (!enabled || !url.startsWith(STORAGE)) return url;
  // SVGs scale by themselves, GIFs may move, and .thumb/.web files are already small.
  const path = url.split(/[?#]/)[0];
  if (!/\.(png|jpe?g|webp)$/i.test(path) || /\.(thumb|web)\.webp$/i.test(path)) return url;
  const width = WIDTHS.find((w) => w >= px * 2);
  if (!width) return url;
  return `${HOST}/_vercel/image?url=${encodeURIComponent(url)}&w=${width}&q=${QUALITY}`;
}

/**
 * The sized copy for an <img>, going back to the original if the image service
 * can't supply one. `onError` returns true when it has done that, so the
 * caller only gives up once the original has failed too.
 */
export function useSizedImage(url: string | null | undefined, px: number) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  useEffect(() => { setFailedUrl(null); }, [url]);
  const sized = url ? sizedImageUrl(url, px) : null;
  const src = url && failedUrl === url ? url : sized;
  return {
    src: src ?? undefined,
    onError: (): boolean => {
      if (!url || src === url) return false;
      setFailedUrl(url);
      return true;
    },
  };
}
