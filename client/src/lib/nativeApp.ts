import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Keyboard, KeyboardStyle } from "@capacitor/keyboard";
import { Share } from "@capacitor/share";
import { StatusBar, Style } from "@capacitor/status-bar";
import { toast } from "@/hooks/use-toast";
import { saveFile, type SaveResult } from "@/lib/saveFile";
import { track } from "@/lib/usage";

// The live site, which the app's /api calls go to. VITE_NATIVE_SITE_ORIGIN
// points a simulator build at a local server instead, to try server changes
// before they're deployed (e.g. http://127.0.0.1:5050). Never set it for a release.
export const SITE_ORIGIN = import.meta.env.VITE_NATIVE_SITE_ORIGIN || "https://swishassistant.com";

export const isNativeApp = Capacitor.isNativePlatform();

/** "ios" or "android" in the app, "web" in a browser. */
export const nativePlatform = Capacitor.getPlatform() as "ios" | "android" | "web";

// The app's own plugins: ios/App/App/AppViewController.swift and
// android/app/src/main/java/com/swishassistant/app/.
const Photos = registerPlugin<{ saveImage(options: { data: string }): Promise<void> }>("Photos");
const Device = registerPlugin<{ setAppearance(options: { dark: boolean }): Promise<void> }>("Device");

type WindowWithCapacitor = Window & { CapacitorWebFetch?: typeof fetch };

// Capacitor's native HTTP can't read blob: or data: URLs, so those keep the
// WebView's own fetch, which it leaves on the window under this name.
const webFetch: typeof fetch = (input, init) =>
  ((window as WindowWithCapacitor).CapacitorWebFetch ?? window.fetch)(input, init);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// A WebView ignores <a download>, so a file saved by the site goes into Photos
// when it's an image, and to the share sheet otherwise (PDFs, spreadsheets) or
// when Photos access is refused. The fetch has to start before this returns:
// callers revoke the blob URL straight after click().
async function shareDownload(href: string, fileName: string) {
  try {
    const response = await webFetch(href);
    await saveInApp(await response.blob(), fileName);
  } catch (err) {
    console.error("[nativeApp] share failed", err);
  }
}

/** Into Photos for an image, the share sheet for anything else or when Photos access is refused. */
async function saveInApp(blob: Blob, fileName: string): Promise<"photos" | "shared"> {
  const data = await blobToBase64(blob);
  const isImage = blob.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(fileName);
  if (isImage) {
    try {
      await Photos.saveImage({ data });
      toast({ title: "Saved to Photos" });
      return "photos";
    } catch (err) {
      // Refused: say how to turn it on. Anything else: the share sheet can still save it.
      if ((err as { code?: string }).code === "DENIED") {
        toast({
          title: "Photos access is off",
          description:
            nativePlatform === "android"
              ? "Allow storage for Swish Assistant in your phone's Settings, or save from the share sheet."
              : "Turn it on in Settings › Swish Assistant › Photos, or save from the share sheet.",
        });
      } else {
        console.error("[nativeApp] saving to Photos failed", err);
      }
    }
  }
  const { uri } = await Filesystem.writeFile({
    path: fileName.replace(/[/\\]/g, "-"),
    data,
    directory: Directory.Cache,
  });
  await Share.share({ files: [uri] });
  return "shared";
}

/**
 * Saves an image the page has just made. In the app it goes straight into
 * Photos; on the web a phone gets its share sheet and a computer a download.
 */
export async function saveImage(blob: Blob, fileName: string): Promise<"photos" | SaveResult> {
  if (isNativeApp) return saveInApp(blob, fileName);
  return saveFile(blob, fileName);
}

/**
 * Opens the share sheet for one of the site's pages (a path like
 * "/player/…"). The app links to the live site; a browser without a share
 * sheet copies the link instead. Resolves once the sheet has closed.
 */
export async function shareLink(path: string, title: string): Promise<"shared" | "copied" | "cancelled"> {
  const url = `${isNativeApp ? SITE_ORIGIN : window.location.origin}${path}`;
  try {
    if (isNativeApp) {
      await Share.share({ title, url });
      track("shared", { what: "link" });
      return "shared";
    }
    if (typeof navigator.share === "function") {
      await navigator.share({ title, url });
      track("shared", { what: "link" });
      return "shared";
    }
    await navigator.clipboard.writeText(url);
    track("shared", { what: "link" });
    return "copied";
  } catch {
    return "cancelled";
  }
}

function syncStatusBar() {
  // A Following story is always dark, whatever the app's theme, and a game's
  // team-colour banner runs up behind the clock (status-bar-light).
  const root = document.documentElement;
  const dark = root.classList.contains("dark") || root.classList.contains("story-open") || root.classList.contains("status-bar-light");
  void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
  syncAppearance(root.classList.contains("dark"));
}

// The app's theme is its own (ThemeProvider), not the phone's. The native
// screen behind the page shows while the keyboard opens and the page shrinks,
// so it, and the keyboard, must follow the app: otherwise a phone in dark
// mode puts a black band and a dark keyboard under a light app.
let appearance: boolean | undefined;
function syncAppearance(dark: boolean) {
  if (dark === appearance) return;
  appearance = dark;
  void Device.setAppearance({ dark }).catch(() => {});
  void Keyboard.setStyle({ style: dark ? KeyboardStyle.Dark : KeyboardStyle.Light }).catch(() => {});
}

export function installNativeApp() {
  if (!isNativeApp) return;

  const root = document.documentElement;
  root.classList.add("native-app");

  // Set here, not in index.html: on the website it would run pages under the
  // notch in landscape.
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1, viewport-fit=cover");

  // The site calls its API by relative path, which in the app would resolve
  // to the local bundle, so send those calls to the live site instead.
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input === "string") {
      if (input.startsWith("/")) return originalFetch(`${SITE_ORIGIN}${input}`, init);
      if (/^(blob|data):/.test(input)) return webFetch(input, init);
    }
    return originalFetch(input, init);
  };

  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (this.download && /^(blob|data):/.test(this.href)) {
      void shareDownload(this.href, this.download);
      return;
    }
    originalClick.call(this);
  };

  // The app's text boxes are mostly name searches, and autocorrect turns
  // surnames into other words: "Murtagh" becomes "Murray's". This runs on
  // touch, because iOS has already set up the keyboard by the time of focus.
  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.target instanceof HTMLInputElement) {
        e.target.setAttribute("autocorrect", "off");
        e.target.spellcheck = false;
      }
    },
    { capture: true, passive: true },
  );

  // iOS only: Android has no accessory bar.
  if (nativePlatform === "ios") void Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});
  void Keyboard.addListener("keyboardWillShow", (info) => {
    // For Home's docked bar: the full screen height (taken before the page
    // shrinks) and the keyboard's, so it can ride up with the keyboard.
    if (!root.classList.contains("keyboard-open")) root.style.setProperty("--kb-screen-h", `${window.innerHeight}px`);
    root.style.setProperty("--kb-h", `${info.keyboardHeight}px`);
    root.classList.add("keyboard-open");
  });
  void Keyboard.addListener("keyboardWillHide", () => root.classList.remove("keyboard-open"));

  syncStatusBar();
  new MutationObserver(syncStatusBar).observe(root, { attributes: true, attributeFilter: ["class"] });
}
