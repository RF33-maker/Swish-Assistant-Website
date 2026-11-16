import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AskTurn } from "@/lib/askSwish";
import { CANVAS, E, ORB_D, ORB_KEYS, T, bez, createOrb, createTimeline, fmt, lerp, sleep, type Orb, type OrbParams, type Track } from "./askBallEngine";
import "./ask-ball.css";

/**
 * The Ask Swish basketball, dotted all the way through.
 *
 * Before the first question it floats on the welcome, turning, with an
 * orange glow pulsing behind it (FloatingBall). Asking sends it to the middle
 * of the screen (AskBallStage), where it grows and works, with what it's
 * doing written underneath. When the answer starts to arrive the pebbles
 * light up and the ball drops into the conversation, shrinking as it goes,
 * to sit beside the answer as Swish's picture (DotBall), still dotted and
 * still turning while it writes.
 */

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const darkNow = () => document.documentElement.classList.contains("dark");

/** How the ball looks in each state: how fast it turns, and how lit it is. */
type Look = Pick<OrbParams, "spin" | "sweep" | "gain" | "floor" | "rad">;
const LOOK_KEYS = ["spin", "sweep", "gain", "floor", "rad"] as const;
export type BallMode = "float" | "thinking" | "writing" | "rest" | "still";
const DONE_LOOK = { sweep: 1, gain: 0, floor: 0.95, rad: 0.15 };
const LOOK: Record<BallMode, Look> = {
  float: { spin: 0.6, sweep: 0, gain: 0.7, floor: 0, rad: 0 },
  thinking: { spin: 1.3, sweep: 0, gain: 1, floor: 0, rad: 0 },
  writing: { spin: 1.5, ...DONE_LOOK },
  rest: { spin: 0.35, ...DONE_LOOK },
  still: { spin: 0, ...DONE_LOOK },
};

// The floating ball (so the flight can start from the same turn of it), and
// the big ball's last look as it lands (so the picture carries straight on).
let floating: Orb | null = null;
let handoff: { at: number; rot: number; prog: number; look: Look } | null = null;

/** Where the floating ball has turned to, for the flight to start from. */
export const floatingBallTurn = () => (floating ? { rot: floating.P.rot, prog: floating.P.prog } : null);

/**
 * A dotted basketball of any size. `mode` sets how it turns and lights;
 * changing it eases across. `hidden` is for the answer's picture while the big
 * ball is on its way down: when it shows again it picks up exactly where the
 * big one left off.
 */
export function DotBall({ size, mode, hidden = false, glow = false, float = false }: { size: number; mode: BallMode; hidden?: boolean; glow?: boolean; float?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const orbRef = useRef<Orb | null>(null);
  const box = Math.round(size * 1.5);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const orb = createOrb(canvas, { box, isReduced: reducedMotion, isDark: darkNow });
    Object.assign(orb.P, { R: size / 2, k: 1, alpha: 1, pop: 1, prog: mode === "float" ? 1 : 0 }, LOOK[mode]);
    orbRef.current = orb;
    if (float) floating = orb;
    orb.setStill(reducedMotion() || mode === "still");
    return () => {
      orb.destroy();
      orbRef.current = null;
      if (floating === orb) floating = null;
    };
    // Mode changes ease in below; only a new size needs a new ball.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, box, float]);

  // Taking over from the big ball, before the picture is shown again.
  const wasHidden = useRef(hidden);
  useLayoutEffect(() => {
    const orb = orbRef.current;
    if (orb && wasHidden.current && !hidden && handoff && performance.now() - handoff.at < 1500) {
      orb.P.rot = handoff.rot;
      orb.P.prog = handoff.prog;
      Object.assign(orb.P, handoff.look);
      handoff = null;
      orb.paint();
    }
    wasHidden.current = hidden;
  }, [hidden]);

  // Easing into a new state.
  useEffect(() => {
    const orb = orbRef.current;
    if (!orb) return;
    const target = LOOK[mode];
    if (reducedMotion()) {
      Object.assign(orb.P, target);
      orb.setStill(true);
      return;
    }
    orb.setStill(false);
    const life = new AbortController();
    const tl = createTimeline(Object.fromEntries(LOOK_KEYS.map((k) => [k, (v: number) => { orb.P[k] = v; }])));
    const tracks = LOOK_KEYS.filter((k) => Math.abs(orb.P[k] - target[k]) > 1e-3).map((k) =>
      k === "spin" ? T(k, orb.P[k], target[k], 0, 900, E.out) : T(k, orb.P[k], target[k], 0, 700, E.io),
    );
    void tl.play(tracks, life.signal).then(() => {
      if (!life.signal.aborted && mode === "still") orb.setStill(true);
    });
    return () => life.abort();
  }, [mode]);

  // While it thinks, the pebbles light in a new pattern every couple of seconds.
  useEffect(() => {
    if (mode !== "thinking") return;
    const t = window.setInterval(() => {
      const orb = orbRef.current;
      if (orb) orb.P.prog = (orb.P.prog + 1) % 4;
    }, 2000);
    return () => window.clearInterval(t);
  }, [mode]);

  return (
    <span className="dot-ball" data-glow={glow ? "on" : "off"} style={{ width: size, height: size }}>
      <i className="dot-ball-glow" aria-hidden="true" />
      <canvas ref={canvasRef} className="dot-ball-canvas" style={{ width: box, height: box }} aria-hidden="true" />
    </span>
  );
}

/** The ball waiting on the welcome. A tap opens the question box. */
export function FloatingBall({ onTap }: { onTap?: () => void }) {
  return (
    <button type="button" onClick={onTap} aria-label="Ask Swish a question" className="ask-float">
      <span className="ask-float-ball" data-ask-ball>
        <i className="ask-float-glow" aria-hidden="true" />
        <DotBall size={64} mode="float" float />
      </span>
      <span className="ask-float-shadow" aria-hidden="true" />
    </button>
  );
}

/** Where a flight starts: the centre of the floating ball, its size, and how far it had turned. */
export interface BallStart { x: number; y: number; d: number; rot?: number; prog?: number }

/** What the ball says while it works. A real step from the server leads. */
const LINES = ["Thinking", "Looking it up", "Reading the box scores", "Checking the numbers", "Lining up the leaders", "Comparing with the rest of the league"];
const LINE_MS = 2000;
const DONE = "Got it";
/** Long enough to see the ball turn, even when the answer is quick. */
const MIN_THINK = 1600;
const FLY_D = 138;

type Phase = "launch" | "arrive" | "think" | "resolve" | "land";

/** Landing in the middle: a little bounce, a ring going out, and the line underneath. */
const ARRIVE: Track[] = [
  T("orb.spin", 2.6, 0.9, 0, 700, E.out),
  T("orb.gain", LOOK.float.gain, 1, 0, 400, E.out),
  T("orb.pop", 1, 1.07, 0, 200, E.out),
  T("orb.pop", 1.07, 1, 200, 620, E.io),
  T("pulse", 0, 1, 0, 700, E.out),
  T("sOp", 0, 1, 180, 520, E.out),
  T("sTy", 6, 0, 180, 520, E.out),
];

/** The answer's in: the pebbles light up, top to bottom. */
const RESOLVE: Track[] = [
  T("orb.sweep", 0, 1, 0, 700, E.io),
  T("orb.spin", 0.9, 0.3, 0, 700, E.out),
  T("orb.gain", 1, 0, 0, 700, E.out),
  T("orb.floor", 0, 0.95, 400, 900, E.out),
  T("orb.rad", 0, 0.15, 400, 900, E.out),
  T("orb.pop", 1, 1.04, 600, 800, E.out),
  T("orb.pop", 1.04, 1, 800, 900, E.out),
];

/** The line goes and the ball gathers itself to drop. */
const GATHER: Track[] = [
  T("sOp", 1, 0, 0, 200, E.in),
  T("sTy", 0, -6, 0, 200, E.in),
  T("orb.pop", 1, 1.06, 0, 160, E.out),
  T("orb.pop", 1.06, 1, 160, 380, E.io),
];

interface Sample { t: number; x: number; y: number; d: number }

interface StageProps {
  from: BallStart;
  /** The question being answered: its status lines, and whether the answer has started. */
  turn: AskTurn | undefined;
  /** Where the answer's picture sits in the conversation, for the landing. */
  landing: () => DOMRect | null;
  /** The conversation can show now (the ball is on its way down to it). */
  onReveal: () => void;
  /** The ball has landed (or given up); take the stage away. */
  onDone: () => void;
}

export function AskBallStage({ from, turn, landing, onReveal, onDone }: StageProps) {
  const [phase, setPhase] = useState<Phase>("launch");
  const [label, setLabel] = useState<{ cur: string; prev: string | null; n: number }>({ cur: LINES[0], prev: null, n: 0 });

  const moverRef = useRef<HTMLDivElement>(null);
  const actorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pulseRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const ghostRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const orbRef = useRef<Orb | null>(null);

  const turnRef = useRef(turn);
  turnRef.current = turn;
  const cb = useRef({ landing, onReveal, onDone });
  cb.current = { landing, onReveal, onDone };

  // Centre of the stage: a little above the middle, leaving room for the line
  // underneath. If the keyboard was up (asking closes it), the app's screen is
  // about to grow back to full height, so it's placed against that.
  const [centre] = useState(() => {
    const h = document.documentElement.classList.contains("keyboard-open") ? Math.max(window.innerHeight, window.screen.height) : window.innerHeight;
    return { x: window.innerWidth / 2, y: Math.round(h * 0.42) };
  });

  useLayoutEffect(() => {
    const mover = moverRef.current, actor = actorRef.current, canvas = canvasRef.current;
    const pulse = pulseRef.current, status = statusRef.current;
    if (!mover || !actor || !canvas || !pulse || !status) return;
    const ghosts = ghostRefs.current.filter((g): g is HTMLSpanElement => !!g);
    const life = new AbortController();
    const sig = life.signal;
    const orb = createOrb(canvas, { box: CANVAS, isReduced: () => false, isDark: darkNow });
    orbRef.current = orb;

    /* the flight: a curve from p0 to p2 through c, with a comet trail behind */
    let path = { x0: from.x, y0: from.y, cx: from.x, cy: from.y, x2: from.x, y2: from.y };
    let curX = from.x, curY = from.y, curD = from.d, trail = 0, ghostsShown = false;
    const hist: Sample[] = [];
    const tmp: Sample = { t: 0, x: 0, y: 0, d: 0 };
    const sampleAt = (t: number) => {
      const n = hist.length;
      const copy = (s: Sample) => { tmp.x = s.x; tmp.y = s.y; tmp.d = s.d; };
      if (n === 0) return copy({ t, x: curX, y: curY, d: curD });
      if (t <= hist[0].t) return copy(hist[0]);
      for (let i = n - 1; i > 0; i--) {
        const a = hist[i - 1], b = hist[i];
        if (t >= a.t) {
          if (t >= b.t) return copy(b);
          const k = (t - a.t) / (b.t - a.t || 1);
          tmp.x = lerp(a.x, b.x, k); tmp.y = lerp(a.y, b.y, k); tmp.d = lerp(a.d, b.d, k);
          return;
        }
      }
      copy(hist[n - 1]);
    };
    const renderTrail = () => {
      if (trail <= 0.001) {
        if (ghostsShown) { ghosts.forEach((g) => (g.style.opacity = "0")); ghostsShown = false; }
        return;
      }
      ghostsShown = true;
      const now = performance.now();
      ghosts.forEach((g, i) => {
        sampleAt(now - (i + 1) * 45);
        const k = (tmp.d * (1 - 0.08 * (i + 1))) / 100;
        g.style.transform = `translate3d(${(tmp.x - curX).toFixed(2)}px,${(tmp.y - curY).toFixed(2)}px,0) translate(-50%,-50%) scale(${k.toFixed(3)})`;
        g.style.opacity = (0.28 * Math.pow(1 - i / 6, 1.5) * trail).toFixed(3);
      });
    };
    const place = (u: number) => {
      curX = bez(u, path.x0, path.cx, path.x2);
      curY = bez(u, path.y0, path.cy, path.y2);
      mover.style.transform = `translate3d(${curX.toFixed(2)}px,${curY.toFixed(2)}px,0)`;
      const now = performance.now();
      hist.push({ t: now, x: curX, y: curY, d: curD });
      while (hist.length > 2 && hist[0].t < now - 500) hist.shift();
      renderTrail();
    };

    const channels: Record<string, (v: number) => void> = {
      u: place,
      // The ball's size: the glow follows it, and the dots are drawn to it.
      d: (v) => { curD = v; orb.P.R = v / 2; actor.style.setProperty("--d", `${fmt(v)}px`); },
      trail: (v) => { trail = v; renderTrail(); },
      oGlow: (v) => actor.style.setProperty("--oGlow", fmt(v)),
      sOp: (v) => status.style.setProperty("--sOp", fmt(v)),
      sTy: (v) => status.style.setProperty("--sTy", fmt(v)),
      pulse: (v) => {
        if (v < 0) { pulse.style.opacity = "0"; return; }
        pulse.style.opacity = fmt(0.5 * (1 - v));
        pulse.style.transform = `scale(${fmt(1 + v)})`;
      },
    };
    ORB_KEYS.forEach((name) => {
      channels[`orb.${name}`] = (v) => {
        orb.P[name] = v;
        if (name === "alpha") orb.ensure();
      };
    });
    const tl = createTimeline(channels);
    const go = async (tracks: Track[]) => {
      await tl.play(tracks, sig);
      if (sig.aborted) throw sig;
    };

    // Starting state: the floating ball, exactly where (and as turned as) it was.
    Object.assign(orb.P, { k: 1, alpha: 1, pop: 1, rot: from.rot ?? 0, prog: from.prog ?? 1 }, LOOK.float);
    tl.setNow("d", from.d);
    tl.setNow("oGlow", 0.7);
    tl.setNow("sOp", 0);
    tl.setNow("sTy", 6);
    tl.setNow("pulse", -1);
    tl.setNow("u", 0);
    orb.paint();
    orb.ensure();

    const ready = () => {
      const t = turnRef.current;
      return !t || !!t.answer || t.cards.length > 0 || !!t.error || t.done;
    };

    const run = async () => {
      try {
        /* up to the middle, growing and spinning up as it goes */
        const dir = from.x > centre.x ? 1 : -1;
        const lift = Math.abs(from.y - centre.y);
        path = { x0: from.x, y0: from.y, cx: lerp(from.x, centre.x, 0.5) + dir * 0.3 * lift, cy: lerp(from.y, centre.y, 0.4), x2: centre.x, y2: centre.y };
        await go([
          T("u", 0, 1, 0, 900, E.fly),
          T("d", from.d, FLY_D, 0, 700, E.grow),
          T("d", FLY_D, ORB_D, 700, 900, E.out),
          T("orb.spin", LOOK.float.spin, 2.6, 0, 500, E.out),
          T("oGlow", 0.7, 1, 150, 900, E.out),
          T("trail", 0, 1, 80, 180, E.out),
          T("trail", 1, 0, 700, 900, E.in),
        ]);

        setPhase("arrive");
        await go(ARRIVE);

        /* turns until the answer starts arriving */
        setPhase("think");
        const t0 = performance.now();
        while (!ready() || performance.now() - t0 < MIN_THINK) {
          await sleep(100, sig);
          if (sig.aborted) throw sig;
        }

        setPhase("resolve");
        // "Got it" only when something came back (not after Stop, or an error).
        const got = turnRef.current;
        if (got && !got.error && (got.answer || got.cards.length > 0)) setLabel((l) => ({ cur: DONE, prev: l.cur, n: l.n + 1 }));
        await go(RESOLVE);
        await go(GATHER);

        /* down into the conversation, shrinking to the answer's picture */
        setPhase("land");
        const target = cb.current.landing();
        cb.current.onReveal();
        if (target && target.width > 0) {
          const ex = target.left + target.width / 2, ey = target.top + target.height / 2;
          path = { x0: centre.x, y0: centre.y, cx: lerp(centre.x, ex, 0.2), cy: lerp(centre.y, ey, 0.75), x2: ex, y2: ey };
          await go([
            T("u", 0, 1, 0, 750, E.fly),
            T("d", ORB_D, target.width, 0, 750, E.io),
            T("orb.spin", 0.3, 2.2, 0, 300, E.out),
            T("orb.spin", 2.2, LOOK.writing.spin, 300, 750, E.io),
            T("oGlow", 1, 0, 0, 650, E.out),
            T("trail", 0, 0.7, 60, 160, E.out),
            T("trail", 0.7, 0, 420, 750, E.in),
          ]);
          handoff = {
            at: performance.now(),
            rot: orb.P.rot,
            prog: orb.P.prog,
            look: { spin: orb.P.spin, sweep: orb.P.sweep, gain: orb.P.gain, floor: orb.P.floor, rad: orb.P.rad },
          };
        } else {
          await go([T("orb.alpha", 1, 0, 0, 300, E.out), T("oGlow", 1, 0, 0, 300, E.out)]);
        }
        cb.current.onDone();
      } catch {
        // Aborted: the stage is going away.
      }
    };
    void run();

    return () => {
      life.abort();
      orb.destroy();
      orbRef.current = null;
    };
    // One flight per stage: the panel mounts a new one (by key) for each.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* the line under the ball: the server's step first, then the general ones */
  const status = turn?.status ?? null;
  const real = status && !/^thinking/i.test(status) ? status.replace(/…$/, "") : null;
  const [step, setStep] = useState(0);
  useEffect(() => setStep(0), [real]);
  useEffect(() => {
    if (phase !== "think") return;
    const t = window.setInterval(() => setStep((n) => n + 1), LINE_MS);
    return () => window.clearInterval(t);
  }, [phase, real]);
  // After a real step it carries on with the others rather than going back to "Thinking".
  const rest = real ? LINES.slice(1) : LINES;
  const line = real && step === 0 ? real : rest[(real ? step - 1 : step) % rest.length];
  useEffect(() => {
    if (phase !== "arrive" && phase !== "think") return;
    setLabel((l) => (l.cur === line ? l : { cur: line, prev: l.cur, n: l.n + 1 }));
  }, [line, phase]);
  // Each new line lights the pebbles in a different pattern.
  useEffect(() => {
    if (orbRef.current && label.n > 0) orbRef.current.P.prog = label.n % 4;
  }, [label.n]);

  const inner = (text: string) =>
    text === DONE ? (
      <span className="ab-lab-done">{text}</span>
    ) : (
      <>
        <span className="ab-lab-t">{text}</span>
        <span className="ab-dots" aria-hidden="true"><i /><i /><i /></span>
      </>
    );

  return createPortal(
    <div
      className="ab-stage"
      data-phase={phase}
      aria-hidden="true"
      style={{ ["--cx" as string]: `${centre.x}px`, ["--cy" as string]: `${centre.y}px` }}
    >
      <div className="ab-mover" ref={moverRef}>
        {Array.from({ length: 6 }).map((_, i) => (
          <span key={i} className="ab-trail" ref={(el) => { ghostRefs.current[i] = el; }} />
        ))}
        <div className="ab-actor" ref={actorRef}>
          <div className="ab-glow"><i /></div>
          <canvas className="ab-orb" ref={canvasRef} />
          <div className="ab-pulse" ref={pulseRef} />
        </div>
      </div>
      <div className="ab-status" ref={statusRef}>
        {label.prev !== null && <span key={`p${label.n}`} className="ab-lab ab-out">{inner(label.prev)}</span>}
        <span key={`c${label.n}`} className="ab-lab ab-in">{inner(label.cur)}</span>
      </div>
    </div>,
    document.body,
  );
}
