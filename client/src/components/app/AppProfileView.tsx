import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { Drawer } from "vaul";
import { Check, ChevronDown, ChevronLeft } from "lucide-react";
import { FollowIcon, SendIcon } from "@/components/ui/animated-state-icons";
import { currentEntryId, goBack } from "@/lib/appHistory";
import { shareLink } from "@/lib/nativeApp";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useExistingFollow, useToggleFollow, type NewFollow } from "@/lib/follows";
import { ensureContrast } from "@/lib/colorContrast";
import { useIsDarkLogo } from "@/lib/darkLogo";
import {
  AppTabRow, BannerLogo, SAFE, useClockStrip, bannerBackground, bannerFadeIn, bannerFadeOut, bannerMove,
  roundBtn, useBannerProgress, useCutOutImage, useCutOutLogo, useHtmlClass,
} from "./appChrome";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's team and player pages, in the same shape as its game screen: the
 * team's colour fills the top of the screen behind the clock, with the name,
 * a few headline numbers and the player's photo (or the team's logo). Scroll
 * and it shrinks into one pinned line, a small photo or logo beside the name,
 * with the back, share and follow buttons and the tabs under it, so the page
 * gives nearly all of the screen to what you're reading.
 *
 * Portalled over whatever route opened it, with its own scroller, as the game
 * screen is. The header is sticky with a negative top: it scrolls up by D and
 * holds. The name, numbers and photo scroll away with it; the buttons and the
 * one-line bar sit in a layer pushed back down by the same amount, so they
 * stay put, and --p (0 open → 1 shut) cross-fades the two.
 */

export interface AppProfileStat {
  label: string;
  value: string;
}

export type AppProfileArt =
  | {
      kind: "photo";
      /** A cut-out headshot, standing on the tabs. */
      url: string | null;
      focusY?: number | null;
      /** With no cut-out, their plain photo goes in a circle; with neither, their initials. */
      roundUrl?: string | null;
      initials: string;
    }
  | { kind: "logo"; team: string; leagueId: string | null; extraLeagueIds?: string[] }
  /** A logo by its address: a league's. */
  | { kind: "image"; url: string | null };

interface AppProfileViewProps {
  /** The team colour; darkened where needed so white text reads on it. */
  color: string | null | undefined;
  /** The page's accent (--ch-accent) for the sections below; portalled, they can't inherit it. */
  accent?: string;
  name: string;
  /** Small capitals above the name: "#13 · F". */
  eyebrow?: ReactNode;
  /** A line under the name: the team, a link. */
  meta?: ReactNode;
  /** Headline numbers along the bottom of the open banner. */
  stats?: AppProfileStat[];
  art: AppProfileArt;
  /** The middle of the top row while open: the competition, or a switcher for it. */
  topCenter?: ReactNode;
  share?: { path: string; title: string } | null;
  follow?: NewFollow | null;
  tabs: Array<{ id: string; label: string }>;
  tab: string;
  onTab: (id: string) => void;
  /** An inline profile closes itself; a page goes back through the app's history. */
  onBack?: () => void;
  /** The banner in neutral colours and the body as placeholders. */
  loading?: boolean;
  children?: ReactNode;
  testId?: string;
  /** A league page sits one layer down, so a game or player opened from it is always on top. */
  layer?: 47 | 48;
}

// Geometry, in CSS pixels below the status bar.
const E = 224; // the banner opened up
const C = 62; // closed down to one line
const D = E - C; // how far the header scrolls before it holds
const T = 46; // the tab row
const R = 14; // how far the tab row's rounded top overlaps the banner
const ROW = 48; // the button row along the top
const ROW_Y = 24; // the middle of that row
const SMALL = 30; // the photo or logo in the one-line bar
const BACK_EDGE = 54 + 6; // the one line stays clear of the back button…
const BUTTONS_EDGE = 94 + 6; // …and the share and follow buttons
const NAME_SHUT = 16; // the name's size in the one-line bar
const LOGO_BIG = 88;
const LOGO_PAD = 12;
const PHOTO_H = E - R - ROW + 8; // the photo stands on the tab row, clear of the buttons
const CONTENT_H = E - R - ROW - 16; // the name, line and numbers, above the tabs
const CONTENT_MID = ROW + CONTENT_H / 2;

/** How far down each screen was, by history entry and screen. */
const placeByEntry = new Map<string, number>();

function RoundFollow({ follow }: { follow: NewFollow }) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  // The follow may have been made from another of this person's pages.
  const existing = useExistingFollow(follow.kind, follow.key, follow.player_ids);
  const following = !!existing;
  const toggle = useToggleFollow();
  return (
    <button
      type="button"
      className={roundBtn}
      aria-pressed={following}
      aria-label={following ? `Following ${follow.label}` : `Follow ${follow.label}`}
      onClick={() => {
        if (!user) {
          navigate("/auth?tab=register");
          return;
        }
        toggle.mutate(
          { follow: existing ?? follow, following },
          {
            onSuccess: () => toast({ title: following ? `Unfollowed ${follow.label}` : `Following ${follow.label}` }),
            onError: () => toast({ title: "Couldn't update who you follow", description: "Check your connection and try again." }),
          },
        );
      }}
    >
      <FollowIcon active={following} size={17} weight={3.4} />
    </button>
  );
}

/** The widest the page under the banner gets, on an iPad. */
const PAGE_MAX = 1080;

/**
 * Shrinks the name until it fits two lines of its column and the block fits
 * the banner. Never cut short: past the smallest size it simply wraps.
 */
function useFitName(name: string, width: number, loading: boolean, room: number) {
  const ref = useRef<HTMLHeadingElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const block = blockRef.current;
    if (!el || !block) return;
    let size = 34;
    el.style.fontSize = `${size}px`;
    const tooBig = () =>
      el.scrollHeight > size * 0.98 * 2 + 2 || el.scrollWidth > el.clientWidth + 1 || block.offsetHeight > room;
    while (size > 20 && tooBig()) {
      size -= 2;
      el.style.fontSize = `${size}px`;
    }
  }, [name, width, loading, room]);
  return { ref, blockRef };
}

export default function AppProfileView({
  color, accent, name, eyebrow, meta, stats = [], art, topCenter, share, follow, tabs, tab, onTab, onBack, loading = false, children, testId, layer = 48,
}: AppProfileViewProps) {
  const [location, navigate] = useLocation();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const shutNameRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 390));
  const [nameW, setNameW] = useState(120);
  const [shut, setShut] = useState(false);
  const [sharing, setSharing] = useState(false);
  useHtmlClass("status-bar-light");
  useBannerProgress(scrollerRef, D, setShut);

  const teamLogoArt = useCutOutLogo(
    art.kind === "logo" ? art.leagueId : null,
    art.kind === "logo" ? art.team : "",
    art.kind === "logo" ? art.extraLeagueIds : undefined,
  );
  const imageArt = useCutOutImage(art.kind === "image" ? art.url : null);
  const logoArt = art.kind === "image" ? imageArt : teamLogoArt;
  const hasLogo = art.kind === "logo" || art.kind === "image";
  const logoDark = useIsDarkLogo(logoArt.url);

  useLayoutEffect(() => {
    const measure = () => {
      setWidth(scrollerRef.current?.clientWidth || window.innerWidth);
      setNameW(shutNameRef.current?.scrollWidth || 120);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (scrollerRef.current) ro.observe(scrollerRef.current);
    return () => ro.disconnect();
  }, [name, loading]);

  // A player or game opened from the page shows over it while its sections
  // step aside (tab is then none of the tabs). Coming back puts you where you were.
  const lastTop = useRef(0);
  const isTab = (id: string) => tabs.some((t) => t.id === id);
  // Where this screen was is also kept against its history entry, so going
  // back to it after it was swapped out for another page (a team opened from
  // the league's standings) lands in the same spot, once the page has loaded.
  const placeKey = useRef(`${currentEntryId() ?? ""}:${testId ?? ""}`).current;
  const onRealTab = useRef(false);
  onRealTab.current = !loading && isTab(tab);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onScroll = () => {
      lastTop.current = el.scrollTop;
      if (onRealTab.current) placeByEntry.set(placeKey, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [placeKey]);
  const restored = useRef(false);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || loading || restored.current) return;
    restored.current = true;
    const top = placeByEntry.get(placeKey) ?? 0;
    if (top <= 0) return;
    el.scrollTop = top;
    if (el.scrollTop >= top - 1) return;
    // Sections still loading: try again as they grow, until a touch or a few seconds pass.
    const ro = new ResizeObserver(() => {
      el.scrollTop = top;
      if (el.scrollTop >= top - 1) stop();
    });
    Array.from(el.children).forEach((c) => ro.observe(c));
    const timer = window.setTimeout(() => stop(), 4000);
    function stop() {
      ro.disconnect();
      window.clearTimeout(timer);
      el?.removeEventListener("touchstart", stop);
    }
    el.addEventListener("touchstart", stop, { passive: true });
    return stop;
  }, [loading, placeKey]);
  const prevTab = useRef(tab);
  const keptPlace = useRef<{ tab: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = prevTab.current;
    prevTab.current = tab;
    if (was === tab) return;
    if (isTab(was) && !isTab(tab)) keptPlace.current = { tab: was, top: lastTop.current };
    else if (keptPlace.current?.tab === tab) {
      const { top } = keptPlace.current;
      keptPlace.current = null;
      const el = scrollerRef.current;
      if (!el) return;
      el.scrollTop = top;
      // Again once anything still loading below has its height.
      requestAnimationFrame(() => { if (el.scrollTop < top) el.scrollTop = top; });
    } else keptPlace.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // A new tab starts at its top; a closed banner stays closed.
  const pickTab = useCallback((id: string) => {
    const el = scrollerRef.current;
    if (el && el.scrollTop > D) el.scrollTop = D;
    onTab(id);
  }, [onTab]);

  const doShare = async () => {
    if (!share || sharing) return;
    setSharing(true);
    await shareLink(share.path, share.title);
    setSharing(false);
  };

  // ── Layout ──────────────────────────────────────────────────────────────────
  // On an iPhone Duo everything keeps left of the clock, centred on the screen when it fits.
  const clock = useClockStrip();
  const usable = width - clock;
  const cx = width / 2;
  // The one line: the small photo or logo, then the name, centred on the screen
  // unless that would reach a button. A long name gets smaller, never cut.
  const room = usable - BACK_EDGE - BUTTONS_EDGE - SMALL - 8;
  const nameScale = Math.min(1, room / Math.max(1, nameW));
  const shutFont = Math.max(12, NAME_SHUT * nameScale);
  const wraps = NAME_SHUT * nameScale < 12;
  const shutNameW = Math.min(room, nameW * (shutFont / NAME_SHUT));
  const lineW = SMALL + 8 + shutNameW;
  const lineCx = Math.max(BACK_EDGE + lineW / 2, Math.min(cx, usable - BUTTONS_EDGE - lineW / 2));
  const lineLeft = lineCx - lineW / 2;

  const roundUrl = art.kind === "photo" && !art.url ? art.roundUrl ?? null : null;
  const artW = art.kind === "photo" ? (art.url ? 150 : roundUrl ? 116 : 104) : LOGO_BIG + 24;
  // On an iPad on its side the banner lines up with the page's column below it.
  const inset = Math.max(16, (width - PAGE_MAX) / 2 + 16);
  const artInset = Math.max(inset, clock);
  const textW = width - inset - artInset + 16 - artW;
  const { ref: nameRef, blockRef } = useFitName(name, textW, loading, CONTENT_H);

  const logoOpen = { x: width - artInset - LOGO_BIG / 2, y: CONTENT_MID };
  const logoShut = { x: lineLeft + SMALL / 2, y: ROW_Y };

  const fill = ensureContrast(loading ? "#334155" : color || "#334155", "#ffffff", 3);
  const background = bannerBackground(
    `linear-gradient(160deg, color-mix(in srgb, ${fill} 84%, #fff) 0%, ${fill} 48%, color-mix(in srgb, ${fill} 74%, #000) 100%)`,
  );
  const headerHeight = `calc(${SAFE} + ${E - R + T}px)`;
  const fadeAway: CSSProperties = { opacity: "calc(1 - var(--p) * 1.9)" as unknown as number };

  const smallPhoto = art.kind === "photo" && (
    <span
      className="absolute overflow-hidden rounded-full bg-white/15 ring-1 ring-inset ring-white/30"
      style={{ left: lineLeft, top: ROW_Y - SMALL / 2, width: SMALL, height: SMALL, ...bannerFadeIn }}
      aria-hidden="true"
    >
      {art.url || roundUrl ? (
        <img src={(art.url || roundUrl)!} alt="" draggable={false} className="h-full w-full object-cover" style={{ objectPosition: "center 12%" }} />
      ) : (
        <span className="ch-display flex h-full w-full items-center justify-center text-[12px] font-bold text-white">{art.initials}</span>
      )}
    </span>
  );

  const screen = (
    <div
      ref={scrollerRef}
      className="sa-pro fixed inset-0 overflow-y-auto overflow-x-hidden overscroll-y-contain [overflow-anchor:none]"
      style={{ "--p": 0, zIndex: layer, ...(accent ? { "--ch-accent": accent } : {}) } as CSSProperties}
      data-testid={testId}
    >
      <header className="sticky z-20" style={{ top: -D, height: headerHeight }}>
        {/* The colour, reaching up past the top so a pull-down never shows a gap. */}
        <div className="absolute inset-x-0 overflow-hidden" style={{ top: -400, height: `calc(400px + ${SAFE} + ${E + 10}px)`, background }} aria-hidden="true" />

        {!loading && (
          <>
            {/* The photo stands on the tab row and drifts up a little slower than the page. */}
            {art.kind === "photo" && art.url && (
              <div
                className="pointer-events-none absolute select-none overflow-hidden"
                style={{
                  right: artInset - 16,
                  bottom: T - 8, height: PHOTO_H, aspectRatio: "0.96",
                  opacity: "calc(1 - var(--p) * 1.7)" as unknown as number,
                  transform: "translateY(calc(var(--p) * 44px))",
                }}
                aria-hidden="true"
              >
                <img
                  src={art.url}
                  alt=""
                  draggable={false}
                  className="h-full w-full object-cover"
                  style={{ objectPosition: `center ${art.focusY ?? 100}%` }}
                  onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                />
              </div>
            )}
            {roundUrl && (
              <div
                className="pointer-events-none absolute overflow-hidden rounded-full bg-white/15 ring-[3px] ring-white/85 shadow-[0_10px_24px_-10px_rgba(0,0,0,0.6)]"
                style={{ right: artInset, width: 96, height: 96, top: `calc(${SAFE} + ${CONTENT_MID - 48}px)`, ...fadeAway }}
                aria-hidden="true"
              >
                <img src={roundUrl} alt="" draggable={false} className="h-full w-full object-cover" style={{ objectPosition: "center 20%" }} />
              </div>
            )}
            {art.kind === "photo" && !art.url && !roundUrl && (
              <div
                className="pointer-events-none absolute flex items-center justify-center rounded-full bg-white/15 ring-1 ring-inset ring-white/30"
                style={{ right: artInset, width: 84, height: 84, top: `calc(${SAFE} + ${CONTENT_MID - 42}px)`, ...fadeAway }}
                aria-hidden="true"
              >
                <span className="ch-display text-[30px] font-bold text-white">{art.initials}</span>
              </div>
            )}

            {/* The name, a line about them and the numbers, bottom-aligned above the tabs. */}
            <div
              className="absolute flex flex-col justify-end text-white"
              style={{ left: inset, top: `calc(${SAFE} + ${ROW}px)`, height: CONTENT_H, width: textW, ...fadeAway }}
            >
              <div ref={blockRef}>
              {eyebrow && (
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/75">{eyebrow}</div>
              )}
              <h1
                ref={nameRef}
                className="ch-display mt-1 font-bold uppercase leading-[0.98] tracking-tight [text-wrap:balance] drop-shadow-sm"
                data-testid="text-profile-name"
              >
                {name}
              </h1>
              {meta && <div className="mt-1.5 text-[13px] font-semibold leading-snug text-white/90">{meta}</div>}
              {stats.length > 0 && (
                <div className="mt-3 flex items-end gap-5">
                  {stats.map((s) => (
                    <div key={s.label} className="flex flex-col">
                      <span className="ch-score text-[25px] leading-none tabular-nums text-white">{s.value}</span>
                      <span className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/70">{s.label}</span>
                    </div>
                  ))}
                </div>
              )}
              </div>
            </div>
          </>
        )}

        {/* Everything that stays on screen, held in place while the header scrolls. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-10 text-white"
          style={{ height: `calc(${SAFE} + ${C}px)`, transform: `translateY(calc(var(--p) * ${D}px))` }}
        >
          <div className="relative" style={{ marginTop: SAFE }}>
            <div className="clear-clock [--pad:12px] relative flex items-center gap-2 px-3" style={{ height: ROW }}>
              <button
                type="button"
                onClick={() => (onBack ? onBack() : goBack(location, navigate))}
                className={roundBtn}
                aria-label="Back"
              >
                <ChevronLeft className="h-6 w-6 -translate-x-[1px]" strokeWidth={2.4} />
              </button>
              <div
                className="flex min-w-0 flex-1 justify-center text-center text-[12px] font-semibold leading-tight text-white/85"
                style={{ ...bannerFadeOut(2.6, 6), pointerEvents: shut ? "none" : "auto" }}
                aria-hidden={shut || undefined}
              >
                {!loading && topCenter}
              </div>
              {share && (
                <button type="button" onClick={doShare} className={roundBtn} aria-label={`Share ${share.title}`} disabled={loading}>
                  <SendIcon active={sharing} size={17} weight={3.2} />
                </button>
              )}
              {follow && !loading && <RoundFollow follow={follow} />}
            </div>

            {!loading && (
              <>
                {/* The one line: the small photo or the logo, and the name. */}
                {smallPhoto}
                {hasLogo && (
                  <span
                    className="absolute block"
                    style={{
                      left: logoOpen.x - LOGO_BIG / 2, top: logoOpen.y - LOGO_BIG / 2, width: LOGO_BIG, height: LOGO_BIG,
                      ...bannerMove(logoShut.x - logoOpen.x, logoShut.y - logoOpen.y, SMALL / LOGO_BIG),
                    }}
                    aria-hidden="true"
                  >
                    <BannerLogo team={art.kind === "logo" ? art.team : ""} leagueId={art.kind === "logo" ? art.leagueId : null} art={logoArt} dark={logoDark} size={LOGO_BIG} pad={LOGO_PAD} />
                  </span>
                )}
                <span
                  className={`absolute font-semibold leading-tight text-white ${wraps ? "" : "whitespace-nowrap"}`}
                  style={{
                    left: lineLeft + SMALL + 8, top: ROW_Y, width: wraps ? room : undefined,
                    fontSize: shutFont, transform: "translateY(-50%)", ...bannerFadeIn,
                  }}
                  aria-hidden={!shut || undefined}
                >
                  {name}
                </span>
                {/* Measured at full size to lay out the line. */}
                <span ref={shutNameRef} className="invisible absolute left-0 top-0 whitespace-nowrap font-semibold" style={{ fontSize: NAME_SHUT }} aria-hidden="true">
                  {name}
                </span>
              </>
            )}
          </div>
        </div>

        <AppTabRow tabs={loading ? [] : tabs} tab={tab} onPick={pickTab} label={`${name || "Profile"} sections`} height={T} />
      </header>

      <main
        className="mx-auto px-4 pt-4"
        style={{
          maxWidth: PAGE_MAX,
          // Tall enough that any tab can close the banner, and clear of the tab bar.
          minHeight: `calc(100dvh - ${SAFE} - ${C - R + T}px)`,
          paddingBottom: "calc(var(--app-tab-bar-height, 84px) + 24px)",
        }}
        role="tabpanel"
      >
        {loading ? (
          <SwishLoader size="lg" label="Loading" className="min-h-[40dvh]" />
        ) : (
          children
        )}
      </main>
    </div>
  );

  return createPortal(screen, document.body);
}

/** The top row's competition, as a chip that opens a picker. Wraps rather than cutting a long name short. */
export function AppPickerChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/20 py-1 pl-3 pr-2 text-center text-[12px] font-semibold leading-tight text-white ring-1 ring-inset ring-white/20 backdrop-blur-md active:scale-95 transition-transform"
    >
      <span className="min-w-0">{label}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2.6} aria-hidden="true" />
    </button>
  );
}

export interface AppPickerOption {
  key: string;
  label: string;
  /** A short note on the right: a record, a game count. */
  detail?: string | null;
  selected: boolean;
}

/** A sheet of choices from the bottom of the screen: a competition, or several. */
export function AppPickerSheet({ open, onOpenChange, title, options, onPick, note }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  options: AppPickerOption[];
  onPick: (key: string) => void;
  note?: string;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[70] bg-black/55" />
        <Drawer.Content
          className="sa-pro fixed inset-x-0 bottom-0 z-[70] flex max-h-[80dvh] flex-col rounded-t-[26px] pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] outline-none"
          aria-describedby={undefined}
        >
          <div className="mx-auto mb-3 h-1.5 w-11 shrink-0 rounded-full bg-[color:var(--ch-border-strong)]" aria-hidden="true" />
          <Drawer.Title className="ch-section-title mb-1 px-5">{title}</Drawer.Title>
          {note && <p className="mb-1 px-5 text-[13px] text-[color:var(--ch-text-2)]">{note}</p>}
          <div className="min-h-0 overflow-y-auto px-5">
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => onPick(o.key)}
                className="flex w-full items-center gap-3 border-b border-[color:var(--ch-border)] py-3.5 text-left last:border-b-0"
                aria-pressed={o.selected}
              >
                <span className={`min-w-0 flex-1 text-[15px] leading-snug ${o.selected ? "font-semibold text-[color:var(--ch-text)]" : "font-medium text-[color:var(--ch-text-2)]"}`}>
                  {o.label}
                </span>
                {o.detail && <span className="shrink-0 text-[13px] font-semibold tabular-nums text-[color:var(--ch-text-2)]">{o.detail}</span>}
                <Check className={`h-4 w-4 shrink-0 ${o.selected ? "text-[color:var(--ch-text)]" : "opacity-0"}`} strokeWidth={2.8} aria-hidden="true" />
              </button>
            ))}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** The app's profile around a page's sections, or the sections as they are on the website. */
export function AppProfileFrame({ app, children, ...props }: AppProfileViewProps & { app: boolean }) {
  return app ? <AppProfileView {...props}>{children}</AppProfileView> : <>{children}</>;
}
