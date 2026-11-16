import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import SwishMark from "@/assets/swish-mark-512.png"
import { isNativeApp } from "@/lib/nativeApp"

/**
 * The app's opening: the hoop sits where the iOS launch screen left it, then
 * lifts as the "Swish Assistant" wordmark writes itself in beneath and a
 * glimmer of light runs across the hoop. Then the hoop flies into the
 * header's logo as the backdrop lifts and the home page settles in.
 *
 * Plays once per cold start of the app. On the website it only runs with
 * `?intro` in the URL, for previewing in a browser; `?intro=slow` plays it
 * at quarter speed.
 */

// Mirrors scripts/ios-launch-images.py: the launch image is a 2732 square
// scaled to fill the screen, with the hoop in a 480 tile at its centre.
const LAUNCH_IMAGE = 2732
const LAUNCH_MARK = 480
// How far the hoop lifts to make room for the wordmark.
const LIFT = 26

type Phase = "mark" | "word" | "fly" | "done"

let played = false

export function shouldPlayIntro(): boolean {
  if (played || typeof window === "undefined") return false
  return isNativeApp || new URLSearchParams(window.location.search).has("intro")
}

function previewSpeed(): number {
  return new URLSearchParams(window.location.search).get("intro") === "slow" ? 4 : 1
}

function launchMarkSize() {
  return Math.round((LAUNCH_MARK * Math.max(window.innerWidth, window.innerHeight)) / LAUNCH_IMAGE)
}

export default function AppIntro() {
  const [phase, setPhase] = useState<Phase>("mark")
  const [flight, setFlight] = useState<string | null>(null)
  const markRef = useRef<HTMLDivElement>(null)
  const size = useRef(launchMarkSize()).current
  const speed = useRef(previewSpeed()).current

  useEffect(() => {
    played = true
    const root = document.documentElement
    root.classList.add("app-intro-open")
    root.style.setProperty("--intro-speed", String(speed))
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const timers: number[] = []
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms * speed))

    const fly = () => {
      const mark = markRef.current
      const target = document.querySelector<HTMLElement>('[data-testid="header-logo-home"] img')
      if (mark && target && target.getBoundingClientRect().height > 0) {
        const a = mark.getBoundingClientRect()
        const b = target.getBoundingClientRect()
        // The measured box sits LIFT above its resting place, and the flight
        // transform replaces that lift, so aim from the resting centre.
        const dx = b.left + b.width / 2 - (a.left + a.width / 2)
        const dy = b.top + b.height / 2 - (a.top + a.height / 2 + (reduced ? 0 : LIFT))
        setFlight(`translate(${dx}px, ${dy}px) scale(${b.height / a.height})`)
      } else {
        setFlight("scale(0.6)")
      }
      setPhase("fly")
      root.classList.add("app-intro-arriving")
    }
    const finish = () => {
      setPhase("done")
      root.classList.remove("app-intro-open", "app-intro-arriving")
      root.style.removeProperty("--intro-speed")
    }

    if (reduced) {
      at(700, fly)
      at(1300, finish)
    } else {
      at(380, () => setPhase("word"))
      at(1750, fly)
      at(2500, finish)
    }
    return () => {
      timers.forEach(clearTimeout)
      root.classList.remove("app-intro-open", "app-intro-arriving")
      root.style.removeProperty("--intro-speed")
    }
  }, [])

  if (phase === "done") return null

  // Outside #root, which stays hidden until the hoop flies.
  return createPortal(
    <div
      className={`app-intro app-intro--${phase}`}
      aria-hidden="true"
      data-testid="app-intro"
    >
      <div className="app-intro-bg" />
      <div
        ref={markRef}
        className="app-intro-mark"
        style={{
          width: size,
          height: size,
          marginLeft: -size / 2,
          marginTop: -size / 2,
          ["--lift" as string]: `${-LIFT}px`,
          ...(phase === "fly" && flight ? { transform: flight } : null),
        }}
      >
        <img src={SwishMark} alt="" width={size} height={size} draggable={false} />
        {/* A band of light sweeps across the hoop, cut to its shape by the
            logo itself, and a glint catches the end of the rim as it leaves. */}
        <span
          className="app-intro-shine"
          style={{ WebkitMaskImage: `url("${SwishMark}")`, maskImage: `url("${SwishMark}")` }}
        />
        <svg className="app-intro-glint" viewBox="0 0 24 24">
          <path d="M12 0C12.9 7.6 16.4 11.1 24 12 16.4 12.9 12.9 16.4 12 24 11.1 16.4 7.6 12.9 0 12 7.6 11.1 11.1 7.6 12 0Z" />
        </svg>
      </div>
      <div className="app-intro-word" style={{ top: `calc(50% + ${size / 2 - LIFT + 10}px)` }}>
        <span className="app-intro-word-text">Swish Assistant</span>
        <span className="app-intro-word-rule" />
      </div>
    </div>,
    document.body,
  )
}
