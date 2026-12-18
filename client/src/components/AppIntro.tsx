import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import SwishMark from "@/assets/swish-mark-512.png"
import GlassDark from "@/assets/app-opening-dark.mp4"
import GlassLight from "@/assets/app-opening-light.mp4"
import { isNativeApp } from "@/lib/nativeApp"

/**
 * The app's opening: the hoop sits where the iOS launch screen left it, a drop
 * of liquid glass forms over it, bends it and lets go, then it flies up and
 * becomes the home page's header logo (or the sign-in screen's logo when nobody
 * is signed in). Where the glass can't play (Low Power Mode may refuse), a
 * glimmer of light runs across the hoop instead.
 *
 * Nothing here waits on the page, which is busy loading underneath: the glass
 * is a short video (drawn once by scripts/app-opening/render.mjs), and the
 * flight is one animation laid down as the glass starts (it holds still, then
 * goes), so the phone plays both by itself.
 * The hoop leaves as the glass lets go of it, so the two read as one move.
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
// The flight, in ms, and its pace: eases off the spot, glides, settles into the logo.
const FLIGHT_MS = 860
const FLIGHT_EASE = "cubic-bezier(0.6, 0, 0.12, 1)"
// The hoop sets off as the glass starts to let go.
const TAKE_OFF_MS = 1360
// Mirrors scripts/app-opening: the video is this many glass tiles across, and a tile this many hoops.
const GLASS_TILES = 2
const GLASS_TILE = 1.45
// A video that hasn't started by now isn't going to.
const GLASS_WAIT_MS = 900
const GLIMMER_MS = 1000

type Phase = "mark" | "glass" | "shine" | "done"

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

/** Holds still until `wait`, then runs `from` → `to` between the two points of the flight (0–1). */
function holdThen(from: Keyframe, to: Keyframe, wait: number, start = 0, stop = 1, easing = FLIGHT_EASE): Keyframe[] {
  const total = wait + FLIGHT_MS
  return [
    { ...from, offset: 0, easing: "linear" },
    { ...from, offset: (wait + FLIGHT_MS * start) / total, easing },
    { ...to, offset: (wait + FLIGHT_MS * stop) / total, easing: "linear" },
    { ...to, offset: 1 },
  ]
}

export default function AppIntro() {
  const [phase, setPhase] = useState<Phase>("mark")
  // The hoop image has loaded: until then the backdrop stays clear, so the
  // launch screen's hoop (behind the page, see AppViewController.swift) shows
  // through and there's never a frame without a hoop.
  const [ready, setReady] = useState(false)
  const bgRef = useRef<HTMLDivElement>(null)
  const markRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const glassRef = useRef<HTMLVideoElement>(null)
  const size = useRef(launchMarkSize()).current
  const speed = useRef(previewSpeed()).current
  const glassSize = size * GLASS_TILE * GLASS_TILES
  const glassSrc = useRef(document.documentElement.classList.contains("dark") ? GlassDark : GlassLight).current

  useEffect(() => {
    if (imgRef.current?.complete) setReady(true)
  }, [])
  // Our hoop is drawn and covers the page, so the page can have its background
  // back and draw itself underneath, ready for when the backdrop fades.
  useEffect(() => {
    if (!ready) return
    document.documentElement.classList.remove("app-booting")
    document.documentElement.classList.add("app-intro-covered")
  }, [ready])

  useEffect(() => {
    played = true
    const root = document.documentElement
    root.classList.add("app-intro-open")
    root.style.setProperty("--intro-speed", String(speed))
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const timers: number[] = []
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms * speed))
    const animations: Animation[] = []
    let finished = false
    let cancelled = false

    const finish = () => {
      if (finished || cancelled) return
      finished = true
      // One frame: the real logo shows where the hoop has landed, and the hoop goes.
      root.classList.remove("app-intro-open", "app-intro-covered", "app-booting")
      root.style.removeProperty("--intro-speed")
      setPhase("done")
    }

    const animate = (el: Element | null, frames: Keyframe[], duration: number) => {
      const a = el?.animate(frames, { duration: duration * speed, fill: "both" })
      if (a) animations.push(a)
      return a
    }

    /** Where the hoop goes, from where it sits. Without a logo to land on it shrinks away. */
    const flightPath = (): { to: string; lands: boolean } => {
      const target = findTarget()
      if (!target) return { to: "translate(0px, 0px) scale(0.6)", lands: false }
      const b = target.getBoundingClientRect()
      // The hoop is centred on the screen until it flies.
      const dx = b.left + b.width / 2 - window.innerWidth / 2
      const dy = b.top + b.height / 2 - window.innerHeight / 2
      return { to: `translate(${dx}px, ${dy}px) scale(${b.height / size})`, lands: true }
    }

    /** Lays down the whole flight now, to set off `wait` ms from now. */
    const schedule = (wait: number) => {
      const mark = markRef.current
      if (!mark) return finish()
      const total = wait + FLIGHT_MS
      let path = flightPath()
      const frames = () => holdThen({ transform: "translate(0px, 0px) scale(1)" }, { transform: path.to }, wait)
      const flight = animate(mark, frames(), total)
      const fade = animate(
        imgRef.current,
        holdThen({ opacity: 1 }, { opacity: path.lands ? 1 : 0 }, wait, 0.2, 0.8, "ease-out"),
        total,
      )
      animate(bgRef.current, holdThen({ opacity: 1 }, { opacity: 0 }, wait, 0.3, 0.85, "ease-in-out"), total)
      // Just before it sets off, aim again: the page may have moved its logo, or only now drawn it.
      at(Math.max(0, wait - 120), () => {
        const now = flightPath()
        if (now.to === path.to) return
        path = now
        ;(flight?.effect as KeyframeEffect | undefined)?.setKeyframes(frames())
        ;(fade?.effect as KeyframeEffect | undefined)?.setKeyframes(
          holdThen({ opacity: 1 }, { opacity: path.lands ? 1 : 0 }, wait, 0.2, 0.8, "ease-out"),
        )
      })
      flight?.finished.then(finish, () => {})
      at(total + 400, finish) // only a safety net
    }

    /** Plays the glass; true once it is moving. */
    const startGlass = () =>
      new Promise<boolean>((resolve) => {
        const video = glassRef.current
        if (!video) return resolve(false)
        video.playbackRate = 1 / speed
        video.addEventListener("playing", () => resolve(true), { once: true })
        video.addEventListener("error", () => resolve(false), { once: true })
        timers.push(window.setTimeout(() => resolve(false), GLASS_WAIT_MS))
        video.play().catch(() => resolve(false))
      })

    const run = async () => {
      try {
        await imgRef.current?.decode()
      } catch {
        // Not loaded: the glimmer needs nothing from it.
      }
      const playing = await startGlass()
      if (cancelled) return
      const video = glassRef.current
      if (!playing || !video) {
        video?.pause()
        setPhase("shine")
        return schedule(GLIMMER_MS)
      }
      setPhase("glass")
      const takeOff = Math.max(0, TAKE_OFF_MS - video.currentTime * 1000)
      schedule(takeOff)
      // The video opens and closes on the bare hoop, so it can come and go unseen. It
      // has its own backdrop, so it has to be gone before the page shows through.
      const total = takeOff + FLIGHT_MS
      animate(
        video,
        [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 70 / total },
          { opacity: 1, offset: (takeOff + FLIGHT_MS * 0.1) / total },
          { opacity: 0, offset: (takeOff + FLIGHT_MS * 0.32) / total },
          { opacity: 0, offset: 1 },
        ],
        total,
      )
    }

    if (reduced) {
      at(600, () => {
        animate(markRef.current, [{ opacity: 1 }, { opacity: 0 }], 400)
        animate(bgRef.current, [{ opacity: 1 }, { opacity: 0 }], 400)
      })
      at(1000, finish)
    } else {
      void run()
    }
    return () => {
      cancelled = true
      animations.forEach((a) => a.cancel())
      timers.forEach(clearTimeout)
      root.classList.remove("app-intro-open", "app-intro-covered")
      root.style.removeProperty("--intro-speed")
    }
  }, [])

  if (phase === "done") return null

  // Outside #root, which draws itself underneath.
  return createPortal(
    <div
      className={`app-intro app-intro--${phase}${ready ? " app-intro-ready" : ""}`}
      aria-hidden="true"
      data-testid="app-intro"
    >
      <div ref={bgRef} className="app-intro-bg" />
      <div
        ref={markRef}
        className="app-intro-mark"
        style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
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
        <video
          ref={glassRef}
          className="app-intro-glass"
          src={glassSrc}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          style={{ width: glassSize, height: glassSize, margin: -glassSize / 2 }}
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
