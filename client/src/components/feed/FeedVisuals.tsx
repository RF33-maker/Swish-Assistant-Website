import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { TeamLogo } from "@/components/TeamLogo";
import StorylineChart from "@/components/game/StorylineChart";
import { HalfCourt, CW, CH, MADE_STROKE, projectShot, type ShotData } from "@/components/ShotChart";
import { PhotoOverlayPlayerPerformanceCardV1 } from "@/components/social/PhotoOverlayPlayerPerformanceCardV1";
import { playerPhotoUrl } from "@/lib/playerPhotos";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { boxSeconds, swingCallouts, teamGameOnOff } from "@/lib/gameOnOff";
import { clubDisplayName, isSameTeam } from "@shared/teamIdentity";
import { HoverExpand } from "@/components/ui/expand-on-hover";
import { photoSrcSet, photoUrl } from "@/lib/mediaSpotlight";
import type { FeedVisual, PreviewSide, StreakSpells } from "@/lib/feed";

/**
 * The pictures under Feed posts. Anything that needs another query (shots,
 * on/off, the player's photo) waits until the post scrolls into view.
 */

function useInView<T extends Element>(): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: "300px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

const short = (team: string) => clubDisplayName(team).replace(/\b(Basketball|Club|BC)\b/gi, "").trim().split(/\s+/).slice(0, 2).join(" ");

const signed = (v: number): string => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");

/** Swipeable slides with dots, like a multi-photo post. One slide is just the slide. */
function Slides({ children }: { children: ReactNode[] }) {
  const slides = children.filter(Boolean);
  const [index, setIndex] = useState(0);
  if (slides.length <= 1) return <>{slides}</>;
  return <SlideTrack slides={slides} index={index} setIndex={setIndex} />;
}

function SlideTrack({ slides, index, setIndex }: { slides: ReactNode[]; index: number; setIndex: (i: number) => void }) {
  return (
    <div>
      <div
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / (el.clientWidth + 12)));
        }}
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scrollbar-hide rounded-xl"
        // A saved picture of the post shows this slide alone.
        data-slide-index={index}
      >
        {slides.map((s, i) => (
          <div key={i} className="snap-center shrink-0 w-full flex flex-col [&>*]:flex-1">
            {s}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-center gap-1.5" aria-hidden="true" data-share-skip>
        {slides.map((_, i) => (
          <span key={i} className={`h-1.5 rounded-full transition-all ${i === index ? "w-4 bg-[color:var(--ch-accent)]" : "w-1.5 bg-[color:var(--ch-border-strong)]"}`} />
        ))}
      </div>
    </div>
  );
}

const Panel = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-xl border border-[color:var(--ch-border)] bg-[color:var(--ch-surface-2)] dark:bg-transparent p-4 ${className}`}>{children}</div>
);

const Kicker = ({ children }: { children: ReactNode }) => (
  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--ch-muted)]">{children}</div>
);

// ── Final score ────────────────────────────────────────────────────────────

function ScoreSlide({ v }: { v: Extract<FeedVisual, { type: "final" }> }) {
  const homeWon = v.homeScore > v.awayScore;
  const q = v.quarters.filter((x) => x.home > 0 || x.away > 0);
  const row = (team: string, score: number, won: boolean, side: "home" | "away") => (
    <div className="flex items-center gap-3">
      <TeamLogo teamName={team} leagueId={v.leagueId} size="sm" />
      <div className={`flex-1 min-w-0 line-clamp-2 leading-tight text-[14px] [overflow-wrap:anywhere] ${won ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{clubDisplayName(team)}</div>
      <div className="hidden min-[380px]:flex gap-1.5 tabular-nums text-[12px] text-[color:var(--ch-muted)]">
        {q.map((x, i) => (
          <span key={i} className="w-[18px] text-center">{x[side]}</span>
        ))}
      </div>
      <div className={`ch-display w-10 text-right text-[26px] leading-none tabular-nums ${won ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"}`}>{score}</div>
    </div>
  );
  return (
    <Panel className="h-full flex flex-col justify-center gap-3">
      <div className="flex items-center justify-between">
        <Kicker>Final</Kicker>
        <div className="hidden min-[380px]:flex gap-1.5 mr-[52px] text-[11px] text-[color:var(--ch-muted)]">
          {q.map((_, i) => (
            <span key={i} className="w-[18px] text-center">{i < 4 ? `Q${i + 1}` : "OT"}</span>
          ))}
        </div>
      </div>
      {row(v.home, v.homeScore, homeWon, "home")}
      {row(v.away, v.awayScore, !homeWon, "away")}
      {(v.topHome || v.topAway) && (
        <div className="pt-3 border-t border-[color:var(--ch-border)] grid grid-cols-2 gap-3">
          {[{ team: v.home, p: v.topHome }, { team: v.away, p: v.topAway }].map(({ team, p }) => (
            <div key={team} className="min-w-0">
              <div className="text-[11px] leading-snug text-[color:var(--ch-muted)]">Top scorer · {short(team)}</div>
              {p ? (
                <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text)]">
                  <span className="ch-display text-[16px] tabular-nums mr-1.5">{p.pts}</span>
                  {p.name}
                </div>
              ) : (
                <div className="text-[13px] text-[color:var(--ch-muted)]">—</div>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

interface BoxRow { player_id: string | null; full_name: string; team_name: string; sminutes: string | number | null; splusminuspoints: number | null }

type OnOffCallout = { team: string; name: string; on: number; off: number; seconds: number; offSeconds: number };

function useOnOff(v: Extract<FeedVisual, { type: "final" }>, enabled: boolean) {
  return useQuery({
    queryKey: ["feed-onoff", v.gameKey],
    enabled,
    staleTime: Infinity,
    queryFn: async (): Promise<OnOffCallout | null> => {
      const { data } = await supabase
        .from("player_stats")
        .select("player_id, full_name, team_name, sminutes, splusminuspoints")
        .eq("game_key", v.gameKey);
      const rows = (data ?? []) as BoxRow[];
      // The winners' biggest swing: how much better they were with that player on the court.
      const winner = v.homeScore > v.awayScore ? v.home : v.away;
      const [wPts, lPts] = v.homeScore > v.awayScore ? [v.homeScore, v.awayScore] : [v.awayScore, v.homeScore];
      const mine = rows.filter((r) => isSameTeam(r.team_name, winner));
      const result = teamGameOnOff({
        teamPoints: wPts,
        oppPoints: lPts,
        players: mine.map((r, i) => ({ key: r.player_id || `${i}`, playerId: r.player_id, seconds: boxSeconds(r.sminutes), plusMinus: r.splusminuspoints })),
      });
      const call = result.addsUp ? swingCallouts(result.players) : null;
      if (!call || call.best.swing <= 0) return null;
      const who = mine.find((r, i) => (r.player_id || `${i}`) === call.best.key);
      return who ? { team: winner, name: who.full_name, on: call.best.on, off: call.best.off, seconds: call.best.seconds, offSeconds: call.best.offSeconds } : null;
    },
  });
}

function OnOffSlide({ data }: { data: OnOffCallout }) {
  const max = Math.max(Math.abs(data.on), Math.abs(data.off), 1);
  const bar = (label: string, value: number, mins: number) => (
    <div className="flex items-center gap-3">
      <div className="w-16 text-[12px] text-[color:var(--ch-text-2)]">{label}<div className="text-[11px] text-[color:var(--ch-muted)]">{mins} min</div></div>
      <div className="flex-1 h-6 relative">
        <div
          className="absolute inset-y-0 left-0 rounded-md"
          style={{ width: `${Math.max(4, (Math.abs(value) / max) * 100)}%`, background: value >= 0 ? "var(--ch-win)" : "var(--ch-loss)", opacity: 0.85 }}
        />
      </div>
      <div className={`w-10 text-right ch-display text-[20px] tabular-nums ${value >= 0 ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}`}>{signed(value)}</div>
    </div>
  );
  return (
    <Panel className="space-y-3 h-full">
      <Kicker>Swing of the game</Kicker>
      <div className="text-[15px] text-[color:var(--ch-text)]">
        <span className="font-bold">{data.name}</span>
        <span className="text-[color:var(--ch-text-2)]">: {data.team} were {signed(data.on)} with them on court, {signed(data.off)} without.</span>
      </div>
      {bar("On court", data.on, Math.round(data.seconds / 60))}
      {bar("Off court", data.off, Math.round(data.offSeconds / 60))}
    </Panel>
  );
}

// ── Big game ───────────────────────────────────────────────────────────────

function useShots(v: Extract<FeedVisual, { type: "performance" }>, enabled: boolean) {
  return useQuery({
    queryKey: ["feed-shots", v.gameKey, v.playerId],
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      const { data } = await supabase.from("shot_chart").select("x, y, success, shot_type").eq("game_key", v.gameKey).eq("player_id", v.playerId);
      return (data ?? []) as ShotData[];
    },
  });
}

/** Crop the court below the deepest shot (most never pass the top of the key's far side). */
const courtHeight = (shots: ShotData[]) =>
  Math.round(Math.min(CH, Math.max(330, ...shots.map((s) => projectShot(s).sy + 30))));

function ShotSlide({ v, shots }: { v: Extract<FeedVisual, { type: "performance" }>; shots: ShotData[] }) {
  const made = shots.filter((s) => s.success).length;
  return (
    <Panel className="!p-3 h-full">
      <div className="flex items-baseline justify-between px-1 pb-2">
        <Kicker>Shot chart</Kicker>
        <div className="text-[12px] text-[color:var(--ch-text-2)] tabular-nums">
          {made}/{shots.length} FG · {v.line.tpm}/{v.line.tpa} 3PT
        </div>
      </div>
      <svg viewBox={`0 0 ${CW} ${courtHeight(shots)}`} className="w-full h-auto" role="img" aria-label={`${v.playerName}'s shots`}>
        <HalfCourt />
        {shots.map((s, i) => {
          const { sx, sy } = projectShot(s);
          return s.success ? (
            <circle key={i} cx={sx} cy={sy} r={9} fill="var(--ch-accent)" stroke={MADE_STROKE} strokeWidth={1.5} />
          ) : (
            <g key={i} stroke="var(--ch-muted)" strokeWidth={3} strokeLinecap="round">
              <line x1={sx - 6} y1={sy - 6} x2={sx + 6} y2={sy + 6} />
              <line x1={sx - 6} y1={sy + 6} x2={sx + 6} y2={sy - 6} />
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

type CardPhoto = { photo: string; logo: string | null };

function useCardPhoto(v: Extract<FeedVisual, { type: "performance" }>, enabled: boolean) {
  return useQuery({
    queryKey: ["feed-card", v.playerId],
    enabled,
    staleTime: Infinity,
    queryFn: async (): Promise<CardPhoto | null> => {
      const { data: player } = await supabase.from("players").select("photo_path").eq("id", v.playerId).maybeSingle();
      if (!player?.photo_path) return null;
      const logo = await getTeamLogoCached({ leagueId: v.leagueId, teamName: v.team }).catch(() => null);
      return { photo: playerPhotoUrl(player.photo_path), logo };
    },
  });
}

/** The Swish Social performance card, scaled down to the post's width. */
function CardSlide({ v, photo }: { v: Extract<FeedVisual, { type: "performance" }>; photo: CardPhoto }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const l = v.line;
  const ts = l.fga + 0.44 * l.fta > 0 ? ((l.pts / (2 * (l.fga + 0.44 * l.fta))) * 100).toFixed(1) : "0.0";
  const scale = width / 1080;
  return (
    <div ref={ref} className="rounded-xl overflow-hidden border border-[color:var(--ch-border)] bg-[color:var(--ch-surface-2)] dark:bg-transparent w-full" style={{ aspectRatio: "1080 / 1350" }}>
      {width > 0 && (
        <div style={{ width: 1080, height: 1350, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <PhotoOverlayPlayerPerformanceCardV1
            fit="cover"
            data={{
              player_name: v.playerName,
              team_name: v.team,
              opponent_name: l.opponent,
              minutes: Math.round(boxSeconds(l.minutes) / 60),
              points: l.pts, rebounds: l.reb, assists: l.ast, steals: l.stl, blocks: l.blk,
              fg: `${l.fgm}/${l.fga}`, three_pt: `${l.tpm}/${l.tpa}`, ft: `${l.ftm}/${l.fta}`,
              turnovers: l.tov, ts_percent: ts, plus_minus: l.plusMinus == null ? "" : l.plusMinus > 0 ? `+${l.plusMinus}` : String(l.plusMinus),
              home_score: l.teamScore ?? 0, away_score: l.oppScore ?? 0, didWin: (l.teamScore ?? 0) > (l.oppScore ?? 0),
              home_logo_url: photo.logo ?? undefined,
              background_photo_url: photo.photo, photo_url: photo.photo,
            }}
          />
        </div>
      )}
    </div>
  );
}

// ── Streaks ────────────────────────────────────────────────────────────────


/** A streak post: the results, and — when there were games before the streak — the before-and-after. */
function FormVisual({ v }: { v: Extract<FeedVisual, { type: "form" }> }) {
  return <Slides>{[<FormSlide key="f" v={v} />, v.spells ? <SpellsSlide key="s" spells={v.spells} /> : null]}</Slides>;
}

function FormSlide({ v }: { v: Extract<FeedVisual, { type: "form" }> }) {
  const streak = v.results.filter((r) => r.inStreak).length;
  return (
    <Panel className="h-full">
      <Kicker>{v.spells ? `The ${streak}-game streak and the ${v.spells.before.games} before` : `Last ${v.results.length}`}</Kicker>
      <div className="mt-3 flex gap-1.5">
        {v.results.map((r, i) => (
          // With a before-and-after, the games before the streak sit back a little.
          <div key={i} className={`flex-1 min-w-0 text-center ${v.spells && !r.inStreak ? "opacity-55" : ""}`}>
            <div
              className={`mx-auto h-9 w-9 rounded-full grid place-items-center ch-display text-[16px] text-white ${r.won ? "bg-[color:var(--ch-win)]" : "bg-[color:var(--ch-loss)]"}`}
            >
              {r.won ? "W" : "L"}
            </div>
            <div className="mt-1.5 text-[11px] tabular-nums text-[color:var(--ch-text-2)]">{r.score}</div>
            {/* Names don't fit a column this narrow; the opponent's badge does. */}
            <div className="mt-1.5 flex justify-center" title={`v ${clubDisplayName(r.opponent)}`}>
              <TeamLogo teamName={r.opponent} leagueId={r.leagueId} size="xs" />
              <span className="sr-only">v {clubDisplayName(r.opponent)}</span>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function SpellsSlide({ spells }: { spells: StreakSpells }) {
  return (
    <Panel className="h-full">
      <Kicker>Before the streak → during it</Kicker>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_4.5rem_1rem_4.5rem] items-baseline gap-x-2 gap-y-2 text-[13px]">
        <span />
        <span className="text-right text-[11px] text-[color:var(--ch-muted)]">
          Before <span className="tabular-nums">{spells.before.record}</span>
        </span>
        <span />
        <span className="text-right text-[11px] font-semibold text-[color:var(--ch-text)]">
          Streak <span className="tabular-nums">{spells.during.record}</span>
        </span>
        {spells.rows.map((r) => (
          <SpellRowView key={r.label} r={r} />
        ))}
      </div>
    </Panel>
  );
}

function SpellRowView({ r }: { r: StreakSpells["rows"][number] }) {
  const tone = r.improved == null ? "text-[color:var(--ch-muted)]" : r.improved ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]";
  return (
    <>
      <span className="truncate text-[color:var(--ch-text-2)]">{r.label}</span>
      <span className="text-right tabular-nums text-[color:var(--ch-text-2)]">{r.before}</span>
      <span className={`text-center text-[11px] ${tone}`} aria-hidden>
        {r.up == null ? "=" : r.up ? "▲" : "▼"}
      </span>
      <span className="text-right tabular-nums font-semibold text-[color:var(--ch-text)]">{r.during}</span>
    </>
  );
}

function HotSlide({ v }: { v: Extract<FeedVisual, { type: "hot" }> }) {
  const max = Math.max(...v.games.map((g) => g.value), v.threshold, 1);
  const H = 110;
  return (
    <Panel>
      <Kicker>{v.stat === "dd" ? "Points / rebounds / assists, game by game" : `Points, game by game · line at ${v.threshold}`}</Kicker>
      <div className="mt-3 relative flex items-end gap-1.5" style={{ height: H + 50 }}>
        {v.stat === "pts" && (
          // Sits over the bars' base: the opponent row below them is 22px plus a 4px gap.
          <div className="absolute left-0 right-0 border-t border-dashed border-[color:var(--ch-muted)] opacity-60" style={{ bottom: 26 + (v.threshold / max) * H }} />
        )}
        {v.games.map((g, i) => (
          <div key={i} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full">
            <div className={`text-[11px] tabular-nums mb-1 ${g.inStreak ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"}`}>{g.label}</div>
            <div
              className="w-full rounded-t-md"
              style={{ height: Math.max(4, (g.value / max) * H), background: g.inStreak ? "var(--ch-accent)" : "var(--ch-border-strong)" }}
            />
            <div className="mt-1 h-[22px] w-full flex justify-center items-center" title={`v ${clubDisplayName(g.opponent)}`}>
              <TeamLogo teamName={g.opponent} leagueId={g.leagueId} size="xs" />
              <span className="sr-only">v {clubDisplayName(g.opponent)}</span>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

// ── Team numbers ───────────────────────────────────────────────────────────

const SHOOTING_LABEL = { fg: "Field goals", tp: "Threes", ft: "Free throws" } as const;

/** A game's shooting, each row against what the team had shot this season before it. */
function ShootingSlide({ v }: { v: Extract<FeedVisual, { type: "shooting" }> }) {
  const hasUsual = v.rows.some((r) => r.usual != null);
  return (
    <Panel>
      <div className="flex items-center justify-between gap-2">
        <Kicker>Shooting · {v.won ? "Won" : "Lost"} {v.score}</Kicker>
        <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--ch-muted)]" title={`v ${clubDisplayName(v.opponent)}`}>
          v <TeamLogo teamName={v.opponent} leagueId={v.leagueId} size="xs" />
          <span className="sr-only">{clubDisplayName(v.opponent)}</span>
        </div>
      </div>
      <div className="mt-4 space-y-4">
        {v.rows.map((r) => (
          <div key={r.key}>
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[14px] text-[color:var(--ch-text)]">{SHOOTING_LABEL[r.key]}</span>
                <span className="ml-2 text-[12px] tabular-nums text-[color:var(--ch-muted)]">{r.made} of {r.attempts}</span>
              </div>
              <span className={`ch-display text-[22px] leading-none tabular-nums ${r.hot ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>
                {r.pct == null ? "—" : `${one1(r.pct)}%`}
              </span>
            </div>
            <div className="relative mt-2 h-2 rounded-full bg-[color:var(--ch-border)]">
              <div className="h-full rounded-full" style={{ width: `${Math.min(100, r.pct ?? 0)}%`, background: r.hot ? "var(--ch-accent)" : "var(--ch-border-strong)" }} />
              {r.usual != null && (
                <div className="absolute -top-1 -bottom-1 w-[2px] rounded-full bg-[color:var(--ch-text)]" style={{ left: `calc(${Math.min(100, r.usual)}% - 1px)` }} />
              )}
            </div>
            {r.usual != null && (
              <div className="mt-1.5 text-[11px] tabular-nums text-[color:var(--ch-muted)]">Usually {one1(r.usual)}%</div>
            )}
          </div>
        ))}
      </div>
      {hasUsual && (
        <div className="mt-4 flex items-center gap-2 text-[11px] text-[color:var(--ch-muted)]">
          <span className="h-3 w-[2px] rounded-full bg-[color:var(--ch-text)]" aria-hidden="true" />
          Their season before this game
        </div>
      )}
    </Panel>
  );
}

const HEAT_LABEL = { fg: "Field goal %", tp: "Three-point %", ft: "Free throws made", reb: "Rebounds", ast: "Assists" } as const;
/** Shorter names for the side-by-side, where the numbers need the room. */
const HEAT_ROW_LABEL = { fg: "Field goal %", tp: "3-point %", ft: "FT made", reb: "Rebounds", ast: "Assists" } as const;
const isPct = (stat: keyof typeof HEAT_LABEL) => stat === "fg" || stat === "tp";

/** The lead stat game by game, the hot stretch picked out against the average before it. */
function HeatBarsSlide({ v }: { v: Extract<FeedVisual, { type: "teamheat" }> }) {
  const max = Math.max(...v.games.map((g) => g.value), v.before, 1);
  const H = 140;
  return (
    <Panel>
      <Kicker>{HEAT_LABEL[v.stat]}, game by game</Kicker>
      <div className="mt-1 text-[12px] text-[color:var(--ch-text-2)]">
        Dashed line: their average before the last {v.n} ({one1(v.before)}{isPct(v.stat) ? "%" : ""})
      </div>
      <div className="mt-3 relative flex items-end gap-1.5" style={{ height: H + 50 }}>
        {/* Sits over the bars' base: the opponent row below them is 22px plus a 4px gap. */}
        <div className="absolute left-0 right-0 border-t border-dashed border-[color:var(--ch-muted)] opacity-60" style={{ bottom: 26 + (v.before / max) * H }} />
        {v.games.map((g, i) => (
          <div key={i} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full">
            <div className={`text-[11px] tabular-nums mb-1 ${g.inRun ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-muted)]"}`}>{g.label}</div>
            <div className="w-full rounded-t-md" style={{ height: Math.max(4, (g.value / max) * H), background: g.inRun ? "var(--ch-accent)" : "var(--ch-border-strong)" }} />
            <div className="mt-1 h-[22px] w-full flex justify-center items-center" title={`v ${clubDisplayName(g.opponent)}`}>
              <TeamLogo teamName={g.opponent} leagueId={g.leagueId} size="xs" />
              <span className="sr-only">v {clubDisplayName(g.opponent)}</span>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/** Every team stat over the stretch beside the season before it; the ones running hot stand out. */
function HeatTableSlide({ v }: { v: Extract<FeedVisual, { type: "teamheat" }> }) {
  const unit = (stat: keyof typeof HEAT_LABEL) => (isPct(stat) ? "%" : "");
  return (
    <Panel className="h-full">
      <Kicker>Last {v.n} games v the season before</Kicker>
      <div className="mt-3 grid grid-cols-[1fr_3rem_3.5rem_2.75rem] items-baseline gap-x-2 gap-y-3">
        <span />
        {["Before", `Last ${v.n}`, "Change"].map((h) => (
          <span key={h} className="text-right text-[11px] text-[color:var(--ch-muted)]">{h}</span>
        ))}
        {v.rows.map((r) => {
          const change = Math.round((r.recent - r.before) * 10) / 10;
          return (
            <div key={r.stat} className="contents">
              <span className={`whitespace-nowrap text-[14px] ${r.hot ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{HEAT_ROW_LABEL[r.stat]}</span>
              <span className="text-right text-[13px] tabular-nums text-[color:var(--ch-muted)]">{one1(r.before)}{unit(r.stat)}</span>
              <span className={`text-right ch-display text-[18px] leading-none tabular-nums ${r.hot ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>{one1(r.recent)}{unit(r.stat)}</span>
              <span className={`text-right text-[13px] tabular-nums ${r.hot ? "font-bold text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>
                {change > 0 ? "+" : change < 0 ? "−" : ""}{one1(Math.abs(change))}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-4 text-[11px] text-[color:var(--ch-muted)]">Free throws made, rebounds and assists are per game.</div>
    </Panel>
  );
}

function TeamHeatVisualView({ v }: { v: Extract<FeedVisual, { type: "teamheat" }> }) {
  return <Slides>{[<HeatBarsSlide key="b" v={v} />, <HeatTableSlide key="t" v={v} />]}</Slides>;
}

// ── Upcoming game ──────────────────────────────────────────────────────────

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const one = (v: number | null) => (v == null ? "—" : (Math.round(v * 10) / 10).toFixed(1));

/** "Friday 7 Nov, 19:30" — match times are UK wall-clock, stored as UTC. */
const tipOffLong = (at: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at));

function FormDots({ form, align }: { form: boolean[]; align: "start" | "end" }) {
  if (!form.length) return <div className="h-2" />;
  return (
    <div className={`flex gap-1 ${align === "end" ? "justify-end" : "justify-start"}`} aria-label={`Last ${form.length}: ${form.map((w) => (w ? "W" : "L")).join(" ")}`}>
      {form.map((won, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${won ? "bg-[color:var(--ch-win)]" : "bg-[color:var(--ch-loss)]"}`} />
      ))}
    </div>
  );
}

function TapeSlide({ v }: { v: Extract<FeedVisual, { type: "preview" }> }) {
  const side = (s: PreviewSide, align: "start" | "end") => (
    <div className={`min-w-0 flex flex-col gap-1.5 ${align === "end" ? "items-end text-right" : "items-start text-left"}`}>
      <TeamLogo teamName={s.team} leagueId={v.leagueId} size="md" />
      <div className="w-full line-clamp-2 leading-tight text-[14px] font-semibold text-[color:var(--ch-text)] [overflow-wrap:anywhere]">{clubDisplayName(s.team)}</div>
      <div className="ch-display text-[26px] leading-none tabular-nums text-[color:var(--ch-text)]">
        {s.wins}–{s.losses}
      </div>
      <div className="text-[11px] text-[color:var(--ch-muted)]">{s.rank ? `${ordinal(s.rank)} in the table` : "First game"}</div>
      <FormDots form={s.form} align={align} />
    </div>
  );
  // The better number in each row is the one in bold: more points scored, fewer let in.
  const stat = (label: string, h: number | null, a: number | null, higherIsBetter: boolean) => {
    const best = h == null || a == null || h === a ? null : (h > a) === higherIsBetter ? "h" : "a";
    return (
      <div className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-3">
        <span className={`tabular-nums text-[15px] ${best === "h" ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{one(h)}</span>
        <span className="text-[11px] uppercase tracking-[0.1em] text-[color:var(--ch-muted)]">{label}</span>
        <span className={`tabular-nums text-[15px] text-right ${best === "a" ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{one(a)}</span>
      </div>
    );
  };
  return (
    <Panel className="h-full flex flex-col gap-4">
      <Kicker>{tipOffLong(v.at)}</Kicker>
      <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
        {side(v.home, "start")}
        <div className="pt-3 ch-display text-[18px] text-[color:var(--ch-muted)]">v</div>
        {side(v.away, "end")}
      </div>
      {(v.home.ppg != null || v.away.ppg != null) && (
        <div className="space-y-1.5 pt-3 border-t border-[color:var(--ch-border)]">
          {stat("Scored", v.home.ppg, v.away.ppg, true)}
          {stat("Allowed", v.home.oppg, v.away.oppg, false)}
        </div>
      )}
      {v.lastMeeting && <div className="text-[12px] text-[color:var(--ch-text-2)]">Last time: {v.lastMeeting}</div>}
    </Panel>
  );
}

function useStarPhotos(ids: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["feed-star-photos", ids.join(",")],
    enabled: enabled && ids.length > 0,
    staleTime: Infinity,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data } = await supabase.from("players").select("id, photo_path, photo_path_bg_removed").in("id", ids);
      const out: Record<string, string> = {};
      for (const p of data ?? []) {
        const path = p.photo_path_bg_removed || p.photo_path;
        if (path) out[p.id] = playerPhotoUrl(path);
      }
      return out;
    },
  });
}

const initialsOf = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

function DuelSlide({ v, photos }: { v: Extract<FeedVisual, { type: "preview" }>; photos: Record<string, string> }) {
  const h = v.home.star!, a = v.away.star!;
  const duel = h.pts >= 18 && a.pts >= 18;
  const who = (s: PreviewSide, star: NonNullable<PreviewSide["star"]>, align: "start" | "end") => {
    const photo = star.playerId ? photos[star.playerId] : undefined;
    return (
      <div className={`min-w-0 flex flex-col gap-1.5 ${align === "end" ? "items-end text-right" : "items-start text-left"}`}>
        <div className="relative h-16 w-16 rounded-full overflow-hidden bg-[color:var(--ch-surface)] ring-1 ring-[color:var(--ch-border)] grid place-items-center">
          {photo ? <img src={photo} alt="" loading="lazy" className="h-full w-full object-cover object-top" /> : <span className="text-sm font-bold text-[color:var(--ch-muted)]">{initialsOf(star.name)}</span>}
        </div>
        <div className="w-full line-clamp-2 leading-tight text-[14px] font-semibold text-[color:var(--ch-text)] [overflow-wrap:anywhere]">{star.name}</div>
        <div className="flex items-center gap-1 text-[11px] text-[color:var(--ch-muted)]">
          <TeamLogo teamName={s.team} leagueId={v.leagueId} size="xs" />
          <span className="truncate">{short(s.team)}</span>
        </div>
      </div>
    );
  };
  // Bars grow out from the middle, so the bigger number reaches further.
  const row = (label: string, hv: number, av: number) => {
    const max = Math.max(hv, av, 1);
    return (
      <div className="grid grid-cols-[2.5rem_1fr_2.5rem_1fr_2.5rem] items-center gap-2">
        <span className={`tabular-nums text-[15px] ${hv > av ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{one(hv)}</span>
        <div className="h-2 flex justify-end"><div className="h-full rounded-l-full" style={{ width: `${(hv / max) * 100}%`, background: hv >= av ? "var(--ch-accent)" : "var(--ch-border-strong)" }} /></div>
        <span className="text-center text-[11px] uppercase tracking-[0.1em] text-[color:var(--ch-muted)]">{label}</span>
        <div className="h-2 flex"><div className="h-full rounded-r-full" style={{ width: `${(av / max) * 100}%`, background: av >= hv ? "var(--ch-accent)" : "var(--ch-border-strong)" }} /></div>
        <span className={`tabular-nums text-[15px] text-right ${av > hv ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{one(av)}</span>
      </div>
    );
  };
  return (
    <Panel className="h-full flex flex-col gap-4">
      <Kicker>{duel ? "Scoring duel" : "Players to watch"} · per game</Kicker>
      <div className="grid grid-cols-2 gap-4">
        {who(v.home, h, "start")}
        {who(v.away, a, "end")}
      </div>
      <div className="space-y-2">
        {row("Pts", h.pts, a.pts)}
        {row("Reb", h.reb, a.reb)}
        {row("Ast", h.ast, a.ast)}
      </div>
    </Panel>
  );
}

function PreviewVisual({ v }: { v: Extract<FeedVisual, { type: "preview" }> }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  const ids = [v.home.star?.playerId, v.away.star?.playerId].filter(Boolean) as string[];
  const { data: photos = {} } = useStarPhotos(ids, seen);
  const hasDuel = !!v.home.star && !!v.away.star;
  return (
    <div ref={ref}>
      <Slides>{[
        v.story ? <StorySlide key="s" story={v.story} /> : null,
        <TapeSlide key="t" v={v} />,
        hasDuel ? <DuelSlide key="d" v={v} photos={photos} /> : null,
      ]}</Slides>
    </div>
  );
}

/** The preview's lead storyline with its chart: a team's run or a player's. */
function StorySlide({ story }: { story: NonNullable<Extract<FeedVisual, { type: "preview" }>["story"]> }) {
  return (
    <Panel className="h-full">
      <Kicker>{story.eyebrow}</Kicker>
      <div className="mt-1.5 text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{story.headline}</div>
      <StorylineChart visual={story.visual} size="lg" />
    </Panel>
  );
}

// ── Season boards ──────────────────────────────────────────────────────────

const one1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function OnOffBoard({ v }: { v: Extract<FeedVisual, { type: "onoff" }> }) {
  const [top, ...rest] = v.players;
  const max = Math.max(Math.abs(top.on), Math.abs(top.off), 1);
  const bar = (label: string, value: number) => (
    <div className="flex items-center gap-3">
      <div className="w-16 text-[12px] text-[color:var(--ch-text-2)]">{label}</div>
      <div className="flex-1 h-6 relative">
        <div
          className="absolute inset-y-0 left-0 rounded-md"
          style={{ width: `${Math.max(4, (Math.abs(value) / max) * 100)}%`, background: value >= 0 ? "var(--ch-win)" : "var(--ch-loss)", opacity: 0.85 }}
        />
      </div>
      <div className={`w-12 text-right ch-display text-[18px] tabular-nums ${value >= 0 ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}`}>{signed(Math.round(value * 10) / 10)}</div>
    </div>
  );
  return (
    <Panel className="space-y-3">
      <Kicker>Net rating per 100 possessions</Kicker>
      <div className="flex items-center gap-2 text-[15px] font-bold text-[color:var(--ch-text)]">
        {top.team && <TeamLogo teamName={top.team} leagueId={v.leagueId} size="xs" />}
        {top.name}
        <span className="font-normal text-[13px] text-[color:var(--ch-muted)]">· {top.minutes} min</span>
      </div>
      {bar("On court", top.on)}
      {bar("Off court", top.off)}
      {rest.length > 0 && (
        <div className="pt-3 border-t border-[color:var(--ch-border)] space-y-1.5">
          <div className="text-[11px] text-[color:var(--ch-muted)]">Next biggest swings among the busiest players</div>
          {rest.map((p) => (
            <div key={p.playerId} className="flex items-center gap-2 text-[13px]">
              {p.team ? <TeamLogo teamName={p.team} leagueId={v.leagueId} size="xs" /> : <span className="w-5" />}
              <span className="flex-1 min-w-0 truncate text-[color:var(--ch-text)]">{p.name}</span>
              <span className={`tabular-nums font-semibold ${p.on - p.off >= 0 ? "text-[color:var(--ch-win)]" : "text-[color:var(--ch-loss)]"}`}>{signed(Math.round((p.on - p.off) * 10) / 10)}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function LandscapeSlide({ v }: { v: Extract<FeedVisual, { type: "landscape" }> }) {
  const xs = v.teams.map((t) => t.oppg), ys = v.teams.map((t) => t.ppg);
  const pad = 3;
  const [xMin, xMax] = [Math.min(...xs) - pad, Math.max(...xs) + pad];
  const [yMin, yMax] = [Math.min(...ys) - pad, Math.max(...ys) + pad];
  const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  // Fewer points allowed is better, so defence runs right to left: the best teams sit top right.
  const left = (oppg: number) => ((xMax - oppg) / (xMax - xMin)) * 100;
  const top = (ppg: number) => ((yMax - ppg) / (yMax - yMin)) * 100;
  const corner = "absolute text-[10px] uppercase tracking-[0.1em] text-[color:var(--ch-muted)]";
  return (
    <Panel className="!p-3">
      <div className="px-1 pb-2"><Kicker>Points scored v allowed, per game</Kicker></div>
      <div className="relative w-full aspect-[4/3] rounded-lg border border-[color:var(--ch-border)] overflow-hidden">
        <div className="absolute inset-y-0 border-l border-dashed border-[color:var(--ch-border-strong)]" style={{ left: `${left(avg(xs))}%` }} />
        <div className="absolute inset-x-0 border-t border-dashed border-[color:var(--ch-border-strong)]" style={{ top: `${top(avg(ys))}%` }} />
        <span className={`${corner} top-1.5 right-2`}>Good both ends</span>
        <span className={`${corner} top-1.5 left-2`}>Shootouts</span>
        <span className={`${corner} bottom-1.5 right-2`}>Grind it out</span>
        <span className={`${corner} bottom-1.5 left-2`}>Work to do</span>
        {v.teams.map((t) => (
          <div
            key={t.team}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${Math.min(94, Math.max(6, left(t.oppg)))}%`, top: `${Math.min(92, Math.max(8, top(t.ppg)))}%` }}
            title={`${clubDisplayName(t.team)}: ${one1(t.ppg)} scored, ${one1(t.oppg)} allowed`}
          >
            <TeamLogo teamName={t.team} leagueId={v.leagueId} size="xs" />
            <span className="sr-only">{clubDisplayName(t.team)}: {one1(t.ppg)} scored, {one1(t.oppg)} allowed</span>
          </div>
        ))}
      </div>
      <div className="mt-1.5 px-1 flex justify-between text-[11px] text-[color:var(--ch-muted)]">
        <span>← More allowed</span>
        <span>Fewer allowed →</span>
      </div>
    </Panel>
  );
}

const LEADER_LABEL: Record<string, string> = { pts: "Points", reb: "Rebounds", ast: "Assists", tpm: "Threes", stl: "Steals" };

function LeadersSlide({ v }: { v: Extract<FeedVisual, { type: "leaders" }> }) {
  const max = Math.max(...v.rows.map((r) => r.value), 0.1);
  return (
    <Panel className="space-y-2.5">
      <Kicker>{LEADER_LABEL[v.stat]} per game</Kicker>
      {v.rows.map((r, i) => (
        <div key={`${r.name}-${r.team}`} className="grid grid-cols-[1rem_1.25rem_1fr_2.75rem] items-center gap-2">
          <span className={`text-[12px] tabular-nums ${i === 0 ? "font-bold text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>{i + 1}</span>
          <TeamLogo teamName={r.team} leagueId={v.leagueId} size="xs" />
          <div className="min-w-0">
            <div className={`truncate text-[14px] ${i === 0 ? "font-bold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text)]"}`}>{r.name}</div>
            <div className="mt-1 h-1.5 rounded-full bg-[color:var(--ch-border)]">
              <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: i === 0 ? "var(--ch-accent)" : "var(--ch-border-strong)" }} />
            </div>
          </div>
          <span className="text-right ch-display text-[18px] tabular-nums text-[color:var(--ch-text)]">{one1(r.value)}</span>
        </div>
      ))}
    </Panel>
  );
}

function FinalVisual({ v }: { v: Extract<FeedVisual, { type: "final" }> }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  const { data: onOff } = useOnOff(v, seen);
  return (
    <div ref={ref}>
      <Slides>{[<ScoreSlide key="s" v={v} />, onOff ? <OnOffSlide key="o" data={onOff} /> : null]}</Slides>
    </div>
  );
}

const RECORD_STAT_LABEL = { pts: "points", reb: "rebounds", ast: "assists" } as const;

/** The league's all-time single-game list around this game: everyone above it, then it, then those level. */
function RecordSlide({ v }: { v: NonNullable<Extract<FeedVisual, { type: "performance" }>["records"]> }) {
  const shared = (rank: number) => v.rows.filter((r) => r.rank === rank).length > 1 || (rank === v.rank && v.tied > 0);
  const hidden = v.rows.length < v.rank + v.tied ? v.rank + v.tied - (v.rows.reduce((s, r) => s + r.times, 0)) : 0;
  return (
    <Panel className="h-full flex flex-col gap-3">
      <div>
        <Kicker>All-time list · most {RECORD_STAT_LABEL[v.stat]} in a game</Kicker>
        <div className="mt-1 text-[13px] text-[color:var(--ch-text-2)]">{v.league}{v.since ? `, every season since ${v.since}` : ""}</div>
      </div>
      <div className="space-y-1">
        {v.rows.map((r, i) => (
          <div
            key={`${r.name}-${r.value}-${i}`}
            className="grid grid-cols-[2rem_1fr_auto] items-baseline gap-2 rounded-lg px-2 py-1.5"
            style={r.current ? { background: "color-mix(in srgb, var(--ch-accent) 10%, transparent)", boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--ch-accent) 40%, transparent)" } : undefined}
          >
            <span className={`text-[12px] tabular-nums ${r.current ? "font-bold text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>
              {r.rank}{shared(r.rank) ? "=" : ""}
            </span>
            <div className="min-w-0">
              <span className={`text-[14px] ${r.current ? "font-bold" : ""} text-[color:var(--ch-text)]`}>{r.name}</span>
              <span className="ml-1.5 text-[12px] text-[color:var(--ch-muted)]">
                {r.current ? "this game" : r.times > 1 ? `${r.times} times` : r.season ?? ""}
              </span>
            </div>
            <span className={`ch-display text-[20px] leading-none tabular-nums ${r.current ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-text)]"}`}>{r.value}</span>
          </div>
        ))}
        {hidden > 0 && <div className="px-2 text-[12px] text-[color:var(--ch-muted)]">and {hidden} more level</div>}
      </div>
    </Panel>
  );
}

function PerformanceVisual({ v }: { v: Extract<FeedVisual, { type: "performance" }> }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  const { data: shots, isFetched: shotsDone } = useShots(v, seen);
  const { data: photo, isFetched: photoDone } = useCardPhoto(v, seen);
  const hasShots = !!shots && shots.length >= 5;
  return (
    <div ref={ref} className={!seen || !shotsDone || !photoDone ? "min-h-[200px]" : undefined}>
      <Slides>{[
        photo ? <CardSlide key="c" v={v} photo={photo} /> : null,
        v.records ? <RecordSlide key="r" v={v.records} /> : null,
        hasShots ? <ShotSlide key="s" v={v} shots={shots!} /> : null,
      ]}</Slides>
    </div>
  );
}

// ── Photos ─────────────────────────────────────────────────────────────────

/**
 * A photographer's photos as the expand-on-hover strip from Media Spotlight:
 * tap one to open it, tap again to see it on their profile.
 */
function PhotosStrip({ v }: { v: Extract<FeedVisual, { type: "photos" }> }) {
  const [, setLocation] = useLocation();
  const href = `/media/photographers/${v.photographer.slug}`;
  return (
    <HoverExpand
      images={v.photos.map((p) => ({
        src: photoUrl(p, "medium"),
        srcSet: photoSrcSet(p),
        sizes: "(min-width: 672px) 420px, 70vw",
        alt: p.caption || `Photo by ${v.photographer.display_name}`,
        code: p.caption || undefined,
        href: `${href}?photo=${p.id}`,
        color: p.dominant_color,
      }))}
      expand={6}
      itemClassName="h-64 min-[480px]:h-72 [&:nth-child(n+5)]:hidden min-[480px]:[&:nth-child(n+5)]:block"
      onOpen={(img) => img.href && setLocation(img.href)}
    />
  );
}

export function FeedVisualView({ visual }: { visual: FeedVisual }) {
  switch (visual.type) {
    case "final":
      return <FinalVisual v={visual} />;
    case "performance":
      return <PerformanceVisual v={visual} />;
    case "form":
      return <FormVisual v={visual} />;
    case "hot":
      return <HotSlide v={visual} />;
    case "shooting":
      return <ShootingSlide v={visual} />;
    case "teamheat":
      return <TeamHeatVisualView v={visual} />;
    case "preview":
      return <PreviewVisual v={visual} />;
    case "onoff":
      return <OnOffBoard v={visual} />;
    case "landscape":
      return <LandscapeSlide v={visual} />;
    case "leaders":
      return <LeadersSlide v={visual} />;
    case "photos":
      return <PhotosStrip v={visual} />;
  }
}
