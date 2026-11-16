import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AskTurn } from "@/lib/askSwish";
import { E, ORB_D, ORB_KEYS, T, bez, createOrb, createTimeline, fmt, lerp, sleep, type Track } from "./askBallEngine";
import "./ask-ball.css";

/**
 * The Ask Swish basketball.
 *
 * Before the first question it floats on the welcome (FloatingBall). Asking
 * sends it to the middle of the screen (AskBallStage), where it opens out
 * into a dotted ball that turns while Swish works, with what it's doing
 * written underneath. When the answer starts to arrive the pebbles light up,
 * the ball pulls back in on itself and drops into the conversation as
 * Swish's picture beside the answer, and the chat carries on from there.
 */

export function Basketball({ className }: { className?: string }) {
  const id = `ask-bb-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id} cx="36%" cy="30%" r="78%">
          <stop offset="0" stopColor="#ffb066" />
          <stop offset="0.55" stopColor="#f97316" />
          <stop offset="1" stopColor="#b9480b" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="50" fill={`url(#${id})`} />
      <g fill="none" stroke="#2a1206" strokeWidth="3.2" strokeLinecap="round">
        <path d="M50 0.5V99.5" />
        <path d="M0.5 50H99.5" />
        <path d="M17 8.5C36 29 36 71 17 91.5" />
        <path d="M83 8.5C64 29 64 71 83 91.5" />
      </g>
    </svg>
  );
}

/** The ball waiting on the welcome. A tap opens the question box. */
export function FloatingBall({ onTap }: { onTap?: () => void }) {
  return (
    <button type="button" onClick={onTap} aria-label="Ask Swish a question" className="ask-float">
      <span className="ask-float-ball" data-ask-ball>
        <Basketball />
      </span>
      <span className="ask-float-shadow" aria-hidden="true" />
    </button>
  );
}

/** Where a flight starts: the centre of the floating ball and its size. */
export interface BallStart { x: number; y: number; d: number }

/** What the ball says while it works. A real step from the server leads. */
const LINES = ["Thinking", "Looking it up", "Reading the box scores", "Checking the numbers", "Lining up the leaders", "Comparing with the rest of the league"];
const LINE_MS = 2000;
const DONE = "Got it";
/** Long enough to see the ball turn, even when the answer is quick. */
const MIN_THINK = 1600;
const FLY_D = 138;

type Phase = "launch" | "assemble" | "think" | "resolve" | "condense" | "land";

const ASSEMBLE: Track[] = [
  T("oBall", 1, 0, 0, 260, E.out),
  T("orb.k", 0, 1, 0, 800, E.out),
  T("orb.alpha", 0, 1, 0, 800, E.out),
  T("orb.spin", 0, 0.9, 0, 800, E.out),
  T("orb.pop", 1, 1.05, 0, 420, E.out),
  T("orb.pop", 1.05, 1, 420, 800, E.io),
  T("sOp", 0, 1, 300, 620, E.out),
  T("sTy", 6, 0, 300, 620, E.out),
];

const RESOLVE: Track[] = [
  T("orb.sweep", 0, 1, 0, 700, E.io),
  T("orb.spin", 0.9, 0.3, 0, 700, E.out),
  T("orb.gain", 1, 0, 0, 700, E.out),
  T("orb.floor", 0, 0.95, 400, 900, E.out),
  T("orb.rad", 0, 0.15, 400, 900, E.out),
  T("orb.pop", 1, 1.04, 600, 800, E.out),
  T("orb.pop", 1.04, 1, 800, 900, E.out),
];

const CONDENSE: Track[] = [
  T("orb.pop", 1, 1.06, 0, 120, E.out),
  T("sOp", 1, 0, 0, 160, E.in),
  T("sTy", 0, -6, 0, 160, E.in),
  T("orb.k", 1, 0, 120, 640, E.vortex),
  T("orb.vortex", 0, 1.6, 120, 640, E.vortex),
  T("oBall", 0, 1, 260, 700, E.spring),
  T("gs", 0.55, 1, 260, 700, E.spring),
  T("pulse", 0, 1, 320, 760, E.out),
  T("oAura", 0, 0.35, 380, 700, E.out),
  T("orb.alpha", 1, 0, 500, 800, E.out),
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

  const stageRef = useRef<HTMLDivElement>(null);
  const moverRef = useRef<HTMLDivElement>(null);
  const actorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pulseRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const ghostRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const orbRef = useRef<ReturnType<typeof createOrb> | null>(null);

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
    const stage = stageRef.current, mover = moverRef.current, actor = actorRef.current, canvas = canvasRef.current;
    const pulse = pulseRef.current, status = statusRef.current;
    if (!stage || !mover || !actor || !canvas || !pulse || !status) return;
    const ghosts = ghostRefs.current.filter((g): g is HTMLSpanElement => !!g);
    const life = new AbortController();
    const sig = life.signal;
    const orb = createOrb(canvas, () => 1, () => false, () => document.documentElement.classList.contains("dark"));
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
      d: (v) => { curD = v; actor.style.setProperty("--d", `${fmt(v)}px`); },
      trail: (v) => { trail = v; renderTrail(); },
      oHalo: (v) => stage.style.setProperty("--oHalo", fmt(v)),
      sOp: (v) => status.style.setProperty("--sOp", fmt(v)),
      sTy: (v) => status.style.setProperty("--sTy", fmt(v)),
      pulse: (v) => {
        if (v < 0) { pulse.style.opacity = "0"; return; }
        pulse.style.opacity = fmt(0.5 * (1 - v));
        pulse.style.transform = `scale(${fmt(1 + v)})`;
      },
    };
    ["oBall", "gs", "oAura"].forEach((n) => { channels[n] = (v) => actor.style.setProperty(`--${n}`, fmt(v)); });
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

    // Starting state: the solid ball, exactly where the floating one was.
    tl.setNow("d", from.d);
    tl.setNow("oBall", 1);
    tl.setNow("gs", 1);
    tl.setNow("oAura", 0);
    tl.setNow("oHalo", 0);
    tl.setNow("sOp", 0);
    tl.setNow("sTy", 6);
    tl.setNow("pulse", -1);
    tl.setNow("u", 0);

    const ready = () => {
      const t = turnRef.current;
      return !t || !!t.answer || t.cards.length > 0 || !!t.error || t.done;
    };

    const run = async () => {
      try {
        /* up to the middle, growing as it goes */
        const dir = from.x > centre.x ? 1 : -1;
        const lift = Math.abs(from.y - centre.y);
        path = { x0: from.x, y0: from.y, cx: lerp(from.x, centre.x, 0.5) + dir * 0.3 * lift, cy: lerp(from.y, centre.y, 0.4), x2: centre.x, y2: centre.y };
        await go([
          T("u", 0, 1, 0, 900, E.fly),
          T("d", from.d, FLY_D, 0, 700, E.grow),
          T("d", FLY_D, ORB_D, 700, 900, E.out),
          T("oHalo", 0, 0.6, 150, 900, E.out),
          T("trail", 0, 1, 80, 180, E.out),
          T("trail", 1, 0, 700, 900, E.in),
        ]);

        /* opens out into the dotted ball */
        setPhase("assemble");
        await go(ASSEMBLE);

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

        setPhase("condense");
        await go(CONDENSE);

        /* down into the conversation, as the answer's picture */
        setPhase("land");
        const target = cb.current.landing();
        cb.current.onReveal();
        if (target && target.width > 0) {
          const ex = target.left + target.width / 2, ey = target.top + target.height / 2;
          path = { x0: centre.x, y0: centre.y, cx: lerp(centre.x, ex, 0.2), cy: lerp(centre.y, ey, 0.75), x2: ex, y2: ey };
          await go([
            T("u", 0, 1, 0, 700, E.fly),
            T("d", ORB_D, target.width, 0, 700, E.io),
            T("oHalo", 0.6, 0, 0, 500, E.out),
            T("oAura", 0.35, 0, 0, 400, E.out),
          ]);
        } else {
          await go([T("oBall", 1, 0, 0, 300, E.out), T("oHalo", 0.6, 0, 0, 300, E.out), T("oAura", 0.35, 0, 0, 300, E.out)]);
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
    if (phase !== "assemble" && phase !== "think") return;
    setLabel((l) => (l.cur === line ? l : { cur: line, prev: l.cur, n: l.n + 1 }));
  }, [line, phase]);
  // Each new line lights the pebbles in a different pattern.
  useEffect(() => {
    if (orbRef.current) orbRef.current.P.prog = label.n % 4;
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
      ref={stageRef}
      className="ab-stage"
      data-phase={phase}
      aria-hidden="true"
      style={{ ["--cx" as string]: `${centre.x}px`, ["--cy" as string]: `${centre.y}px` }}
    >
      <div className="ab-halo" />
      <div className="ab-mover" ref={moverRef}>
        {Array.from({ length: 6 }).map((_, i) => (
          <span key={i} className="ab-trail" ref={(el) => { ghostRefs.current[i] = el; }} />
        ))}
        <div className="ab-actor" ref={actorRef}>
          <div className="ab-aura" />
          <canvas className="ab-orb" ref={canvasRef} />
          <div className="ab-pulse" ref={pulseRef} />
          <div className="ab-solid"><Basketball /></div>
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
