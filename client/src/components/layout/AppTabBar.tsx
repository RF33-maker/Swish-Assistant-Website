import { useEffect, useRef, type ReactNode } from "react"
import { Link, useLocation } from "wouter"
import { App as CapacitorApp } from "@capacitor/app"
import { Home, Menu, Newspaper, Radio, Sparkles } from "lucide-react"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import SiteNav from "@/components/layout/SiteNav"
import SwishLogo from "@/assets/Swish Assistant Logo.png"
import { useScores } from "@/lib/scores"

const tabClass = (active: boolean) =>
  `relative flex flex-1 flex-col items-center gap-0.5 pt-2 pb-1 text-[10px] font-medium transition-colors ${
    active ? "text-orange-600 dark:text-orange-400" : "text-slate-500 dark:text-neutral-400"
  }`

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
 * More opens the same SiteNav the website's mobile menu uses.
 */
export default function AppTabBar() {
  const [location, setLocation] = useLocation()
  const { data: scores } = useScores()
  const liveCount = scores?.live.length ?? 0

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

  // An iPhone has no back button, so a swipe in from the left edge goes back.
  useEffect(() => {
    let start: { x: number; y: number } | null = null
    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0]
      start = e.touches.length === 1 && touch.clientX < 24 ? { x: touch.clientX, y: touch.clientY } : null
    }
    const onEnd = (e: TouchEvent) => {
      const touch = e.changedTouches[0]
      if (start && touch.clientX - start.x > 80 && Math.abs(touch.clientY - start.y) < 60) history.back()
      start = null
    }
    window.addEventListener("touchstart", onStart, { passive: true })
    window.addEventListener("touchend", onEnd, { passive: true })
    return () => {
      window.removeEventListener("touchstart", onStart)
      window.removeEventListener("touchend", onEnd)
    }
  }, [])

  return (
    <nav
      aria-label="App"
      className="app-tab-bar fixed inset-x-0 bottom-0 z-50 flex border-t border-slate-200 bg-white dark:border-neutral-800 dark:bg-[#0a0a0f]"
    >
      <Tab href="/" active={location === "/"} label="Home">
        <Home className="h-5 w-5" aria-hidden="true" />
      </Tab>
      <Tab href="/scores" active={location.startsWith("/scores")} label="Scores">
        <Radio className="h-5 w-5" aria-hidden="true" />
        {liveCount > 0 && <span className="absolute top-1.5 ml-6 h-2 w-2 rounded-full bg-red-500" aria-label={`${liveCount} live`} />}
      </Tab>
      {/* Ask Swish keeps the scope of the page you were on, so Ask from a
          game page asks about that game. Players lives under More. */}
      <Tab href="/ask" active={location.startsWith("/ask")} label="Ask">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
      </Tab>
      <Tab href="/news" active={location.startsWith("/news")} label="News">
        <Newspaper className="h-5 w-5" aria-hidden="true" />
      </Tab>
      <Sheet>
        <SheetTrigger asChild>
          <button type="button" aria-label="More" className={tabClass(false)}>
            <Menu className="h-5 w-5" aria-hidden="true" />
            More
          </button>
        </SheetTrigger>
        <SheetContent side="right" className="w-72 bg-white text-slate-900 border-l border-slate-200 dark:bg-neutral-950 dark:text-white dark:border-neutral-800 p-0 overflow-y-auto">
          <div className="app-sheet-head flex items-center gap-2 px-5 py-4 border-b border-slate-200 dark:border-neutral-800">
            <img src={SwishLogo} alt="Swish Logo" className="h-8" />
            <span className="font-semibold">Swish Assistant</span>
          </div>
          <SiteNav inSheet />
        </SheetContent>
      </Sheet>
    </nav>
  )
}
