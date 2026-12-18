/**
 * The Ask Swish basketball's moving parts, kept apart from React: easing
 * curves, a small timeline player that writes values out once per frame,
 * and the dotted basketball drawn on a canvas, at any size.
 *
 * The dotted ball is an even spread of orange "pebbles" over a sphere with
 * the seams left clear, and the seams drawn as rows of dark dots. It turns,
 * lights its pebbles in a few patterns while it thinks, and sweeps to full
 * when the answer is in. The same ball floats on the welcome, works in the
 * middle of the screen and sits beside each answer, so it's dots throughout.
 */

export const ORB_D = 132, ORB_R = 66, CANVAS = 220;

export type Ease = (t: number) => number;
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const fmt = (v: number) => String(Math.round(v * 1e4) / 1e4);
export const TAU = Math.PI * 2;

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  const solve = (x: number) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x;
      if (Math.abs(e) < 1e-6) return t;
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const e = sx(t);
      if (Math.abs(e - x) < 1e-6) break;
      if (x > e) lo = t; else hi = t;
      t = (hi - lo) / 2 + lo;
    }
    return t;
  };
  return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sy(solve(x)));
}

export const E = {
  out: cubicBezier(0.22, 1, 0.36, 1),
  io: cubicBezier(0.65, 0, 0.35, 1),
  in: cubicBezier(0.4, 0, 1, 1),
  fly: cubicBezier(0.5, 0, 0.1, 1),
  grow: cubicBezier(0.3, 0, 0.2, 1),
  vortex: cubicBezier(0.6, 0, 0.2, 1),
  spring: cubicBezier(0.34, 1.4, 0.64, 1),
  card: cubicBezier(0.65, 0, 0.2, 1),
  lin: (t: number) => t,
};

export const bez = (t: number, p0: number, c: number, p2: number) => (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * c + t * t * p2;

export interface Track { ch: string; from: number; to: number; t0: number; t1: number; ease?: Ease }
export const T = (ch: string, from: number, to: number, t0: number, t1: number, ease: Ease = E.io): Track => ({ ch, from, to, t0, t1, ease });

export function sleep(ms: number, sig: AbortSignal) {
  return new Promise<void>((res) => {
    if (sig.aborted) return res();
    let id = 0;
    const onAbort = () => { window.clearTimeout(id); res(); };
    id = window.setTimeout(() => { sig.removeEventListener("abort", onAbort); res(); }, Math.max(0, ms));
    sig.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Plays tracks (a channel easing from one value to another between two
 * times, in ms) and writes every changed channel once per frame. Resolves at
 * the end, or straight away when the signal aborts.
 */
export function createTimeline(channels: Record<string, (v: number) => void>) {
  const vals: Record<string, number> = {};
  const dirty = new Set<string>();
  const setNow = (ch: string, v: number) => {
    vals[ch] = v;
    channels[ch]?.(v);
  };
  const play = (tracks: Track[], sig: AbortSignal) =>
    new Promise<void>((res) => {
      if (sig.aborted) return res();
      const end = tracks.reduce((m, k) => Math.max(m, k.t1), 0);
      const done = new Set<Track>();
      let raf = 0, t = 0, last = performance.now();
      const onAbort = () => { cancelAnimationFrame(raf); res(); };
      const step = (now: number) => {
        t += Math.max(0, Math.min(100, now - last));
        last = now;
        for (const k of tracks) {
          if (done.has(k) || t < k.t0) continue;
          const p = Math.min(1, (t - k.t0) / Math.max(1, k.t1 - k.t0));
          vals[k.ch] = k.from + (k.to - k.from) * (k.ease ?? E.io)(p);
          dirty.add(k.ch);
          if (p === 1) done.add(k);
        }
        dirty.forEach((ch) => channels[ch]?.(vals[ch]));
        dirty.clear();
        if (t >= end) {
          sig.removeEventListener("abort", onAbort);
          res();
        } else raf = requestAnimationFrame(step);
      };
      sig.addEventListener("abort", onAbort, { once: true });
      raf = requestAnimationFrame(step);
    });
  return { vals, setNow, play };
}

/* ──────────────────────── dotted basketball ──────────────────────── */
// The body is an even spread of dots with the seam lines left clear; the
// seams are drawn as rows of dark dots: the horizontal and vertical great
// circles, and the two curved side seams (circles around the x axis).
// There are two spreads: a fine one for the big ball in the middle of the
// screen, and a coarse one with bigger dots for the small ball (floating on
// the welcome, and Swish's picture in the chat), so it still reads as dots.
// In between sizes the two cross-fade.
const SEAM_C = 0.6, SEAM_R = Math.sqrt(1 - SEAM_C * SEAM_C);
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface DotSet {
  n: number;
  /** body dots come first, then the seams */
  nb: number;
  x: Float32Array; y: Float32Array; z: Float32Array; u: Float32Array; s: Float32Array; k: Uint8Array;
  /** dot sizes against the fine spread's, for the same size of ball */
  body: number; seam: number;
  /** keeps the running lights the same speed and length over fewer dots */
  reach: number;
}

function dotSet(body: number, band: number, seamStep: number, seed: number, bodyScale: number, seamScale: number): DotSet {
  const rand = mulberry32(seed);
  const out: { x: number; y: number; z: number; u: number; seed: number; seam: number }[] = [];
  const nearSeam = (x: number, y: number) =>
    Math.abs(y) < band || Math.abs(x) < band || Math.abs(Math.abs(x) - SEAM_C) < band * SEAM_R;
  for (let i = 0; i < body; i++) {
    const y = 1 - ((i + 0.5) / body) * 2;
    const r = Math.sqrt(1 - y * y);
    const a = i * GOLDEN;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (nearSeam(x, y)) continue;
    out.push({ x, y, z, u: (1 - y) / 2, seed: rand() * TAU, seam: 0 });
  }
  const nb = out.length;
  const curve = (len: number, at: (t: number) => [number, number, number]) => {
    const m = Math.round(len / seamStep);
    for (let j = 0; j < m; j++) {
      const [x, y, z] = at((j / m) * TAU);
      out.push({ x, y, z, u: (1 - y) / 2, seed: rand() * TAU, seam: 1 });
    }
  };
  curve(TAU, (t) => [Math.cos(t), 0, Math.sin(t)]);
  curve(TAU, (t) => [0, Math.cos(t), Math.sin(t)]);
  curve(TAU * SEAM_R, (t) => [SEAM_C, SEAM_R * Math.cos(t), SEAM_R * Math.sin(t)]);
  curve(TAU * SEAM_R, (t) => [-SEAM_C, SEAM_R * Math.cos(t), SEAM_R * Math.sin(t)]);
  return {
    n: out.length,
    nb,
    x: Float32Array.from(out, (d) => d.x),
    y: Float32Array.from(out, (d) => d.y),
    z: Float32Array.from(out, (d) => d.z),
    u: Float32Array.from(out, (d) => d.u),
    s: Float32Array.from(out, (d) => d.seed),
    k: Uint8Array.from(out, (d) => d.seam),
    body: bodyScale,
    seam: seamScale,
    reach: body / 720,
  };
}

/** Close up: the ball in the middle of the screen. */
const FINE = dotSet(720, 0.085, 0.04, 7, 1, 1);
/** Small: floating on the welcome, and Swish's picture beside each answer. */
const COARSE = dotSet(230, 0.13, 0.15, 11, 2.4, 1.65);
/** Ball radius (px) at which the fine spread has fully taken over, and below which only the coarse one shows. */
const FINE_FROM = 52, COARSE_BELOW = 36;

// Body dots: deep orange pebbles on the orange body, flashing cream where the light passes.
const H_STEPS = 16, A_STEPS = 48;
const COLORS: string[] = (() => {
  const out: string[] = [];
  for (let hi = 0; hi <= H_STEPS; hi++) {
    const h = hi / H_STEPS;
    const r = Math.round(lerp(190, 255, h)), g = Math.round(lerp(70, 226, h)), b = Math.round(lerp(8, 190, h));
    for (let ai = 0; ai <= A_STEPS; ai++) out.push(`rgba(${r},${g},${b},${(ai / A_STEPS).toFixed(3)})`);
  }
  return out;
})();
const seamColors = (rgb: string) => Array.from({ length: A_STEPS + 1 }, (_, ai) => `rgba(${rgb},${(ai / A_STEPS).toFixed(3)})`);
const SEAM_DARK = seamColors("8,9,11");
const SEAM_LIGHT = seamColors("42,18,6");

export interface OrbParams {
  /** the ball's radius in px */
  R: number;
  k: number; alpha: number; spin: number; rot: number; sweep: number; pop: number;
  vortex: number; gain: number; floor: number; rad: number; prog: number;
}
export const ORB_KEYS = ["k", "alpha", "spin", "sweep", "pop", "vortex", "gain", "floor", "rad"] as const;

export interface OrbOptions {
  /** the canvas's size in px (square); the ball is drawn in its middle */
  box: number;
  isReduced: () => boolean;
  isDark: () => boolean;
  getSpeed?: () => number;
}

export type Orb = ReturnType<typeof createOrb>;

export function createOrb(canvas: HTMLCanvasElement, { box, isReduced, isDark, getSpeed = () => 1 }: OrbOptions) {
  const P: OrbParams = { R: ORB_R, k: 0, alpha: 0, spin: 0, rot: 0, sweep: 0, pop: 1, vortex: 0, gain: 1, floor: 0, rad: 0, prog: 0 };
  const ctx = canvas.getContext("2d");
  const layers = [FINE, COARSE].map((set) => ({
    set,
    lit: new Float32Array(set.n),
    SX: new Float32Array(set.n), SY: new Float32Array(set.n), SR: new Float32Array(set.n), SD: new Float32Array(set.n),
    SC: new Int16Array(set.n),
  }));
  const pw = [1, 0, 0, 0];
  let time = 0, raf = 0, last = 0, dead = false, still = false;

  const reset = () => {
    P.R = ORB_R; P.k = 0; P.alpha = 0; P.spin = 0; P.rot = 0; P.sweep = 0; P.pop = 1; P.vortex = 0; P.gain = 1; P.floor = 0; P.rad = 0; P.prog = 0;
    layers.forEach((L) => L.lit.fill(0));
    pw[0] = 1; pw[1] = 0; pw[2] = 0; pw[3] = 0;
    time = isReduced() ? 1.2 : 0;
  };
  reset();

  if (!ctx) return { P, ensure() {}, paint() {}, setStill(_: boolean) {}, reset, destroy() {} };

  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(box * dpr);
  canvas.height = Math.round(box * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const S = 0.6, CP = Math.cos(0.35), SP = Math.sin(0.35), C0 = box / 2;
  // A fixed lean, so the seams cross on a slant and it doesn't read as a
  // globe turning on its axis.
  const CR = Math.cos(-0.45), SR0 = Math.sin(-0.45);

  const draw = (dt: number) => {
    ctx.clearRect(0, 0, box, box);
    time += dt;
    P.rot += P.spin * dt;
    const yaw = P.rot + P.vortex, cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const stepW = dt / 0.35;
    for (let q = 0; q < 4; q++) {
      const d = (q === P.prog ? 1 : 0) - pw[q];
      pw[q] += Math.abs(d) <= stepW ? d : d > 0 ? stepW : -stepW;
    }
    const decay = Math.exp(-dt / 0.5);
    const a1 = time * 0.8, b1 = Math.sin(time * 0.5) * 0.9;
    const f1x = Math.cos(b1) * Math.cos(a1), f1y = Math.sin(b1), f1z = Math.cos(b1) * Math.sin(a1);
    const a2 = time * 0.55 + 2.1, b2 = Math.cos(time * 0.42) * 0.9;
    const f2x = Math.cos(b2) * Math.cos(a2), f2y = Math.sin(b2), f2z = Math.cos(b2) * Math.sin(a2);
    const lat = Math.sin(time * 2.2);
    const swirlK = P.vortex * 1.5;
    const sc = P.R / ORB_R;
    const sweepEase = E.io(clamp01(P.sweep));

    /* the ball's body: a soft orange fill, so the dark seams read */
    const kAll = E.out(clamp01(P.k)) * P.pop;
    if (kAll > 0.01 && P.alpha > 0.002) {
      const R = P.R * kAll * 1.07;
      const fa = P.alpha * lerp(0.62, 0.9, sweepEase);
      const grad = ctx.createRadialGradient(C0 - R * 0.32, C0 - R * 0.38, R * 0.08, C0, C0, R);
      grad.addColorStop(0, `rgba(255,178,104,${fa.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(249,115,22,${fa.toFixed(3)})`);
      grad.addColorStop(0.93, `rgba(206,82,10,${fa.toFixed(3)})`);
      grad.addColorStop(1, "rgba(206,82,10,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(C0, C0, R, 0, TAU);
      ctx.fill();
    }

    const seamColor = isDark() ? SEAM_DARK : SEAM_LIGHT;
    const coarse = clamp01((FINE_FROM - P.R) / (FINE_FROM - COARSE_BELOW));

    for (const L of layers) {
      const w = L.set === COARSE ? coarse : 1 - coarse;
      if (w <= 0.002) continue;
      const { n: N, nb: NB, x: DX, y: DY, z: DZ, u: DU, s: DS, k: DK, reach } = L.set;
      const { lit, SX, SY, SR, SD, SC } = L;
      const h0 = (time * 300 * reach) % NB, h3 = (time * 480 * reach) % NB;
      const w0 = Math.max(2.5, 16 * reach), w3 = Math.max(3, 22 * reach);
      const bodyK = sc * L.set.body, seamK = sc * L.set.seam;

      for (let n = 0; n < N; n++) {
        const dx = DX[n], dy = DY[n], dz = DZ[n], u = DU[n], seam = DK[n] === 1;

        /* light programs: body dots are lit in turn */
        let l = 0;
        if (!seam) {
          let pulse = 0;
          if (pw[0] > 0.001) {
            let dd = Math.abs(n - h0); if (dd > NB - dd) dd = NB - dd;
            const v = Math.max(0, 1 - dd / w0);
            pulse = Math.max(pulse, v * v * pw[0]);
          }
          if (pw[1] > 0.001) {
            const v1 = Math.max(0, (dx * f1x + dy * f1y + dz * f1z - 0.72) / 0.28);
            const v2 = Math.max(0, (dx * f2x + dy * f2y + dz * f2z - 0.72) / 0.28);
            const v = Math.max(v1, v2);
            pulse = Math.max(pulse, v * v * pw[1]);
          }
          if (pw[2] > 0.001) {
            const e = dy - lat;
            const v = Math.max(0, 1 - (e * e) / 0.02);
            pulse = Math.max(pulse, v * v * pw[2]);
          }
          if (pw[3] > 0.001) {
            let dd = Math.abs(n - h3); if (dd > NB - dd) dd = NB - dd;
            const v = Math.max(0, 1 - dd / w3);
            pulse = Math.max(pulse, v * v * pw[3]);
          }
          l = Math.max(lit[n] * decay, pulse * P.gain);
          lit[n] = l;
        }

        /* per-dot appearance: top dots first, bottom collapse first */
        const ki = clamp01(P.k * (1 + S) - S * u);
        if (ki <= 0.001) { SC[n] = -1; continue; }
        const eo = E.out(ki), kk = eo * P.pop;

        const x1 = dx * cyw + dz * syw, z1 = -dx * syw + dz * cyw;
        const y2 = dy * CP - z1 * SP, z2 = dy * SP + z1 * CP;
        const f = 2.8 / (2.8 - z2), depth = (z2 + 1) / 2;
        const px = x1 * P.R * kk * f, py = -y2 * P.R * kk * f;
        let ox = px * CR - py * SR0, oy = px * SR0 + py * CR;
        if (swirlK > 0.001) {
          const sw = (1 - ki) * swirlK, cc = Math.cos(sw), ss = Math.sin(sw);
          const tx = ox * cc - oy * ss;
          oy = ox * ss + oy * cc;
          ox = tx;
        }
        SX[n] = C0 + ox;
        SY[n] = C0 + oy;
        SD[n] = depth;

        if (seam) {
          // Only the near side's seams: the ball isn't see-through.
          const a = clamp01((depth - 0.42) / 0.2) * 0.95 * eo * P.alpha * w;
          SR[n] = 1.3 * (0.45 + 0.75 * depth) * f * (1 + P.rad) * (0.4 + 0.6 * eo) * seamK;
          const ai = Math.round(a * A_STEPS);
          SC[n] = ai <= 0 ? -1 : ai;
          continue;
        }

        const g = clamp01((P.sweep * 1.4 - u) / 0.4);
        let a = 0.16 + 0.04 * Math.sin(DS[n] + time * 1.6) * (1 - g) + 0.36 * depth * depth + 0.75 * l * (1 - g) + g * (0.55 + 0.4 * depth) + 2 * g * (1 - g);
        a = Math.max(a, P.floor * (0.7 + 0.3 * depth));
        if (a > 1) a = 1;
        a *= eo * P.alpha * w;

        SR[n] = (1.15 * (0.45 + 0.75 * depth) * f + 0.9 * l + g * 0.25) * (1 + P.rad) * (0.4 + 0.6 * eo) * bodyK;
        const ai = Math.round(a * A_STEPS), hi = Math.round(clamp01(l * (1 - g)) * 0.85 * H_STEPS);
        SC[n] = ai <= 0 ? -1 : hi * (A_STEPS + 1) + ai;
      }

      /* two passes: back half first, then front half */
      for (let pass = 0; pass < 2; pass++) {
        for (let n = 0; n < N; n++) {
          const c = SC[n];
          if (c < 0) continue;
          if ((SD[n] >= 0.5) !== (pass === 1)) continue;
          ctx.fillStyle = DK[n] === 1 ? seamColor[c] : COLORS[c];
          ctx.beginPath();
          ctx.arc(SX[n], SY[n], SR[n], 0, TAU);
          ctx.fill();
        }
      }
    }
  };

  const frame = (now: number) => {
    raf = 0;
    if (dead) return;
    const dt = isReduced() ? 0 : Math.max(0, Math.min(0.05, (now - last) / 1000)) * getSpeed();
    last = now;
    if (P.alpha <= 0.002) { ctx.clearRect(0, 0, box, box); return; }
    draw(dt);
    if (!still) raf = requestAnimationFrame(frame);
  };

  /** Keeps it drawing (or draws one more frame, when it's been told to hold still). */
  const ensure = () => {
    if (raf || dead) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  /** Draws straight away, without moving it on. */
  const paint = () => {
    if (!dead) draw(0);
  };

  /** Holding still draws the current look once and stops. */
  const setStill = (on: boolean) => {
    still = on;
    ensure();
  };

  const destroy = () => {
    dead = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  return { P, ensure, paint, setStill, reset, destroy };
}
