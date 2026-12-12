/*
 * Liquid glass over a logo that is already on screen: a droplet forms on it,
 * magnifies it, spreads into a clear tile that bends it into colour at the
 * corners, then lets go and leaves the logo exactly where and how it was.
 *
 * Adapted from 21st.dev's Glass Reveal; shader and spring timeline ported from
 * zanwei/glass-icon-reveal (MIT): https://github.com/zanwei/glass-icon-reveal
 * Changed for the app's opening (components/AppIntro.tsx): the logo is there
 * before the glass and shows around it, keeps its own colours and framing, and
 * the timeline is shorter and plays once. One WebGL2 pass, no dependencies.
 */

/* ------------------------------------------------------------------ *
 * Look
 * ------------------------------------------------------------------ */
const LIGHT = {
  opticalDepth: 1.1, // how far the slab stands above the logo: how hard the rim bends it
  dispersion: 1.7, // colour split of what the rim draws in
  colorBleed: 1.25,
  bevelWidth: 0.14,
  corner: 4.8, // superellipse exponent: 2 is a circle, ~5 an app icon
  cornerPull: 2.1,
  cornerWidth: 2.2,
  cornerFocus: 0.58,
  edgeSmear: 2.85,
  tilt: 0.35,
  halo: 0,
  shadow: 1,
  ripple: 1,
  startZoom: 2.2, // how far the young droplet magnifies the logo
  drift: 0.12,
}
type Look = typeof LIGHT

const DARK: Look = {
  ...LIGHT,
  opticalDepth: 0.75, dispersion: 0.9, colorBleed: 0.45, bevelWidth: 0.22, corner: 5,
  cornerPull: 1.4, cornerWidth: 1.2, cornerFocus: 0.4, edgeSmear: 1.2, tilt: 0,
  halo: 1, shadow: 0, ripple: 0.5, startZoom: 2, drift: 0.05,
}

const TILE = 1.45 // tile size, relative to the logo image
const START_SIZE = 0.16 // the droplet when it appears, relative to the tile
const RESPONSE = 0.42 // the droplet's spring, seconds
const GLIDE = 1.5 // the logo eases out of the magnification over this long
const HOLD = 1.3 // when the glass starts to let go
const END = HOLD + 0.55 // nothing left of the glass

/* ------------------------------------------------------------------ *
 * Logo → texture + signed distance field
 * ------------------------------------------------------------------ */
const TEX = 512
const BOX = 1 // the picture fills the texture, so it lines up with the <img>

interface LogoData {
  canvas: HTMLCanvasElement
  sdf: Float32Array
}

// Signed distance field from alpha (TinySDF method): + outside, − inside, in texture units.
function readLogo(img: HTMLImageElement): LogoData {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = TEX
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, TEX, TEX)
  const alpha = ctx.getImageData(0, 0, TEX, TEX).data
  const n = TEX * TEX
  const INF = 1e20
  const outer = new Float64Array(n)
  const inner = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    // The artwork's solid parts aren't quite opaque and it has a faint halo;
    // neither is an edge.
    const a = clamp01((alpha[i * 4 + 3] / 255 - 0.12) / 0.76)
    if (a >= 1) inner[i] = INF
    else if (a <= 0) outer[i] = INF
    else {
      const d = 0.5 - a
      outer[i] = d > 0 ? d * d : 0
      inner[i] = d < 0 ? d * d : 0
    }
  }
  const f = new Float64Array(TEX)
  const z = new Float64Array(TEX + 1)
  const v = new Uint16Array(TEX)
  edt(outer, f, v, z, INF)
  edt(inner, f, v, z, INF)
  const sdf = new Float32Array(n)
  for (let i = 0; i < n; i++) sdf[i] = (Math.sqrt(outer[i]) - Math.sqrt(inner[i])) / TEX
  // The distances step slightly from pixel to pixel along a curve, which shows
  // as a jagged edge once the glass magnifies it.
  for (let pass = 0; pass < 3; pass++) {
    soften(sdf, 1)
    soften(sdf, TEX)
  }
  return { canvas, sdf }
}

// One [1 2 1] blur along rows (step 1) or columns (step TEX), in place.
function soften(grid: Float32Array, step: number) {
  const across = step === 1 ? TEX : 1
  for (let line = 0; line < TEX; line++) {
    let i = line * across
    let before = grid[i]
    for (let k = 1; k < TEX - 1; k++) {
      i += step
      const here = grid[i]
      grid[i] = (before + 2 * here + grid[i + step]) / 4
      before = here
    }
  }
}

function edt(grid: Float64Array, f: Float64Array, v: Uint16Array, z: Float64Array, INF: number) {
  for (let x = 0; x < TEX; x++) edt1d(grid, x, TEX, f, v, z, INF)
  for (let y = 0; y < TEX; y++) edt1d(grid, y * TEX, 1, f, v, z, INF)
}

function edt1d(grid: Float64Array, offset: number, stride: number, f: Float64Array, v: Uint16Array, z: Float64Array, INF: number) {
  v[0] = 0
  z[0] = -INF
  z[1] = INF
  f[0] = grid[offset]
  for (let q = 1, k = 0, s = 0; q < TEX; q++) {
    f[q] = grid[offset + q * stride]
    const q2 = q * q
    do {
      const r = v[k]
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2
    } while (s <= z[k] && --k > -1)
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = INF
  }
  for (let q = 0, k = 0; q < TEX; q++) {
    while (z[k + 1] < q) k++
    const r = v[k]
    const qr = q - r
    grid[offset + q * stride] = f[r] + qr * qr
  }
}

/* ------------------------------------------------------------------ *
 * Shader
 * ------------------------------------------------------------------ */
const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 outColor;

uniform vec2 uCenter;      // device px, GL coords
uniform float uTile;       // tile size, device px
uniform sampler2D uSdf;    // signed distance, texture units, + outside
uniform sampler2D uCol;    // premultiplied colour, mipmapped
uniform float uTexSize;
uniform float uBoxFrac;

uniform float uPlateScale; // plate size relative to the tile
uniform float uShapeN;     // superellipse exponent: 2 = circle
uniform float uOptics;     // 1 = full refraction, 0 = flat
uniform float uPlateAlpha; // 1 = glass shown, 0 = bare logo
uniform float uLogoHalf;   // logo half size in plate units (zoom included)
uniform float uBold;       // stroke swell, in logo half-size units
uniform float uBlur;       // edge softness, plate units
uniform float uFrost;      // milky lift inside a young bubble
uniform float uDome;       // lens bulge height
uniform float uDrop;       // 1 while the glass is a round droplet, 0 once it has spread into the tile
uniform float uPinch;      // the face's stretch toward its corners, at the rim
uniform float uTilt;       // extra stretch of the rising diagonal's corners (0–1)
uniform float uRim;
uniform float uHalo;
uniform float uShadow;
uniform float uBareHalf;   // half size of the logo outside the glass, plate units
uniform float uRipR;       // ripple radius, plate sizes
uniform float uRipA;
uniform float uReach;      // the rim band's full width, plate units
uniform float uCornerPull; // how much harder the corners pull than the sides
uniform float uStreak;     // how far a corner smears content along the rim, in band widths
uniform float uWiden;      // how much wider the folding band grows toward the corners
uniform float uSlab;       // how far the slab stands above the logo, plate units
uniform float uEtaSpread;  // index spread across the spectrum (red highest)
uniform float uFocus;      // how far in along the diagonal a corner focuses, plate units
uniform float uFocusK;     // how quickly the view slides back from the focus across the band
uniform float uFocusSplit; // how much further in red meets than violet, plate units
uniform float uRimLine;    // how far across the band the sight line takes to turn in to the focus
uniform float uCornerOn;   // 0 while the glass is round, 1 once it has spread into the tile
uniform float uDissolve;   // 0 → 1 as the glass lets go of the logo
uniform float uGlow;       // colour bleed in the rim, plate units on screen
uniform float uFaceDisp;   // lateral colour across the face
uniform float uVivid;      // chroma lift of the dispersed light

uniform float uDisp;
uniform float uDouble;
uniform float uBevelW;
uniform float uSpec;
uniform float uIconPlate;
uniform float uUseColor;
uniform float uLightScene; // 1 = light backdrop, 0 = dark
uniform float uLightGlass; // the same for what the glass sits on (the plate, when there is one)
uniform float uSheen;      // strength of the light band crossing the face
uniform float uSweep;      // where that band is, plate sizes along its diagonal
uniform float uLightAng;   // how far the rim light has turned, radians

uniform vec3 uBg;
uniform vec3 uPlateCol;
uniform vec3 uLogoCol;

float px; // one device pixel in plate units

vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }

// aa: footprint of one screen pixel at q, plate units.
vec4 logoAt(vec2 q, float blur, float aa) {
  float L = uLogoHalf;
  float k = 0.5 * uBoxFrac / L;
  vec2 uv = vec2(0.5 + q.x * k, 0.5 - q.y * k);
  float d = texture(uSdf, uv).r / k;
  float w = aa + blur;
  float a = 1.0 - smoothstep(-w, w, d - uBold * L);
  vec3 c = uLogoCol;
  if (uUseColor > 0.5) {
    float lod = log2(max(1.0, w * k * uTexSize));
    vec4 c0 = textureLod(uCol, uv, lod);
    vec4 c1 = textureLod(uCol, uv, lod + 3.0);
    vec4 c2 = textureLod(uCol, uv, 6.0);
    c = c2.rgb / max(c2.a, 1e-4);
    c = mix(c, c1.rgb / max(c1.a, 1e-4), smoothstep(0.0, 0.06, c1.a));
    c = mix(c, c0.rgb / max(c0.a, 1e-4), smoothstep(0.02, 0.3, c0.a));
  }
  return vec4(c, a);
}

// The logo as it sits on the page, premultiplied: the picture itself, so it matches the <img>.
vec4 bareAt(vec2 q) {
  vec2 uv = 0.5 + vec2(q.x, -q.y) * 0.5 / uBareHalf;
  return texture(uCol, uv);
}

// Superellipse field. Returns signed distance (plate units, − inside); g = 1 on the rim.
float shape(vec2 p, float scale, float n, out vec2 nOut, out float g, out vec2 dg) {
  vec2 pp = p / scale;
  vec2 a = max(abs(pp), vec2(1e-6));
  g = pow(pow(a.x, n) + pow(a.y, n), 1.0 / n);
  dg = sign(pp) * pow(a, vec2(n - 1.0)) * pow(max(g, 1e-6), 1.0 - n);
  float dgl = max(length(dg), 1e-6);
  nOut = dg / dgl;
  return (g - 1.0) / dgl * scale;
}

// Curvature radius (plate units) of the shape's contour through p.
float contourRadius(vec2 p, float scale, float n) {
  vec2 a = max(abs(p / scale), vec2(1e-4));
  vec2 a1 = pow(a, vec2(n - 1.0));
  vec2 a2 = pow(a, vec2(n - 2.0));
  float k = (n - 1.0) * (a2.x * a1.y * a1.y + a2.y * a1.x * a1.x) / pow(max(dot(a1, a1), 1e-30), 1.5);
  return scale / max(k, 1e-3);
}

// Where the glass at x = s / bwF across its rounded edge looks: a slab uSlab above the logo with a
// quarter-round edge of radius bwF. A straight-down sight line bends inward by Snell's law, so the
// outer rim looks deepest and the view eases back to the face across the edge.
vec2 refractSample(float x, float bwF, float eta, float R, vec2 dirOut, vec2 p, float dome, float offMul) {
  float u = clamp(1.0 - x, 0.0, 0.995);
  float th = asin(u), thr = asin(u / eta);
  float z = uSlab + bwF * sqrt(1.0 - u * u);
  float off = offMul * z * tan(th - thr);
  off = off / (1.0 + off / (6.0 * R));
  return p - (dirOut * off + p * dome) * uOptics;
}

float gauss(float x, float c, float w) { float d = (x - c) / w; return exp(-0.5 * d * d); }
float band(float x, float a, float b, float w) { return smoothstep(a - w, a, x) * (1.0 - smoothstep(b, b + w, x)); }

// Visible spectrum, red (0) to violet (1).
float bump(float x, float c, float w) { float d = (x - c) / w; return exp(-0.5 * d * d); }
vec3 spectrum(float x) {
  return vec3(bump(x, 0.34, 0.2) + 0.08 * bump(x, 0.93, 0.05), bump(x, 0.58, 0.1), bump(x, 0.8, 0.11));
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  px = 2.0 / uTile;
  vec2 p = (gl_FragCoord.xy - uCenter) * px;

  vec4 bare = bareAt(p);
  vec3 plain = uBg * (1.0 - bare.a) + bare.rgb;

  vec2 nOut, dg; float g;
  float sd = shape(p, uPlateScale, uShapeN, nOut, g, dg);
  float s = -sd;
  float bw = max(uBevelW, 0.004) * uPlateScale;
  float x = clamp(s / bw, 0.0, 1.0);
  float R = contourRadius(p, uPlateScale, uShapeN);
  vec2 pq = p * p;
  float diag = 4.0 * pq.x * pq.y / max((pq.x + pq.y) * (pq.x + pq.y), 1e-6);
  float tilt = mix(1.0 - uTilt, 1.0, smoothstep(-0.02, 0.02, p.x * p.y));
  float pinchPart = uPinch * min(g * g, 1.0) * diag * diag * tilt;
  float dome = uDome * (1.0 - min(g * g, 1.0)) + pinchPart;
  vec2 dirOut = normalize(mix(nOut, p / max(length(p), 1e-4), 0.2));
  // Rounded corners curve both ways, so they draw content in from deeper than the sides.
  float cornerness = max(smoothstep(0.1, 0.9, 4.0 * nOut.x * nOut.x * nOut.y * nOut.y), smoothstep(0.15, 0.75, diag));
  float offMul = 1.0 + 0.4 * max(uCornerPull - 1.0, 0.0) * tilt * cornerness * uCornerOn;
  // Around a corner every sight line meets at one focus a little way in along the diagonal.
  vec2 focus = sign(p) * (pow(0.5, 1.0 / uShapeN) - uFocus * 0.70710678) * uPlateScale;
  float focusW = tilt * cornerness * uOptics * uCornerOn;
  float bwF = max(uReach, 0.004) * (1.0 + uWiden * tilt * cornerness * uCornerOn);
  float xf = clamp(s / bwF, 0.0, 1.0);
  // Footprint of one pixel after refraction, measured in uniform control flow.
  vec2 qc = refractSample(xf, bwF, 1.5, R, dirOut, p, dome, offMul);
  float foot = max(max(length(dFdx(qc)), length(dFdy(qc))), 0.25 * px);

  // Backdrop: the logo where the launch screen left it, then ripple, soft lift shadow and glow.
  vec3 bg = plain;
  float outside = max(sd, 0.0);
  if (uRipA > 0.001) {
    float d0 = (uRipR - 1.0) * uPlateScale;
    float rx = (sd - d0) / 0.022;
    float ring = exp(-rx * rx);
    bg += uRipA * ring * (0.04 * (0.55 + 0.45 * dot(nOut, normalize(vec2(-0.5, 0.8))))) * mix(0.5, 1.0, uLightScene);
    bg -= uRipA * 0.016 * uLightScene * exp(-(rx - 1.6) * (rx - 1.6));
  }
  float shadowFall = max(sd, 0.0) / (0.9 * uPlateScale);
  bg *= 1.0 - uShadow * (0.03 * exp(-shadowFall * shadowFall) + 0.05 * exp(-shadowFall * 9.0)) * step(0.0, sd);
  vec3 haloCol = mix(vec3(0.62, 0.69, 0.80), vec3(1.0), uLightScene);
  bg = mix(bg, haloCol, clamp(uHalo * (0.30 * exp(-outside / (0.025 * uPlateScale)) + 0.07 * exp(-outside / (0.12 * uPlateScale))), 0.0, 1.0) * step(0.0, sd));

  vec3 col = bg;
  float soft = px + uBlur * 0.8 + 0.06 * uDissolve * uPlateScale;
  if (sd < soft) {
    // Lighting surface: a superellipse quarter, flat toward the face and steep at the rim.
    float y1 = 1.0 - x;
    const float K = 2.6;
    float base1 = max(1.0 - pow(y1, K), 1e-4);
    float db = min(pow(y1, K - 1.0) * pow(base1, 1.0 / K - 1.0), 25.0);
    // A second, lower step just inside the first draws the faint inner line.
    float s1 = bw * 0.62;
    float w2 = bw * 0.22;
    float t2 = clamp((s - s1) / w2, -1.0, 1.0);
    float dh2 = uDouble * bw * 0.16;
    float dd = dh2 * 0.5 * cos(t2 * 1.5707963) * 1.5707963 / w2 * step(abs(t2), 0.999);
    vec2 gDome = -uDome * 2.0 * g * dg * step(g, 1.0);
    vec2 grad = -(db + dd) * nOut + gDome;

    vec3 back = mix(uBg, uPlateCol, uIconPlate);
    vec3 liftG = mix(back + vec3(0.06), mix(back, vec3(1.0), 0.55), uLightGlass);
    float rblur = uBlur + 0.05 * length(qc - p) + min(uGlow * uOptics * (1.0 - xf) * foot / px, 0.04);

    // Each wavelength refracts by its own index, so everything the edge draws in fans into colour
    // while the face stays crisp. Around a corner the samples also smear along the rim.
    float cornerW = smoothstep(0.1, 0.9, 4.0 * nOut.x * nOut.x * nOut.y * nOut.y);
    float streak = 0.35 * uStreak * bw * mix(0.15, 1.0, cornerW) * pow(1.0 - xf, 1.5) * uOptics;
    vec2 tangent = vec2(-nOut.y, nOut.x);
    vec3 acc = vec3(0.0), wsum = vec3(0.0);
    for (int i = 0; i < 20; i++) {
      float lam = (float(i) + 0.5) / 20.0;
      float c = uDisp * (1.0 - 2.0 * lam);
      vec2 along = tangent * (streak * 2.0 * (fract(float(i) * 0.618034 + 0.31) - 0.5));
      float cf = uDisp * (1.0 - 2.0 * lam) * (lam > 0.5 ? 1.0 : 0.5);
      vec2 sp = refractSample(xf, bwF, 1.5 + uEtaSpread * c, R, dirOut, p + along,
                              dome + pinchPart * 0.3 * c, offMul);
      vec2 focusL = focus - sign(p) * (0.70710678 * uFocusSplit * c * uPlateScale);
      float wFocus = pow(1.0 - xf, uFocusK) * smoothstep(0.0, uRimLine * (1.0 + 0.6 * c), xf);
      sp = mix(sp, mix(p + along, focusL, wFocus), focusW);
      float faceOnly = smoothstep(0.7, 1.0, xf) * uOptics;
      sp *= 1.0 + uFaceDisp * cf * faceOnly;
      vec4 l = logoAt(sp, rblur + 0.12 * streak + uFaceDisp * 0.5 * max(c, 0.0) * faceOnly, foot);
      vec3 w = spectrum(lam);
      acc += mix(back, l.rgb, l.a) * w;
      wsum += w;
    }
    vec3 trans = acc / wsum;
    float tl = dot(trans, vec3(0.2126, 0.7152, 0.0722));
    trans = clamp(tl + (trans - tl) * (1.0 + uVivid * uOptics), 0.0, 1.0);
    // A young droplet is milky; the haze only ever lightens.
    float hazeLum = dot(trans, vec3(0.2126, 0.7152, 0.0722));
    float hazeGate = mix(1.0 - smoothstep(0.25, 0.75, hazeLum), smoothstep(0.25, 0.75, hazeLum), uLightGlass);
    trans = mix(trans, liftG, uFrost * 0.45 * hazeGate);

    float glassAmt = pow(1.0 - uDissolve, 1.5);
    float lit = uSpec * glassAmt;
    vec3 rimCol = mix(vec3(0.80, 0.87, 0.97), vec3(1.0), uLightGlass);

    // Light backdrop: the thick edge glows softly white over a clear face, with a hairline that is
    // bright along the top and right and a thin dark silhouette down the left and bottom.
    float sc = uPlateScale;
    float tLum = dot(trans, vec3(0.2126, 0.7152, 0.0722));
    float lightOnly = smoothstep(0.35, 0.85, tLum);
    float hw = smoothstep(-0.85, 0.5, dot(nOut, rot(vec2(0.5, 0.866), uLightAng)));
    float tileBand = band(s, 0.016 * sc, 0.075 * sc, 0.022 * sc);
    float dropBand = (1.0 - smoothstep(0.06 * sc, 0.13 * sc, s)) * smoothstep(0.0, 0.004 * sc, s);
    float glow = mix(0.32 * tileBand, 0.75 * dropBand, uDrop) * lightOnly;
    float edgeLine = gauss(s, 0.005 * sc, 0.0045 * sc);
    float lip = gauss(s, 0.15 * sc, 0.007 * sc) * uDouble * (1.0 - uDrop);
    vec3 lightGlass = mix(trans, vec3(1.0), glow * glassAmt);
    lightGlass += (0.075 * hw * edgeLine + 0.06 * (0.4 + 0.6 * hw) * lip) * lit;
    // The page is pure white, where clear glass has nothing to show up against: its
    // edge carries a soft grey line and a little shade inside it.
    float outline = gauss(s, 0.006 * sc, 0.009 * sc) * (0.45 + 0.55 * (1.0 - hw));
    lightGlass *= 1.0 - (0.2 * outline + 0.045 * exp(-s / (0.07 * sc))) * glassAmt;
    lightGlass = mix(lightGlass, vec3(1.0), 0.3 * uDrop * glassAmt * edgeLine);

    // Dark backdrop: a cool rim light that grows toward the steep edge, and a small key highlight.
    vec3 Nl = normalize(vec3(-grad, 1.0));
    float edge = 1.0 - Nl.z;
    vec2 ldir = rot(normalize(vec2(-0.62, 0.78)), uLightAng);
    float side = dot(nOut, ldir);
    float fres = pow(edge, 1.5);
    vec3 rim = rimCol * fres * (0.35 + 0.65 * max(side, -side * 0.8)) * uRim * 0.65;
    vec3 Hv = normalize(normalize(vec3(-0.45, 0.6, 0.66)) + vec3(0.0, 0.0, 1.0));
    float spc = pow(max(dot(Nl, Hv), 0.0), 140.0) * 0.8 * smoothstep(0.0, 0.25, y1);
    vec3 darkGlass = trans * (1.0 - 0.25 * fres) + (rim + vec3(spc)) * lit;
    darkGlass = mix(darkGlass, rimCol, uDrop * 0.4 * uSpec * (1.0 - smoothstep(0.0, 0.1 * uPlateScale, s)));
    vec3 glass = mix(darkGlass, lightGlass, uLightGlass);

    // While the glass holds the logo a soft band of light crosses the face, brightest near the rim.
    float sweepD = dot(p / uPlateScale, normalize(vec2(0.8, 0.6))) - uSweep;
    float sheen = uSheen * glassAmt * exp(-sweepD * sweepD / 0.03) * (0.55 + 0.45 * (1.0 - x));
    glass = mix(glass, vec3(1.0), sheen * mix(0.22, 0.42, uLightGlass));

    float cov = clamp(0.5 - sd / soft, 0.0, 1.0);
    col = mix(bg, glass, cov);
  }

  vec3 outc = mix(plain, col, uPlateAlpha);
  outc += (hash(gl_FragCoord.xy) - 0.5) / 255.0 * uPlateAlpha;
  outColor = vec4(outc, 1.0);
}`

/* ------------------------------------------------------------------ *
 * Renderer
 * ------------------------------------------------------------------ */
type Frame = ReturnType<typeof frameAt>

function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: false, powerPreference: "high-performance" })
  if (!gl) return null
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader")
    return sh
  }
  const prog = gl.createProgram()!
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "program")
  gl.useProgram(prog)

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, "aPos")
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)

  const U: Record<string, WebGLUniformLocation | null> = {}
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(prog, i)!
    U[info.name] = gl.getUniformLocation(prog, info.name)
  }

  const sdfTex = gl.createTexture()
  const colTex = gl.createTexture()
  gl.uniform1i(U.uSdf, 0)
  gl.uniform1i(U.uCol, 1)
  let hasLogo = false

  const params = (filter: number) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  function setLogo(logo: LogoData) {
    gl!.activeTexture(gl!.TEXTURE0)
    gl!.bindTexture(gl!.TEXTURE_2D, sdfTex)
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R16F, TEX, TEX, 0, gl!.RED, gl!.FLOAT, logo.sdf)
    params(gl!.LINEAR)

    gl!.activeTexture(gl!.TEXTURE1)
    gl!.bindTexture(gl!.TEXTURE_2D, colTex)
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, gl!.RGBA, gl!.UNSIGNED_BYTE, logo.canvas)
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl!.generateMipmap(gl!.TEXTURE_2D)
    params(gl!.LINEAR_MIPMAP_LINEAR)
    hasLogo = true
  }

  function render(fr: Frame, w: number, h: number, tilePx: number) {
    if (!hasLogo) return
    gl!.viewport(0, 0, w, h)
    gl!.uniform2f(U.uCenter, w / 2, h / 2)
    gl!.uniform1f(U.uTile, tilePx)
    gl!.uniform1f(U.uTexSize, TEX)
    gl!.uniform1f(U.uBoxFrac, BOX)
    for (const k in fr) {
      const v = fr[k as keyof Frame]
      if (typeof v === "number" && U[k]) gl!.uniform1f(U[k], v)
    }
    gl!.uniform3fv(U.uBg, fr.uBg)
    gl!.uniform3fv(U.uPlateCol, fr.uPlateCol)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  function dispose() {
    gl!.getExtension("WEBGL_lose_context")?.loseContext()
  }

  return { setLogo, render, dispose }
}

/* ------------------------------------------------------------------ *
 * Spring timeline
 * ------------------------------------------------------------------ */
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const smoother = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * t * (t * (t * 6 - 15) + 10)
}

const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

// Step response of a critically damped spring released at t = 0, from 0 toward 1
// (response = period of the undamped spring, seconds).
function spring(t: number, response: number) {
  if (t <= 0) return 0
  const w = (2 * Math.PI) / response
  return 1 - Math.exp(-w * t) * (1 + w * t)
}

/** When a spring first gets to `level`, seconds. */
function timeToReach(level: number, response: number) {
  let lo = 0
  let hi = 3
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (spring(mid, response) < level) lo = mid
    else hi = mid
  }
  return hi
}

const LANDS = timeToReach(0.85, RESPONSE) - 0.01 // the droplet lands: the ripple leaves
const SPREADS = timeToReach(0.92, RESPONSE) - 0.01 // and it spreads into the tile

// All motion lives here; the shader only sees the resulting numbers.
function frameAt(T: number, P: Look, bg: number[]) {
  const grow = spring(T + 0.01, RESPONSE)
  const morph = spring(T - SPREADS, 0.4)
  const drop = 1 - smooth(0.05, 1, morph)
  const appear = smooth(0, 0.12, T)
  const drift = P.drift * spring(T - 0.3, 2.2)
  // A quarter of the zoom goes with the landing droplet; the rest glides, so the
  // logo lingers big against the rim, where the glass bends it most. It is back
  // at its own size before the glass has gone.
  const zoomIn = 0.25 * spring(T, 0.7) + 0.75 * smoother(0, GLIDE, T)
  const release = spring(T - HOLD, 0.55)
  const view = 1 + (P.startZoom - 1) * (1 - zoomIn)
  const bandW = mix(P.bevelWidth, Math.max(P.bevelWidth, 0.4), drop)
  const plateScale = mix(START_SIZE, 1, grow) * (1 + drift) * (1 + 0.14 * release)
  const light = luminance(bg) > 0.5 ? 1 : 0
  return {
    uPlateScale: plateScale,
    uShapeN: mix(2, P.corner, morph),
    uOptics: 1 - smooth(0.55, 1, release),
    uPlateAlpha: appear * (1 - smooth(0.45, 0.98, release)),
    uLogoHalf: view / TILE,
    uBareHalf: 1 / TILE,
    uSheen: 1,
    uSweep: mix(-1.6, 1.6, smoother(0.45, HOLD, T)),
    uLightAng: 0.9 * smoother(0.3, HOLD + 0.3, T),
    uBold: 0.015 * (1 - zoomIn),
    uBlur: 0.05 * (1 - smooth(0.3, 0.95, grow)),
    uFrost: 1 - smooth(0.5, 0.95, grow),
    uPinch: 0,
    uTilt: P.tilt,
    uDome: 0.15 * (1 - smooth(0.4, 0.95, grow)),
    uDrop: drop,
    uRim: 1 + 0.8 * drop,
    uHalo: P.halo * (0.5 + 0.5 * drop),
    uShadow: P.shadow * smooth(0.45, 0.8, grow) * (1 - 0.35 * smooth(0, 0.6, morph)) * (1 - release),
    uRipR: 1 + 0.9 * Math.max(0, T - LANDS),
    uRipA: P.ripple * smooth(LANDS, LANDS + 0.06, T) * Math.exp(-Math.max(0, T - LANDS) / 0.6),
    uReach: bandW * plateScale,
    uCornerPull: P.cornerPull,
    uStreak: P.edgeSmear,
    uWiden: P.cornerWidth,
    uSlab: 0.3 * P.opticalDepth,
    uEtaSpread: 0.06,
    uFocus: P.cornerFocus,
    uFocusK: 1,
    uFocusSplit: 0.056 * P.colorBleed,
    uRimLine: 0.09,
    uCornerOn: smooth(0.35, 1, morph),
    uGlow: 0.012 * P.colorBleed,
    uFaceDisp: 0.012 * P.dispersion,
    uVivid: 0.85,
    uDissolve: release,
    uDisp: P.dispersion,
    uDouble: 1,
    uBevelW: bandW * (1 - release),
    uSpec: 1,
    uIconPlate: 0,
    uUseColor: 1,
    uLightScene: light,
    uLightGlass: light,
    uBg: bg,
    uPlateCol: bg,
  }
}

/* ------------------------------------------------------------------ *
 * Playing it
 * ------------------------------------------------------------------ */
interface GlassOptions {
  /** The logo on screen. Already loaded, square, same origin */
  image: HTMLImageElement
  /** Its size on screen, px. It sits at the centre of `container` */
  size: number
  /** What the logo sits on, as a computed CSS colour; the canvas paints it */
  background: string
  /** 1 = real time, 4 = quarter speed */
  slow?: number
  /** The glass has gone and the canvas with it: only the logo is left */
  onDone: () => void
}

/**
 * Plays the glass once on a canvas filling `container`. Returns a function that
 * stops it, or null when this device can't draw it (nothing has been shown).
 */
export function playLiquidGlass(
  container: HTMLElement,
  { image, size, background, slow = 1, onDone }: GlassOptions,
): (() => void) | null {
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block"

  const bg = (background.match(/[\d.]+/g) ?? ["255", "255", "255"]).slice(0, 3).map((c) => Number(c) / 255)
  const look = luminance(bg) > 0.5 ? LIGHT : DARK
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  let renderer: ReturnType<typeof createRenderer> = null
  const draw = (time: number) => renderer?.render(frameAt(time, look, bg), canvas.width, canvas.height, size * TILE * dpr)

  try {
    renderer = createRenderer(canvas)
    if (!renderer) return null
    canvas.width = Math.round(container.clientWidth * dpr)
    canvas.height = Math.round(container.clientHeight * dpr)
    renderer.setLogo(readLogo(image))
    // The first frame is the bare logo, so the canvas can cover the real one unseen.
    draw(0)
  } catch (err) {
    console.error(err)
    renderer?.dispose()
    return null
  }
  container.appendChild(canvas)

  let time = 0
  let last = 0
  let raf = 0
  const stop = () => {
    cancelAnimationFrame(raf)
    canvas.removeEventListener("webglcontextlost", done)
    canvas.remove()
    renderer?.dispose()
    renderer = null
  }
  function done() {
    if (!renderer) return
    stop()
    onDone()
  }
  // A slow frame (the page is loading behind this) holds the motion back rather
  // than skipping it.
  const tick = (now: number) => {
    if (last) time += Math.min(0.05, (now - last) / 1000) / slow
    last = now
    if (time >= END) return done()
    draw(time)
    raf = requestAnimationFrame(tick)
  }
  canvas.addEventListener("webglcontextlost", done)
  raf = requestAnimationFrame(tick)
  return stop
}
