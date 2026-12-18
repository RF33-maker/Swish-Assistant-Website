import { cn } from "@/lib/utils";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Icons that animate between two states: like → liked, follow → following,
 * send → sent, and so on.
 *
 * Pass `active` to drive one from real state (a button's pressed state, a
 * request in flight). Leave it out and the icon flips on its own every
 * `duration` ms, which is only for showing the set off.
 *
 * The drawings are on a 40-unit grid. `weight` is the stroke width on that
 * grid: the default 2 suits icons drawn at 32px and up; at 16–20px, inside
 * buttons, about 3.5 matches the site's other line icons.
 *
 * A driven icon mounts in its current state without playing (a post that is
 * already liked doesn't bounce when the Feed opens), and the system's reduce
 * motion setting turns the movement off.
 */
interface StateIconProps {
  size?: number;
  color?: string;
  className?: string;
  /** Interval for the self-running demo, when `active` isn't given. */
  duration?: number;
  /** The state to show. */
  active?: boolean;
  /** Stroke width on the 40-unit grid. */
  weight?: number;
}

function useIconState(active: boolean | undefined, interval: number) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (active !== undefined) return;
    const id = setInterval(() => setOn((v) => !v), interval);
    return () => clearInterval(id);
  }, [active, interval]);
  return active ?? on;
}

/**
 * A state that turns on, then back off after `ms`: drives the tick after a
 * copy or a download. Calling `flash` again restarts the clock.
 */
export function useFlash(ms = 1800): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback(() => {
    setOn(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), ms);
  }, [ms]);
  return [on, flash];
}

const EASE = [0.32, 0.72, 0, 1] as const;

function Frame({ size, className, children }: { size: number; className?: string; children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn("shrink-0", className)} style={{ width: size, height: size }}>
        {children}
      </svg>
    </MotionConfig>
  );
}

/* ─── 1. LOADING → SUCCESS ─── spinner morphs into a tick */
export function SuccessIcon({ size = 40, color = "currentColor", className, duration = 2200, active, weight = 2 }: StateIconProps) {
  const done = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.circle cx="20" cy="20" r="16" stroke={color} strokeWidth={weight}
        initial={false}
        animate={done ? { pathLength: 1, opacity: 1 } : { pathLength: 0.7, opacity: 0.4 }}
        transition={{ duration: 0.5 }}
      />
      {!done && (
        <motion.circle cx="20" cy="20" r="16" stroke={color} strokeWidth={weight}
          strokeLinecap="round" strokeDasharray="25 75"
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "20px 20px" }}
        />
      )}
      <motion.path d="M12 20l6 6 10-12" stroke={color} strokeWidth={weight * 1.25}
        strokeLinecap="round" strokeLinejoin="round"
        initial={false}
        animate={done ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
        transition={{ duration: 0.4, delay: done ? 0.2 : 0 }}
      />
    </Frame>
  );
}

/* ─── 2. FOLLOW → FOLLOWING ─── the plus folds into a tick */
const PLUS = "M20 9 L20 31 M9 20 L31 20";
const TICK = "M10 21 L17 28 M17 28 L31 12";
export function FollowIcon({ size = 40, color = "currentColor", className, duration = 2000, active, weight = 2.5 }: StateIconProps) {
  const following = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.path stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"
        initial={false}
        animate={{ d: following ? TICK : PLUS }}
        transition={{ duration: 0.35, ease: EASE }}
      />
    </Frame>
  );
}

/* ─── 3. MENU → CLOSE ─── three lines fold into an X */
export function MenuCloseIcon({ size = 40, color = "currentColor", className, duration = 2000, active, weight = 2.5 }: StateIconProps) {
  const open = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.line x1="10" x2="30" stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={open ? { y1: 20, y2: 20, rotate: 45 } : { y1: 12, y2: 12, rotate: 0 }}
        transition={{ duration: 0.35, ease: EASE }}
        style={{ transformOrigin: "20px 20px" }}
      />
      <motion.line x1="10" y1="20" x2="30" y2="20" stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={open ? { opacity: 0, scaleX: 0 } : { opacity: 1, scaleX: 1 }}
        transition={{ duration: 0.2 }}
        style={{ transformOrigin: "20px 20px" }}
      />
      <motion.line x1="10" x2="30" stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={open ? { y1: 20, y2: 20, rotate: -45 } : { y1: 28, y2: 28, rotate: 0 }}
        transition={{ duration: 0.35, ease: EASE }}
        style={{ transformOrigin: "20px 20px" }}
      />
    </Frame>
  );
}

/* ─── 4. PLAY → PAUSE ─── */
export function PlayPauseIcon({ size = 40, color = "currentColor", className, duration = 2400, active }: StateIconProps) {
  const playing = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <AnimatePresence mode="wait" initial={false}>
        {playing ? (
          <motion.g key="pause"
            initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}
            transition={{ duration: 0.25 }} style={{ transformOrigin: "20px 20px" }}>
            <rect x="12" y="10" width="5" height="20" rx="1.5" fill={color} />
            <rect x="23" y="10" width="5" height="20" rx="1.5" fill={color} />
          </motion.g>
        ) : (
          <motion.g key="play"
            initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}
            transition={{ duration: 0.25 }} style={{ transformOrigin: "20px 20px" }}>
            <polygon points="14,10 30,20 14,30" fill={color} />
          </motion.g>
        )}
      </AnimatePresence>
    </Frame>
  );
}

/* ─── 5. LOCK → UNLOCK ─── the shackle lifts */
export function LockUnlockIcon({ size = 40, color = "currentColor", className, duration = 2600, active, weight = 2 }: StateIconProps) {
  const unlocked = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <rect x="9" y="18" width="22" height="16" rx="3" stroke={color} strokeWidth={weight} />
      <motion.path stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={{ d: unlocked ? "M14 18V13a6 6 0 0112 0v2" : "M14 18V13a6 6 0 0112 0v5" }}
        transition={{ duration: 0.4, ease: EASE }}
      />
      <motion.circle cx="20" cy="26" r="2" fill={color}
        initial={false}
        animate={unlocked ? { scale: 0.6, opacity: 0.4 } : { scale: 1, opacity: 1 }}
        transition={{ duration: 0.3 }}
      />
    </Frame>
  );
}

/* ─── 6. COPY → COPIED ─── the clipboard's lines become a tick */
export function CopiedIcon({ size = 40, color = "currentColor", className, duration = 2200, active, weight = 2 }: StateIconProps) {
  const copied = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <rect x="12" y="10" width="18" height="22" rx="2" stroke={color} strokeWidth={weight} />
      <path d="M10 14a2 2 0 00-2 2v18a2 2 0 002 2h14" stroke={color} strokeWidth={weight} strokeLinecap="round" opacity={0.3} />
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.path key="check" d="M16 21l4 4 6-8" stroke={color} strokeWidth={weight * 1.25}
            strokeLinecap="round" strokeLinejoin="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} exit={{ pathLength: 0 }}
            transition={{ duration: 0.3 }}
          />
        ) : (
          <motion.g key="lines" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            <line x1="17" y1="18" x2="25" y2="18" stroke={color} strokeWidth={weight} strokeLinecap="round" opacity={0.4} />
            <line x1="17" y1="23" x2="25" y2="23" stroke={color} strokeWidth={weight} strokeLinecap="round" opacity={0.4} />
            <line x1="17" y1="28" x2="22" y2="28" stroke={color} strokeWidth={weight} strokeLinecap="round" opacity={0.4} />
          </motion.g>
        )}
      </AnimatePresence>
    </Frame>
  );
}

/* ─── 7. BELL → NOTIFICATION ─── the bell rings and a dot appears */
export function NotificationIcon({ size = 40, color = "currentColor", className, duration = 2800, active, weight = 2, dotColor = "#EF4444" }: StateIconProps & { dotColor?: string }) {
  const notif = useIconState(active, duration);
  return (
    <MotionConfig reducedMotion="user">
      <motion.svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn("shrink-0", className)}
        initial={false}
        animate={notif ? { rotate: [0, 8, -8, 6, -6, 3, 0] } : { rotate: 0 }}
        transition={{ duration: 0.6 }}
        style={{ width: size, height: size, transformOrigin: "20px 6px" }}>
        <path d="M28 16a8 8 0 00-16 0c0 8-4 10-4 10h24s-4-2-4-10" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M17.5 30a3 3 0 005 0" stroke={color} strokeWidth={weight} strokeLinecap="round" />
        <motion.circle cx="28" cy="10" r="4" fill={dotColor}
          initial={false}
          animate={notif ? { scale: [0, 1.3, 1], opacity: 1 } : { scale: 0, opacity: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
          style={{ transformOrigin: "28px 10px" }}
        />
      </motion.svg>
    </MotionConfig>
  );
}

/* ─── 8. HEART → FILLED ─── the heart fills with a bounce */
export function HeartIcon({ size = 40, color = "currentColor", className, duration = 2000, active, weight = 2, fillColor = "#EF4444" }: StateIconProps & { fillColor?: string }) {
  const filled = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.path
        d="M20 34s-12-7.5-12-16a7.5 7.5 0 0112-6 7.5 7.5 0 0112 6c0 8.5-12 16-12 16z"
        stroke={filled ? fillColor : color}
        fill={fillColor}
        strokeWidth={weight}
        strokeLinejoin="round"
        initial={false}
        animate={{ fillOpacity: filled ? 1 : 0, scale: filled ? [1, 1.25, 1] : 1 }}
        transition={{ duration: 0.4, ease: EASE }}
        style={{ transformOrigin: "20px 22px" }}
      />
    </Frame>
  );
}

/* ─── 9. DOWNLOAD → DONE ─── the arrow drops into the tray, then a tick */
export function DownloadDoneIcon({ size = 40, color = "currentColor", className, duration = 2400, active, weight = 2 }: StateIconProps) {
  const done = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <path d="M8 28v4a2 2 0 002 2h20a2 2 0 002-2v-4" stroke={color} strokeWidth={weight} strokeLinecap="round" />
      <AnimatePresence mode="wait" initial={false}>
        {done ? (
          <motion.path key="check" d="M14 22l6 6 8-10" stroke={color} strokeWidth={weight * 1.25}
            strokeLinecap="round" strokeLinejoin="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} exit={{ pathLength: 0, opacity: 0 }}
            transition={{ duration: 0.35 }}
          />
        ) : (
          <motion.g key="arrow" initial={{ y: -4, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }}
            transition={{ duration: 0.35, ease: EASE }}>
            <line x1="20" y1="6" x2="20" y2="24" stroke={color} strokeWidth={weight} strokeLinecap="round" />
            <polyline points="14,18 20,24 26,18" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
          </motion.g>
        )}
      </AnimatePresence>
    </Frame>
  );
}

/* ─── 10. SEND ─── the plane flies off while sending, and a new one glides in after */
export function SendIcon({ size = 40, color = "currentColor", className, duration = 2600, active, weight = 2 }: StateIconProps) {
  const sent = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <AnimatePresence initial={false}>
        {!sent && (
          <motion.g key="plane"
            initial={{ x: -10, y: 10, opacity: 0 }}
            animate={{ x: 0, y: 0, opacity: 1, scale: 1 }}
            exit={{ x: 30, y: -30, opacity: 0, scale: 0.5 }}
            transition={{ duration: 0.5, ease: EASE }}>
            <path d="M34 6L16 20l-6-2L34 6z" stroke={color} strokeWidth={weight} strokeLinejoin="round" />
            <path d="M34 6L22 34l-6-14" stroke={color} strokeWidth={weight} strokeLinejoin="round" />
            <line x1="16" y1="20" x2="22" y2="34" stroke={color} strokeWidth={weight} />
          </motion.g>
        )}
      </AnimatePresence>
    </Frame>
  );
}

/* ─── 11. TOGGLE ─── the switch flips with a spring */
export function ToggleIcon({ size = 40, color = "currentColor", className, duration = 1800, active, weight = 2 }: StateIconProps) {
  const on = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.rect x="5" y="13" width="30" height="14" rx="7" fill={color}
        initial={false}
        animate={{ opacity: on ? 0.2 : 0.08 }}
        transition={{ duration: 0.3 }}
      />
      <rect x="5" y="13" width="30" height="14" rx="7" stroke={color} strokeWidth={weight} opacity={on ? 1 : 0.4} />
      <motion.circle cy="20" r="5" fill={color}
        initial={false}
        animate={{ cx: on ? 28 : 12 }}
        transition={{ type: "spring", stiffness: 500, damping: 25 }}
      />
    </Frame>
  );
}

/* ─── 12. EYE → HIDDEN ─── the eye closes behind a slash */
export function EyeToggleIcon({ size = 40, color = "currentColor", className, duration = 2200, active, weight = 2 }: StateIconProps) {
  const hidden = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <motion.path d="M4 20s6-10 16-10 16 10 16 10-6 10-16 10S4 20 4 20z"
        stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"
        initial={false}
        animate={{ opacity: hidden ? 0.3 : 1 }}
        transition={{ duration: 0.3 }}
      />
      <motion.circle cx="20" cy="20" r="5" stroke={color} strokeWidth={weight}
        initial={false}
        animate={hidden ? { scale: 0.6, opacity: 0.2 } : { scale: 1, opacity: 1 }}
        transition={{ duration: 0.3 }}
        style={{ transformOrigin: "20px 20px" }}
      />
      <motion.line x1="6" y1="34" x2="34" y2="6" stroke={color} strokeWidth={weight * 1.25} strokeLinecap="round"
        initial={false}
        animate={{ opacity: hidden ? 1 : 0 }}
        transition={{ duration: 0.25 }}
      />
    </Frame>
  );
}

/* ─── 13. VOLUME ─── mute and unmute, the waves fading */
export function VolumeIcon({ size = 40, color = "currentColor", className, duration = 2400, active, weight = 2 }: StateIconProps) {
  const muted = useIconState(active, duration);
  return (
    <Frame size={size} className={className}>
      <path d="M8 16h5l7-6v20l-7-6H8a1 1 0 01-1-1V17a1 1 0 011-1z" stroke={color} strokeWidth={weight} strokeLinejoin="round" />
      <motion.path d="M26 14a8 8 0 010 12" stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={muted ? { opacity: 0, x: -3 } : { opacity: 1, x: 0 }}
        transition={{ duration: 0.3 }}
      />
      <motion.path d="M30 10a14 14 0 010 20" stroke={color} strokeWidth={weight} strokeLinecap="round"
        initial={false}
        animate={muted ? { opacity: 0, x: -5 } : { opacity: 0.5, x: 0 }}
        transition={{ duration: 0.3, delay: 0.05 }}
      />
      <motion.g initial={false} animate={{ opacity: muted ? 1 : 0 }} transition={{ duration: 0.25 }}>
        <line x1="26" y1="16" x2="34" y2="24" stroke={color} strokeWidth={weight * 1.25} strokeLinecap="round" />
        <line x1="34" y1="16" x2="26" y2="24" stroke={color} strokeWidth={weight * 1.25} strokeLinecap="round" />
      </motion.g>
    </Frame>
  );
}

/* ─── The whole set, running on its own ─── */

const ALL_ICONS = [
  { name: "Success", Icon: SuccessIcon },
  { name: "Follow", Icon: FollowIcon },
  { name: "Menu", Icon: MenuCloseIcon },
  { name: "Play/Pause", Icon: PlayPauseIcon },
  { name: "Lock", Icon: LockUnlockIcon },
  { name: "Copied", Icon: CopiedIcon },
  { name: "Notification", Icon: NotificationIcon },
  { name: "Heart", Icon: HeartIcon },
  { name: "Download", Icon: DownloadDoneIcon },
  { name: "Send", Icon: SendIcon },
  { name: "Toggle", Icon: ToggleIcon },
  { name: "Eye", Icon: EyeToggleIcon },
  { name: "Volume", Icon: VolumeIcon },
];

export function AnimatedStateIconsDemo() {
  return (
    <div className="grid grid-cols-3 gap-8 justify-items-center sm:grid-cols-4 md:grid-cols-7">
      {ALL_ICONS.map(({ name, Icon }) => (
        <div key={name} className="flex flex-col items-center gap-3">
          <Icon size={36} />
          <span className="text-center text-[11px] font-medium leading-tight tracking-wide text-muted-foreground">{name}</span>
        </div>
      ))}
    </div>
  );
}
