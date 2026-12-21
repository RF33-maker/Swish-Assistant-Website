import { useEffect, useRef, type ReactNode } from "react"
import { Link, useLocation } from "wouter"
import { App as CapacitorApp } from "@capacitor/app"
import { BarChart3, Compass, Home, Radio, Rss } from "lucide-react"
import { useScores } from "@/lib/scores"
import { useFeedUnread } from "@/lib/feed"
import { EXPLORE_PATHS, TAB_ROUTES, goBack, isTabRoot } from "@/lib/appHistory"
import { nativePlatform } from "@/lib/nativeApp"
import { dismissTopLayer } from "@/lib/backDismiss"

const tabClass = (active: boolean) =>
  `relative z-10 flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors duration-300 active:scale-95 ${
    active ? "text-orange-600 dark:text-orange-400" : "text-slate-700 dark:text-neutral-300"
  }`

// TAB_ROUTES is the tab order, so the glass highlight knows which slot to slide
// to; pages you only reach from Explore (EXPLORE_PATHS) keep its tab lit.

function Tab({ href, active, label, children }: { href: string; active: boolean; label: string; children: ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
      {children}
      {label}
    </Link>
  )
}

/**
 * The app's bottom navigation, which stands in for the site's header menu.
 * It floats above the bottom of the screen as a frosted glass capsule, with
 * a lighter pill that slides under the current tab.
 * Explore is a page of its own (/explore) rather than a slide-out menu.
 */
export default function AppTabBar() {
  const [location, setLocation] = useLocation()
  const { data: scores } = useScores()
  const liveCount = scores?.live.length ?? 0
  const unread = useFeedUnread()
  // News lives under the Feed tab in the app, so its pages keep Feed lit.
  const onFeed = location.startsWith("/feed") || location.startsWith("/news")
  const onExplore = EXPLORE_PATHS.some((p) => location.startsWith(p))
  // Ask lives on Home (its Search/Ask switch), so the Ask page keeps Home lit.
  const onHome = location === "/" || location.startsWith("/ask")
  const activeIndex = TAB_ROUTES.findIndex((route) =>
    route === "/" ? onHome : route === "/feed" ? onFeed : route === "/explore" ? onExplore : location.startsWith(route),
  )

  // Opens swishassistant://player/some-slug and, later, swishassistant.com links.
  useEffect(() => {
    const listener = CapacitorApp.addListener("appUrlOpen", ({ url }) => {
      const path = url.replace(/^swishassistant:\/\//, "/").replace(/^https:\/\/[^/]+/, "")
      setLocation(path || "/")
    })
    return () => {
      void listener.then((l) => l.remove())
    }
  }, [setLocation])

  const here = useRef(location)
  here.current = location
  // Android's back button and gesture: back one screen, as the header's arrow
  // does; on Home it leaves the app, from another tab's root it goes to Home.
  // A sheet or dialog open on top closes first.
  useEffect(() => {
    if (nativePlatform !== "android") return
    const listener = CapacitorApp.addListener("backButton", () => {
      // An open sheet or dialog closes first; the screen stays where it was.
      if (dismissTopLayer()) return
      const path = here.current
      if (path === "/") void CapacitorApp.minimizeApp()
      else if (isTabRoot(path)) setLocation("/")
      else goBack(path, setLocation)
    })
    return () => {
      void listener.then((l) => l.remove())
    }
  }, [setLocation])

  // A new screen starts at the top; going back keeps the place you left.
  const wentBack = useRef(false)
  useEffect(() => {
    const onPop = () => {
      wentBack.current = true
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])
  useEffect(() => {
    if (!wentBack.current) window.scrollTo(0, 0)
    wentBack.current = false
  }, [location])

  // An iPhone has no back button, so a swipe in from the left edge goes back,
  // the same way as the header's back arrow. Android has its own back gesture
  // from that edge, so doing it here too would go back twice.
  useEffect(() => {
    if (nativePlatform === "android") return
    let start: { x: number; y: number } | null = null
    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0]
      start = e.touches.length === 1 && touch.clientX < 24 ? { x: touch.clientX, y: touch.clientY } : null
    }
    const onEnd = (e: TouchEvent) => {
      const touch = e.changedTouches[0]
      if (start && !isTabRoot(here.current) && touch.clientX - start.x > 80 && Math.abs(touch.clientY - start.y) < 60) {
        goBack(here.current, setLocation)
      }
      start = null
    }
    window.addEventListener("touchstart", onStart, { passive: true })
    window.addEventListener("touchend", onEnd, { passive: true })
    return () => {
      window.removeEventListener("touchstart", onStart)
      window.removeEventListener("touchend", onEnd)
    }
  }, [setLocation])

  return (
    <nav aria-label="App" className="app-tab-bar fixed z-50 flex">
      <span
        aria-hidden="true"
        className={`app-tab-pill ${activeIndex < 0 ? "opacity-0" : ""}`}
        style={{ transform: `translateX(${Math.max(activeIndex, 0) * 100}%)` }}
      />
      <Tab href="/" active={onHome} label="Home">
        <Home className="h-5 w-5" aria-hidden="true" />
      </Tab>
      <Tab href="/scores" active={location.startsWith("/scores")} label="Scores">
        {/* A game on: the icon glows red with a pulsing dot, so it's seen from any screen. */}
        <span className="relative">
          <Radio
            className={`h-5 w-5 ${liveCount > 0 ? "text-red-500 drop-shadow-[0_0_6px_rgba(239,68,68,0.85)]" : ""}`}
            aria-hidden="true"
          />
          {liveCount > 0 && (
            <span className="absolute -top-0.5 -right-1 flex h-2.5 w-2.5" aria-label={`${liveCount} live`}>
              <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white/80 dark:ring-black/60" />
            </span>
          )}
        </span>
      </Tab>
      {/* Player, team and lineup tables for a league. Ask Swish is on Home. */}
      <Tab href="/stats" active={location.startsWith("/stats")} label="Stats">
        <BarChart3 className="h-5 w-5" aria-hidden="true" />
      </Tab>
      <Tab href="/feed" active={onFeed} label="Feed">
        <span className="relative">
          <Rss className="h-5 w-5" aria-hidden="true" />
          {unread > 0 && !onFeed && (
            <span
              className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 text-white text-[10px] font-bold leading-[18px] text-center tabular-nums ring-2 ring-white/80 dark:ring-black/60"
              aria-label={`${unread} new in your Feed`}
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </span>
      </Tab>
      <Tab href="/explore" active={onExplore} label="Explore">
        <Compass className="h-5 w-5" aria-hidden="true" />
      </Tab>
    </nav>
  )
}
