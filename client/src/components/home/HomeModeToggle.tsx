import { useState } from "react";
import { Search, Sparkles } from "lucide-react";
import AskSwishPanel from "@/components/ask-swish/AskSwishPanel";
import { useAskScope } from "@/components/ask-swish/AskSwishProvider";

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
    window.scrollTo(0, 0);
  };
  return [mode, setMode] as const;
}

const seg = (on: boolean) =>
  `inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-[13px] font-semibold transition-colors ${
    on ? "bg-orange-500 text-white shadow-sm" : "text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)]"
  }`;

/**
 * The app Home's switch between searching the site and asking Swish. It sits
 * in the same place in both, at the top of Home, so it's always one tap back.
 */
export function HomeModeToggle({ mode, onChange }: { mode: HomeMode; onChange: (m: HomeMode) => void }) {
  return (
    <div className="flex justify-center px-5 pt-2 pb-1 shrink-0">
      <div role="tablist" aria-label="Search or ask" className="inline-flex p-1 rounded-full bg-[color:var(--ch-surface)] border border-[color:var(--ch-border)]">
        <button type="button" role="tab" aria-selected={mode === "search"} onClick={() => onChange("search")} className={seg(mode === "search")} data-testid="home-mode-search">
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          Search
        </button>
        <button type="button" role="tab" aria-selected={mode === "ask"} onClick={() => onChange("ask")} className={seg(mode === "ask")} data-testid="home-mode-ask">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Ask Swish
        </button>
      </div>
    </div>
  );
}

/**
 * Home in Ask Swish mode: the switch, then the Ask tab's own panel filling
 * the screen down to the tab bar. It shares the Ask tab's conversation.
 */
export function HomeAsk({ mode, onChange }: { mode: HomeMode; onChange: (m: HomeMode) => void }) {
  useAskScope(null, "page");
  return (
    <main className="ask-page-main flex flex-col">
      <HomeModeToggle mode={mode} onChange={onChange} />
      <div className="flex-1 min-h-0">
        {/* No keyboard on arrival, so the questions to try stay in view. */}
        <AskSwishPanel size="page" autoFocus={false} />
      </div>
    </main>
  );
}
