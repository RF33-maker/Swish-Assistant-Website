import { Suspense, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Search, Sparkles } from "lucide-react";
import { AskSwishPanel } from "@/components/ask-swish/lazyPanel";
import { useAskScope } from "@/components/ask-swish/AskSwishProvider";
import { HomeGreeting } from "@/components/home/HomeTodayBar";
import { HOME_DOCKED_BAR } from "@/components/home/HomeDock";

export type HomeMode = "search" | "ask";

const KEY = "swish.homeMode";

/** Home's Search / Ask Swish choice, kept for the visit so coming back to Home keeps it. */
export function useHomeMode() {
  const [mode, setModeState] = useState<HomeMode>(() => {
    try {
      return sessionStorage.getItem(KEY) === "ask" ? "ask" : "search";
    } catch {
      return "search";
    }
  });
  const setMode = (m: HomeMode) => {
    setModeState(m);
    try {
      sessionStorage.setItem(KEY, m);
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  };
  return [mode, setMode] as const;
}

// Set by the switch when it brings Search back, so Home's header arrives
// already in place instead of replaying its entrance after the bar has glided
// home. Read once by the header as it mounts.
let skipEntrance = false;
export function takeSkipEntrance() {
  const skip = skipEntrance;
  skipEntrance = false;
  return skip;
}

// The last switch made, so the switch that mounts in the other bar knows to
// play its arrival (the thumb sliding over, the AI waking up).
let lastPick: { mode: HomeMode; at: number } | null = null;

/**
 * The app Home's switch between searching the site and asking Swish: two
 * icons that sit at the start of whichever bar is showing, so the bar itself
 * says which mode you're in. An orange thumb sits under the current one.
 *
 * On Search, the thumb nudges towards Ask every few seconds and the sparkle
 * jumps when it's bumped, asking to be tried. Picking Ask wakes it: the thumb
 * slides over and a glow floods the bar, and the switch stays orange while
 * Ask is on. Styles are
 * the .home-switch rules in index.css.
 */
/** `inset`: no track of its own, sitting straight in the bar (Home's docked bar).
 *  `plain`: switches at once, without Home's whole-screen transition. */
export function HomeModeSwitch({ mode, onChange, inset = false, plain = false }: { mode: HomeMode; onChange: (m: HomeMode) => void; inset?: boolean; plain?: boolean }) {
  const [arrived] = useState(() => !!lastPick && lastPick.mode === mode && Date.now() - lastPick.at < 1500);
  // Switching swaps the whole screen under the finger, and iOS can deliver a
  // second click to whatever now sits there (the Up next card). Swallow clicks
  // for a moment after the switch so the tap only changes mode.
  const pick = (m: HomeMode) => {
    // Plain (the docked bar) hears every tap: tapping Ask again opens it.
    if (plain) return onChange(m);
    if (m === mode) return;
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("click", swallow, true);
    window.setTimeout(() => window.removeEventListener("click", swallow, true), 450);
    skipEntrance = m === "search";
    lastPick = { mode: m, at: Date.now() };
    // Where the browser can, the swap is one smooth move: the bar (named
    // home-bar) glides to where the other mode puts it, the switch rides
    // along, and the rest of Home crossfades (styles in index.css).
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if ("startViewTransition" in document && !calm) {
      // The frosted tab bar's blur isn't kept in the transition's snapshots,
      // so it goes solid for the moment the page crossfades behind it.
      const root = document.documentElement;
      root.classList.add("home-switching");
      document
        .startViewTransition(() => flushSync(() => onChange(m)))
        .finished.finally(() => root.classList.remove("home-switching"));
    } else {
      window.setTimeout(() => onChange(m), 0);
    }
  };
  const ask = mode === "ask";
  return (
    <div
      role="tablist"
      aria-label="Search or ask"
      style={{ viewTransitionName: "home-switch" }}
      className={`home-switch ${ask ? "is-ask" : "is-search"}${arrived ? " is-arriving" : ""}${inset ? " is-inset" : ""} relative shrink-0 inline-flex items-center gap-0.5 p-0.5 rounded-full`}
    >
      {ask && arrived && <span className="home-wake" aria-hidden="true" />}
      <span className="home-switch-thumb" aria-hidden="true" />
      <button type="button" role="tab" aria-selected={!ask} aria-label="Search" onClick={() => pick("search")} className="home-switch-btn" data-testid="home-mode-search">
        <Search className="home-search-icon h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" role="tab" aria-selected={ask} aria-label="Ask Swish" onClick={() => pick("ask")} className="home-switch-btn" data-testid="home-mode-ask">
        {!ask && (
          <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
            <defs>
              {/* userSpaceOnUse: sized per shape, the sparkle's small straight-line stars would vanish. */}
              <linearGradient id="home-ask-grad" gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="22">
                <stop offset="0%" stopColor="#fb923c" />
                <stop offset="50%" stopColor="#f43f5e" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
            </defs>
          </svg>
        )}
        <Sparkles className="home-ask-icon h-[17px] w-[17px]" strokeWidth={2.25} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Home in Ask Swish mode: the Ask page's own panel filling the screen down to
 * the tab bar, with the switch at the start of its question box. It shares
 * the Ask page's conversation. (Ask was a tab of its own before Stats took
 * its place.)
 */
export function HomeAsk({ mode, onChange }: { mode: HomeMode; onChange: (m: HomeMode) => void }) {
  useAskScope(null, "page");
  // Home may have been scrolled down when the question went; the Ask screen
  // fills the screen from the top, so start there (no gap above the tabs).
  // The conversation fills the screen and the page under it stays still, so
  // nothing (Home's own room for the bar, a scrolled page) shows below it.
  useEffect(() => {
    window.scrollTo(0, 0);
    const root = document.documentElement;
    root.classList.add("home-ask-open");
    return () => root.classList.remove("home-ask-open");
  }, []);
  return (
    <main className="ask-page-main">
      {/* No keyboard on arrival, so the questions to try stay in view. */}
      {/* Home's own greeting on top, so the bar doesn't move when you switch. */}
      <Suspense fallback={null}>
        <AskSwishPanel
          size="page"
          autoFocus={false}
          barBeam
          barElsewhere={HOME_DOCKED_BAR}
          onPullDown={HOME_DOCKED_BAR ? () => onChange("search") : undefined}
          barLeading={HOME_DOCKED_BAR ? (
            // One bar on Home now: this takes you back to it, the conversation kept.
            <button
              type="button"
              onClick={() => onChange("search")}
              aria-label="Back to Home"
              className="h-10 w-10 shrink-0 self-center rounded-full grid place-items-center bg-orange-500 text-white shadow-[0_1px_4px_rgba(234,88,12,0.4)]"
            >
              <Search className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden="true" />
            </button>
          ) : <HomeModeSwitch mode={mode} onChange={onChange} />}
          welcomeHeader={<div className="home-still"><HomeGreeting /></div>}
        />
      </Suspense>
    </main>
  );
}
