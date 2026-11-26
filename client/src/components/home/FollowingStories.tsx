import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { Loader2, X } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import { HalfCourt, CW, CH, MADE_STROKE, projectShot, type ShotData } from "@/components/ShotChart";
import { followHref } from "@/lib/follows";
import { formatTipOff, liveLabel, type ScoreGame, type ScoresPayload } from "@/lib/scores";
import { withoutSeason } from "@/lib/leagueKeys";
import { prefersReducedMotion } from "@/components/home/motion";
import { PlayPauseIcon, SendIcon } from "@/components/ui/animated-state-icons";
import { shareLink } from "@/lib/nativeApp";
import {
  isOurs, scoresGame, shortLeagueName, useFollowStory, useItemPlayerIds, usePlayerPhoto,
  type FollowItem, type LeagueGame, type LeagueStory, type LeagueTopLine, type PlayerGameLine, type PlayerStory, type StoryPhoto, type TeamGame, type TeamStory,
} from "@/lib/followStory";
import type { TableRow } from "@/lib/leagueTables";
import { ZONE_GROUP } from "@shared/shotZones";
import { clubDisplayName, isSameTeam } from "@shared/teamIdentity";

/**
 * Following as stories: tap a face on the app Home and its latest news plays
 * full screen, a few seconds a card, then runs on to the next face. Tap the
 * right side for the next card, the left for the one before, hold (or the
 * header's pause button) to pause, share a face's page from the plane button,
 * swipe sideways to skip a face and down to close.
 */

/* ------------------------------------------------------------ formatting */

const fmt = (opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts });
  return (iso: string) => f.format(new Date(iso));
};
/** Match times are UK wall-clock stored as UTC, so they're formatted as UTC. */
const dayDate = fmt({ weekday: "short", day: "numeric", month: "short" });
const longDate = fmt({ weekday: "long", day: "numeric", month: "long" });
const shortDate = fmt({ day: "numeric", month: "short" });
const weekdayLong = fmt({ weekday: "long" });
const weekdayShort = fmt({ weekday: "short" });

function tipDay(iso: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const d = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : weekdayLong(iso);
}

const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");
const vsOrAt = (home: boolean | null) => (home === false ? "at" : "vs");
const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const gameHref = (key: string) => `/game/${encodeURIComponent(key)}`;

/* ------------------------------------------------------------ pieces */

const Kicker = ({ children, live }: { children: ReactNode; live?: boolean }) => (
  <div className={`text-[12px] font-bold uppercase tracking-[0.14em] ${live ? "text-red-400" : "text-[color:var(--ch-accent)]"}`}>{children}</div>
);

function Logo({ name, leagueId, size }: { name: string; leagueId: string | null; size: number }) {
  return (
    <span className="shrink-0 rounded-full bg-white flex items-center justify-center" style={{ width: size, height: size }}>
      <TeamLogo teamName={name} leagueId={leagueId ?? ""} size={Math.round(size * 0.7)} />
    </span>
  );
}

function ResultLine({ result, home, opponent }: { result: { won: boolean; ours: number; theirs: number } | null; home: boolean | null; opponent: string | null }) {
  return (
    <>
      {result && (
        <>
          <span className={result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}>{result.won ? "W" : "L"}</span>{" "}
          <span className="tabular-nums">{result.ours}–{result.theirs}</span>{" "}
        </>
      )}
      {opponent && `${vsOrAt(home)} ${clubDisplayName(opponent)}`}
    </>
  );
}

/** Shots on the court, cropped below the deepest one. */
function Court({ shots, label }: { shots: ShotData[]; label: string }) {
  const height = Math.round(Math.min(CH, Math.max(330, ...shots.map((s) => projectShot(s).sy + 30))));
  return (
    <svg viewBox={`0 0 ${CW} ${height}`} className="w-full h-auto" role="img" aria-label={label}>
      <HalfCourt />
      {shots.map((s, i) => {
        const { sx, sy } = projectShot(s);
        return s.success ? (
          <circle key={i} cx={sx} cy={sy} r={9} fill="var(--ch-accent)" stroke={MADE_STROKE} strokeWidth={1.5} />
        ) : (
          <g key={i} stroke="var(--ch-text-2)" strokeOpacity={0.7} strokeWidth={3} strokeLinecap="round">
            <line x1={sx - 6} y1={sy - 6} x2={sx + 6} y2={sy + 6} />
            <line x1={sx - 6} y1={sy + 6} x2={sx + 6} y2={sy - 6} />
          </g>
        );
      })}
    </svg>
  );
}

const ZONE_LABELS = [["rim", "At the rim"], ["paint", "Paint"], ["mid", "Mid-range"], ["three", "Threes"]] as const;

function ShotsCard({ shots, kicker, label }: { shots: ShotData[]; kicker: string; label: string }) {
  const made = shots.filter((s) => s.success).length;
  const zones = ZONE_LABELS.map(([key, name]) => {
    const inZone = shots.filter((s) => ZONE_GROUP[projectShot(s).zone] === key);
    return { key, name, made: inZone.filter((s) => s.success).length, tries: inZone.length };
  }).filter((z) => z.tries > 0);
  return (
    <div className="flex h-full flex-col justify-center px-5">
      <Kicker>{kicker}</Kicker>
      <div className="mt-2 ch-display text-[30px] font-bold leading-tight text-[color:var(--ch-text)]">
        <span className="tabular-nums">{made}</span> of <span className="tabular-nums">{shots.length}</span> from the field
      </div>
      <div className="mt-5 -mx-1">
        <Court shots={shots} label={label} />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3">
        {zones.map((z) => (
          <div key={z.key}>
            <div className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[color:var(--ch-text-2)]">{z.name}</div>
            <div className="mt-0.5 text-[20px] font-semibold text-[color:var(--ch-text)]">
              <span className="tabular-nums">{z.made}/{z.tries}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ player cards */

function BigStat({ n, unit, accent }: { n: number; unit: string; accent?: boolean }) {
  return (
    <div className="flex items-baseline gap-3">
      <span className={`ch-score text-[64px] leading-[0.9] ${accent ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>{n}</span>
      <span className="text-[14px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-text-2)]">{unit}</span>
    </div>
  );
}

/** A card with a photo behind it sits at the bottom, under the photo; otherwise it's centred. */
const frame = (low?: boolean) => `flex h-full flex-col px-5 ${low ? "justify-end pb-3" : "justify-center"}`;

/** An oval fade, so a cut-out and a photo with its own background both melt into the card. */
const FADE = "radial-gradient(ellipse 62% 66% at 55% 42%, #000 46%, transparent 100%)";
const fadeStyle: CSSProperties = { maskImage: FADE, WebkitMaskImage: FADE };
/** Soft left, top and bottom edges on top of the oval, so an in-game photo never shows a hard line. */
const mask = (m: string): CSSProperties => ({ maskImage: m, WebkitMaskImage: m });
const EDGE_X = mask("linear-gradient(to right, transparent, #000 24%)");
const EDGE_Y = mask("linear-gradient(to bottom, transparent, #000 8%, #000 76%, transparent)");

function FadedPhoto({ src, className }: { src: string; className: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute ${className}`} style={EDGE_X}>
      <div className="h-full w-full" style={EDGE_Y}>
        <img src={src} alt="" className="h-full w-full object-cover object-top" style={fadeStyle} />
      </div>
    </div>
  );
}

function PlayerGameCard({ g, photo, note }: { g: PlayerGameLine; photo: string | null; note: string | null }) {
  return (
    <div className="relative flex h-full flex-col justify-end px-5 pb-2">
      {photo && (
        <FadedPhoto src={photo} className="-right-8 top-2 h-[62%] w-[78%]" />
      )}
      <div className="relative">
        <Kicker>Last game{g.date ? ` · ${dayDate(g.date)}` : ""}</Kicker>
        <div className="mt-2 text-[18px] font-semibold text-[color:var(--ch-text)]">
          <ResultLine result={g.result} home={g.home} opponent={g.opponent} />
        </div>
        <div className="mt-6 flex flex-col gap-3">
          <BigStat n={g.pts} unit="points" accent />
          <BigStat n={g.reb} unit="rebounds" />
          <BigStat n={g.ast} unit="assists" />
        </div>
        <p className="mt-5 text-[15px] text-[color:var(--ch-text-2)]">
          FG <span className="tabular-nums text-[color:var(--ch-text)]">{g.fg[0]}/{g.fg[1]}</span> ·{" "}
          3PT <span className="tabular-nums text-[color:var(--ch-text)]">{g.three[0]}/{g.three[1]}</span> ·{" "}
          FT <span className="tabular-nums text-[color:var(--ch-text)]">{g.ft[0]}/{g.ft[1]}</span> ·{" "}
          <span className="tabular-nums text-[color:var(--ch-text)]">{g.min}</span> min
        </p>
        {note && <p className="mt-2 text-[15px] font-semibold text-[color:var(--ch-accent)]">{note}</p>}
      </div>
    </div>
  );
}

/** One plain fact about the latest game, if there is one worth saying. */
function gameNote(g: PlayerGameLine, season: PlayerGameLine[]): string | null {
  const others = season.filter((x) => x.gameKey !== g.gameKey);
  if (others.length >= 2 && g.pts > 0 && others.every((x) => x.pts < g.pts)) return "Season high in points";
  const tens = [g.pts, g.reb, g.ast, g.stl, g.blk].filter((v) => v >= 10).length;
  if (tens >= 3) return "Triple-double";
  if (tens === 2) return "Double-double";
  if (others.length >= 2 && g.reb > 0 && others.every((x) => x.reb < g.reb)) return "Season high in rebounds";
  if (others.length >= 2 && g.ast > 0 && others.every((x) => x.ast < g.ast)) return "Season high in assists";
  return null;
}

/** The scoring run: a bar a game, oldest on the left, with the season average across it. */
function PlayerTrendCard({ games }: { games: PlayerGameLine[] }) {
  const recent = games.slice(0, 8).reverse();
  const season = mean(games.map((g) => g.pts));
  const top = Math.max(season, ...recent.map((g) => g.pts), 1);
  const lastFive = games.slice(0, 5);
  const threshold = season >= 15 ? 20 : 10;
  let streak = 0;
  for (const g of games) { if (g.pts >= threshold) streak++; else break; }
  const l5 = mean(lastFive.map((g) => g.pts));
  const headline = streak >= 3
    ? `${streak} straight games with ${threshold}+ points`
    : games.length >= 6 && Math.abs(l5 - season) >= 2.5
      ? `${one(l5)} points a game over the last 5, ${l5 > season ? "up" : "down"} from ${one(season)}`
      : `Averaging ${one(season)} points across ${games.length} games this season`;
  return (
    <div className="flex h-full flex-col justify-center px-5">
      <Kicker>Points, last {recent.length} games</Kicker>
      <div className="mt-2 ch-display text-[28px] font-bold leading-tight text-[color:var(--ch-text)]">{headline}</div>
      {/* Bars stand 34px up, on top of their W/L and date labels, and are at most 180px tall. */}
      <div className="relative mt-8 h-[236px]">
        <div className="absolute inset-x-0 border-t border-dashed border-white/40" style={{ bottom: 34 + (season / top) * 180 }}>
          <span className="absolute right-0 -top-5 text-[12px] font-semibold text-[color:var(--ch-text-2)]">Season <span className="tabular-nums">{one(season)}</span></span>
        </div>
        <div className="absolute inset-0 flex items-end gap-2">
          {recent.map((g, i) => (
            <div key={g.gameKey} className="flex flex-1 flex-col items-center justify-end">
              <span className="mb-1 text-[13px] font-semibold tabular-nums text-[color:var(--ch-text)]">{g.pts}</span>
              <span
                className={`w-full max-w-[32px] rounded-t-md ${i === recent.length - 1 ? "bg-[color:var(--ch-accent)]" : "bg-white/30"}`}
                style={{ height: `${Math.max(2, (g.pts / top) * 180)}px` }}
              />
              <span className={`mt-1.5 h-[14px] text-[11px] font-bold ${g.result ? (g.result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]") : "text-transparent"}`}>
                {g.result ? (g.result.won ? "W" : "L") : "–"}
              </span>
              <span className="h-[14px] whitespace-nowrap text-[10px] text-[color:var(--ch-text-2)]">{g.date ? shortDate(g.date) : ""}</span>
            </div>
          ))}
        </div>
      </div>
      {games.length >= 3 && (
        <div className="mt-7 grid grid-cols-3 gap-4">
          {([["pts", "Points"], ["reb", "Rebounds"], ["ast", "Assists"]] as const).map(([k, name]) => (
            <div key={k}>
              <div className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[color:var(--ch-text-2)]">{name}</div>
              <div className="mt-0.5 text-[22px] font-semibold tabular-nums text-[color:var(--ch-text)]">{one(mean(lastFive.map((g) => g[k])))}</div>
              <div className="text-[12px] text-[color:var(--ch-text-2)]">last {lastFive.length} · season <span className="tabular-nums">{one(mean(games.map((g) => g[k])))}</span></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ team cards */

function TeamResultCard({ team, g, leaders, leagueId, low }: { team: string; g: TeamGame; leaders: TeamStory["leaders"]; leagueId: string; low?: boolean }) {
  return (
    <div className={frame(low)}>
      <Kicker>Final · {dayDate(g.date)}</Kicker>
      {/* Top-aligned so a name that wraps doesn't push its logo down; the score sits level with the 64px logos. */}
      <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-start gap-3">
        <div className="flex flex-col items-center gap-2 text-center">
          <Logo name={team} leagueId={leagueId} size={64} />
          <span className="text-[14px] font-semibold leading-tight text-[color:var(--ch-text)]">{clubDisplayName(team)}</span>
        </div>
        <div className="mt-[11px] ch-score text-[42px] leading-none text-[color:var(--ch-text)] whitespace-nowrap">
          <span className={g.result.won ? "" : "text-[color:var(--ch-text-2)]"}>{g.result.ours}</span>
          <span className="mx-1 text-[color:var(--ch-text-2)]">–</span>
          <span className={g.result.won ? "text-[color:var(--ch-text-2)]" : ""}>{g.result.theirs}</span>
        </div>
        <div className="flex flex-col items-center gap-2 text-center">
          <Logo name={g.opponent} leagueId={leagueId} size={64} />
          <span className="text-[14px] font-semibold leading-tight text-[color:var(--ch-text-2)]">{clubDisplayName(g.opponent)}</span>
        </div>
      </div>
      <p className="mt-5 text-center text-[16px] font-semibold">
        <span className={g.result.won ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}>{g.result.won ? "Win" : "Loss"}</span>
        <span className="text-[color:var(--ch-text-2)]"> {g.home ? "at home" : "away"} · margin {Math.abs(g.result.ours - g.result.theirs)}</span>
      </p>
      {leaders.length > 0 && (
        <div className={low ? "mt-6" : "mt-9"}>
          <Kicker>Top scorers</Kicker>
          <ol className="mt-2">
            {leaders.map((p) => (
              <li key={p.name} className="flex items-baseline justify-between gap-3 border-b border-white/10 py-2.5 last:border-b-0">
                <span className="min-w-0 text-[16px] font-semibold text-[color:var(--ch-text)]">{p.name}</span>
                <span className="shrink-0 text-[14px] text-[color:var(--ch-text-2)]">
                  <span className="tabular-nums text-[color:var(--ch-text)]">{p.pts}</span> pts · <span className="tabular-nums">{p.reb}</span> reb · <span className="tabular-nums">{p.ast}</span> ast
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function FormDots({ games }: { games: TeamGame[] }) {
  const form = games.slice(0, 5);
  if (!form.length) return null;
  return (
    <div className="flex items-center gap-1.5">
      {form.map((g) => (
        <span
          key={g.gameKey}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[13px] font-bold"
          style={{
            color: g.result.won ? "var(--ch-win)" : "var(--ch-loss)",
            background: `color-mix(in srgb, ${g.result.won ? "var(--ch-win)" : "var(--ch-loss)"} 18%, transparent)`,
          }}
        >
          {g.result.won ? "W" : "L"}
        </span>
      ))}
      <span className="ml-1.5 text-[13px] text-[color:var(--ch-text-2)]">last {form.length}, latest first</span>
    </div>
  );
}

function TableCard({ story, title, low }: { story: TeamStory; title: string; low?: boolean }) {
  const table = story.table!;
  const row = table.rows[table.at];
  const start = Math.max(0, Math.min(table.at - 2, table.rows.length - 5));
  const shown = table.rows.slice(start, start + 5);
  return (
    <div className={frame(low)}>
      <Kicker>{title}{table.pool ? ` · ${table.pool}` : ""}</Kicker>
      <div className="mt-2 flex items-baseline gap-4">
        <span className="ch-score text-[72px] leading-[0.9] text-[color:var(--ch-text)]">{ordinal(table.at + 1)}</span>
        <span className="text-[20px] font-semibold text-[color:var(--ch-text-2)]">
          <span className="tabular-nums text-[color:var(--ch-text)]">{row.w}–{row.l}</span> of {table.rows.length}
        </span>
      </div>
      <div className="mt-5">
        <FormDots games={story.games} />
      </div>
      <ol className={low ? "mt-5" : "mt-8"}>
        {shown.map((r, i) => {
          const ours = start + i === table.at;
          return (
            <li key={r.team} className={`flex items-center gap-3 py-2.5 border-b border-white/10 last:border-b-0 ${ours ? "" : "opacity-75"}`}>
              <span className={`w-6 text-right text-[15px] tabular-nums ${ours ? "font-bold text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text-2)]"}`}>{start + i + 1}</span>
              <Logo name={r.team} leagueId={story.leagueId} size={28} />
              <span className={`min-w-0 flex-1 text-[15px] leading-tight ${ours ? "font-bold text-[color:var(--ch-text)]" : "font-medium text-[color:var(--ch-text)]"}`}>{clubDisplayName(r.team)}</span>
              <span className="text-[15px] tabular-nums text-[color:var(--ch-text)]">{r.w}–{r.l}</span>
              <span className="w-11 text-right text-[13px] tabular-nums text-[color:var(--ch-text-2)]">{signed(r.diff)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The run of results: one bar per game, up for a win and down for a defeat, by the margin. */
function TeamTrendCard({ games, low }: { games: TeamGame[]; low?: boolean }) {
  const recent = games.slice(0, 8).reverse();
  const margin = (g: TeamGame) => g.result.ours - g.result.theirs;
  const top = Math.max(1, ...recent.map((g) => Math.abs(margin(g))));
  let streak = 0;
  for (const g of games) { if (g.result.won === games[0].result.won) streak++; else break; }
  const k = Math.min(5, games.length);
  const lastK = games.slice(0, k);
  const wins = lastK.filter((g) => g.result.won).length;
  const headline = streak >= 3
    ? games[0].result.won ? `${streak} wins in a row` : `${streak} defeats in a row`
    : `Won ${wins} of the last ${k}`;
  const half = low ? 76 : 92;
  return (
    <div className={frame(low)}>
      <Kicker>Results, last {recent.length} games</Kicker>
      <div className="mt-2 ch-display text-[30px] font-bold leading-tight text-[color:var(--ch-text)]">{headline}</div>
      <p className="mt-2 text-[15px] text-[color:var(--ch-text-2)]">
        Scoring <span className="tabular-nums text-[color:var(--ch-text)]">{one(mean(lastK.map((g) => g.result.ours)))}</span> and allowing{" "}
        <span className="tabular-nums text-[color:var(--ch-text)]">{one(mean(lastK.map((g) => g.result.theirs)))}</span> a game over the last {k}
      </p>
      <div className={`relative ${low ? "mt-6" : "mt-8"}`} style={{ height: half * 2 + 36 }}>
        <div className="absolute inset-x-0 border-t border-white/25" style={{ top: half + 18 }} />
        <div className="absolute inset-0 flex gap-2">
          {recent.map((g) => {
            const m = margin(g);
            const h = Math.max(3, (Math.abs(m) / top) * half);
            const color = g.result.won ? "var(--ch-win)" : "var(--ch-loss)";
            return (
              <div key={g.gameKey} className="relative flex-1">
                <span
                  className="absolute left-1/2 w-full max-w-[32px] -translate-x-1/2 rounded-sm"
                  style={{ background: color, height: h, top: g.result.won ? half + 18 - h : half + 18 }}
                />
                <span
                  className="absolute left-1/2 -translate-x-1/2 text-[12px] font-semibold tabular-nums"
                  style={{ color, top: g.result.won ? half + 18 - h - 18 : half + 18 + h + 2 }}
                >
                  {signed(m)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex gap-2">
        {recent.map((g) => (
          <span key={g.gameKey} className="flex-1 truncate text-center text-[10px] text-[color:var(--ch-text-2)]">{shortDate(g.date)}</span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ league cards */

/** "Sat 22 Nov", or "21–22 Nov" for a round over two days. */
function roundDays(dates: string[]): string {
  const days = Array.from(new Set(dates.map((d) => d.slice(0, 10)))).sort();
  if (days.length <= 1) return days[0] ? dayDate(days[0]) : "";
  const first = days[0];
  const last = days[days.length - 1];
  return first.slice(0, 7) === last.slice(0, 7) ? `${Number(first.slice(8, 10))}–${shortDate(last)}` : `${shortDate(first)} – ${shortDate(last)}`;
}

/** One game as two lines, a team a line, the winner in full colour. */
function GameLines({ g, live }: { g: { home: string; away: string; homePts: number | null; awayPts: number | null; leagueId: string }; live?: boolean }) {
  const decided = !live && g.homePts != null && g.awayPts != null && g.homePts !== g.awayPts;
  const side = (team: string, pts: number | null, won: boolean) => (
    <div className="flex items-center gap-3">
      <Logo name={team} leagueId={g.leagueId} size={28} />
      <span className={`min-w-0 flex-1 text-[15px] leading-tight ${decided && !won ? "font-medium text-[color:var(--ch-text-2)]" : "font-semibold text-[color:var(--ch-text)]"}`}>{clubDisplayName(team)}</span>
      {pts != null && (
        <span className={`ch-score text-[20px] tabular-nums ${live ? "text-red-400" : decided && !won ? "text-[color:var(--ch-text-2)]" : "text-[color:var(--ch-text)]"}`}>{pts}</span>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5 border-b border-white/10 py-2.5 last:border-b-0">
      {side(g.home, g.homePts, (g.homePts ?? 0) > (g.awayPts ?? 0))}
      {side(g.away, g.awayPts, (g.awayPts ?? 0) > (g.homePts ?? 0))}
    </div>
  );
}

/** At most `max` rows, then how many more there are. */
function More({ n }: { n: number }) {
  return n > 0 ? <p className="mt-3 text-[14px] text-[color:var(--ch-text-2)]">and {n} more</p> : null;
}

function LeagueGamesCard({ kicker, games, live }: { kicker: ReactNode; games: LeagueGame[] | ScoreGame[]; live?: boolean }) {
  const rows = (games as Array<LeagueGame | ScoreGame>).map((g) =>
    "gameKey" in g
      ? g
      : { gameKey: g.game_key, leagueId: g.league_id, date: g.match_time, home: g.home_team, away: g.away_team, homePts: g.home_score ?? 0, awayPts: g.away_score ?? 0 },
  );
  const max = 6;
  return (
    <div className={frame()}>
      {kicker}
      <div className="mt-3">
        {rows.slice(0, max).map((g) => <GameLines key={g.gameKey} g={g} live={live} />)}
      </div>
      <More n={rows.length - max} />
    </div>
  );
}

function TopPerformerCard({ p }: { p: LeagueTopLine }) {
  return (
    <div className="relative flex h-full flex-col justify-end px-5 pb-2">
      {p.photo && (
        <FadedPhoto src={p.photo} className="-right-8 top-2 h-[56%] w-[78%]" />
      )}
      <div className="relative">
        <Kicker>Top performer · {dayDate(p.date)}</Kicker>
        <div className="mt-2 ch-display text-[30px] font-bold leading-tight text-[color:var(--ch-text)]">{p.name}</div>
        <div className="mt-1 text-[16px] font-semibold text-[color:var(--ch-text-2)]">
          {clubDisplayName(p.team)} · <ResultLine result={p.result} home={p.home} opponent={p.opponent} />
        </div>
        <div className="mt-6 flex flex-col gap-3">
          <BigStat n={p.pts} unit="points" accent />
          <BigStat n={p.reb} unit="rebounds" />
          <BigStat n={p.ast} unit="assists" />
        </div>
        <p className="mt-5 text-[15px] text-[color:var(--ch-text-2)]">
          Swish Score <span className="tabular-nums font-semibold text-[color:var(--ch-text)]">{one(p.score)}</span>, the best of the round
        </p>
      </div>
    </div>
  );
}

function LeagueTableCard({ title, pool, rows, leagueId, mine }: { title: string; pool: string | null; rows: TableRow[]; leagueId: string; mine: (team: string) => boolean }) {
  const max = 10;
  return (
    <div className={frame()}>
      <Kicker>{title}{pool ? ` · ${pool}` : ""}</Kicker>
      <ol className="mt-3">
        {rows.slice(0, max).map((r, i) => {
          const ours = mine(r.team);
          return (
            <li key={r.team} className="flex items-center gap-3 border-b border-white/10 py-2 last:border-b-0">
              <span className={`w-6 text-right text-[15px] tabular-nums ${ours ? "font-bold text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text-2)]"}`}>{i + 1}</span>
              <Logo name={r.team} leagueId={leagueId} size={28} />
              <span className={`min-w-0 flex-1 text-[15px] leading-tight text-[color:var(--ch-text)] ${ours ? "font-bold" : "font-medium"}`}>{clubDisplayName(r.team)}</span>
              <span className="text-[15px] tabular-nums text-[color:var(--ch-text)]">{r.w}–{r.l}</span>
              <span className="w-11 text-right text-[13px] tabular-nums text-[color:var(--ch-text-2)]">{signed(r.diff)}</span>
            </li>
          );
        })}
      </ol>
      <More n={rows.length - max} />
    </div>
  );
}

function LeadersCard({ leaders, leagueId }: { leaders: LeagueStory["leaders"]; leagueId: string }) {
  return (
    <div className={frame()}>
      <Kicker>Top scorers · points a game</Kicker>
      <div className="mt-2 ch-display text-[28px] font-bold leading-tight text-[color:var(--ch-text)]">
        {leaders[0].name} leads with <span className="tabular-nums">{one(leaders[0].ppg)}</span>
      </div>
      <ol className="mt-6">
        {leaders.map((p, i) => (
          <li key={`${p.name}|${p.team}`} className="flex items-center gap-3 border-b border-white/10 py-2.5 last:border-b-0">
            <span className="w-5 text-right text-[15px] tabular-nums text-[color:var(--ch-text-2)]">{i + 1}</span>
            <Logo name={p.team} leagueId={leagueId} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold leading-tight text-[color:var(--ch-text)]">{p.name}</span>
              <span className="block text-[13px] leading-tight text-[color:var(--ch-text-2)]">{clubDisplayName(p.team)} · <span className="tabular-nums">{p.games}</span> games</span>
            </span>
            <span className={`ch-score text-[26px] tabular-nums ${i === 0 ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>{one(p.ppg)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function NextRoundCard({ games }: { games: LeagueGame[] }) {
  const max = 5;
  const days = new Set(games.map((g) => g.date.slice(0, 10)));
  return (
    <div className={frame()}>
      <Kicker>Up next</Kicker>
      <div className="mt-2 ch-display text-[34px] font-bold leading-tight text-[color:var(--ch-text)]">
        {days.size > 1 ? roundDays(games.map((g) => g.date)) : tipDay(games[0].date)}
        <span className="text-[color:var(--ch-text-2)]"> · {games.length} {games.length === 1 ? "game" : "games"}</span>
      </div>
      <ol className="mt-5">
        {games.slice(0, max).map((g) => (
          <li key={g.gameKey} className="flex items-center gap-3 border-b border-white/10 py-2.5 last:border-b-0">
            <span className="w-[52px] shrink-0 text-[14px] font-semibold leading-tight text-[color:var(--ch-accent)]">
              {days.size > 1 && <span className="block text-[12px] text-[color:var(--ch-text-2)]">{weekdayShort(g.date)}</span>}
              <span className="tabular-nums">{formatTipOff(g.date)}</span>
            </span>
            <span className="min-w-0 flex-1 flex flex-col gap-1.5">
              {[g.home, g.away].map((team) => (
                <span key={team} className="flex items-center gap-2.5">
                  <Logo name={team} leagueId={g.leagueId} size={24} />
                  <span className="min-w-0 text-[15px] font-semibold leading-tight text-[color:var(--ch-text)]">{clubDisplayName(team)}</span>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ol>
      <More n={games.length - max} />
    </div>
  );
}

/* ------------------------------------------------------------ shared cards */

function NextCard({ team, opponent, home, date, leagueId, live, low }: { team: string; opponent: string; home: boolean; date: string; leagueId: string | null; live?: ScoreGame; low?: boolean }) {
  const liveHome = live ? isSameTeam(live.home_team, team) || live.home_team === team : home;
  return (
    <div className={frame(low)}>
      <Kicker live={!!live}>{live ? `Live · ${liveLabel(live.status)}` : "Next game"}</Kicker>
      {live ? (
        <div className="mt-3 ch-score text-[72px] leading-[0.9] text-[color:var(--ch-text)] tabular-nums">
          {liveHome ? `${live.home_score ?? 0}–${live.away_score ?? 0}` : `${live.away_score ?? 0}–${live.home_score ?? 0}`}
        </div>
      ) : (
        <div className="mt-3 ch-display text-[44px] font-bold leading-[1] text-[color:var(--ch-text)]">
          {tipDay(date)}
          <div className="mt-1 tabular-nums text-[color:var(--ch-accent)]">{formatTipOff(date)}</div>
        </div>
      )}
      <div className={`${low ? "mt-7" : "mt-10"} flex items-center gap-4`}>
        <Logo name={team} leagueId={leagueId} size={64} />
        <span className="text-[16px] font-semibold uppercase tracking-[0.12em] text-[color:var(--ch-text-2)]">{vsOrAt(home)}</span>
        <Logo name={opponent} leagueId={leagueId} size={64} />
      </div>
      <p className="mt-4 text-[17px] font-semibold text-[color:var(--ch-text)]">{clubDisplayName(team)} {vsOrAt(home)} {clubDisplayName(opponent)}</p>
      {!live && <p className="mt-1 text-[14px] text-[color:var(--ch-text-2)]">{longDate(date)}</p>}
    </div>
  );
}

function PhotoCard({ photo, onLoaded }: { photo: StoryPhoto; onLoaded: (src: string) => void }) {
  return (
    <div className="absolute inset-0" style={{ background: photo.color ?? "#000" }}>
      <img src={photo.src} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl" />
      <img
        src={photo.src}
        srcSet={photo.srcSet}
        sizes="100vw"
        alt={photo.event ?? "Photo"}
        className="absolute inset-0 h-full w-full object-contain"
        onLoad={() => onLoaded(photo.src)}
        onError={() => onLoaded(photo.src)}
      />
      <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/80 to-transparent" />
      <div className="absolute inset-x-0 px-5" style={{ bottom: "calc(env(safe-area-inset-bottom) + 84px)" }}>
        {photo.event && <div className="text-[17px] font-semibold text-white">{photo.event}</div>}
        <div className="mt-1 text-[14px] text-white/80">
          {photo.credit}{photo.date ? ` · ${shortDate(photo.date.slice(0, 10))}` : ""}
        </div>
      </div>
    </div>
  );
}

/**
 * A creator's photo across the top of a stat card. It fills the room above
 * the card's first line and fades into the page just before it, so the
 * numbers always sit on plain background. `textTop` is where that first line
 * starts; its credit is drawn by the viewer, under the header.
 */
function Backdrop({ photo, textTop, onLoaded }: { photo: StoryPhoto; textTop: number | null; onLoaded: (src: string) => void }) {
  const end = (textTop ?? 380) - 6;
  const fadeFrom = Math.max(0, end - 190);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: end, background: photo.color ?? undefined }}>
      <img
        src={photo.src}
        alt=""
        aria-hidden
        className="h-full w-full object-cover"
        style={{ objectPosition: "50% 15%" }}
        onLoad={() => onLoaded(photo.src)}
        onError={() => onLoaded(photo.src)}
      />
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(to bottom, transparent ${fadeFrom}px, color-mix(in srgb, var(--ch-bg) 55%, transparent) ${fadeFrom + 0.55 * (end - fadeFrom)}px, var(--ch-bg) ${end}px)`,
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ slides */

interface Slide {
  id: string;
  ms: number;
  /** Shown full-bleed, behind the header and buttons. */
  bleed?: boolean;
  /** An image the timer waits for. */
  image?: string;
  /** A creator's photo behind the card, with its credit. */
  backdrop?: StoryPhoto;
  cta?: { href: string; label: string };
  body: ReactNode;
}

const STANDARD_MS = 6500;
const LONG_MS = 8000;
const PHOTO_MS = 5000;
/** A press longer than this pauses rather than taps (Instagram's feel). */
const HOLD_MS = 300;

function photoSlides(photos: StoryPhoto[], onLoaded: (src: string) => void): Slide[] {
  return photos.map((p) => ({
    id: `photo:${p.id}`,
    ms: PHOTO_MS,
    bleed: true,
    image: p.src,
    cta: { href: `/media/photographers/${p.photographerSlug}?photo=${p.id}`, label: "Photographer" },
    body: <PhotoCard photo={p} onLoaded={onLoaded} />,
  }));
}

function playerSlides(story: PlayerStory, photo: string | null, team: string | null, scores: ScoresPayload | undefined, onLoaded: (src: string) => void): Slide[] {
  const slides: Slide[] = [];
  const latest = story.games[0];
  const side = team ?? latest?.team ?? null;
  const found = side ? scoresGame((t) => isSameTeam(t, side), scores) : null;
  const nextSlide = (live: boolean): Slide | null => {
    if (!found || !side || found.live !== live) return null;
    const home = isSameTeam(found.game.home_team, side);
    const opponent = home ? found.game.away_team : found.game.home_team;
    return {
      id: `next:${found.game.game_key}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(found.game.game_key), label: live ? "Follow live" : "Preview" },
      body: <NextCard team={side} opponent={opponent} home={home} date={found.game.match_time} leagueId={latest?.leagueId ?? null} live={live ? found.game : undefined} />,
    };
  };
  const live = nextSlide(true);
  if (live) slides.push(live);
  if (latest) {
    slides.push({
      id: `game:${latest.gameKey}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(latest.gameKey), label: "Box score" },
      body: <PlayerGameCard g={latest} photo={photo} note={gameNote(latest, story.games)} />,
    });
    if (story.shots.length >= 5) {
      slides.push({
        id: `shots:${latest.gameKey}`,
        ms: STANDARD_MS,
        cta: { href: gameHref(latest.gameKey), label: "Box score" },
        body: <ShotsCard shots={story.shots} kicker={`Shot chart${latest.opponent ? ` · ${vsOrAt(latest.home)} ${clubDisplayName(latest.opponent)}` : ""}`} label="Shots in the last game" />,
      });
    }
  }
  slides.push(...photoSlides(story.photos, onLoaded));
  if (story.games.length >= 2) slides.push({ id: "trend", ms: LONG_MS, body: <PlayerTrendCard games={story.games} /> });
  const next = nextSlide(false);
  if (next) slides.push(next);
  return slides;
}

function teamSlides(item: Extract<FollowItem, { kind: "team" }>, story: TeamStory | null, scores: ScoresPayload | undefined, onLoaded: (src: string) => void): Slide[] {
  const follow = item.follow;
  const found = scoresGame((t) => isOurs(follow, t), scores);
  const leagueId = story?.leagueId ?? follow.league_id;
  const last = story?.games[0];
  // This week's scores know about cup games too; the competition's schedule covers later dates.
  const next = found && !found.live
    ? { gameKey: found.game.game_key, date: found.game.match_time, home: isOurs(follow, found.game.home_team), opponent: isOurs(follow, found.game.home_team) ? found.game.away_team : found.game.home_team }
    : found?.live ? null : story?.next ?? null;

  // Creators' photos of the team go behind its stat cards, one each: the
  // result first (a photo from that day if there is one), then the cards
  // with the most room. Any left over get slides of their own.
  const pool = [...(story?.photos ?? [])];
  const take = (prefer?: (p: StoryPhoto) => boolean): StoryPhoto | undefined => {
    const i = prefer ? pool.findIndex(prefer) : -1;
    return pool.splice(Math.max(0, i), 1)[0];
  };
  const resultPhoto = last ? take((p) => !!p.date && p.date.slice(0, 10) === last.date.slice(0, 10)) : undefined;
  const livePhoto = found?.live ? take() : undefined;
  const nextPhoto = next ? take() : undefined;
  const trendPhoto = story && story.games.length >= 3 ? take() : undefined;
  const tablePhoto = story?.table ? take() : undefined;
  const withPhoto = (photo: StoryPhoto | undefined) => (photo ? { backdrop: photo, image: photo.src } : {});

  const slides: Slide[] = [];
  if (found?.live) {
    const home = isOurs(follow, found.game.home_team);
    slides.push({
      id: `live:${found.game.game_key}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(found.game.game_key), label: "Follow live" },
      ...withPhoto(livePhoto),
      body: <NextCard team={follow.label} opponent={home ? found.game.away_team : found.game.home_team} home={home} date={found.game.match_time} leagueId={leagueId} live={found.game} low={!!livePhoto} />,
    });
  }
  if (story && last) {
    slides.push({
      id: `result:${last.gameKey}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(last.gameKey), label: "Box score" },
      ...withPhoto(resultPhoto),
      body: <TeamResultCard team={follow.label} g={last} leaders={story.leaders} leagueId={story.leagueId} low={!!resultPhoto} />,
    });
  }
  if (story?.table) {
    slides.push({
      id: "table",
      ms: LONG_MS,
      ...withPhoto(tablePhoto),
      body: <TableCard story={story} title={follow.subtitle ? withoutSeason(follow.subtitle) : "League table"} low={!!tablePhoto} />,
    });
  }
  if (story && story.games.length >= 3) {
    slides.push({ id: "trend", ms: LONG_MS, ...withPhoto(trendPhoto), body: <TeamTrendCard games={story.games} low={!!trendPhoto} /> });
  }
  if (story && last && story.shots.length >= 10) {
    slides.push({
      id: `shots:${last.gameKey}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(last.gameKey), label: "Box score" },
      body: <ShotsCard shots={story.shots} kicker={`Team shot chart · ${vsOrAt(last.home)} ${clubDisplayName(last.opponent)}`} label="The team's shots in the last game" />,
    });
  }
  slides.push(...photoSlides(pool.slice(0, 3), onLoaded));
  if (next) {
    slides.push({
      id: `next:${next.gameKey}`,
      ms: STANDARD_MS,
      cta: { href: gameHref(next.gameKey), label: "Preview" },
      ...withPhoto(nextPhoto),
      body: <NextCard team={follow.label} opponent={next.opponent} home={next.home} date={next.date} leagueId={leagueId} low={!!nextPhoto} />,
    });
  }
  return slides;
}

/** A league's round: live games, the latest results and their best line, the table, the scorers, then what's next. */
function leagueSlides(story: LeagueStory, scores: ScoresPayload | undefined, mine: (team: string) => boolean): Slide[] {
  const slides: Slide[] = [];
  const comp = story.comp;
  const section = (s: string) => (comp ? `/competition/${comp.slug}?section=${s}` : null);
  const cta = (href: string | null, label: string) => (href ? { cta: { href, label } } : {});

  const live = scores?.live.filter((g) => story.leagueIds.includes(g.league_id)) ?? [];
  if (live.length) {
    slides.push({
      id: `live:${live.map((g) => g.game_key).join(",")}`,
      ms: STANDARD_MS,
      ...(live.length === 1 ? cta(gameHref(live[0].game_key), "Follow live") : cta("/scores", "Live scores")),
      body: <LeagueGamesCard kicker={<Kicker live>Live now · {live.length} {live.length === 1 ? "game" : "games"}</Kicker>} games={live} live />,
    });
  }
  if (story.results.length) {
    slides.push({
      id: `results:${story.results[0].gameKey}`,
      ms: LONG_MS,
      ...cta(section("schedule"), "All results"),
      body: <LeagueGamesCard kicker={<Kicker>Results · {roundDays(story.results.map((g) => g.date))}</Kicker>} games={story.results} />,
    });
  }
  if (story.top) {
    slides.push({
      id: `top:${story.top.gameKey}`,
      ms: STANDARD_MS,
      ...cta(gameHref(story.top.gameKey), "Box score"),
      body: <TopPerformerCard p={story.top} />,
    });
  }
  const title = comp ? withoutSeason(comp.name) : "Table";
  for (const t of story.tables.slice(0, 2)) {
    slides.push({
      id: `table:${t.pool ?? ""}`,
      ms: LONG_MS,
      ...cta(section("standings"), "Full table"),
      body: <LeagueTableCard title={title} pool={t.pool} rows={t.rows} leagueId={comp?.leagueId ?? ""} mine={mine} />,
    });
  }
  if (story.leaders.length >= 3 && comp) {
    slides.push({ id: "leaders", ms: STANDARD_MS, ...cta(section("leaders"), "All leaders"), body: <LeadersCard leaders={story.leaders} leagueId={comp.leagueId} /> });
  }
  const upcoming = story.next.filter((g) => !live.some((l) => l.game_key === g.gameKey));
  if (upcoming.length) {
    slides.push({ id: `next:${upcoming[0].gameKey}`, ms: STANDARD_MS, ...cta(section("schedule"), "Fixtures"), body: <NextRoundCard games={upcoming} /> });
  }
  return slides;
}

function EmptyCard({ text }: { text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <p className="text-[17px] font-semibold text-[color:var(--ch-text)]">{text}</p>
    </div>
  );
}

/* ------------------------------------------------------------ the viewer */

// A league's full name only when it fits the header; otherwise the short one from its face.
const itemName = (item: FollowItem) =>
  item.kind === "you" ? item.name
    : item.kind === "team" ? clubDisplayName(item.follow.label)
      : item.kind === "league" && item.follow.label.length > 22 ? shortLeagueName(item.follow.label)
        : item.follow.label;
const itemHref = (item: FollowItem) => (item.kind === "you" ? `/player/${item.playerId}` : followHref(item.follow));
const itemLinkLabel = (item: FollowItem) => (item.kind === "you" ? "Your profile" : item.kind === "team" ? "Open team" : item.kind === "league" ? "Open league" : "Open profile");
/** "British Championship Basketball 2026-2027" → "2026-27 season"; a name with no years as it is. */
const seasonOf = (name: string) => {
  const m = name.match(/(\d{4})\s*[-/–]\s*(\d{2})(\d{2})?\b/);
  return m ? `${m[1]}-${m[3] ?? m[2]} season` : name;
};

/** Loads a face's story ahead of time, so the next one is ready when the current one ends. */
function Prefetch({ item }: { item: FollowItem }) {
  useFollowStory(item);
  return null;
}

/** The latest game in a story, so its face's ring can stop saying "new". */
function storyLatestKey(data: ReturnType<typeof useFollowStory>["data"]): string | null {
  if (!data) return null;
  if (data.kind === "league") return data.data.latestFinal;
  return data.kind === "team" ? data.data?.games[0]?.gameKey ?? null : data.data.games[0]?.gameKey ?? null;
}

export default function FollowingStories({ items, startIndex, scores, onClose, onSeen }: {
  items: FollowItem[];
  startIndex: number;
  scores: ScoresPayload | undefined;
  onClose: () => void;
  onSeen: (itemId: string, gameKey: string) => void;
}) {
  const [itemIdx, setItemIdx] = useState(startIndex);
  const [slideIdx, setSlideIdx] = useState(0);
  const [pressing, setPressing] = useState(false);
  const [held, setHeld] = useState(false);
  // Paused from the header button (a hold pauses too, only while held).
  const [paused, setPaused] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [dir, setDir] = useState<1 | -1 | 0>(0);
  const [drag, setDrag] = useState(0);
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  const elapsed = useRef(0);
  const bar = useRef<HTMLSpanElement>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);

  const item = items[itemIdx];
  const story = useFollowStory(item);
  const playerIds = useItemPlayerIds(item);
  const photo = usePlayerPhoto(item.kind === "team" || item.kind === "league" ? [] : playerIds).data ?? (item.kind === "player" ? item.follow.image_url : null);
  // Teams you follow (and your own) stand out in a league's table.
  const mine = useCallback(
    (team: string) => items.some((it) => (it.kind === "team" && isOurs(it.follow, team)) || (it.kind === "you" && !!it.team && isSameTeam(team, it.team))),
    [items],
  );

  const markLoaded = useCallback((src: string) => setLoaded((cur) => (cur.has(src) ? cur : new Set(cur).add(src))), []);
  // Where a photo-backed card's text starts, so its photo can end just above it.
  const frameRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [textTop, setTextTop] = useState<number | null>(null);

  const slides = useMemo<Slide[] | null>(() => {
    if (story.isLoading || (!story.data && !story.isError)) return null;
    let list: Slide[] = [];
    if (story.data?.kind === "team" && item.kind === "team") list = teamSlides(item, story.data.data, scores, markLoaded);
    else if (story.data?.kind === "league") list = leagueSlides(story.data.data, scores, mine);
    else if (story.data?.kind === "player") list = playerSlides(story.data.data, photo ?? null, item.kind === "you" ? item.team : null, scores, markLoaded);
    if (!list.length) list = [{ id: "empty", ms: STANDARD_MS, body: <EmptyCard text="Nothing new yet this season." /> }];
    return list;
  }, [story.isLoading, story.isError, story.data, item, scores, photo, markLoaded, mine]);

  const at = slides ? Math.min(slideIdx, slides.length - 1) : 0;
  const slide = slides?.[at] ?? null;

  // The story's own photos load before they're reached.
  useEffect(() => {
    for (const s of slides ?? []) if (s.image) new Image().src = s.image;
  }, [slides]);

  // Opening a face's story counts as seeing its latest game.
  const latestKey = storyLatestKey(story.data);
  useEffect(() => {
    if (latestKey) onSeen(item.id, latestKey);
  }, [item.id, latestKey, onSeen]);

  useLayoutEffect(() => {
    const first = cardRef.current?.firstElementChild?.firstElementChild;
    if (!slide?.backdrop || !frameRef.current || !first) return setTextTop(null);
    setTextTop(first.getBoundingClientRect().top - frameRef.current.getBoundingClientRect().top);
  }, [slide]);

  const nav = useRef({ next: () => {}, prev: () => {}, nextItem: () => {}, prevItem: () => {} });
  nav.current.nextItem = () => {
    if (itemIdx >= items.length - 1) return onClose();
    setDir(1);
    setItemIdx(itemIdx + 1);
    setSlideIdx(0);
  };
  nav.current.prevItem = () => {
    if (itemIdx === 0) { elapsed.current = 0; setSlideIdx(0); return; }
    setDir(-1);
    setItemIdx(itemIdx - 1);
    setSlideIdx(0);
  };
  nav.current.next = () => {
    if (slides && at < slides.length - 1) setSlideIdx(at + 1);
    else nav.current.nextItem();
  };
  nav.current.prev = () => {
    if (at > 0) setSlideIdx(at - 1);
    else if (itemIdx > 0) nav.current.prevItem();
    else elapsed.current = 0;
  };

  // A new card starts its timer from nothing, and moving on plays again.
  useEffect(() => {
    elapsed.current = 0;
    if (bar.current) bar.current.style.transform = "scaleX(0)";
    setPaused(false);
  }, [itemIdx, at]);

  const waiting = !!slide?.image && !loaded.has(slide.image);
  useEffect(() => {
    if (!slide || pressing || paused || sharing || waiting || drag) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (document.visibilityState === "visible") elapsed.current += now - last;
      last = now;
      const p = Math.min(1, elapsed.current / slide.ms);
      if (bar.current) bar.current.style.transform = `scaleX(${p})`;
      if (p >= 1) return nav.current.next();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [slide, pressing, paused, sharing, waiting, drag]);

  // The page underneath stays still, the clock turns white, and Escape or the arrow keys work on a keyboard.
  useEffect(() => {
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    root.classList.add("story-open");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") nav.current.next();
      else if (e.key === "ArrowLeft") nav.current.prev();
      else if (e.key === " ") { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = overflow;
      root.classList.remove("story-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Tap, hold or swipe, all from one pointer. A finger down pauses the card;
  // held past HOLD_MS it's a pause (the chrome steps aside), shorter it's a tap.
  const gesture = useRef<{ x: number; y: number; holding: boolean; timer: number } | null>(null);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("a,button")) return;
    const timer = window.setTimeout(() => {
      if (gesture.current) { gesture.current.holding = true; setHeld(true); }
    }, HOLD_MS);
    gesture.current = { x: e.clientX, y: e.clientY, holding: false, timer };
    setPressing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dy = e.clientY - g.y;
    const dx = e.clientX - g.x;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) window.clearTimeout(g.timer);
    if (dy > 0 && dy > Math.abs(dx)) setDrag(dy);
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    window.clearTimeout(g.timer);
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    setDrag(0);
    setPressing(false);
    setHeld(false);
    if (g.holding) return;
    if (dy > 110 && dy > Math.abs(dx)) return onClose();
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? nav.current.nextItem() : nav.current.prevItem();
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (e.clientX - box.left < box.width * 0.3) nav.current.prev();
    else nav.current.next();
  };
  const onCancel = () => {
    const g = gesture.current;
    if (g) window.clearTimeout(g.timer);
    gesture.current = null;
    setDrag(0);
    setPressing(false);
    setHeld(false);
  };

  const name = itemName(item);
  let sub: string | null = null;
  if (item.kind === "you") sub = item.team ? `You · ${clubDisplayName(item.team)}` : "You";
  else if (item.kind === "player") {
    const latest = story.data?.kind === "player" ? story.data.data.games[0] : null;
    sub = latest?.team ? clubDisplayName(latest.team) : item.follow.subtitle ? withoutSeason(item.follow.subtitle) : null;
  } else if (item.kind === "league") {
    const comp = story.data?.kind === "league" ? story.data.data.comp : null;
    sub = comp ? seasonOf(comp.name) : null;
  } else {
    const t = story.data?.kind === "team" ? story.data.data?.table : null;
    sub = t ? `${ordinal(t.at + 1)}${t.pool ? ` in ${t.pool}` : ""} · ${t.rows[t.at].w}–${t.rows[t.at].l}` : item.follow.subtitle ? withoutSeason(item.follow.subtitle) : null;
  }
  // A league opens on this season's competition, its page in the app's banner.
  const leagueComp = item.kind === "league" && story.data?.kind === "league" ? story.data.data.comp : null;
  const href = leagueComp ? `/competition/${leagueComp.slug}` : itemHref(item);

  const enter = reduced || dir === 0 ? "" : dir > 0 ? "story-in-next" : "story-in-prev";
  const scale = drag ? Math.max(0.85, 1 - drag / 1600) : 1;

  return createPortal(
    <div className="dark">
      <div
        className={`sa-pro fixed inset-0 z-[200] ${reduced ? "" : "story-open-in"}`}
        style={{ background: `rgba(0,0,0,${drag ? Math.max(0.4, 1 - drag / 500) : 1})` }}
        role="dialog"
        aria-modal="true"
        aria-label={`${name}: latest`}
      >
        <div
          className="relative mx-auto h-full w-full max-w-[520px] overflow-hidden bg-[color:var(--ch-bg)] select-none touch-none"
          style={{ transform: drag ? `translateY(${drag}px) scale(${scale})` : undefined, borderRadius: drag ? 24 : undefined, transition: drag ? "none" : "transform 0.2s ease-out" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div key={item.id} ref={frameRef} className={`absolute inset-0 ${enter}`}>
            {/* A creator's photo behind the card */}
            {slide?.backdrop && (
              <div key={`photo:${slide.id}`} className={reduced ? "" : "story-photo-in"}>
                <Backdrop photo={slide.backdrop} textTop={textTop} onLoaded={markLoaded} />
              </div>
            )}

            {/* The card */}
            {slide?.bleed ? (
              slide.body
            ) : (
              <div className="absolute inset-x-0" style={{ top: "calc(env(safe-area-inset-top) + 76px)", bottom: "calc(env(safe-area-inset-bottom) + 80px)" }}>
                {slide ? (
                  <div key={slide.id} ref={cardRef} className={reduced ? "h-full" : "h-full story-card-in"}>{slide.body}</div>
                ) : (
                  <div className="flex h-full items-center justify-center text-[color:var(--ch-text-2)]">
                    <Loader2 className="h-7 w-7 animate-spin" aria-label="Loading" />
                  </div>
                )}
              </div>
            )}

            {/* Progress and who it is */}
            <div className={`absolute inset-x-0 top-0 px-3 pb-6 transition-opacity duration-200 ${held ? "opacity-0" : ""} ${slide?.backdrop ? "bg-gradient-to-b from-black/75 via-black/40 to-transparent" : slide?.bleed ? "bg-gradient-to-b from-black/60 to-transparent" : ""}`} style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }}>
              <div className="flex gap-1">
                {(slides ?? [null]).map((s, i) => (
                  <span key={s?.id ?? "loading"} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
                    {i < at ? (
                      <span className="block h-full w-full bg-white" />
                    ) : i === at && slides ? (
                      <span ref={bar} className="block h-full w-full origin-left bg-white" style={{ transform: "scaleX(0)" }} />
                    ) : null}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3">
                <span className={`h-9 w-9 shrink-0 overflow-hidden rounded-full flex items-center justify-center ${item.kind === "team" || (item.kind === "league" && item.follow.image_url) ? "bg-white" : "bg-[color:var(--ch-surface-3)]"}`}>
                  {item.kind === "team" ? (
                    <TeamLogo teamName={item.follow.label} leagueId={item.follow.league_id ?? ""} size={26} />
                  ) : item.kind === "league" && item.follow.image_url ? (
                    <img src={item.follow.image_url} alt="" className="h-[26px] w-[26px] object-contain" />
                  ) : photo ? (
                    <img src={photo} alt="" className="h-full w-full object-cover object-top" />
                  ) : (
                    <span className="text-[13px] font-bold text-[color:var(--ch-text-2)]">{initials(name)}</span>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-bold leading-tight text-white">{name}</div>
                  {sub && <div className="truncate text-[13px] leading-tight text-white/70">{sub}</div>}
                </div>
                <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play" : "Pause"} className="h-11 w-11 shrink-0 flex items-center justify-center text-white">
                  <PlayPauseIcon active={!paused} size={24} />
                </button>
                <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 h-11 w-11 shrink-0 flex items-center justify-center text-white">
                  <X className="h-6 w-6" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* The photo's credit, under the name, and it stays while the header hides */}
            {slide?.backdrop && (
              <Link
                href={`/media/photographers/${slide.backdrop.photographerSlug}?photo=${slide.backdrop.id}`}
                onClick={onClose}
                className="absolute left-[60px] max-w-[calc(100%-76px)] py-1.5 text-[12px] font-medium leading-tight text-white/90 [text-shadow:0_1px_3px_rgba(0,0,0,0.75)]"
                style={{ top: "calc(env(safe-area-inset-top) + 64px)" }}
              >
                {slide.backdrop.credit}
                {slide.backdrop.date ? ` · ${shortDate(slide.backdrop.date.slice(0, 10))}` : slide.backdrop.event ? ` · ${slide.backdrop.event}` : ""}
              </Link>
            )}

            {/* Where to go next */}
            <div className={`absolute inset-x-0 bottom-0 flex gap-2 px-4 transition-opacity duration-200 ${held ? "opacity-0" : ""}`} style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}>
              <Link href={href} onClick={onClose} className="flex-1 h-12 rounded-full bg-white text-black flex items-center justify-center text-[15px] font-semibold">
                {itemLinkLabel(item)}
              </Link>
              {slide?.cta && (
                <Link href={slide.cta.href} onClick={onClose} className="flex-1 h-12 rounded-full border border-white/40 bg-black/30 text-white flex items-center justify-center text-[15px] font-semibold backdrop-blur">
                  {slide.cta.label}
                </Link>
              )}
              {/* The plane flies off while the share sheet is open, and the story waits. */}
              <button
                type="button"
                onClick={async () => {
                  if (sharing) return;
                  setSharing(true);
                  await shareLink(href, name);
                  setSharing(false);
                }}
                aria-label={`Share ${name}`}
                className="h-12 w-12 shrink-0 rounded-full border border-white/40 bg-black/30 text-white flex items-center justify-center backdrop-blur"
              >
                <SendIcon active={sharing} size={22} weight={2.8} />
              </button>
            </div>
          </div>
        </div>
      </div>
      {items[itemIdx + 1] && <Prefetch item={items[itemIdx + 1]} />}
    </div>,
    document.body,
  );
}
