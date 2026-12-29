import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { ArrowUp, History, Trophy, X } from "lucide-react";
import AskHistory from "@/components/ask-swish/AskHistory";
import AskUsage from "@/components/ask-swish/AskUsage";
import { useGlobalSearch, type SearchSuggestion } from "@/hooks/useGlobalSearch";
import { TeamLogo } from "@/components/TeamLogo";
import { PlayerSearchAvatar } from "@/components/PlayerSearchAvatar";
import { compactLogoUrl } from "@/lib/compactLogo";
import { DotBall } from "@/components/ask-swish/AskBall";
import { useAskScope, useAskSwish } from "@/components/ask-swish/AskSwishProvider";
import { useAuth } from "@/hooks/use-auth";
import SearchPreview from "@/components/home/SearchPreview";
import { HomeModeSwitch, type HomeMode } from "@/components/home/HomeModeToggle";
import { useAskIdeas } from "@/lib/askIdeas";

/** Concept (2026-12-15): Home's search bar sits on the tab bar instead of
 *  under the greeting. Off: the bar goes back under the greeting. */
export const HOME_DOCKED_BAR = true;

/**
 * The app Home's one bar for searching and asking, docked just above the tab
 * bar so everything else on Home moves up. Fully rounded, with the orange
 * glow running round it.
 *
 * The Search / Ask switch sits inside it. On Search, tapping the bar clears
 * Home to a blank screen; typing lists players, teams and leagues above the
 * bar, close to your thumb, and picking one raises a card with who it is
 * before you open their page. On Ask, the basketball and "What do you want
 * to find out?" fill the screen, and sending opens the conversation
 * (landing-page shows HomeAsk once it's under way).
 * Styles: the .home-dock rules in index.css.
 */
/** On anything round the bar: iOS moves focus on the mouse-down a tap sends,
 *  after the pointer-down, so both are stopped to keep the keyboard up. */
const keepFocus = {
  onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(),
  onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
};

/**
 * `conversation`: Home is showing an Ask conversation. The bar stays the same
 * one bar, set to Ask, and a question joins the conversation behind it;
 * switching it to Search goes back to Home (`onSearch`), the conversation kept.
 */
export default function HomeDock({ onAsk, conversation = false, onSearch }: { onAsk: () => void; conversation?: boolean; onSearch?: () => void }) {
  const { query, setQuery, suggestions } = useGlobalSearch();
  const { ask, busy, turns, history } = useAskSwish();
  const [showHistory, setShowHistory] = useState(false);
  const { user } = useAuth();
  const [, navigate] = useLocation();
  useAskScope(null, "page");
  const [focused, setFocused] = useState(false);
  // The switch is the bar's own: only sending a question leaves Home.
  const [mode, setMode] = useState<HomeMode>(conversation ? "ask" : "search");
  const asking = mode === "ask";
  const [picked, setPicked] = useState<SearchSuggestion | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const typed = query.trim();
  // In a conversation, Ask types straight over it: no basketball screen.
  const active = (focused || typed.length > 0 || !!picked) && !(conversation && mode === "ask");
  // "No match" only once the search has had time to answer, not while it loads.
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(typed), 1200);
    return () => window.clearTimeout(t);
  }, [typed]);

  // Home's page leaves room at the bottom for the bar.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("home-docked");
    return () => root.classList.remove("home-docked");
  }, []);

  // In a conversation there's no screen over the answers to close: a touch
  // anywhere off the bar puts the keyboard away (scrolling still works).
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!conversation || !focused) return;
    const away = (e: PointerEvent) => {
      if (formRef.current?.contains(e.target as Node)) return;
      inputRef.current?.blur();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [conversation, focused]);

  // On Home, Ask is only on while its screen is open: once that closes (the
  // X, or the keyboard put away with nothing typed) the bar is Search again,
  // and the AI note goes with it.
  useEffect(() => {
    if (!conversation && !active && mode === "ask") setMode("search");
  }, [conversation, active, mode]);

  const close = () => {
    setQuery("");
    setFocused(false);
    setPicked(null);
    inputRef.current?.blur();
  };

  const ideas = useAskIdeas(3);

  const send = (text = typed) => {
    if (!text) return;
    if (!asking) {
      // Search: Return opens the top match's card.
      if (suggestions[0]) setPicked(suggestions[0]);
      return;
    }
    if (!user) return navigate("/auth");
    if (busy) return;
    ask(text);
    onAsk();
    close();
  };

  // On the body, not inside Home's page layer, so the bar sits above a
  // result's card and its backdrop rather than under them.
  return createPortal(
    <div className="sa-pro">
      {showHistory && (
        <AskHistory
          onClose={() => setShowHistory(false)}
          // An old conversation opens on Home's Ask screen.
          onOpened={() => {
            close();
            onAsk();
          }}
        />
      )}
      {active && (
        <div className="home-dock-cover fixed inset-0 z-[44] bg-[color:var(--ch-bg)]" aria-hidden="true" />
      )}
      {active && (
        <div className="home-dock-focus fixed inset-x-0 top-0 z-[44] flex flex-col">
          <div className="clear-clock [--pad:16px] flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+10px)]">
            {asking && history.length > 0 ? (
              <button
                type="button"
                {...keepFocus}
                onClick={() => {
                  setShowHistory(true);
                  inputRef.current?.blur();
                }}
                className="h-9 inline-flex items-center gap-1.5 rounded-full px-3.5 bg-[color:var(--ch-surface-3)] text-[13px] font-semibold text-[color:var(--ch-text-2)]"
              >
                <History className="h-4 w-4" aria-hidden="true" />
                History
              </button>
            ) : <span />}
            {/* How many questions are left, between History and close. */}
            {user && asking && <span {...keepFocus}><AskUsage /></span>}
            <button
              type="button"
              {...keepFocus}
              onClick={close}
              aria-label="Close search"
              className="h-9 w-9 rounded-full grid place-items-center bg-[color:var(--ch-surface-3)] text-[color:var(--ch-text-2)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {!asking && suggestions.length > 0 ? (
            // Results stack up from the bar, so the best match sits nearest the thumb.
            <ul role="listbox" className="home-dock-results mt-auto mx-4 max-h-full overflow-y-auto overscroll-contain flex flex-col-reverse gap-0.5 pb-3">
              {suggestions.map((item: SearchSuggestion, index: number) => (
                <li
                  key={index}
                  role="option"
                  aria-selected={false}
                  {...keepFocus}
                  // The keyboard stays up under the card, ready for the next search.
                  onClick={() => setPicked(item)}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-2xl active:bg-[color:var(--ch-surface-3)]"
                >
                  <SuggestionMark item={item} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15px] font-semibold text-[color:var(--ch-text)] truncate">{item.name}</span>
                    <span className="block text-xs text-[color:var(--ch-muted)] truncate">
                      {item.type === "player" ? item.team : item.type === "team" ? item.league_name : "League"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : !asking ? (
            typed && settled === typed ? (
              <p className="mt-auto pb-6 text-center text-[14px] text-[color:var(--ch-muted)]">No players, teams or leagues match that.</p>
            ) : null
          ) : (
            <div className="home-dock-prompt flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4">
                <span className="home-dock-ball">
                  <DotBall size={92} mode="float" glow />
                </span>
                <p className="ch-display text-[26px] leading-tight font-bold tracking-tight text-center text-[color:var(--ch-text)] px-8">
                  What do you want to find out?
                </p>
              </div>
              {/* Three questions to try, new each day: put away once you start typing. */}
              {!typed && ideas.length > 0 && (
                <ul className="home-dock-ideas px-6 pt-4 pb-9 flex flex-col items-center gap-2.5" aria-label="Questions to try">
                  {ideas.map((idea) => (
                    <li key={idea} className="w-full flex justify-center">
                      <button
                        type="button"
                        {...keepFocus}
                        onClick={() => send(idea)}
                        className="max-w-full rounded-[26px] px-5 py-3 text-center text-[15px] leading-snug text-[color:var(--ch-text-2)] bg-[color:var(--ch-surface-3)] active:scale-[0.98] transition-transform"
                      >
                        {idea}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <div data-story-search className={`home-dock fixed inset-x-0 z-[48] px-4${active ? " is-active" : ""}`}>
        {/* Always centred just above the bar while it's set to Ask. */}
        {asking && (active || conversation) && (
          <p className="home-dock-note pointer-events-none absolute inset-x-4 bottom-full mb-2 text-center text-[11px] leading-tight text-[color:var(--ch-muted)]">
            Answers are AI-generated and may include inaccuracies.
          </p>
        )}
        <form
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          role="search"
          className="home-dock-bar ch-search-glow flex items-center gap-2 h-[56px] pl-1.5 pr-2 rounded-full bg-[color:var(--ch-surface)] border border-[color:var(--ch-border-strong)] focus-within:border-[color:var(--ch-accent)]"
        >
          {/* Keeps the box focused while you switch, so the keyboard stays up. */}
          <span className="contents" {...keepFocus}>
            <HomeModeSwitch
              mode={mode}
              inset
              plain
              onChange={(m) => {
                if (conversation && m === "search") return onSearch?.();
                // A conversation is open: Ask goes straight back to it.
                if (!conversation && m === "ask" && turns.length > 0) {
                  close();
                  return onAsk();
                }
                setMode(m);
                // Ask opens straight onto the basketball, ready to type.
                // Set Ask's "send" key first: iOS only opens the keyboard for a
                // focus made right in the tap, before React has re-rendered.
                const box = inputRef.current;
                if (!box) return;
                box.enterKeyHint = m === "ask" ? "send" : "search";
                // Ask always opens the keyboard; Search keeps it if it was up.
                if (m === "ask" || focused) box.focus();
              }}
            />
          </span>
          <label htmlFor="home-dock-search" className="sr-only">Search for a player, team or league, or ask Swish</label>
          <input
            ref={inputRef}
            id="home-dock-search"
            type="text"
            autoComplete="off"
            enterKeyHint={asking ? "send" : "search"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              // Typing something else puts the card away.
              setPicked(null);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={asking ? "Ask Swish anything" : "Search any player, team or league"}
            className="flex-1 min-w-0 bg-transparent text-[16px] text-[color:var(--ch-text)] placeholder:text-[color:var(--ch-muted)] focus:outline-none"
            data-testid="home-search-input"
          />
          {asking && typed && (
            <button
              type="submit"
              {...keepFocus}
              aria-label="Ask Swish"
              className="h-10 w-10 shrink-0 rounded-full grid place-items-center bg-orange-500 text-white active:bg-orange-600"
            >
              <ArrowUp className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </form>
      </div>

      <SearchPreview
        item={picked}
        onClose={() => setPicked(null)}
        onOpen={(href) => {
          close();
          window.setTimeout(() => navigate(href), 260);
        }}
      />
    </div>,
    document.body,
  );
}

function SuggestionMark({ item }: { item: SearchSuggestion }) {
  if (item.type === "league" || item.type === "competition") {
    return item.logo_url ? (
      <span className="h-10 w-10 rounded-xl bg-white ring-1 ring-black/5 flex items-center justify-center overflow-hidden shrink-0">
        <img src={compactLogoUrl(item.logo_url)} alt="" className="h-7 w-7 object-contain" />
      </span>
    ) : (
      <span className="h-10 w-10 rounded-xl ch-tile flex items-center justify-center shrink-0">
        <Trophy className="h-4 w-4 text-orange-500" />
      </span>
    );
  }
  if (item.type === "team") {
    return (
      <span className="h-10 w-10 rounded-xl bg-white ring-1 ring-black/5 flex items-center justify-center overflow-hidden shrink-0">
        <TeamLogo teamName={item.name} leagueId={item.league_id} size="sm" />
      </span>
    );
  }
  return <PlayerSearchAvatar name={item.name} photoUrl={item.photo_url} />;
}
