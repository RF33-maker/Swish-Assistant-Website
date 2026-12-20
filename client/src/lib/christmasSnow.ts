/**
 * Christmas snow for the Top performances cards: flakes falling in from the top edge,
 * thick at the top and thinning out by about halfway down, with a faint frosty haze
 * along the top. The flakes come from a fixed seed, so a card looks the same on every
 * render (preview, queue thumbnail and download). The DOM templates draw them as an
 * inline SVG (ChristmasSnowOverlay); the canvas styles draw them straight on the canvas.
 */

export const CHRISTMAS_SUFFIX = "+christmas";

/** December up to Twelfth Night (6 January). */
export function isChristmasSeason(now: Date = new Date()): boolean {
  const m = now.getMonth();
  return m === 11 || (m === 0 && now.getDate() <= 6);
}

export type Flake = { x: number; y: number; r: number; opacity: number; soft: boolean };

/** Height of the frosty haze along the top edge. */
export const SNOW_HAZE_HEIGHT = 170;

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The flakes for a card of this size. Same size in, same flakes out. */
export function snowFlakes(width: number, height: number): Flake[] {
  const rand = mulberry32(25122026);
  // The snow falls through the top ~55% of a portrait card (less of a tall reel).
  const fall = Math.min(height * 0.55, 760);
  const flakes: Flake[] = [];
  for (let i = 0; i < 150; i += 1) {
    // Bias towards the top: most flakes are still near where they came in.
    const depth = Math.pow(rand(), 2.1);
    const y = depth * fall;
    const x = rand() * width;
    // A few big soft flakes close to the "camera", the rest small and crisp.
    const soft = rand() < 0.16;
    const r = soft ? 7 + rand() * 7 : 1.6 + rand() * 3.6;
    const fade = 1 - depth * 0.85;
    const opacity = (soft ? 0.45 : 0.6 + rand() * 0.35) * fade;
    flakes.push({ x, y, r, opacity, soft });
  }
  return flakes;
}

/** Draw the snow onto a canvas card. */
export function drawSnow(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.save();
  const haze = ctx.createLinearGradient(0, 0, 0, SNOW_HAZE_HEIGHT);
  haze.addColorStop(0, "rgba(255,255,255,0.26)");
  haze.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, width, SNOW_HAZE_HEIGHT);
  for (const f of snowFlakes(width, height)) {
    if (f.soft) {
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
      g.addColorStop(0, `rgba(255,255,255,${f.opacity})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = `rgba(255,255,255,${f.opacity})`;
    }
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
