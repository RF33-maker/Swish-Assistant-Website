import { useEffect, useState, type CSSProperties } from "react";
import { MARK_BLADE_LEFT, MARK_BLOCKS_LEFT, MARK_CENTRE_X, MARK_NET_BASE, MARK_RIM } from "@/lib/swishMarkPaths";
import { cn } from "@/lib/utils";

/**
 * What a section shows while its data is on the way: the Swish hoop drawing
 * itself, rim first and then down the net, filling in, and starting again.
 * The motion lives in index.css (.swish-loader).
 *
 * Loaders keep time with each other. Several on one page draw together, and
 * when a page's loader gives way to its sections' loaders the drawing carries
 * on from where it was instead of starting over.
 */

const CYCLE_MS = 2200;
// A loader mounting this soon after another counts as part of the same wait.
const SAME_WAIT_MS = 500;

let startedAt = -Infinity;
let onScreen = 0;
let lastGone = -Infinity;

function join(): { offset: number; carriesOn: boolean } {
  const now = performance.now();
  const carriesOn = onScreen > 0 || now - lastGone < SAME_WAIT_MS;
  if (!carriesOn && now - startedAt > SAME_WAIT_MS) startedAt = now;
  return { offset: (now - startedAt) % CYCLE_MS, carriesOn };
}

const MIRROR = `matrix(-1 0 0 1 ${MARK_CENTRE_X * 2} 0)`;
// Each path with the stage of the drawing it belongs to, top to bottom.
const STROKES: { d: string; stage: "rim" | "net" | "base"; mirrored?: boolean }[] = [
  { d: MARK_RIM, stage: "rim" },
  ...[MARK_BLADE_LEFT, ...MARK_BLOCKS_LEFT].flatMap((d) => [
    { d, stage: "net" as const },
    { d, stage: "net" as const, mirrored: true },
  ]),
  { d: MARK_NET_BASE, stage: "base" },
];
const WIDTH = { sm: 30, md: 46, lg: 68 };

const strokes = (draw: boolean) =>
  STROKES.map(({ d, stage, mirrored }, i) => (
    <path
      key={i}
      d={d}
      fillRule="evenodd"
      transform={mirrored ? MIRROR : undefined}
      {...(draw ? { pathLength: 100, className: `swish-loader-${stage}` } : {})}
    />
  ));

export interface SwishLoaderProps {
  /** Read out by screen readers, e.g. "Loading scores". */
  label?: string;
  /** Shown under the hoop. Only for waits long enough to need explaining. */
  note?: string;
  size?: keyof typeof WIDTH;
  /** The space to hold, e.g. "min-h-[280px]". */
  className?: string;
}

export function SwishLoader({ label = "Loading", note, size = "md", className }: SwishLoaderProps) {
  const [{ offset, carriesOn }] = useState(join);
  useEffect(() => {
    onScreen += 1;
    return () => {
      onScreen -= 1;
      lastGone = performance.now();
    };
  }, []);

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={note ?? label}
      className={cn("swish-loader flex w-full flex-col items-center justify-center gap-3 py-6", carriesOn && "swish-loader-joined", className)}
      style={{ "--swish-loader-cycle": `${CYCLE_MS}ms`, "--swish-loader-offset": `${-Math.round(offset)}ms` } as CSSProperties}
      data-testid="swish-loader"
    >
      <svg viewBox="98 74 316 354" width={WIDTH[size]} aria-hidden="true" className="shrink-0 overflow-visible">
        <g className="swish-loader-ghost">{strokes(false)}</g>
        <g className="swish-loader-fill">{strokes(false)}</g>
        <g className="swish-loader-lines">{strokes(true)}</g>
      </svg>
      {note && <p className="max-w-xs text-center text-sm text-slate-500 dark:text-neutral-400">{note}</p>}
    </div>
  );
}

export default SwishLoader;
