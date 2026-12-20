import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { appTourQueued, finishAppTour } from "@/lib/appTour";
import { appOnboardingQueued, ONBOARDING_DONE_EVENT } from "@/lib/appOnboarding";

/**
 * The first-time walkthrough: after the first sign-in on a phone, Home dims
 * and a short run of prompts points at where things are, one at a time, with
 * a cut-out around each. Skip ends it at any point; either way it doesn't
 * come back on its own (lib/appTour.ts). Explore › More › App tour replays it.
 *
 * A step whose target isn't on screen (the Following rail still loading, say)
 * waits a moment, then is left out.
 */

type Step = { target: string; title: string; text: string };

const STEPS: Step[] = [
  {
    target: "[data-story-search]",
    title: "Search or ask",
    text: "Find any player, team or league. Tap the sparkle to ask Swish a question in your own words.",
  },
  {
    target: 'section[aria-labelledby="following-heading"]',
    title: "Following",
    text: "The players, teams and leagues you follow live here. Tap a face to catch up on their latest.",
  },
  {
    target: '.app-tab-bar a[href="/scores"]',
    title: "Scores",
    text: "Live games and results. The icon glows red while a game is on.",
  },
  {
    target: '.app-tab-bar a[href="/stats"]',
    title: "Stats",
    text: "Player, team and lineup tables for every league.",
  },
  {
    target: '.app-tab-bar a[href="/feed"]',
    title: "Feed",
    text: "Big games, records and photos as they happen, with the leagues you follow first.",
  },
  {
    target: '.app-tab-bar a[href="/explore"]',
    title: "Explore",
    text: "Leagues, history, photographers and your settings. You can replay this tour from here too.",
  },
];

const PAD = 8;
const EDGE = 6;
const GAP = 14;
const WAIT_FOR_TARGET = 1500;

type Box = { top: number; left: number; width: number; height: number };

function visible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function inFixedBar(el: HTMLElement) {
  return !!el.closest(".app-tab-bar");
}

export default function AppTour() {
  const { user } = useAuth();
  const [location, setLocation] = useLocation();
  const [open, setOpen] = useState(false);
  // The first-run setup (AppOnboarding) goes first; this starts when it ends.
  const [setupDone, setSetupDone] = useState(0);
  useEffect(() => {
    const done = () => setSetupDone((n) => n + 1);
    window.addEventListener(ONBOARDING_DONE_EVENT, done);
    return () => window.removeEventListener(ONBOARDING_DONE_EVENT, done);
  }, []);

  // Starts on Home, once signed in: queued by a first sign-in, or asked for
  // with ?tour (Explore's "App tour" row). Holds off while the opening plays.
  useEffect(() => {
    if (open || !user || location !== "/") return;
    const asked = new URLSearchParams(window.location.search).has("tour");
    if (!asked && (!appTourQueued() || appOnboardingQueued())) return;
    if (asked) window.history.replaceState(window.history.state, "", "/");
    const root = document.documentElement;
    let timer = 0;
    const start = () => {
      if (root.classList.contains("app-intro-open")) return;
      observer.disconnect();
      timer = window.setTimeout(() => setOpen(true), asked ? 350 : 900);
    };
    const observer = new MutationObserver(start);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    start();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [open, user, location, setupDone]);

  // Leaving Home some other way (a notification opened, say) ends it.
  useEffect(() => {
    if (open && location !== "/") {
      finishAppTour();
      setOpen(false);
    }
  }, [open, location]);

  if (!open) return null;
  return (
    <TourOverlay
      onClose={(next) => {
        finishAppTour();
        setOpen(false);
        if (next) setLocation(next);
        else window.scrollTo({ top: 0, behavior: "smooth" });
      }}
    />
  );
}

function TourOverlay({ onClose: close }: { onClose: (next?: string) => void }) {
  // Held in a ref so a re-render of the parent doesn't restart the steps.
  const closeRef = useRef(close);
  closeRef.current = close;
  const onClose = useCallback((next?: string) => closeRef.current(next), []);
  const [index, setIndex] = useState(-1);
  const [box, setBox] = useState<Box | null>(null);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const targetRef = useRef<HTMLElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const reduced = useRef(window.matchMedia("(prefers-reduced-motion: reduce)").matches).current;

  const measure = useCallback(() => {
    const el = targetRef.current;
    setView({ w: window.innerWidth, h: window.innerHeight });
    if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    // Kept inside the screen, so a full-width section still shows its whole ring.
    const left = Math.max(EDGE, r.left - PAD);
    const right = Math.min(window.innerWidth - EDGE, r.right + PAD);
    const top = Math.max(EDGE, r.top - PAD);
    const bottom = Math.min(window.innerHeight - EDGE, r.bottom + PAD);
    setBox({ top, left, width: right - left, height: bottom - top });
  }, []);

  // Finds the next step (from `from`) whose target shows up in time.
  const goTo = useCallback(
    (from: number) => {
      let cancelled = false;
      const attempt = (i: number, waited: number) => {
        if (cancelled) return;
        if (i >= STEPS.length) return onClose();
        const el = document.querySelector(STEPS[i].target);
        if (visible(el)) {
          targetRef.current = el;
          if (!inFixedBar(el)) el.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
          setIndex(i);
          measure();
          // Smooth scrolling doesn't always fire scroll events to the end.
          window.setTimeout(measure, 420);
          return;
        }
        if (waited < WAIT_FOR_TARGET) window.setTimeout(() => attempt(i, waited + 150), 150);
        else attempt(i + 1, 0);
      };
      attempt(from, 0);
      return () => {
        cancelled = true;
      };
    },
    [measure, onClose, reduced],
  );

  useEffect(() => goTo(0), [goTo]);

  useEffect(() => {
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  useEffect(() => {
    // The prompt itself takes focus, so a screen reader reads it out.
    if (index >= 0) bubbleRef.current?.focus({ preventScroll: true });
  }, [index]);

  // The steps still to come that are on screen, for the dots and the last-step buttons.
  const shown = STEPS.map((s) => visible(document.querySelector(s.target)));
  const total = shown.filter(Boolean).length;
  const position = shown.slice(0, index + 1).filter(Boolean).length;
  const last = index >= 0 && !shown.slice(index + 1).some(Boolean);
  const next = () => (last ? onClose() : goTo(index + 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const step = index >= 0 ? STEPS[index] : null;
  const width = Math.min(320, view.w - 32);
  let bubble: CSSProperties | null = null;
  let caretLeft = width / 2;
  let above = false;
  if (box) {
    const centreX = box.left + box.width / 2;
    above = box.top + box.height / 2 > view.h / 2;
    const left = Math.max(16, Math.min(view.w - 16 - width, centreX - width / 2));
    caretLeft = Math.max(22, Math.min(width - 22, centreX - left));
    bubble = above
      ? { left, width, bottom: view.h - box.top + GAP }
      : { left, width, top: box.top + box.height + GAP };
  }

  return createPortal(
    <div
      className="app-tour fixed inset-0 z-[95]"
      style={{ touchAction: "none" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-tour-title"
      aria-describedby="app-tour-text"
      onClick={(e) => {
        // A tap on the dimmed page moves on, like Next.
        if (e.target === e.currentTarget) next();
      }}
    >
      {box ? (
        <div
          aria-hidden="true"
          className="app-tour-spot pointer-events-none fixed rounded-2xl"
          style={{
            top: box.top,
            left: box.left,
            width: box.width,
            height: box.height,
            boxShadow: "0 0 0 2px rgba(249,115,22,.95), 0 0 0 200vmax rgba(5,8,15,.68)",
            transition: reduced ? "none" : "top 350ms cubic-bezier(.2,.8,.2,1), left 350ms cubic-bezier(.2,.8,.2,1), width 350ms cubic-bezier(.2,.8,.2,1), height 350ms cubic-bezier(.2,.8,.2,1)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0" style={{ background: "rgba(5,8,15,.68)" }} />
      )}

      {step && bubble && (
        <div
          key={index}
          ref={bubbleRef}
          tabIndex={-1}
          className={`sa-pro app-tour-bubble fixed rounded-2xl outline-none border border-[color:var(--ch-border)] bg-[color:var(--ch-bg)] p-4 shadow-[0_18px_50px_rgba(0,0,0,.35)] ${above ? "app-tour-bubble--above" : ""}`}
          style={bubble}
        >
          <span
            aria-hidden="true"
            className="absolute h-3 w-3 rotate-45 border-[color:var(--ch-border)] bg-[color:var(--ch-bg)]"
            style={{
              left: caretLeft - 6,
              ...(above
                ? { bottom: -6.5, borderRightWidth: 1, borderBottomWidth: 1 }
                : { top: -6.5, borderLeftWidth: 1, borderTopWidth: 1 }),
            }}
          />
          <h2 id="app-tour-title" className="text-[17px] font-semibold text-[color:var(--ch-text)]">
            {step.title}
          </h2>
          <p id="app-tour-text" className="mt-1 text-[15px] leading-snug text-[color:var(--ch-text-2)]">
            {step.text}
          </p>
          <div className="mt-4 flex items-center gap-3">
            <div className="flex flex-1 items-center gap-1.5" aria-label={`Step ${position} of ${total}`} role="img">
              {Array.from({ length: total }, (_, i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all ${i + 1 === position ? "w-4 bg-orange-500" : "w-1.5 bg-[color:var(--ch-border-strong)]"}`}
                />
              ))}
            </div>
            {last ? (
              <button type="button" onClick={() => onClose("/preferences")} className="text-[14px] font-medium text-[color:var(--ch-accent)]">
                Pick favourites
              </button>
            ) : (
              <button type="button" onClick={() => onClose()} className="text-[14px] font-medium text-[color:var(--ch-muted)]">
                Skip
              </button>
            )}
            <button type="button" onClick={next} className="ch-btn ch-btn-primary h-9 px-4 text-[14px]">
              {last ? "Done" : "Next"}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
