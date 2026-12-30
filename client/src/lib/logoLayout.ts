import type { LogoLayout, PlayerPerformanceV1Data } from "@/types/socialCards";

/**
 * Where the added logos sit on the Photo Overlay card. "all" is the standard row: Swish,
 * StatsThread, the team, the competition, then the added logos. The other four show the
 * added logos on their own.
 */
export const LOGO_LAYOUTS: { id: LogoLayout; label: string; hint: string }[] = [
  { id: "all", label: "Standard", hint: "Your logos join the Swish, team and league row" },
  { id: "bottom", label: "Bottom", hint: "Only your logos, along the bottom" },
  { id: "above", label: "Above card", hint: "Only your logos, above the card; the photo darkens behind them" },
  { id: "top", label: "Top", hint: "Only your logos, across the top of the photo" },
  { id: "inside", label: "Inside card", hint: "Only your logos, inside the card above the player's name" },
];

/** The layout to draw. With no logos added there is nothing to place, so it is the standard row. */
export function activeLogoLayout(data: Pick<PlayerPerformanceV1Data, "logo_layout" | "sponsor_logo_urls">): LogoLayout {
  return data.sponsor_logo_urls?.some(Boolean) ? data.logo_layout ?? "all" : "all";
}

export type LogoStripSpec = {
  /** Room for the whole strip. */
  width: number;
  /** Height of the strip; no logo is taller. */
  height: number;
  /** Visual size (the square root of the area) of the first logo, and of the others. */
  lead: number;
  rest: number;
  /** Widest space between two logos. */
  gap: number;
};

/** The first logo leads. The others share one area, so a crest and a wide wordmark carry equal weight. */
export const LOGO_STRIPS: Record<Exclude<LogoLayout, "all">, LogoStripSpec> = {
  bottom: { width: 900, height: 112, lead: 127, rest: 114, gap: 64 },
  above: { width: 900, height: 116, lead: 131, rest: 115, gap: 50 },
  top: { width: 956, height: 132, lead: 150, rest: 112, gap: 200 },
  inside: { width: 642, height: 96, lead: 109, rest: 89, gap: 200 },
};

const MIN_GAP = 28;

/** Sizes for logos of these shapes (width ÷ height), shrunk together when they would not fit. */
export function fitLogoStrip(aspects: number[], spec: LogoStripSpec): { boxes: { width: number; height: number }[]; gap: number } {
  const sizes = aspects.map((aspect, index) => {
    const height = Math.min(spec.height, (index === 0 ? spec.lead : spec.rest) / Math.sqrt(aspect));
    return { width: height * aspect, height };
  });
  const gaps = Math.max(0, aspects.length - 1);
  const total = sizes.reduce((sum, size) => sum + size.width, 0);
  const scale = Math.min(1, (spec.width - MIN_GAP * gaps) / total);
  const boxes = sizes.map((size) => ({ width: Math.floor(size.width * scale), height: Math.round(size.height * scale) }));
  const used = boxes.reduce((sum, box) => sum + box.width, 0);
  return { boxes, gap: gaps ? Math.min(spec.gap, Math.floor((spec.width - used) / gaps)) : 0 };
}
