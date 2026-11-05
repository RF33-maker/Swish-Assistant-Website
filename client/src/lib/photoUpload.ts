import { supabase } from "@/lib/supabase";
import { PHOTO_COLUMNS, type Photo, type PhotoPermission } from "@/lib/mediaSpotlight";

/**
 * Photo uploads, done in the browser.
 *
 * The site runs on serverless functions with a request limit of a few MB, so
 * a 25 MB original can't pass through the API. Instead the browser sends the
 * original straight to the private photo-originals bucket, and makes the
 * resized variants the site shows (thumb 400px, medium 1200px, large 2000px)
 * itself, uploading those to the public photo-web bucket. Re-encoding through
 * a canvas drops the EXIF block, so no camera or location data reaches the
 * public copies. Storage policies let a photographer write only under their
 * own folder.
 */

export const ORIGINAL_BUCKET = "photo-originals";
export const WEB_BUCKET = "photo-web";
export const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024;

export const VARIANTS = { thumb: 400, medium: 1200, large: 2000 } as const;
export type VariantName = keyof typeof VARIANTS;

export interface PreparedImage {
  width: number;
  height: number;
  dominantColor: string;
  variantExt: "webp" | "jpg";
  variants: Record<VariantName, Blob>;
}

const ACCEPTED = /^image\/(jpeg|png|webp|heic|heif)$/i;

export function acceptsFile(file: File): string | null {
  if (!ACCEPTED.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return "Only JPEG, PNG, WebP or HEIC images.";
  if (file.size > MAX_ORIGINAL_BYTES) return "Files must be 30 MB or smaller.";
  return null;
}

/** Decodes through an <img>, which honours EXIF orientation in every modern browser. */
function decode(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This browser can't read that image. Try a JPEG."));
    };
    img.src = url;
  });
}

/** Scales down in halves for a clean result, then to the exact width. */
function downscale(source: CanvasImageSource, srcW: number, srcH: number, targetW: number): HTMLCanvasElement {
  let w = srcW;
  let h = srcH;
  let current: CanvasImageSource = source;
  while (w / 2 > targetW) {
    const c = document.createElement("canvas");
    c.width = Math.round(w / 2);
    c.height = Math.round(h / 2);
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(current, 0, 0, c.width, c.height);
    current = c;
    w = c.width;
    h = c.height;
  }
  const out = document.createElement("canvas");
  out.width = Math.min(targetW, w);
  out.height = Math.round((out.width / w) * h);
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(current, 0, 0, out.width, out.height);
  return out;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function averageColor(canvas: HTMLCanvasElement): string {
  const c = document.createElement("canvas");
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, 1, 1);
  const px = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Reads the image and makes the three web variants. */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const img = await decode(file);
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!width || !height) throw new Error("Couldn't read the image size.");

  // Encode WebP where the browser can; older Safari gives back a PNG for a
  // WebP request, so fall back to JPEG there and say so in variant_ext.
  let variantExt: "webp" | "jpg" = "webp";
  const encode = async (canvas: HTMLCanvasElement): Promise<Blob> => {
    if (variantExt === "webp") {
      const webp = await toBlob(canvas, "image/webp", 0.82);
      if (webp && webp.type === "image/webp") return webp;
      variantExt = "jpg";
    }
    const jpg = await toBlob(canvas, "image/jpeg", 0.86);
    if (!jpg) throw new Error("Couldn't encode the image.");
    return jpg;
  };

  const large = downscale(img, width, height, VARIANTS.large);
  const medium = downscale(large, large.width, large.height, VARIANTS.medium);
  const thumb = downscale(medium, medium.width, medium.height, VARIANTS.thumb);
  const dominantColor = averageColor(thumb);

  // Settle the format on the first encode so all three match.
  const largeBlob = await encode(large);
  const mediumBlob = await encode(medium);
  const thumbBlob = await encode(thumb);

  return { width, height, dominantColor, variantExt, variants: { thumb: thumbBlob, medium: mediumBlob, large: largeBlob } };
}

const extOf = (file: File) => {
  const m = file.name.match(/\.([a-z0-9]+)$/i);
  const ext = (m?.[1] || "").toLowerCase();
  if (ext) return ext === "jpeg" ? "jpg" : ext;
  return file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
};

export interface UploadFields {
  caption?: string;
  event_name?: string;
  taken_at?: string | null;
  permission: PhotoPermission;
  is_public?: boolean;
  is_showcase?: boolean;
}

/** Sends the original and the variants up, then records the photo. */
export async function uploadPhoto(
  photographerId: string,
  file: File,
  prepared: PreparedImage,
  fields: UploadFields,
  onProgress?: (step: string) => void,
): Promise<Photo> {
  const photoId = crypto.randomUUID();
  const originalPath = `${photographerId}/${photoId}.${extOf(file)}`;
  const webPath = `${photographerId}/${photoId}`;
  const mime = prepared.variantExt === "webp" ? "image/webp" : "image/jpeg";

  onProgress?.("Uploading original");
  const { error: origErr } = await supabase.storage
    .from(ORIGINAL_BUCKET)
    .upload(originalPath, file, { contentType: file.type || "image/jpeg", cacheControl: "31536000", upsert: false });
  if (origErr) throw new Error(`Original upload failed: ${origErr.message}`);

  for (const name of Object.keys(VARIANTS) as VariantName[]) {
    onProgress?.(`Uploading ${name}`);
    const { error } = await supabase.storage
      .from(WEB_BUCKET)
      .upload(`${webPath}/${name}.${prepared.variantExt}`, prepared.variants[name], { contentType: mime, cacheControl: "31536000", upsert: true });
    if (error) throw new Error(`${name} upload failed: ${error.message}`);
  }

  onProgress?.("Saving");
  const { data, error } = await supabase
    .from("photos")
    .insert({
      id: photoId,
      photographer_id: photographerId,
      storage_path: originalPath,
      web_path: webPath,
      variant_ext: prepared.variantExt,
      width: prepared.width,
      height: prepared.height,
      file_size: file.size,
      mime_type: file.type || null,
      dominant_color: prepared.dominantColor,
      caption: fields.caption?.trim() || null,
      event_name: fields.event_name?.trim() || null,
      taken_at: fields.taken_at || null,
      permission: fields.permission,
      is_public: fields.is_public ?? true,
      is_showcase: fields.is_showcase ?? false,
      consent_at: new Date().toISOString(),
    })
    .select(PHOTO_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as Photo;
}

/** Removes a photo's files and row. */
export async function deletePhoto(photo: Photo): Promise<void> {
  await supabase.storage.from(WEB_BUCKET).remove(["thumb", "medium", "large"].map((n) => `${photo.web_path}/${n}.${photo.variant_ext}`));
  await supabase.storage.from(ORIGINAL_BUCKET).remove([photo.storage_path]);
  const { error } = await supabase.from("photos").delete().eq("id", photo.id);
  if (error) throw new Error(error.message);
}

/** A square avatar, 512px, into the public bucket under the photographer's folder. */
export async function uploadAvatar(photographerId: string, file: File): Promise<string> {
  const img = await decode(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, side, side, 0, 0, 512, 512);
  let blob = await toBlob(canvas, "image/webp", 0.85);
  let ext = "webp";
  if (!blob || blob.type !== "image/webp") {
    blob = await toBlob(canvas, "image/jpeg", 0.88);
    ext = "jpg";
  }
  if (!blob) throw new Error("Couldn't encode the avatar.");
  const path = `${photographerId}/avatar-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(WEB_BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: "31536000", upsert: true });
  if (error) throw new Error(error.message);
  return path;
}

/** A short-lived link to the full-quality original, for the photographer and admins only. */
export async function originalDownloadUrl(photo: Photo): Promise<string> {
  const { data, error } = await supabase.storage.from(ORIGINAL_BUCKET).createSignedUrl(photo.storage_path, 60 * 10, { download: true });
  if (error || !data) throw new Error(error?.message || "Couldn't create a download link.");
  return data.signedUrl;
}
