import type { ImgHTMLAttributes } from "react";
import { useSizedImage } from "@/lib/sizedImage";

interface SizedImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string;
  /** The largest size it's drawn at, in CSS pixels. */
  px: number;
}

/** An <img> that downloads a copy scaled to the size it's drawn at. See lib/sizedImage. */
export function SizedImage({ src, px, onError, ...rest }: SizedImageProps) {
  const image = useSizedImage(src, px);
  return <img {...rest} src={image.src} onError={(event) => { if (!image.onError()) onError?.(event); }} />;
}
