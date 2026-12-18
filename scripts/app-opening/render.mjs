/*
 * Draws the app opening's liquid glass (liquid-glass.ts) into the two videos
 * AppIntro.tsx plays, one per theme. Run after changing the glass or the logo:
 *
 *   node scripts/app-opening/render.mjs
 *
 * Needs ffmpeg and Google Chrome. TILES must match GLASS_TILES in AppIntro.tsx.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { build } from "esbuild"
import { chromium } from "playwright"

const here = import.meta.dirname
const root = path.join(here, "../..")
const out = path.join(root, "client/src/assets")
const FPS = 60
const PX = 1280
const TILES = 2
const THEMES = { light: [1, 1, 1], dark: [0, 0, 0] }

const bundle = await build({ entryPoints: [path.join(here, "liquid-glass.ts")], bundle: true, write: false, format: "iife", globalName: "Glass" })
const logo = `data:image/png;base64,${readFileSync(path.join(out, "swish-mark-512.png")).toString("base64")}`
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--force-color-profile=srgb"] })
const page = await browser.newPage()
await page.addScriptTag({ content: bundle.outputFiles[0].text })

for (const [theme, bg] of Object.entries(THEMES)) {
  const dir = mkdtempSync(path.join(tmpdir(), "opening-"))
  const frames = await page.evaluate(async ({ logo, PX, TILES, bg, FPS }) => {
    const img = new Image()
    img.src = logo
    await img.decode()
    const canvas = document.createElement("canvas")
    const draw = Glass.glassOver(canvas, img, PX, TILES, bg)
    // The glass's soft shadow reaches a long way: fade it into the plain
    // backdrop before the video's edge, or the edge shows as a faint square.
    const out = document.createElement("canvas")
    out.width = out.height = PX
    const ctx = out.getContext("2d")
    const rgb = bg.map((c) => c * 255).join(",")
    const fade = ctx.createRadialGradient(PX / 2, PX / 2, PX * 0.36, PX / 2, PX / 2, PX * 0.49)
    fade.addColorStop(0, `rgba(${rgb},0)`)
    fade.addColorStop(1, `rgba(${rgb},1)`)
    window.frame = (t) => {
      draw(t)
      ctx.globalCompositeOperation = "copy"
      ctx.drawImage(canvas, 0, 0)
      ctx.globalCompositeOperation = "source-over"
      ctx.fillStyle = fade
      ctx.fillRect(0, 0, PX, PX)
      return out.toDataURL("image/png")
    }
    return Math.ceil(Glass.END * FPS) + 1
  }, { logo, PX, TILES, bg, FPS })
  for (let i = 0; i < frames; i++) {
    const png = await page.evaluate((t) => window.frame(t), i / FPS)
    writeFileSync(path.join(dir, `${String(i).padStart(4, "0")}.png`), Buffer.from(png.split(",")[1], "base64"))
  }
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(dir, "%04d.png"),
    "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709",
    "-c:v", "libx264", "-preset", "veryslow", "-crf", "15", "-profile:v", "high", "-bf", "0",
    "-movflags", "+faststart", "-an", path.join(out, `app-opening-${theme}.mp4`),
  ])
  rmSync(dir, { recursive: true })
  console.log(theme, frames, "frames")
}
await browser.close()
