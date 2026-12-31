import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { TeamLogo } from "@/components/TeamLogo";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { logoWithoutWhiteBackdrop } from "@/lib/logoKnockout";

/**
 * The pieces the app's full-screen pages share: the game screen and the team
 * and player profiles all open on a team-colour banner that shrinks into one
 * line as you scroll, with round buttons along the top and the tabs pinned
 * under it. Keeping them here keeps the three screens feeling like one app.
 */

export const SAFE = "env(safe-area-inset-top)";

export const roundBtn =
  "pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white ring-1 ring-inset ring-white/20 backdrop-blur-md active:scale-95 transition-transform";

/**
 * How wide a strip the phone keeps for itself down the right side: an iPhone
 * Duo's clock and camera sit there. 0 on every other phone and on iPads.
 */
export function useClockStrip() {
  const [strip, setStrip] = useState(0);
  useLayoutEffect(() => {
    // Watched through an element as wide as the strip, because it changes
    // when the phone opens or closes and nothing announces that.
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;height:1px;width:env(safe-area-inset-right,0px);visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);
    const read = () => setStrip(probe.offsetWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(probe);
    return () => { ro.disconnect(); probe.remove(); };
  }, []);
  return strip;
}

/** A dark logo gets the site's soft light edge, so it still reads on a dark team colour. */
export const darkLift = "[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.75))_drop-shadow(0_0_7px_rgba(255,255,255,0.32))]";

// How many screens on show want each class: a league page under a game both
// want the light status bar, and closing the game mustn't take it away.
const htmlClassUsers = new Map<string, number>();

export function useHtmlClass(name: string) {
  useEffect(() => {
    const root = document.documentElement;
    htmlClassUsers.set(name, (htmlClassUsers.get(name) ?? 0) + 1);
    root.classList.add(name);
    return () => {
      const left = (htmlClassUsers.get(name) ?? 1) - 1;
      htmlClassUsers.set(name, left);
      if (left <= 0) root.classList.remove(name);
    };
  }, [name]);
}

export interface CutOutLogo {
  url: string | null;
  done: boolean;
}

/** A team's logo with any white backdrop taken out, for drawing straight on the team colour. */
export function useCutOutLogo(leagueId: string | null | undefined, team: string, extraLeagueIds?: string[]): CutOutLogo {
  const [art, setArt] = useState<CutOutLogo>({ url: null, done: false });
  const extra = extraLeagueIds?.join(",") ?? "";
  useEffect(() => {
    setArt({ url: null, done: false });
    if (!leagueId || !team) {
      setArt({ url: null, done: true });
      return;
    }
    let live = true;
    void getTeamLogoCached({ leagueId, teamName: team, extraLeagueIds: extra ? extra.split(",") : undefined })
      .then((u) => (u ? logoWithoutWhiteBackdrop(u) : null))
      .catch(() => null)
      .then((url) => { if (live) setArt({ url, done: true }); });
    return () => { live = false; };
  }, [leagueId, team, extra]);
  return art;
}

/** Any logo by its address (a league's), with a white backdrop taken out. */
export function useCutOutImage(src: string | null | undefined): CutOutLogo {
  const [art, setArt] = useState<CutOutLogo>({ url: null, done: false });
  useEffect(() => {
    setArt({ url: null, done: false });
    if (!src) {
      setArt({ url: null, done: true });
      return;
    }
    let live = true;
    void logoWithoutWhiteBackdrop(src)
      .catch(() => src)
      .then((url) => { if (live) setArt({ url: url || src, done: true }); });
    return () => { live = false; };
  }, [src]);
  return art;
}

/** The banner's texture over its colour: fine dots and a little shade at the edges. */
export function bannerBackground(base: string) {
  return [
    "radial-gradient(1.4px 1.4px at 50% 50%, rgba(255,255,255,0.10) 0, transparent 100%) 0 0 / 6px 6px",
    "linear-gradient(180deg, rgba(0,0,0,0) 30%, rgba(0,0,0,0.28) 100%)",
    "radial-gradient(60% 120% at 50% 48%, rgba(0,0,0,0.34) 0%, rgba(0,0,0,0.1) 55%, transparent 80%)",
    base,
  ].join(", ");
}

/**
 * The banner's progress from open (0) to one line (1), written to the
 * scroller as --p so only CSS follows the scroll. `onShut` hears when it
 * passes halfway, for the few things CSS can't do (turning taps off).
 */
export function useBannerProgress(scrollerRef: RefObject<HTMLElement>, distance: number, onShut?: (shut: boolean) => void) {
  const shutRef = useRef(false);
  const onShutRef = useRef(onShut);
  onShutRef.current = onShut;
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const p = Math.min(1, Math.max(0, el.scrollTop / distance));
      el.style.setProperty("--p", p.toFixed(4));
      const shut = p > 0.5;
      if (shut !== shutRef.current) {
        shutRef.current = shut;
        onShutRef.current?.(shut);
      }
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(apply); };
    apply();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [scrollerRef, distance]);
}

/** Moves a piece from its open spot towards its one-line spot as --p runs 0 → 1. */
export const bannerMove = (dx: number, dy: number, scale: number): CSSProperties => ({
  transform: `translate(calc(var(--p) * ${dx.toFixed(1)}px), calc(var(--p) * ${dy.toFixed(1)}px)) scale(calc(1 - var(--p) * ${(1 - scale).toFixed(4)}))`,
});
export const bannerFadeOut = (speed = 2.2, lift = 18): CSSProperties => ({
  opacity: `calc(1 - var(--p) * ${speed})` as unknown as number,
  transform: `translateY(calc(var(--p) * -${lift}px))`,
});
export const bannerFadeIn: CSSProperties = { opacity: "calc((var(--p) - 0.55) * 2.4)" as unknown as number };

/**
 * A team logo for the banner. Open, it sits in a white disc; shutting, the
 * disc fades away and the logo grows to fill its spot, straight on the team
 * colour. Sized by its parent.
 */
export function BannerLogo({ team, leagueId, art, dark, size, pad }: {
  team: string;
  leagueId: string | null | undefined;
  art: CutOutLogo;
  dark: boolean;
  size: number;
  pad: number;
}) {
  const grow = size / (size - 2 * pad) - 1;
  return (
    <span className="relative flex h-full w-full items-center justify-center">
      <span
        className="absolute inset-0 rounded-full bg-white shadow-[0_10px_24px_-10px_rgba(0,0,0,0.6)]"
        style={{ opacity: "calc(1 - var(--p) * 1.8)" as unknown as number }}
        aria-hidden="true"
      />
      <span
        className="relative flex h-full w-full items-center justify-center"
        style={{ padding: pad, transform: `scale(calc(1 + var(--p) * ${grow.toFixed(4)}))` }}
      >
        {art.url ? (
          <img src={art.url} alt="" draggable={false} className={`max-h-full max-w-full object-contain ${dark ? darkLift : ""}`} />
        ) : art.done && leagueId && team ? (
          <TeamLogo teamName={team} leagueId={leagueId} size="md" className="!h-full !w-full" />
        ) : null}
      </span>
    </span>
  );
}

/** The tabs, on the page colour, their rounded top over the banner. */
export function AppTabRow({ tabs, tab, onPick, label, height, scrollKey }: {
  tabs: Array<{ id: string; label: string }>;
  tab: string;
  onPick: (id: string) => void;
  label: string;
  height: number;
  /** Changes when the open tab's label should be scrolled back into view. */
  scrollKey?: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const clock = useClockStrip();
  const narrow = clock > 0 && window.innerWidth < 700;
  // Keep the open tab's label in view when the row scrolls sideways.
  useEffect(() => {
    const row = rowRef.current;
    const btn = row?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(tab)}"]`);
    if (!row || !btn || row.scrollWidth <= row.clientWidth) return;
    row.scrollTo({ left: btn.offsetLeft - (row.clientWidth - btn.offsetWidth) / 2, behavior: "smooth" });
  }, [tab, scrollKey]);
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 rounded-t-[20px] bg-[color:var(--ch-bg)]" style={{ height }}>
      <div
        ref={rowRef}
        className="flex h-full overflow-x-auto scrollbar-hide px-2 pad:mx-auto pad:max-w-[820px]"
        // Closed up to one line, the banner lifts the tabs level with a Duo's clock.
        style={{ marginRight: narrow && clock ? `calc(var(--p) * ${clock - 8}px)` : undefined }}
        role="tablist"
        aria-label={label}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            data-tab={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onPick(t.id)}
            className={`relative min-w-fit flex-1 px-3 text-[15px] font-semibold whitespace-nowrap transition-colors ${tab === t.id ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}
          >
            {t.label}
            {tab === t.id && <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-[color:var(--ch-text)]" />}
          </button>
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-0 h-px bg-[color:var(--ch-border)]" aria-hidden="true" />
    </div>
  );
}
