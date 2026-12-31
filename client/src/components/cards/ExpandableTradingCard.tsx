import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { animate, motion, useMotionValue, useTransform, type MotionStyle } from "framer-motion";
import { X } from "lucide-react";
import TradingCard, { type TradingCardPerformance } from "@/components/cards/TradingCard";

/**
 * A trading card that grows out of its place to fill the screen when tapped,
 * and shrinks back into it when dragged away (any direction), tapped outside,
 * closed with the X, Escape, or the phone's back gesture.
 *
 * The expanded card is the same TradingCard drawn at the larger size (it
 * scales everything with container units), moved and scaled with transforms
 * so the grow and shrink stay smooth.
 */

// The card's shape: --fan-card-w / --fan-card-h at the smallest size (12.5rem × 20rem).
const CARD_RATIO = 20 / 12.5;
const MAX_W = 440;
// Room kept around the expanded card for the close button and the game link.
const TOP_ROOM = 64;
const BOTTOM_ROOM = 104;
// A drag this far, or a flick this fast, sends the card back.
const DISMISS_DISTANCE = 110;
const DISMISS_SPEED = 0.55; // px per ms
const SPRING = { type: "spring", stiffness: 380, damping: 36, mass: 0.9 } as const;

type Box = { left: number; top: number; width: number; height: number };

function targetBox(): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(vw - 32, (vh - TOP_ROOM - BOTTOM_ROOM) / CARD_RATIO, MAX_W);
  const height = width * CARD_RATIO;
  const top = TOP_ROOM + Math.max(0, (vh - TOP_ROOM - BOTTOM_ROOM - height) / 2);
  return { left: (vw - width) / 2, top, width, height };
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function ExpandableTradingCard({
  perf,
  shareTitle,
  gameHref,
}: {
  perf: TradingCardPerformance;
  shareTitle?: string;
  /** The game's page, linked from the expanded card. */
  gameHref?: string | null;
}) {
  const sourceRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const expand = useCallback(() => {
    if (!sourceRef.current) return;
    setOpen(true);
  }, []);

  return (
    <>
      <div
        ref={sourceRef}
        onClick={(e) => {
          // The share button and links inside the card keep their own taps.
          if ((e.target as HTMLElement).closest("button, a")) return;
          expand();
        }}
        className="cursor-pointer"
        // Stays in place (holding the row's layout) but hidden while the big card is out.
        style={{ visibility: open ? "hidden" : undefined }}
        data-testid="expandable-trading-card"
      >
        <TradingCard perf={perf} shareTitle={shareTitle} onOpen={expand} />
      </div>
      {open && (
        <ExpandedCard
          perf={perf}
          shareTitle={shareTitle}
          gameHref={gameHref}
          sourceRef={sourceRef}
          onClosed={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ExpandedCard({
  perf,
  shareTitle,
  gameHref,
  sourceRef,
  onClosed,
}: {
  perf: TradingCardPerformance;
  shareTitle?: string;
  gameHref?: string | null;
  sourceRef: React.RefObject<HTMLDivElement>;
  onClosed: () => void;
}) {
  const [box, setBox] = useState<Box>(targetBox);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  // 0 = card at home in the profile, 1 = fully open. The backdrop and the
  // controls follow it, and fade as the card is dragged away.
  const progress = useMotionValue(0);
  const closing = useRef(false);
  const pushedHistory = useRef(false);

  // Where the card sits in the profile, as a transform of the expanded box.
  const homeTransform = useCallback((b: Box) => {
    const r = sourceRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return { x: 0, y: b.height * 0.4, scale: 0.6 };
    return { x: r.left - b.left, y: r.top - b.top, scale: r.width / b.width };
  }, [sourceRef]);

  // Start on top of the card in the profile, then grow into place.
  useLayoutEffect(() => {
    const home = homeTransform(box);
    if (prefersReducedMotion()) {
      progress.set(0);
      animate(progress, 1, { duration: 0.18 });
      return;
    }
    x.set(home.x); y.set(home.y); scale.set(home.scale);
    animate(x, 0, SPRING);
    animate(y, 0, SPRING);
    animate(scale, 1, SPRING);
    animate(progress, 1, { duration: 0.32, ease: [0.2, 0.8, 0.2, 1] });
    // Measured once on open; a resize below re-fits it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onResize = () => { if (!closing.current) setBox(targetBox()); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const finishClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const home = homeTransform(box);
    const done = () => onClosed();
    if (prefersReducedMotion()) {
      animate(progress, 0, { duration: 0.15, onComplete: done });
      return;
    }
    // From wherever the card is now (mid-drag included), so it never jumps.
    animate(x, home.x, SPRING);
    animate(y, home.y, SPRING);
    animate(scale, home.scale, { ...SPRING, onComplete: done });
    animate(progress, 0, { duration: 0.3, ease: [0.2, 0.8, 0.2, 1] });
  }, [box, homeTransform, onClosed, progress, scale, x, y]);

  // The phone's back gesture (and the browser's back button) closes the card
  // rather than leaving the profile: opening adds a history entry at the same address.
  const finishCloseRef = useRef(finishClose);
  finishCloseRef.current = finishClose;
  useEffect(() => {
    if (!window.history.state?.expandedCard) {
      window.history.pushState({ ...(window.history.state ?? {}), expandedCard: true }, "");
    }
    pushedHistory.current = true;
    const onPop = () => {
      pushedHistory.current = false;
      finishCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const [, navigate] = useLocation();
  const openGame = (e: React.MouseEvent) => {
    if (!gameHref) return;
    e.preventDefault();
    // Takes the place of the card's history entry, so back from the game lands on the profile.
    const replace = pushedHistory.current;
    pushedHistory.current = false;
    navigate(gameHref, { replace });
  };

  /** Closing from the page: take our history entry back off, which closes the card. */
  const close = useCallback(() => {
    if (pushedHistory.current) {
      pushedHistory.current = false;
      window.history.back();
    } else {
      finishClose();
    }
  }, [finishClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Hides the Ask Swish pill (index.css) so nothing floats over the card.
    document.body.dataset.cardExpanded = "";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      delete document.body.dataset.cardExpanded;
    };
  }, [close]);

  // ── drag to send it back ─────────────────────────────────────────────────
  const drag = useRef<{ id: number; sx: number; sy: number; moved: boolean; samples: { t: number; x: number; y: number }[] } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (closing.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }] };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 8) return;
      d.moved = true;
      // Keeps the drag going if the finger leaves the card; a pointer that has
      // already ended can't be captured, which is fine.
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ended */ }
    }
    d.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (d.samples.length > 6) d.samples.shift();
    const dist = Math.hypot(dx, dy);
    x.set(dx);
    y.set(dy);
    scale.set(1 - Math.min(dist / (box.height * 1.6), 0.35));
    progress.set(1 - Math.min(dist / 420, 0.6));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !d.moved) return;
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const dt = Math.max(1, last.t - first.t);
    const speed = Math.hypot(last.x - first.x, last.y - first.y) / dt;
    const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
    if (dist > DISMISS_DISTANCE || speed > DISMISS_SPEED) {
      close();
    } else {
      animate(x, 0, SPRING);
      animate(y, 0, SPRING);
      animate(scale, 1, SPRING);
      animate(progress, 1, { duration: 0.25 });
    }
  };

  // A drag shouldn't count as a tap on the share button underneath the finger.
  const onClickCapture = (e: React.MouseEvent) => {
    if (drag.current?.moved) { e.stopPropagation(); e.preventDefault(); }
  };

  const cardStyle = {
    position: "fixed",
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    transformOrigin: "0 0",
    x, y, scale,
    "--fan-card-w": `${box.width}px`,
    "--fan-card-h": `${box.height}px`,
    touchAction: "none",
    willChange: "transform",
  } as MotionStyle;

  const backdropOpacity = useTransform(progress, [0, 1], [0, 1]);
  const controlsOpacity = useTransform(progress, [0.6, 1], [0, 1]);

  return createPortal(
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={`${perf.playerName}'s game`}>
      <motion.div
        aria-hidden="true"
        className="absolute inset-0 bg-black/75 backdrop-blur-md"
        style={{ opacity: backdropOpacity }}
        onClick={close}
      />
      <motion.button
        type="button"
        onClick={close}
        aria-label="Close"
        className="absolute flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/15 backdrop-blur-md hover:bg-white/20"
        style={{ top: "max(16px, env(safe-area-inset-top))", right: "max(16px, env(safe-area-inset-right))", opacity: controlsOpacity }}
        data-testid="expanded-card-close"
      >
        <X className="h-5 w-5" />
      </motion.button>
      <motion.div
        style={cardStyle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={onClickCapture}
        data-testid="expanded-trading-card"
      >
        <TradingCard perf={perf} shareTitle={shareTitle} />
      </motion.div>
      {gameHref && (
        <motion.div
          className="absolute inset-x-0 flex justify-center px-4"
          style={{ top: box.top + box.height + 20, opacity: controlsOpacity }}
        >
          <a
            href={gameHref}
            onClick={openGame}
            className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-lg hover:bg-white/90"
            data-testid="expanded-card-open-game"
          >
            Open full game
          </a>
        </motion.div>
      )}
    </div>,
    document.body,
  );
}
