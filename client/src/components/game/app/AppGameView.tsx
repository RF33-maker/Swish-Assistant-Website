import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "wouter";
import { Drawer } from "vaul";
import { ChevronLeft } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import FollowButton from "@/components/FollowButton";
import LeagueFollowButton from "@/components/LeagueFollowButton";
import { FollowIcon, SendIcon } from "@/components/ui/animated-state-icons";
import { useCountUp, type MatchupColors } from "@/components/game/GameScoreHero";
import { goBack } from "@/lib/appHistory";
import { shareLink } from "@/lib/nativeApp";
import { parseScheduleTime } from "@/lib/scheduleTime";
import { useIsFollowing } from "@/lib/follows";
import { clubDisplayName, clubSlug } from "@shared/teamIdentity";
import { gamePath, teamPath } from "@shared/seo";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { logoWithoutWhiteBackdrop } from "@/lib/logoKnockout";
import { useIsDarkLogo } from "@/lib/darkLogo";

/**
 * The app's game screen. The teams' colours fill the top of the screen, up
 * behind the clock, with each side's logo and score and the game clock between
 * them. Scrolling shrinks the banner into one line (logos, scores, clock) that
 * stays pinned with the back, share and follow buttons, and the tabs sit
 * under it, so the score is always in view whichever tab is open. Before the
 * game the middle counts down to tip-off instead.
 *
 * It covers the league page it is opened from (portalled to the body, with its
 * own scroller), so nothing of that page's header or padding gets in the way.
 *
 * How the banner shrinks without moving the page: the header is sticky with a
 * negative top, so it scrolls up by D and then holds. A "pinned" layer inside
 * it is pushed back down by the same amount, so what's in it stays put on
 * screen, and its pieces move from the big layout to the one-line layout as
 * --p runs from 0 to 1. Only transforms and opacity change while scrolling.
 */

export interface AppGameTab {
  id: string;
  label: string;
  content: ReactNode;
}

interface AppGameViewProps {
  gameKey: string;
  leagueId: string | null;
  leagueSlug?: string;
  competitionName?: string | null;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  state: "live" | "final" | "upcoming";
  /** "Q3 · 4:12" or "Halftime" while live. */
  liveLabel?: string | null;
  date?: string | null;
  colors: MatchupColors;
  tabs: AppGameTab[];
  tab: string;
  onTab: (id: string) => void;
  /** Shown before the game has loaded: the banner in neutral colours, no tabs. */
  loading?: boolean;
  /** Anything that lives alongside the screen (the player sheet). */
  children?: ReactNode;
}

// Banner geometry, in CSS pixels below the status bar.
const E = 196; // the banner opened up
const C = 62; // the banner closed down to one line
const D = E - C; // how far the header scrolls before it holds
const T = 46; // the tab row
const R = 14; // how far the tab row's rounded top overlaps the banner
const ROW = 48; // the button row along the top
const ROW_Y = 24; // the middle of that row

const BIG_LOGO = 60;
const LOGO_PAD = 9; // the white disc round the logo when open
const SMALL_LOGO = 30; // shut, the logo itself, no disc
const SMALL_SCORE = 28;
const MID_Y = 90; // the middle of the logos and scores when open
const GAP_OPEN = 40; // each score's inner edge from the middle when open
const GAP_SHUT = 36;
const TIP_SHUT = 48; // half the width of the tip-off time in the one-line banner
const BACK_EDGE = 54 + 6; // the one line stays clear of the back button…
const BUTTONS_EDGE = 94 + 6; // …and the share and follow buttons on the right

/** A team's logo with any white backdrop taken out, for drawing straight on the team colour. */
function useCutOutLogo(leagueId: string | null, team: string) {
  const [art, setArt] = useState<{ url: string | null; done: boolean }>({ url: null, done: false });
  useEffect(() => {
    setArt({ url: null, done: false });
    if (!leagueId || !team) return;
    let live = true;
    void getTeamLogoCached({ leagueId, teamName: team })
      .then((u) => (u ? logoWithoutWhiteBackdrop(u) : null))
      .catch(() => null)
      .then((url) => { if (live) setArt({ url, done: true }); });
    return () => { live = false; };
  }, [leagueId, team]);
  return art;
}

const SAFE = "env(safe-area-inset-top)";

function useHtmlClass(name: string) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(name);
    return () => root.classList.remove(name);
  }, [name]);
}

function shortDate(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${day} · ${time}`;
}

function PulseDot() {
  return (
    <span className="relative flex h-2 w-2" aria-hidden="true">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/80 motion-reduce:animate-none" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
    </span>
  );
}

/** Seconds to tip-off, ticking. The schedule holds UK wall-clock times. */
function useTipOff(date: string | null | undefined) {
  const target = useMemo(() => (date ? parseScheduleTime(date).getTime() : NaN), [date]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [target]);
  const known = Number.isFinite(target);
  const s = known ? Math.max(0, Math.floor((target - now) / 1000)) : 0;
  return {
    known,
    arrived: known && s === 0,
    days: Math.floor(s / 86400),
    hours: Math.floor(s / 3600) % 24,
    minutes: Math.floor(s / 60) % 60,
    seconds: s % 60,
  };
}

/** "17:00", and "Sat" or "Today", as the fixture list shows them. */
function tipParts(date: string | null | undefined) {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const today = new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });
  return { time, weekday: day === today ? "Today" : day.split(" ")[0] };
}

/** Open banner, before the game: a countdown to tip-off in the score's lettering. */
function TipOffOpen({ date }: { date?: string | null }) {
  const t = useTipOff(date);
  const parts = tipParts(date);
  if (!t.known) {
    return (
      <span className="rounded-full bg-black/30 px-2.5 py-[3px] text-[11px] font-bold uppercase tracking-[0.14em] text-white ring-1 ring-inset ring-white/20">
        Upcoming
      </span>
    );
  }
  if (t.arrived) {
    return (
      <div className="flex flex-col items-center">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.22em] text-white/80">Tip-off time</span>
        {parts && <span className="ch-score mt-1.5 text-[30px] leading-none tabular-nums text-white">{parts.time}</span>}
      </div>
    );
  }
  const groups: Array<[number, string]> = t.days > 0
    ? [[t.days, t.days === 1 ? "day" : "days"], [t.hours, "hrs"], [t.minutes, "min"]]
    : [[t.hours, "hrs"], [t.minutes, "min"], [t.seconds, "sec"]];
  return (
    <div className="flex flex-col items-center" role="timer" aria-label={`Tip-off in ${groups.map(([v, l]) => `${v} ${l}`).join(", ")}`}>
      <span className="text-[10.5px] font-bold uppercase tracking-[0.22em] text-white/80">Tip-off in</span>
      <div className="mt-1.5 flex items-start gap-3">
        {groups.map(([value, label]) => (
          <div key={label} className="flex flex-col items-center">
            <span className="ch-score text-[30px] leading-none tabular-nums text-white">{String(value).padStart(2, "0")}</span>
            <span className="mt-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-white/70">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One-line banner, before the game: when it tips off. */
function TipOffShut({ date }: { date?: string | null }) {
  const parts = tipParts(date);
  return (
    <span className="whitespace-nowrap text-[12.5px] font-bold tabular-nums text-white">
      {parts ? `${parts.weekday} ${parts.time}` : "Upcoming"}
    </span>
  );
}

const roundBtn =
  "pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white ring-1 ring-inset ring-white/20 backdrop-blur-md active:scale-95 transition-transform";

function FollowSheet({ open, onOpenChange, homeTeam, awayTeam, leagueId, leagueSlug, competitionName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  homeTeam: string;
  awayTeam: string;
  leagueId: string | null;
  leagueSlug?: string;
  competitionName?: string | null;
}) {
  const row = "flex items-center gap-3 border-b border-[color:var(--ch-border)] py-3 last:border-b-0";
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[70] bg-black/55" />
        <Drawer.Content className="sa-pro fixed inset-x-0 bottom-0 z-[70] rounded-t-[26px] px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] outline-none" aria-describedby={undefined}>
          <div className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-[color:var(--ch-border-strong)]" aria-hidden="true" />
          <Drawer.Title className="ch-section-title mb-1">Follow</Drawer.Title>
          <p className="mb-2 text-[13px] text-[color:var(--ch-text-2)]">Their games come first on your Home and in your Feed.</p>
          {[homeTeam, awayTeam].filter(Boolean).map((team) => (
            <div key={team} className={row}>
              {leagueId && <TeamLogo teamName={team} leagueId={leagueId} size="sm" />}
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{clubDisplayName(team)}</span>
              <FollowButton
                show="button"
                follow={{ kind: "team", key: clubSlug(team), label: clubDisplayName(team), subtitle: competitionName || null, image_url: null, league_id: leagueId, player_ids: [] }}
              />
            </div>
          ))}
          {leagueSlug && (
            <div className={`${row} empty:hidden`}>
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{competitionName || "This competition"}</span>
              <LeagueFollowButton target={{ compSlug: leagueSlug }} tone="page" show="button" />
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export default function AppGameView({
  gameKey, leagueId, leagueSlug, competitionName, homeTeam, awayTeam, homeScore, awayScore, state, liveLabel, date,
  colors, tabs, tab, onTab, loading = false, children,
}: AppGameViewProps) {
  const [location, navigate] = useLocation();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const homeScoreRef = useRef<HTMLSpanElement>(null);
  const awayScoreRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 390));
  const [scoreW, setScoreW] = useState({ home: 60, away: 60 });
  const [sharing, setSharing] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const homeArt = useCutOutLogo(leagueId, homeTeam);
  const awayArt = useCutOutLogo(leagueId, awayTeam);
  const homeArtDark = useIsDarkLogo(homeArt.url);
  const awayArtDark = useIsDarkLogo(awayArt.url);
  useHtmlClass("status-bar-light");

  const homeShown = useCountUp(homeScore ?? 0).shown;
  const awayShown = useCountUp(awayScore ?? 0).shown;
  const hasScore = homeScore != null && awayScore != null && state !== "upcoming";
  const bigFont = (homeScore ?? 0) >= 100 || (awayScore ?? 0) >= 100 ? 40 : 54;
  const shrink = SMALL_SCORE / bigFont;

  // The banner's progress from open (0) to one line (1), as a CSS variable.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const p = Math.min(1, Math.max(0, el.scrollTop / D));
      el.style.setProperty("--p", p.toFixed(4));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(apply); };
    apply();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);

  // The one-line layout depends on the screen width and how wide the scores are.
  useLayoutEffect(() => {
    const measure = () => {
      setWidth(scrollerRef.current?.clientWidth || window.innerWidth);
      setScoreW({ home: homeScoreRef.current?.offsetWidth || 60, away: awayScoreRef.current?.offsetWidth || 60 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (scrollerRef.current) ro.observe(scrollerRef.current);
    if (homeScoreRef.current) ro.observe(homeScoreRef.current);
    if (awayScoreRef.current) ro.observe(awayScoreRef.current);
    return () => ro.disconnect();
  }, [hasScore, bigFont, loading]);

  // A new tab starts at its top; a closed banner stays closed.
  const pickTab = useCallback((id: string) => {
    const el = scrollerRef.current;
    if (el && el.scrollTop > D) el.scrollTop = D;
    onTab(id);
  }, [onTab]);

  // Keep the open tab's label in view when the row scrolls sideways.
  const tabRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabRowRef.current;
    const btn = row?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(tab)}"]`);
    if (!row || !btn || row.scrollWidth <= row.clientWidth) return;
    row.scrollTo({ left: btn.offsetLeft - (row.clientWidth - btn.offsetWidth) / 2, behavior: "smooth" });
  }, [tab]);

  const share = async () => {
    if (sharing) return;
    setSharing(true);
    await shareLink(gamePath(leagueSlug, gameKey), `${clubDisplayName(homeTeam)} v ${clubDisplayName(awayTeam)}`);
    setSharing(false);
  };
  const followsHome = useIsFollowing("team", homeTeam ? clubSlug(homeTeam) : null);
  const followsAway = useIsFollowing("team", awayTeam ? clubSlug(awayTeam) : null);

  // ── Layout: where each piece sits open, and where it goes when shut ──────────
  const cx = width / 2;
  const upcoming = state === "upcoming";
  // The one line is centred on the screen. Only when wide scores would reach a
  // button does it slide over, just far enough to clear it.
  const lineHalf = (side: "home" | "away") =>
    (upcoming ? TIP_SHUT + 6 : GAP_SHUT + scoreW[side] * shrink + 8) + SMALL_LOGO;
  const lineCx = Math.max(BACK_EDGE + lineHalf("home"), Math.min(cx, width - BUTTONS_EDGE - lineHalf("away")));
  // Open logos sit at the sides, pulled outward when a wide score would reach them.
  const edge = BIG_LOGO / 2 + 14;
  const homeLogoOpen = { x: Math.max(edge, Math.min(width * 0.15, cx - GAP_OPEN - scoreW.home - 10 - BIG_LOGO / 2)), y: MID_Y };
  const awayLogoOpen = { x: Math.min(width - edge, Math.max(width * 0.85, cx + GAP_OPEN + scoreW.away + 10 + BIG_LOGO / 2)), y: MID_Y };
  const homeLogoShut = upcoming
    ? { x: lineCx - TIP_SHUT - 6 - SMALL_LOGO / 2, y: ROW_Y }
    : { x: lineCx - GAP_SHUT - scoreW.home * shrink - 8 - SMALL_LOGO / 2, y: ROW_Y };
  const awayLogoShut = upcoming
    ? { x: lineCx + TIP_SHUT + 6 + SMALL_LOGO / 2, y: ROW_Y }
    : { x: lineCx + GAP_SHUT + scoreW.away * shrink + 8 + SMALL_LOGO / 2, y: ROW_Y };
  const logoScale = SMALL_LOGO / BIG_LOGO;

  const move = (dx: number, dy: number, scale: number): CSSProperties => ({
    transform: `translate(calc(var(--p) * ${dx.toFixed(1)}px), calc(var(--p) * ${dy.toFixed(1)}px)) scale(calc(1 - var(--p) * ${(1 - scale).toFixed(4)}))`,
  });
  const fadeOut = (speed = 2.2, lift = 18): CSSProperties => ({
    opacity: `calc(1 - var(--p) * ${speed})` as unknown as number,
    transform: `translateY(calc(var(--p) * -${lift}px))`,
  });
  const fadeIn: CSSProperties = { opacity: "calc((var(--p) - 0.55) * 2.4)" as unknown as number };

  const background = [
    "radial-gradient(1.4px 1.4px at 50% 50%, rgba(255,255,255,0.10) 0, transparent 100%) 0 0 / 6px 6px",
    "linear-gradient(180deg, rgba(0,0,0,0) 30%, rgba(0,0,0,0.28) 100%)",
    "radial-gradient(60% 120% at 50% 48%, rgba(0,0,0,0.34) 0%, rgba(0,0,0,0.1) 55%, transparent 80%)",
    `linear-gradient(100deg, ${colors.homeFill} 0%, ${colors.homeFill} 22%, ${colors.awayFill} 78%, ${colors.awayFill} 100%)`,
  ].join(", ");

  // Open, the logo sits in a white disc. Shutting, the disc fades away and the
  // logo grows to fill its spot, straight on the team colour.
  const logoGrow = BIG_LOGO / (BIG_LOGO - 2 * LOGO_PAD) - 1;
  // A dark logo gets the site's soft light edge, so it still reads on a dark team colour.
  const darkLift = "[filter:drop-shadow(0_0_1px_rgba(255,255,255,0.75))_drop-shadow(0_0_7px_rgba(255,255,255,0.32))]";
  const logo = (team: string, art: { url: string | null; done: boolean }, dark: boolean) => (
    <span className="relative flex h-full w-full items-center justify-center">
      <span
        className="absolute inset-0 rounded-full bg-white shadow-[0_10px_24px_-10px_rgba(0,0,0,0.6)]"
        style={{ opacity: "calc(1 - var(--p) * 1.8)" as unknown as number }}
        aria-hidden="true"
      />
      <span
        className="relative flex h-full w-full items-center justify-center"
        style={{ padding: LOGO_PAD, transform: `scale(calc(1 + var(--p) * ${logoGrow.toFixed(4)}))` }}
      >
        {art.url ? (
          <img src={art.url} alt="" draggable={false} className={`max-h-full max-w-full object-contain ${dark ? darkLift : ""}`} />
        ) : art.done && leagueId && team ? (
          <TeamLogo teamName={team} leagueId={leagueId} size="md" className="!h-full !w-full" />
        ) : null}
      </span>
    </span>
  );
  const teamLink = (team: string, body: ReactNode, className: string, style: CSSProperties) => {
    const href = team ? teamPath(team, leagueSlug) : null;
    return href ? (
      <Link href={href} className={`pointer-events-auto ${className}`} style={style} aria-label={clubDisplayName(team)}>{body}</Link>
    ) : (
      <span className={className} style={style}>{body}</span>
    );
  };

  const statusOpen = state === "live" ? (
    <>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-[3px] text-[11px] font-bold uppercase tracking-[0.14em] text-white shadow-[0_0_0_3px_rgba(220,38,38,0.28)]">
        <PulseDot /> Live
      </span>
      {liveLabel && <span className="mt-1.5 text-[13px] font-semibold tabular-nums text-white whitespace-nowrap">{liveLabel}</span>}
    </>
  ) : (
    <span className="rounded-full bg-black/30 px-2.5 py-[3px] text-[11px] font-bold uppercase tracking-[0.14em] text-white ring-1 ring-inset ring-white/20">
      Final
    </span>
  );
  const statusShut = state === "live"
    ? <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-bold tabular-nums text-white"><span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />{(liveLabel || "Live").replace(" · ", " ")}</span>
    : <span className="whitespace-nowrap text-[12px] font-bold uppercase tracking-[0.1em] text-white/90">Final</span>;

  const when = shortDate(date);
  const headerHeight = `calc(${SAFE} + ${E - R + T}px)`;

  const screen = (
    <div
      ref={scrollerRef}
      className="sa-pro fixed inset-0 z-[48] overflow-y-auto overflow-x-hidden overscroll-y-contain [overflow-anchor:none]"
      style={{ "--p": 0 } as CSSProperties}
      data-testid="app-game-view"
    >
      <header className="sticky z-20" style={{ top: -D, height: headerHeight }}>
        {/* The colours, reaching up past the top so a pull-down never shows a gap. */}
        <div className="absolute inset-x-0 overflow-hidden" style={{ top: -400, height: `calc(400px + ${SAFE} + ${E + 10}px)`, background }} aria-hidden="true" />

        {/* Everything that stays on screen, held in place while the header scrolls. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-10 text-white"
          style={{ height: `calc(${SAFE} + ${C}px)`, transform: `translateY(calc(var(--p) * ${D}px))` }}
        >
          <div className="relative" style={{ marginTop: SAFE }}>
            {/* Top row: back, the competition (open only), share and follow. */}
            <div className="relative flex items-center gap-2 px-3" style={{ height: ROW }}>
              <button type="button" onClick={() => goBack(location, navigate)} className={roundBtn} aria-label="Back">
                <ChevronLeft className="h-6 w-6 -translate-x-[1px]" strokeWidth={2.4} />
              </button>
              <div className="min-w-0 flex-1 text-center text-[12px] font-semibold leading-tight text-white/85" style={fadeOut(2.6, 6)}>
                {competitionName}
              </div>
              <button type="button" onClick={share} className={roundBtn} aria-label="Share this game" disabled={loading}>
                <SendIcon active={sharing} size={17} weight={3.2} />
              </button>
              <button type="button" onClick={() => setFollowOpen(true)} className={roundBtn} aria-label="Follow" disabled={loading}>
                <FollowIcon active={followsHome || followsAway} size={17} weight={3.4} />
              </button>
            </div>

            {!loading && (
              <>
                {/* Logos: big at the sides, then small beside the scores. */}
                {teamLink(homeTeam, logo(homeTeam, homeArt, homeArtDark), "absolute block", {
                  left: homeLogoOpen.x - BIG_LOGO / 2, top: homeLogoOpen.y - BIG_LOGO / 2, width: BIG_LOGO, height: BIG_LOGO,
                  ...move(homeLogoShut.x - homeLogoOpen.x, homeLogoShut.y - homeLogoOpen.y, logoScale),
                })}
                {teamLink(awayTeam, logo(awayTeam, awayArt, awayArtDark), "absolute block", {
                  left: awayLogoOpen.x - BIG_LOGO / 2, top: awayLogoOpen.y - BIG_LOGO / 2, width: BIG_LOGO, height: BIG_LOGO,
                  ...move(awayLogoShut.x - awayLogoOpen.x, awayLogoShut.y - awayLogoOpen.y, logoScale),
                })}

                {/* Names under the logos, open only. Wrapped, never cut short. */}
                {[{ team: homeTeam, x: homeLogoOpen.x, room: homeLogoOpen.x - 8 }, { team: awayTeam, x: awayLogoOpen.x, room: width - 8 - awayLogoOpen.x }].map(({ team, x, room }) => {
                  const w = Math.min(width * 0.3, room * 2);
                  return (
                  <div
                    key={team || x}
                    className="absolute text-center text-[12.5px] font-semibold leading-[1.2] text-white [text-wrap:balance] drop-shadow-sm"
                    style={{ left: x - w / 2, width: w, top: MID_Y + BIG_LOGO / 2 + 8, ...fadeOut(2.4, 14) }}
                  >
                    {clubDisplayName(team)}
                  </div>
                  );
                })}

                {/* Scores, anchored on their inner edges. */}
                {hasScore ? (
                  <>
                    <span
                      ref={homeScoreRef}
                      className="ch-score absolute leading-none tabular-nums text-white"
                      style={{
                        fontSize: bigFont, right: width - (cx - GAP_OPEN), top: MID_Y - bigFont / 2, transformOrigin: "100% 50%",
                        opacity: state === "final" && (homeScore ?? 0) < (awayScore ?? 0) ? 0.72 : 1,
                        ...move((lineCx - GAP_SHUT) - (cx - GAP_OPEN), ROW_Y - MID_Y, shrink),
                      }}
                      data-testid="home-score"
                    >
                      {homeShown}
                    </span>
                    <span
                      ref={awayScoreRef}
                      className="ch-score absolute leading-none tabular-nums text-white"
                      style={{
                        fontSize: bigFont, left: cx + GAP_OPEN, top: MID_Y - bigFont / 2, transformOrigin: "0% 50%",
                        opacity: state === "final" && (awayScore ?? 0) < (homeScore ?? 0) ? 0.72 : 1,
                        ...move((lineCx + GAP_SHUT) - (cx + GAP_OPEN), ROW_Y - MID_Y, shrink),
                      }}
                      data-testid="away-score"
                    >
                      {awayShown}
                    </span>
                  </>
                ) : null}

                {/* Between the teams: the clock (or the countdown to tip-off), a chip
                    or countdown open, one line shut. */}
                {upcoming ? (
                  <>
                    <div className="absolute flex justify-center" style={{ left: cx - 85, width: 170, top: MID_Y - 31, ...fadeOut(2.4, 10) }}>
                      <TipOffOpen date={date} />
                    </div>
                    <div className="absolute flex justify-center" style={{ left: lineCx - TIP_SHUT, width: TIP_SHUT * 2, top: ROW_Y - 9, height: 18, ...fadeIn }}>
                      <TipOffShut date={date} />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="absolute flex flex-col items-center" style={{ left: cx - 40, width: 80, top: MID_Y - 22, ...fadeOut(2.6, 10) }}>
                      {statusOpen}
                    </div>
                    <div className="absolute flex justify-center" style={{ left: lineCx - GAP_SHUT, width: GAP_SHUT * 2, top: ROW_Y - 9, height: 18, ...fadeIn }}>
                      {statusShut}
                    </div>
                  </>
                )}

                {when && (
                  <div className="absolute inset-x-0 text-center text-[12px] font-medium text-white/75" style={{ top: MID_Y + 54, ...fadeOut(2.8, 12) }}>
                    {when}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* The tabs, on the page colour, their rounded top over the banner. */}
        <div
          className="absolute inset-x-0 bottom-0 z-20 rounded-t-[20px] bg-[color:var(--ch-bg)]"
          style={{ height: T }}
        >
          <div ref={tabRowRef} className="flex h-full overflow-x-auto scrollbar-hide px-2" role="tablist" aria-label="Game">
            {tabs.map((t) => (
              <button
                key={t.id}
                data-tab={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => pickTab(t.id)}
                className={`relative min-w-fit flex-1 px-3 text-[15px] font-semibold whitespace-nowrap transition-colors ${tab === t.id ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}
              >
                {t.label}
                {tab === t.id && <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-[color:var(--ch-text)]" />}
              </button>
            ))}
          </div>
          <div className="absolute inset-x-0 bottom-0 h-px bg-[color:var(--ch-border)]" aria-hidden="true" />
        </div>
      </header>

      <main
        className="px-4 pt-4"
        style={{
          // Tall enough that any tab can close the banner, and clear of the tab bar.
          minHeight: `calc(100dvh - ${SAFE} - ${C - R + T}px)`,
          paddingBottom: "calc(var(--app-tab-bar-height, 84px) + 24px)",
        }}
        role="tabpanel"
      >
        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="ch-skel h-24 !rounded-[12px]" />
            <div className="ch-skel h-56 !rounded-[12px]" />
            <div className="ch-skel h-40 !rounded-[12px]" />
          </div>
        ) : (
          tabs.find((t) => t.id === tab)?.content ?? tabs[0]?.content
        )}
      </main>

      {!loading && (
        <FollowSheet
          open={followOpen}
          onOpenChange={setFollowOpen}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          leagueId={leagueId}
          leagueSlug={leagueSlug}
          competitionName={competitionName}
        />
      )}
      {children}
    </div>
  );

  return createPortal(screen, document.body);
}
