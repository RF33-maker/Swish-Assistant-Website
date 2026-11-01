import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Keyboard } from "@capacitor/keyboard";
import { Share } from "@capacitor/share";
import { StatusBar, Style } from "@capacitor/status-bar";

const SITE_ORIGIN = "https://swishassistant.com";

export const isNativeApp = Capacitor.isNativePlatform();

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

// A WebView ignores <a download>, so a file saved by the site opens the share
// sheet instead, where "Save Image" and "Save to Files" live. The fetch has to
// start before this returns: callers revoke the blob URL straight after click().
async function shareDownload(href: string, fileName: string) {
  try {
    const response = await webFetch(href);
    const data = await blobToBase64(await response.blob());
    const { uri } = await Filesystem.writeFile({
      path: fileName.replace(/[/\\]/g, "-"),
      data,
      directory: Directory.Cache,
    });
    await Share.share({ files: [uri] });
  } catch (err) {
    console.error("[nativeApp] share failed", err);
  }
}

function syncStatusBar() {
  const dark = document.documentElement.classList.contains("dark");
  void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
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

  void Keyboard.setAccessoryBarVisible({ isVisible: false });
  void Keyboard.addListener("keyboardWillShow", () => root.classList.add("keyboard-open"));
  void Keyboard.addListener("keyboardWillHide", () => root.classList.remove("keyboard-open"));

  syncStatusBar();
  new MutationObserver(syncStatusBar).observe(root, { attributes: true, attributeFilter: ["class"] });
}
