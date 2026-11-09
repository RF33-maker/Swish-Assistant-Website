import { useState } from "react";
import { flushSync } from "react-dom";
import { Search, Sparkles } from "lucide-react";
import AskSwishPanel from "@/components/ask-swish/AskSwishPanel";
import { useAskScope } from "@/components/ask-swish/AskSwishProvider";
import { HomeGreeting } from "@/components/home/HomeTodayBar";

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

const seg = (on: boolean) =>
  `h-8 w-8 rounded-full grid place-items-center transition-colors ${
    on ? "bg-orange-500 text-white shadow-sm" : "text-slate-500 hover:text-slate-900 dark:text-neutral-400 dark:hover:text-white"
  }`;

/**
 * The app Home's switch between searching the site and asking Swish: two
 * icons that sit at the start of whichever bar is showing, so the bar itself
 * says which mode you're in.
 */
export function HomeModeSwitch({ mode, onChange }: { mode: HomeMode; onChange: (m: HomeMode) => void }) {
  // Switching swaps the whole screen under the finger, and iOS can deliver a
  // second click to whatever now sits there (the Up next card). Swallow clicks
  // for a moment after the switch so the tap only changes mode.
  const pick = (m: HomeMode) => {
    if (m === mode) return;
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("click", swallow, true);
    window.setTimeout(() => window.removeEventListener("click", swallow, true), 450);
    skipEntrance = m === "search";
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
  return (
    <div role="tablist" aria-label="Search or ask" style={{ viewTransitionName: "home-switch" }} className="shrink-0 inline-flex items-center gap-0.5 p-0.5 rounded-full bg-slate-100 dark:bg-white/10">
      <button type="button" role="tab" aria-selected={mode === "search"} aria-label="Search" onClick={() => pick("search")} className={seg(mode === "search")} data-testid="home-mode-search">
        <Search className="h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" role="tab" aria-selected={mode === "ask"} aria-label="Ask Swish" onClick={() => pick("ask")} className={seg(mode === "ask")} data-testid="home-mode-ask">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Home in Ask Swish mode: the Ask tab's own panel filling the screen down to
 * the tab bar, with the switch at the start of its question box. It shares
 * the Ask tab's conversation.
 */
export function HomeAsk({ mode, onChange }: { mode: HomeMode; onChange: (m: HomeMode) => void }) {
  useAskScope(null, "page");
  return (
    <main className="ask-page-main">
      {/* No keyboard on arrival, so the questions to try stay in view. */}
      {/* Home's own greeting on top, so the bar doesn't move when you switch. */}
      <AskSwishPanel
        size="page"
        autoFocus={false}
        barBeam
        barLeading={<HomeModeSwitch mode={mode} onChange={onChange} />}
        welcomeHeader={<div className="home-still"><HomeGreeting /></div>}
      />
    </main>
  );
}
