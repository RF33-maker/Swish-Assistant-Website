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
  "/notifications",
  "/plus",
  "/prep",
  "/inbox",
  "/scout",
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
// Each entry's own id too: new on every push, kept through a replace, so a
// screen can tell coming back to an entry from opening the same page afresh.
const ID = "__swishEntry"
let lastId = Date.now()

function depthOf(state: unknown): number {
  const d = (state as Record<string, unknown> | null)?.[KEY]
  return typeof d === "number" ? d : 0
}

function idOf(state: unknown): number | null {
  const id = (state as Record<string, unknown> | null)?.[ID]
  return typeof id === "number" ? id : null
}

if (isNativeApp && typeof window !== "undefined") {
  const push = history.pushState.bind(history)
  const replace = history.replaceState.bind(history)
  history.pushState = (state, title, url) =>
    push({ ...(state ?? {}), [KEY]: depthOf(history.state) + 1, [ID]: ++lastId }, title, url)
  history.replaceState = (state, title, url) =>
    replace({ ...(state ?? {}), [KEY]: depthOf(history.state), [ID]: idOf(history.state) ?? ++lastId }, title, url)
  if (idOf(history.state) === null) replace({ ...(history.state ?? {}), [ID]: ++lastId }, "")
}

/** The id of the history entry on show (the app only). */
export function currentEntryId(): number | null {
  return typeof window === "undefined" ? null : idOf(history.state)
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
