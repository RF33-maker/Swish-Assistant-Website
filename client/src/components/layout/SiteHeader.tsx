import { SizedImage } from "@/components/SizedImage";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useLocation } from "wouter"
import SwishLogo from "@/assets/Swish Assistant Logo.png"
import { Search, Trophy, Menu, ChevronLeft } from "lucide-react"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import { TeamLogo } from "@/components/TeamLogo"
import { useGlobalSearch } from "@/hooks/useGlobalSearch"
import { PlayerSearchAvatar } from "@/components/PlayerSearchAvatar"
import SiteNav from "@/components/layout/SiteNav"
import { compactLogoUrl } from "@/lib/compactLogo"
import { isNativeApp } from "@/lib/nativeApp"
import { goBack, isTabRoot } from "@/lib/appHistory"

/**
 * The public site header and navigation.
 *
 * Desktop (lg and up): a fixed left rail holding the logo and SiteNav, with
 * the search across the top of the content. The rail rests as a 64px column
 * of icons and widens to 240px while the pointer is on it or keyboard focus
 * is inside it, pushing the page over as it goes. Mobile: the same SiteNav
 * lives in the slide-out menu behind a round glass button that stays fixed
 * at the top right as the page scrolls.
 *
 * There is no header bar: the logo and search sit straight on the page's own
 * background, with no fill or border of their own.
 *
 * Layout contract — the rail is position: fixed, so any page rendering this
 * header must offset its own content with SITE_RAIL_OFFSET on its root
 * element, or the rail will cover it. That offset reads --site-rail-w, which
 * this header keeps equal to the rail's current width, and animates with the
 * same timing as the rail so the page edge and the rail edge move together.
 *
 * `hideSearch` swaps the header search for the Swish logo, centred. The
 * homepage uses it because it has its own, bigger search further down; every
 * other page keeps the search here for navigation.
 */
export const SITE_RAIL_OFFSET = isNativeApp
  ? "" // The app has its tab bar instead of the rail, on an iPad too.
  : "lg:pl-[var(--site-rail-w,64px)] lg:transition-[padding-left] lg:duration-[220ms] lg:ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
/** The collapsed rail's width in px, for code that lays out against it. */
export const SITE_RAIL_COLLAPSED_PX = 64
const SITE_RAIL_EXPANDED_PX = 240
// A short pause before opening, so sweeping the pointer past the left edge
// on the way to something else doesn't flash the rail open.
const RAIL_OPEN_DELAY_MS = 90

export default function SiteHeader({
  hideSearch: hideSearchProp = false,
  right,
  logoLeft = false,
}: { hideSearch?: boolean; right?: ReactNode; logoLeft?: boolean } = {}) {
  // The app shows just the logo on every page: search lives on the Home tab,
  // and the room goes to the page itself.
  const hideSearch = hideSearchProp || isNativeApp
  // Home (the page that hides the search itself) keeps the tall header that
  // fades into its greeting; every other tab gets a slim one so its content
  // starts close under the logo. Its height is --app-header-h in index.css.
  const compact = isNativeApp && !hideSearchProp
  const [location, setLocation] = useLocation()
  // The app has no browser back button, so every screen below a tab gets one.
  const showBack = isNativeApp && !isTabRoot(location)
  const { query, setQuery, suggestions, handleSelect, handleSubmit } = useGlobalSearch()

  const [railOpen, setRailOpen] = useState(false)
  const openTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(openTimer.current), [])

  // Publish the rail's width for SITE_RAIL_OFFSET. A layout effect, so the
  // page's padding starts moving in the same frame as the rail. Cleared on
  // unmount, which drops pages back to the collapsed default.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty("--site-rail-w", `${railOpen ? SITE_RAIL_EXPANDED_PX : SITE_RAIL_COLLAPSED_PX}px`)
    return () => { root.style.removeProperty("--site-rail-w") }
  }, [railOpen])

  const openRail = (delay: number) => {
    window.clearTimeout(openTimer.current)
    if (delay === 0) setRailOpen(true)
    else openTimer.current = window.setTimeout(() => setRailOpen(true), delay)
  }
  const closeRail = () => {
    window.clearTimeout(openTimer.current)
    setRailOpen(false)
  }

  return (
    <>
      {!isNativeApp && <aside
        aria-label="Site navigation"
        style={{ width: railOpen ? SITE_RAIL_EXPANDED_PX : SITE_RAIL_COLLAPSED_PX }}
        onMouseEnter={() => openRail(RAIL_OPEN_DELAY_MS)}
        onMouseLeave={closeRail}
        // Tabbing into the rail opens it; tabbing out (focus moving somewhere
        // outside the aside) closes it again.
        onFocus={() => openRail(0)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) closeRail()
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") closeRail()
        }}
        data-expanded={railOpen}
        // Same duration and curve as SITE_RAIL_OFFSET's padding transition.
        className="hidden lg:flex fixed inset-y-0 left-0 z-40 flex-col bg-white dark:bg-[#0a0a0f] border-r border-slate-200 dark:border-neutral-800 overflow-y-auto overflow-x-hidden transition-[width] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
      >
        <button
          type="button"
          aria-label="Go to home"
          onClick={() => setLocation('/')}
          className="flex h-16 shrink-0 items-center gap-3 px-4 hover:opacity-90 transition-opacity overflow-hidden whitespace-nowrap"
        >
          <img src={SwishLogo} alt="" className="h-8 w-8 shrink-0" />
          <span
            className={`font-semibold text-slate-900 dark:text-white transition-opacity duration-200 ${railOpen ? "opacity-100" : "opacity-0"}`}
          >
            Swish Assistant
          </span>
        </button>
        <SiteNav layout="rail" expanded={railOpen} />
      </aside>}

      {/* In the app the header has no rule: its white runs on from the status
          bar and fades into the page (and the Home's orange glow) below. */}
      {/* site-header: on the app's Ask screens (html.ask-backdrop) it turns see-through so the page runs up under the logo. */}
      <header
        className={
          "site-header " + (compact
            ? "app-header-compact pb-1.5 bg-[linear-gradient(to_bottom,#fff_0%,#fff_75%,rgba(255,255,255,0)_100%)] dark:bg-[linear-gradient(to_bottom,#0a0a0f_0%,#0a0a0f_75%,rgba(10,10,15,0)_100%)]"
            : isNativeApp
            ? "pb-5 bg-[linear-gradient(to_bottom,#fff_0%,#fff_55%,rgba(255,255,255,0)_100%)] dark:bg-[linear-gradient(to_bottom,#0a0a0f_0%,#0a0a0f_55%,rgba(10,10,15,0)_100%)]"
            : "")
        }
      >
        {/* Fixed height on desktop so this bottom border meets the rail's logo
            row border in one continuous line. The rail row is 65px because its
            border is inside its box, while this one sits outside the 64px row. */}
        <div className={`w-full flex items-center gap-3 md:gap-4 px-4 md:px-6 ${compact ? "pt-1 pb-0.5" : "py-3"} ${isNativeApp ? "" : "lg:py-0 lg:h-16"}`}>
          {hideSearch ? (
            <>
              {/* Mobile: balances the menu button so the logo sits dead centre. */}
              {!isNativeApp && <span className="lg:hidden h-11 w-11 flex-shrink-0" aria-hidden="true" />}
              {/* A button on the right (the app's Explore tab has the account
                  one) gets an equal blank on the left, so the logo stays centred. */}
              {showBack ? (
                <button
                  type="button"
                  aria-label="Back"
                  onClick={() => goBack(location, setLocation)}
                  className="-ml-2 h-10 w-10 flex-shrink-0 inline-flex items-center justify-center rounded-full text-slate-900 dark:text-white active:bg-slate-100 dark:active:bg-neutral-800"
                  data-testid="header-back"
                >
                  <ChevronLeft className="h-7 w-7" strokeWidth={2.25} aria-hidden="true" />
                </button>
              ) : (
                right && !logoLeft && <span className="w-10 flex-shrink-0" aria-hidden="true" />
              )}
              <div className={`flex-1 flex ${logoLeft ? "justify-start" : "justify-center"}`}>
                <button
                  type="button"
                  aria-label="Swish Assistant home"
                  onClick={() => setLocation('/')}
                  className="flex items-center hover:opacity-90 transition-opacity"
                  data-testid="header-logo-home"
                >
                  <img src={SwishLogo} alt="" className={compact ? "h-8" : "h-9 md:h-10"} />
                </button>
              </div>
              {/* With the logo on the left (a league page's Follow), the right side takes what it needs. */}
              {right ? (
                <div className={`${logoLeft ? "" : "w-10"} clock-shift flex-shrink-0 flex justify-end`}>{right}</div>
              ) : (
                // Balances the back button so a centred logo stays centred.
                showBack && !logoLeft && <span className="-mr-2 w-10 flex-shrink-0" aria-hidden="true" />
              )}
            </>
          ) : (
          <>
          {/* On desktop the logo sits at the top of the rail instead. */}
          <button
            type="button"
            aria-label="Go to home"
            onClick={() => setLocation('/')}
            className="flex lg:hidden items-center flex-shrink-0 hover:opacity-90 transition-opacity"
            data-testid="header-logo-home"
          >
            <img src={SwishLogo} alt="Swish Logo" className="h-9 md:h-10" />
          </button>

          <div className="flex-1 flex justify-center relative">
            <div className="w-full max-w-xl md:max-w-2xl relative">
            <div className="search-bar-animated-border !bg-transparent">
              <form
                onSubmit={handleSubmit}
                className="flex items-center bg-slate-100 dark:bg-neutral-900 rounded-full overflow-hidden relative z-10"
              >
                <Search className="ml-3 md:ml-4 h-4 w-4 md:h-5 md:w-5 text-slate-400 dark:text-neutral-400 flex-shrink-0" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search league, team or player"
                  className="flex-1 min-w-0 px-3 py-2 md:py-2.5 text-sm md:text-base text-slate-900 dark:text-white bg-transparent placeholder:text-slate-400 dark:placeholder:text-neutral-500 focus:outline-none"
                  data-testid="header-search-input"
                />
              </form>
            </div>

            {suggestions.length > 0 && (
              <ul className="absolute z-50 left-0 right-0 mt-1 bg-white dark:bg-neutral-900 border border-orange-200 dark:border-neutral-700 rounded-md shadow-lg max-h-72 overflow-y-auto">
                {suggestions.map((item, index) => (
                  <li
                    key={index}
                    onClick={() => handleSelect(item)}
                    className="px-4 py-2.5 cursor-pointer hover:bg-orange-50 dark:hover:bg-neutral-800 text-left border-b border-orange-100 dark:border-neutral-800 last:border-b-0 transition-colors duration-200"
                  >
                    <div className="flex items-center gap-3">
                      {item.type === 'competition' ? (
                        item.logo_url ? (
                          <div className="h-8 w-8 rounded-full bg-white dark:bg-neutral-800 border border-orange-200 dark:border-neutral-600 flex items-center justify-center overflow-hidden flex-shrink-0">
                            <SizedImage src={compactLogoUrl(item.logo_url)} px={28} alt={item.name} className="h-7 w-7 object-contain" />
                          </div>
                        ) : (
                          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-orange-400 to-amber-400 flex items-center justify-center flex-shrink-0">
                            <Trophy className="h-4 w-4 text-white" />
                          </div>
                        )
                      ) : item.type === 'league' ? (
                        item.logo_url ? (
                          <div className="h-8 w-8 rounded-full bg-white dark:bg-neutral-800 border border-orange-200 dark:border-neutral-600 flex items-center justify-center overflow-hidden flex-shrink-0">
                            <SizedImage src={compactLogoUrl(item.logo_url)} px={28} alt={item.name} className="h-7 w-7 object-contain" />
                          </div>
                        ) : (
                          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-orange-300 to-orange-400 flex items-center justify-center flex-shrink-0">
                            <Trophy className="h-4 w-4 text-white" />
                          </div>
                        )
                      ) : item.type === 'team' ? (
                        <div className="h-8 w-8 rounded-full bg-white dark:bg-neutral-800 border border-orange-200 dark:border-neutral-600 flex items-center justify-center overflow-hidden flex-shrink-0">
                          <TeamLogo teamName={item.name} leagueId={item.league_id} size="sm" />
                        </div>
                      ) : (
                        <PlayerSearchAvatar name={item.name} photoUrl={item.photo_url} />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-orange-900 dark:text-orange-300 text-sm truncate">{item.name}</div>
                        {item.type === 'player' && (
                          <div className="text-xs text-orange-600 dark:text-orange-400 truncate">{item.team}</div>
                        )}
                        {item.type === 'team' && (
                          <div className="text-xs text-orange-600 dark:text-orange-400 truncate">{item.league_name}</div>
                        )}
                        {item.type === 'league' && (
                          <div className="text-xs text-orange-600 dark:text-orange-400">League</div>
                        )}
                      </div>
                      <div className="text-xs text-orange-700 dark:text-orange-300 capitalize bg-orange-100 dark:bg-orange-900/50 px-2 py-1 rounded-full font-medium flex-shrink-0">
                        {item.type}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            </div>
          </div>

          </>
          )}

          {/* Holds the menu button's place in the row; the button itself is
              fixed so it stays on screen while the page scrolls. The app's More tab opens this menu instead. */}
          {!isNativeApp && <span className="lg:hidden h-11 w-11 flex-shrink-0" aria-hidden="true" />}
          {!isNativeApp && <Sheet>
            <SheetTrigger asChild>
              {/* Starts exactly where the row's placeholder is, so at the top
                  of the page it reads as part of the row. z-50 matches the
                  sheet's overlay, which is portalled later and so sits above. */}
              <button
                type="button"
                aria-label="Open menu"
                data-testid="sidebar-trigger"
                className="lg:hidden fixed z-50 top-[max(0.75rem,env(safe-area-inset-top))] right-4 inline-flex items-center justify-center h-11 w-11 rounded-full text-slate-800 dark:text-white bg-white/55 dark:bg-neutral-900/45 backdrop-blur-xl backdrop-saturate-150 border border-white/70 dark:border-white/10 shadow-lg shadow-black/10 dark:shadow-black/40 ring-1 ring-black/5 dark:ring-white/5 active:scale-95 transition-transform"
              >
                <Menu className="h-5 w-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72 bg-white text-slate-900 border-l border-slate-200 dark:bg-neutral-950 dark:text-white dark:border-neutral-800 p-0 overflow-y-auto">
              <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-200 dark:border-neutral-800">
                <img src={SwishLogo} alt="Swish Logo" className="h-8" />
                <span className="font-semibold">Swish Assistant</span>
              </div>
              <SiteNav inSheet />
            </SheetContent>
          </Sheet>}
        </div>
      </header>
    </>
  )
}
