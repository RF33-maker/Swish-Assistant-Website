import { isNativeApp } from "@/lib/nativeApp"

/** The app's five tabs. Their own pages are top level, so they get no back button. */
export const TAB_ROUTES = ["/", "/scores", "/stats", "/feed", "/explore"]

/** Pages you only reach from Explore: they keep its tab lit and fall back to it. */
export const EXPLORE_PATHS = [
  "/explore",
  "/players",
  "/media",
  "/british-basketball-history",
  "/preferences",
  "/dashboard",
  "/my-profile",
  "/claim",
  "/admin",
  "/social-tools",
]

/**
 * Each in-app history entry is stamped with its depth, so the back button
 * knows whether there is a screen of ours to return to (an app opened straight
 * onto a page from a link has none) instead of guessing from history.length.
 */
const KEY = "__swishDepth"

function depthOf(state: unknown): number {
  const d = (state as Record<string, unknown> | null)?.[KEY]
  return typeof d === "number" ? d : 0
}

if (isNativeApp && typeof window !== "undefined") {
  const push = history.pushState.bind(history)
  const replace = history.replaceState.bind(history)
  history.pushState = (state, title, url) =>
    push({ ...(state ?? {}), [KEY]: depthOf(history.state) + 1 }, title, url)
  history.replaceState = (state, title, url) =>
    replace({ ...(state ?? {}), [KEY]: depthOf(history.state) }, title, url)
}

export function isTabRoot(path: string) {
  return TAB_ROUTES.includes(path)
}

/** Where back goes when there is nothing behind this screen. */
export function parentPath(path: string) {
  if (path.startsWith("/news")) return "/feed?view=news"
  if (EXPLORE_PATHS.some((p) => path.startsWith(p))) return "/explore"
  return "/"
}

/** Back one screen, or up to the page's natural parent when the app opened here. */
export function goBack(path: string, navigate: (to: string) => void) {
  if (depthOf(history.state) > 0) history.back()
  else navigate(parentPath(path))
}
