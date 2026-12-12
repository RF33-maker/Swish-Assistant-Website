import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import SwishMark from "@/assets/swish-mark-512.png"
import { playLiquidGlass } from "@/components/ui/liquid-glass-logo-reveal"
import { isNativeApp } from "@/lib/nativeApp"

/**
 * The app's opening: the hoop sits where the iOS launch screen left it, a drop
 * of liquid glass forms over it, bends it and lets go, then it flies up and
 * becomes the home page's header logo (or the sign-in screen's logo when nobody
 * is signed in). Where the glass can't be drawn (no WebGL2), a glimmer of light
 * runs across the hoop instead.
 *
 * The real logo stays hidden while the hoop is in the air and appears in the
 * same frame the hoop lands, so there is only ever one logo on screen and the
 * hand-over can't be seen. The two images are the same artwork with the same
 * padding, so sizing by height lines them up exactly.
 *
 * Plays once per cold start of the app. On the website it only runs with
 * `?intro` in the URL, for previewing in a browser; `?intro=slow` plays it
 * at quarter speed.
 */

// Mirrors scripts/ios-launch-images.py: the launch image is a 2732 square
// scaled to fill the screen, with the hoop in a 480 tile at its centre.
const LAUNCH_IMAGE = 2732
const LAUNCH_MARK = 480
// The flight, in ms (also in index.css as .app-intro--fly's transition).
const FLIGHT_MS = 760
// The glass takes about 1.9s. If it hasn't finished by now, fly anyway.
const GLASS_LIMIT_MS = 4500

type Phase = "mark" | "glass" | "shine" | "fly" | "done"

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

/** The logo the hoop becomes: the sign-in screen's, else the header's. */
function findTarget(): HTMLElement | null {
  const el =
    document.querySelector<HTMLElement>("[data-intro-target]") ??
    document.querySelector<HTMLElement>('[data-testid="header-logo-home"] img')
  return el && el.getBoundingClientRect().height > 0 ? el : null
}

export default function AppIntro() {
  const [phase, setPhase] = useState<Phase>("mark")
  const [flight, setFlight] = useState<string | null>(null)
  // The hoop image has loaded: until then the backdrop stays clear, so the
  // launch screen's hoop (behind the page, see AppViewController.swift) shows
  // through and there's never a frame without a hoop.
  const [ready, setReady] = useState(false)
  const layerRef = useRef<HTMLDivElement>(null)
  const bgRef = useRef<HTMLDivElement>(null)
  const markRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const size = useRef(launchMarkSize()).current
  const speed = useRef(previewSpeed()).current

  useEffect(() => {
    if (imgRef.current?.complete) setReady(true)
  }, [])
  // Our hoop is drawn: the page can have its background back.
  useEffect(() => {
    if (ready) document.documentElement.classList.remove("app-booting")
  }, [ready])

  useEffect(() => {
    played = true
    const root = document.documentElement
    root.classList.add("app-intro-open")
    root.style.setProperty("--intro-speed", String(speed))
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const timers: number[] = []
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms * speed))
    let finished = false
    let flown = false
    let stopGlass: (() => void) | null = null
    let cancelled = false

    const finish = () => {
      if (finished) return
      finished = true
      // One frame: the real logo shows where the hoop has landed, and the hoop goes.
      root.classList.remove("app-intro-open", "app-intro-arriving", "app-booting")
      root.style.removeProperty("--intro-speed")
      setPhase("done")
    }

    const fly = () => {
      if (flown || cancelled) return
      flown = true
      stopGlass?.()
      stopGlass = null
      const mark = markRef.current
      const target = findTarget()
      if (mark && target) {
        const a = mark.getBoundingClientRect()
        const b = target.getBoundingClientRect()
        const dx = b.left + b.width / 2 - (a.left + a.width / 2)
        const dy = b.top + b.height / 2 - (a.top + a.height / 2)
        setFlight(`translate(${dx}px, ${dy}px) scale(${b.height / a.height})`)
        // Land exactly when the flight ends (the timer is only a safety net).
        mark.addEventListener(
          "transitionend",
          (e) => {
            if (e.target === mark && e.propertyName === "transform") finish()
          },
          { once: false },
        )
        at(FLIGHT_MS + 200, finish)
      } else {
        // Nothing to land on: fade the hoop out as the page comes in.
        setFlight("scale(0.6)")
        at(FLIGHT_MS, finish)
      }
      setPhase("fly")
      root.classList.add("app-intro-arriving")
    }

    if (reduced) {
      at(600, () => {
        setPhase("fly")
        root.classList.add("app-intro-arriving")
      })
      at(1000, finish)
    } else {
      const glimmer = () => {
        setPhase("shine")
        at(1000, fly)
      }
      at(200, async () => {
        const img = imgRef.current
        try {
          await img?.decode()
        } catch {
          // Not loaded: the glimmer needs nothing from it.
        }
        if (cancelled) return
        const layer = layerRef.current
        if (layer && bgRef.current && img?.naturalWidth) {
          stopGlass = playLiquidGlass(layer, {
            image: img,
            size,
            background: getComputedStyle(bgRef.current).backgroundColor,
            slow: speed,
            onDone: fly,
          })
        }
        if (!stopGlass) return glimmer()
        setPhase("glass")
        at(GLASS_LIMIT_MS, fly)
      })
    }
    return () => {
      cancelled = true
      stopGlass?.()
      timers.forEach(clearTimeout)
      root.classList.remove("app-intro-open", "app-intro-arriving")
      root.style.removeProperty("--intro-speed")
    }
  }, [])

  if (phase === "done") return null

  // Outside #root, which stays hidden until the hoop flies.
  return createPortal(
    <div
      ref={layerRef}
      className={`app-intro app-intro--${phase}${ready ? " app-intro-ready" : ""}`}
      aria-hidden="true"
      data-testid="app-intro"
    >
      <div ref={bgRef} className="app-intro-bg" />
      <div
        ref={markRef}
        className="app-intro-mark"
        style={{
          width: size,
          height: size,
          marginLeft: -size / 2,
          marginTop: -size / 2,
          ...(phase === "fly" && flight ? { transform: flight } : null),
        }}
      >
        <img
          ref={imgRef}
          src={SwishMark}
          alt=""
          width={size}
          height={size}
          draggable={false}
          decoding="sync"
          onLoad={() => setReady(true)}
        />
        {/* Without the glass, a streak of light sweeps across the hoop, cut to
            its shape by the logo itself. */}
        <span
          className="app-intro-shine"
          style={{ WebkitMaskImage: `url("${SwishMark}")`, maskImage: `url("${SwishMark}")` }}
        />
      </div>
    </div>,
    document.body,
  )
}
