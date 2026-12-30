import { useState, type CSSProperties } from "react";
import type { PlayerPerformanceV1Data } from "@/types/socialCards";
import { activeLogoLayout, fitLogoStrip, LOGO_STRIPS, type LogoStripSpec } from "@/lib/logoLayout";
import swishAssistantLogo from "@/assets/Swish Assistant Logo.png";
import { HalloweenPanelWebs } from "./HalloweenCardOverlay";

type PhotoOverlayData = PlayerPerformanceV1Data & {
  background_photo_url?: string;
  league_name?: string;
  league_logo_url?: string;
  sponsor_logo_urls?: string[];
};

type Props = {
  data: PlayerPerformanceV1Data;
  reel?: boolean;
  /** Seasonal: faint white cobwebs in the stats panel's corners. */
  halloween?: boolean;
  /**
   * "contain" (the default) shows the whole photo over a blurred copy, and
   * zoom/position adjust it. "cover" fills the canvas edge to edge, cropping
   * a little above centre so heads stay in; zoom/position are ignored.
   */
  fit?: "contain" | "cover";
  /**
   * Archive look: monochrome photo and gold accents, a gold band across the top with
   * HISTORIC PERFORMANCE and the date, and the year in gold sitting on the panel.
   */
  historic?: boolean;
};

const ORANGE = "#f58220";
const GOLD = "#d6b25e";
// Grayscale with a touch of warmth so the photo reads as archive, not broken.
// Exports bake the same look into the photo (see bakeArchivePhoto), since html2canvas skips CSS filters.
const HISTORIC_PHOTO_FILTER = "grayscale(1) sepia(.16) contrast(1.08) brightness(.94)";

/** "10 NOVEMBER 2018": the game's full date, shown after the competition in the footer. */
function formatLongDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  // matchtime is UK wall-clock stored as UTC, so read it back in UTC.
  return date
    .toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .toUpperCase();
}

// The banner's face comes from the poster set the canvas card styles load (ensureFonts); the
// export waits for it, and an on-screen preview that beats it falls back and redraws later.
const BANNER_FONT = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';

function fontLoaded(font: string): boolean {
  try {
    return document.fonts.check(font);
  } catch {
    return false;
  }
}

const statLabelStyle: CSSProperties = {
  color: "rgba(255,255,255,.48)",
  fontFamily: "Arial, sans-serif",
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: "0.1em",
  lineHeight: 1,
  textTransform: "uppercase",
};

const statValueStyle: CSSProperties = {
  color: "#fff",
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSize: 29,
  fontWeight: 900,
  letterSpacing: 0,
  lineHeight: 1,
};

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ minWidth: 0, textAlign: "center" }}>
      <div style={statValueStyle}>{value}</div>
      <div style={{ ...statLabelStyle, marginTop: 7 }}>{label}</div>
    </div>
  );
}

let textMeasureCanvas: HTMLCanvasElement | null = null;

function measureTextWidth(
  text: string,
  fontSize: number,
  fontWeight: number,
  letterSpacing = 0,
  fontFamily = "Arial, Helvetica, sans-serif",
): number {
  const spacingWidth = Math.max(0, text.length - 1) * letterSpacing;
  if (typeof document === "undefined") return text.length * fontSize * 0.7 + spacingWidth;
  textMeasureCanvas ||= document.createElement("canvas");
  const context = textMeasureCanvas.getContext("2d");
  if (!context) return text.length * fontSize * 0.7 + spacingWidth;
  context.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  return context.measureText(text).width + spacingWidth;
}

// The historic banner is a thin strip like a broadcast ticker: HISTORIC PERFORMANCE repeated
// edge to edge, a dot between each, the gaps shared out evenly. Drawn as one image so the
// words are centred on their cap height; html2canvas would set live text a few px low.
const BANNER_HEIGHT = 58;
const BANNER_SIDE_PADDING = 28;
const BANNER_FONT_SIZE = 28;
const BANNER_TRACKING = BANNER_FONT_SIZE * 0.08;
const BANNER_TEXT = "HISTORIC PERFORMANCE";
const BANNER_MIN_GAP = 26; // each side of a dot
const BANNER_DOT_RADIUS = 3.5;
const BANNER_INK = "#16130d";

const bannerImages = new Map<number, string>();
function bannerStripImage(width = 1080): string | null {
  const cached = bannerImages.get(width);
  if (cached) return cached;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = BANNER_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = `700 ${BANNER_FONT_SIZE}px ${BANNER_FONT}`;
  ctx.font = font;
  const chars = [...BANNER_TEXT];
  const advances = chars.map((ch) => ctx.measureText(ch).width);
  const textWidth = advances.reduce((sum, w) => sum + w, 0) + BANNER_TRACKING * (chars.length - 1);
  const capHeight = ctx.measureText("H").actualBoundingBoxAscent;

  // As many whole copies as fit with at least the minimum gap round each dot, then share out the slack.
  const room = width - BANNER_SIDE_PADDING * 2;
  const dotSpan = BANNER_DOT_RADIUS * 2;
  let count = 1;
  while ((count + 1) * textWidth + count * (dotSpan + BANNER_MIN_GAP * 2) <= room) count += 1;
  const gap = count > 1 ? (room - count * textWidth - (count - 1) * dotSpan) / (2 * (count - 1)) : 0;

  ctx.fillStyle = GOLD;
  ctx.fillRect(0, 0, width, BANNER_HEIGHT);
  const mid = BANNER_HEIGHT / 2;
  const baseline = mid + capHeight / 2;
  let x = count > 1 ? BANNER_SIDE_PADDING : (width - textWidth) / 2;
  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = BANNER_INK;
      ctx.beginPath();
      ctx.arc(x + gap + BANNER_DOT_RADIUS, mid, BANNER_DOT_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      x += gap * 2 + dotSpan;
    }
    ctx.fillStyle = BANNER_INK;
    chars.forEach((ch, k) => {
      ctx.fillText(ch, x, baseline);
      x += advances[k] + BANNER_TRACKING;
    });
    x -= BANNER_TRACKING;
  }
  const src = canvas.toDataURL("image/png");
  if (fontLoaded(font)) bannerImages.set(width, src);
  return src;
}

function truncateTextToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontWeight: number,
  letterSpacing = 0,
): string {
  if (measureTextWidth(text, fontSize, fontWeight, letterSpacing) <= maxWidth) return text;

  const ellipsis = "…";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const midpoint = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, midpoint).trimEnd()}${ellipsis}`;
    if (measureTextWidth(candidate, fontSize, fontWeight, letterSpacing) <= maxWidth) low = midpoint;
    else high = midpoint - 1;
  }
  return `${text.slice(0, low).trimEnd()}${ellipsis}`;
}

function fitPlayerName(name: string): { fontSize: number; text: string } {
  const text = name.toUpperCase();
  const maxWidth = 470;
  for (let fontSize = 39; fontSize >= 20; fontSize -= 1) {
    if (measureTextWidth(text, fontSize, 900) <= maxWidth) return { fontSize, text };
  }
  return { fontSize: 20, text: truncateTextToWidth(text, maxWidth, 20, 900) };
}

function StatsThreadMark() {
  return (
    <svg
      aria-label="StatsThread"
      role="img"
      viewBox="0 0 100 100"
      style={{ display: "block", height: "100%", width: "100%" }}
    >
      <g fill="none" stroke="#62D4E8" strokeWidth="2.4" opacity=".65">
        <path d="M50 16 L20 38 L20 70 L50 88 L80 70 L80 38 Z" />
        <path d="M50 16 L50 52 M20 38 L50 52 M80 38 L50 52 M20 70 L50 52 M80 70 L50 52 M50 88 L50 52" />
        <path d="M20 38 L80 38 M20 70 L80 70 M50 16 L20 70 M50 16 L80 70 M50 88 L20 38 M50 88 L80 38" />
      </g>
      <g fill="#62D4E8">
        <circle cx="50" cy="16" r="6" />
        <circle cx="20" cy="38" r="6" />
        <circle cx="80" cy="38" r="6" />
        <circle cx="20" cy="70" r="6" />
        <circle cx="80" cy="70" r="6" />
        <circle cx="50" cy="88" r="6" />
        <circle cx="50" cy="52" r="7" />
      </g>
    </svg>
  );
}

function LogoRow({ data }: { data: PhotoOverlayData }) {
  const logos: Array<{ src?: string; alt: string; kind: string }> = [
    { src: swishAssistantLogo, alt: "Swish Assistant", kind: "brand" },
    { alt: "StatsThread", kind: "stats-thread" },
    { src: data.home_logo_url, alt: data.team_name, kind: "team" },
    { src: data.league_logo_url, alt: data.league_name || "Competition", kind: "league" },
    ...(data.sponsor_logo_urls || [])
      .filter(Boolean)
      .map((src, index) => ({ src, alt: `Sponsor ${index + 1}`, kind: "sponsor" })),
  ].filter((logo) => logo.kind === "stats-thread" || Boolean(logo.src));
  const totalLogoCount = logos.length;
  const logoGap = totalLogoCount <= 4 ? 52 : totalLogoCount <= 6 ? 32 : 20;
  const logoMaxWidth = totalLogoCount <= 4 ? 150 : totalLogoCount <= 6 ? 120 : 94;
  const logoHeight = totalLogoCount <= 4 ? 68 : totalLogoCount <= 6 ? 58 : 50;
  // Width ÷ height of each loaded logo, so they can share one visual size.
  const [aspects, setAspects] = useState<Record<string, number>>({});

  /** Same area for every logo: a tall crest grows, a wide wordmark shrinks. */
  const boxFor = (src: string | undefined, base: number) => {
    const aspect = src ? aspects[src] : undefined;
    if (!aspect) return { height: base, width: undefined as number | undefined };
    let height = Math.min(base * 1.22, base / Math.sqrt(aspect));
    let width = height * aspect;
    if (width > logoMaxWidth) {
      width = logoMaxWidth;
      height = width / aspect;
    }
    return { height: Math.round(height), width: Math.round(width) };
  };

  return (
    <div
      data-testid="photo-overlay-logo-row"
      style={{
        alignItems: "center",
        display: "flex",
        gap: logoGap,
        height: 72,
        justifyContent: "center",
        padding: "0 16px",
        width: "100%",
      }}
    >
      {logos.map((logo, index) => {
        const base = logo.kind === "sponsor" ? Math.max(40, logoHeight - 6) : logoHeight;
        const box = boxFor(logo.src, base);
        return (
          <div
            key={`${logo.src}-${index}`}
            style={{
              alignItems: "center",
              display: "flex",
              flex: "none",
              height: logo.kind === "stats-thread" ? logoHeight : box.height,
              justifyContent: "center",
              maxWidth: logo.kind === "sponsor" ? logoMaxWidth - 4 : logoMaxWidth,
              minWidth: 0,
              width: box.width,
            }}
          >
            {logo.kind === "stats-thread" ? (
              <StatsThreadMark />
            ) : (
              <img
                src={logo.src}
                alt={logo.alt}
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  const src = logo.src;
                  if (!src || !naturalWidth || !naturalHeight) return;
                  const aspect = naturalWidth / naturalHeight;
                  setAspects((current) => (current[src] === aspect ? current : { ...current, [src]: aspect }));
                }}
                style={{ display: "block", height: "100%", maxWidth: "100%", objectFit: "contain", width: "auto" }}
                data-testid={`img-overlay-logo-${index}`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The added logos on their own, one line, sized to their shapes. */
function LogoStrip({ urls, spec }: { urls: string[]; spec: LogoStripSpec }) {
  // Width ÷ height of each logo; null once one has failed to load, so it leaves no hole.
  const [aspects, setAspects] = useState<Record<string, number | null>>({});
  const shown = urls.filter((url) => aspects[url] !== null);
  const { boxes, gap } = fitLogoStrip(shown.map((url) => aspects[url] ?? 1.5), spec);
  const setAspect = (url: string, aspect: number | null) =>
    setAspects((current) => (current[url] === aspect ? current : { ...current, [url]: aspect }));

  return (
    <div
      data-testid="photo-overlay-logo-strip"
      style={{ alignItems: "center", display: "flex", gap, height: spec.height, justifyContent: "center", width: "100%" }}
    >
      {shown.map((url, index) => (
        <img
          key={`${index}-${url}`}
          src={url}
          alt={`Sponsor ${index + 1}`}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setAspect(url, naturalWidth && naturalHeight ? naturalWidth / naturalHeight : null);
          }}
          onError={() => setAspect(url, null)}
          style={{ display: "block", flex: "none", height: boxes[index].height, maxWidth: "none", width: boxes[index].width }}
        />
      ))}
    </div>
  );
}

/**
 * Share-ready, photographic performance card. The fixed canvas is intentional:
 * social-tools captures each variant at its native export dimensions.
 */
export function PhotoOverlayPlayerPerformanceCardV1({ data, reel = false, halloween = false, fit = "contain", historic = false }: Props) {
  const accent = historic ? GOLD : ORANGE;
  const photoFilter = historic ? HISTORIC_PHOTO_FILTER : undefined;
  const bannerImage = historic ? bannerStripImage() : null;
  const gameDate = historic ? formatLongDate(data.game_date) : "";
  const panelLabel = historic ? "HISTORIC PERFORMANCE" : "TRENDING PERFORMANCE";
  const overlayData = data as PhotoOverlayData;
  const photo = overlayData.background_photo_url || overlayData.photo_url;
  const won = Boolean(data.didWin);
  const photoZoom = Math.max(0.6, Math.min(2.5, Number(data.photo_zoom ?? 1)));
  const photoPositionX = Math.max(0, Math.min(100, Number(data.photo_position_x ?? 50)));
  const photoPositionY = Math.max(0, Math.min(100, Number(data.photo_position_y ?? data.photo_focus_y ?? 50)));
  const translateX = (photoPositionX - 50) * 0.7;
  const translateY = (photoPositionY - 50) * 0.7;
  const hasScore = data.home_score > 0 || data.away_score > 0;
  const scoreText = hasScore ? `${data.home_score} — ${data.away_score} ${won ? "WIN" : "LOSS"}` : "";
  const nameFit = fitPlayerName(data.player_name);
  const scoreWidth = hasScore ? Math.ceil(measureTextWidth(scoreText, 15, 800)) : 0;
  const matchupWidth = 644 - (hasScore ? scoreWidth + 14 : 0);
  const vsWidth = Math.ceil(measureTextWidth("vs", 16, 400)) + 16;
  const matchupLabelWidth = Math.max(0, matchupWidth - vsWidth);
  const teamWidth = Math.floor(matchupLabelWidth * 0.46);
  const opponentWidth = matchupLabelWidth - teamWidth;
  const teamName = truncateTextToWidth(data.team_name, teamWidth, 16, 700);
  const opponentName = truncateTextToWidth(data.opponent_name, opponentWidth, 16, 400);
  // Historic cards add the game's date after the competition; only the competition shortens.
  const dateSuffix = gameDate ? `  ·  ${gameDate}` : "";
  const leagueLabel = `${truncateTextToWidth(
    overlayData.league_name?.trim().toUpperCase() || "COMPETITION",
    820 - (dateSuffix ? Math.ceil(measureTextWidth(dateSuffix, 14, 700, 1.4)) : 0),
    14,
    700,
    1.4,
  )}${dateSuffix}`;
  // The reel cover keeps the same visual system, but gives the image more
  // breathing room and moves every decision-critical element into the center
  // safe area used by social apps when they crop previews.
  const canvasHeight = reel ? 1920 : 1350;
  const layout = activeLogoLayout(data);
  const logoUrls = (data.sponsor_logo_urls || []).filter(Boolean);
  // With the standard logo row gone the panel can sit lower, unless the added logos take its place.
  const postPanelBottom = layout === "all" ? 226 : layout === "bottom" ? 222 : 88;
  const panelBottom = reel ? 450 : postPanelBottom;
  const panelHeight = (layout !== "all" ? 324 : reel ? 390 : 350) + (layout === "inside" ? 136 : 0);
  const panelLeft = reel ? 80 : 190;
  const panelWidth = reel ? 920 : 700;
  const logoLeft = reel ? 70 : 90;
  const logoWidth = reel ? 940 : 900;
  // The standard row keeps its own place on a reel; the other layouts stay close under the panel.
  const footerBottom = reel ? (layout === "all" ? 92 : panelBottom - postPanelBottom + 28) : 28;
  const pct = (y: number) => `${((y / canvasHeight) * 100).toFixed(2)}%`;
  const aboveTop = canvasHeight - panelBottom - panelHeight - 28 - LOGO_STRIPS.above.height;
  // Clear of the historic banner, and of the app's own buttons on a reel.
  const topStripTop = reel ? 270 : historic ? BANNER_HEIGHT + 36 : 44;
  const topShadeHeight = topStripTop + 316;

  return (
    <div
      data-testid="card-player-performance-photo-overlay-v1"
      style={{
        background: "#242321",
        color: "#fff",
        fontFamily: "Arial, sans-serif",
        height: canvasHeight,
        overflow: "hidden",
        position: "relative",
        width: 1080,
      }}
    >
      {photo ? (
        <>
          <img
            src={photo}
            alt=""
            aria-hidden="true"
            style={{
              filter: photoFilter ? `blur(28px) ${photoFilter}` : "blur(28px)",
              height: "calc(100% + 64px)",
              inset: -32,
              objectFit: "cover",
              objectPosition: "center",
              opacity: 0.72,
              position: "absolute",
              transform: "scale(1.06)",
              width: "calc(100% + 64px)",
            }}
          />
          <img
            src={photo}
            alt={data.player_name}
            data-testid="img-overlay-player-photo"
            aria-hidden="true"
            style={{
              height: 1,
              opacity: 0,
              position: "absolute",
              width: 1,
            }}
          />
          <div
            role="img"
            aria-label={data.player_name}
            data-testid="photo-overlay-player-layer"
            style={{
              backgroundImage: `url("${photo}")`,
              backgroundRepeat: "no-repeat",
              filter: photoFilter,
              inset: 0,
              position: "absolute",
              ...(fit === "cover"
                ? { backgroundPosition: "50% 40%", backgroundSize: "cover" }
                : {
                    backgroundPosition: "center",
                    backgroundSize: "contain",
                    transform: `translate(${translateX}%, ${translateY}%) scale(${photoZoom})`,
                    transformOrigin: "center",
                  }),
            }}
          />
        </>
      ) : (
        <div
          style={{
            background: "linear-gradient(145deg,#34302a,#171717)",
            height: "100%",
            width: "100%",
          }}
        />
      )}

      <div
        style={{
          background:
            layout === "above"
              ? `linear-gradient(180deg, rgba(8,8,8,0) ${pct(aboveTop - 281)}, rgba(8,8,8,.5) ${pct(aboveTop - 106)}, rgba(8,8,8,.93) ${pct(aboveTop + 16)}, #090909 100%)`
              : "linear-gradient(180deg, rgba(11,11,11,0) 32%, rgba(10,10,10,.20) 51%, rgba(8,8,8,.94) 91%, #090909 100%)",
          inset: 0,
          position: "absolute",
        }}
      />
      {layout === "top" && (
        <div
          style={{
            background: `linear-gradient(180deg, rgba(6,6,6,.96) 0%, rgba(6,6,6,.92) ${(((topStripTop + 129) / topShadeHeight) * 100).toFixed(2)}%, rgba(6,6,6,0) 100%)`,
            height: topShadeHeight,
            left: 0,
            position: "absolute",
            top: 0,
            width: 1080,
            // Over the seasonal layers (zIndex 6), so no snow shows through the logos.
            zIndex: 7,
          }}
        />
      )}
      {historic ? (
        bannerImage && (
          <img
            src={bannerImage}
            alt="Historic performance"
            data-testid="photo-overlay-historic-banner"
            style={{ display: "block", height: BANNER_HEIGHT, left: 0, position: "absolute", top: reel ? 150 : 0, width: 1080, ...(layout === "top" ? { zIndex: 7 } : {}) }}
          />
        )
      ) : layout === "top" ? null : (
        <>
          <div
            style={{
              color: ORANGE,
              fontFamily: "Arial Black, Arial, sans-serif",
              fontSize: 18,
              left: 62,
              letterSpacing: ".2em",
              position: "absolute",
              textTransform: "uppercase",
              top: 58,
            }}
          >
            SWISH ASSISTANT
          </div>
          <div
            style={{
              background: accent,
              height: 4,
              left: 62,
              position: "absolute",
              top: 91,
              width: 92,
            }}
          />
        </>
      )}

      <section
        data-testid="photo-overlay-performance-panel"
        style={{
          background: historic ? "rgba(16,15,13,.96)" : "rgba(15,15,15,.96)",
          border: historic ? `1px solid ${GOLD}` : "1px solid rgba(255,255,255,.13)",
          borderRadius: 18,
          bottom: panelBottom,
          boxSizing: "border-box",
          boxShadow: "0 24px 70px rgba(0,0,0,.4)",
          height: panelHeight,
          left: panelLeft,
          overflow: "hidden",
          padding: layout === "inside" ? "20px 28px 24px" : "26px 28px 24px",
          position: "absolute",
          width: panelWidth,
          // Its own stacking context, so the Halloween webs can sit behind the text but above the fill.
          ...(halloween ? { zIndex: 1 } : {}),
        }}
      >
        {halloween && <HalloweenPanelWebs width={panelWidth} height={panelHeight} />}
        {layout === "inside" && (
          <div style={{ borderBottom: "1px solid rgba(255,255,255,.13)", margin: "0 0 20px", paddingBottom: 18 }}>
            <LogoStrip urls={logoUrls} spec={{ ...LOGO_STRIPS.inside, width: panelWidth - 58 }} />
          </div>
        )}
        <div
          style={{
            alignItems: "end",
            display: "grid",
            gap: 18,
            gridTemplateColumns: "minmax(0, 1fr) 150px",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ ...statLabelStyle, color: accent, fontSize: 13, letterSpacing: ".14em" }}>
              {panelLabel}
            </div>
            <div
              data-testid="text-overlay-player-name"
              style={{
                fontFamily: "Arial, Helvetica, sans-serif",
                fontSize: nameFit.fontSize,
                fontWeight: 900,
                letterSpacing: 0,
                lineHeight: 1.08,
                marginTop: 9,
                width: "100%",
                whiteSpace: "nowrap",
              }}
            >
              {nameFit.text}
            </div>
          </div>
          <div
            style={{
              alignItems: "baseline",
              color: accent,
              display: "flex",
              fontFamily: "Arial, Helvetica, sans-serif",
              fontWeight: 900,
              gap: 7,
              justifyContent: "flex-end",
              letterSpacing: 0,
              textAlign: "right",
              transform: "translateY(-10px)",
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ fontSize: 46, lineHeight: .86 }}>{data.minutes}</span>
            <span style={{ fontSize: 19, lineHeight: 1 }}>MIN</span>
          </div>
        </div>

        <div
          style={{
            alignItems: "center",
            display: "grid",
            gap: 14,
            gridTemplateColumns: "minmax(0, 1fr) auto",
            marginTop: 14,
          }}
        >
          <div
            style={{
              alignItems: "center",
              display: "flex",
              fontFamily: "Arial, Helvetica, sans-serif",
              fontSize: 16,
              minWidth: 0,
            }}
          >
            <span
              style={{
                color: "#fff",
                fontWeight: 700,
                whiteSpace: "nowrap",
              }}
            >
              {teamName}
            </span>
            <span style={{ color: "rgba(255,255,255,.38)", flex: "0 0 auto", margin: "0 8px" }}>vs</span>
            <span
              style={{
                color: "rgba(255,255,255,.62)",
                flex: "1 1 auto",
                minWidth: 0,
                whiteSpace: "nowrap",
              }}
            >
              {opponentName}
            </span>
          </div>
          {hasScore && (
            <span style={{ color: won ? "#8ddc74" : "#ff786b", fontSize: 15, fontWeight: 800, whiteSpace: "nowrap" }}>
              {scoreText}
            </span>
          )}
        </div>

        <div style={{ background: "rgba(255,255,255,.13)", height: 1, margin: "20px 0 19px", width: "100%" }} />
        <div style={{ display: "grid", gap: "20px 12px", gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>
          <Stat label="PTS" value={data.points} />
          <Stat label="REB" value={data.rebounds} />
          <Stat label="AST" value={data.assists} />
          <Stat label="STL" value={data.steals} />
          <Stat label="BLK" value={data.blocks} />
          <Stat label="FG" value={data.fg} />
          <Stat label="3PT" value={data.three_pt} />
          <Stat label="FT" value={data.ft} />
          <Stat label="TS%" value={data.ts_percent} />
          <Stat label="+/-" value={data.plus_minus} />
        </div>
      </section>

      {(layout === "above" || layout === "top") && (
        <div
          style={{
            left: (1080 - LOGO_STRIPS[layout].width) / 2,
            position: "absolute",
            top: layout === "above" ? aboveTop : topStripTop,
            width: LOGO_STRIPS[layout].width,
            // Over the seasonal layers too.
            zIndex: 7,
          }}
        >
          <LogoStrip urls={logoUrls} spec={LOGO_STRIPS[layout]} />
        </div>
      )}

      <div style={{ bottom: footerBottom, left: logoLeft, position: "absolute", width: logoWidth }}>
        {layout === "all" && <LogoRow data={overlayData} />}
        {layout === "bottom" && (
          <div style={{ marginBottom: 20 }}>
            <LogoStrip urls={logoUrls} spec={LOGO_STRIPS.bottom} />
          </div>
        )}
        <div
          style={{
            color: "rgba(255,255,255,.48)",
            fontFamily: "Arial, Helvetica, sans-serif",
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: ".1em",
            lineHeight: 1.45,
            marginTop: 7,
            minHeight: 22,
            padding: "0 16px 2px",
            textAlign: "center",
            whiteSpace: "nowrap",
          }}
        >
          {leagueLabel}
        </div>
      </div>
    </div>
  );
}

export default PhotoOverlayPlayerPerformanceCardV1;