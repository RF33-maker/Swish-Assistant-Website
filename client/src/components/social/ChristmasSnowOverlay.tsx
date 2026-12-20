import { SNOW_HAZE_HEIGHT, snowFlakes } from "@/lib/christmasSnow";

const W = 1080;

/** Snow falling in from the top of the card, as one inline SVG (captures with html2canvas). */
export function ChristmasSnowOverlay({ height }: { height: number }) {
  const flakes = snowFlakes(W, height);
  return (
    <svg
      aria-hidden="true"
      data-testid="christmas-snow-overlay"
      width={W}
      height={height}
      viewBox={`0 0 ${W} ${height}`}
      style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 6 }}
    >
      <defs>
        <linearGradient id="xmas-haze" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="xmas-soft-flake">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x={0} y={0} width={W} height={SNOW_HAZE_HEIGHT} fill="url(#xmas-haze)" />
      {flakes.map((f, i) => (
        <circle
          key={i}
          cx={f.x.toFixed(1)}
          cy={f.y.toFixed(1)}
          r={f.r.toFixed(1)}
          fill={f.soft ? "url(#xmas-soft-flake)" : "#fff"}
          opacity={f.opacity.toFixed(2)}
        />
      ))}
    </svg>
  );
}
