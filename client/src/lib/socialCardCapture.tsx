import { createRoot } from "react-dom/client";
import { PlayerPerformanceCardV1 } from "@/components/social/PlayerPerformanceCardV1";
import type { PlayerPerformanceV1Data } from "@/types/socialCards";
import { ensureFonts, isPerformanceStyle, renderPerformanceStyle, renderPerformanceStyleBlob } from "@/lib/generatePerformanceStyles";
import { bakeArchivePhoto } from "@/lib/archivePhoto";
import { CHRISTMAS_SUFFIX, drawSnow } from "@/lib/christmasSnow";

/** Seasonal layers ride along on the template key ("photo-overlay+halloween"), so every
 *  caller that already passes a template carries them through untouched. */
export const HALLOWEEN_SUFFIX = "+halloween";

/** Reel-cover (9:16) templates: "photo-overlay-reel" and "photo-overlay-historic-reel". */
export function isReelTemplate(template: string): boolean {
  const { base } = parseCardTemplate(template);
  return base.startsWith("photo-overlay") && base.endsWith("-reel");
}

export function parseCardTemplate(template: string): { base: string; halloween: boolean; christmas: boolean } {
  let base = template;
  let halloween = false;
  let christmas = false;
  for (;;) {
    if (base.endsWith(HALLOWEEN_SUFFIX)) {
      halloween = true;
      base = base.slice(0, -HALLOWEEN_SUFFIX.length);
    } else if (base.endsWith(CHRISTMAS_SUFFIX)) {
      christmas = true;
      base = base.slice(0, -CHRISTMAS_SUFFIX.length);
    } else {
      return { base, halloween, christmas };
    }
  }
}

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1350;
const REEL_CARD_HEIGHT = 1920;
const ASSET_TIMEOUT_MS = 12_000;

type TimedResult<T> =
  | { completed: true; value: T }
  | { completed: false };

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<TimedResult<T>> {
  return Promise.race([
    promise.then((value) => ({ completed: true as const, value })),
    new Promise<{ completed: false }>((resolve) =>
      window.setTimeout(() => resolve({ completed: false }), timeoutMs),
    ),
  ]);
}

async function waitForImage(image: HTMLImageElement): Promise<boolean> {
  if (!image.complete) {
    const loadResult = await withTimeout(
      new Promise<"loaded" | "missing">((resolve) => {
        image.addEventListener("load", () => resolve("loaded"), { once: true });
        image.addEventListener("error", () => resolve("missing"), { once: true });
      }),
      ASSET_TIMEOUT_MS,
    );
    if (!loadResult.completed) return false;
    if (loadResult.value === "missing") {
      image.style.display = "none";
      return true;
    }
  }

  if (image.naturalWidth <= 0) {
    image.style.display = "none";
    return true;
  }

  const decodeResult = await withTimeout(
    image.decode().then(() => true).catch(() => false),
    ASSET_TIMEOUT_MS,
  );
  return decodeResult.completed && decodeResult.value;
}

async function waitForCardAssets(element: HTMLElement): Promise<boolean> {
  if ("fonts" in document) {
    const fontsResult = await withTimeout(document.fonts.ready, ASSET_TIMEOUT_MS);
    if (!fontsResult.completed) return false;
  }

  const images = Array.from(element.querySelectorAll("img"));
  const imageResults = await Promise.all(images.map(waitForImage));
  if (imageResults.some((ready) => !ready)) return false;

  // Let the browser commit font metrics and decoded image dimensions before capture.
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  return true;
}

export async function renderSocialCardToBlob(
  data: PlayerPerformanceV1Data,
  template: string,
): Promise<Blob | null> {
  const { base, christmas } = parseCardTemplate(template);
  // The canvas styles draw their own pixels; nothing to capture.
  if (isPerformanceStyle(base)) {
    if (!christmas) return renderPerformanceStyleBlob(data, base);
    const canvas = await renderPerformanceStyle(data, base);
    drawSnow(canvas.getContext("2d")!, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  }
  const height = isReelTemplate(base) ? REEL_CARD_HEIGHT : CARD_HEIGHT;
  if (base.startsWith("photo-overlay-historic")) {
    // html2canvas ignores CSS filters, so bake the archive look into the photo itself.
    // The banner and date are drawn in the poster faces, so load those first too.
    const [photo, background] = await Promise.all([
      bakeArchivePhoto(data.photo_url),
      bakeArchivePhoto(data.background_photo_url),
      ensureFonts(),
    ]);
    data = { ...data, photo_url: photo, background_photo_url: background };
  }
  const hiddenContainer = document.createElement("div");
  hiddenContainer.setAttribute("aria-hidden", "true");
  hiddenContainer.style.cssText = [
    "position: fixed",
    "left: -12000px",
    "top: 0",
    `width: ${CARD_WIDTH}px`,
    `height: ${height}px`,
    "overflow: hidden",
    "pointer-events: none",
    "z-index: -9999",
    "contain: layout paint style",
  ].join(";");
  document.body.appendChild(hiddenContainer);

  const root = createRoot(hiddenContainer);

  try {
    root.render(<PlayerPerformanceCardV1 data={data} template={template} />);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const assetsReady = await waitForCardAssets(hiddenContainer);
    if (!assetsReady) {
      throw new Error("Card assets did not finish loading before export.");
    }

    const card = hiddenContainer.firstElementChild as HTMLElement | null;
    if (!card) return null;

    const { default: html2canvas } = await import("html2canvas");
    const canvas = await html2canvas(card, {
      scale: 1,
      useCORS: true,
      allowTaint: false,
      backgroundColor: "#090a0c",
      width: CARD_WIDTH,
      height,
      windowWidth: CARD_WIDTH,
      windowHeight: height,
      scrollX: 0,
      scrollY: 0,
      logging: false,
    });

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
  } finally {
    root.unmount();
    hiddenContainer.remove();
  }
}